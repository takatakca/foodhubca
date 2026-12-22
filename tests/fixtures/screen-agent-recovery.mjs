// Standalone offline regression. Real relay modules, fake Playwright events and hub, no browser or sockets.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PORTAL_ENTRY } from '../../deploy/screens/agent/portals.mjs';

const slots = [
  ['s01', 'doordash'], ['s02', 'doordash'], ['s09', 'ubereats'], ['s10', 'ubereats'], ['s15', 'skip'], ['s16', 'skip'],
];
const hub = 'https://fixture.invalid';
const folder = mkdtempSync(join(tmpdir(), 'foodhub-screen-'));
const log = [];
console.log = console.error = (...args) => log.push(args.join(' '));
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
let runs = 0;

class Page {
  events = new Map();
  moves = [];
  titleText = 'Orders';
  constructor(active, url) { this.active = active; this.href = url; }
  url() { return this.href; }
  isClosed() { return false; }
  async opener() { return null; }
  async title() {
    if (this.frozen) throw new Error('private-diagnostic-marker');
    return this.titleText;
  }
  mainFrame() { return this; }
  page() { return this; }
  on(event, handler) { this.events.set(event, handler); }
  off(event, handler) { if (this.events.get(event) === handler) this.events.delete(event); }
  async waitForTimeout() { if (this.settle) this.titleText = 'Orders'; }
  async reload() { this.moves.push('reload'); if (this.frozen) throw new Error('private-diagnostic-marker'); }
  async goto() {
    this.moves.push('goto');
    this.href = this.active;
    this.events.get('framenavigated')?.(this);
    this.titleText = 'Loading…';
    this.settle = true;
    await this.begin('FIRST')(); // The SPA loads its only orders response during navigation.
  }
  begin(code, onBody, count = 1) {
    const url = () => new URL(this.active).origin + '/fixture/orders';
    const request = { url, frame: () => this.child ?? this };
    this.events.get('request')?.(request);
    return () => this.events.get('response')?.({
      frame: () => this.child ?? this, ok: () => true, url, request: () => request,
      headers: () => ({ 'content-type': 'application/json' }),
      json: async () => {
        onBody?.();
        return Array.from({ length: count }, (_, i) => ({
          code: code + i, storeId: 'fixture', lines: [{ name: 'Test', price: 1 }],
        }));
      },
    });
  }
}

async function start([id, platform], initial = 'active', calibrationOnly = false) {
  const origin = new URL(PORTAL_ENTRY[platform]).origin;
  const active = platform === 'doordash' ? origin + '/merchant/orders/active' : PORTAL_ENTRY[platform];
  const login = platform === 'skip' ? 'https://api.skipthedishes.com/auth/realms/SkipTheDishes/authorize' : origin + '/login';
  const page = new Page(active, ({ blank: 'about:blank', login, other: 'https://unrelated.invalid/' })[initial] ?? active);
  const tabs = initial === 'none' ? [] : [page];
  const s = { page, tabs, beats: [], posts: [], allow: true, binding: A };
  let now = 1800000000000;
  Date.now = () => now;
  globalThis.setTimeout = () => ({ unref() {} });
  globalThis.setInterval = (fn, ms) => { s.tick = async () => { now += ms; await fn(); }; };
  globalThis.cdp = () => {
    if (s.offline) throw Error('private-diagnostic-marker');
    return {
      isConnected: () => !s.offline,
      contexts: () => [{ pages: () => tabs, newPage: async () => { tabs.push(page); return page; } }],
    };
  };
  Object.assign(process.env, {
    SCREEN_ID: id, SCREEN_PLATFORM: platform === 'ubereats' ? 'uber' : platform, SCREEN_START_URL: PORTAL_ENTRY[platform],
    FOODHUB_URL: hub, FOODHUB_SCREENS_AGENT_TOKEN: 'offline', SCREEN_ORDER_RULES: calibrationOnly ? '' : join(folder, 'rules.json'),
    SCREEN_CAPTURE_CHECK_SECONDS: '300', SCREEN_CALIBRATE: calibrationOnly ? '1' : '0', HEARTBEAT_SECONDS: '20',
  });
  globalThis.fetch = async (url, options = {}) => {
    // The browser's own list of tabs, asked for dead ones only while no connection is possible.
    if (s.offline && String(url) === 'http://127.0.0.1:9222/json/list') { s.asked = true; return { json: async () => [] }; }
    assert.equal(new URL(url).origin, hub);
    const data = options.body && JSON.parse(options.body);
    const answer = payload => ({ ok: true, status: 200, json: async () => payload });
    if (url.endsWith('/heartbeat')) {
      if (s.heartbeatFailure) throw Error('heartbeat-transport-error');
      if (s.responseDuringHeartbeat) await s.responseDuringHeartbeat();
      if (data.screens.length) s.beats.push({ at: now, ...data.screens[0] });
      const assignment = { id, platform, origin, bindingRevision: s.binding };
      return answer({ unknown: [], commands: [], assignment, ...s.reply });
    }
    assert.ok(url.endsWith('/orders'));
    if (!options.method) {
      if (s.permissionsFailure === 'transport') throw Error('allowlist-transport-error');
      if (s.permissionsFailure === 'http') return { ok: false, status: 503 };
      if (s.permissionsFailure === 'malformed') return answer({ channels: 'doordash' });
    }
    if (!options.method) return answer({ channels: s.allow ? [platform === 'ubereats' ? 'uber_eats' : platform] : [] });
    s.posts.push(data);
    s.onPost?.();
    if (s.rejectPost) return { ok: false, status: s.rejectPost };
    if (s.result) return answer(s.result);
    return answer({ ok: true, results: data.orders.map(o => ({ code: o.code, status: 'kept' })) });
  };
  await import(pathToFileURL(join(folder, 'agent.mjs')).href + '?case=' + (++runs));
  return s;
}

// One wedged CDP call cannot occupy the relay's only tick indefinitely.
async function stalledInspection(slot) {
  const s = await start(slot);
  const stale = s.page.begin('BEFORE');
  s.page.opener = () => new Promise(() => {});
  const deadlines = [];
  globalThis.setTimeout = (fn, ms) => { deadlines.push({ fn, ms }); return { unref() {} }; };
  let completed = false;
  const pending = s.tick().then(() => { completed = true; });
  await new Promise(resolve => setImmediate(resolve));
  for (const d of deadlines) if (d.ms < 20_000) d.fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(completed, 'a stalled tab lookup stops heartbeat scheduling');
  await pending;
  assert.equal(s.beats.at(-1).state, 'crashed');
  assert.equal(s.beats.at(-1).capture, 'off');
  await stale();
  assert.equal(s.posts.length, 0);
  s.page.opener = async () => null;
  await s.tick();
  assert.equal(s.beats.at(-1).state, 'ok');
  assert.equal(s.beats.at(-1).capture, 'on');
  await s.page.begin('AFTER')();
  assert.equal(s.posts.length, 1);
  assert.deepEqual(s.page.moves, []);
}

// Playwright keeps thousands of the requests it announces: a page is heard only while capture is on.
async function deafWithoutCapture(slot) {
  const s = await start(slot);
  const later = async () => { for (let i = 0; i < 16; i++) await s.tick(); }; // Past the next permission check.
  const heard = () => ['request', 'response'].filter(event => s.page.events.has(event));
  assert.deepEqual(heard(), ['request', 'response']);
  s.allow = false;
  await later();
  assert.equal(s.beats.at(-1).capture, 'off');
  assert.deepEqual(heard(), []);
  s.allow = true;
  await later();
  assert.equal(s.beats.at(-1).capture, 'on');
  await s.page.begin('AFTER')();
  assert.equal(s.posts.length, 1);
}

async function captureRecheck(slot, status) {
  const s = await start(slot);
  s.rejectPost = status;
  await s.page.begin('FAIL')();
  assert.equal(s.posts.length, 1);
  s.rejectPost = null;
  await s.page.begin('EARLY')();
  assert.equal(s.posts.length, 1);
  s.permissionsFailure = 'transport';
  await s.tick();
  await s.page.begin('BLOCKED')();
  assert.equal(s.posts.length, 1);
  s.permissionsFailure = null;
  await s.tick();
  await s.page.begin('LIVE')();
  assert.equal(s.posts.length, 2, 'recovered permission must not wait for the five-minute cache after ' + status);
}

async function ambiguousWindows(slot) {
  const s = await start(slot, 'other');
  s.tabs.splice(0, 1, new Page(s.page.active, s.page.active), new Page(s.page.active, s.page.active));
  s.reply = { commands: [{ id: slot[0], kind: 'open', url: PORTAL_ENTRY.doordash }] };
  await s.tick();
  assert.equal(s.beats.at(-1).foregroundUncertain, true);
  assert.equal(s.tabs.length, 2, 'ambiguous windows must not create a third merchant window');
  assert.equal(s.posts.length, 0);
}

async function receiptAlert(slot, result) {
  const s = await start(slot);
  s.result = result;
  const before = log.length;
  await s.page.begin('ORDER')();
  await s.page.begin('ORDER')();
  assert.equal(s.posts.length, 1, 'ambiguous acknowledgement must not cause a blind retry');
  assert.ok(log.slice(before).some(line => line.includes('Order capture requires reconciliation')), 'missing receipt or missing POS must alert');
  assert.ok(log.slice(before).every(line => !line.includes('private-diagnostic-marker') && !line.includes('ORDER0')));
}

async function ledgerAcrossOutage(slot) {
  const s = await start(slot);
  await s.page.begin('COMMITTED')();
  const stale = s.page.begin('STALE');
  s.permissionsFailure = 'transport';
  for (let i = 0; i < 15; i++) await s.tick();
  assert.equal(s.beats.at(-1).capture, 'off');
  await s.page.begin('OFFLINE')();
  s.permissionsFailure = null;
  await s.tick();
  await stale();
  await s.page.begin('COMMITTED')();
  assert.equal(s.posts.length, 1, 'permission outage discarded the existing assignment’s receipt ledger');
  s.binding = B;
  await s.tick();
  await s.page.begin('COMMITTED')();
  assert.deepEqual(s.posts.map(post => post.bindingRevision), [A, B]);
}

// A slow host can keep the browser out of reach for minutes. That is not a failed recovery: the next one waits no longer.
async function unreachableBrowser(slot) {
  const s = await start(slot);
  s.offline = true;
  for (let i = 0; i < 40; i++) await s.tick();
  assert.equal(s.beats.at(-1).state, 'crashed');
  assert.ok(s.asked, 'dead tabs must be looked for when no connection is possible');
  assert.deepEqual(s.page.moves, []);
  s.offline = false;
  s.page.frozen = true;
  await s.tick();
  await s.tick();
  assert.deepEqual(s.page.moves, ['reload']);
}

async function recoveryRegressions() {
  const cases = [
    ['unreachable browser', () => unreachableBrowser(slots[0])],
    ['ledger after outage', () => ledgerAcrossOutage(slots[0])],
    ['hung inspection', () => stalledInspection(slots[0])],
    ['HTTP 503', () => captureRecheck(slots[0], 503)],
    ['HTTP 409', () => captureRecheck(slots[0], 409)],
    ['ambiguous windows', () => ambiguousWindows(slots[0])],
    ['invalid receipt', () => receiptAlert(slots[0], { ok: true })],
    ['missing Clover', () => receiptAlert(slots[0], { ok: true, results: [
      { code: 'ORDER0', status: 'entered', orderId: 'private-diagnostic-marker', inClover: false },
    ] })],
  ];
  const failures = [];
  for (const [name, check] of cases) {
    try { await check(); }
    catch (error) { failures.push(name + ': ' + error.message); }
  }
  if (failures.length) throw new Error(failures.join('\n'));
  process.stdout.write('PASS: ' + cases.length + ' relay recovery and reconciliation regressions.\n');
}

async function exercise(slot) {
  const [id, platform] = slot;
  // The partner portal is not Skip Live Orders, even with a matching synthetic rule and order title.
  const expected = platform === 'skip' ? 0 : 1;
  for (const state of ['blank', 'none']) {
    const s = await start(slot, state);
    await s.tick();
    await s.tick();
    assert.deepEqual(s.page.moves, ['goto']);
    assert.equal(s.beats.at(-1).state, 'ok');
    assert.equal(s.posts.length, expected, id + ' lost first ' + state + ' response or allowed a non-order view');
    await s.page.begin('FIRST')();
    assert.equal(s.posts.length, expected);
  }
  const blocked = await start(slot, 'blank');
  blocked.allow = false;
  await blocked.tick();
  assert.equal(blocked.posts.length, 0);
  const reassigned = await start(slot, 'none');
  reassigned.binding = B;
  await reassigned.tick();
  assert.deepEqual(reassigned.page.moves, []);
  await reassigned.tick();
  assert.equal(reassigned.posts.length, expected);
  if (expected) assert.equal(reassigned.posts[0].bindingRevision, B);
  const login = await start(slot, 'login');
  assert.equal(login.beats[0].state, 'login');
  await login.page.begin('LOGIN')();
  assert.equal(login.posts.length, 0);
  const history = await start(slot);
  history.page.href += '?status=completed';
  await history.page.begin('PAST')();
  assert.equal(history.posts.length, 0);
  const foreign = await start(slot, 'other');
  await foreign.tick();
  assert.deepEqual(foreign.page.moves, []);
  const s = await start(slot);
  const p = s.page;
  const stale = p.begin('OLD');
  s.binding = B;
  await s.tick();
  await stale();
  assert.equal(s.posts.length, 0);
  await p.begin('NOW')();
  assert.equal(s.posts.length, expected);
  if (expected) assert.equal(s.posts[0].bindingRevision, B);
  s.binding = null;
  await s.tick();
  await p.begin('UNBOUND')();
  assert.equal(s.posts.length, expected);
  assert.deepEqual(s.beats.map(b => b.at - s.beats[0].at), [0, 20000, 40000]);
  p.frozen = true;
  const retries = [];
  for (let i = 1; i <= 64; i++) {
    const before = p.moves.length;
    await s.tick();
    if (p.moves.length > before) retries.push(i);
  }
  assert.deepEqual(retries, [2, 6, 14, 30, 60]);
  assert.equal(s.beats.at(-1).state, 'crashed');
  p.frozen = false;
  await s.tick();
  assert.equal(s.beats.at(-1).state, 'ok');
  assert.ok(log.every(line => !line.includes('private-diagnostic-marker')));
}

async function interruptionChecks(slot) {
  for (const cause of ['heartbeat', 'http', 'transport', 'malformed']) {
    const s = await start(slot, 'blank');
    if (cause === 'heartbeat') s.heartbeatFailure = true;
    else s.permissionsFailure = cause;
    await s.tick();
    assert.deepEqual(s.page.moves, []);
    s.heartbeatFailure = false;
    s.permissionsFailure = null;
    await s.tick();
    assert.deepEqual(s.page.moves, ['goto']);
    assert.equal(s.posts.length, 1);
  }

  for (const calibration of [false, true]) {
    const s = await start(slot, 'active', calibration);
    const p = s.page;
    const readCount = () => calibration ? log.filter(line => line.startsWith('Calibration:')).length : s.posts.length;
    const before = readCount();
    p.titleText = 'Order history';
    const oldView = p.begin('PAST');
    await Promise.resolve();
    p.titleText = 'Orders';
    await oldView();
    p.child = { page: () => p };
    await p.begin('CHILD')();
    p.child = null;
    const pending = p.begin('OLD');
    s.heartbeatFailure = true;
    await s.tick();
    await p.begin('OFFLINE')();
    s.heartbeatFailure = false;
    s.responseDuringHeartbeat = () => p.begin('PENDING')();
    await s.tick();
    await pending();
    s.responseDuringHeartbeat = null;
    s.permissionsFailure = 'transport';
    for (let i = 0; i < 15; i++) await s.tick();
    await p.begin('UNVERIFIED')();
    assert.equal(readCount(), before);
    s.permissionsFailure = null;
    await s.tick();
    await p.begin('LIVE')();
    assert.equal(readCount(), before + 1);
    if (calibration) assert.equal(s.posts.length, 0);
  }
}

async function commandChecks(slot) {
  const id = slot[0];
  const changed = { id, platform: 'ubereats', origin: new URL(PORTAL_ENTRY.ubereats).origin, bindingRevision: B };
  for (const kind of ['open', 'login-fill']) {
    const commands = [{ id, kind, url: PORTAL_ENTRY.doordash }];
    const fresh = await start(slot, 'none');
    fresh.reply = { commands };
    await fresh.tick();
    assert.deepEqual(fresh.page.moves, ['goto']);
    assert.equal(fresh.posts.length, 1);
    const downgrade = await start(slot, 'none');
    downgrade.reply = { commands, assignment: undefined };
    await downgrade.tick();
    await downgrade.tick();
    assert.deepEqual(downgrade.page.moves, []);
    assert.equal(downgrade.posts.length, 0);
    for (const stale of [{ assignment: changed }, { assignment: undefined }, { unknown: [id] }, { partial: true }]) {
      const s = await start(slot, 'none');
      s.reply = { commands, ...stale };
      await s.tick();
      assert.deepEqual(s.page.moves, []);
      assert.equal(s.posts.length, 0);
    }
  }
}

try {
  for (const file of ['agent', 'capture-request', 'commands', 'dead-tab', 'light-network', 'login-fill', 'order-capture', 'portals']) {
    copyFileSync(new URL('../../deploy/screens/agent/' + file + '.mjs', import.meta.url), join(folder, file + '.mjs'));
  }
  const adapter = join(folder, 'node_modules', 'playwright-core');
  mkdirSync(adapter, { recursive: true });
  writeFileSync(join(adapter, 'package.json'), '{"type":"module","exports":"./index.mjs"}');
  writeFileSync(join(adapter, 'index.mjs'), 'export const chromium = { connectOverCDP: async () => globalThis.cdp() };');
  writeFileSync(join(folder, 'rules.json'), JSON.stringify(['uber', 'doordash', 'skip'].map(platform => ({
    platform, url: '/fixture/orders', fields: { code: 'code', storeId: 'storeId' }, lines: 'lines',
    line: { name: 'name', unitPrice: 'price' },
  }))));

  await recoveryRegressions();
  await interruptionChecks(slots[0]);
  await commandChecks(slots[0]);
  await deafWithoutCapture(slots[0]);
  for (const slot of slots) await exercise(slot);
  const s = await start(slots[0]);
  const p = s.page;
  const old = p.begin('EARLIER');
  p.events.get('framenavigated')(p); // same URL, different document
  await old();
  await p.begin('DURING', () => { p.href += '?status=completed'; })();
  p.href = p.active;
  p.titleText = 'Order history';
  await p.begin('HISTORY')();
  p.titleText = 'Loading…';
  await p.begin('UNSETTLED')();
  assert.equal(s.posts.length, 0);
  p.titleText = 'Orders';
  s.onPost = () => p.events.get('popup')();
  await p.begin('BATCH', null, 21)();
  assert.deepEqual(s.posts.map(batch => batch.orders.length), [20]);
  await p.begin('OBSCURED')();
  assert.equal(s.posts.length, 1);
  process.stdout.write('PASS: six synthetic slots, recovery, guarded capture, stale assignment, muted diagnostics and batch interruption.\n');
} finally {
  rmSync(folder, { recursive: true, force: true });
}
