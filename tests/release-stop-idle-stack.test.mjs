import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/release/stop-idle-stack.sh');
const PROJECT = 'idle0123456789abcdefghij';
const ARGS = ['--project', PROJECT, '--containers', '3', '--at-least', '4'];

// A stand-in for docker: "log" is the gateway log, "running" the container list, and "broken" names a failing command.
const DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls"
[ "$(cat "$FAKE_DIR/broken" 2>/dev/null)" = "$1" ] && { echo 'Cannot connect to the Docker daemon' >&2; exit 1; }
case "$1" in
  logs) [ "$2" = "supabase-kong-${PROJECT}" ] || exit 1; cat "$FAKE_DIR/log" ;;
  ps) [ "$4" = "label=com.docker.compose.project=${PROJECT}" ] || exit 9; cat "$FAKE_DIR/running" ;;
  stop) shift 3; [ -e "$FAKE_DIR/stubborn" ] || for id; do sed -i "/^$id$/d" "$FAKE_DIR/running"; done ;;
  *) exit 9 ;;
esac
`;
const line = (status) => `10.0.1.5 - - [22/Dec/2026:09:00:00 +0000] "GET /rest/v1/ HTTP/1.1" ${status} 26 "-" "curl/8"`;
// Lines that are not answers, with numbers that look like a success, and one answer to a request that is not HTTP.
const NOISE = [
  '2026/12/22 09:00:00 [notice] 1#0: start worker process 2122 200 301',
  '2026/12/22 09:00:00 [error] 9#0: *7 refused, client: 10.0.1.5, request: "GET / HTTP/1.1", upstream: "http://10.0.1.9:200/"',
];
const JUNK = '10.0.1.5 - - [22/Dec/2026:09:00:00 +0000] "\\x16\\x03\\x01 200 200" 400 0 "-" "-"';

describe.skipIf(process.platform === 'win32')('stop-idle-stack.sh', () => {
  let dir;
  const file = (name) => join(dir, name);
  const log = (...statuses) => writeFileSync(file('log'), [...NOISE, JUNK, ...statuses.map(line)].join('\n') + '\n');
  const run = (...args) => {
    const result = spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, FAKE_DIR: dir, STOP_LIST_DIR: dir, DOCKER_WAIT_SECONDS: '5' },
    });
    const calls = existsSync(file('calls')) ? readFileSync(file('calls'), 'utf8').trim().split('\n') : [];
    return { code: result.status, out: result.stdout + result.stderr, calls, stops: calls.filter((call) => call.startsWith('stop')) };
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'stop-idle-'));
    mkdirSync(file('x'));
    writeFileSync(file('docker'), DOCKER);
    chmodSync(file('docker'), 0o755);
    writeFileSync(file('running'), 'aaa\nbbb\nccc\n');
    log(401, 401, 401);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('only checks without --apply', () => {
    const { code, out, stops } = run(...ARGS);
    expect(code).toBe(0);
    expect(out).toContain('4 answers, 0 successes');
    expect(out).toContain('CHECK ONLY');
    expect(stops).toEqual([]);
  });

  it('stops exactly the containers of that project, and keeps the list to start them again', () => {
    const { code, out, stops } = run(...ARGS, '--apply');
    expect(code).toBe(0);
    expect(stops).toEqual(['stop -t 60 aaa bbb ccc']);
    expect(out).toContain(`STOPPED: 3 containers of ${PROJECT}. Volumes kept.`);
    expect(readFileSync(file(`stopped-${PROJECT}.txt`), 'utf8')).toBe('aaa\nbbb\nccc\n');
  });

  it.each([
    ['one success', () => log(401, 401, 401, 200), 3, 'has answered someone'],
    ['one redirect', () => log(401, 401, 401, 302), 3, 'has answered someone'],
    ['a log that is too short', () => log(401, 401), 3, 'it proves nothing'],
    ['an empty log', () => writeFileSync(file('log'), ''), 3, 'it proves nothing'],
    ['a log Docker cannot read', () => writeFileSync(file('broken'), 'logs'), 2, 'not readable'],
    ['a list Docker cannot read', () => writeFileSync(file('broken'), 'ps'), 2, 'not readable'],
    ['one container too few', () => writeFileSync(file('running'), 'aaa\nbbb\n'), 3, 'expected 3 running containers'],
    ['one container too many', () => writeFileSync(file('running'), 'aaa\nbbb\nccc\nddd\n'), 3, 'expected 3 running containers'],
    ['nothing running', () => writeFileSync(file('running'), ''), 3, 'expected 3 running containers'],
  ])('stops nothing when it finds %s', (_name, change, expected, reason) => {
    change();
    const { code, out, stops } = run(...ARGS, '--apply');
    expect(code).toBe(expected);
    expect(out).toContain(reason);
    expect(stops).toEqual([]);
  });

  it.each([
    ['fails', () => writeFileSync(file('broken'), 'stop'), 'did not stop them all'],
    ['leaves one running', () => writeFileSync(file('stubborn'), ''), 'still running'],
  ])('says so when the stop itself %s', (_name, change, reason) => {
    change();
    const { code, out } = run(...ARGS, '--apply');
    expect(code).toBe(2);
    expect(out).toContain(reason);
    expect(out).toContain(`docker stop -t 60 $(cat ${file(`stopped-${PROJECT}.txt`)})`);
    expect(out).not.toContain('STOPPED');
  });

  it.each([
    ['no project', ['--containers', '3', '--at-least', '4']],
    ['a project name with a wildcard', ['--project', 'idle*', '--containers', '3', '--at-least', '4']],
    ['no container count', ['--project', PROJECT, '--at-least', '4']],
    ['no floor', ['--project', PROJECT, '--containers', '3', '--at-least', '0']],
    ['an unknown option', [...ARGS, '--force']],
  ])('refuses %s', (_name, args) => {
    const { code, calls } = run(...args, '--apply');
    expect(code).toBe(64);
    expect(calls).toEqual([]);
  });
});
