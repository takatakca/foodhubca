import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/release/prepare-image.sh');
const APP = 'app0123456789abcdefghijk';
const NEW = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const NEW_DIGEST = `sha256:${'1'.repeat(64)}`;
const OLD_DIGEST = `sha256:${'2'.repeat(64)}`;
const ARGS = ['--app', APP, '--sha', NEW, '--digest', NEW_DIGEST, '--rollback-sha', OLD, '--rollback-digest', OLD_DIGEST];

// A stand-in for docker: it logs each call and keeps its images in a small text file (reference|revision|digests).
const DOCKER = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls"
case "$(cat "$FAKE_DIR/engine" 2>/dev/null)" in
  hangs) sleep 20 ;;
  fails) echo 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock.' >&2; exit 1 ;;
esac
images="$FAKE_DIR/images"; touch "$images"
case "$1 $2" in
  'image inspect')
    line=$(grep -F "$3|" "$images" | head -1); [ -n "$line" ] || { echo "Error response from daemon: No such image: $3" >&2; exit 1; }
    case "$5" in *revision*) echo "$line" | cut -d'|' -f2 ;; *) echo "$line" | cut -d'|' -f3 ;; esac ;;
  'pull --quiet')
    revision=$(grep -F "$3|" "$FAKE_DIR/registry" | cut -d'|' -f2) ; [ -n "$revision" ] || exit 1
    echo "$3|$revision|$3" >> "$images" ;;
  'container inspect')
    grep -qxF "$3" "$FAKE_DIR/holds" 2>/dev/null || { echo "Error response from daemon: No such container: $3" >&2; exit 1; }
    echo running ;;
  tag*) grep -F "$2|" "$images" | head -1 | sed "s#^[^|]*#$3#" >> "$images" ;;
  'run --detach') echo "$4" >> "$FAKE_DIR/holds" ;;
  *) exit 9 ;;
esac
`;

// A stand-in for curl: the public release address and the branch list answer with whatever the test puts there.
const CURL = `#!/usr/bin/env bash
case "$*" in *info/refs*) cat "$FAKE_DIR/refs" 2>/dev/null || exit 7 ;; *) cat "$FAKE_DIR/served" 2>/dev/null || exit 7; printf '\\n%s' "$(cat "$FAKE_DIR/status" 2>/dev/null || echo 200)" ;; esac
`;
// GitHub's answer to "git ls-remote": the first line carries a zero byte and other branches surround main.
const refs = (sha) => `001e# service=git-upload-pack\n0000015a${sha} HEAD\0multi_ack thin-pack\n003d${'e'.repeat(40)} refs/heads/mainline\n003d${sha} refs/heads/main\n003e${'f'.repeat(40)} refs/pull/9/head\n0000`;
const served = (sha) => JSON.stringify({ ok: true, app: 'foodhub', sha, shortSha: sha.slice(0, 7) });

// Bash and /proc-style files: the production host is Linux, and so is CI.
describe.skipIf(process.platform === 'win32')('prepare-image.sh', () => {
  let dir;
  const file = (name) => join(dir, name);
  const memory = (available, pressure) => {
    writeFileSync(file('proc/meminfo'), `MemTotal: 12247040 kB\nMemAvailable: ${available * 1024} kB\n`);
    writeFileSync(file('proc/pressure/memory'), `some avg10=1.00 avg60=1.00 avg300=99.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=${pressure} total=1\n`);
  };
  const run = (...args) => {
    const result = spawnSync('bash', [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { PATH: `${file('bin')}:${process.env.PATH}`, FAKE_DIR: dir, FOODHUB_PROC_DIR: file('proc'), FOODHUB_IMAGE_REPOSITORY: 'registry.test/foodhub', DOCKER_WAIT_SECONDS: '1' },
    });
    const calls = existsSync(file('calls')) ? readFileSync(file('calls'), 'utf8').trim().split('\n') : [];
    return { code: result.status, out: result.stdout + result.stderr, calls };
  };
  const changes = (calls) => calls.filter((call) => !/^(image|container) inspect /.test(call));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prepare-image-'));
    mkdirSync(file('bin'));
    mkdirSync(file('proc/pressure'), { recursive: true });
    writeFileSync(file('bin/docker'), DOCKER);
    writeFileSync(file('bin/curl'), CURL);
    chmodSync(file('bin/docker'), 0o755);
    chmodSync(file('bin/curl'), 0o755);
    writeFileSync(file('served'), served(OLD));
    writeFileSync(file('refs'), refs(NEW));
    writeFileSync(file('registry'), `registry.test/foodhub@${NEW_DIGEST}|${NEW}\nregistry.test/foodhub@${OLD_DIGEST}|${OLD}\n`);
    writeFileSync(file('images'), `${APP}:${OLD}|${OLD}|${APP}@${OLD_DIGEST}\n`);
    memory(4000, 0.4);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('only reads without --apply', () => {
    const { code, out, calls } = run(...ARGS);
    expect(code).toBe(0);
    expect(out).toContain(`Present: ${APP}:${OLD}`);
    expect(out).toContain(`Missing: ${APP}:${NEW}`);
    expect(out).toContain('CHECK ONLY');
    expect(changes(calls)).toEqual([]);
  });

  it('pulls by digest, checks the revision, then tags and protects both images', () => {
    const { code, out, calls } = run(...ARGS, '--apply');
    expect(code).toBe(0);
    expect(out).toContain('READY: merge nothing, then one "Deploy" in Coolify');
    expect(changes(calls)).toEqual([
      `pull --quiet registry.test/foodhub@${NEW_DIGEST}`,
      `tag registry.test/foodhub@${NEW_DIGEST} ${APP}:${NEW}`,
      `run --detach --name hold-${OLD} --network none --entrypoint sleep ${APP}:${OLD} 86400`,
      `run --detach --name hold-${NEW} --network none --entrypoint sleep ${APP}:${NEW} 86400`,
    ]);
  });

  it('changes nothing more when it runs again', () => {
    run(...ARGS, '--apply');
    writeFileSync(file('calls'), '');
    const again = run(...ARGS, '--apply');
    expect(again.code).toBe(0);
    expect(changes(again.calls.filter(Boolean))).toEqual([]);
  });

  it('brings the rollback image back from the registry when a cleanup removed it', () => {
    writeFileSync(file('images'), '');
    const { code, calls } = run(...ARGS, '--apply');
    expect(code).toBe(0);
    expect(changes(calls).slice(0, 2)).toEqual([
      `pull --quiet registry.test/foodhub@${OLD_DIGEST}`,
      `tag registry.test/foodhub@${OLD_DIGEST} ${APP}:${OLD}`,
    ]);
  });

  it.each([
    ['little memory', 97, 0.4, 'not enough memory'],
    ['memory pressure', 4000, 53.97, 'under memory pressure'],
  ])('refuses before any docker call with %s', (_name, available, pressure, reason) => {
    memory(available, pressure);
    const { code, out, calls } = run(...ARGS, '--apply');
    expect(code).toBe(2);
    expect(out).toContain(reason);
    expect(calls).toEqual([]);
  });

  it('refuses when the memory figures cannot be read', () => {
    rmSync(file('proc/pressure/memory'));
    const { code, calls } = run(...ARGS, '--apply');
    expect(code).toBe(2);
    expect(calls).toEqual([]);
  });

  it.each([
    ['serves another version', () => writeFileSync(file('served'), served('d'.repeat(40))), `serves '${'d'.repeat(40)}'`],
    ['does not answer', () => rmSync(file('served')), 'no readable version'],
    ['answers without a full commit', () => writeFileSync(file('served'), '{"ok":false,"sha":null}'), 'no readable version'],
    ['is right but main has moved', () => writeFileSync(file('refs'), refs('d'.repeat(40))), `main is at '${'d'.repeat(40)}'`],
    ['is right but main cannot be read', () => rmSync(file('refs')), 'an unreadable commit'],
  ])('refuses before any docker call when the site %s', (_name, change, reason) => {
    change();
    const { code, out, calls } = run(...ARGS, '--apply');
    expect(code).toBe(3);
    expect(out).toContain(reason);
    expect(calls).toEqual([]);
  });

  it.each([
    ['wrong app', JSON.stringify({ ok: true, app: 'other', sha: OLD }), '200'],
    ['not ready', JSON.stringify({ ok: false, app: 'foodhub', sha: OLD }), '200'],
    ['invalid JSON', '{"sha":"' + OLD + '"', '200'],
    ['HTTP 503', served(OLD), '503'],
    ['HTTP redirect', served(OLD), '302'],
  ])('refuses invalid release proof: %s', (_name, body, status) => {
    writeFileSync(file('served'), body);
    writeFileSync(file('status'), status);
    const { code, calls } = run(...ARGS, '--apply');
    expect(code).toBe(3);
    expect(calls).toEqual([]);
  });

  // Seen on VPS2 on 2026-12-22: out of memory, Docker left one image lookup unanswered for over a minute.
  it.each([
    ['hangs', 'no usable answer within 1 seconds'],
    ['fails', 'Cannot connect to the Docker daemon'],
  ])('stops, and never calls an image missing, when Docker %s', (engine, reason) => {
    writeFileSync(file('engine'), engine);
    const { code, out, calls } = run(...ARGS, '--apply');
    expect(code).toBe(2);
    expect(out).toContain(reason);
    expect(out).not.toContain('Missing');
    expect(calls).toHaveLength(1);
    expect(changes(calls)).toEqual([]);
  });

  it('never tags or protects an image that carries another commit', () => {
    writeFileSync(file('registry'), `registry.test/foodhub@${NEW_DIGEST}|${'c'.repeat(40)}\n`);
    const { code, out, calls } = run(...ARGS, '--apply');
    expect(code).toBe(3);
    expect(out).toContain('carries revision');
    expect(changes(calls)).toEqual([`pull --quiet registry.test/foodhub@${NEW_DIGEST}`]);
  });

  it.each([
    ['another revision', `${APP}:${OLD}|${'c'.repeat(40)}|${APP}@${OLD_DIGEST}\n`],
    ['another image', `${APP}:${OLD}|${OLD}|${APP}@sha256:${'3'.repeat(64)}\n`],
  ])('stops when the rollback tag on the host is %s', (_name, images) => {
    writeFileSync(file('images'), images);
    const { code, calls } = run(...ARGS, '--apply');
    expect(code).toBe(3);
    expect(changes(calls)).toEqual([]);
  });

  it.each([
    ['a short commit', ['--sha', 'abc1234']],
    ['a tag in place of a digest', ['--digest', 'sha-abc1234']],
    ['the same commit twice', ['--rollback-sha', NEW]],
    ['an unknown option', ['--deploy']],
    ['a missing value', ['--app']],
  ])('refuses %s', (_name, extra) => {
    const { code, calls } = run(...ARGS, ...extra);
    expect(code).toBe(64);
    expect(calls).toEqual([]);
  });
});
