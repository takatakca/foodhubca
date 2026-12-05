import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as receiveSkipCancellation } from '../app/api/foodhub/webhooks/skip/cancel/route';
import { POST as receiveSkipFallback } from '../app/api/foodhub/webhooks/skip/failed/route';
import { POST as receiveSkipOrder } from '../app/api/foodhub/webhooks/skip/orders/route';
import { parseSkipOrder } from '../lib/foodhub/adapters/skip';
import { getInboxEntry, INBOX, inboxSummary, replayInboxEntry, sweepInbox, type InboxEntry } from '../lib/foodhub/inbox';
import { runOrderAction } from '../lib/foodhub/pipeline';
import { getRepo } from '../lib/foodhub/repo';

const deferred = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (callback: () => Promise<unknown>) => { deferred.push(callback); },
}));

const JET = 'https://jet.example.test';
const CLOVER = 'https://clover.example.test';
const SECRET = 'synthetic-skip-intake-secret';
const LOCATION = 'fixture-jet-location';
const REGISTER_A = 'INTAKECLOVERA';
const REGISTER_B = 'INTAKECLOVERB';
const original = { brandName: 'Fixture brand A', locationCode: 'KITCHEN_A', cloverMerchantId: REGISTER_A };
const owner = { username: 'fixture-owner', name: 'Fixture owner', source: 'dashboard' as const };
const managerB = { username: 'fixture-b', name: 'Kitchen B manager', source: 'dashboard' as const, locations: ['KITCHEN_B'] };

const provider = vi.fn<typeof fetch>();
const cashOrder = (merchant: string) => `${CLOVER}/v3/merchants/${merchant}/atomic_order/orders`;
const posAcknowledgement = (order: string) => `${JET}/order/${order}/sent-to-pos-success`;

function delivery() {
  return {
    id: 'fixture-jet-order', posLocationId: LOCATION, transmission_id: 'fixture-transmission',
    created_at: new Date().toISOString(), type: 'delivery-by-delivery-partner',
    items: [{ name: 'Fixture meal', price: 900, quantity: 1 }],
    payment: { items_in_cart: { inc_tax: 900, tax: 0 }, final: { inc_tax: 900, tax: 0 } },
  };
}

function signedRequest(path: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const signature = createHmac('sha256', SECRET).update(body).digest('base64');
  return new NextRequest(`http://hub.local/api/foodhub/webhooks/skip/${path}`, {
    method: 'POST', body, headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${signature}` },
  });
}

function receive(order: ReturnType<typeof delivery>) {
  return receiveSkipOrder(signedRequest('orders', order));
}

function assign(changes: Partial<typeof original> = {}) {
  return getRepo().upsertStore({
    channel: 'skip', channelStoreId: LOCATION, ...original, ...changes, autoAccept: true, online: true, meta: {},
  });
}

function writes() {
  return provider.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => String(url));
}

async function acceptDelivery(order: ReturnType<typeof delivery>) {
  const response = await receive(order);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ OrderId: order.id });
}

async function processWorkers() {
  await Promise.all(deferred.splice(0).map((run) => run()));
}

beforeEach(async () => {
  deferred.length = 0;
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
  vi.stubEnv('FOODHUB_POS_INJECTION', 'on');
  vi.stubEnv('FOODHUB_CLOVER_ORDER_TYPES', 'off');
  vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'off');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('SKIP_JET_API_KEY', 'test-jet-key');
  vi.stubEnv('SKIP_JET_BASE_URL', JET);
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', SECRET);
  vi.stubEnv('CLOVER_BASE_URL', CLOVER);
  vi.stubEnv('CLOVER_MERCHANT_ID', REGISTER_A);
  vi.stubEnv('CLOVER_ACCESS_TOKEN', 'test-token-a');
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', JSON.stringify({ [REGISTER_B]: 'test-token-b' }));
  provider.mockReset().mockImplementation(async (url, init) => {
    const destination = new URL(String(url));
    if (destination.origin === CLOVER && destination.pathname.endsWith('/atomic_order/orders') && init?.method === 'POST') {
      return Response.json({ id: 'fixture-clover-order' });
    }
    if (destination.origin === CLOVER && destination.pathname.endsWith('/orders') && (!init?.method || init.method === 'GET')) {
      return Response.json({ elements: [] });
    }
    if (destination.origin === JET && /\/sent-to-pos-(success|failed)$/.test(destination.pathname) && init?.method === 'POST') {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected provider request to ${destination.origin}${destination.pathname}`);
  });
  vi.stubGlobal('fetch', provider);
  await assign();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('routing the first signed Skip order', () => {
  it('acknowledges storage before the worker and sends one order to the original register across redeliveries', async () => {
    const order = delivery();
    await acceptDelivery(order);
    expect(provider).not.toHaveBeenCalled();
    await processWorkers();
    await Promise.all([acceptDelivery(order), acceptDelivery(order)]);
    await processWorkers();

    expect(writes()).toEqual([cashOrder(REGISTER_A), posAcknowledgement(order.id)]);
    const stored = await getRepo().listOrders();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ externalOrderId: order.id, brandName: original.brandName, locationCode: original.locationCode, status: 'accepted' });
  });

  it.each([
    { field: 'kitchen', change: { locationCode: 'KITCHEN_B' } },
    { field: 'brand', change: { brandName: 'Fixture brand B' } },
    { field: 'register in the same kitchen', change: { cloverMerchantId: REGISTER_B } },
  ])('holds the first worker when the $field changes after the signed receipt', async ({ change }) => {
    const order = delivery();
    await acceptDelivery(order);
    await assign(change);
    await processWorkers();

    expect(writes()).toEqual([]);
    expect((await inboxSummary()).entries).toContainEqual(expect.objectContaining({ reference: order.id, status: 'failed', nextAt: null }));
    const saved = await getRepo().findOrder('skip', order.id);
    expect(saved?.status).not.toBe('accepted');
    expect(saved?.locationCode).not.toBe('KITCHEN_B');
    expect(saved?.brandName).not.toBe('Fixture brand B');
  });

  it('keeps the first assignment when concurrent redeliveries arrive after a reassignment', async () => {
    const order = delivery();
    await acceptDelivery(order);
    await assign({ brandName: 'Fixture brand B', locationCode: 'KITCHEN_B', cloverMerchantId: REGISTER_B });
    await Promise.all([acceptDelivery(order), acceptDelivery(order)]);
    await processWorkers();

    expect(writes()).toEqual([]);
    expect(await getRepo().listOrders({ locationCodes: ['KITCHEN_B'] })).toEqual([]);
    const entry = (await inboxSummary()).entries.find((receipt) => receipt.reference === order.id);
    expect(entry?.status).toBe('failed');
    if (!entry) throw new Error('Missing held receipt');
    expect((await inboxSummary({ locations: managerB.locations, withBodies: true })).entries).toEqual([]);
    expect(await replayInboxEntry(entry.id, managerB)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('resumes a held delivery only once on its restored route after an explicit replay', async () => {
    const order = delivery();
    await acceptDelivery(order);
    await assign({ locationCode: 'KITCHEN_B', cloverMerchantId: REGISTER_B });
    await processWorkers();
    const entry = (await inboxSummary()).entries.find((receipt) => receipt.reference === order.id);
    expect(entry?.status).toBe('failed');
    if (!entry) throw new Error('Missing held receipt');
    await assign();
    await sweepInbox({ now: Date.parse(order.created_at) + 125_000 });
    expect(writes()).toEqual([]);

    expect((await replayInboxEntry(entry.id, owner))?.status).toBe('done');
    await replayInboxEntry(entry.id, owner);
    expect(writes()).toEqual([cashOrder(REGISTER_A), posAcknowledgement(order.id)]);
    expect(await getRepo().findOrder('skip', order.id)).toMatchObject({
      locationCode: original.locationCode, brandName: original.brandName, status: 'accepted',
    });
  });

  it('replays immediately in the original kitchen when the register changed after the first ticket was stored', async () => {
    const repo = getRepo();
    const order = delivery();
    await acceptDelivery(order);
    const insert = repo.insertOrderIfNew.bind(repo);
    const afterInsert = vi.spyOn(repo, 'insertOrderIfNew').mockImplementationOnce(async (...args) => {
      const stored = await insert(...args);
      await assign({ locationCode: 'KITCHEN_B', cloverMerchantId: REGISTER_B });
      return stored;
    });
    try {
      await processWorkers();
      expect(afterInsert).toHaveBeenCalledOnce();
    } finally { afterInsert.mockRestore(); }
    expect(writes()).toEqual([]);
    const stored = await repo.findOrder('skip', order.id);
    expect(stored).toMatchObject({ status: 'new', locationCode: original.locationCode });
    const entry = (await inboxSummary()).entries.find((receipt) => receipt.reference === order.id);
    expect(entry).toMatchObject({ status: 'failed', nextAt: null });
    if (!entry) throw new Error('Missing held receipt');
    await assign();

    expect((await replayInboxEntry(entry.id, owner))?.status).toBe('done');
    expect(writes()).toEqual([cashOrder(REGISTER_A), posAcknowledgement(order.id)]);
    expect(await repo.listOrders()).toHaveLength(1);
    expect(await repo.findOrder('skip', order.id)).toMatchObject({ id: stored!.id, status: 'accepted', locationCode: original.locationCode });
  });

  it('preserves the first restaurant and payload across simultaneous conflicting restaurant redeliveries', async () => {
    const repo = getRepo();
    const order = delivery();
    const other = { ...order, posLocationId: 'other-jet-restaurant', items: [{ name: 'Other meal', price: 500, quantity: 1 }] };
    await repo.upsertStore({ channel: 'skip', channelStoreId: other.posLocationId, locationCode: 'KITCHEN_B',
      brandName: 'Fixture brand B', cloverMerchantId: REGISTER_B, autoAccept: true, online: true, meta: {} });
    await acceptDelivery(order);
    const before = (await inboxSummary({ withBodies: true })).entries;
    expect(before).toHaveLength(1);

    const responses = await Promise.all([receive(other), receive(order), receive(other)]);
    expect(responses.map((response) => response.status)).toEqual([503, 202, 503]);
    expect((await inboxSummary({ withBodies: true })).entries).toMatchObject([{
      id: before[0].id, reference: before[0].reference, receivedAt: before[0].receivedAt, skipRoute: before[0].skipRoute,
      body: before[0].body, status: 'received', attempts: 0, skipRedeliveryConfirmed: true,
    }]);
    expect(writes()).toEqual([]);
    await processWorkers();

    expect(writes()).toEqual([cashOrder(REGISTER_A), posAcknowledgement(order.id)]);
    const saved = await repo.findOrder('skip', order.id);
    expect(saved).toMatchObject({ channelStoreId: LOCATION, locationCode: original.locationCode, status: 'accepted' });
    expect(saved?.lines.map((line) => line.name)).toEqual(['Fixture meal']);
    expect(await repo.listOrders({ locationCodes: ['KITCHEN_B'] })).toEqual([]);
  });

  it('holds recovery of a previously stored kitchen order that has no verified intake route', async () => {
    const repo = getRepo();
    const incoming = delivery();
    const old = await repo.insertOrderIfNew({ ...parseSkipOrder(incoming)!, brandName: original.brandName,
      locationCode: original.locationCode, createdAt: new Date(Date.now() - 180_000).toISOString() });
    expect(old.order.timeline?.skipOrderRoute).toBeUndefined();
    await assign({ locationCode: 'KITCHEN_B', cloverMerchantId: REGISTER_B });
    await acceptDelivery(incoming);
    await processWorkers();

    const entry = (await inboxSummary()).entries.find((receipt) => receipt.reference === incoming.id);
    expect(entry).toMatchObject({ status: 'failed', nextAt: null });
    if (!entry) throw new Error('Missing held receipt');
    expect((await replayInboxEntry(entry.id, owner))?.status).toBe('failed');
    expect(await repo.getOrder(old.order.id)).toEqual(old.order);
    expect((await inboxSummary({ locations: managerB.locations, withBodies: true })).entries).toEqual([]);
    expect(await replayInboxEntry(entry.id, managerB)).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('holds a manual Clover resend of a legacy order when only the register changed', async () => {
    const repo = getRepo();
    const order = delivery();
    const old = await repo.insertOrderIfNew({ ...parseSkipOrder(order)!, brandName: original.brandName, locationCode: original.locationCode });
    expect(old.order.timeline?.skipOrderRoute).toBeUndefined();
    await assign({ cloverMerchantId: REGISTER_B });

    const retried = await runOrderAction(old.order.id, 'retry_pos');
    expect(retried.result.ok).toBe(false);
    expect(writes()).toEqual([]);
    expect(await repo.getOrder(old.order.id)).toMatchObject({ status: 'new', locationCode: original.locationCode });
    expect((await repo.getOrder(old.order.id))?.posOrderId).toBeFalsy();
  });

  it.each([
    { atReceipt: 'skip', atWorker: 'skip', scenario: 'Clover controls intake throughout' },
    { atReceipt: undefined, atWorker: 'skip', scenario: 'Clover takes over after the signed receipt' },
    { atReceipt: 'skip', atWorker: undefined, scenario: 'Clover releases intake while the first worker waits' },
  ])('holds the signed order when $scenario', async ({ atReceipt, atWorker }) => {
    const order = delivery();
    vi.stubEnv('FOODHUB_VIA_CLOVER', atReceipt);
    await acceptDelivery(order);
    vi.stubEnv('FOODHUB_VIA_CLOVER', atWorker);
    await processWorkers();

    expect(writes()).toEqual([]);
    const entry = (await inboxSummary()).entries.find((receipt) => receipt.reference === order.id);
    expect(entry).toMatchObject({ status: 'failed', nextAt: null });
    if (!entry) throw new Error('Missing held receipt');
    vi.stubEnv('FOODHUB_VIA_CLOVER', 'skip');
    expect((await replayInboxEntry(entry.id, owner))?.status).toBe('failed');
    vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
    await sweepInbox({ now: Date.parse(order.created_at) + 125_000 });
    expect(writes()).toEqual([]);

    const replay = await replayInboxEntry(entry.id, owner);
    if (atReceipt === 'skip') {
      expect(replay?.status).toBe('failed');
      expect(writes()).toEqual([]);
    } else {
      expect(replay?.status).toBe('done');
      expect(writes()).toEqual([cashOrder(REGISTER_A), posAcknowledgement(order.id)]);
    }
  });

  it.each(['cancel', 'failed'] as const)('honors the signed %s notice on replay after the intake route is restored', async (path) => {
    const repo = getRepo();
    const order = delivery();
    await acceptDelivery(order);
    await assign({ locationCode: 'KITCHEN_B', cloverMerchantId: REGISTER_B });
    await processWorkers();
    const entry = (await inboxSummary()).entries.find((receipt) => receipt.reference === order.id);
    expect(entry).toMatchObject({ status: 'failed', nextAt: null });
    if (!entry) throw new Error('Missing held receipt');
    await assign();

    const cancel = path === 'cancel';
    const payload = cancel ? { orderID: order.id, reason: { code: 'CUSTOMER_REQUEST' }, happenedAt: order.created_at }
      : { order: { orderId: order.id, restaurant: { id: LOCATION }, items: [] }, validationError: 'Missing fixture reference' };
    const handler = cancel ? receiveSkipCancellation : receiveSkipFallback;
    expect((await handler(signedRequest(path, payload))).status).toBe(200);
    expect((await repo.listDocs<InboxEntry>('skip_lifecycle_inbox')).map(({ data }) => data)).toContainEqual(
      expect.objectContaining({ kind: cancel ? 'skip_cancel' : 'skip_backup', status: 'received', reference: order.id, body: payload }),
    );
    expect(deferred).toHaveLength(1);
    await replayInboxEntry(entry.id, owner);

    const saved = await repo.findOrder('skip', order.id);
    expect(saved).toMatchObject({ status: cancel ? 'cancelled' : 'failed', locationCode: original.locationCode,
      timeline: cancel ? { cancelReason: 'CUSTOMER_REQUEST' } : { skipBackupReported: true } });
    expect(saved?.posOrderId).toBeFalsy();
    expect(writes()).toEqual([]);
    await processWorkers();
    expect(writes()).toEqual([]);
  });

  it.each(['recovery sweep', 'signed redelivery'] as const)('holds an unbound legacy receipt through %s and manual replay after reassignment', async (strategy) => {
    const order = delivery();
    const normalized = parseSkipOrder(order);
    expect(normalized).toBeTruthy();
    const receivedAt = order.created_at;
    const entry: InboxEntry = {
      id: 'fixture-legacy-receipt', channel: 'skip', kind: 'order', reference: order.id,
      status: 'received', receivedAt, updatedAt: receivedAt, attempts: 0, body: normalized,
    };
    await getRepo().putDocs(INBOX, [{ id: entry.id, key: entry.status, at: receivedAt, data: entry }]);
    await assign({ locationCode: 'KITCHEN_B', cloverMerchantId: REGISTER_B });
    if (strategy === 'signed redelivery') {
      await acceptDelivery(order);
      await processWorkers();
    }
    await sweepInbox({ now: Date.parse(receivedAt) + 125_000 });

    expect(writes()).toEqual([]);
    expect((await getInboxEntry(entry.id))?.status).toBe('failed');
    expect((await replayInboxEntry(entry.id, owner))?.status).toBe('failed');
    expect(writes()).toEqual([]);
    expect(await getRepo().listOrders({ locationCodes: ['KITCHEN_B'] })).toEqual([]);
  });
});
