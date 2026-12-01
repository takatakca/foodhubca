// Food Hub screen relay agent: watches ONE platform screen (a Chromium signed in to Uber Eats Orders, DoorDash Order
// Manager…) through Chrome's debugging port, and every 20 s tells Food Hub whether it is up and still signed in.
//   - Reads the page address and title, and Chromium's focus signal during sign-in. Never reads orders or types anything.
//   - Reloads its tracked page when it goes blank or crashes, or when Food Hub asks ("Reload").
//   - Never signs in: when the platform shows its sign-in page, it reports "login" and the owner signs in in the screen.
// Settings (environment): see docs/PLATFORM_SCREENS.md.
import { chromium } from 'playwright-core';
import { allowedUrl, commandsFor, matchScreenPage } from './commands.mjs';

import { currentPortalEntry, isWebOrderView } from './portals.mjs';

const env = (k, d = '') => (process.env[k] ?? d).trim();
const FOODHUB_URL = env('FOODHUB_URL').replace(/\/+$/, '');
const TOKEN = env('FOODHUB_SCREENS_AGENT_TOKEN');
const SCREEN_ID = env('SCREEN_ID');
const START_URL = currentPortalEntry(null, env('SCREEN_START_URL'));
const CDP_URL = env('CDP_URL', 'http://127.0.0.1:9222');
const EVERY_MS = Math.max(10, Number(env('HEARTBEAT_SECONDS', '20')) || 20) * 1000;
const VERSION = 'agent-1.2.0';

if (!FOODHUB_URL || !TOKEN || !SCREEN_ID) {
  console.error('Missing FOODHUB_URL, FOODHUB_SCREENS_AGENT_TOKEN or SCREEN_ID.');
  process.exit(1);
}

let browser = null;
let targetUrl = START_URL;
let trackedPage = null;
const otherTabs = new WeakSet();
let autoReloads = 0;
let badChecks = 0;
let ambiguousSignIn = false;

async function connection() {
  if (!browser || !browser.isConnected()) browser = await chromium.connectOverCDP(CDP_URL, { timeout: 10_000 });
  return browser;
}

const isBlank = (url) => !url || url === 'about:blank';
const isCrash = (url) => url.startsWith('chrome-error://');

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
  const root = pages.includes(trackedPage)
    ? candidates.find(candidate => candidate.tab === trackedPage)
    : candidates.filter(candidate => !candidate.opener && !otherTabs.has(candidate.tab)).sort((a, b) => b.priority - a.priority)[0];
  if (!root) return null;
  const children = candidates.filter(candidate => candidate.opener === root.tab);
  // If the merchant window closes, an already-unrelated tab must not become the new command target.
  for (const tab of pages) {
    if (tab !== root.tab) otherTabs.add(tab);
  }
  const signIns = children.filter(child => child.state === 'login');
  if (!signIns.length) return { root, observed: root };
  // A background or minimized login window alone does not justify a login alert. Commands still target the root.
  const related = [root, ...signIns];
  const focus = await Promise.all(related.map(candidate => hasNativeFocus(candidate.tab)));
  const focused = related.filter((_, i) => focus[i] === true);
  if (!focus.includes(null) && focused.length === 1) return { root, observed: focused[0] };
  return { root, observed: root, ambiguous: true };
}

async function inspect() {
  let p = null;
  try {
    const active = await connection();
    const pages = active.contexts().flatMap((context) => context.pages());
    const match = await selectPages(pages);
    if (match?.ambiguous && !ambiguousSignIn) {
      console.log('Sign-in window open; foreground unconfirmed. Omitting the page title until focus is clear.');
    }
    ambiguousSignIn = Boolean(match?.ambiguous);
    if (!match) {
      const url = trackedPage && pages.includes(trackedPage) ? trackedPage.url() : null;
      p = url !== null && (isBlank(url) || isCrash(url)) ? trackedPage : null;
      return { p, state: url && isCrash(url) ? 'crashed' : 'blank', url: null, title: null };
    }
    const { root, observed } = match;
    trackedPage = root.tab;
    // A closing or frozen sign-in popup must never trigger automatic recovery of its healthy opener.
    p = observed === root ? root.tab : null;
    const title = match.ambiguous ? null : await Promise.race([observed.tab.title(), new Promise((_, rej) => setTimeout(() => rej(new Error('page frozen')), 8000))]);
    // If it navigated while getting the title, recheck on the next heartbeat.
    if (observed.tab.isClosed() || observed.url !== observed.tab.url()) return { p: null, state: 'blank', url: null, title: null };
    const address = new URL(observed.url);
    // Older hubs read any bracketed title as a waiting-order count. Do not send that badge on an unverified view.
    const orderCountUncertain = observed.state === 'ok' && !isWebOrderView(observed.url, title);
    const reportedTitle = observed.state === 'login' || orderCountUncertain ? title?.replace(/^(?:\s*\(\d{1,3}\+?\)\s*)+/, '') ?? null : title;
    return { p: root.tab, state: observed.state, url: address.origin + address.pathname, title: reportedTitle,
      foregroundUncertain: match.ambiguous, orderCountUncertain: orderCountUncertain || undefined };
  } catch (e) {
    return { p, state: 'crashed', url: null, title: null, error: e instanceof Error ? e.message : String(e) };
  }
}

async function recover(p) {
  if (!p || p.isClosed()) return;
  const url = p.url();
  try {
    if (matchScreenPage(targetUrl, url)) {
      autoReloads++;
      await p.reload({ timeout: 30_000 });
    } else if ((isBlank(url) || isCrash(url)) && allowedUrl(targetUrl)) {
      autoReloads++;
      await p.goto(targetUrl, { timeout: 30_000 });
    }
  } catch (e) { console.error('reload failed:', e instanceof Error ? e.message : e); }
}

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try { await report(); } finally { running = false; }
}

async function report() {
  const r = await inspect();
  badChecks = r.state === 'crashed' || r.state === 'blank' ? badChecks + 1 : 0;
  if (badChecks >= 2) { await recover(r.p); badChecks = 0; }
  try {
    const res = await fetch(`${FOODHUB_URL}/api/foodhub/screens/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ version: VERSION, screens: [{ id: SCREEN_ID, state: r.state, title: r.title, url: r.url, autoReloads, foregroundUncertain: r.foregroundUncertain, orderCountUncertain: r.orderCountUncertain }] }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { console.error(`Food Hub answered ${res.status}: ${body.error ?? ''}`); return; }
    if (body.unknown?.includes(SCREEN_ID)) console.error(`Food Hub does not know screen ${SCREEN_ID}: add it in Stores → Platform screens.`);
    // reload, or open a platform's page (its sign-in page): the only two things Food Hub can ask. Nothing is clicked.
    let commandPage = r.p;
    for (const c of commandsFor(body, SCREEN_ID)) {
      if (c.kind === 'refused') { console.error(c.reason); continue; }
      const current = commandPage && !commandPage.isClosed() && matchScreenPage(targetUrl, commandPage.url()) ? commandPage : null;
      if (c.kind === 'reload') {
        if (current) await current.reload({ timeout: 30_000 }).catch(() => {});
      } else {
        // Never replace an unrelated tab. An explicit mode switch can open its own tab in the existing profile.
        const context = (await connection()).contexts()[0];
        commandPage = current ?? (await context?.newPage());
        if (!commandPage) continue;
        trackedPage = commandPage;
        targetUrl = c.url;
        await commandPage.goto(c.url, { timeout: 30_000 }).catch((e) => console.error('open failed:', e instanceof Error ? e.message : e));
      }
    }
  } catch (e) {
    console.error('heartbeat failed:', e instanceof Error ? e.message : e);
  }
}

console.log(`Screen agent ${VERSION} for ${SCREEN_ID} → ${FOODHUB_URL} (every ${EVERY_MS / 1000} s)`);
await tick();
setInterval(tick, EVERY_MS);
