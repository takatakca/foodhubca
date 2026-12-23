// Automatic capture, end to end, with the REAL relay agent (deploy/screens/agent/agent.mjs) and a real headless Chromium:
//   a fake platform page loads its orders as JSON → the agent reads that answer (it never clicks or types) → it posts
//   the order to Food Hub's real route handlers (memory mode, Clover mocked) → exactly one Clover order, paid.
//   A reload of the page, then a restarted agent, never create a second one.
// Also proves the calibration log (SCREEN_CALIBRATE=1) carries the shape of the page's JSON and none of its values.
// Nothing leaves the machine. Same browser requirement as tests/screens-relay-agent-e2e.test.ts (required in CI).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import { screenCaptureInfo } from '../lib/foodhub/screen-capture';
import { addScreen, listScreens, recordHeartbeat, type PlatformScreen } from '../lib/foodhub/screens';
import type { MasterMenu } from '../lib/foodhub/types';

const AGENT_DIR = path.resolve(__dirname, '../deploy/screens/agent');
const TOKEN = 'test-token-' + 'y'.repeat(24);
const MID = 'TESTMERCH0001';
// Chromium sees a provider origin; every request is fulfilled by the local fixture, never by the real platform.
const PLATFORM_ORIGIN = 'https://merchant-portal.doordash.com';
const PLATFORM_PAGE = `${PLATFORM_ORIGIN}/merchant/orders/active`;
const OWNER = { username: 'owner', name: 'Owner', source: 'dashboard' as const };

// What the fake platform page loads. The customer values below must never reach a log.
const CUSTOMER = { firstName: 'Marie-Soleil', phone: '5145550137', address: '4242 rue Fictive' };
const PORTAL_ORDERS = { data: { orders: [
  { displayId: 'A1B2C3', status: 'NEW', type: 'DELIVERY', tax: 470, store: { id: 'dd-ooeuf' }, consumer: CUSTOMER,
    items: [{ name: 'Bénédictine', qty: 2, price: 1200, options: [{ name: 'Bacon', price: 120 }] }] },
  { displayId: 'OLD999', status: 'DELIVERED', store: { id: 'dd-ooeuf' }, consumer: CUSTOMER, items: [{ name: 'Bénédictine', qty: 1, price: 1200 }] },
] } };
const RULES = [{ platform: 'doordash', url: '/api/orders\\?', orders: 'data.orders', cents: true, onlyWhen: { path: 'status', in: ['NEW'] },
  fields: { code: 'displayId', storeId: 'store.id', customerName: 'consumer.firstName', fulfillment: 'type', tax: 'tax' },
  lines: 'items', line: { name: 'name', quantity: 'qty', unitPrice: 'price' }, modifiers: 'options', modifier: { name: 'name', unitPrice: 'price' } }];
const MENU: MasterMenu = {
  brandName: 'OOeuf',
  categories: [{ ref: 'c-break', name: 'Déjeuners', sortOrder: 1 }],
  items: [{ ref: 'i-bene', name: 'Bénédictine', price: 10, categoryRef: 'c-break', available: true, modifierGroupRefs: ['g-extra'], posItemRef: 'CLV-ITEM-BENE' }],
  modifierGroups: [{ ref: 'g-extra', name: 'Extras', min: 0, max: 3, modifiers: [{ ref: 'm-bacon', name: 'Bacon', price: 1, available: true }] }],
  channelMarkupPct: { doordash: 20 },
  updatedAt: '2026-11-05T00:00:00.000Z',
};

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

const ENV: Record<string, string> = {
  FOODHUB_FORCE_MEMORY: 'true', FOODHUB_RETRY_TIMER: 'off', FOODHUB_TIMEZONE: 'America/Toronto',
  CLOVER_BASE_URL: 'https://api.clover.test', CLOVER_MERCHANT_ID: MID, CLOVER_ACCESS_TOKEN: 'clover-token',
  FOODHUB_SCREEN_CAPTURE_CHANNELS: 'doordash', FOODHUB_SCREENS_AGENT_TOKEN: TOKEN,
};
const CLEAR = ['CLOVER_MERCHANT_TOKENS', 'FOODHUB_POS_INJECTION', 'FOODHUB_CLOVER_ORDER_TYPE_MODE', 'CLOVER_ORDER_TYPES', 'CLOVER_CLIENT_ID', 'FOODHUB_VIA_CLOVER',
  'FOODHUB_CLOVER_RECORD_PAYMENT', 'CLOVER_PRINT_DEVICE_ID', 'CLOVER_PRINT_DEVICES', 'FOODHUB_CLOVER_AUTOPRINT', 'FOODHUB_CLOVER_DELETE_CANCELLED'];

let launchRefused = '';
describe.skipIf(!chromePath || !haveAgentDeps)('automatic capture end to end: platform page → agent → Food Hub → Clover', () => {
  const saved: Record<string, string | undefined> = {};
  const realFetch = globalThis.fetch;
  const clover: Array<{ method: string; path: string; body: any }> = [];
  const hubCalls: Array<{ method: string; path: string; body: any; status: number; answer: any }> = [];
  const siteCalls: Array<{ method: string; url: string }> = [];
  const logs: string[] = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'fh-capture-'));
  const rulesFile = path.join(dir, 'rules.json');
  let browser: BrowserContext; let agent: ChildProcess | null = null; let merchant: Page; let screen: PlatformScreen;
  let hubPort = 0; let sitePort = 0; let cdpPort = 0; let seq = 0;
  let omitAssignment = false;

  const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
  const waitFor = async <V,>(what: string, read: () => V | undefined | null | false, ms = 30_000): Promise<V> => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const v = read(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
    throw new Error(`${what}: nothing within ${ms} ms. Agent log:\n${logs.join('')}`);
  };
  const beats = () => hubCalls.filter((c) => c.path.endsWith('/heartbeat') && c.body?.screens?.length);
  const handOvers = () => hubCalls.filter((c) => c.method === 'POST' && c.path.endsWith('/screens/orders'));
  const cloverOrders = () => clover.filter((c) => c.method === 'POST' && c.path.endsWith('/atomic_order/orders'));
  const pageLoads = () => siteCalls.filter((c) => c.url.startsWith('/api/orders')).length;

  /** Food Hub's own route handlers behind a local port: the agent talks to them exactly as it talks to production. */
  async function startHub() {
    const heartbeat = await import('../app/api/foodhub/screens/heartbeat/route');
    const orders = await import('../app/api/foodhub/screens/orders/route');
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', async () => {
        const route = req.url === '/api/foodhub/screens/heartbeat' && req.method === 'POST' ? heartbeat.POST
          : req.url === '/api/foodhub/screens/orders' ? (req.method === 'POST' ? orders.POST : orders.GET) : null;
        if (!route) { res.writeHead(404).end(); return; }
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        const answer = await route(new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, body: req.method === 'POST' ? raw : undefined }));
        const payload = await answer.json();
        if (omitAssignment && req.url === '/api/foodhub/screens/heartbeat') delete payload.assignment;
        const text = JSON.stringify(payload);
        hubCalls.push({ method: req.method ?? '', path: req.url ?? '', body: raw ? JSON.parse(raw) : null, status: answer.status, answer: payload });
        res.writeHead(answer.status, { 'content-type': 'application/json' }).end(text);
      });
    });
    hubPort = await new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as any).port)));
    return server;
  }
  /** The "platform": /orders is the merchant page, which loads /api/orders?status=new the way a real portal does. */
  function startSite() {
    const server = createServer((req, res) => {
      siteCalls.push({ method: req.method ?? '', url: req.url ?? '' });
      if (req.url?.startsWith('/api/orders')) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(PORTAL_ORDERS)); return; }
      res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Orders</title><h1>Orders</h1><button id="accept">Accept</button>'
        + '<script>document.getElementById("accept").addEventListener("click",()=>fetch("/api/accept",{method:"POST"}));fetch("/api/orders?status=new").then(r=>r.json()).then(()=>{document.title="(1) Orders"})</script>');
    });
    return new Promise<ReturnType<typeof createServer>>((r) => server.listen(0, '127.0.0.1', () => { sitePort = (server.address() as any).port; r(server); }));
  }
  function startAgent() {
    agent = spawn(process.execPath, ['agent.mjs'], {
      cwd: AGENT_DIR,
      env: { ...process.env, FOODHUB_URL: `http://127.0.0.1:${hubPort}`, FOODHUB_SCREENS_AGENT_TOKEN: TOKEN, SCREEN_ID: screen.id, SCREEN_PLATFORM: 'doordash',
        SCREEN_START_URL: PLATFORM_PAGE, CDP_URL: `http://127.0.0.1:${cdpPort}`, HEARTBEAT_SECONDS: '10',
        SCREEN_ORDER_RULES: rulesFile, SCREEN_CALIBRATE: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    agent.stdout?.on('data', (d) => logs.push(String(d)));
    agent.stderr?.on('data', (d) => logs.push(String(d)));
  }
  async function stopAgent() {
    if (!agent || agent.exitCode !== null || agent.signalCode !== null) return;
    const stopped = new Promise((resolve) => agent!.once('exit', resolve));
    agent.kill();
    await stopped;
  }
  /** The agent is watching the merchant window once a heartbeat says so. */
  const agentReady = (from: number) => waitFor('a heartbeat with the reader on', () => beats().slice(from).find((b) => b.body.screens[0].state === 'ok' && b.body.screens[0].capture === 'on'), 40_000);

  let servers: Array<{ close: () => unknown }> = [];
  beforeAll(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    for (const k of CLEAR) { saved[k] = process.env[k]; delete process.env[k]; }
    (globalThis as any).__foodhubMem = undefined;
    _resetOrderTypeCache();
    // Clover, mocked: only this process calls it. The agent and the browser are other processes with their own network.
    globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
      const url = new URL(String(input));
      const method = String(init.method || 'GET').toUpperCase();
      const body = init.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return String(init.body); } })() : null;
      const p = url.pathname;
      if (url.hostname !== 'api.clover.test') return json({}, 404);
      clover.push({ method, path: p, body });
      if (p.endsWith('/order_types')) return json({ elements: [{ id: 'OT-DD', label: 'DoorDash' }] });
      if (p.endsWith('/tenders')) return json({ elements: [{ id: 'T-DD', label: 'DoorDash' }] });
      if (p.endsWith('/atomic_order/orders')) return json({ id: `CLV${++seq}`, total: (body.orderCart.lineItems as any[]).reduce((s, l) => s + l.price, 0) });
      if (p.endsWith('/print_event')) return json({ id: 'PE', state: 'CREATED' });
      if (/\/orders\/[^/]+\/payments$/.test(p)) return json({ id: `PAY-${++seq}` });
      if (/\/orders\/[^/]+$/.test(p)) return json({ id: p.split('/').pop(), total: 3610 });
      return json({}, 404);
    }) as any;

    const repo = getRepo();
    await repo.upsertStore({ channel: 'doordash', channelStoreId: 'dd-ooeuf', brandName: 'OOeuf', locationCode: 'NDG_6284', cloverMerchantId: MID, autoAccept: false, online: true, meta: {} });
    await repo.saveMenu(MENU);
    const s = await addScreen({ name: 'DoorDash 1', platform: 'doordash', locationCode: 'NDG_6284', viewUrl: 'https://screens.example.test/s01/' }, OWNER);
    if ('error' in s) throw new Error(s.error);
    screen = s;
    // A new screen waits to open the platform's real sign-in page. This test stays on the local page: that command is
    // taken here, the way a first heartbeat takes it, so the agent is never asked to leave.
    await recordHeartbeat({ screens: [{ id: s.id, state: 'blank' }] });
    writeFileSync(rulesFile, JSON.stringify(RULES));

    servers = [await startSite(), await startHub()];
    const { chromium } = await import(/* @vite-ignore */ path.join(AGENT_DIR, 'node_modules', 'playwright-core', 'index.mjs'));
    try {
      browser = await chromium.launchPersistentContext(path.join(dir, 'profile'), { executablePath: chromePath, headless: true,
        args: ['--remote-debugging-port=0', '--no-sandbox', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
    } catch (e) {
      if (requireRelayChromium) throw e;
      launchRefused = e instanceof Error ? e.message.split('\n')[0] : String(e);
      console.warn('capture e2e skipped: browser launch refused here —', launchRefused);
      return;
    }
    const portFile = path.join(dir, 'profile', 'DevToolsActivePort');
    let browserClosed = false;
    browser.once('close', () => { browserClosed = true; });
    const deadline = Date.now() + 15_000;
    while (true) {
      if (browserClosed || !browser.browser()?.isConnected() && browser.pages().length === 0) {
        throw new Error('Chromium closed before CDP became ready');
      }
      let raw = '';
      try { raw = readFileSync(portFile, 'utf8').split(/\r?\n/)[0].trim(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const port = Number(raw);
      if (/^\d{1,5}$/.test(raw) && Number.isInteger(port) && port >= 1 && port <= 65535) {
        cdpPort = port;
        break;
      }
      if (Date.now() >= deadline) throw new Error('Chromium CDP port missing or invalid after 15000 ms');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await browser.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== PLATFORM_ORIGIN) return route.abort();
      const fixturePath = url.pathname === '/merchant/orders/active' ? '/orders' : url.pathname;
      const fixture = await realFetch(`http://127.0.0.1:${sitePort}${fixturePath}${url.search}`, { method: route.request().method() });
      return route.fulfill({ status: fixture.status, contentType: fixture.headers.get('content-type') ?? undefined, body: Buffer.from(await fixture.arrayBuffer()) });
    });
    merchant = browser.pages()[0] ?? (await browser.newPage());
    await merchant.goto(PLATFORM_PAGE);
    startAgent();
  }, 120_000);

  afterAll(async () => {
    await stopAgent();
    await browser?.close().catch(() => {});
    for (const s of servers) s.close();
    rmSync(dir, { force: true, recursive: true });
    globalThis.fetch = realFetch;
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  it('the order the page loads becomes one Clover order, paid with the platform tender', async ({ skip }) => {
    if (launchRefused) skip();
    await agentReady(0);
    expect(cloverOrders()).toHaveLength(0); // nothing was handed over before the page loaded an order under the agent's eyes
    await merchant.reload();
    const handed = await waitFor('the hand-over to Food Hub', () => handOvers()[0]);
    expect(handed.status).toBe(200);
    expect(handed.body).toMatchObject({ screenId: screen.id, bindingRevision: expect.stringMatching(/^[a-f0-9]{64}$/), orders: [{ code: 'A1B2C3', storeId: 'dd-ooeuf', fulfillment: 'delivery', tax: 4.7,
      lines: [{ name: 'Bénédictine', quantity: 2, unitPrice: 12, modifiers: [{ name: 'Bacon', unitPrice: 1.2 }] }] }] });
    expect(handed.body.orders).toHaveLength(1); // the delivered order of the same answer is left alone (rule: onlyWhen NEW)
    expect(handed.answer.results).toEqual([{ code: 'A1B2C3', status: 'entered', orderId: expect.any(String), inClover: true }]);

    const order = (await getRepo().getOrder(handed.answer.results[0].orderId))!;
    expect(order).toMatchObject({ channel: 'doordash', status: 'accepted', viaHub: 'screen', posOrderId: 'CLV1', displayId: 'A1B2C3', brandName: 'OOeuf', locationCode: 'NDG_6284' });
    expect((order.raw as any).source).toBe('screen_capture');
    expect(cloverOrders()).toHaveLength(1);
    expect(clover.find((c) => /\/orders\/CLV1\/payments$/.test(c.path))?.body).toMatchObject({ tender: { id: 'T-DD' }, result: 'SUCCESS' });
    expect((await getRepo().listEvents(order.id)).some((e) => e.type === 'screen_capture')).toBe(true);
  }, 90_000);

  it('the console data says capture is on for this screen and names that order', async ({ skip }) => {
    if (launchRefused) skip();
    const info = await screenCaptureInfo(await listScreens());
    expect(info?.[screen.id]).toMatchObject({ state: 'on', last: { code: 'A1B2C3', inClover: true, orderId: expect.any(String), at: expect.any(String) } });
  });

  it('a reload of the page does not create a second order', async ({ skip }) => {
    if (launchRefused) skip();
    const loads = pageLoads();
    await merchant.reload();
    await waitFor('the page loading its orders again', () => pageLoads() > loads);
    await new Promise((r) => setTimeout(r, 2500)); // time for a (wrong) second hand-over to show
    expect(handOvers()).toHaveLength(1); // the agent already handed this order over
    expect(cloverOrders()).toHaveLength(1);
  }, 40_000);

  it('a restarted agent sends it again and Food Hub answers "duplicate": still one Clover order', async ({ skip }) => {
    if (launchRefused) skip();
    await stopAgent();
    const from = beats().length;
    startAgent();
    await agentReady(from);
    await merchant.reload();
    const second = await waitFor('the second hand-over', () => handOvers()[1]);
    expect(second.answer.results).toEqual([{ code: 'A1B2C3', status: 'duplicate' }]);
    expect(cloverOrders()).toHaveLength(1);
    expect((await getRepo().listOrders({ limit: 50 })).filter((o) => (o.raw as any)?.source === 'screen_capture')).toHaveLength(1);
  }, 90_000);

  it('the agent only read: no click, no typing, no call to the platform, the page never left its address', async ({ skip }) => {
    if (launchRefused) skip();
    expect(merchant.url()).toBe(PLATFORM_PAGE);
    expect(siteCalls.every((c) => c.method === 'GET')).toBe(true); // the page's "Accept" button (a POST) was never pressed
    expect(siteCalls.map((c) => c.url.split('?')[0]).every((u) => u === '/orders' || u === '/api/orders' || u === '/favicon.ico')).toBe(true);
  });

  it('calibration printed the shape of the page’s JSON and none of its values', async ({ skip }) => {
    if (launchRefused) skip();
    const text = logs.join('');
    const line = text.split('\n').find((l) => l.startsWith('Calibration: {'));
    expect(line, text).toBeDefined();
    const entry = JSON.parse(line!.slice('Calibration: '.length));
    expect(entry).toEqual({
      url: `${PLATFORM_ORIGIN}/api/orders`, query: ['status'],
      shape: { data: { orders: [2, {
        displayId: 'string', status: 'string', 'type?': 'string', 'tax?': 'integer', store: { id: 'string' },
        consumer: { firstName: 'string', phone: 'string:number', address: 'string' },
        items: [1, { name: 'string', qty: 'integer', price: 'integer', 'options?': [1, { name: 'string', price: 'integer' }] }],
      }] } },
    });
    expect(text.match(/^Calibration: \{/gm)).toHaveLength(2); // once per agent start: the same answer is not printed again
    for (const secret of [TOKEN, ...Object.values(CUSTOMER), 'A1B2C3', 'OLD999', 'Bénédictine', 'Bacon', 'DELIVERED', 'dd-ooeuf']) {
      expect(text, secret).not.toContain(secret);
    }
    expect(JSON.stringify(entry.shape)).not.toMatch(/1200|470|120/); // no amount either
  });
  it('resumes capture when the same assignment returns after a response without one', async ({ skip }) => {
    if (launchRefused) skip();
    const start = beats().length;
    omitAssignment = true;
    await waitFor('the reader held without an assignment', () => beats().slice(start).find((beat) => beat.body.screens[0].capture === 'off'
      && !Object.hasOwn(beat.answer, 'assignment')), 40_000);
    omitAssignment = false;
    const restored = beats().length;
    await agentReady(restored);
    const handed = handOvers().length;
    await merchant.reload();
    const result = await waitFor('capture after the original assignment returned', () => handOvers()[handed]);
    expect(result.status).toBe(200);
    expect(result.answer.results[0].status).toBe('duplicate');
    expect(cloverOrders()).toHaveLength(1);
  }, 90_000);
});
