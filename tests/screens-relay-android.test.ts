// Android-mode relay agent (deploy/screens/agent/android-lib.mjs): reads adb output, decides the heartbeat v2 report.
// The report carries mode "android", the package in front and a COUNT of notifications, never their text.
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { ADB_COMMANDS, decideReport, deviceOnline, parseCount, parseFrontActivity } from '../deploy/screens/agent/android-lib.mjs';

const PKG = 'com.doordash.merchant';
// Shape of `dumpsys activity activities` on Android 14 (no mResumedActivity line any more).
const activities = (pkg: string, act: string) => `ACTIVITY MANAGER ACTIVITIES (dumpsys activity activities)
Display #0 (activities from top to bottom):
  * Task{a1 #12 type=standard A=10123:${pkg} U=0 visible=true}
    * Hist  #0: ActivityRecord{3f2 u0 ${pkg}/${act} t12}
    isSleeping=false
    topResumedActivity=ActivityRecord{3f2 u0 ${pkg}/${act} t12}

  ResumedActivity: ActivityRecord{3f2 u0 ${pkg}/${act} t12}
`;
describe('parseFrontActivity', () => {
  it('reads the package and activity in front, expanding a relative activity', () => {
    expect(parseFrontActivity(activities(PKG, '.ui.MainActivity'))).toEqual({ package: PKG, activity: `${PKG}.ui.MainActivity` });
    expect(parseFrontActivity(activities('com.android.launcher3', 'com.android.launcher3.Launcher'))).toEqual({ package: 'com.android.launcher3', activity: 'com.android.launcher3.Launcher' });
  });
  it('reads the global ResumedActivity line alone, and null for a sleeping device', () => {
    expect(parseFrontActivity(`  ResumedActivity: ActivityRecord{3f2 u0 ${PKG}/.ui.MainActivity t12}\n`)).toEqual({ package: PKG, activity: `${PKG}.ui.MainActivity` });
    expect(parseFrontActivity('Display #0 (activities from top to bottom):\n    isSleeping=true\n')).toBeNull();
  });
  it('falls back to mCurrentFocus and returns null on nothing', () => {
    expect(parseFrontActivity('mCurrentFocus=Window{7a u0 com.ubercab.restaurantmanager/com.ubercab.restaurantmanager.RootActivity}')).toEqual({ package: 'com.ubercab.restaurantmanager', activity: 'com.ubercab.restaurantmanager.RootActivity' });
    expect(parseFrontActivity('')).toBeNull();
    expect(parseFrontActivity(undefined)).toBeNull();
  });
});

// The supported Play Store image runs Android's shell with pipefail. Execute the exact on-device command
// using the Android 13 NotificationShellCmd.list key format, including group suffixes and other apps.
describe.skipIf(process.platform === 'win32')('notification service active-key count', () => {
  function read(keys: string, status = 0) {
    const command = ADB_COMMANDS.notificationCount(PKG)[1];
    return spawnSync('bash', ['-c', `cmd() { [ "$*" = 'notification list' ] || return 2; cat; return ${status}; }; ${command}`], {
      encoding: 'utf8', input: keys,
    });
  }

  it('returns only the number of active entries belonging to the exact merchant package', () => {
    const keys = [
      `0|${PKG}|1|fixture-private|12345`, `0|${PKG}|2|null|12345|group`, `0|${PKG}x|2|null|23456`,
      `0|${PKG}|2147483647|ranker_group|12345|ranker_group`,
    ];
    expect(read(keys.join('\n') + '\n')).toMatchObject({ status: 0, stdout: '2\n', stderr: '' });
    expect(read('')).toMatchObject({ status: 0, stdout: '0\n' });
    expect(read('0|com.example.other|1|null|12345\n')).toMatchObject({ status: 0, stdout: '0\n' });
  });

  it('rejects empty, partial or malformed service responses on failure', () => {
    for (const result of [read('', 1), read(`0|${PKG}|1|null|10123\n`, 1), read('Permission Denial: fixture-private\n')]) {
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe('');
      expect(result.stderr).not.toContain('fixture-private');
    }
  });
});
describe('parseCount (on-device active count)', () => {
  it('reads a bare integer and NaN for anything else', () => {
    expect(parseCount('2\n')).toBe(2);
    expect(parseCount('  0 \n')).toBe(0);
    expect(parseCount('')).toBeNaN();
    expect(parseCount('error: closed')).toBeNaN();
    expect(parseCount('error: closed\n0')).toBeNaN();
  });
});

describe('deviceOnline', () => {
  it('is true only for "device"', () => {
    expect(deviceOnline('device\n')).toBe(true);
    expect(deviceOnline('offline\n')).toBe(false);
    expect(deviceOnline('error: device not found')).toBe(false);
    expect(deviceOnline('')).toBe(false);
  });
});

describe('decideReport (heartbeat v2)', () => {
  const base = { id: 'SCREEN_ID_DOORDASH_2', pkg: PKG, online: true, notifications: 2, autoReloads: 1 };
  it('ok: order app in front → mode android, app = package, waiting = count, no title/url', () => {
    const r = decideReport({ ...base, front: { package: PKG, activity: `${PKG}.ui.MainActivity` } });
    expect(r).toEqual({ id: 'SCREEN_ID_DOORDASH_2', state: 'ok', mode: 'android', autoReloads: 1, app: PKG, waiting: 2 });
    expect(r).not.toHaveProperty('title');
    expect(r).not.toHaveProperty('url');
  });
  it('login: the app’s sign-in activity is in front', () => {
    for (const act of ['.auth.LoginActivity', '.onboarding.WelcomeActivity', '.ui.PhoneVerificationActivity', '.OtpActivity']) {
      expect(decideReport({ ...base, front: { package: PKG, activity: PKG + act } }).state, act).toBe('login');
    }
    // the package name itself never triggers "login" (e.g. com.authapp.merchant)
    expect(decideReport({ ...base, pkg: 'com.authapp.merchant', front: { package: 'com.authapp.merchant', activity: 'com.authapp.merchant.ui.Main' } }).state).toBe('ok');
  });
  it.each([
    ['org.chromium.chrome.browser.customtabs.CustomTabActivity', 'blank'],
    ['org.chromium.chrome.browser.customtabs.AuthTabActivity', 'login'],
    ['org.chromium.chrome.browser.customtabs.features.auth_tab.AuthTabActivity', 'login'],
  ])('treats %s as sign-in only during a merchant handoff', (activity, afterMain) => {
    const front = { package: 'com.android.chrome', activity };
    expect(decideReport({ ...base, front, merchantHandoff: 'sign-in' })).toEqual({
      id: base.id, state: 'login', mode: 'android', autoReloads: 1, app: front.package, waiting: 2,
    });
    expect(decideReport({ ...base, front, merchantHandoff: 'merchant' }).state).toBe(afterMain);
    expect(decideReport({ ...base, front }).state).toBe('blank');
    expect(decideReport({ ...base, front: { ...front, package: 'fixture.browser' }, merchantHandoff: 'sign-in' }).state).toBe('blank');
    expect(decideReport({ ...base, front, online: false, merchantHandoff: 'sign-in' }).state).toBe('crashed');
  });
  it('keeps ordinary Chrome and unrelated auth activities blank even following a merchant app', () => {
    for (const front of [
      { package: 'com.android.chrome', activity: 'org.chromium.chrome.browser.ChromeTabbedActivity' },
      { package: 'fixture.other.app', activity: 'fixture.other.app.CustomTabActivity' },
    ]) expect(decideReport({ ...base, front, merchantHandoff: 'sign-in' }).state).toBe('blank');
  });
  it('blank: home screen or another app in front (app field says which)', () => {
    const r = decideReport({ ...base, front: { package: 'com.android.launcher3', activity: 'com.android.launcher3.Launcher' } });
    expect(r.state).toBe('blank');
    expect(r.app).toBe('com.android.launcher3');
    expect(r).not.toHaveProperty('waiting');
    expect(decideReport({ ...base, front: null }).state).toBe('blank');
  });
  it('crashed: device or adb not answering', () => {
    const r = decideReport({ ...base, online: false, front: null });
    expect(r.state).toBe('crashed');
    expect(r.mode).toBe('android');
  });
  it('reports an unreadable count as unknown and keeps a valid heartbeat for large queues', () => {
    const front = { package: PKG, activity: `${PKG}.Main` };
    expect(decideReport({ ...base, front, notifications: NaN }).waiting).toBeNull();
    expect(decideReport({ ...base, front, notifications: 0 }).waiting).toBe(0);
    expect(decideReport({ ...base, front, notifications: 1000 }).waiting).toBe(999);
  });
});

describe('ADB_COMMANDS: the only actions the agent may take', () => {
  it('reads state and the front activity; counts notifications ON the device; "reload" = am start of the launcher intent; never taps or types', () => {
    expect(ADB_COMMANDS.state).toEqual(['get-state']);
    expect(ADB_COMMANDS.front[1]).toBe('dumpsys');
    const count = ADB_COMMANDS.notificationCount(PKG);
    expect(count[0]).toBe('shell');
    expect(count[1]).toContain('cmd notification list');
    expect(ADB_COMMANDS.toFront(PKG)).toEqual(['shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', PKG]);
    const all = JSON.stringify(ADB_COMMANDS) + JSON.stringify(ADB_COMMANDS.toFront(PKG)) + JSON.stringify(ADB_COMMANDS.wake) + count.join(' ');
    expect(all).not.toMatch(/\btap\b|input text|swipe|install|uninstall|pm clear|settings put|monkey/);
  });
});
