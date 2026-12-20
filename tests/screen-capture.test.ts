// Automatic capture from a platform screen (lib/foodhub/screen-capture.ts + deploy/screens/agent/order-capture.mjs):
// the order a signed-in screen's own page loads becomes one Clover order, paid with the platform tender — only when the
// owner switched the platform on, never twice, never for a protected store, and never lost when it cannot be placed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import * as pipeline from '../lib/foodhub/pipeline';
import { buildCapturedOrder, captureChannels, captureScreenOrders as captureBoundOrders, captureState, captureStore, screenCaptureInfo } from '../lib/foodhub/screen-capture';
import { enterScreenOrder } from '../lib/foodhub/screen-entry';
import { addScreen, getScreen, recordHeartbeat, type PlatformScreen } from '../lib/foodhub/screens';
import type { ChannelStore, MasterMenu } from '../lib/foodhub/types';
// @ts-expect-error plain ESM module without types
import { extractOrders, loadRules, pick, ruleFor, seenStore } from '../deploy/screens/agent/order-capture.mjs';

const MID = 'TESTMERCH0001';
const OWNER = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
const realFetch = globalThis.fetch;
let calls: Array<{ method: string; host: string; path: string; body: any }> = [];
let seq = 0;
const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
const sent = (method: string, re: RegExp) => calls.filter((c) => c.method === method && re.test(c.path));

async function captureScreenOrders(body: { screenId: string; orders: unknown[] }) {
  const heartbeat = await recordHeartbeat({ screens: [], assignmentFor: body.screenId });
  return captureBoundOrders({ ...body, bindingRevision: heartbeat.assignment?.bindingRevision });
}

function mockClover() {
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return String(init.body); } })() : null;
    calls.push({ method, host: url.hostname, path: url.pathname, body });
    const p = url.pathname;
    if (url.hostname !== 'api.clover.test') return json({}, 404);
    if (p.endsWith('/order_types')) return json({ elements: [{ id: 'OT-DD', label: 'DoorDash' }] });
    if (p.endsWith('/tenders')) return json({ elements: [{ id: 'T-DD', label: 'DoorDash' }, { id: 'T-UE', label: 'Uber Eats' }, { id: 'T-SK', label: 'SkipTheDishes' }] });
    if (p.endsWith('/atomic_order/orders')) return json({ id: `CLV${++seq}`, total: (body.orderCart.lineItems as any[]).reduce((s, l) => s + l.price, 0) });
    if (p.endsWith('/print_event')) return json({ id: 'PE', state: 'CREATED' });
    if (/\/orders\/[^/]+\/payments$/.test(p)) return json({ id: `PAY-${++seq}` });
    if (/\/orders\/[^/]+$/.test(p)) return json({ id: p.split('/').pop(), total: 3610 });
    return json({}, 404);
  }) as any;
}

const ENV: Record<string, string> = {
  FOODHUB_FORCE_MEMORY: 'true', FOODHUB_RETRY_TIMER: 'off', FOODHUB_TIMEZONE: 'America/Toronto',
  CLOVER_BASE_URL: 'https://api.clover.test', CLOVER_MERCHANT_ID: MID, CLOVER_ACCESS_TOKEN: 'clover-token',
  FOODHUB_SCREEN_CAPTURE_CHANNELS: 'doordash',
};
const CLEAR = ['CLOVER_MERCHANT_TOKENS', 'FOODHUB_POS_INJECTION', 'FOODHUB_CLOVER_ORDER_TYPE_MODE', 'CLOVER_ORDER_TYPES', 'CLOVER_CLIENT_ID', 'FOODHUB_VIA_CLOVER',
  'FOODHUB_CLOVER_RECORD_PAYMENT', 'CLOVER_PRINT_DEVICE_ID', 'CLOVER_PRINT_DEVICES', 'FOODHUB_CLOVER_AUTOPRINT', 'FOODHUB_CLOVER_DELETE_CANCELLED'];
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

const MENU: MasterMenu = {
  brandName: 'OOeuf',
  categories: [{ ref: 'c-break', name: 'Déjeuners', sortOrder: 1 }],
  items: [{ ref: 'i-bene', name: 'Bénédictine', price: 10, categoryRef: 'c-break', available: true, modifierGroupRefs: ['g-extra'], posItemRef: 'CLV-ITEM-BENE' }],
  modifierGroups: [{ ref: 'g-extra', name: 'Extras', min: 0, max: 3, modifiers: [{ ref: 'm-bacon', name: 'Bacon', price: 1, available: true }] }],
  channelMarkupPct: { doordash: 20 },
  updatedAt: '2026-11-05T00:00:00.000Z',
};
const ORDER = {
  code: '#a1b2c3', customerName: 'Marie', fulfillment: 'delivery', note: 'Sans ustensiles',
  lines: [
    { name: 'BENEDICTINE', quantity: 2, modifiers: [{ name: 'bacon', quantity: 1 }] },
    { name: 'Combo spécial DoorDash', unitPrice: 5, quantity: 1 },
  ],
};

async function setup(): Promise<PlatformScreen> {
  const repo = getRepo();
  await repo.upsertStore({ channel: 'doordash', channelStoreId: 'dd-ooeuf', brandName: 'OOeuf', locationCode: 'NDG_6284', cloverMerchantId: MID, autoAccept: false, online: true, meta: {} });
  await repo.saveMenu(MENU);
  const s = await addScreen({ name: 'DoorDash 1', platform: 'doordash', locationCode: 'NDG_6284', viewUrl: 'https://screens.example.test/s01/' }, OWNER);
  if ('error' in s) throw new Error(s.error);
  return s;
}

describe('the owner’s switch', () => {
  it('is off by default, takes the platforms listed, and never a platform linked through Clover', () => {
    expect(captureChannels({})).toEqual([]);
    expect(captureChannels({ FOODHUB_SCREEN_CAPTURE_CHANNELS: ' DoorDash, ubereats ,skip, tgtg ' })).toEqual(['doordash', 'uber_eats', 'skip']);
    process.env.FOODHUB_VIA_CLOVER = 'doordash';
    expect(captureChannels({ FOODHUB_SCREEN_CAPTURE_CHANNELS: 'doordash,skip' })).toEqual(['skip']);
  });

  it('refuses a capture for a platform that is not switched on, and an unknown screen', async () => {
    const s = await setup();
    process.env.FOODHUB_SCREEN_CAPTURE_CHANNELS = 'skip';
    expect(await captureScreenOrders({ screenId: s.id, orders: [ORDER] })).toMatchObject({ ok: false, status: 409 });
    process.env.FOODHUB_SCREEN_CAPTURE_CHANNELS = 'doordash';
    expect(await captureScreenOrders({ screenId: 'nope', orders: [ORDER] })).toMatchObject({ ok: false, status: 404 });
    expect(sent('POST', /atomic_order/)).toHaveLength(0);
  });
});

describe('captured order → Clover, paid, once', () => {
  it('prices from the menu (accents and case ignored), keeps the screen’s price for a dish not on the menu', () => {
    const built = buildCapturedOrder({ ...ORDER, fulfillment: 'delivery', lines: ORDER.lines.map((l) => ({ modifiers: [], ...l })) } as any,
      { channel: 'doordash', store: { channelStoreId: 'dd-ooeuf', brandName: 'OOeuf' }, menu: MENU, province: 'QC', screen: { id: 's01', name: 'DoorDash 1' } });
    if ('error' in built) throw new Error(built.error);
    expect(built.order).toMatchObject({ viaHub: 'screen', displayId: 'A1B2C3', subtotal: 31.4, externalOrderId: expect.stringMatching(/^screen-[0-9a-f]{24}:A1B2C3$/) });
    expect(built.order.lines[0]).toMatchObject({ externalId: 'i-bene', name: 'Bénédictine', unitPrice: 12, total: 26.4, modifiers: [{ externalId: 'm-bacon', unitPrice: 1.2 }] });
    expect(built.order.notes).toContain('CAPTURED FROM SCREEN');
  });

  it('enters it in Clover with the platform tender, and a second copy changes nothing', async () => {
    const s = await setup();
    const r = await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
    if (!r.ok) throw new Error(r.error);
    expect(r.results).toEqual([{ code: 'A1B2C3', status: 'entered', orderId: expect.any(String), inClover: true }]);
    const order = (await getRepo().getOrder(r.results[0].orderId!))!;
    expect(order).toMatchObject({ status: 'accepted', viaHub: 'screen', posOrderId: 'CLV1', brandName: 'OOeuf', locationCode: 'NDG_6284' });
    expect(sent('POST', /\/orders\/CLV1\/payments$/)[0].body).toMatchObject({ tender: { id: 'T-DD' }, result: 'SUCCESS' });
    expect(calls.every((c) => c.host === 'api.clover.test')).toBe(true);

    const again = await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
    expect(again).toMatchObject({ ok: true, results: [{ code: 'A1B2C3', status: 'duplicate' }] });
    expect(sent('POST', /atomic_order/)).toHaveLength(1);
  });

  it.each(['conflicting receipt', 'wrong register', 'empty receipt'])('reports no Clover confirmation on %s even when local entry succeeded', async (failure) => {
    const s = await setup();
    const processOrder = pipeline.processIncomingOrder;
    const spy = vi.spyOn(pipeline, 'processIncomingOrder').mockImplementation(async (...args) => {
      const result = await processOrder(...args);
      expect(result.order.posOrderId).toBeTruthy();
      const updated = await getRepo().patchOrder(result.order.id,
        failure === 'wrong register' ? { posMerchantId: 'TESTOTHER0001' } : {},
        failure === 'conflicting receipt' ? { posError: 'Receipt needs review' } : failure === 'empty receipt' ? { posOrderId: ' ' } : {});
      expect(updated).toBeTruthy();
      return result;
    });
    try {
      const capture = await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
      expect(capture).toMatchObject({ ok: true, results: [{ status: 'entered', inClover: false }] });
      expect((await screenCaptureInfo([s]))?.[s.id].last?.inClover).toBe(false);
      expect(sent('POST', /atomic_order/)).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });

  it('an order already typed by hand is not entered again by the capture', async () => {
    const s = await setup();
    const typed = await enterScreenOrder(s, { bindingRevision: s.bindingRevision ?? null, orderCode: 'A1B2C3', lines: [{ ref: 'i-bene', quantity: 1, modifiers: [] }] }, OWNER);
    expect(typed.ok).toBe(true);
    expect(await captureScreenOrders({ screenId: s.id, orders: [ORDER] })).toMatchObject({ ok: true, results: [{ status: 'duplicate' }] });
    expect(sent('POST', /atomic_order/)).toHaveLength(1);
  });

  it('keeps what it cannot place, with the reason: no price, incomplete, protected store', async () => {
    const s = await setup();
    const r = await captureScreenOrders({ screenId: s.id, orders: [
      { code: 'NOPRICE1', lines: [{ name: 'Plat inconnu', quantity: 1 }] },
      { code: 'x', lines: [] },
      { ...ORDER, code: 'PROT1', storeId: '27982486' },
    ] });
    if (!r.ok) throw new Error(r.error);
    expect(r.results.map((x) => x.status)).toEqual(['kept', 'kept', 'kept']);
    expect(r.results[0].reason).toContain('not on the menu');
    expect(r.results[2].reason).toContain('protected');
    expect(sent('POST', /atomic_order/)).toHaveLength(0);
    const kept = (await getRepo().listJobs(50)).filter((j) => j.kind === 'webhook_unparsed');
    expect(kept).toHaveLength(3);
  });

  it('tells stores apart by id or by the name the screen shows, and never guesses between two', () => {
    const stores = [{ channelStoreId: 'a', brandName: 'OOeuf' }, { channelStoreId: 'b', brandName: 'Pi Pita' }] as ChannelStore[];
    expect(captureStore(stores, { storeId: 'b' })?.channelStoreId).toBe('b');
    expect(captureStore(stores, { storeName: 'O’Oeuf – NDG'.replace('’', '') })?.channelStoreId).toBe('a');
    expect(captureStore(stores, {})).toBeUndefined();
    expect(captureStore(stores, { storeId: 'zzz' })).toBeUndefined();
    expect(captureStore([stores[0]], {})?.channelStoreId).toBe('a');
  });
});

describe('the agent’s reader (rules written from a real screen)', () => {
  const RULE = [{ platform: 'doordash', url: '/api/orders\\?', orders: 'data.orders', cents: true, onlyWhen: { path: 'status', in: ['NEW'] },
    fields: { code: 'displayId', storeId: 'store.id', customerName: 'consumer.firstName', fulfillment: 'type', tax: 'tax' },
    lines: 'items', line: { name: 'name', quantity: 'qty', unitPrice: 'price', note: 'notes' }, modifiers: 'options', modifier: { name: 'name', unitPrice: 'price' } }];
  const PAGE = { data: { orders: [
    { displayId: 'A1B2C3', status: 'NEW', type: 'PICKUP', tax: 470, store: { id: 12345 }, consumer: { firstName: 'Marie' },
      items: [{ name: 'Bénédictine', qty: 2, price: 1200, notes: 'bien cuits', options: [{ name: 'Bacon', price: 120 }] }, { qty: 1 }] },
    { displayId: 'OLD1', status: 'DELIVERED', items: [{ name: 'x', qty: 1 }] },
    { status: 'NEW', items: [{ name: 'no number' }] },
  ] } };

  it('reads only what a rule names; no rule, no capture', () => {
    const { rules, error } = loadRules(JSON.stringify(RULE));
    expect(error).toBeNull();
    expect(ruleFor(rules, 'doordash', 'https://x.test/api/orders?status=new')).toBeTruthy();
    expect(ruleFor(rules, 'uber', 'https://x.test/api/orders?status=new')).toBeNull();
    expect(ruleFor(rules, 'doordash', 'https://x.test/api/menu')).toBeNull();
    expect(extractOrders(PAGE, rules[0])).toEqual([{
      code: 'A1B2C3', storeId: '12345', storeName: undefined, customerName: 'Marie', note: undefined, placedAt: undefined, fulfillment: 'pickup', tax: 4.7,
      lines: [{ name: 'Bénédictine', quantity: 2, unitPrice: 12, note: 'bien cuits', modifiers: [{ name: 'Bacon', quantity: 1, unitPrice: 1.2 }] }],
    }]);
    expect(loadRules('{bad').rules).toEqual([]);
    expect(loadRules([{ platform: 'skip' }]).rules).toEqual([]);
    expect(pick({ a: [{ b: 1 }] }, 'a.0.b')).toBe(1);
  });

  it('hands an order over once', () => {
    const seen = seenStore();
    const orders = [{ code: 'A', storeId: '1' }, { code: 'A', storeId: '2' }];
    expect(seen.fresh(orders)).toHaveLength(2);
    seen.mark([orders[0]]);
    expect(seen.fresh(orders)).toEqual([orders[1]]);
  });
});

describe('what Stores → Platform screens shows for a screen (real orders only)', () => {
  const beat = (s: PlatformScreen, capture?: 'on' | 'off') => recordHeartbeat({ version: 'agent-1.5.0', screens: [{ id: s.id, state: 'ok', title: 'Orders', url: 'https://merchant-portal.doordash.com/merchant/orders/active', ...(capture ? { capture } : {}) }] });

  it('capture is "on" only when the owner allows the platform AND the screen’s agent says its reader runs', async () => {
    const s = await setup();
    expect((await screenCaptureInfo([(await getScreen(s.id))!]))?.[s.id]).toEqual({ state: 'waiting_reader', last: null }); // no agent yet
    await beat(s);
    expect(captureState((await getScreen(s.id))!)).toBe('waiting_reader'); // an agent older than 1.5 says nothing
    await beat(s, 'off');
    expect(captureState((await getScreen(s.id))!)).toBe('waiting_reader'); // no rule on the relay host
    await beat(s, 'on');
    const live = (await getScreen(s.id))!;
    expect(live.captureReader).toBe('on');
    expect(captureState(live)).toBe('on');
    // An agent that stopped reporting captures nothing, whatever it said last.
    expect(captureState(live, ['doordash'], Date.now() + 10 * 60_000)).toBe('waiting_reader');
    // The owner's switch decides first.
    process.env.FOODHUB_SCREEN_CAPTURE_CHANNELS = 'skip';
    expect(captureState(live)).toBe('off');
    process.env.FOODHUB_SCREEN_CAPTURE_CHANNELS = '';
    expect((await screenCaptureInfo([live]))?.[s.id]).toEqual({ state: 'off', last: null });
    expect(captureState({ ...live, platform: 'other' }, ['doordash', 'uber_eats', 'skip'])).toBe('off');
  });

  it('names the last order the capture entered, and nothing for an order kept, refused or typed by hand', async () => {
    const s = await setup();
    await captureScreenOrders({ screenId: s.id, orders: [{ code: 'NOPRICE1', lines: [{ name: 'Plat inconnu', quantity: 1 }] }] });
    await enterScreenOrder(s, { bindingRevision: s.bindingRevision ?? null, orderCode: 'HAND01', lines: [{ ref: 'i-bene', quantity: 1, modifiers: [] }] }, OWNER);
    expect((await screenCaptureInfo([s]))?.[s.id].last).toBeNull();

    const r = await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
    if (!r.ok) throw new Error(r.error);
    const order = (await getRepo().getOrder(r.results[0].orderId!))!;
    expect((await screenCaptureInfo([s]))?.[s.id].last).toEqual({ at: order.createdAt, code: 'A1B2C3', orderId: order.id, inClover: true });
    // A second copy changes nothing.
    await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
    expect((await screenCaptureInfo([s]))?.[s.id].last?.orderId).toBe(order.id);
    // Another screen has captured nothing.
    const other = await addScreen({ name: 'DoorDash 2', platform: 'doordash', locationCode: 'NDG_6284', viewUrl: 'https://screens.example.test/s02/' }, OWNER);
    if ('error' in other) throw new Error(other.error);
    expect((await screenCaptureInfo([s, other]))?.[other.id]).toMatchObject({ last: null });
  });

  it('a screen moved to another kitchen or account does not show the former one’s order', async () => {
    const s = await setup();
    const r = await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
    expect(r.ok).toBe(true);
    expect((await screenCaptureInfo([s]))?.[s.id].last?.code).toBe('A1B2C3');
    expect((await screenCaptureInfo([{ ...s, bindingRevision: '11111111-1111-4111-8111-111111111111' }]))?.[s.id].last).toBeNull();
  });

  it('does not call a heartbeat from a broken, ambiguous or unrouted screen a working reader', async () => {
    const s = await setup();
    await beat(s, 'on');
    const live = (await getScreen(s.id))!;
    for (const state of ['crashed', 'blank', 'login'] as const) {
      expect(captureState({ ...live, state })).toBe('waiting_reader');
    }
    expect(captureState({ ...live, foregroundUncertain: true })).toBe('waiting_reader');
    expect(captureState({ ...live, orderCountUncertain: true })).toBe('waiting_reader');
    expect(captureState({ ...live, mode: 'android' })).toBe('waiting_reader');
    expect(captureState({ ...live, pageHost: null })).toBe('waiting_reader');
    expect(captureState(live, ['doordash'], Date.parse(live.lastSeenAt!) - 1)).toBe('waiting_reader');
    expect((await screenCaptureInfo([live]))?.[s.id].state).toBe('on');
    expect((await screenCaptureInfo([{ ...live, storeIds: ['unmapped'] }]))?.[s.id].state).toBe('waiting_reader');
  });

  it('hides the previous POS receipt after a merchant-only remap without touching the order', async () => {
    const s = await setup();
    const result = await captureScreenOrders({ screenId: s.id, orders: [ORDER] });
    if (!result.ok) throw new Error(result.error);
    const id = result.results[0].orderId!;
    const repo = getRepo();
    const before = (await repo.getOrder(id))!;
    expect(before.posOrderId).toBeTruthy();
    expect((await screenCaptureInfo([s]))?.[s.id].last?.orderId).toBe(id);
    await repo.upsertStore({ channel: 'doordash', channelStoreId: 'dd-ooeuf', brandName: 'OOeuf', locationCode: 'NDG_6284',
      cloverMerchantId: 'TESTMERCH0002', autoAccept: false, online: true, meta: {} });
    expect((await screenCaptureInfo([s]))?.[s.id].last).toBeNull();
    expect((await repo.getOrder(id))?.posOrderId).toBe(before.posOrderId);
  });

  it('when the captures cannot be read, it says nothing rather than "none"', async () => {
    const s = await setup();
    const repo = getRepo();
    const listDocs = repo.listDocs;
    repo.listDocs = (async (collection: string, filter?: any) => { if (collection === 'screen_captures') throw new Error('database down'); return listDocs.call(repo, collection, filter); }) as typeof repo.listDocs;
    try { expect(await screenCaptureInfo([s])).toBeNull(); } finally { repo.listDocs = listDocs; }
  });
});

describe('isolated six-slot rehearsal with synthetic payloads and a fake register', () => {
  // Heartbeats and screen orders are separate inputs. This exercises the real route handlers
  // in memory and never claims that a mobile app supplied order details.
  it.each([
    ['s01', 'doordash', 'doordash', 'com.dd.ddmerchant', 'A'],
    ['s02', 'doordash', 'doordash', 'com.dd.ddmerchant', 'B'],
    ['s09', 'ubereats', 'uber_eats', 'com.uber.restaurants', 'A'],
    ['s10', 'ubereats', 'uber_eats', 'com.uber.restaurants', 'B'],
    ['s15', 'skip', 'skip', 'ca.skipthedishes.dashboard', 'A'],
    ['s16', 'skip', 'skip', 'ca.skipthedishes.dashboard', 'B'],
  ] as Array<[string, 'doordash' | 'ubereats' | 'skip', ChannelStore['channel'], string, string]>)('%s rejects a different kitchen, routes the assigned store once and deduplicates a replay', async (slot, platform, channel, app, kitchen) => {
    const token = 'test-only-'.repeat(4);
    vi.stubEnv('FOODHUB_SCREENS_AGENT_TOKEN', token);
    vi.stubEnv('FOODHUB_SCREEN_CAPTURE_CHANNELS', channel);
    vi.stubEnv('CLOVER_MERCHANT_TOKENS', JSON.stringify({ TESTMERCH0002: 'fixture-only' }));
    try {
      const heartbeat = await import('../app/api/foodhub/screens/heartbeat/route');
      const orders = await import('../app/api/foodhub/screens/orders/route');
      const request = (path: string, body: unknown) => new Request(`https://hub.test/api/foodhub/screens/${path}`, {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      const repo = getRepo();
      const route = (side: string) => ({ channel, channelStoreId: `fixture-${side}`, locationCode: `TEST_${side}`,
        cloverMerchantId: side === 'A' ? MID : 'TESTMERCH0002', brandName: 'OOeuf', autoAccept: false, online: true, meta: {} });
      const assigned = route(kitchen);
      const other = route(kitchen === 'A' ? 'B' : 'A');
      await repo.saveMenu(MENU);
      await repo.upsertStore(assigned);
      await repo.upsertStore(other);
      const screen = await addScreen({ name: slot, platform, locationCode: assigned.locationCode, storeIds: [assigned.channelStoreId],
        viewUrl: `https://screens.example.test/${slot}/` }, OWNER);
      if ('error' in screen) throw new Error(screen.error);
      const screenId = screen.id;
      const beat = await heartbeat.POST(request('heartbeat', { assignmentFor: screenId,
        screens: [{ id: screenId, mode: 'android', state: 'ok', app, waiting: 1 }] }));
      expect(beat.status).toBe(200);
      const bindingRevision = (await beat.json()).assignment.bindingRevision;
      expect(bindingRevision).toMatch(/^[a-f0-9]{64}$/);
      expect((await getScreen(screenId))?.captureReader).toBeNull();
      expect(sent('POST', /atomic_order/)).toHaveLength(0);

      const submit = async (storeId: string) => {
        const resp = await orders.POST(request('orders', { screenId, bindingRevision, orders: [{ ...ORDER, storeId }] }));
        expect(resp.status).toBe(200);
        return (await resp.json()).results[0];
      };
      expect((await submit(other.channelStoreId)).status).toBe('kept');
      expect(sent('POST', /atomic_order/)).toHaveLength(0);
      const receipt = await submit(assigned.channelStoreId);
      expect(receipt).toMatchObject({ status: 'entered', inClover: true });
      expect(await repo.getOrder(receipt.orderId)).toMatchObject({ channel, channelStoreId: assigned.channelStoreId,
        locationCode: assigned.locationCode, viaHub: 'screen', posOrderId: expect.any(String) });
      expect((await submit(assigned.channelStoreId)).status).toBe('duplicate');
      const writes = sent('POST', /atomic_order/);
      expect(writes).toHaveLength(1);
      expect(writes[0].path).toContain(`/merchants/${assigned.cloverMerchantId}/`);
      expect(calls.every((call) => call.host === 'api.clover.test')).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });
});
