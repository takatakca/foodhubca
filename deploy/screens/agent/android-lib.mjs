// Pure helpers of the Android screen agent (android.mjs): read adb output, decide the screen's state, build the
// heartbeat v2 report. No I/O here, so tests run without a device. Contract: docs/ORDER_SCREENS_RESCUE.md.
//   state  ok      = the order app is in front and the device answers
//          login   = the order app's sign-in activity or a recognized sign-in handoff is in front
//          blank   = another app or the home screen is in front
//          crashed = the device or adb is not answering
//   waiting = COUNT of the order app's notifications. Their text is never read, kept or sent.

export const SIGN_IN_ACTIVITY_RE = /(login|signin|sign_in|auth|onboarding|welcome|phoneverif|otp|password)/i;
const CHROME_CUSTOM_TAB = 'org.chromium.chrome.browser.customtabs.CustomTabActivity';
const CHROME_AUTH_TABS = new Set([
  'org.chromium.chrome.browser.customtabs.AuthTabActivity',
  'org.chromium.chrome.browser.customtabs.features.auth_tab.AuthTabActivity',
]);

/** "mResumedActivity: ActivityRecord{… com.doordash.merchant/.ui.MainActivity t12}" → { package, activity }. */
export function parseFrontActivity(dumpsys) {
  const text = String(dumpsys ?? '');
  const m = /(?:mResumedActivity|mFocusedActivity|topResumedActivity|ResumedActivity)[^\n]*?\s([A-Za-z][\w.]*)\/(\.?[\w.$]+)/.exec(text)
    ?? /mCurrentFocus=Window\{[^}]*\s([A-Za-z][\w.]*)\/(\.?[\w.$]+)/.exec(text);
  if (!m) return null;
  const pkg = m[1];
  const activity = m[2].startsWith('.') ? pkg + m[2] : m[2];
  return { package: pkg, activity };
}

/** The on-device counter returns exactly one unsigned integer, including a confirmed zero. */
export function parseCount(stdout) {
  const text = String(stdout ?? '').trim();
  if (!/^\d+$/.test(text)) return NaN;
  const count = Number(text);
  return Number.isSafeInteger(count) ? count : NaN;
}

/** Device state from `adb get-state` / `adb devices` output. */
export function deviceOnline(getState) {
  return /^\s*device\s*$/m.test(String(getState ?? ''));
}

/**
 * Decide the report for one heartbeat. `front` = parseFrontActivity(), `online` = deviceOnline(), `notifications` =
 * the on-device count. An explicit Chrome Auth Tab can follow the merchant app directly. A generic Custom Tab
 * continues only a sign-in we already observed, since merchant apps can also open help or menus that way.
 */
export function decideReport({ id, pkg, online, front, notifications, autoReloads = 0, merchantHandoff = null }) {
  const chromeLogin = front?.package === 'com.android.chrome' && merchantHandoff !== null && (
    CHROME_AUTH_TABS.has(front.activity) || (merchantHandoff === 'sign-in' && front.activity === CHROME_CUSTOM_TAB)
  );
  let state;
  if (!online) state = 'crashed';
  else if (chromeLogin) state = 'login';
  else if (!front || front.package !== pkg) state = 'blank';
  else if (SIGN_IN_ACTIVITY_RE.test(front.activity.replace(pkg, ''))) state = 'login';
  else state = 'ok';
  const report = { id, state, mode: 'android', autoReloads };
  if (front?.package) report.app = front.package;
  if (state === 'ok' || state === 'login') report.waiting = Number.isSafeInteger(notifications) && notifications >= 0 ? Math.min(999, notifications) : null;
  return report;
}

/** The only adb actions the agent is allowed to take. Nothing is ever tapped or typed. */
export const ADB_COMMANDS = Object.freeze({
  state: ['get-state'],
  front: ['shell', 'dumpsys', 'activity', 'activities'],
  // Android's notification service lists active keys as user|package|id|tag|uid[|group]. Keep keys on the device.
  // pipefail preserves a failed binder call, even when its output was empty or contained some valid keys.
  notificationCount: (pkg) => ['shell', [
    'set -o pipefail; total=$(cmd notification list 2>/dev/null | { count=0;',
    "while IFS='|' read -r user app id tag uid; do",
    "case $user in ''|*[!0-9-]*) exit 1;; esac;",
    "case $id in ''|*[!0-9-]*) exit 1;; esac;",
    "case $uid in '') exit 1;; esac;",
    // Android creates a synthetic group header alongside the actual notifications (NotificationManagerService).
    "case $id:$tag:$uid in '2147483647:ranker_group:'*'|ranker_group') continue;; esac;",
    `case $app in '') exit 1;; '${pkg}') count=$((count + 1));; esac;`,
    'done; echo $count; }) && echo $total',
  ].join(' ')],
  /** "reload": bring the order app back to the front. `am start` of its launcher intent is deterministic and has no side effect (no tap). */
  toFront: (pkg) => ['shell', 'am', 'start', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', pkg],
  wake: ['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'],
});
