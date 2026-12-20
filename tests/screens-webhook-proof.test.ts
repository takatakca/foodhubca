// Proof of the screen webhook with ONE test order at 0.00 $ (deploy/screens/prove-webhook.mjs): the relay's token and
// the screen's binding → Food Hub's real routes → one Clover order with its kitchen ticket, no payment, never twice.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as ordersGet, POST as ordersPost } from '../app/api/foodhub/screens/orders/route';
import { POST as heartbeatPost } from '../app/api/foodhub/screens/heartbeat/route';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { allowedActions, runOrderAction } from '../lib/foodhub/pipeline';
import { getRepo } from '../lib/foodhub/repo';
import { buildCapturedOrder, capturedOrderSchema, captureSchema, captureStore } from '../lib/foodhub/screen-capture';
import { addScreen, getScreen, requestReload, type PlatformScreen } from '../lib/foodhub/screens';
// @ts-expect-error plain ESM module without types
import { argsRefusal, describeResult, EXIT, parseArgs, proofCode, proofOrder, PROOF_LINE, readiness, runProof } from '../deploy/screens/prove-webhook-lib.mjs';

import optionA from '../data/actual/option-a-live-apply-payload.template.json';

const MID = 'TESTMERCH0001';
const TOKEN = 'synthetic-relay-token-0123456789';
const OWNER = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
const NOW = new Date('2026-12-19T19:45:30.000Z');
const realFetch = globalThis.fetch;
let calls: Array<{ method: string; host: string; path: string; body: any }> = [];
let seq = 0;
const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
const sent = (method: string, re: RegExp) => calls.filter((c) => c.method === method && re.test(c.path));

function mockClover() {
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return String(init.body); } })() : null;
    calls.push({ method, host: url.hostname, path: url.pathname, body });
    const p = url.pathname;
    if (url.hostname !== 'apisandbox.dev.clover.com') return json({}, 404);
    if (p.endsWith('/order_types')) return json({ elements: [{ id: 'OT-UE', label: 'Uber Eats' }] });
    if (p.endsWith('/tenders')) return json({ elements: [{ id: 'T-UE', label: 'Uber Eats' }] });
    if (p.endsWith('/atomic_order/orders')) return json({ id: `CLV${++seq}`, total: (body.orderCart.lineItems as any[]).reduce((s, l) => s + l.price, 0) });
    if (p.endsWith('/print_event')) return json({ id: 'PE', state: 'CREATED' });
    // A register refuses a payment of nothing: the proof must never send one.
    if (/\/orders\/[^/]+\/payments$/.test(p)) return json({ message: 'amount must be greater than 0' }, 400);
    if (/\/orders\/[^/]+$/.test(p)) return json({ id: p.split('/').pop(), total: 0 });
    return json({}, 404);
  }) as any;
}

const ENV: Record<string, string> = {
  FOODHUB_FORCE_MEMORY: 'true', FOODHUB_RETRY_TIMER: 'off', FOODHUB_TIMEZONE: 'America/Toronto',
  FOODHUB_CLOVER_RECORD_PAYMENT: 'off', CLOVER_BASE_URL: 'https://apisandbox.dev.clover.com', CLOVER_MERCHANT_ID: MID, CLOVER_ACCESS_TOKEN: 'clover-token',
  FOODHUB_SCREENS_AGENT_TOKEN: TOKEN, FOODHUB_SCREEN_CAPTURE_CHANNELS: 'ubereats',
};
const CLEAR = ['CLOVER_MERCHANT_TOKENS', 'FOODHUB_POS_INJECTION', 'FOODHUB_CLOVER_ORDER_TYPE_MODE', 'CLOVER_ORDER_TYPES', 'CLOVER_CLIENT_ID', 'FOODHUB_VIA_CLOVER',
  'CLOVER_PRINT_DEVICE_ID', 'CLOVER_PRINT_DEVICES', 'FOODHUB_CLOVER_AUTOPRINT', 'FOODHUB_CLOVER_DELETE_CANCELLED'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
  for (const k of CLEAR) { saved[k] = process.env[k]; delete process.env[k]; }
  (globalThis as any).__foodhubMem = undefined;
  calls = []; seq = 0;
  _resetOrderTypeCache();
  mockClover();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

async function setup(): Promise<PlatformScreen> {
  await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'synthetic-uber-store', brandName: 'Marque Test', locationCode: 'TEST_KITCHEN', cloverMerchantId: MID, autoAccept: false, online: true, meta: {} });
  const s = await addScreen({ name: 'Uber Eats 1', platform: 'ubereats', locationCode: 'TEST_KITCHEN', viewUrl: 'https://screens.example.test/s09/' }, OWNER);
  if ('error' in s) throw new Error(s.error);
  return s;
}

/** The proof's only door to Food Hub: the real route handlers, with the token it was given. */
function hub(token = TOKEN) {
  return async (method: string, path: string, body?: unknown) => {
    const req = new Request(`https://hub.example.test${path}`, {
      method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const res = path.endsWith('/heartbeat') ? await heartbeatPost(req) : method === 'GET' ? await ordersGet(req) : await ordersPost(req);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const args = (screen: string, extra: Record<string, unknown> = {}) => ({ screen, store: '', storeName: '', code: '', send: false, help: false, ...extra });
/** A send always names the restaurant the test order is for. */
const sendArgs = (screen: string, extra: Record<string, unknown> = {}) => args(screen, { send: true, storeName: 'Marque Test', ...extra });

describe('command line', () => {
  it('needs a screen, reads only unless --send is given, and a send names its restaurant', () => {
    expect(parseArgs(['--screen', 's09'])).toEqual({ args: args('s09') });
    expect(parseArgs(['--screen', 's09', '--store-name', 'PPP Pizzeria', '--code', 'abc-123', '--send'])).toEqual({ args: args('s09', { storeName: 'PPP Pizzeria', code: 'ABC-123', send: true }) });
    expect(parseArgs(['--help'])).toMatchObject({ args: { help: true } });
    expect(parseArgs(['--screen', 's09', '--store', 'store-1', '--send'])).toEqual({ args: args('s09', { store: 'store-1', send: true }) });
    // Inside a screen's agent container the screen is the container's own; an explicit --screen still wins.
    expect(parseArgs([], { screen: 's10' })).toEqual({ args: args('s10') });
    expect(parseArgs(['--screen', 's09'], { screen: 's10' })).toEqual({ args: args('s09') });
    expect(parseArgs([], { screen: 'not a screen id' })).toHaveProperty('errors');
    for (const bad of [[], ['--send'], ['--screen'], ['--screen', '--send'], ['--screen', 's 9'], ['--screen', 's09', '--code', 'a'], ['--screen', 's09', '--paid'], ['--screen', 's09', '--store', 'x'.repeat(61)],
      ['--screen', 's09', '--send'], ['--screen', 's09', '--store', '27982486'], ['--screen', 's09', '--store', '27982486', '--send']]) {
      expect(parseArgs(bad), bad.join(' ')).toHaveProperty('errors');
    }
  });

  it('never sends without a restaurant, and never asks about the store nobody touches', async () => {
    expect(argsRefusal(args('s09'))).toBeNull();
    expect(argsRefusal(sendArgs('s09'))).toBeNull();
    expect(argsRefusal(args('s09', { send: true }))).toMatch(/needs the restaurant/);
    expect(argsRefusal(args('s09', { store: '27982486' }))).toMatch(/never touched/);
    const request = vi.fn();
    expect(await runProof({ args: args('s09', { send: true }), request, now: NOW })).toMatchObject({ exit: EXIT.usage, outcome: 'usage' });
    expect(await runProof({ args: sendArgs('s09', { store: '27982486' }), request, now: NOW })).toMatchObject({ exit: EXIT.usage, outcome: 'usage' });
    expect(request).not.toHaveBeenCalled();
  });

  it('builds one order at 0.00 $, marked TEST, that the capture schema accepts', () => {
    expect(proofCode(NOW)).toBe('T02612191945');
    const order = proofOrder({ now: NOW, storeName: 'Marque Test' });
    expect(order).toMatchObject({ code: 'T02612191945', customerName: 'TEST', fulfillment: 'pickup', tax: 0, lines: [{ name: PROOF_LINE, quantity: 1, unitPrice: 0 }] });
    const parsed = capturedOrderSchema.parse(order);
    const built = buildCapturedOrder(parsed, { channel: 'uber_eats', store: { channelStoreId: 'synthetic-uber-store', brandName: 'Marque Test' }, menu: null, province: 'QC', screen: { id: 's09', name: 'Uber Eats 1' }, now: NOW.getTime() });
    expect(built).toMatchObject({ order: { subtotal: 0, tax: 0, total: 0, tip: 0, deliveryFee: 0, displayId: 'T02612191945', viaHub: 'screen', fulfillment: 'pickup' } });
    expect('order' in built && built.order.notes).toMatch(/TEST 0 \$/);
  });
});

describe('readiness, from what Food Hub answers the relay', () => {
  const ok = { status: 200, assignment: { proof: { mapped: true, sandbox: true }, id: 's09', platform: 'ubereats', origin: 'https://merchants.ubereats.com', bindingRevision: 'a'.repeat(64) } };
  it('is ready only with the switch on and a readable binding, and says what to do otherwise', () => {
    expect(readiness({ screen: 's09', channels: { status: 200, channels: ['uber_eats'] }, heartbeat: ok })).toMatchObject({ ready: true, bindingRevision: 'a'.repeat(64), platform: 'ubereats' });
    const cases: Array<[any, any, RegExp]> = [
      [{ status: 0 }, { status: 0 }, /ne répond pas/],
      [{ status: 401 }, { status: 401 }, /Jeton refusé/],
      [{ status: 503 }, { status: 503 }, /relais est éteint/],
      [{ status: 200, channels: ['uber_eats'] }, { status: 200, assignment: null, unknown: ['s09'] }, /inconnu de Food Hub/],
      [{ status: 200, channels: ['uber_eats'] }, { status: 200, assignment: { ...ok.assignment, id: 's10' } }, /inconnu de Food Hub/],
      [{ status: 200, channels: [] }, ok, /Capture éteinte pour ubereats/],
      [{ status: 200, channels: ['doordash'] }, ok, /Capture éteinte pour ubereats/],
      [{ status: 200, channels: ['uber_eats'] }, { status: 200, assignment: { ...ok.assignment, bindingRevision: null } }, /Confirmer le restaurant affiché/],
    ];
    for (const [channels, heartbeat, why] of cases) {
      const r = readiness({ screen: 's09', channels, heartbeat });
      expect(r.ready).toBe(false);
      expect(r.checks.filter((c: { ok: boolean }) => !c.ok).map((c: { fr: string }) => c.fr).join(' ')).toMatch(why);
    }
  });

  it('reads Food Hub’s answer for the one order', () => {
    const one = (r: unknown) => describeResult({ status: 200, body: { ok: true, results: [r] } }, 'T0');
    expect(one({ code: 'T0', status: 'entered', orderId: 'o1', inClover: true })).toMatchObject({ outcome: 'proved', orderId: 'o1' });
    expect(one({ code: 'T0', status: 'entered', orderId: 'o1', inClover: false })).toMatchObject({ outcome: 'partial' });
    expect(one({ code: 'T0', status: 'duplicate' })).toMatchObject({ outcome: 'duplicate' });
    expect(one({ code: 'T0', status: 'kept', reason: 'no store' })).toMatchObject({ outcome: 'kept' });
    expect(describeResult({ status: 409, body: { ok: false, error: 'Missing or stale capture binding.' } })).toMatchObject({ outcome: 'refused', fr: expect.stringContaining('stale capture binding') });
    expect(describeResult({ status: 200, body: { ok: true, results: [] } })).toMatchObject({ outcome: 'unknown' });
    expect(describeResult({ status: 0, body: null })).toMatchObject({ outcome: 'unknown' });
    const good = { code: 'T0', status: 'entered', orderId: 'o1', inClover: true };
    for (const patch of [{ code: 'OTHER' }, { code: undefined }, { orderId: ' ' }, { orderId: null }, { orderId: 1 },
      { status: 'new' }, { inClover: 'true' }, { inClover: undefined }]) {
      expect(one({ ...good, ...patch }).outcome).toBe('unknown');
    }
    for (const status of [408, 500, 502, 504]) {
      expect(describeResult({ status, body: { ok: false } }, 'T0').outcome).toBe('unknown');
    }
    expect(describeResult({ status: 200, body: { ok: true, results: [good] } }).outcome).toBe('unknown');
  });
});

describe('the proof against Food Hub’s real routes', () => {
  it('only reads without --send: no order, nothing on the register, the screen and its waiting command untouched', async () => {
    const s = await setup();
    await requestReload(s.id, OWNER);
    const before = await getScreen(s.id);
    expect(before?.command).toMatchObject({ kind: 'reload' });
    const r = await runProof({ args: args(s.id), request: hub(), now: NOW });
    expect(r).toMatchObject({ exit: EXIT.ready, outcome: 'ready' });
    // The relay's token cannot see the kitchen's stores: the check says so instead of promising.
    expect(r.lines.join('\n')).toMatch(/À VÉRIFIER dans Food Hub/);
    expect(await getScreen(s.id)).toEqual(before);
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    expect(sent('POST', /./)).toEqual([]);
  });

  it('refuses a wrong token, an unknown screen and a platform the owner did not switch on, without sending', async () => {
    const s = await setup();
    expect(await runProof({ args: sendArgs(s.id), request: hub('another-token-0123456789abcdef'), now: NOW })).toMatchObject({ exit: EXIT['not-ready'] });
    expect(await runProof({ args: sendArgs('s77'), request: hub(), now: NOW })).toMatchObject({ exit: EXIT['not-ready'] });
    process.env.FOODHUB_SCREEN_CAPTURE_CHANNELS = 'doordash';
    const off = await runProof({ args: sendArgs(s.id), request: hub(), now: NOW });
    expect(off).toMatchObject({ exit: EXIT['not-ready'] });
    expect(off.lines.join('\n')).toMatch(/Capture éteinte pour ubereats/);
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    expect(sent('POST', /atomic_order/)).toEqual([]);
  });

  it('refuses incomplete, contradictory or legacy preflight answers without posting an order', async () => {
    const s = await setup();
    for (const change of ['unknown', 'partial', 'legacy', 'forbidden', 'malformed', 'unmapped']) {
      const request = async (method: string, path: string, body?: unknown) => {
        if (method === 'POST' && path.endsWith('/orders')) throw new Error('unexpected send');
        const res = await hub()(method, path, body);
        if (method === 'GET') {
          if (change === 'forbidden') res.status = 403;
          if (change === 'malformed') res.body.ok = false;
        } else {
          if (change === 'partial') res.body.partial = true;
          if (change === 'unknown') res.body.unknown = [s.id];
          if (change === 'legacy') delete res.body.assignment.proof;
          if (change === 'unmapped') res.body.assignment.proof.mapped = false;
        }
        return res;
      };
      expect((await runProof({ args: sendArgs(s.id), request, now: NOW })).outcome, change).toBe('not-ready');
    }
    expect(calls).toEqual([]);
  });

  it('blocks live or payment-enabled targets on preflight and rechecks before ingestion', async () => {
    const s = await setup();
    const argsForTest = sendArgs(s.id);
    const lookup = { assignmentFor: s.id, screens: [] };
    const ordinary = await hub()('POST', '/api/foodhub/screens/heartbeat', lookup);
    expect(ordinary.body.assignment).not.toHaveProperty('proof');
    process.env.CLOVER_BASE_URL = 'https://api.clover.com';
    expect((await runProof({ args: argsForTest, request: hub(), now: NOW })).outcome).toBe('not-ready');
    process.env.CLOVER_BASE_URL = ENV.CLOVER_BASE_URL;
    delete process.env.FOODHUB_CLOVER_RECORD_PAYMENT;
    expect((await runProof({ args: argsForTest, request: hub(), now: NOW })).outcome).toBe('not-ready');
    process.env.FOODHUB_CLOVER_RECORD_PAYMENT = 'off';
    const request = async (method: string, path: string, body?: unknown) => {
      if (method === 'POST' && path.endsWith('/orders')) process.env.CLOVER_BASE_URL = 'https://api.clover.com';
      return hub()(method, path, body);
    };
    expect((await runProof({ args: argsForTest, request, now: NOW })).outcome).toBe('refused');
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('never attributes a different receipt to the requested order or retries it automatically', async () => {
    const s = await setup();
    let posts = 0;
    const request = async (method: string, path: string, body?: unknown) => {
      if (method === 'POST' && path.endsWith('/orders')) {
        posts++;
        return { status: 200, body: { ok: true, results: [{ status: 'entered', code: 'OTHER', orderId: 'wrong', inClover: true }] } };
      }
      return hub()(method, path, body);
    };
    const result = await runProof({ args: sendArgs(s.id), request, now: NOW });
    expect(result).toMatchObject({ outcome: 'unknown', exit: EXIT.unknown });
    expect(result.lines.join(' ')).not.toMatch(/OTHER|wrong|--send|PROUVÉ/);
    expect(posts).toBe(1);
  });

  it('does not override the local sending slot or trust contradictory replies', () => {
    expect(parseArgs(['--screen', 's09', '--store', 'example', '--send'], { screen: 's01' })).toHaveProperty('errors');
    const results = [{ code: 'T123', status: 'entered', orderId: 'o1', inClover: true }];
    for (const status of [200, 409]) {
      for (const body of [{ ok: true, results, error: 'conflict' }, { ok: false, results }, { ok: true, results, partial: true }]) {
        expect(describeResult({ status, body }, 'T123').outcome).toBe('unknown');
      }
    }
  });

  it('uses a legacy-incompatible envelope and blocks hybrid, nonzero and retry-enabled proofs before writes', async () => {
    const s = await setup();
    const send = hub();
    const lookup = await send('POST', '/api/foodhub/screens/heartbeat', { assignmentFor: s.id, screens: [], proof: true });
    const target = { screenId: s.id, bindingRevision: lookup.body.assignment.bindingRevision };
    const order = proofOrder({ now: NOW, storeName: 'Marque Test' });
    const packet = { ...target, proof: true, proofOrder: order };
    const request = async (method: string, path: string, body?: unknown) => {
      if (method === 'POST' && path.endsWith('/orders')) {
        expect(body).toEqual(packet);
        expect(body).not.toHaveProperty('orders');
        expect(captureSchema.safeParse(body).success).toBe(false);
        process.env.FOODHUB_RETRY_TIMER = 'on';
      }
      return send(method, path, body);
    };
    expect((await runProof({ args: sendArgs(s.id), request, now: NOW })).outcome).toBe('refused');
    process.env.FOODHUB_RETRY_TIMER = 'off';
    for (const bad of [
      { ...target, orders: [order] }, { ...packet, orders: [order] },
      { ...packet, proofOrder: { ...order, tip: 1 } },
      { ...packet, proofOrder: { ...order, tax: 0.01 } },
      { ...packet, proofOrder: { ...order, lines: [{ ...order.lines[0], unitPrice: 1 }] } },
      { ...packet, proofOrder: { ...order, storeName: '' } },
    ]) expect((await send('POST', '/api/foodhub/screens/orders', bad)).status).toBe(400);
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('withholds automatic assignment for inherited, incomplete and wrong-kitchen Option A stores', async () => {
    const row = optionA.mappings[0];
    const route = { channel: 'uber_eats' as const, channelStoreId: row.channelStoreId, brandName: row.brandName,
      locationCode: row.locationCode, cloverMerchantId: MID, autoAccept: false, online: false, meta: {} };
    const assignment = async (locationCode: string, storeIds: string[]) => {
      const screen = await addScreen({ name: 'Check', platform: 'ubereats', locationCode, storeIds,
        viewUrl: 'https://screens.example.test/s09/' }, OWNER);
      if ('error' in screen) throw new Error(screen.error);
      const lookup = await hub()('POST', '/api/foodhub/screens/heartbeat', { assignmentFor: screen.id, screens: [], proof: true });
      expect(lookup.status).toBe(200);
      return lookup.body.assignment;
    };
    const refused = { bindingRevision: null, proof: { mapped: false } };
    await getRepo().upsertStore({ ...route, locationCode: 'NDG_6284' });
    expect(await assignment('NDG_6284', [row.channelStoreId])).toMatchObject(refused);
    await getRepo().upsertStore(route);
    expect(await assignment(row.locationCode, [])).toMatchObject(refused);
    expect(await assignment(row.locationCode, [row.channelStoreId, 'absent'])).toMatchObject(refused);
    expect(await assignment(row.locationCode, [row.channelStoreId])).toMatchObject({ proof: { mapped: true } });
    await getRepo().upsertStore({ ...route, cloverMerchantId: null });
    expect(await assignment(row.locationCode, [row.channelStoreId])).toMatchObject(refused);
    const ndg = optionA.mappings.find(entry => entry.locationCode === 'NDG_MAIN')!;
    await getRepo().upsertStore({ ...route, brandName: ndg.brandName, locationCode: ndg.locationCode, channelStoreId: ndg.channelStoreId });
    expect(await assignment(ndg.locationCode, [ndg.channelStoreId])).toMatchObject({ proof: { mapped: true } });
    // An unselected Saint-Léonard store must not be present at the same NDG register.
    await getRepo().upsertStore({ ...route, locationCode: ndg.locationCode });
    expect(await assignment(ndg.locationCode, [ndg.channelStoreId])).toMatchObject(refused);
    expect(sent('POST', /./)).toEqual([]);
  });

  it('withdraws a previously valid assignment if its register appears at another kitchen', async () => {
    const row = optionA.mappings[0];
    const route = { channel: 'uber_eats' as const, channelStoreId: row.channelStoreId, brandName: row.brandName,
      locationCode: row.locationCode, cloverMerchantId: MID, autoAccept: false, online: false, meta: {} };
    await getRepo().upsertStore(route);
    const screen = await addScreen({ name: 'Check', platform: 'ubereats', locationCode: row.locationCode,
      storeIds: [row.channelStoreId], viewUrl: 'https://screens.example.test/s09/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    const send = hub();
    const lookup = () => send('POST', '/api/foodhub/screens/heartbeat', { assignmentFor: screen.id, screens: [] });
    const bindingRevision = (await lookup()).body.assignment.bindingRevision;
    expect(bindingRevision).toMatch(/^[a-f0-9]{64}$/);
    await getRepo().upsertStore({ ...route, channel: 'doordash', channelStoreId: 'other', locationCode: 'NDG_6284' });
    expect((await lookup()).body.assignment.bindingRevision).toBeNull();
    const response = await send('POST', '/api/foodhub/screens/orders', { screenId: screen.id, bindingRevision,
      proof: true, proofOrder: proofOrder({ now: NOW, store: row.channelStoreId }) });
    expect(response.status).toBe(409);
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    expect(sent('POST', /./)).toEqual([]);
  });

  it('uses the two NDG OOeuf provider IDs separately and rejects contradictions', async () => {
    const rows = optionA.mappings.filter(row => row.locationCode === 'NDG_MAIN' && row.brandName === 'OOeuf');
    expect(rows).toHaveLength(2);
    for (const row of rows) await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: row.channelStoreId,
      brandName: row.brandName, locationCode: row.locationCode, cloverMerchantId: MID, autoAccept: false, online: false, meta: {} });
    const stores = await getRepo().listStores('uber_eats');
    expect(captureStore(stores, { storeName: 'OOeuf' })).toBeUndefined();
    for (const row of rows) {
      const storeId = row.channelStoreId;
      const other = rows.find(candidate => candidate.channelStoreId !== storeId)!;
      expect(captureStore(stores, { storeId, storeName: 'OOeuf' })?.channelStoreId).toBe(storeId);
      expect(captureStore(stores, { storeId, storeName: row.platformStoreName })?.channelStoreId).toBe(storeId);
      expect(captureStore(stores, { storeId, storeName: other.platformStoreName })).toBeUndefined();
    }
  });

  it('routes every Option A store once in isolated memory and rejects cross-kitchen evidence', async () => {
    const destinations = { SAINT_LEONARD: 'SYNTHSAINT001', NDG_MAIN: 'SYNTHNDG00001' };
    process.env.CLOVER_MERCHANT_TOKENS = JSON.stringify(Object.fromEntries(Object.values(destinations).map(id => [id, 'fixture-token'])));
    let sequence = 0;
    for (const [locationCode, cloverMerchantId] of Object.entries(destinations)) {
      const rows = optionA.mappings.filter(row => row.locationCode === locationCode);
      for (const row of rows) await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: row.channelStoreId,
        brandName: row.brandName, locationCode, cloverMerchantId, autoAccept: false, online: true, meta: {} });
      const slot = locationCode === 'SAINT_LEONARD' ? 's09' : 's10';
      const screen = await addScreen({ name: 'Fixture ' + slot, platform: 'ubereats', locationCode, storeIds: rows.map(row => row.channelStoreId),
        viewUrl: 'https://screens.example.test/' + slot + '/' }, OWNER);
      if ('error' in screen) throw new Error(screen.error);
      const other = optionA.mappings.find(row => row.locationCode !== locationCode)!;
      const attempt = (store: string, code: string) => runProof({ args: sendArgs(screen.id, { storeName: '', store, code }), request: hub(), now: NOW });
      expect((await attempt(other.channelStoreId, 'OTHER')).outcome).toBe('kept');
      for (const row of rows) {
        const code = 'TEST' + (++sequence);
        const first = await attempt(row.channelStoreId, code);
        expect(first.outcome, row.brandName).toBe('proved');
        expect(await getRepo().getOrder(first.orderId)).toMatchObject({ total: 0, locationCode, channelStoreId: row.channelStoreId,
          timeline: { posMerchantId: cloverMerchantId } });
        expect(sent('POST', /atomic_order\/orders$/).at(-1)?.path).toContain('/' + cloverMerchantId + '/');
        expect((await attempt(row.channelStoreId, code)).outcome).toBe('duplicate');
      }
      expect(await getRepo().getDoc('screen_captures', screen.id)).toBeNull();
    }
    expect(await getRepo().listOrders({ limit: 30 })).toHaveLength(16);
    expect(sent('POST', /atomic_order\/orders$/)).toHaveLength(16);
    expect(sent('POST', /\/payments$/)).toEqual([]);
  });

  it('--send enters ONE order at 0.00 $ in Food Hub and Clover with its ticket, records no payment, and never twice', async () => {
    const s = await setup();
    const first = await runProof({ args: sendArgs(s.id), request: hub(), now: NOW });
    expect(first).toMatchObject({ exit: EXIT.proved, outcome: 'proved', code: 'T02612191945' });
    expect(first.lines.at(-1)).toMatch(/^PROUVÉ/);
    expect(first.lines.join('\n')).not.toContain(TOKEN);

    const orders = await getRepo().listOrders({ limit: 10 });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ id: first.orderId, channel: 'uber_eats', viaHub: 'screen', displayId: 'T02612191945', status: 'accepted',
      subtotal: 0, tax: 0, total: 0, customerName: 'TEST', brandName: 'Marque Test', locationCode: 'TEST_KITCHEN', posOrderId: 'CLV1' });
    expect(orders[0].timeline?.posMerchantId).toBe(MID);
    expect(await getRepo().getDoc('screen_captures', s.id)).toBeNull();
    expect(orders[0].notes).toMatch(/TEST 0 \$/);
    expect(orders[0].timeline?.posPaymentId).toBeUndefined();
    expect(orders[0].timeline?.posPaymentError).toBeUndefined();

    const created = sent('POST', /atomic_order\/orders$/);
    expect(created).toHaveLength(1);
    expect(created[0].path).toContain(MID);
    expect(created[0].body.orderCart.lineItems).toEqual([expect.objectContaining({ name: PROOF_LINE, price: 0 })]);
    expect(sent('POST', /print_event$/)).toHaveLength(1);
    expect(sent('POST', /\/payments$/)).toEqual([]);

    const again = await runProof({ args: sendArgs(s.id), request: hub(), now: NOW });
    expect(again).toMatchObject({ exit: EXIT.duplicate, outcome: 'duplicate' });
    expect(await getRepo().listOrders({ limit: 10 })).toHaveLength(1);
    expect(sent('POST', /atomic_order\/orders$/)).toHaveLength(1);
  });

  it('the test order is then cancelled in Food Hub: removed from the register, nothing sent to the platform, no refund to make', async () => {
    const s = await setup();
    const proof = await runProof({ args: sendArgs(s.id), request: hub(), now: NOW });
    expect(proof).toMatchObject({ outcome: 'proved' });
    const order = (await getRepo().getOrder(proof.orderId))!;
    expect(allowedActions(order)).toContain('cancel');
    const before = calls.length;
    const c = await runOrderAction(order.id, 'cancel', { reason: 'Test 0 $', actor: OWNER });
    expect(c.result.ok).toBe(true);
    expect(c.order?.status).toBe('cancelled');
    const after = calls.slice(before);
    expect(after.every((x) => x.host === 'apisandbox.dev.clover.com')).toBe(true);
    expect(after.filter((x) => x.method === 'DELETE' && x.path.endsWith('/orders/CLV1'))).toHaveLength(1);
    expect(sent('POST', /\/payments$/)).toEqual([]);
    const events = (await getRepo().listEvents(order.id)).map((e) => e.type);
    expect(events).toContain('pos_cancelled');
    expect(events).not.toContain('pos_paid_then_cancelled');
    expect(events).not.toContain('pos_payment_failed');
  });

  it('says why, and creates no order, when the restaurant named is not on the screen or its kitchen has no store', async () => {
    const s = await setup();
    const other = await runProof({ args: sendArgs(s.id, { storeName: '', store: 'another-store' }), request: hub(), now: NOW });
    expect(other).toMatchObject({ exit: EXIT.kept, outcome: 'kept' });
    expect(other.lines.at(-1)).toMatch(/NON PLACÉE/);
    // A revision for an empty kitchen cannot establish routing.
    const empty = await addScreen({ name: 'Uber Eats 2', platform: 'ubereats', locationCode: 'EMPTY_KITCHEN', viewUrl: 'https://screens.example.test/s10/' }, OWNER);
    if ('error' in empty) throw new Error(empty.error);
    expect(await runProof({ args: args(empty.id), request: hub(), now: NOW })).toMatchObject({ outcome: 'not-ready' });
    const none = await runProof({ args: sendArgs(empty.id), request: hub(), now: NOW });
    expect(none).toMatchObject({ exit: EXIT['not-ready'], outcome: 'not-ready' });
    expect(none.lines.join(' ')).toMatch(/Aucune caisse unique/);
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    expect(sent('POST', /atomic_order/)).toEqual([]);
  });

  it('a send with no answer is not called a refusal: the same number asked again tells, and never makes a second order', async () => {
    const s = await setup();
    const real = hub();
    // The answer is lost on the way back (slow host, cut connection): Food Hub did enter the order.
    const lost = async (method: string, path: string, body?: unknown) => {
      const r = await real(method, path, body);
      return method === 'POST' && path.endsWith('/screens/orders') ? { status: 0, body: null } : r;
    };
    const first = await runProof({ args: sendArgs(s.id), request: lost, now: NOW });
    expect(first).toMatchObject({ exit: EXIT.unknown, outcome: 'unknown', code: 'T02612191945' });
    expect(first.lines.at(-1)).toMatch(/T02612191945.*Ne pas renvoyer/);
    // A minute later the default number would differ: the retry carries the same number on purpose.
    const later = new Date(NOW.getTime() + 90_000);
    const again = await runProof({ args: sendArgs(s.id, { code: first.code }), request: real, now: later });
    expect(again).toMatchObject({ exit: EXIT.duplicate, outcome: 'duplicate' });
    expect(await getRepo().listOrders({ limit: 10 })).toHaveLength(1);
    expect(sent('POST', /atomic_order\/orders$/)).toHaveLength(1);
  });

  it('a send that never reached Food Hub is entered by the retry with the same number, once', async () => {
    const s = await setup();
    const real = hub();
    const dropped = async (method: string, path: string, body?: unknown) =>
      method === 'POST' && path.endsWith('/screens/orders') ? { status: 0, body: null } : real(method, path, body);
    const first = await runProof({ args: sendArgs(s.id), request: dropped, now: NOW });
    expect(first).toMatchObject({ outcome: 'unknown' });
    expect(await getRepo().listOrders({ limit: 10 })).toEqual([]);
    const again = await runProof({ args: sendArgs(s.id, { code: first.code }), request: real, now: new Date(NOW.getTime() + 90_000) });
    expect(again).toMatchObject({ exit: EXIT.proved, outcome: 'proved', code: 'T02612191945' });
    expect(await getRepo().listOrders({ limit: 10 })).toHaveLength(1);
    expect(sent('POST', /atomic_order\/orders$/)).toHaveLength(1);
  });
});
