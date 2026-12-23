// Food Hub screen relay agent: watches ONE platform screen (a Chromium signed in to Uber Eats Orders, DoorDash Order
// Manager…) through Chrome's debugging port, and every 20 s tells Food Hub whether it is up and still signed in.
//   - Reads the page address and title, and Chromium's focus signal during sign-in. Never types or clicks anything.
//   - Reads the orders the page itself loads ONLY when the owner switched capture on (order-capture.mjs); off by default.
//   - Reloads its tracked page when it goes blank or crashes, or when Food Hub asks ("Reload"). A page killed for lack
//     of memory is brought back through the browser itself (dead-tab.mjs). With no tab on the
//     assigned portal it takes over an EMPTY tab (or opens one) and goes to the portal; a tab on another site is never
//     replaced. A page that keeps failing is retried less and less often (2, 4, 8, 16, then 30 checks).
//   - Signs in only on Food Hub's explicit "login-fill" command, only on the assigned provider's login page,
//     using secret relay-host environment variables (owner directive 2026-12-14). Hard-stops on MFA/code.
// Settings (environment): see docs/PLATFORM_SCREENS.md.
import { chromium } from 'playwright-core';
import { allowedUrl, assignedOpenAllowed, assignmentTarget, commandsFor, isEmptyTab, matchScreenPage, recoveryTab, recoveryWaitChecks } from './commands.mjs';

import { currentPortalEntry, isWebOrderView } from './portals.mjs';
import { readFileSync } from 'node:fs';
import { calibrationLog, captureMode, loadRules } from './order-capture.mjs';
import { captureRequests } from './capture-request.mjs';
import { loginFill } from './login-fill.mjs';
import { listTabs, loadAgain } from './dead-tab.mjs';
import { keepLess } from './light-network.mjs';

const env = (k, d = '') => (process.env[k] ?? d).trim();
const FOODHUB_URL = env('FOODHUB_URL').replace(/\/+$/, '');
const TOKEN = env('FOODHUB_SCREENS_AGENT_TOKEN');
const SCREEN_ID = env('SCREEN_ID');
const START_URL = currentPortalEntry(null, env('SCREEN_START_URL'));
const CDP_URL = env('CDP_URL', 'http://127.0.0.1:9222');
const EVERY_MS = Math.max(10, Number(env('HEARTBEAT_SECONDS', '20')) || 20) * 1000;
const VERSION = 'agent-1.9.4';

if (!FOODHUB_URL || !TOKEN || !SCREEN_ID) {
  console.error('Missing FOODHUB_URL, FOODHUB_SCREENS_AGENT_TOKEN or SCREEN_ID.');
  process.exit(1);
}

if (!keepLess()) console.error('Playwright is built differently: this agent and its browser will use more memory (light-network.mjs).');

let browser = null;
let targetUrl = START_URL;
let recoveryUrl = START_URL;
let assignmentKey = null;
let assignmentChecked = false;
let assignmentProtocolSeen = false;
let trackedPage = null;
const otherTabs = new WeakSet();
let autoReloads = 0;
let badChecks = 0;
// Recoveries since the screen was last steadily fine: sets how long the next one waits (recoveryWaitChecks).
let recoveries = 0;
let goodChecks = 0;
const STEADY_CHECKS = 15;
let lastWhy = null;
let ambiguousSignIn = false;

// ---- Order capture (order-capture.mjs): off unless Food Hub allows this platform AND a rules file is present ----
// Food Hub's answer is read again every few minutes: the owner's switch works both ways without restarting the agent.
const RULES_FILE = env('SCREEN_ORDER_RULES');
const CALIBRATE = /^(1|true|on|yes)$/i.test(env('SCREEN_CALIBRATE'));
const CALIBRATION_ORIGINS = env('SCREEN_CALIBRATION_ORIGINS').split(',').map((origin) => origin.trim()).filter(Boolean);
const CAPTURE_CHECK_MS = Math.max(20, Number(env('SCREEN_CAPTURE_CHECK_SECONDS', '300')) || 300) * 1000;
let captureRules = [];
let allowedChannels = null;
let platformNow = env('SCREEN_PLATFORM');
let captureCheckedAt = 0;
let permissionUnavailable = false;
let heartbeatHeld = false;
let mode = { platform: null, capture: false, calibrate: false };
let bindingRevision = null;
let captureOrigin = null;
const shapes = calibrationLog();
const watched = new WeakSet();
const killed = new WeakSet();
let listening = null; // The page whose requests are heard (listen), or null.
const reader = captureRequests({
  screenId: SCREEN_ID,
  post: (body) => fetch(`${FOODHUB_URL}/api/foodhub/screens/orders`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(60_000),
  }),
  onCalibration: (url, payload) => {
    const line = shapes.line(url, payload);
    if (line) console.log(`Calibration: ${line}`);
  },
  onTaken: (counts) => {
    // Keep the 2xx duplicate guard. An uncertain receipt needs reconciliation, never a blind resend.
    if (counts.unverified || counts.enteredWithoutClover || counts.kept) {
      console.error('Order capture requires reconciliation. Check the provider, Food Hub and Clover before retrying.', counts);
    } else console.log('Order capture receipts reported by Food Hub', counts);
  },
  onRejected: (status) => {
    console.error(`Order capture: Food Hub answered ${status}.`);
    if (status === 409 || status === 503) {
      // Fail closed immediately. Obtain fresh permission AND a heartbeat on the next tick
      // instead of treating a transient rejection as a five-minute administrative denial.
      heartbeatHeld = true;
      permissionUnavailable = true;
      allowedChannels = [];
      applyCaptureMode();
    }
  },
});

function loadCaptureRules() {
  if (!RULES_FILE) return;
  try {
    const { rules, error } = loadRules(readFileSync(RULES_FILE, 'utf8'));
    if (error) console.error(`Order capture: ${error}.`);
    captureRules = rules;
  } catch { console.error('Order capture: the rules file could not be read.'); }
}

function applyCaptureMode() {
  const next = captureMode({ platform: platformNow, rules: captureRules, allowed: allowedChannels, calibrate: CALIBRATE });
  if (!bindingRevision) { next.capture = false; next.calibrate = false; }
  if (next.capture !== mode.capture) {
    console.log(next.capture ? `Order capture is ON for ${next.platform} (read-only).`
      : 'Order capture is off for this screen (no rule for its platform, or Food Hub does not allow it).');
  }
  if (next.calibrate !== mode.calibrate) {
    console.log(next.calibrate ? `Calibration is ON for ${next.platform}: JSON shapes of the merchant page are printed, never their values.`
      : 'Calibration is off (Food Hub does not allow capture for this platform).');
  }
  mode = next;
  listen();
  reader.configure({ ...mode, bindingRevision, origin: captureOrigin, rules: captureRules, calibrationOrigins: CALIBRATION_ORIGINS });
}

async function refreshCapture(recovering = false) {
  if (!captureRules.length && !CALIBRATE) return;
  if (permissionUnavailable || ((recovering || heartbeatHeld) && (mode.capture || mode.calibrate)) || Date.now() - captureCheckedAt >= CAPTURE_CHECK_MS) {
    captureCheckedAt = Date.now();
    try {
      const res = await fetch(`${FOODHUB_URL}/api/foodhub/screens/orders`, { headers: { authorization: `Bearer ${TOKEN}` }, redirect: 'error', signal: AbortSignal.timeout(10_000) });
      const permission = res.ok ? await res.json() : null;
      if (!Array.isArray(permission?.channels) || permission.ok === false || permission.error || permission.partial) {
        throw new Error('Missing capture permission');
      }
      allowedChannels = permission.channels;
      permissionUnavailable = false;
    } catch {
      // A failed lookup is distinct from an explicit empty allowlist. Retry next tick
      // before navigating, or the page's only response could be lost during the outage.
      permissionUnavailable = true;
      allowedChannels = [];
      console.error('Order capture: Food Hub could not be asked.');
    }
  }
  applyCaptureMode();
}

async function onResponse(response) {
  let page;
  try { page = response.frame().page(); } catch { return; } // a service worker's request has no frame
  try {
    if (page !== trackedPage) return;
    await reader.respond(response);
  } catch { console.error('Order capture failed.'); }
}

// Keep each request on its original merchant document through JSON parsing and every batch.
// A SPA may start its first fetch before it replaces a loading title. Wait briefly only for
// that transition, never for a login, a new navigation or a history view to become eligible.
let viewEpoch = 0;
let obscured = false;

async function liveView(page, address, epoch, phase) {
  const current = () => page === trackedPage && !heartbeatHeld && !obscured && viewEpoch === epoch && !page.isClosed()
    && page.url() === address && matchScreenPage(targetUrl, address)?.state === 'ok';
  try {
    for (let i = 0; current(); i++) {
      const title = await Promise.race([page.title(), new Promise(resolve => setTimeout(() => resolve(null), 1500))]);
      if (!current() || title == null) return false;
      if (isWebOrderView(address, title)) return true;
      if (phase === 'send' || i >= 10 || !/^(?:(?:loading|chargement)[.… ]*|uber eats|doordash(?: merchant portal)?)?$/i.test(title.trim())) return false;
      if (phase === 'request') return true; // A loading title must settle before JSON is read.
      await page.waitForTimeout(150);
    }
  } catch { /* Lost browser or frozen tab. */ }
  return false;
}

function onRequest(request) {
  const page = listening;
  if (page !== trackedPage || heartbeatHeld || obscured || (!mode.capture && !mode.calibrate)) return;
  // Embedded history and login frames belong to this Page too. Only the top-level order app qualifies.
  try { if (request.frame() !== page.mainFrame()) return; } catch { return; }
  const address = page.url();
  if (matchScreenPage(targetUrl, address)?.state !== 'ok') return;
  const epoch = viewEpoch;
  reader.observe(request, phase => liveView(page, address, epoch, phase));
}

/**
 * Hears what the merchant window asks its server only while capture or calibration is on: Playwright keeps thousands of
 * the requests it announces, with their answers (light-network.mjs).
 */
function listen() {
  const page = mode.capture || mode.calibrate ? trackedPage : null;
  if (page === listening) return;
  for (const [event, hear] of [['request', onRequest], ['response', onResponse]]) {
    listening?.off(event, hear);
    page?.on(event, hear);
  }
  listening = page;
}

/** Follows the merchant window only (never another tab), once. */
function watch(page) {
  listen();
  if (!page || watched.has(page)) return;
  watched.add(page);
  page.on('framenavigated', frame => {
    if (page === trackedPage && frame === page.mainFrame()) viewEpoch++;
  });
  page.on('popup', () => { if (page === trackedPage) { obscured = true; viewEpoch++; } });
  page.on('crash', () => killed.add(page));
}

async function connection() {
  if (!browser || !browser.isConnected()) browser = await chromium.connectOverCDP(CDP_URL, { timeout: 10_000 });
  return browser;
}

const isBlank = (url) => !url || url === 'about:blank';
const isCrash = (url) => url.startsWith('chrome-error://');

// A heartbeat deadline only ends our wait. Playwright still holds a callback
// until the browser replies. Reusing the old result could observe the wrong
// document, so refuse repeated inspections instead of joining the old promise.
class InspectionPending extends Error {}
const focusChecks = new WeakSet();
const titleChecks = new WeakSet();
async function inspectOnce(active, tab, read) {
  if (active.has(tab)) throw new InspectionPending();
  active.add(tab);
  try { return await read(); }
  finally { active.delete(tab); }
}

async function hasNativeFocus(tab) {
  let session;
  try {
    session = await tab.context().newCDPSession(tab);
    // Playwright emulates focus on every attached tab. Restore Chromium's own signal without activating any window.
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const { result } = await session.send('Runtime.evaluate', {
      expression: 'document.visibilityState === "visible" && document.hasFocus()', returnByValue: true, timeout: 1500,
    });
    return typeof result.value === 'boolean' ? result.value : null;
  } catch { return null; }
  finally { await session?.detach().catch(() => {}); }
}

async function selectPages(pages) {
  const matches = pages.flatMap((tab) => {
    const url = tab.url();
    const match = matchScreenPage(targetUrl, url);
    return match ? [{ ...match, tab, url }] : [];
  });
  const candidates = await Promise.all(matches.map(async (match) => ({ ...match, opener: await match.tab.opener() })));
  // Keep the window assigned to this screen across redirects. A separate account can be on exactly the same URL.
  const existing = pages.includes(trackedPage);
  const roots = existing ? candidates.filter(candidate => candidate.tab === trackedPage)
    : candidates.filter(candidate => !candidate.opener && !otherTabs.has(candidate.tab));
  // A restarted process has no previous tab identity. Even two official windows can be different accounts.
  if (roots.length > 1) return { ambiguousRoots: true };
  const root = roots[0];
  if (!root) return null;
  const children = candidates.filter(candidate => candidate.opener === root.tab);
  const signIns = children.filter(child => child.state === 'login');
  if (!signIns.length) return { root, observed: root };
  // A background or minimized login window alone does not justify a login alert. Commands still target the root.
  const related = [root, ...signIns];
  const focus = await Promise.all(related.map(({ tab }) => inspectOnce(focusChecks, tab, () => hasNativeFocus(tab))));
  const focused = related.filter((_, i) => focus[i] === true);
  if (!focus.includes(null) && focused.length === 1) return { root, observed: focused[0] };
  return { root, observed: root, ambiguous: true };
}

// opener() and the CDP focus probe can hang indefinitely on a crashed Chromium.
// Only race read-only inspection, never a navigation, command, order POST or full tick.
// Late results from these probes cannot mutate tracking or start another recovery.
async function boundedInspection(probe) {
  let timer;
  try {
    return await Promise.race([probe, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new InspectionPending()), 8000);
    })]);
  } finally { clearTimeout(timer); }
}

let lastInspectionFault = null;
async function inspect() {
  let p = null;
  let stage = 'browser-connection';
  try {
    const active = await connection();
    stage = 'tab-selection';
    const pages = active.contexts().flatMap((context) => context.pages());
    const match = await boundedInspection(selectPages(pages));
    obscured = Boolean(match?.ambiguousRoots || match?.ambiguous || (match?.observed && match.observed.tab !== match.root.tab));
    if (obscured) viewEpoch++;
    if (match?.ambiguousRoots) return { p: null, state: 'ok', url: null, title: null, foregroundUncertain: true };
    if (match?.ambiguous && !ambiguousSignIn) {
      console.log('Sign-in window open; foreground unconfirmed. Omitting the page title until focus is clear.');
    }
    ambiguousSignIn = Boolean(match?.ambiguous);
    if (!match) {
      if (trackedPage && pages.includes(trackedPage)) {
        const url = trackedPage.url();
        p = isBlank(url) || isCrash(url) ? trackedPage : null;
        return { p, state: isCrash(url) ? 'crashed' : 'blank', url: null, title: null,
          fault: isCrash(url) ? 'browser-error-page' : isBlank(url) ? 'blank-tab' : 'no-assigned-tab',
          why: isCrash(url) ? 'the merchant tab shows a browser error page' : isBlank(url) ? 'the merchant tab is empty' : 'the merchant tab left the assigned portal' };
      }
      // No tab was ever followed (a restarted agent, a browser that started before the network was up): an empty tab
      // may be sent to the portal, a new one opened when there is none. A tab on another site is left alone.
      const plan = recoveryTab(pages.map((tab) => tab.url()));
      p = plan.kind === 'adopt' ? pages[plan.index] : null;
      return { p, open: plan.kind === 'open', state: 'blank', url: null, title: null,
        fault: 'no-assigned-tab',
        why: plan.kind === 'none' ? `no tab shows the assigned portal (${pages.length} open${plan.host ? `, one on ${plan.host}` : ''}); nothing is replaced`
          : plan.kind === 'open' ? 'the browser has no tab' : 'no tab shows the assigned portal, an empty tab can be used' };
    }
    const { root, observed } = match;
    // Apply selection only after the probe completes within its deadline.
    for (const tab of pages) if (tab !== root.tab) otherTabs.add(tab);
    trackedPage = root.tab;
    watch(trackedPage);
    // A closing or frozen sign-in popup must never trigger automatic recovery of its healthy opener.
    p = observed === root ? root.tab : null;
    stage = 'page-title';
    const title = match.ambiguous ? null : await boundedInspection(
      inspectOnce(titleChecks, observed.tab, () => observed.tab.title()));
    // If it navigated while getting the title, recheck on the next heartbeat.
    if (observed.tab.isClosed() || observed.url !== observed.tab.url()) return { p: null, state: 'blank', url: null, title: null, fault: 'navigation-changed' };
    const address = new URL(observed.url);
    // Older hubs read any bracketed title as a waiting-order count. Do not send that badge on an unverified view.
    const orderCountUncertain = observed.state === 'ok' && !isWebOrderView(observed.url, title);
    const reportedTitle = observed.state === 'login' || orderCountUncertain ? title?.replace(/^(?:\s*\(\d{1,3}\+?\)\s*)+/, '') ?? null : title;
    return { p: root.tab, state: observed.state, url: address.origin + address.pathname, title: reportedTitle,
      foregroundUncertain: match.ambiguous, orderCountUncertain: orderCountUncertain || undefined };
  } catch (error) {
    viewEpoch++;
    // A slow reply is not evidence that it is safe to navigate, fill or
    // capture. A new page or a fresh successful inspection can clear the hold.
    if (error instanceof InspectionPending) {
      obscured = true;
      // Keep this local. The Hub treats foregroundUncertain as a responsive
      // browser with an ambiguous foreground and preserves the previous state.
      return { p: null, state: 'crashed', url: null, title: null, fault: stage, why: stage, inspectionPending: true };
    }
    if (!p) obscured = true;
    return { p, state: 'crashed', url: null, title: null, fault: stage, why: stage };
  }
}

async function targetId(tab) {
  const session = await tab.context().newCDPSession(tab);
  try { return (await session.send('Target.getTargetInfo')).targetInfo.targetId; }
  finally { await session.detach().catch(() => {}); }
}

/**
 * Brings killed tabs back, each at its own address, then connects afresh: the old connection keeps treating them as
 * dead, even after somebody reloaded one by hand. `page` is the followed tab when it is the one that died.
 * Returns false when no tab is dead and there is nothing to reconnect.
 */
async function revive(page) {
  const tabs = await listTabs(CDP_URL).catch(() => []);
  const dead = tabs.filter(tab => tab.dead);
  if (!page && !dead.length) return false;
  if (dead.length) {
    console.error(`Screen ${SCREEN_ID}: ${dead.length} killed tab(s), loading again.`);
    autoReloads++;
  }
  for (const tab of dead) await loadAgain(CDP_URL, tab).catch(() => console.error('A killed tab did not load.'));
  const same = page ? tabs.filter(tab => tab.url === page.url()) : [];
  const old = browser;
  browser = null;
  await boundedInspection(old?.close()).catch(() => {}); // Only disconnects: this browser was not started here.
  if (same.length !== 1) return true; // The next check chooses the tab, as after any restart.
  for (const tab of (await connection()).contexts().flatMap(context => context.pages())) {
    if (await boundedInspection(targetId(tab)) !== same[0].id) continue;
    trackedPage = tab;
    watch(tab);
    // The orders already on screen come with the first load, which nobody was listening to.
    if (mode.capture || mode.calibrate) await tab.reload({ timeout: 30_000 });
  }
  return true;
}

async function recover(p, open, inspectedUrl) {
  try {
    if (killed.has(p) || (!p && !open)) return await revive(p);
    if (open) {
      if (!allowedUrl(recoveryUrl)) return;
      const contexts = (await connection()).contexts();
      if (contexts.some(context => context.pages().length)) return;
      const tab = await contexts[0]?.newPage();
      if (!tab) return;
      autoReloads++;
      trackedPage = tab;
      watch(tab);
      await tab.goto(recoveryUrl, { timeout: 30_000 });
      return;
    }
    if (!p || p.isClosed() || p.url() !== inspectedUrl) return;
    const url = p.url();
    if (matchScreenPage(targetUrl, url)) {
      autoReloads++;
      await p.reload({ timeout: 30_000 });
    } else if (isEmptyTab(url) && allowedUrl(recoveryUrl)) {
      autoReloads++;
      trackedPage = p;
      watch(p);
      await p.goto(recoveryUrl, { timeout: 30_000 });
    }
  } catch { console.error('Screen recovery failed during navigation.'); }
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try { await report(); } finally { running = false; }
}

async function heartbeat(screens) {
  const res = await fetch(`${FOODHUB_URL}/api/foodhub/screens/heartbeat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ version: VERSION, assignmentFor: SCREEN_ID, screens }),
    redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Food Hub answered ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body?.commands) || !Array.isArray(body?.unknown) || body.ok === false || body.partial || body.error) throw new Error('Unrecognized Food Hub heartbeat reply');
  if (body.unknown.includes(SCREEN_ID)) {
    console.error(`Food Hub does not know screen ${SCREEN_ID}: add it in Stores → Platform screens.`);
    throw new Error('Screen not registered');
  }
  return body;
}

function readTarget(assignment) {
  if (assignment === undefined) return undefined; // A legacy hub does not send assignments.
  const target = assignment === null ? null : assignmentTarget(assignment, SCREEN_ID, START_URL, env('SCREEN_PLATFORM'));
  if (target === undefined) throw new Error('Invalid assignment for this screen');
  return target;
}

const assignmentId = assignment => assignment === undefined ? null
  : JSON.stringify(assignment && [assignment.platform, assignment.origin, assignment.bindingRevision]);

function applyAssignment(assignment, target, opened = false) {
  if (assignment !== undefined) assignmentProtocolSeen = true;
  if (target === undefined) { assignmentKey = null; bindingRevision = null; captureOrigin = null; applyCaptureMode(); return; }
  const key = assignmentId(assignment);
  if (key === assignmentKey) return;
  assignmentKey = key;
  bindingRevision = /^[a-f0-9]{64}$/.test(assignment?.bindingRevision ?? '') ? assignment.bindingRevision : null;
  captureOrigin = assignment?.origin ?? null;
  // Capture follows the platform Food Hub assigned, not the one this host was installed with.
  if (assignment?.platform) platformNow = assignment.platform;
  applyCaptureMode();
  if (target === targetUrl || (opened && matchScreenPage(target, targetUrl))) return;
  targetUrl = target;
  recoveryUrl = target === START_URL ? START_URL : null;
  trackedPage = null;
  badChecks = 0;
  recoveries = 0;
}

async function report() {
  try {
    if (!assignmentChecked) {
      // Older hubs accept the empty report as a no-op and omit assignment. No observation or queued command is lost.
      const startup = await heartbeat([]);
      applyAssignment(startup.assignment, readTarget(startup.assignment));
      assignmentChecked = true;
    }
    const r = await inspect();
    // A healthy heartbeat is possible with a broken browser. Never log the URL, title or exception.
    if (r.fault && r.fault !== lastInspectionFault) console.error('Screen inspection failed at', r.fault);
    lastInspectionFault = r.fault ?? null;
    const bad = r.state === 'crashed' || r.state === 'blank';
    // Said once per change, for the relay log (hosts only, never a path, a title or an order).
    const why = bad ? `${r.state}: ${r.why ?? 'unknown'}` : null;
    if (why !== lastWhy) { if (why) console.error(`Screen ${SCREEN_ID} is ${why}.`); else console.log(`Screen ${SCREEN_ID} answers again (${r.state}).`); lastWhy = why; }
    if (bad) { badChecks++; goodChecks = 0; }
    else { badChecks = 0; if (++goodChecks >= STEADY_CHECKS) recoveries = 0; }
    // Without a connection no page can be read, and one dead tab is enough to refuse them all.
    const recoveryDue = bad && (r.p || r.open || r.fault === 'browser-connection') && badChecks >= recoveryWaitChecks(recoveries);
    const inspectedAssignment = assignmentKey;
    const inspectedUrl = recoveryDue ? r.p?.url() : undefined;
    await refreshCapture(recoveryDue);
    const body = await heartbeat([{ id: SCREEN_ID, state: r.state, title: r.title, url: r.url, autoReloads,
      foregroundUncertain: r.foregroundUncertain, orderCountUncertain: r.orderCountUncertain, capture: mode.capture && !heartbeatHeld && !obscured && !bad ? 'on' : 'off' }]);
    // reload, or open a platform's page (its sign-in page): the only two things Food Hub can ask. Nothing is clicked.
    const desiredTarget = readTarget(body.assignment);
    // A command can navigate synchronously. Suppress traffic from the previous assignment until applied.
    heartbeatHeld = inspectedAssignment !== assignmentId(body.assignment);
    if (heartbeatHeld) viewEpoch++;
    let commandPage = r.p;
    let opened = false;
    const commands = commandsFor(body, SCREEN_ID);
    if (commands.length && killed.has(commandPage)) { // A killed page obeys nothing.
      await revive(commandPage).catch(() => console.error('Screen recovery failed before a command.'));
      commandPage = trackedPage;
    }
    for (const c of commands) {
      if (r.inspectionPending || r.foregroundUncertain || r.fault === 'tab-selection' || r.fault === 'browser-connection') {
        console.error('Screen command refused: merchant window unconfirmed. Recheck before retrying.');
        continue;
      }
      // A hub that has never issued assignments may still send official-site navigation
      // to a monitoring-only agent. Never downgrade to legacy mode after an assignment.
      const legacyNavigation = !assignmentProtocolSeen && body.assignment === undefined
        && !captureRules.length && !CALIBRATE && (c.kind === 'open' || c.kind === 'reload');
      // A deliberate platform change can carry a simultaneous open for its exact new
      // entry. Suppress observation until the new assignment has been installed. Never
      // fill credentials, reload, or use the previous provider on the transition.
      const openNewTarget = heartbeatHeld && c.kind === 'open' && body.assignment
        && desiredTarget && c.url === desiredTarget && !body.assignment.bindingRevision;
      if (permissionUnavailable || (!legacyNavigation && !openNewTarget && (heartbeatHeld || !desiredTarget || !body.assignment))) {
        console.error('Screen command refused: assignment or permission unconfirmed. Recheck before retrying.');
        continue;
      }
      if (c.kind === 'refused') { console.error('Screen command refused.'); continue; }
      if (c.kind === 'open' && !assignedOpenAllowed(body.assignment, c.url)) {
        console.error('Open refused: the portal does not match the assigned platform.');
        continue;
      }
      // A person asked for this from Food Hub: the next automatic recovery waits the short delay again.
      recoveries = 0;
      badChecks = 0;
      const current = commandPage && !commandPage.isClosed() && matchScreenPage(targetUrl, commandPage.url()) ? commandPage : null;
      if (c.kind === 'login-fill') {
        // The command is handed out exactly once. A blank/unmatched tab (Skip's sign-in redirect,
        // a crashed page) must not waste it: go to the assigned portal entry first, let it redirect
        // to its login page, then fill. Only the assigned provider's own entry is ever opened here.
        let fillPage = current;
        if (!fillPage && allowedUrl(targetUrl)) {
          const context = (await connection()).contexts()[0];
          // An empty tab may have left the portal while the heartbeat was in flight.
          if (commandPage && !commandPage.isClosed() && !isEmptyTab(commandPage.url())) continue;
          fillPage = commandPage && !commandPage.isClosed() ? commandPage : await context?.newPage();
          if (fillPage) {
            trackedPage = fillPage;
            watch(fillPage);
            await fillPage.goto(targetUrl, { timeout: 30_000 }).catch(() => console.error('Login-fill open failed.'));
            await fillPage.waitForTimeout(2500);
            if (!matchScreenPage(targetUrl, fillPage.url())) fillPage = null;
          }
        }
        if (fillPage) {
          const result = await loginFill(fillPage, { platform: platformNow, startUrl: targetUrl });
          console.log(`Login-fill ${SCREEN_ID}: ${result.status}.`);
          commandPage = fillPage;
        } else console.error('Login-fill refused: no assigned provider page is open.');
      } else if (c.kind === 'reload') {
        if (current) await current.reload({ timeout: 30_000 }).catch(() => {});
      } else {
        // Never replace an unrelated tab. An explicit mode switch can open its own tab in the existing profile.
        const context = (await connection()).contexts()[0];
        commandPage = current ?? (await context?.newPage());
        if (!commandPage) continue;
        trackedPage = commandPage;
        watch(commandPage);
        targetUrl = c.url;
        recoveryUrl = c.url;
        opened = true;
        await commandPage.goto(c.url, { timeout: 30_000 }).catch(() => console.error('Screen open failed.'));
      }
    }
    applyAssignment(body.assignment, desiredTarget, opened);
    heartbeatHeld = false;
    // Refresh both permission and binding before a recovery can emit an initial request.
    // A command or reassignment invalidates the old tab plan.
    if (recoveryDue && !commands.length && !permissionUnavailable && inspectedAssignment === assignmentKey && badChecks > 0) {
      if (await recover(r.p, r.open, inspectedUrl) !== false) {
        badChecks = 0;
        recoveries++;
      }
    }
  } catch {
    // Invalidate in-flight responses, but preserve the assignment's duplicate ledger.
    heartbeatHeld = true;
    viewEpoch++;
    console.error('Screen heartbeat or command failed.');
  }
}

console.log(`Screen agent ${VERSION} for ${SCREEN_ID} (every ${EVERY_MS / 1000} s)`);
loadCaptureRules();
await refreshCapture();
await tick();
setInterval(tick, EVERY_MS);
