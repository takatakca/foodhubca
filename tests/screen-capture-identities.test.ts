// In-memory capture identity regressions. Every HTTP request is intercepted; no live provider is contacted.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import { captureScreenOrders, captureStore } from '../lib/foodhub/screen-capture';
import { addScreen, recordHeartbeat, type PlatformScreen } from '../lib/foodhub/screens';
import type { ChannelStore, NormalizedOrder } from '../lib/foodhub/types';

const MERCHANT = 'IDCAPTURE0001';
const OWNER = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
const STORE_A: ChannelStore = {
  id: 'fixture-identity-store-a', channel: 'doordash', channelStoreId: 'identity-store-a', brandName: 'OOeuf', locationCode: 'NDG_6284',
  cloverMerchantId: MERCHANT, autoAccept: false, online: true, meta: {},
};
const STORE_B: ChannelStore = { ...STORE_A, id: 'fixture-identity-store-b', channelStoreId: 'identity-store-b', brandName: 'Pi Pita' };
const CODE = 'IDENTITY001';
const ORDER = { code: CODE, lines: [{ name: 'Fixture meal', quantity: 1, unitPrice: 10 }] };
type Call = { method: string; path: string };
let calls: Call[] = [];
const posts = (pattern: RegExp) => calls.filter((call) => call.method === 'POST' && pattern.test(call.path));
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  for (const [key, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_RETRY_TIMER: 'off', FOODHUB_CLOVER_RETRY_S: 'off',
    FOODHUB_CLOVER_RETRY_MS: '0', FOODHUB_SCREEN_CAPTURE_CHANNELS: 'doordash',
    CLOVER_BASE_URL: 'https://api.clover.test', CLOVER_MERCHANT_ID: MERCHANT, CLOVER_ACCESS_TOKEN: 'fixture-token',
  })) vi.stubEnv(key, value);
  for (const key of [
    'CLOVER_MERCHANT_TOKENS', 'CLOVER_CLIENT_ID', 'FOODHUB_VIA_CLOVER', 'FOODHUB_POS_INJECTION',
    'FOODHUB_CLOVER_ORDER_TYPE_MODE', 'CLOVER_ORDER_TYPES', 'FOODHUB_CLOVER_ORDER_TYPES',
    'FOODHUB_CLOVER_RECORD_PAYMENT', 'FOODHUB_CLOVER_AUTOPRINT', 'CLOVER_PRINT_DEVICE_ID', 'CLOVER_PRINT_DEVICES',
  ]) vi.stubEnv(key, '');
  (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
  _resetOrderTypeCache();
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== 'api.clover.test') throw new Error('Capture identity fixture refuses external HTTP');
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ method, path: url.pathname });
    if (url.pathname.endsWith('/order_types')) return json({ elements: [{ id: 'OT-DD', label: 'DoorDash' }] });
    if (url.pathname.endsWith('/tenders')) return json({ elements: [{ id: 'T-DD', label: 'DoorDash' }] });
    if (url.pathname.endsWith('/atomic_order/orders')) return json({ id: 'IDENTITY-RECEIPT', total: 1150 });
    if (url.pathname.endsWith('/print_event')) return json({ id: 'IDENTITY-PRINT', state: 'CREATED' });
    if (url.pathname.endsWith('/payments')) return json({ id: 'IDENTITY-PAYMENT' });
    if (/\/orders\/[^/]+$/.test(url.pathname)) return json({ id: 'IDENTITY-RECEIPT', total: 1150 });
    return json({}, 404);
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup(stores: ChannelStore[] = [STORE_A], screenStoreIds = stores.map((store) => store.channelStoreId)) {
  for (const store of stores) await getRepo().upsertStore(store);
  const screen = await addScreen({
    name: 'Capture identity fixture', platform: 'doordash', locationCode: STORE_A.locationCode,
    viewUrl: 'https://screens.example.test/identity/', storeIds: screenStoreIds,
  }, OWNER);
  if ('error' in screen) throw new Error(screen.error);
  return screen;
}

async function request(screen: PlatformScreen, store: ChannelStore) {
  const heartbeat = await recordHeartbeat({ screens: [], assignmentFor: screen.id });
  // The old API ignores this field. The fallback lets the unchanged test reproduce its pre-fix identity bugs.
  const bindingRevision = (heartbeat.assignment as { bindingRevision?: string } | undefined)?.bindingRevision
    ?? 'baseline-without-capture-context';
  return {
    screenId: screen.id, bindingRevision,
    orders: [{ ...ORDER, storeId: store.channelStoreId, storeName: store.brandName }],
  };
}

async function saveLegacy(store: ChannelStore, viaHub?: NormalizedOrder['viaHub']) {
  const order: NormalizedOrder = {
    channel: 'doordash', marketplace: 'doordash', externalOrderId: `screen-${CODE}`, displayId: CODE,
    channelStoreId: store.channelStoreId, brandName: store.brandName, fulfillment: 'delivery',
    placedAt: '2026-12-01T12:00:00.000Z', currency: 'CAD', subtotal: 10, tax: 1.5,
    deliveryFee: 0, tip: 0, discount: 0, total: 11.5,
    lines: [{ name: 'Fixture meal', quantity: 1, unitPrice: 10, total: 10, modifiers: [] }],
    ...(viaHub ? { viaHub } : {}), raw: { source: viaHub === 'screen' ? 'screen_entry' : 'provider_fixture' },
  };
  const saved = await getRepo().insertOrderIfNew({ ...order, locationCode: store.locationCode });
  expect(saved.isNew).toBe(true);
  return structuredClone(saved.order);
}

describe('the explicit store identity on a captured order', () => {
  it('refuses an unknown displayed name even when only one store is available', () => {
    expect(captureStore([STORE_A], { storeName: 'Unrelated Restaurant' })).toBeUndefined();
  });

  it('refuses a known store id whose displayed name contradicts that store', () => {
    expect(captureStore([STORE_A], { storeId: STORE_A.channelStoreId, storeName: STORE_B.brandName })).toBeUndefined();
  });

  it('accepts coherent identities and reserves the single-store fallback for an unlabelled order', () => {
    expect(captureStore([STORE_A, STORE_B], { storeId: STORE_A.channelStoreId, storeName: STORE_A.brandName })).toEqual(STORE_A);
    expect(captureStore([STORE_A], {})).toEqual(STORE_A);
    expect(captureStore([STORE_A, STORE_B], {})).toBeUndefined();
  });
});

describe('compatibility with legacy screen-CODE hand entries', () => {
  it('treats the same store and channel with viaHub screen as a duplicate without contacting Clover', async () => {
    const screen = await setup();
    const legacy = await saveLegacy(STORE_A, 'screen');
    const result = await captureScreenOrders(await request(screen, STORE_A));
    expect(result).toMatchObject({ ok: true, results: [{ code: CODE, status: 'duplicate' }] });
    expect(await getRepo().listOrders()).toMatchObject([{ id: legacy.id, externalOrderId: `screen-${CODE}` }]);
    expect(calls).toHaveLength(0);
  });

  it('accepts the same code for another authorized store without changing the legacy order', async () => {
    const screen = await setup([STORE_A, STORE_B], [STORE_B.channelStoreId]);
    const legacy = await saveLegacy(STORE_A, 'screen');
    const result = await captureScreenOrders(await request(screen, STORE_B));
    expect(result).toMatchObject({ ok: true, results: [{ code: CODE, status: 'entered', inClover: true }] });
    const orders = await getRepo().listOrders();
    expect(orders).toHaveLength(2);
    expect(await getRepo().getOrder(legacy.id)).toEqual(legacy);
    expect(orders.find((order) => order.id !== legacy.id)).toMatchObject({
      displayId: CODE, channelStoreId: STORE_B.channelStoreId, viaHub: 'screen', posOrderId: 'IDENTITY-RECEIPT',
    });
    expect(posts(/\/atomic_order\/orders$/)).toHaveLength(1);
    expect(posts(/\/print_event$/)).toHaveLength(1);
    expect(posts(/\/payments$/)).toHaveLength(1);
  });

  it('does not mistake a legacy-looking non-screen order for an earlier hand entry', async () => {
    const screen = await setup();
    const otherLane = await saveLegacy(STORE_A);
    const result = await captureScreenOrders(await request(screen, STORE_A));
    expect(result).toMatchObject({ ok: true, results: [{ status: 'entered', inClover: true }] });
    expect(await getRepo().listOrders()).toHaveLength(2);
    expect(await getRepo().getOrder(otherLane.id)).toEqual(otherLane);
    expect(posts(/\/atomic_order\/orders$/)).toHaveLength(1);
  });
});
