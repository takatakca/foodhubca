// End-to-end run of the two relay agents against a fake Food Hub on localhost. Nothing leaves the machine.
//  - agent.mjs (web): a real headless Chromium with a debugging port (the cached Playwright build, when present;
//    optional locally, required in Food Hub CI) → heartbeat state/title/url, "login" on a sign-in address,
//    and the "reload" command honoured.
//  - android.mjs: a fake `adb` on PATH (deterministic) → heartbeat v2 (mode, app, waiting count), "login" and "blank"
//    decisions, and "reload" = bring the app to the front, nothing else.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const AGENT_DIR = path.resolve(__dirname, '../deploy/screens/agent');
const TOKEN = 'test-token-' + 'x'.repeat(24);
const win = process.platform === 'win32';

type Beat = { headers: Record<string, string | string[] | undefined>; body: any };
type Command = { id: string; kind: 'reload' } | { id: string; kind: 'open'; url: string };

/** A fake Food Hub: records heartbeats, answers with the commands queued for a screen. */
function fakeFoodHub() {
  const beats: Beat[] = [];
  const queue: Command[] = [];
  const hubConfig: { assignment?: { id: string; platform: string; origin: string } } = {};
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url !== '/api/foodhub/screens/heartbeat') { res.writeHead(404).end(); return; }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401).end(JSON.stringify({ error: 'bad token' })); return; }
      const body = JSON.parse(raw);
      if (!body.screens.length) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ commands: [], unknown: [], ...hubConfig }));
        return;
      }
      beats.push({ headers: req.headers, body });
      const commands = queue.splice(0);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ commands, unknown: [], ...hubConfig }));
    });
  });
  return {
    beats, queue, server, hubConfig,
    listen: () => new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as any).port))),
    waitFor: async (pred: (b: Beat) => boolean, ms = 15_000, from = 0) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { const b = beats.slice(from).find(pred); if (b) return b; await new Promise((r) => setTimeout(r, 100)); }
      throw new Error(`no heartbeat matched within ${ms} ms; got ${JSON.stringify(beats.map((b) => b.body.screens[0]))}`);
    },
  };
}

/** A tiny "platform" site: /orders (title "(2) Orders"), /login (sign-in page). */
function fakePlatform() {
  const server = createServer((req, res) => {
    const title = req.url?.startsWith('/login') ? 'Sign in' : '(2) Orders';
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>${title}</title><h1>${title}</h1>`);
  });
  return { server, listen: () => new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as any).port))) };
}

const kill = (p: ChildProcess | null) => { if (p && !p.killed) { try { p.kill(); } catch { /* gone */ } } };
const logsOf = (p: ChildProcess, into: string[]) => { p.stdout?.on('data', (d) => into.push(String(d))); p.stderr?.on('data', (d) => into.push(String(d))); };

// ---------------------------------------------------------------- web agent (real Chromium when available)
// The agent's own dependency (playwright-core) launches the Chromium it finds (Playwright's cached build, or
// CHROME_PATH). The CI job installs that lockfile and requires a browser; local runs may omit it.
const chromePath = [
  process.env.CHROME_PATH,
  path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright', 'chromium-1140', 'chrome-win', 'chrome.exe'),
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
].find((p) => p && existsSync(p));
const haveAgentDeps = existsSync(path.join(AGENT_DIR, 'node_modules', 'playwright-core'));

const requireRelayChromium = process.env.REQUIRE_RELAY_CHROMIUM === '1';
if (requireRelayChromium && (!chromePath || !haveAgentDeps)) {
  throw new Error('Web relay tests require an installed Chrome or Chromium and npm ci --prefix deploy/screens/agent.');
}

// A local sandbox may refuse browser launch; CI must surface that failure.
let launchRefused = '';
describe.skipIf(!chromePath || !haveAgentDeps)('agent.mjs (web) end to end', () => {
  const hub = fakeFoodHub(); const site = fakePlatform();
  let browser: BrowserContext; let agent: ChildProcess | null = null;
  let newTab: Page; let unrelated: Page; let orderPage: Page;
  let internalUrl: string;
  const logs: string[] = []; let cdpPort = 0; let sitePort = 0; let hubPort = 0;
  const profile = mkdtempSync(path.join(tmpdir(), 'fh-screen-'));
  const login = 'https://auth.uber.com/v2/';
  const flowUrl = login + '?state=fixture-flow#fixture-step';
  const uberOrders = 'https://merchants-beta.ubereats.com/';
  const merchantStart = 'https://merchants.ubereats.com/manager';

  function startAgent(startUrl: string) {
    agent = spawn(process.execPath, ['agent.mjs'], {
      cwd: AGENT_DIR,
      env: { ...process.env, FOODHUB_URL: `http://127.0.0.1:${hubPort}`, FOODHUB_SCREENS_AGENT_TOKEN: TOKEN, SCREEN_ID: 'SCREEN_ID_TEST_1', SCREEN_START_URL: startUrl, CDP_URL: `http://127.0.0.1:${cdpPort}`, HEARTBEAT_SECONDS: '10' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    logsOf(agent, logs);
  }

  async function stopAgent() {
    if (!agent || agent.exitCode !== null || agent.signalCode !== null) return;
    const stopped = new Promise(resolve => agent!.once('exit', resolve));
    kill(agent);
    await stopped;
  }

  beforeAll(async () => {
    const startedAt = Date.now();
    const stage = (message: string) => console.info(`[relay web fixture +${Date.now() - startedAt}ms] ${message}`);
    stage('Starting the local merchant and Food Hub servers');
    sitePort = await site.listen(); hubPort = await hub.listen();
    stage('Loading Playwright and launching Chromium');
    const { chromium } = await import(/* @vite-ignore */ path.join(AGENT_DIR, 'node_modules', 'playwright-core', 'index.mjs'));
    let ctx;
    try { ctx = await chromium.launchPersistentContext(profile, { executablePath: chromePath, headless: true, args: ['--remote-debugging-port=0', '--no-sandbox', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] }); }
    catch (e) {
      if (requireRelayChromium) throw e;
      launchRefused = e instanceof Error ? e.message.split('\n')[0] : String(e);
      console.warn('web agent e2e skipped: browser launch refused here —', launchRefused);
      return;
    }
    browser = ctx;
    stage('Reading the debugging port and installing local routes');
    // Chromium chooses and holds an available port, and publishes it in this fixture's private profile.
    cdpPort = Number(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
    if (!Number.isInteger(cdpPort) || cdpPort <= 0 || cdpPort > 65535) throw new Error('Chromium did not publish a valid debugging port.');
    await browser.route('**/*', (route) => {
      const url = route.request().url();
      if (url === login || url === flowUrl.split('#')[0]) return route.fulfill({ contentType: 'text/html', body: '<title>Sign in</title>' });
      if (url === uberOrders || url === 'https://merchants.ubereats.com/orders' || url === 'https://merchant-portal.doordash.com/merchant/orders/active') return route.fulfill({ contentType: 'text/html', body: '<title>(2) Orders</title>' });
      if (url === merchantStart) return route.fulfill({ contentType: 'text/html', body: '<title>(9) Messages</title>' });
      if (url === `http://127.0.0.1:${hubPort}/other`) return route.fulfill({ contentType: 'text/html', body: '<title>(9) Unrelated</title>' });
      return url.startsWith(`http://127.0.0.1:${sitePort}/`) ? route.continue() : route.abort();
    });
    stage('Opening an internal browser tab');
    newTab = browser.pages()[0] ?? (await browser.newPage());
    // Debian Chromium may commit chrome://newtab/ as about:blank in a persistent headless
    // profile. In that case use a real internal address and still prove the agent leaves it alone.
    await newTab.goto('chrome://newtab/', { waitUntil: 'commit' });
    if (newTab.url() === 'about:blank') await newTab.goto('chrome://version/', { waitUntil: 'commit' });
    internalUrl = newTab.url();
    expect(internalUrl).toMatch(/^chrome:/);
    stage('Starting the web relay agent');
    startAgent(`http://127.0.0.1:${sitePort}/orders`);
  // A cold Chromium launch on the hosted CI runner, beside the rest of the suite, took 15 to 18 s and once 47.5 s
  // (PR #318). The budget leaves room for that load; a launch that hangs still fails here.
  }, 120_000);
  afterAll(async () => { kill(agent); await browser?.close().catch(() => {}); hub.server.close(); site.server.close(); rmSync(profile, { force: true, recursive: true }); });

  it('reports an internal browser tab as unavailable without navigating it', async ({ skip }) => {
    if (launchRefused) skip();
    const b = await hub.waitFor(() => true);
    expect(b.body.screens[0]).toMatchObject({ id: 'SCREEN_ID_TEST_1', state: 'blank', title: null, url: null, autoReloads: 0 });
    expect(browser.pages()).toEqual([newTab]);
    expect(newTab.url()).toBe(internalUrl);
  });

  it('reports the configured order tab and ignores the other tabs', async ({ skip }) => {
    if (launchRefused) skip();
    await newTab.goto(`http://127.0.0.1:${hubPort}/other`);
    unrelated = newTab;
    const lastBeat = hub.beats.length;
    const blank = await hub.waitFor((x) => hub.beats.indexOf(x) >= lastBeat, 20_000);
    expect(blank.body.screens[0]).toMatchObject({ state: 'blank', title: null, url: null, autoReloads: 0 });
    orderPage = await browser.newPage();
    await orderPage.goto(`http://127.0.0.1:${sitePort}/orders`);
    const b = await hub.waitFor((x) => x.body.screens?.[0]?.state === 'ok', 25_000);
    const s = b.body.screens[0];
    expect(s).toMatchObject({ id: 'SCREEN_ID_TEST_1', state: 'ok', title: 'Orders', orderCountUncertain: true, autoReloads: 0 });
    expect(s.url).toContain(`127.0.0.1:${sitePort}/orders`);
    expect(b.body.version).toMatch(/^agent-/);
  }, 50_000);

  it('honours a "reload" command from Food Hub (page reloaded, not navigated elsewhere)', async ({ skip }) => {
    if (launchRefused) skip();
    const before = hub.beats.length;
    hub.queue.push({ id: 'SCREEN_ID_TEST_1', kind: 'reload' });
    const b = await hub.waitFor((x) => hub.beats.indexOf(x) > before, 25_000);
    // the next beat still comes from the same page; the agent never changed its address
    const after = await hub.waitFor((x) => hub.beats.indexOf(x) > hub.beats.indexOf(b), 25_000);
    expect(after.body.screens[0].url).toContain('/orders');
    expect(after.body.screens[0].state).toBe('ok');
  }, 60_000);

  it('switches to the provider sign-in, then reports the provider’s idle merchant page', async ({ skip }) => {
    if (launchRefused) skip();
    // When only an unrelated tab remains, an authorized open creates the provider tab in this profile.
    await orderPage.close();
    hub.queue.push({ id: 'SCREEN_ID_TEST_1', kind: 'open', url: login });
    const signedOut = await hub.waitFor((x) => x.body.screens[0].state === 'login', 30_000);
    expect(signedOut.body.screens[0]).toMatchObject({ url: login, title: 'Sign in' });
    expect(unrelated.url()).toBe(`http://127.0.0.1:${hubPort}/other`);
    const providerPage = browser.pages().find((p) => p.url() === login);
    expect(providerPage).toBeDefined();
    await providerPage!.goto(uberOrders);
    const idle = await hub.waitFor((x) => x.body.screens[0].url === uberOrders, 20_000);
    expect(idle.body.screens[0]).toMatchObject({ state: 'ok', title: '(2) Orders', url: uberOrders });
    expect(idle.body.screens[0]).not.toHaveProperty('orderCountUncertain');
  }, 55_000);

  it('withholds an old orders badge while an unreported fragment selects history, then resumes the order view', async ({ skip }) => {
    if (launchRefused) skip();
    if (!browser.pages().some(p => p.url() === uberOrders)) {
      const from = hub.beats.length;
      hub.queue.push({ id: 'SCREEN_ID_TEST_1', kind: 'open', url: uberOrders });
      await hub.waitFor(x => x.body.screens[0].url === uberOrders, 30_000, from);
    }
    const merchant = browser.pages().find(p => p.url() === uberOrders)!;
    const beforeHistory = hub.beats.length;
    await merchant.goto(uberOrders + '#/history');
    const history = (await hub.waitFor(x => x.body.screens[0].orderCountUncertain === true, 27_000, beforeHistory)).body.screens[0];
    expect(history).toMatchObject({ state: 'ok', title: 'Orders', url: uberOrders, autoReloads: 0 });
    const beforeRestore = hub.beats.length;
    await merchant.goto(uberOrders);
    const current = (await hub.waitFor(x => x.body.screens[0].title === '(2) Orders', 20_000, beforeRestore)).body.screens[0];
    expect(current).not.toHaveProperty('orderCountUncertain');
  }, 80_000);

  it('follows the merchant’s sign-in popup and returns to its opener when the popup closes', async ({ skip }) => {
    if (launchRefused) skip();
    const start = hub.beats.length;
    hub.queue.push({ id: 'SCREEN_ID_TEST_1', kind: 'open', url: merchantStart });
    await hub.waitFor(x => x.body.screens[0].url === merchantStart, 30_000, start);
    const merchant = browser.pages().find(p => p.url() === merchantStart)!;

    async function signInWindow(opener: Page, title: string, url = login) {
      const opened = opener.waitForEvent('popup');
      await opener.evaluate(address => { window.open(address); }, url);
      const popup = await opened;
      await popup.waitForURL(url, { waitUntil: 'domcontentloaded' });
      await popup.evaluate(value => { document.title = value; }, title);
      return popup;
    }
    const other = await browser.newPage();
    await other.goto(login);
    await other.evaluate(() => { document.title = 'Other account'; });
    const otherPopup = await signInWindow(other, 'Other window');
    const nextScreen = async () => (await hub.waitFor(() => true, 20_000, hub.beats.length)).body.screens[0];
    expect(await nextScreen()).toMatchObject({ state: 'ok', url: merchantStart });

    await merchant.bringToFront();
    const linked = await signInWindow(merchant, 'Merchant sign-in', flowUrl);
    expect(await nextScreen()).toMatchObject({ state: 'login', url: login, title: 'Merchant sign-in', autoReloads: 0 });
    const reloaded = merchant.waitForEvent('framenavigated', frame => frame === merchant.mainFrame());
    hub.queue.push({ id: 'SCREEN_ID_TEST_1', kind: 'reload' });
    expect(await nextScreen()).toMatchObject({ state: 'login', title: 'Merchant sign-in', autoReloads: 0 });
    await reloaded;
    expect(await linked.title()).toBe('Merchant sign-in');
    expect(linked.url()).toBe(flowUrl);
    await other.bringToFront();
    expect(await nextScreen()).toMatchObject({ state: 'ok', url: merchantStart, title: null, autoReloads: 0, foregroundUncertain: true });
    expect(logs.join('')).toContain('foreground unconfirmed');
    await merchant.bringToFront();
    const resumed = await nextScreen();
    expect(resumed).toMatchObject({ state: 'ok', url: merchantStart, title: 'Messages', orderCountUncertain: true, autoReloads: 0 });
    expect(resumed).not.toHaveProperty('foregroundUncertain');
    await linked.bringToFront();
    expect(await nextScreen()).toMatchObject({ state: 'login', url: login, title: 'Merchant sign-in', autoReloads: 0 });
    await linked.close();
    expect(await nextScreen()).toMatchObject({ state: 'ok', url: merchantStart, title: 'Messages', orderCountUncertain: true, autoReloads: 0 });
    const lastLogin = await signInWindow(merchant, 'Merchant sign-in');
    expect(await nextScreen()).toMatchObject({ state: 'login', title: 'Merchant sign-in' });
    await merchant.close();
    expect(await nextScreen()).toMatchObject({ state: 'blank', url: null, title: null, autoReloads: 0 });
    expect(await lastLogin.title()).toBe('Merchant sign-in');
    expect(await other.title()).toBe('Other account');
    expect(await otherPopup.title()).toBe('Other window');
  }, 165_000);

  it('resumes the assigned portal after the relay process restarts without navigating another restaurant', async ({ skip }) => {
    if (launchRefused) skip();
    const screenId = 'SCREEN_ID_TEST_1', installed = 'https://merchant-portal.doordash.com/merchant/orders/active';
    const assigned = 'https://merchants.ubereats.com/orders';
    const nextReport = async (since: number) => (await hub.waitFor(() => true, 25_000, since)).body.screens[0];
    await stopAgent();
    const background = unrelated ?? browser.pages()[0] ?? await browser.newPage();
    await background.goto(`http://127.0.0.1:${hubPort}/other`);
    for (const tab of browser.pages()) if (tab !== background) await tab.close();
    const merchant = await browser.newPage();
    await merchant.goto(installed);
    hub.hubConfig.assignment = { id: screenId, platform: 'doordash', origin: new URL(installed).origin };
    let from = hub.beats.length;
    startAgent(installed);
    expect(await nextReport(from)).toMatchObject({ state: 'ok', url: installed });
    hub.hubConfig.assignment = { id: screenId, platform: 'ubereats', origin: new URL(assigned).origin };
    hub.queue.push({ id: screenId, kind: 'open', url: assigned });
    await hub.waitFor(x => x.body.screens[0].url === assigned, 35_000, from);
    await stopAgent();
    const oldChannel = await browser.newPage();
    await oldChannel.goto(installed);
    const originalCount = browser.pages().length;
    const navigations: string[] = [];
    for (const tab of [oldChannel, merchant, background]) tab.on('framenavigated', frame => navigations.push(frame.url()));

    from = hub.beats.length;
    startAgent(installed);
    expect(await nextReport(from)).toMatchObject({ state: 'ok', url: assigned, title: '(2) Orders', autoReloads: 0 });
    expect(hub.queue).toEqual([]);
    expect(browser.pages()).toHaveLength(originalCount);
    await stopAgent();

    // Two live roots on the same official origin could be different merchants; neither may be claimed or touched.
    const secondMerchant = await browser.newPage();
    await secondMerchant.goto(assigned);
    from = hub.beats.length;
    startAgent(installed);
    expect(await nextReport(from)).toMatchObject({ state: 'ok', url: null, title: null, foregroundUncertain: true });
    await secondMerchant.close();
    expect(await nextReport(hub.beats.length)).toMatchObject({ state: 'ok', url: assigned, title: '(2) Orders' });
    await merchant.close();
    expect(await nextReport(hub.beats.length)).toMatchObject({ state: 'blank', url: null, title: null, autoReloads: 0 });
    expect(oldChannel.url()).toBe(installed);
    expect(background.url()).toBe(`http://127.0.0.1:${hubPort}/other`);
    expect(navigations).toEqual([]);
  }, 115_000);

  it('never types, clicks or reads orders: the log holds no page text and no secret', ({ skip }) => {
    if (launchRefused) skip();
    const text = logs.join('');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toMatch(/Orders<|<h1>/);
  });
});

// ---------------------------------------------------------------- android agent (fake adb, runs everywhere)
describe('android.mjs end to end with a fake adb', () => {
  const hub = fakeFoodHub();
  let agent: ChildProcess | null = null; let hubPort = 0;
  const logs: string[] = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'fh-adb-'));
  const stateFile = path.join(dir, 'state.json');
  const callsFile = path.join(dir, 'calls.log');
  const PKG = 'com.doordash.merchant';
  // The fake adb reads a JSON "device" and logs every call. `state.json`: { online, front, notifs }.
  const fakeAdbJs = `
    const fs=require('fs'); const a=process.argv.slice(2).filter((x,i,all)=>!(x==='-s'||all[i-1]==='-s'));
    fs.appendFileSync(${JSON.stringify(callsFile)}, a.join(' ')+'\\n');
    const st=JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)},'utf8'));
    const out=(s)=>{process.stdout.write(s);process.exit(0)};
    if(a[0]==='connect') out('connected to 127.0.0.1:5555\\n');
    if(a[0]==='get-state') out(st.online?'device\\n':'error: device offline\\n');
    if(a[1]==='dumpsys'&&a[2]==='activity') out(st.front?'  mResumedActivity: ActivityRecord{1 u0 '+st.front+' t1}\\n':'');
    if(a[0]==='shell'&&a.slice(1).join(' ').includes('cmd notification list')) out(String(st.notifs)+String.fromCharCode(10));
    if(a[1]==='am'||a[1]==='input'){ st.front='${PKG}/.ui.MainActivity'; fs.writeFileSync(${JSON.stringify(stateFile)},JSON.stringify(st)); out(''); }
    out('');`;
  const setState = (s: { online: boolean; front: string | null; notifs: number | null }) => writeFileSync(stateFile, JSON.stringify(s));

  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'adb.js'), fakeAdbJs);
    // Windows: a .cmd shim (the agent runs it through the shell); elsewhere: an executable shell script.
    const shim = win ? path.join(dir, 'adb.cmd') : path.join(dir, 'adb');
    if (win) writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${path.join(dir, 'adb.js')}" %*\r\n`);
    else { writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, 'adb.js')}" "$@"\n`); const { chmodSync } = await import('node:fs'); chmodSync(shim, 0o755); }
    setState({ online: true, front: `${PKG}/.ui.MainActivity`, notifs: 2 });
    hubPort = await hub.listen();
    agent = spawn(process.execPath, ['android.mjs'], {
      cwd: AGENT_DIR,
      env: { ...process.env, ADB_PATH: shim, FOODHUB_URL: `http://127.0.0.1:${hubPort}`, FOODHUB_SCREENS_AGENT_TOKEN: TOKEN, SCREEN_ID: 'SCREEN_ID_DOORDASH_2', ANDROID_PACKAGE: PKG, HEARTBEAT_SECONDS: '10' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    logsOf(agent, logs);
  }, 20_000);
  afterAll(() => { kill(agent); hub.server.close(); });

  it('reports heartbeat v2: mode android, app = package in front, waiting = notification COUNT, no text', async () => {
    const b = await hub.waitFor((x) => x.body.screens?.[0]?.state === 'ok');
    expect(b.body.screens[0]).toEqual({ id: 'SCREEN_ID_DOORDASH_2', state: 'ok', mode: 'android', autoReloads: 0, app: PKG, waiting: 2 });
    expect(JSON.stringify(b.body)).not.toContain('Ana');
    expect(b.body.version).toMatch(/^agent-android-/);
  }, 20_000);

  it('keeps the foreground observation when the notification count becomes unreadable', async () => {
    const previous = hub.beats.length;
    setState({ online: true, front: `${PKG}/.ui.MainActivity`, notifs: null });
    const unreadable = await hub.waitFor(x => x.body.screens[0].waiting === null, 20_000, previous);
    expect(unreadable.body.screens[0]).toMatchObject({ state: 'ok', app: PKG, waiting: null });
  }, 25_000);

  it('keeps a merchant sign-in handoff in front across repeated polls and recovers two real blanks', async () => {
    const { readFileSync } = await import('node:fs');
    const relaunches = () => readFileSync(callsFile, 'utf8').split('\n').filter(line => line.startsWith('shell am start ')).length;
    const observe = async (front: string, polls: number) => {
      const after = hub.beats.length;
      setState({ online: true, front, notifs: 0 });
      return (await hub.waitFor(() => true, (polls + 1) * 10_000, after + polls - 1)).body.screens[0];
    };
    const launcher = 'com.android.launcher3/.Launcher';
    const merchant = `${PKG}/.ui.MainActivity`;
    const customTab = 'com.android.chrome/org.chromium.chrome.browser.customtabs.CustomTabActivity';
    await hub.waitFor((x) => x.body.screens[0].state === 'ok');
    const before = relaunches();
    expect(await observe(`${PKG}/.auth.LoginActivity`, 1)).toMatchObject({ state: 'login', app: PKG });
    expect(await observe(customTab, 1)).toMatchObject({ state: 'login', app: 'com.android.chrome' });
    expect(await observe(customTab, 2)).toMatchObject({ state: 'login', app: 'com.android.chrome' });
    expect(relaunches()).toBe(before);
    expect(await observe(merchant, 1)).toMatchObject({ state: 'ok', app: PKG });
    expect(await observe(customTab, 1)).toMatchObject({ state: 'blank', app: 'com.android.chrome' });
    expect(await observe(launcher, 1)).toMatchObject({ state: 'blank', app: 'com.android.launcher3' });
    expect(relaunches()).toBe(before + 1);
    expect(await observe(merchant, 1)).toMatchObject({ state: 'ok', app: PKG });
  }, 100_000);

  it('reports login when the sign-in activity is in front, blank when another app is', async () => {
    const beforeLogin = hub.beats.length;
    setState({ online: true, front: `${PKG}/.auth.LoginActivity`, notifs: 0 });
    const l = await hub.waitFor((x) => x.body.screens?.[0]?.state === 'login', 25_000, beforeLogin);
    expect(l.body.screens[0].app).toBe(PKG);
    const beforeLauncher = hub.beats.length;
    setState({ online: true, front: 'com.android.launcher3/.Launcher', notifs: 0 });
    const bl = await hub.waitFor((x) => x.body.screens?.[0]?.state === 'blank', 25_000, beforeLauncher);
    expect(bl.body.screens[0].app).toBe('com.android.launcher3');
  }, 60_000);

  it('"reload" from Food Hub brings the app back to the front and nothing else is ever tapped', async () => {
    setState({ online: true, front: 'com.android.launcher3/.Launcher', notifs: 0 });
    const beforeReload = hub.beats.length;
    const reloadCount = hub.beats.at(-1)?.body.screens[0].autoReloads ?? 0;
    hub.queue.push({ id: 'SCREEN_ID_DOORDASH_2', kind: 'reload' });
    const ok = await hub.waitFor((x) => x.body.screens?.[0]?.state === 'ok' && x.body.screens[0].autoReloads > reloadCount, 40_000, beforeReload);
    expect(ok.body.screens[0].app).toBe(PKG);
    const { readFileSync } = await import('node:fs');
    const calls = readFileSync(callsFile, 'utf8');
    expect(calls).toMatch(/shell am start -a android\.intent\.action\.MAIN -c android\.intent\.category\.LAUNCHER -p com\.doordash\.merchant/);
    expect(calls).not.toMatch(/input (tap|text|swipe)|monkey|install|pm clear/);
    expect(calls).not.toMatch(/Order #|Ana/); // no notification text ever crossed adb
  }, 60_000);

  it('reports crashed when the device stops answering, and keeps running', async () => {
    setState({ online: false, front: null, notifs: 0 });
    const c = await hub.waitFor((x) => x.body.screens?.[0]?.state === 'crashed', 25_000);
    expect(c.body.screens[0].mode).toBe('android');
    expect(agent?.exitCode).toBeNull();
  }, 30_000);
});
