// A screen page killed by the kernel (the relay host ran out of memory) comes back by itself. The real relay agent, a
// real headless Chromium and a real SIGKILL, against a fake Food Hub and a fake platform on localhost.
// Seen on 21 December 2026: three screens lost one process each and stayed "crashed" all night, because Playwright
// refuses every call on such a page, the agent's own reload included.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Browser, Request, Response } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { listTabs, loadAgain } from '../deploy/screens/agent/dead-tab.mjs';
// @ts-expect-error plain ESM module without types
import { keepLess } from '../deploy/screens/agent/light-network.mjs';

const AGENT_DIR = path.resolve(__dirname, '../deploy/screens/agent');
const chromePath = [process.env.CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((p) => p && existsSync(p));
const ready = process.platform === 'linux' && !!chromePath && existsSync(path.join(AGENT_DIR, 'node_modules', 'playwright-core')) && spawnSync('openssl', ['version']).status === 0;
if (process.env.REQUIRE_RELAY_CHROMIUM === '1' && !ready) throw new Error('This test requires Linux, openssl, an installed Chromium and npm ci --prefix deploy/screens/agent.');
// The agent checks every 10 s at the fastest. Its timer runs 20 times faster here, its deadlines do not.
const FASTER = 'data:text/javascript,const every=setInterval;globalThis.setInterval=(f,ms)=>every(f,ms/20)';

type Beat = { state: string; title: string | null; autoReloads: number; capture: string };
type Tab = { id: string; url: string; dead: boolean };

/** One browser, one agent and one fake Food Hub, with what a test needs to break and observe them. */
class Rig {
  beats: Beat[] = [];
  answer: (method: string, url: string, body: any) => object = () => ({});
  cdp = '';
  private dir = mkdtempSync(path.join(tmpdir(), 'fh-killed-'));
  private logs: string[] = [];
  private hub = '';
  private chrome?: ChildProcess;
  private agent?: ChildProcess;
  private servers: Array<{ close: () => unknown }> = [];

  file(name: string, text?: string) { const p = path.join(this.dir, name); if (text !== undefined) writeFileSync(p, text); return p; }

  async serve(listener: RequestListener, tls?: { key: Buffer; cert: Buffer }) {
    const server = tls ? createTlsServer(tls, listener) : createServer(listener);
    this.servers.push(server);
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    return (server.address() as AddressInfo).port;
  }

  async until<V>(what: string, read: () => V | undefined | false | Promise<V | undefined | false>, ms = 40_000): Promise<V> {
    for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await read(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); }
    throw new Error(`${what}: nothing within ${ms} ms. Last reports ${JSON.stringify(this.beats.slice(-4))}\n${this.logs.join('')}`);
  }

  async start(url: string, env: Record<string, string>, flags: string[] = []) {
    this.hub = `http://127.0.0.1:${await this.serve((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; }).on('end', () => {
        const body = raw ? JSON.parse(raw) : null;
        const reports: Beat[] = body?.screens ?? [];
        this.beats.push(...reports);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ commands: [], unknown: [], ...this.answer(req.method!, req.url!, body) }));
      });
    })}`;
    const profile = path.join(this.dir, 'profile');
    this.chrome = spawn(chromePath!, ['--headless=new', '--no-sandbox', '--no-first-run', '--no-proxy-server', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...flags, url], { stdio: 'ignore' });
    const port = path.join(profile, 'DevToolsActivePort');
    this.cdp = `http://127.0.0.1:${await this.until('Chromium', () => existsSync(port) && Number.parseInt(readFileSync(port, 'utf8'), 10))}`;
    this.env = { SCREEN_START_URL: url, ...env };
    this.startAgent();
  }
  private env: Record<string, string> = {};

  startAgent() {
    this.agent = spawn(process.execPath, ['--import', FASTER, 'agent.mjs'], { cwd: AGENT_DIR, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
      FOODHUB_URL: this.hub, FOODHUB_SCREENS_AGENT_TOKEN: 'test-token-' + 'z'.repeat(24), SCREEN_ID: 's01', CDP_URL: this.cdp, HEARTBEAT_SECONDS: '10', ...this.env } });
    for (const out of [this.agent.stdout, this.agent.stderr]) out?.on('data', (d) => this.logs.push(String(d)));
  }
  stopAgent() { return this.stop(this.agent); }
  private async stop(child?: ChildProcess) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => { child.once('exit', r); });
    child.kill('SIGKILL');
    await gone;
  }
  async close() {
    await this.stop(this.agent);
    await this.stop(this.chrome);
    for (const server of this.servers) server.close();
    // Chromium's helpers can outlive it for a moment and still write there.
    try { rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the system's temporary folder */ }
  }

  tabs(): Promise<Tab[]> { return listTabs(this.cdp); }
  async dead() { return (await this.tabs()).filter((tab) => tab.dead); }
  /** Sends a signal to every process that draws a page, as the kernel does when memory runs out. */
  signal(name: NodeJS.Signals) {
    for (const line of execFileSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8' }).split('\n')) {
      if (line.includes(this.dir) && line.includes('--type=renderer')) try { process.kill(Number.parseInt(line, 10), name); } catch { /* already gone */ }
    }
  }
  /** Memory of the largest process that draws a page, in MB. */
  drawing() {
    return Math.max(...execFileSync('ps', ['-eo', 'rss,args'], { encoding: 'utf8' }).split('\n')
      .filter((line) => line.includes(this.dir) && line.includes('--type=renderer')).map((line) => Number.parseInt(line, 10) / 1024));
  }
  async kill() { this.signal('SIGKILL'); await this.until('the dead tabs', async () => (await this.dead()).length > 0); }
  ok(from: number, title: string) { return this.until(`"${title}" reported again`, () => this.beats.slice(from).find((b) => b.state === 'ok' && b.title === title)); }
}

describe.skipIf(!ready)('a killed screen page', () => {
  const rig = new Rig();
  const loads: string[] = [];
  let site = '';

  beforeAll(async () => {
    site = `http://127.0.0.1:${await rig.serve((req, res) => {
      if (req.url?.startsWith('/store-')) loads.push(req.url);
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Store ${req.url?.at(-1)}</title>`);
    })}`;
    await rig.start(`${site}/store-1`, {});
    await rig.ok(0, 'Store 1');
  }, 60_000);
  afterAll(() => rig.close(), 30_000);

  it('is loaded again in the same tab', async () => {
    const before = await rig.tabs();
    const from = rig.beats.length;
    await rig.kill();
    await rig.until('the crash report', () => rig.beats.slice(from).find((b) => b.state === 'crashed'));
    expect((await rig.ok(from, 'Store 1')).autoReloads).toBe(1);
    expect(await rig.tabs()).toEqual(before);
    expect(loads).toEqual(['/store-1', '/store-1']);
  }, 60_000);

  it('obeys "Reload" from Food Hub at once', async () => {
    const from = rig.beats.length;
    rig.answer = (_method, _url, body) => {
      if (body.screens[0]?.state !== 'crashed') return {};
      rig.answer = () => ({});
      return { commands: [{ id: 's01', kind: 'reload' }] };
    };
    await rig.kill();
    await rig.ok(from, 'Store 1');
    // Left alone, the agent waits for a second failed check.
    expect(rig.beats.slice(from).filter((b) => b.state === 'crashed')).toHaveLength(1);
  }, 60_000);

  it('stays the one that is followed when another account dies on the same site', async () => {
    await fetch(`${rig.cdp}/json/new?${encodeURIComponent(`${site}/store-2`)}`, { method: 'PUT' });
    await rig.until('the second account', () => loads.includes('/store-2'));
    const seen = rig.beats.length;
    await rig.until('two more reports', () => rig.beats.length > seen + 1); // the agent has set the other tab aside
    const from = rig.beats.length;
    await rig.kill();
    expect(await rig.dead()).toHaveLength(2);
    await rig.ok(from, 'Store 1');
    expect(rig.beats.slice(from).every((b) => b.title !== 'Store 2')).toBe(true);
    expect(loads.filter((url) => url === '/store-2')).toHaveLength(2); // the other account got its page back too
  }, 60_000);

  it('is seen again when somebody reloaded it by hand, without another load', async () => {
    const mine = () => loads.filter((url) => url === '/store-1').length;
    await rig.kill();
    const tab = (await rig.dead()).find(({ url }) => url.endsWith('/store-1'));
    const from = rig.beats.length;
    const count = mine();
    await loadAgain(rig.cdp, tab);
    await rig.until('the page loaded by hand', () => mine() > count);
    await rig.ok(from, 'Store 1');
    expect(mine()).toBe(count + 1);
  }, 60_000);

  it('does not keep a restarted agent out of the browser', async () => {
    for (const tab of await rig.tabs()) if (tab.url.endsWith('/store-2')) await fetch(`${rig.cdp}/json/close/${tab.id}`);
    await rig.kill();
    await rig.stopAgent();
    const from = rig.beats.length;
    rig.startAgent();
    await rig.until('the refused connection', () => rig.beats.slice(from).find((b) => b.state === 'crashed'));
    await rig.ok(from, 'Store 1');
  }, 90_000);

  it('is never confused with a frozen one', async () => {
    rig.signal('SIGSTOP');
    try { expect(await rig.dead()).toEqual([]); } finally { rig.signal('SIGCONT'); }
  }, 20_000);
});

describe.skipIf(!ready)('an order that arrives while the page is dead', () => {
  const rig = new Rig();
  // The browser believes it is on the platform: that host name leads to the local page, and only here.
  const origin = 'https://merchant-portal.doordash.com';
  const orders = [{ code: 'EARLIER', storeId: 'store', lines: [{ name: 'Test', price: 1 }] }];
  const handedOver: string[] = [];

  beforeAll(async () => {
    const [key, cert] = [rig.file('key.pem'), rig.file('cert.pem')];
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
    const port = await rig.serve((req, res) => {
      if (req.url === '/api/orders') res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(orders));
      else res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Orders</title><script>fetch("/api/orders")</script>');
    }, { key: readFileSync(key), cert: readFileSync(cert) });
    rig.answer = (method, url, body) => {
      if (url.endsWith('/heartbeat')) return { assignment: { id: 's01', platform: 'doordash', origin, bindingRevision: 'a'.repeat(64) } };
      if (method === 'GET') return { ok: true, channels: ['doordash'] };
      handedOver.push(...body.orders.map((o: { code: string }) => o.code));
      return { ok: true, results: body.orders.map((o: { code: string }) => ({ code: o.code, status: 'entered', inClover: true })) };
    };
    await rig.start(`${origin}/merchant/orders/active`, {
      SCREEN_PLATFORM: 'doordash', SCREEN_CALIBRATE: '',
      SCREEN_ORDER_RULES: rig.file('rules.json', JSON.stringify([{ platform: 'doordash', url: '/api/orders', fields: { code: 'code', storeId: 'storeId' }, lines: 'lines', line: { name: 'name', unitPrice: 'price' } }])),
    }, [`--host-resolver-rules=MAP merchant-portal.doordash.com:443 127.0.0.1:${port}`, '--ignore-certificate-errors']);
    await rig.until('the order reader', () => rig.beats.find((b) => b.state === 'ok' && b.capture === 'on'));
  }, 60_000);
  afterAll(() => rig.close(), 30_000);

  it('is read when the page comes back', async () => {
    orders.push({ code: 'WHILE-DEAD', storeId: 'store', lines: [{ name: 'Test', price: 1 }] });
    await rig.kill();
    await rig.until('the hand-over', () => handedOver.includes('WHILE-DEAD'));
  }, 60_000);
});

describe.skipIf(!ready)('a page that downloads news all day', () => {
  const rig = new Rig();
  afterAll(() => rig.close(), 30_000);

  it('does not weigh on the host because it is watched', async () => {
    const news = Buffer.alloc(1_500_000, 'n');
    let start = () => {};
    const watched = new Promise<void>((done) => { start = done; });
    const site = await rig.serve(async (req, res) => {
      if (req.url === '/news') { await watched; res.writeHead(200, { 'cache-control': 'no-store' }).end(news); return; }
      // The page itself keeps nothing: what remains in memory is what the browser keeps for the agent.
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Waiting</title><script>(async () => {
        for (let i = 0; i < 120; i++) { for (const body = (await fetch('/news')).body.getReader(); !(await body.read()).done;); if (i % 10 === 9) gc(); }
        document.title = 'All read';
      })()</script>`);
    });
    await rig.start(`http://127.0.0.1:${site}/store`, {}, ['--js-flags=--expose-gc']);
    await rig.ok(0, 'Waiting');
    const before = rig.drawing();
    start();
    await rig.ok(0, 'All read'); // 180 MB went through
    expect(rig.drawing() - before).toBeLessThan(90);
  }, 90_000);
});

describe.skipIf(!ready)('a page that asks its server for news all day', () => {
  const rig = new Rig();
  afterAll(() => rig.close(), 30_000);

  it('leaves the agent its latest finished requests, and each one still waiting for its answer', async () => {
    let answer = () => {};
    const site = await rig.serve((req, res) => {
      if (req.url === '/slow') answer = () => { res.end('late'); };
      else if (req.url?.startsWith('/news')) res.end(req.url);
      else if (req.url === '/idle') res.end();
      else res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><script>(async () => {
        fetch('/slow').then((r) => r.text()).then(() => { document.title = 'Late'; });
        for (let i = 0; i < 500; i++) await (await fetch('/news' + i)).text();
        document.title = 'Read';
      })()</script>`);
    });
    await rig.start(`http://127.0.0.1:${site}/idle`, {});
    await rig.stopAgent();
    // Same Playwright as the agent, in this process, to count what it keeps.
    const inside = createRequire(path.join(AGENT_DIR, 'agent.mjs'));
    const { DispatcherConnection } = inside(path.join(AGENT_DIR, 'node_modules/playwright-core/lib/server/dispatchers/dispatcher.js'));
    const { registerDispatcher } = DispatcherConnection.prototype;
    let kept = () => 0;
    DispatcherConnection.prototype.registerDispatcher = function (one: unknown) {
      kept = () => this._dispatchersByBucket.get('Request').size;
      return registerDispatcher.call(this, one);
    };
    expect(keepLess(undefined, 200)).toBe(true);
    const browser: Browser = await inside('playwright-core').chromium.connectOverCDP(rig.cdp);
    const page = await browser.contexts()[0].newPage();
    const requests: Request[] = [];
    const responses: Response[] = [];
    page.on('request', (one) => requests.push(one)).on('response', (one) => responses.push(one));
    const late = page.waitForResponse((one) => one.url().endsWith('/slow'));
    await page.goto(`http://127.0.0.1:${site}/`);
    await page.waitForFunction(() => document.title === 'Read');
    expect(kept()).toBeLessThanOrEqual(310);
    for (const one of responses.slice(-150)) expect(await one.text()).toBe(new URL(one.url()).pathname);
    answer();
    const slow = await late;
    expect(await slow.text()).toBe('late');
    expect(slow.request()).toBe(requests.find((one) => one.url().endsWith('/slow')));
    await browser.close(); // Only disconnects.
  }, 60_000);
});
