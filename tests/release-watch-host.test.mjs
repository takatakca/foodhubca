import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/release/watch-host.sh');

// One entry per reading: [MiB available, pressure over one minute, processes killed since boot, site answer].
// The stand-in for curl gives the site's answer, then puts the next reading's figures in place.
const CURL = `#!/usr/bin/env bash
n=$(cat "$FAKE_DIR/n"); echo $((n + 1)) > "$FAKE_DIR/n"
cat "$FAKE_DIR/$n/code"
[ -d "$FAKE_DIR/$((n + 1))" ] && cp -r "$FAKE_DIR/$((n + 1))/proc" "$FAKE_DIR"
[ "$(cat "$FAKE_DIR/$n/code")" != 000 ]
`;
const GOOD = [4000, '0.40', 58, 200];

describe.skipIf(process.platform === 'win32')('watch-host.sh', () => {
  let dir;
  const file = (...names) => join(dir, ...names);
  const figures = (base, [mib, pressure, killed]) => {
    mkdirSync(join(base, 'pressure'), { recursive: true });
    writeFileSync(join(base, 'meminfo'), `MemTotal: 12247040 kB\nMemFree: 1 kB\nMemAvailable: ${mib * 1024} kB\n`);
    writeFileSync(join(base, 'pressure/memory'), `some avg10=9 avg60=99.00 avg300=9 total=1\nfull avg10=99.00 avg60=${pressure} avg300=99.00 total=1\n`);
    writeFileSync(join(base, 'vmstat'), `pgfault 1\noom_kill ${killed}\n`);
  };
  const run = (readings, ...args) => {
    readings.forEach((reading, i) => {
      mkdirSync(file(String(i + 1)));
      figures(file(String(i + 1), 'proc'), reading);
      writeFileSync(file(String(i + 1), 'code'), String(reading[3]).padStart(3, '0'));
    });
    if (readings[0]) figures(file('proc'), readings[0]);
    const result = spawnSync('bash', [SCRIPT, ...(args.length ? args : ['--readings', String(readings.length)])], {
      encoding: 'utf8',
      env: { PATH: `${file('bin')}:${process.env.PATH}`, FAKE_DIR: dir, FOODHUB_PROC_DIR: file('proc'), WATCH_PAUSE_SECONDS: '0' },
    });
    const lines = result.stdout.trim().split('\n').filter(Boolean);
    return { code: result.status, lines, last: lines.at(-1), err: result.stderr };
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'watch-host-'));
    mkdirSync(file('bin'));
    writeFileSync(file('n'), '1');
    writeFileSync(file('bin/curl'), CURL);
    writeFileSync(file('bin/docker'), '#!/usr/bin/env bash\ntouch "$FAKE_DIR/docker-was-called"\n');
    for (const name of ['curl', 'docker']) chmodSync(file('bin', name), 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('passes when every reading is good, without calling Docker', () => {
    const { code, lines, last } = run([GOOD, GOOD, GOOD]);
    expect(code).toBe(0);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('1/3  4000 MiB available, pressure 0 %, 0 new kills, site 200');
    expect(last).toMatch(/^PASS: 3 good readings in a row/);
    expect(existsSync(file('docker-was-called'))).toBe(false);
  });

  it('accepts a host that sits exactly on both limits', () => {
    expect(run([[1024, '10.40', 58, 200]]).code).toBe(0);
  });

  it.each([
    ['memory is short', [97, '0.00', 58, 200], '97 MiB available, 1024 needed'],
    ['the host is under memory pressure', [4000, '56.18', 58, 200], 'memory pressure 56 %, limit 10'],
    ['the kernel killed a process', [4000, '0.00', 60, 200], '2 processes killed for lack of memory'],
    ['the site fails', [4000, '0.00', 58, 503], 'the site answered 503'],
    ['the site does not answer', [4000, '0.00', 58, 0], 'the site answered 000'],
  ])('fails at once when %s, and does not read further', (_name, bad, reason) => {
    const { code, last } = run([GOOD, bad, GOOD]);
    expect(code).toBe(1);
    expect(last).toContain('FAIL at reading 2 of 3');
    expect(last).toContain(reason);
    expect(readFileSync(file('n'), 'utf8').trim()).toBe('3');
  });

  it('names every reason of the same reading', () => {
    const { last } = run([[97, '56.18', 58, 503]]);
    expect(last).toContain('97 MiB available, 1024 needed; memory pressure 56 %, limit 10; the site answered 503.');
  });

  it('stops when the host figures cannot be read', () => {
    const { code, err } = run([], '--readings', '3');
    expect(code).toBe(2);
    expect(err).toContain('not readable');
  });

  it.each([[['--readings', '0']], [['--readings', 'soon']], [['--readings']], [['--forever']]])('refuses %j', (args) => {
    expect(run([GOOD], ...args).code).toBe(64);
  });
});
