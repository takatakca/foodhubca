// update-agent.sh against a stand-in relay. The same script was also run on a real one: two screens, the browser image
// of the relay, the agents and Docker Compose (docs/DEPLOYMENT.md).
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/release/update-agent.sh');
const PROJECT = 'relay0123456789abcdefghij';
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const OLD = 'agent-1.9.3-86c0581';
const NEW = 'agent-1.9.4-0123456';
const FILES = ['agent.mjs', 'commands.mjs', 'dead-tab.mjs'];

// A stand-in for docker and its Compose. "relay.json" holds the running containers; "trouble" names what goes wrong.
const DOCKER = `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const dir = process.env.FAKE_DIR, args = process.argv.slice(2), all = args.join(' ');
const trouble = existsSync(dir + '/trouble') ? readFileSync(dir + '/trouble', 'utf8') : '';
const relay = JSON.parse(readFileSync(dir + '/relay.json', 'utf8'));
const say = (text) => { process.stdout.write(text + '\\n'); process.exit(0); };
appendFileSync(dir + '/calls', all + '\\n');
if (trouble === 'no answer') process.exit(1);
if (args[0] === 'ps') {
  if (!all.includes('project=${PROJECT}')) process.exit(9);
  const service = all.match(/service=(\\S+)/)[1];
  say([relay[service].id, ...(trouble === 'two agents' && service === 's01-agent' ? ['f'.repeat(64)] : [])].join('\\n'));
}
if (args[0] === 'inspect') {
  const found = Object.values(relay).find((c) => c.id === args[3]);
  if (!found) process.exit(1);
  if (args[2].includes('/agent')) say(found.folder && trouble !== 'no folder' ? found.folder : '');
  if (args[2].includes('config_files')) say(dir + '/home/docker-compose.yml,' + dir + '/home/docker-compose.override.yml');
  if (args[2].includes('environment_file')) say(dir + '/home/.env');
  if (args[2].includes('Config.Image')) say('node:22-alpine');
  if (args[2].includes('State.Running')) say(found.dies ? 'true 3' : 'true 0');
  process.exit(9);
}
if (args[0] === 'run') say(trouble === 'does not start' ? "Error: Cannot find module '/agent/dead-tab.mjs'" : 'Missing FOODHUB_URL, FOODHUB_SCREENS_AGENT_TOKEN or SCREEN_ID.');
if (args[0] === 'exec') { if (args[1] !== relay['s01-agent'].id) process.exit(1); say(trouble === 'page stays dead' ? '1 1' : trouble === 'no page' ? '0 0' : '1 0'); }
if (args[0] === 'compose') {
  if (!all.startsWith('compose -p ${PROJECT} --env-file ' + dir + '/home/.env -f ' + dir + '/home/docker-compose.yml -f ')) process.exit(9);
  const override = readFileSync(args[args.lastIndexOf('-f') + 1], 'utf8');
  const mounts = Object.fromEntries([...override.matchAll(/^  (\\S+):\\n(?:    .*\\n)*?      - \\.\\/(\\S+):\\/agent:ro$/gm)].map((m) => [m[1], m[2]]));
  if (all.includes('config --hash *')) say(['s01 base', 's15 base' + (trouble === 'more would change' ? override.includes('${NEW}') : ''), ...Object.entries(mounts).map((m) => m.join(' '))].reverse().join('\\n'));
  if (!all.endsWith('up -d --no-deps --no-build --pull never s01-agent')) process.exit(9);
  const same = relay['s01-agent'].folder.endsWith('/' + mounts['s01-agent']) && trouble !== 'files moved on';
  if (all.includes('--dry-run')) say(' Container s01-agent-1 ' + (same ? 'Running' : 'Recreate'));
  if (trouble === 'refuses to start' && mounts['s01-agent'] === '${NEW}') process.exit(1);
  if (trouble === 'nothing starts') process.exit(1);
  if (!same) relay['s01-agent'] = { id: String(Number(relay['s01-agent'].id.slice(0, 4)) + 1).repeat(16), folder: dir + '/home/' + mounts['s01-agent'], dies: trouble === 'dies' && mounts['s01-agent'] === '${NEW}' };
  if (trouble === 'browser replaced') relay.s01.id = '9999'.repeat(16);
  writeFileSync(dir + '/relay.json', JSON.stringify(relay));
  say('');
}
process.exit(9);
`;
// A stand-in for curl: gives the files of the commit asked for, from "source".
const CURL = `#!${process.execPath}
const { copyFileSync, existsSync } = require('node:fs');
const args = process.argv.slice(2), from = args.find((a) => a.startsWith('https://')).replace('https://github.test', process.env.FAKE_DIR + '/source');
if (!existsSync(from)) process.exit(22);
copyFileSync(from, args[args.indexOf('-o') + 1]);
`;
const OVERRIDE = `# Put here by hand: keep it.
services:
  s01-agent:
    volumes:
      - ./${OLD}:/agent:ro

  s15-agent:
    volumes:
      - ./${OLD}:/agent:ro
`;

describe.skipIf(process.platform === 'win32')('update-agent.sh', () => {
  let dir, within;
  const file = (name) => join(dir, name);
  const read = (name) => readFileSync(file(name), 'utf8');
  const relay = () => JSON.parse(read('relay.json'));
  const trouble = (what) => writeFileSync(file('trouble'), what);
  const source = (name, text) => writeFileSync(file(`source/${COMMIT}/deploy/screens/agent/${name}`), text);
  const host = (available, pressure) => {
    writeFileSync(file('proc/meminfo'), `MemTotal: 12247040 kB\nMemAvailable: ${available * 1024} kB\n`);
    writeFileSync(file('proc/pressure/memory'), `some avg10=0.00 avg60=9.00 avg300=9.00 total=1\nfull avg10=0.00 avg60=${pressure} avg300=0.00 total=1\n`);
  };
  const run = (...args) => {
    const result = spawnSync('bash', ['-c', 'umask 077; exec bash "$@"', 'sh', SCRIPT, '--project', PROJECT, '--screen', 's01', ...args], {
      encoding: 'utf8',
      env: { PATH: `${dir}/bin:${process.env.PATH}`, FAKE_DIR: dir, FOODHUB_PROC_DIR: file('proc'), AGENT_SOURCE: 'https://github.test', CHECK_PAUSE_SECONDS: '0', WORKS_WITHIN_SECONDS: within, DOCKER_WAIT_SECONDS: '20' },
    });
    const calls = existsSync(file('calls')) ? read('calls').trim().split('\n') : [];
    return { code: result.status, out: result.stdout + result.stderr, starts: calls.filter((call) => / up -d /.test(call) && !call.includes('--dry-run')) };
  };
  const listing = () => readdirSync(file('home')).sort();

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'update-agent-'));
    within = '2';
    for (const folder of ['bin', 'proc/pressure', `home/${OLD}/node_modules/playwright-core`, `source/${COMMIT}/deploy/screens/agent`]) mkdirSync(file(folder), { recursive: true });
    writeFileSync(file('bin/docker'), DOCKER); writeFileSync(file('bin/curl'), CURL);
    for (const name of ['docker', 'curl']) chmodSync(file(`bin/${name}`), 0o755);
    writeFileSync(file('home/docker-compose.yml'), 'services: {}\n'); writeFileSync(file('home/.env'), '');
    writeFileSync(file('home/docker-compose.override.yml'), OVERRIDE);
    writeFileSync(file(`home/${OLD}/agent.mjs`), "const VERSION = 'agent-1.9.3';\n");
    writeFileSync(file(`home/${OLD}/node_modules/playwright-core/package.json`), '{\n  "name": "playwright-core",\n  "version": "1.56.1"\n}\n');
    source('Dockerfile', `FROM node:22-alpine\nCOPY package.json ./\nCOPY --chown=node:node ${FILES.join(' ')} ./\nUSER node\n`);
    source('package.json', '{ "dependencies": { "playwright-core": "1.56.1" } }\n');
    for (const name of FILES) source(name, name === 'agent.mjs' ? "const VERSION = 'agent-1.9.4';\n" : `// ${name}\n`);
    writeFileSync(file('relay.json'), JSON.stringify({ s01: { id: '1000'.repeat(16) }, 's01-agent': { id: '2000'.repeat(16), folder: file(`home/${OLD}`) } }));
    host(3000, '0.40');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('only checks without --apply, and leaves nothing behind', () => {
    const before = [listing(), read('relay.json')];
    const { code, out, starts } = run('--commit', COMMIT);
    expect(out).toContain(`READY: s01 would go from ${OLD} to ${NEW}. Nothing was changed.`);
    expect([code, starts, listing(), read('relay.json')]).toEqual([0, [], ...before]);
    expect(read('home/docker-compose.override.yml')).toBe(OVERRIDE);
  });

  it('puts the new agent on that screen alone, then the old one back', () => {
    const there = run('--commit', COMMIT, '--apply');
    expect(there.out).toContain(`DONE: s01 runs ${NEW} and its page is alive. Its browser was not touched.`);
    expect([there.code, there.starts.length]).toEqual([0, 1]);
    // One line changed, the comment and the other screen are as they were.
    expect(read('home/docker-compose.override.yml')).toBe(OVERRIDE.replace(OLD, NEW));
    expect(readdirSync(file(`home/${NEW}`)).sort()).toEqual(['Dockerfile', ...FILES, 'node_modules', 'package.json'].sort());
    // The agent does not run as root: it must be able to read what root put there.
    expect(statSync(file(`home/${NEW}`)).mode & 0o7).toBe(0o5);
    expect(statSync(file(`home/${NEW}/agent.mjs`)).mode & 0o7).toBe(0o4);
    expect(relay()['s01-agent'].folder).toBe(file(`home/${NEW}`));
    expect(relay().s01.id).toBe('1000'.repeat(16));

    const back = run('--back', '--apply');
    expect(back.out).toContain(`DONE: s01 runs ${OLD} and stays up. It cannot tell whether its page is alive`);
    expect([back.code, read('home/docker-compose.override.yml')]).toEqual([0, OVERRIDE]);
    expect(relay()['s01-agent'].folder).toBe(file(`home/${OLD}`));
  });

  it.each(['page stays dead', 'no page', 'dies', 'refuses to start'])('puts the previous agent back by itself: %s', (what) => {
    trouble(what);
    const { code, out } = run('--commit', COMMIT, '--apply');
    expect(out).toContain(`STOP: ${NEW} did not work on s01: ${OLD} is back`);
    expect([code, read('home/docker-compose.override.yml')]).toEqual([4, OVERRIDE]);
    expect(relay()['s01-agent'].folder).toBe(file(`home/${OLD}`));
    expect(listing()).not.toContain('.agent-before-s01');
  });

  it('does not wait three minutes for an agent that keeps falling over', () => {
    trouble('dies');
    within = '180';
    expect(run('--commit', COMMIT, '--apply').code).toBe(4);
  }, 20_000);

  it('says so when nothing starts any more, and when the browser was replaced', () => {
    trouble('nothing starts');
    const none = run('--commit', COMMIT, '--apply');
    expect([none.code, none.out]).toEqual([4, expect.stringContaining(`${OLD} did not start again. In ${file('home')}: docker compose`)]);
    trouble('browser replaced');
    const both = run('--commit', COMMIT, '--apply');
    expect([both.code, both.out]).toEqual([4, expect.stringContaining('the browser of s01 was replaced too')]);
  });

  it.each([
    ['a host without memory', () => host(900, '0.40'), 3, '1024 MiB available are needed'],
    ['a host under pressure', () => host(3000, '11.20'), 3, 'at most 10 %'],
    ['figures that cannot be read', () => rmSync(file('proc/meminfo')), 2, 'not readable'],
    ['a Docker that does not answer', () => trouble('no answer'), 2, 'Docker does not answer'],
    ['two agents for one screen', () => trouble('two agents'), 3, 'one running container was expected for s01-agent'],
    ['an agent without its folder', () => trouble('no folder'), 3, 'does not run from a folder'],
    ['files that no longer match the running agent', () => trouble('files moved on'), 3, 'does not match the files on this host'],
    ['a change that reaches another service', () => trouble('more would change'), 3, 'something other than the agent of s01 would change'],
    ['a commit GitHub does not have', () => rmSync(file('source'), { recursive: true }), 2, 'GitHub did not give the agent'],
    ['a file missing from that commit', () => rmSync(file(`source/${COMMIT}/deploy/screens/agent/dead-tab.mjs`)), 2, 'GitHub did not give dead-tab.mjs'],
    ['an empty file', () => source('commands.mjs', ''), 2, 'GitHub did not give commands.mjs'],
    ['a file name with a path', () => source('Dockerfile', 'COPY --chown=node:node agent.mjs ../x.mjs ./\n'), 3, 'unexpected file name'],
    ['a Dockerfile written differently', () => source('Dockerfile', 'COPY . .\n'), 3, 'does not list its files'],
    ['a version that cannot be read', () => source('agent.mjs', '// nothing\n'), 3, 'version of that agent is not readable'],
    ['another version of the libraries', () => source('package.json', '{ "dependencies": { "playwright-core": "1.57.0" } }\n'), 3, 'needs playwright-core 1.57.0'],
    ['an agent that does not start', () => trouble('does not start'), 3, 'does not start: Error: Cannot find module'],
    ['a screen mounted twice', () => writeFileSync(file('home/docker-compose.override.yml'), OVERRIDE.replace(':/agent:ro\n', `:/agent:ro\n      - ./${OLD}:/copy:ro\n`)), 3, 'does not mount'],
  ])('refuses and changes nothing: %s', (_what, prepare, status, why) => {
    prepare();
    const before = [listing(), read('relay.json'), read('home/docker-compose.override.yml')];
    const { code, out, starts } = run('--commit', COMMIT, '--apply');
    expect([code, out]).toEqual([status, expect.stringContaining(`STOP: `)]);
    expect(out).toContain(why);
    expect([starts, listing(), read('relay.json'), read('home/docker-compose.override.yml')]).toEqual([[], ...before]);
  });

  it('refuses to go back when nothing is known, or when the old folder is gone', () => {
    expect(run('--back')).toMatchObject({ code: 3, out: expect.stringContaining('no previous agent is known for s01') });
    writeFileSync(file('home/.agent-before-s01'), 'agent-1.9.0-aaaaaaa\n');
    expect(run('--back')).toMatchObject({ code: 3, out: expect.stringContaining('agent-1.9.0-aaaaaaa is no longer on this host') });
  });

  it('refuses an agent that is already there, and unclear options', () => {
    run('--commit', COMMIT, '--apply');
    expect(run('--commit', COMMIT)).toMatchObject({ code: 3, out: expect.stringContaining(`s01 already runs ${NEW}`) });
    for (const args of [[], ['--commit', 'main'], ['--commit', COMMIT, '--back'], ['--back', '--screen', 's1'], ['--back', '--project', 'x'], ['--all'], ['--commit']]) expect(run(...args).code).toBe(64);
  });
});
