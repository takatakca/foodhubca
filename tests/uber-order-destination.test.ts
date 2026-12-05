import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as receiveUber } from '../app/api/foodhub/webhooks/uber-eats/route';
import { forgetUberTokenMemory } from '../lib/foodhub/adapters/uber-eats';
import { recoverMissedUberOrders } from '../lib/foodhub/adapters/uber-events';
import { getInboxEntry, INBOX, inboxSummary, replayInboxEntry, sweepInbox } from '../lib/foodhub/inbox';
import * as cloverSettlement from '../lib/foodhub/clover-settle';
import { runCloverRetries } from '../lib/foodhub/recovery';
import type { StoredOrder } from '../lib/foodhub/types';
import { runOrderAction } from '../lib/foodhub/pipeline';
import { getRepo } from '../lib/foodhub/repo';
import { UBER_PRINT_ROUTE_HOLD, UBER_ROUTE_HOLD } from '../lib/foodhub/adapters/uber-order-route';

const { deferred } = vi.hoisted(() => ({ deferred: [] as Array<() => Promise<void>> }));
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<void>) => { deferred.push(task); },
}));

const UBER = 'https://uber.fixture.test';
const CLOVER = 'https://clover.fixture.test';
const SIGNING_KEY = 'synthetic-uber-signing-key';
const STORE = 'fixture-uber-store';
const ORDER = 'fixture-uber-order';
const EVENT = 'fixture-uber-event';
const A = { locationCode: 'KITCHEN_A', brandName: 'Fixture A', cloverMerchantId: 'FIXTUREMERCHA' };
const B = { locationCode: 'KITCHEN_B', brandName: 'Fixture B', cloverMerchantId: 'FIXTUREMERCHB' };
const DESTINATIONS = 'uber_order_destinations';

async function mapStore() {
  return getRepo().upsertStore({
    channel: 'uber_eats', channelStoreId: STORE, ...A, autoAccept: true, online: true,
    meta: { uberPos: { storeId: STORE, orderManager: 'foodhub', integrationEnabled: true, checkedAt: new Date().toISOString() } },
  });
}

function post(eventId = EVENT, options: { event?: string; omitStore?: boolean } = {}) {
  const raw = JSON.stringify({
    event_id: eventId, event_type: options.event ?? 'orders.notification',
    meta: { resource_id: ORDER, ...(!options.omitStore && { user_id: STORE }) },
    resource_href: `${UBER}/v2/eats/order/${ORDER}`,
  });
  const signature = createHmac('sha256', SIGNING_KEY).update(raw).digest('hex');
  return receiveUber(new NextRequest('http://hub.local/api/foodhub/webhooks/uber-eats', {
    method: 'POST', headers: { 'x-uber-signature': signature }, body: raw,
  }));
}

async function runDeferred() {
  for (const task of deferred.splice(0)) await task();
}

function manager(location: string) {
  return { username: 'fixture-manager', name: 'Fixture manager', source: 'dashboard' as const, locations: [location] };
}

const provider = vi.fn<typeof fetch>();
let detailStore: string;
let detailOrder: string;
let detailState: string;
let onDetails: (() => Promise<unknown>) | undefined;
let onOrderTypeRead: (() => Promise<unknown>) | undefined;
let onWrite: ((path: string) => Promise<void>) | undefined;

function writes() {
  return provider.mock.calls
    .filter(([url, init]) => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(init?.method ?? 'GET') && new URL(String(url)).pathname !== '/oauth/v2/token')
    .map(([url]) => new URL(String(url)).pathname);
}

const accept = `/v1/eats/orders/${ORDER}/accept_pos_order`;
const createAtA = `/v3/merchants/${A.cloverMerchantId}/atomic_order/orders`;
const printAtA = `/v3/merchants/${A.cloverMerchantId}/print_event`;

async function expectServedAtA() {
  expect(await getRepo().findOrder('uber_eats', ORDER)).toMatchObject({
    locationCode: A.locationCode, brandName: A.brandName, status: 'accepted',
    timeline: { posMerchantId: A.cloverMerchantId },
  });
  expect(writes().sort()).toEqual([createAtA, printAtA, accept].sort());
}

async function expectHeld(eventId = EVENT) {
  expect(await getInboxEntry(eventId)).toMatchObject({ status: 'failed', nextAt: null });
  expect(await getRepo().findOrder('uber_eats', ORDER)).toBeNull();
  expect(writes()).toEqual([]);
}

beforeEach(() => {
  deferred.splice(0);
  detailStore = STORE;
  detailOrder = ORDER;
  detailState = 'CREATED';
  onDetails = undefined;
  onOrderTypeRead = undefined;
  onWrite = undefined;
  const env = {
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_VIA_CLOVER: undefined, FOODHUB_POS_INJECTION: 'on',
    LIVE_CONNECTORS_GLOBAL_ENABLED: 'true', FOODHUB_MEV: 'off', UBER_CLIENT_ID: 'synthetic-client',
    UBER_CLIENT_SECRET: 'synthetic-secret', UBER_ACCESS_TOKEN: 'synthetic-uber-token', UBER_WEBHOOK_SIGNING_KEY: SIGNING_KEY,
    UBER_BASE_URL: UBER, UBER_AUTH_URL: `${UBER}/oauth/v2/token`, CLOVER_BASE_URL: CLOVER,
    CLOVER_ACCESS_TOKEN: 'synthetic-clover-token', CLOVER_MERCHANT_ID: A.cloverMerchantId,
    CLOVER_MERCHANT_TOKENS: JSON.stringify({ [A.cloverMerchantId]: 'token-A', [B.cloverMerchantId]: 'token-B' }),
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.stubGlobal('__foodhubMem', undefined);
  forgetUberTokenMemory();
  provider.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (url.origin === UBER && url.pathname === '/oauth/v2/token') return Response.json({ access_token: 'synthetic', expires_in: 3600 });
    if (url.origin === UBER && method === 'GET' && url.pathname === `/v1/eats/stores/${STORE}/created-orders`) {
      return Response.json({ orders: [{ id: ORDER, placed_at: new Date(Date.now() - 120_000).toISOString() }] });
    }
    if (url.origin === UBER && method === 'GET' && url.pathname === `/v2/eats/order/${ORDER}`) {
      await onDetails?.();
      return Response.json({
        id: detailOrder, current_state: detailState, store: { id: detailStore }, placed_at: new Date().toISOString(),
        cart: { items: [{ id: 'fixture-item', title: 'Fixture dish', quantity: 1, price: { unit_price: { amount: 1200 } } }] },
        payment: { charges: { total: { amount: 1200, currency_code: 'CAD' } } },
      });
    }
    if (method === 'POST') await onWrite?.(url.pathname);
    if (url.origin === CLOVER && method === 'GET' && url.pathname.endsWith('/order_types')) {
      await onOrderTypeRead?.();
      return Response.json({ elements: [{ id: 'fixture-order-type', label: 'Uber Eats' }] });
    }
    if (url.origin === CLOVER && method === 'GET') return Response.json({ elements: [] });
    if (url.origin === CLOVER && method === 'POST' && url.pathname.endsWith('/atomic_order/orders')) return Response.json({ id: 'fixture-ticket', total: 1200 });
    if (url.origin === CLOVER && method === 'POST' && url.pathname.endsWith('/print_event')) return Response.json({});
    if (url.origin === UBER && method === 'POST' && url.pathname.endsWith('/accept_pos_order')) return Response.json({});
    throw new Error(`Unexpected fixture request: ${method} ${url.origin}${url.pathname}`);
  });
  vi.stubGlobal('fetch', provider);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('destination of a signed Uber order', () => {
  it('commits the original destination before answering and fulfills there once', async () => {
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    expect((await getRepo().getDoc(DESTINATIONS, ORDER))?.data).toMatchObject({
      orderId: ORDER, channelStoreId: STORE, viaClover: false,
      target: { storeId: store.id, locationCode: A.locationCode, brandName: A.brandName, merchantId: A.cloverMerchantId },
    });
    expect(await getInboxEntry(EVENT)).toMatchObject({ status: 'received' });
    expect(provider).not.toHaveBeenCalled();
    await runDeferred();
    expect((await post()).status).toBe(200);
    await runDeferred();
    await expectServedAtA();
  });

  it.each([
    ['kitchen', { locationCode: B.locationCode }],
    ['register', { cloverMerchantId: B.cloverMerchantId }],
    ['brand', { brandName: B.brandName }],
  ] as const)('holds a queued order when only its %s changes before the worker runs', async (_field, change) => {
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    await getRepo().updateStore(store.id, change);
    await runDeferred();
    await expectHeld();
  });

  it('holds a scheduled order when its destination changes during the details request', async () => {
    const store = await mapStore();
    expect((await post(EVENT, { event: 'orders.scheduled.notification' })).status).toBe(200);
    onDetails = () => getRepo().updateStore(store.id, B);
    await runDeferred();
    expect(provider.mock.calls.some(([url]) => String(url) === `${UBER}/v2/eats/order/${ORDER}`)).toBe(true);
    await expectHeld();
  });

  it('resumes an immediate inbox replay after the mapping changed while Clover read the order type', async () => {
    const repo = getRepo();
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    onOrderTypeRead = () => repo.updateStore(store.id, B);
    await runDeferred();
    expect(provider.mock.calls.some(([url]) => new URL(String(url)).pathname === `/v3/merchants/${A.cloverMerchantId}/order_types`)).toBe(true);
    expect(await getInboxEntry(EVENT)).toMatchObject({ status: 'failed', nextAt: null });
    expect(await repo.findOrder('uber_eats', ORDER)).toMatchObject({ locationCode: A.locationCode, brandName: A.brandName, status: 'new' });
    expect(writes()).toEqual([]);

    onOrderTypeRead = undefined;
    await repo.updateStore(store.id, A);
    expect(await replayInboxEntry(EVENT, manager(A.locationCode))).toMatchObject({ status: 'done' });
    await expectServedAtA();
  });

  it('keeps the original kitchen on concurrent redeliveries and only its manager can replay after restoration', async () => {
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    const original = await getRepo().getDoc(DESTINATIONS, ORDER);
    expect(original).not.toBeNull();
    await getRepo().updateStore(store.id, B);
    const redelivery = 'fixture-second-event';
    const responses = await Promise.all([post(), post(redelivery)]);
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    await runDeferred();
    await expectHeld();
    await expectHeld(redelivery);
    expect(await getRepo().getDoc(DESTINATIONS, ORDER)).toEqual(original);
    const visible = async (location: string) => (await inboxSummary({ locations: [location] })).entries.map((e) => e.id).sort();
    expect(await visible(A.locationCode)).toEqual([EVENT, redelivery].sort());
    expect(await visible(B.locationCode)).toEqual([]);
    expect(await replayInboxEntry(redelivery, manager(B.locationCode))).toBeNull();
    expect(writes()).toEqual([]);
    await getRepo().updateStore(store.id, A);
    expect(await replayInboxEntry(EVENT, manager(A.locationCode))).toMatchObject({ status: 'done' });
    expect(await replayInboxEntry(redelivery, manager(A.locationCode))).toMatchObject({ status: 'done' });
    await expectServedAtA();
  });

  it('uses the winning receipt when two deliveries race to record different destinations', async () => {
    const repo = getRepo();
    const store = await mapStore();
    await repo.updateStore(store.id, B);
    let reachedInsert!: () => void;
    const waiting = new Promise<void>((resolve) => { reachedInsert = resolve; });
    let allowInsert!: () => void;
    const resume = new Promise<void>((resolve) => { allowInsert = resolve; });
    const insert = repo.insertDocIfNew.bind(repo);
    vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, doc) => {
      reachedInsert();
      await resume;
      return insert(collection, doc);
    });

    const delayed = post('fixture-losing-event');
    await waiting;
    try {
      await repo.updateStore(store.id, A);
      expect((await post()).status).toBe(200);
      expect((await repo.getDoc(DESTINATIONS, ORDER))?.data).toMatchObject({ target: { locationCode: A.locationCode } });
      await repo.updateStore(store.id, B);
    } finally {
      allowInsert();
    }
    expect((await delayed).status).toBe(200);
    await runDeferred();
    await expectHeld();
    await expectHeld('fixture-losing-event');
    expect((await inboxSummary({ locations: [B.locationCode] })).entries).toEqual([]);
  });

  it.each(['store', 'order'] as const)('holds details whose %s id disagrees with the signed notice', async (field) => {
    await mapStore();
    if (field === 'store') detailStore = 'fixture-other-store';
    else detailOrder = 'fixture-other-order';
    expect((await post()).status).toBe(200);
    await runDeferred();
    await expectHeld();
    expect(await getRepo().findOrder('uber_eats', detailOrder)).toBeNull();
  });

  it('returns 503 when it cannot read the mapping, then accepts a signed retry', async () => {
    await mapStore();
    vi.spyOn(getRepo(), 'findStore').mockRejectedValueOnce(new Error('fixture mapping unavailable'));
    expect((await post()).status).toBe(503);
    expect(deferred).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
    expect(await getRepo().getDoc(DESTINATIONS, ORDER)).toBeNull();
    expect((await post()).status).toBe(200);
    await runDeferred();
    await expectServedAtA();
  });

  it('returns 503 when it cannot read connected Clover merchants to determine the default register', async () => {
    const repo = getRepo();
    const store = await mapStore();
    await repo.updateStore(store.id, { cloverMerchantId: null });
    vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
    const getKv = repo.getKv.bind(repo);
    const read = vi.spyOn(repo, 'getKv').mockImplementation(<T>(key: string) => {
      if (key === 'clover_oauth_merchants') return Promise.reject(new Error('fixture Clover connections unavailable'));
      return getKv<T>(key);
    });
    expect((await post()).status).toBe(503);
    expect(read).toHaveBeenCalledWith('clover_oauth_merchants');
    expect(await repo.getDoc(DESTINATIONS, ORDER)).toBeNull();
    expect(await repo.findOrder('uber_eats', ORDER)).toBeNull();
    expect(deferred).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
  });

  it('preserves the destination when the inbox write fails and Uber redelivers after a transfer', async () => {
    const store = await mapStore();
    const insert = getRepo().insertDocIfNew.bind(getRepo());
    const inboxDown = vi.spyOn(getRepo(), 'insertDocIfNew').mockImplementation(async (collection, doc) => {
      if (collection === INBOX) throw new Error('fixture inbox unavailable');
      return insert(collection, doc);
    });
    expect((await post()).status).toBe(503);
    inboxDown.mockRestore();
    expect(deferred).toHaveLength(0);
    expect(provider).not.toHaveBeenCalled();
    const first = await getRepo().getDoc(DESTINATIONS, ORDER);
    expect(first?.data).toMatchObject({ target: { storeId: store.id, locationCode: A.locationCode } });
    await getRepo().updateStore(store.id, B);
    expect((await post()).status).toBe(200);
    await runDeferred();
    await expectHeld();
    expect(await getRepo().getDoc(DESTINATIONS, ORDER)).toEqual(first);
  });

  it('checks the saved destination during an automatic retry after a failed Uber detail read', async () => {
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    onDetails = async () => { throw new Error('synthetic Uber details unavailable'); };
    await runDeferred();
    const attempt = await getInboxEntry(EVENT);
    expect(attempt).toMatchObject({ status: 'failed', nextAt: expect.any(String) });
    expect(writes()).toEqual([]);
    await getRepo().updateStore(store.id, B);
    onDetails = undefined;
    const due = Date.parse(attempt!.nextAt!);
    await sweepInbox({ now: due + 1 });
    await expectHeld();
  });

  it('prevents missed-order polling from bypassing a signed destination on a pending order', async () => {
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    await getRepo().updateStore(store.id, B);
    expect(await recoverMissedUberOrders()).toMatchObject({ recovered: 0 });
    expect(provider.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/created-orders'))).toBe(true);
    expect(writes()).toEqual([]);
    await runDeferred();
    await expectHeld();
  });

  it('retains a signed but initially unmapped storefront when a mapping is added before delivery', async () => {
    expect((await post()).status).toBe(200);
    expect((await getRepo().getDoc(DESTINATIONS, ORDER))?.data).toMatchObject({ orderId: ORDER, channelStoreId: STORE, target: null });
    await mapStore();
    expect((await post('fixture-redelivered-event')).status).toBe(200);
    await runDeferred();
    await expectHeld();
    await expectHeld('fixture-redelivered-event');
    expect((await inboxSummary({ locations: [A.locationCode] })).entries).toEqual([]);
  });

  it.each([
    { first: 'redelivery', hasStore: true }, { first: 'poll', hasStore: true },
    { first: 'redelivery', hasStore: false }, { first: 'poll', hasStore: false },
  ])('holds a pre-upgrade receipt (store supplied: $hasStore) when $first discovers the order first', async ({ first, hasStore }) => {
    const repo = getRepo();
    const store = await mapStore();
    const receivedAt = new Date(Date.now() - 120_000).toISOString();
    const old = {
      id: 'fixture-pre-upgrade-event', reference: ORDER, channel: 'uber_eats', kind: 'uber',
      status: 'received', attempts: 0, receivedAt, updatedAt: receivedAt,
      body: { event_type: 'orders.notification', event_id: 'fixture-pre-upgrade-event',
        meta: { resource_id: ORDER, ...(hasStore && { user_id: STORE }) }, resource_href: `${UBER}/v2/eats/order/${ORDER}` },
    };
    // A pre-upgrade writer stored only the signed payload and the inbox state.
    await repo.putDocs(INBOX, [{ id: old.id, key: old.status, at: receivedAt, data: old }]);
    await repo.updateStore(store.id, B);

    const redeliver = async () => {
      expect((await post()).status).toBe(200);
      await runDeferred();
      await expectHeld();
    };
    const poll = async () => {
      expect(await recoverMissedUberOrders()).toMatchObject({ recovered: 0 });
      expect(provider.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/created-orders'))).toBe(true);
      expect(await repo.findOrder('uber_eats', ORDER)).toBeNull();
      expect(writes()).toEqual([]);
    };
    if (first === 'redelivery') { await redeliver(); await poll(); }
    else { await poll(); await redeliver(); }
    expect((await inboxSummary({ locations: [B.locationCode] })).entries).toEqual([]);
    expect(await replayInboxEntry(old.id, manager(B.locationCode))).toBeNull();
  });

  it('holds a manual Send to Clover after a register-only transfer of an already stored Uber order', async () => {
    const repo = getRepo();
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    const insert = repo.insertOrderIfNew.bind(repo);
    vi.spyOn(repo, 'insertOrderIfNew').mockImplementationOnce(async (...args) => {
      await insert(...args);
      throw new Error('Fixture stopped after saving the order, before contacting Clover.');
    });
    await runDeferred();
    const saved = await repo.findOrder('uber_eats', ORDER);
    expect(saved).toMatchObject({ locationCode: A.locationCode, brandName: A.brandName, status: 'new' });
    expect(saved?.posOrderId).toBeFalsy();
    expect(writes()).toEqual([]);
    await repo.updateStore(store.id, { cloverMerchantId: B.cloverMerchantId });
    provider.mockClear();
    const held = await runOrderAction(saved!.id, 'retry_pos', { actor: manager(A.locationCode) });
    expect(held.result).toMatchObject({ ok: false });
    expect(held.order).toMatchObject({
      locationCode: A.locationCode, brandName: A.brandName, status: 'new', timeline: { posRetry: { nextAt: null } },
    });
    expect(provider).not.toHaveBeenCalled();
    await repo.updateStore(store.id, { cloverMerchantId: A.cloverMerchantId });
    const resumed = await runOrderAction(saved!.id, 'retry_pos', { actor: manager(A.locationCode) });
    expect(resumed.result).toMatchObject({ ok: true });
    expect(resumed.order).toMatchObject({ locationCode: A.locationCode, timeline: { posMerchantId: A.cloverMerchantId } });
    expect(writes().filter((path) => path.endsWith('/atomic_order/orders'))).toEqual([createAtA]);
  });

  it('holds the ticket and the accept when the destination changes while Clover creates the order', async () => {
    const repo = getRepo();
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    onWrite = async (path) => {
      if (path !== createAtA) return;
      onWrite = undefined;
      await repo.updateStore(store.id, B);
    };
    await runDeferred();
    expect(writes()).toEqual([createAtA]);
    const held = await repo.findOrder('uber_eats', ORDER);
    expect(held).toMatchObject({
      status: 'new', posOrderId: 'fixture-ticket', locationCode: A.locationCode,
      timeline: { posMerchantId: A.cloverMerchantId, printError: UBER_PRINT_ROUTE_HOLD },
    });
    expect(held?.timeline?.acceptedAt).toBeUndefined();
    expect(await repo.listEvents(held!.id)).toContainEqual(expect.objectContaining({
      type: 'needs_attention', detail: { reason: expect.stringContaining(UBER_ROUTE_HOLD) },
    }));
    expect((await runOrderAction(held!.id, 'print', { actor: manager(A.locationCode) })).result).toMatchObject({ ok: false, message: UBER_PRINT_ROUTE_HOLD });
    expect(writes()).toEqual([createAtA]);

    await repo.updateStore(store.id, A);
    expect((await runOrderAction(held!.id, 'print', { actor: manager(A.locationCode) })).result).toMatchObject({ ok: true });
    expect((await runOrderAction(held!.id, 'accept', { actor: manager(A.locationCode) })).result).toMatchObject({ ok: true });
    await expectServedAtA();
  });

  it('does not accept automatically when the destination changes while the ticket prints', async () => {
    const repo = getRepo();
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    onWrite = async (path) => {
      if (path !== printAtA) return;
      onWrite = undefined;
      await repo.updateStore(store.id, { cloverMerchantId: B.cloverMerchantId });
    };
    await runDeferred();
    expect(writes()).toEqual([createAtA, printAtA]);
    const held = await repo.findOrder('uber_eats', ORDER);
    expect(held).toMatchObject({ status: 'new', posOrderId: 'fixture-ticket', timeline: { posMerchantId: A.cloverMerchantId } });
    expect(held?.timeline?.acceptedAt).toBeUndefined();
    expect(await repo.listEvents(held!.id)).toContainEqual(expect.objectContaining({
      type: 'needs_attention', detail: { reason: expect.stringContaining(UBER_ROUTE_HOLD) },
    }));
  });

  it('uses the details store to fulfill a legacy notice without meta.user_id', async () => {
    await mapStore();
    expect((await post(EVENT, { omitStore: true })).status).toBe(200);
    const detailReads = () => provider.mock.calls.filter(([url]) => String(url) === `${UBER}/v2/eats/order/${ORDER}`).length;
    expect(detailReads()).toBe(1);
    expect((await getRepo().getDoc(DESTINATIONS, ORDER))?.data).toMatchObject({ channelStoreId: STORE, target: { locationCode: A.locationCode } });
    await runDeferred();
    expect(detailReads()).toBe(2);
    await expectServedAtA();
  });

  it('holds an order without meta.user_id when the store from its authenticated details moves after the 200', async () => {
    const repo = getRepo();
    const store = await mapStore();
    expect((await post(EVENT, { omitStore: true })).status).toBe(200);
    expect((await repo.getDoc(DESTINATIONS, ORDER))?.data).toMatchObject({
      channelStoreId: STORE, target: { storeId: store.id, locationCode: A.locationCode },
    });
    await repo.updateStore(store.id, B);
    await runDeferred();
    await expectHeld();
    expect((await inboxSummary({ locations: [A.locationCode] })).entries.map((e) => e.id)).toEqual([EVENT]);
    expect((await inboxSummary({ locations: [B.locationCode] })).entries).toEqual([]);
  });

  it('returns 503 when an order without meta.user_id cannot be identified from details and fulfills a redelivery once', async () => {
    await mapStore();
    onDetails = async () => { throw new Error('fixture Uber details unavailable at intake'); };
    expect((await post(EVENT, { omitStore: true })).status).toBe(503);
    expect(await getRepo().getDoc(DESTINATIONS, ORDER)).toBeNull();
    expect(deferred).toHaveLength(0);
    expect(writes()).toEqual([]);
    onDetails = undefined;
    expect((await post(EVENT, { omitStore: true })).status).toBe(200);
    await runDeferred();
    expect((await post(EVENT, { omitStore: true })).status).toBe(200);
    await runDeferred();
    await expectServedAtA();
  });

  it('preserves intake through Clover even if the channel switches to direct before processing', async () => {
    await mapStore();
    vi.stubEnv('FOODHUB_VIA_CLOVER', 'uber_eats');
    expect((await post()).status).toBe(200);
    vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
    await runDeferred();
    await expectHeld();
    expect(provider).not.toHaveBeenCalled();
  });
});

describe('orders already finished on Uber', () => {
  const finishedOutcome = { status: 'done', result: expect.stringMatching(/already finished on Uber/i) };

  async function existingOrder(fields: Partial<StoredOrder>) {
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({
      channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: ORDER, channelStoreId: STORE,
      brandName: A.brandName, locationCode: A.locationCode, fulfillment: 'delivery', placedAt: new Date().toISOString(),
      currency: 'CAD', subtotal: 12, total: 12, tax: 0, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {},
    });
    const saved = await repo.updateOrder(order.id, fields);
    if (!saved) throw new Error('Fixture order was not saved');
    return saved;
  }

  it('closes a restored receipt when Uber has already finished the order and ignores later duplicate notices', async () => {
    const repo = getRepo();
    const store = await mapStore();
    expect((await post()).status).toBe(200);
    await repo.updateStore(store.id, B);
    await runDeferred();
    await expectHeld();

    await repo.updateStore(store.id, A);
    detailState = 'FINISHED';
    expect(await replayInboxEntry(EVENT, manager(A.locationCode))).toMatchObject(finishedOutcome);
    detailState = 'CREATED';
    expect((await post()).status).toBe(200);
    expect((await post('fixture-follow-up', { event: 'orders.scheduled.notification' })).status).toBe(200);
    await runDeferred();
    expect(await getInboxEntry('fixture-follow-up')).toMatchObject(finishedOutcome);
    expect(await repo.findOrder('uber_eats', ORDER)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('keeps FINISHED from the authenticated store lookup before the HTTP acknowledgment', async () => {
    await mapStore();
    detailState = 'FINISHED';
    expect((await post(EVENT, { omitStore: true })).status).toBe(200);
    expect(provider.mock.calls.some(([url]) => String(url) === `${UBER}/v2/eats/order/${ORDER}`)).toBe(true);
    detailState = 'CREATED';
    await runDeferred();
    expect(await getInboxEntry(EVENT)).toMatchObject(finishedOutcome);
    expect(await getRepo().findOrder('uber_eats', ORDER)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('omits a finished order from missed-order recovery even while the created-orders listing still includes it', async () => {
    const repo = getRepo();
    await mapStore();
    detailState = 'FINISHED';
    expect(await recoverMissedUberOrders()).toMatchObject({ recovered: 0 });
    expect(provider.mock.calls.some(([url]) => String(url).includes('/created-orders'))).toBe(true);
    expect(provider.mock.calls.some(([url]) => String(url) === `${UBER}/v2/eats/order/${ORDER}`)).toBe(true);
    detailState = 'CREATED';
    expect(await recoverMissedUberOrders()).toMatchObject({ recovered: 0 });
    expect((await repo.listActivity()).some((entry) => entry.action === 'uber_order_recovered')).toBe(false);
    expect(await repo.findOrder('uber_eats', ORDER)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('stops a pending CREATED notification when a second worker sees FINISHED before the Clover write', async () => {
    await mapStore();
    expect((await post()).status).toBe(200);
    onOrderTypeRead = async () => {
      onOrderTypeRead = undefined;
      detailState = 'FINISHED';
      expect((await post('fixture-concurrent-finished')).status).toBe(200);
      await runDeferred();
    };
    await runDeferred();
    expect(await getInboxEntry('fixture-concurrent-finished')).toMatchObject(finishedOutcome);
    expect(await getRepo().findOrder('uber_eats', ORDER)).toMatchObject({ status: 'completed' });
    expect(writes()).toEqual([]);
  });

  it.each([
    { request: createAtA, expected: [createAtA] },
    { request: accept, expected: [createAtA, printAtA, accept] },
  ])('does not reopen a finished order when the in-flight provider write $request returns', async ({ request, expected }) => {
    await mapStore();
    expect((await post()).status).toBe(200);
    onWrite = async (path) => {
      if (path !== request) return;
      onWrite = undefined;
      detailState = 'FINISHED';
      expect((await post('fixture-finished-during-write')).status).toBe(200);
      await runDeferred();
    };
    await runDeferred();
    expect(await getInboxEntry('fixture-finished-during-write')).toMatchObject(finishedOutcome);
    const order = await getRepo().findOrder('uber_eats', ORDER);
    expect(order).toMatchObject({ status: 'completed', posOrderId: 'fixture-ticket', locationCode: A.locationCode });
    expect(order?.timeline?.completedAt).toBeUndefined();
    expect(writes()).toEqual(expected);
  });

  it('keeps a status set by another worker while the automatic accept call is in flight', async () => {
    const repo = getRepo();
    await mapStore();
    expect((await post()).status).toBe(200);
    onWrite = async (path) => {
      if (path !== accept) return;
      onWrite = undefined;
      const order = await repo.findOrder('uber_eats', ORDER);
      await repo.updateOrder(order!.id, { status: 'completed' });
    };
    await runDeferred();
    const order = await repo.findOrder('uber_eats', ORDER);
    expect(order).toMatchObject({ status: 'completed', posOrderId: 'fixture-ticket' });
    expect(order?.timeline?.acceptedAt).toBeUndefined();
    const types = (await repo.listEvents(order!.id)).map((event) => event.type);
    expect(types).not.toContain('accepted');
    expect(types).toContain('accept_skipped');
    expect(writes()).toEqual([createAtA, printAtA, accept]);
  });

  it('keeps a cancellation that lands between the last read and the accepted write', async () => {
    const repo = getRepo();
    await mapStore();
    expect((await post()).status).toBe(200);
    const settle = vi.spyOn(cloverSettlement, 'settleInClover').mockImplementation(async (order) => order);
    const patchOrder = repo.patchOrder.bind(repo);
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (id, timeline, extra, guard) => {
      if (extra?.status === 'accepted') await repo.updateOrder(id, { status: 'cancelled' });
      return patchOrder(id, timeline, extra, guard);
    });
    await runDeferred();
    const order = await repo.findOrder('uber_eats', ORDER);
    expect(order).toMatchObject({ status: 'cancelled', posOrderId: 'fixture-ticket' });
    expect(order?.timeline?.acceptedAt).toBeUndefined();
    const types = (await repo.listEvents(order!.id)).map((event) => event.type);
    expect(types).not.toContain('accepted');
    expect(types).toContain('needs_attention');
    expect(settle).toHaveBeenCalledWith(expect.objectContaining({ id: order!.id, status: 'cancelled' }));
    expect(writes()).toEqual([createAtA, printAtA, accept]);
  });

  it.each(['new', 'accepted', 'ready', 'dispatched'] as const)('closes a direct %s order without recording a Clover or fiscal settlement', async (status) => {
    await mapStore();
    const settle = vi.spyOn(cloverSettlement, 'settleInClover');
    const timeline = status === 'new'
      ? { posRetry: { nextAt: new Date(Date.now() - 1000).toISOString(), attempts: 1 } }
      : { posMerchantId: A.cloverMerchantId, acceptedAt: '2026-01-01T00:00:00.000Z' };
    const order = await existingOrder({ status, timeline, ...(status !== 'new' && { posOrderId: 'fixture-existing-ticket' }) });
    detailState = 'FINISHED';
    expect((await post()).status).toBe(200);
    await runDeferred();
    expect(await getInboxEntry(EVENT)).toMatchObject({ ...finishedOutcome, orderId: order.id });
    const after = await getRepo().getOrder(order.id);
    expect(after).toMatchObject({ status: 'completed', locationCode: A.locationCode, total: 12 });
    expect(after?.posOrderId).toBe(order.posOrderId);
    expect(after?.timeline?.acceptedAt).toBe(order.timeline?.acceptedAt);
    expect(after?.timeline?.completedAt).toBeUndefined();
    expect(after?.timeline?.posPaymentId).toBeUndefined();
    expect(await runCloverRetries()).toMatchObject({ due: 0 });
    expect(settle).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it.each([
    { status: 'cancelled', timeline: { cancelledAt: '2026-01-01T00:00:00.000Z' } },
    { status: 'completed', timeline: { completedAt: '2026-01-01T00:00:00.000Z' } },
    { status: 'failed' }, { status: 'accepted', viaPos: 'clover' },
    { status: 'accepted', viaHub: 'screen' }, { status: 'accepted', viaHub: 'relay' },
    { status: 'accepted', locationCode: B.locationCode },
    { status: 'accepted', posOrderId: 'fixture-other-ticket', timeline: { posMerchantId: B.cloverMerchantId } },
  ] satisfies Partial<StoredOrder>[])('preserves a record with terminal status or different ownership ($status, $viaPos, $viaHub, $locationCode, $posOrderId)', async (fields) => {
    await mapStore();
    const order = await existingOrder(fields);
    detailState = 'FINISHED';
    expect((await post()).status).toBe(200);
    await runDeferred();
    expect(await getInboxEntry(EVENT)).toMatchObject(finishedOutcome);
    expect(await getRepo().getOrder(order.id)).toEqual(order);
    expect(writes()).toEqual([]);
  });
});
