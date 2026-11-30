import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { ADB_COMMANDS, parseCount } from '../../deploy/screens/agent/android-lib.mjs';

const merchant = 'demo.relay.merchant';
const neighbour = 'demo.relay.neighbour';
const read = pkg => execFileSync('adb', ADB_COMMANDS.notificationCount(pkg), { encoding: 'utf8' });
const broadcast = (pkg, action, id) =>
  execFileSync('adb', ['shell', 'am', 'broadcast', '--include-stopped-packages', '-n', pkg + '/demo.relay.Notice', '-a', action, '--ei', 'id', String(id)]);
async function observe(label, expected) {
  const end = Date.now() + 30_000;
  do {
    const values = [read(merchant), read(neighbour)].map(raw => {
      assert.match(raw, /^\d+\r?\n$/);
      return parseCount(raw);
    });
    if (values.every((value, index) => value === expected[index])) {
      console.log(label, 'merchant/other', values.join('/'));
      return;
    }
    if (Date.now() >= end) {
      // Synthetic IDs only. Do not print notification keys, contents or arbitrary tags.
      execFileSync('adb', ['shell', [
        "cmd notification list | while IFS='|' read -r user app id tag uid; do",
        "case $app in demo.relay.merchant|demo.relay.neighbour)",
        "case $tag in null|ranker_group) tagKind=$tag;; *) tagKind=other;; esac;",
        "case $uid in *'|'*) grouped=yes;; *) grouped=no;; esac;",
        'echo fixture=$app id=$id tagKind=$tagKind grouped=$grouped;; esac; done',
      ].join(' ')], { stdio: 'inherit' });
      assert.deepEqual(values, expected);
    }
    await pause(300);
  } while (true);
}
await observe('Clean install', [0, 0]);
broadcast(neighbour, 'post', 1);
await observe('Other package posts', [0, 1]);
broadcast(merchant, 'post', 1);
broadcast(merchant, 'post', 2);
await observe('Merchant posts two', [2, 1]);
broadcast(merchant, 'post', 1);
await observe('Same ID is updated', [2, 1]);
broadcast(merchant, 'clear', 1);
await observe('One merchant notice cleared', [1, 1]);
broadcast(merchant, 'clear', 2);
await observe('All merchant notices cleared', [0, 1]);
broadcast(neighbour, 'clear', 1);
await observe('Both queues clear', [0, 0]);
const failed = spawnSync('adb', ['shell', 'cmd() { return 4; }; ' + ADB_COMMANDS.notificationCount(merchant)[1]], { encoding: 'utf8' });
assert.notEqual(failed.status, null);
assert.notEqual(failed.status, 0);
assert.equal(failed.stdout.trim(), '');
assert.ok(Number.isNaN(parseCount(failed.stdout)));
console.log('Injected service failure on Android shell: error and unknown count');
