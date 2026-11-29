import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetUberTokenMemory } from '../lib/foodhub/adapters/uber-eats';
import { handleUberEvent, recoverMissedUberOrders } from '../lib/foodhub/adapters/uber-events';
import { neverSentToClover, resendToClover, RESUME_AFTER_MS } from '../lib/foodhub/pipeline';
import { _resetOrderTypeCache, cloverOrderTitle } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import { fireDueScheduled } from '../lib/foodhub/scheduling';

const startedAt = Date.now();
const placedAt = new Date(startedAt - 180_000).toISOString();
const json = (body: unknown) => Response.json(body);

async function fixture(changeAt: 'list' | 'detail' | 'orderType' | 'receipt' | null = null, change: 'disconnect' | 'remap' | 'notes' = 'notes') {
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
  return { repo, calls, first };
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function interruptFirstPoll() {
  const context = await fixture();
  const { repo } = context;
  const addEvent = repo.addEvent.bind(repo);
  vi.spyOn(repo, 'addEvent').mockImplementationOnce(async (...args) => {
    await addEvent(...args);
    throw new Error('Stopped after the first saved Food Hub receipt');
  });
  expect(await recoverMissedUberOrders(startedAt)).toMatchObject({
    recovered: 1,
    error: 'Stopped after the first saved Food Hub receipt',
  });
  const firstOrder = (await repo.findOrder('uber_eats', 'order-a'))!;
  expect(firstOrder.status).toBe('new');
  return { ...context, firstOrder, reviewAt: Date.parse(firstOrder.createdAt) + RESUME_AFTER_MS };
}

describe('interrupted Uber polling intake', () => {
  it('preserves the first receipt and marks it once without reopening provider or Clover actions', async () => {
    const { repo, calls, firstOrder, reviewAt } = await interruptFirstPoll();
    const firstEvents = await repo.listEvents(firstOrder.id);
    expect(firstEvents).toMatchObject([{ type: 'received' }]);
    const before = calls.length;
    expect(await recoverMissedUberOrders(reviewAt - 1)).not.toHaveProperty('interruptedIntakes');
    await Promise.all([recoverMissedUberOrders(reviewAt), recoverMissedUberOrders(reviewAt)]);
    expect(await recoverMissedUberOrders(reviewAt + 1)).toMatchObject({ recovered: 0, interruptedIntakes: 1 });
    const review = await repo.getOrder(firstOrder.id);
    expect(review).toMatchObject({ id: firstOrder.id, createdAt: firstOrder.createdAt, status: 'new', locationCode: 'NDG_MAIN',
      timeline: { uberPollIntakeRoute: expect.any(String), uberPollIntakeReviewAt: new Date(reviewAt).toISOString(),
        posRetry: { attempts: 0, nextAt: null, uncertain: true, lastError: expect.any(String) } } });
    expect(review?.posOrderId).toBeUndefined();
    expect(review?.posError).toBeUndefined();
    // The age and existing retry state are enough to keep earlier releases from resuming an uncertain create.
    expect(neverSentToClover(firstOrder, reviewAt)).toBe(true);
    const { uberPollIntakeReviewAt: _review, uberPollIntakeRoute: _route, ...legacyTimeline } = review!.timeline!;
    expect(neverSentToClover({ ...review!, timeline: legacyTimeline }, reviewAt + 60_000)).toBe(false);
    expect(await repo.listEvents(firstOrder.id)).toEqual([
      ...firstEvents,
      expect.objectContaining({ type: 'needs_attention', detail: expect.objectContaining({ source: 'uber_poll_intake' }) }),
    ]);
    expect(calls.slice(before).every((call) => call.startsWith('GET ') && (call.endsWith('/created-orders') || call.endsWith('/canceled-orders')))).toBe(true);
  });

  it('repairs the audit event after an interruption in the review write and holds a later notification', async () => {
    const { repo, calls, firstOrder, reviewAt } = await interruptFirstPoll();
    vi.spyOn(repo, 'addEvent').mockRejectedValueOnce(new Error('Stopped before saving the review event'));
    expect(await recoverMissedUberOrders(reviewAt)).toMatchObject({ error: 'Stopped before saving the review event' });
    expect((await repo.getOrder(firstOrder.id))?.timeline?.uberPollIntakeReviewAt).toBe(new Date(reviewAt).toISOString());
    expect(await recoverMissedUberOrders(reviewAt + 1)).toMatchObject({ recovered: 0, interruptedIntakes: 1 });
    expect((await repo.listEvents(firstOrder.id)).map((event) => event.type)).toEqual(['received', 'needs_attention']);
    vi.spyOn(Date, 'now').mockReturnValue(reviewAt + 2);
    const before = calls.length;
    const notification = { event_type: 'orders.notification', meta: { resource_id: 'order-a', user_id: 'fixture-a' } };
    expect(await handleUberEvent(notification)).toMatchObject({ orderId: firstOrder.id, result: 'duplicate (already received)' });
    expect(calls.slice(before)).toEqual(['GET /v2/eats/order/order-a']);
  });

  it('preserves a cancellation recorded between reviewing the first receipt and writing the marker', async () => {
    const { repo, firstOrder, reviewAt } = await interruptFirstPoll();
    const patchOrder = repo.patchOrder.bind(repo);
    vi.spyOn(repo, 'patchOrder').mockImplementationOnce(async (...args) => {
      await repo.updateOrder(firstOrder.id, { status: 'cancelled' });
      return patchOrder(...args);
    });
    expect(await recoverMissedUberOrders(reviewAt)).not.toHaveProperty('interruptedIntakes');
    const current = await repo.getOrder(firstOrder.id);
    expect(current?.status).toBe('cancelled');
    expect(current?.timeline?.uberPollIntakeReviewAt).toBeUndefined();
    expect((await repo.listEvents(firstOrder.id)).map((event) => event.type)).toEqual(['received']);
  });

  it('lets a deliberate Clover retry link the original register receipt without creating another', async () => {
    const { repo, calls, firstOrder, reviewAt } = await interruptFirstPoll();
    expect(await recoverMissedUberOrders(reviewAt)).toMatchObject({ interruptedIntakes: 1 });
    const lookup = 'GET /v3/merchants/register-a/orders';
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') + ' ' + new URL(input).pathname !== lookup) return originalFetch(input, init);
      calls.push(lookup);
      return json({ elements: [{ id: 'first-clover-receipt', title: cloverOrderTitle(firstOrder), total: 1000 }] });
    });
    const before = calls.length;
    const reviewed = (await repo.getOrder(firstOrder.id))!;
    const deliberateRetry = await resendToClover(reviewed, { manual: true });
    expect(deliberateRetry.pos).toMatchObject({ ok: true, posOrderId: 'first-clover-receipt', adopted: true });
    expect(deliberateRetry.order).toMatchObject({ id: firstOrder.id, status: 'new', posOrderId: 'first-clover-receipt' });
    expect(calls.slice(before)).toEqual([lookup]);
    expect(await recoverMissedUberOrders(reviewAt + 1)).not.toHaveProperty('interruptedIntakes');
  });

  it.each(['ordinary webhook', 'relinked register', 'pending retry claim', 'terminal', 'Clover receipt', 'relay source', 'hands off'] as const)(
    'leaves the first receipt alone for %s', async (change) => {
      const { repo, first, firstOrder, reviewAt } = await interruptFirstPoll();
      if (change === 'ordinary webhook') await repo.patchOrder(firstOrder.id, { uberPollIntakeRoute: undefined });
      if (change === 'relinked register') await repo.updateStore(first.id, { cloverMerchantId: 'register-b' });
      if (change === 'pending retry claim') await repo.patchOrder(firstOrder.id, { posRetry: { attempts: 0, nextAt: null, claim: 'worker' } });
      if (change === 'terminal') await repo.updateOrder(firstOrder.id, { status: 'cancelled' });
      if (change === 'Clover receipt') await repo.patchOrder(firstOrder.id, { posMerchantId: 'register-a' }, { posOrderId: 'confirmed' });
      if (change === 'relay source') await repo.updateOrder(firstOrder.id, { viaHub: 'relay' });
      if (change === 'hands off') await repo.updateStore(first.id, { meta: { ...first.meta, doNotTouch: true } });
      expect(await recoverMissedUberOrders(reviewAt)).not.toHaveProperty('interruptedIntakes');
      expect((await repo.getOrder(firstOrder.id))?.timeline?.uberPollIntakeReviewAt).toBeUndefined();
      expect(await repo.listEvents(firstOrder.id)).toMatchObject([{ type: 'received' }]);
    });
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
