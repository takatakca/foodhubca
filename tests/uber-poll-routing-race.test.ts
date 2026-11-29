import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetUberTokenMemory } from '../lib/foodhub/adapters/uber-eats';
import { recoverMissedUberOrders } from '../lib/foodhub/adapters/uber-events';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import { fireDueScheduled } from '../lib/foodhub/scheduling';

const startedAt = Date.now();
const placedAt = new Date(startedAt - 180_000).toISOString();
const json = (body: unknown) => Response.json(body);

async function fixture(changeAt: 'list' | 'detail' | 'orderType' | 'receipt', change: 'disconnect' | 'remap' | 'notes') {
  const repo = getRepo();
  const first = await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'fixture-a', brandName: 'Fixture',
    locationCode: 'NDG_MAIN', cloverMerchantId: 'register-a', autoAccept: true, online: true,
    meta: { uberPos: { orderManager: 'foodhub' }, provisioned: true } });
  await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'fixture-b', brandName: 'Fixture',
    locationCode: 'SAINT_LEONARD', cloverMerchantId: 'register-b', autoAccept: true, online: true, meta: first.meta });
  const calls: string[] = [];
  let changed = false;
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input);
    calls.push(`${init.method ?? 'GET'} ${pathname}`);
    const phase = pathname.includes('fixture-a/created-orders') ? 'list' : pathname.endsWith('/order-a') ? 'detail'
      : pathname.includes('register-a/order_types') ? 'orderType' : pathname.includes('register-a/atomic_order') ? 'receipt' : null;
    if (phase === changeAt && !changed) {
      changed = true;
      if (change === 'disconnect') await repo.updateStore(first.id, { meta: { provisioned: false, uberDisconnectedAt: new Date().toISOString() } });
      if (change === 'remap') await repo.updateStore(first.id, { locationCode: 'SAINT_LEONARD', cloverMerchantId: 'register-b' });
      if (change === 'notes') await repo.updateStore(first.id, { meta: { ...first.meta, unrelated: 'saved concurrently' } });
    }
    if (pathname.endsWith('/oauth/v2/token')) return json({ access_token: 'fixture-token', expires_in: 3600 });
    if (pathname.endsWith('/created-orders')) return json({ orders: [{ id: pathname.includes('fixture-a') ? 'order-a' : 'order-b', placed_at: placedAt }] });
    if (pathname.endsWith('/canceled-orders')) return json({ orders: [] });
    if (pathname.startsWith('/v2/eats/order/')) return json({ id: pathname.split('/').at(-1), placed_at: placedAt,
      store: { id: pathname.endsWith('order-a') ? 'fixture-a' : 'fixture-b' }, current_state: 'CREATED',
      cart: { items: [{ id: 'item', title: 'Fixture lunch', quantity: 1, price: { unit_price: { amount: 1000 } } }] },
      payment: { charges: { sub_total: { amount: 1000 }, total: { amount: 1000 } } } });
    if (pathname.includes('/atomic_order/')) return json({ id: `receipt-${pathname.split('/')[3]}`, total: 1000 });
    if (pathname.includes('/order_types')) return json({ elements: [{ id: 'delivery', label: 'Delivery' }] });
    if (pathname.endsWith('/accept') || pathname.endsWith('/accept_pos_order')) return new Response(null, { status: 204 });
    throw new Error(`Unexpected fixture request ${pathname}`);
  });
  return { repo, calls };
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('UBER_CLIENT_ID', 'fixture-app');
  vi.stubEnv('UBER_CLIENT_SECRET', 'fixture-secret');
  vi.stubEnv('FOODHUB_VIA_CLOVER', '');
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', '{"register-a":"fixture-a-token","register-b":"fixture-b-token"}');
  vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'off');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
  forgetUberTokenMemory();
  _resetOrderTypeCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('missed Uber order routing', () => {
  it.each([['list', 'disconnect'], ['detail', 'disconnect'], ['detail', 'remap']] as const)(
    'drops stale intake after the %s read and %s while still recovering the next store', async (changeAt, change) => {
      const { repo, calls } = await fixture(changeAt, change);
      expect(await recoverMissedUberOrders(startedAt)).toEqual({
        recovered: 1,
        coverage: { mode: 'direct', mappedStores: 2, locallyEligibleStores: 2, successfulCreatedOrdersReads: 2 },
      });
      expect(await repo.findOrder('uber_eats', 'order-a')).toBeNull();
      expect(await repo.findOrder('uber_eats', 'order-b')).toMatchObject({ status: 'accepted', posOrderId: 'receipt-register-b' });
      expect(calls.filter((call) => call.startsWith('POST /v3/'))).toEqual(['POST /v3/merchants/register-b/atomic_order/orders']);
      expect(calls.some((call) => call.includes('order-a/accept'))).toBe(false);
      expect(calls.includes('GET /v2/eats/order/order-a')).toBe(changeAt === 'detail');
    },
  );

  it('keeps independent metadata changes eligible and uses the witnessed register', async () => {
    const { repo } = await fixture('detail', 'notes');
    expect(await recoverMissedUberOrders(startedAt)).toMatchObject({ recovered: 2 });
    expect(await repo.findOrder('uber_eats', 'order-a')).toMatchObject({ status: 'accepted', posOrderId: 'receipt-register-a' });
  });

  it('holds the local order when the mapping changes while preparing Clover', async () => {
    const { repo, calls } = await fixture('orderType', 'remap');
    expect(await recoverMissedUberOrders(startedAt)).toMatchObject({ recovered: 2 });
    const held = await repo.findOrder('uber_eats', 'order-a');
    expect(held).toMatchObject({ status: 'new', locationCode: 'NDG_MAIN', posError: expect.stringContaining('Verify the Uber link') });
    expect(held?.posOrderId).toBeUndefined();
    expect(held?.timeline?.posRetry).toBeUndefined();
    expect(calls.filter((call) => call.includes('/atomic_order/'))).toEqual(['POST /v3/merchants/register-b/atomic_order/orders']);
    expect(calls.some((call) => call.includes('order-a/accept'))).toBe(false);
  });

  it('keeps a confirmed Clover receipt while withholding automatic acceptance after disconnect', async () => {
    const { repo, calls } = await fixture('receipt', 'disconnect');
    expect(await recoverMissedUberOrders(startedAt)).toMatchObject({ recovered: 2 });
    const held = await repo.findOrder('uber_eats', 'order-a');
    expect(held).toMatchObject({ status: 'new', posOrderId: 'receipt-register-a',
      timeline: { posMerchantId: 'register-a' }, channelError: expect.stringContaining('Verify the Uber link') });
    expect(calls.some((call) => call.includes('order-a/accept'))).toBe(false);
    await repo.patchOrder(held!.id, { fireAt: placedAt });
    vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'on');
    const beforeFire = calls.length;
    expect(await fireDueScheduled(startedAt)).toBe(0);
    expect(calls).toHaveLength(beforeFire);
  });
});
