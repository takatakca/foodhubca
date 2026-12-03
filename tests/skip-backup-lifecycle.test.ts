import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as replayWebhook } from '../app/api/foodhub/inbox/route';
import { POST as cancelWebhook } from '../app/api/foodhub/webhooks/skip/cancel/route';
import { POST as driverWebhook } from '../app/api/foodhub/webhooks/skip/driver/route';
import { POST as backupWebhook } from '../app/api/foodhub/webhooks/skip/failed/route';
import { parseSkipFailedOrder } from '../lib/foodhub/adapters/skip';
import { hashPassword } from '../lib/foodhub/auth';
import { settleInClover } from '../lib/foodhub/clover-settle';
import { buildCommandCenter } from '../lib/foodhub/command';
import { inboxSummary, replayInboxEntry, sweepInbox, type InboxEntry } from '../lib/foodhub/inbox';
import * as cloverBooks from '../lib/foodhub/pos/clover-books';
import { getRepo } from '../lib/foodhub/repo';
import { skipHandoffEvidence } from '../lib/foodhub/skip-handoff';

const deferred = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<unknown>) => { deferred.push(task); },
}));

const SECRET = 'synthetic-skip-lifecycle-secret';
const ORDER = 'fixture-skip-order';
const STORE = 'fixture-skip-store';
const KITCHEN = 'FIXTURE_KITCHEN';
const RECEIPTS = 'skip_lifecycle_inbox';
const provider = vi.fn<typeof fetch>();

const backup = (store = STORE, orderId = ORDER) => ({
  validationError: 'unknownReference', unknownReference: 'fixture-plu',
  order: { orderId, totalPrice: 1199, restaurant: { id: store }, items: [{ name: 'Fixture dish', plu: 'fixture-plu', price: 1199, quantity: 1 }] },
});
const cancel = (orderID = ORDER) => ({ orderID, reason: { code: 'CUSTOMER_REQUEST' }, happenedAt: new Date().toISOString() });
const handlers = { cancel: cancelWebhook, failed: backupWebhook, driver: driverWebhook };
type Notice = keyof typeof handlers;

function post(path: Notice, input: unknown, secret = SECRET) {
  const raw = JSON.stringify(input);
  const signature = createHmac('sha256', secret).update(raw).digest('base64');
  const req = new NextRequest(`http://hub.local/api/foodhub/webhooks/skip/${path}`, {
    method: 'POST', body: raw, headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${signature}` },
  });
  return handlers[path](req);
}

async function acknowledge(path: Notice, input: unknown) {
  const response = await post(path, input);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(input);
}

async function finishDeferred() {
  for (const task of deferred.splice(0)) await task();
}

function entries() { return getRepo().listDocs<InboxEntry>(RECEIPTS); }

async function savedOrder(reference = ORDER) {
  const order = await getRepo().findOrder('skip', reference);
  if (!order) throw new Error('Missing Skip order');
  return order;
}

async function mappedStore(store: string, kitchen: string) {
  await getRepo().upsertStore({
    channel: 'skip', channelStoreId: store, brandName: 'Fixture brand', locationCode: kitchen,
    cloverMerchantId: 'SYNTHETICMID1', autoAccept: true, online: true, meta: {},
  });
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', SECRET);
  vi.stubEnv('SKIP_WEBHOOK_API_KEY', undefined);
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubGlobal('__foodhubMem', undefined);
  deferred.length = 0;
  provider.mockReset().mockRejectedValue(new Error('Unexpected provider request'));
  vi.stubGlobal('fetch', provider);
  await mappedStore(STORE, KITCHEN);
});

afterEach(() => {
  try { expect(provider).not.toHaveBeenCalled(); }
  finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

describe('Signed Skip cancellation and tablet fallback', () => {
  it.each(['processed', 'waiting for its worker'] as const)('keeps a prior cancellation %s out of kitchen preparation', async (delivery) => {
    const notice = cancel();
    await acknowledge('cancel', notice);
    if (delivery === 'processed') await finishDeferred();
    else deferred.length = 0; // The cancellation was acknowledged immediately before this worker stopped.
    expect(await getRepo().listOrders()).toEqual([]);

    await acknowledge('failed', backup());
    await finishDeferred();
    const order = await savedOrder();
    expect(order).toMatchObject({
      status: 'cancelled', externalOrderId: ORDER, channelStoreId: STORE, locationCode: KITCHEN,
      timeline: { cancelReason: 'CUSTOMER_REQUEST', cancelledBy: 'customer' },
    });
    expect(skipHandoffEvidence(order)).toBeNull();
    const expectedAlert = `tablet:${order.id}`;
    expect((await buildCommandCenter({ locationCodes: [KITCHEN] })).alerts.map((alert) => alert.id)).not.toContain(expectedAlert);
    await sweepInbox({ now: Date.now() + 180_000 });
    await acknowledge('cancel', notice);
    await acknowledge('failed', backup());
    await finishDeferred();

    expect((await savedOrder()).id).toBe(order.id);
    expect(await getRepo().listOrders()).toHaveLength(1);
    const events = await getRepo().listEvents(order.id);
    expect(events.filter((event) => event.type === 'platform_status' && event.detail.state === 'cancelled')).toHaveLength(1);
  });

  it('shows a genuine first fallback only in the mapped kitchen and preserves one reported event across duplicates', async () => {
    const body = backup();
    await acknowledge('failed', body);
    await finishDeferred();
    const order = await savedOrder();
    expect(order).toMatchObject({ status: 'failed', total: 11.99, locationCode: KITCHEN, timeline: { skipBackupReported: true } });
    expect(skipHandoffEvidence(order)).toBe('reported');
    expect((await buildCommandCenter({ locationCodes: [KITCHEN] })).alerts.map((a) => a.id)).toContain(`tablet:${order.id}`);
    expect((await buildCommandCenter({ locationCodes: ['OTHER_KITCHEN'] })).alerts.map((a) => a.id)).not.toContain(`tablet:${order.id}`);
    const events = await getRepo().listEvents(order.id);
    expect(events.filter((e) => e.type === 'routed_to_skip_tablet')).toHaveLength(1);
    await acknowledge('failed', body);
    await finishDeferred();
    expect(await getRepo().listEvents(order.id)).toEqual(events);
    expect(await entries()).toHaveLength(1);
  });
  it.each(['cancel', 'failed'] as const)('keeps a signed %s receipt through a lost acknowledgement, deduplication and a stopped worker', async (path) => {
    const body = path === 'cancel' ? cancel() : backup();
    const repo = getRepo();
    const insert = repo.insertDocIfNew.bind(repo);
    expect((await post(path, body, 'wrong-fixture-key')).status).toBe(401);
    expect(await entries()).toEqual([]);
    const receiptWrite = vi.spyOn(repo, 'insertDocIfNew').mockImplementation(async (collection, doc) => {
      const written = await insert(collection, doc);
      if (collection === RECEIPTS) {
        receiptWrite.mockRestore();
        throw new Error('Fixture lost the database acknowledgement after commit');
      }
      return written;
    });
    expect((await post(path, body)).status).toBe(503);
    expect(deferred).toHaveLength(0);
    const before = await entries();
    expect(before.map((e) => e.data)).toMatchObject([{
      body, status: 'received', reference: ORDER, kind: path === 'cancel' ? 'skip_cancel' : 'skip_backup',
    }]);

    await acknowledge(path, body);
    deferred.length = 0;
    expect(await repo.listOrders()).toEqual([]);
    await sweepInbox({ now: Date.parse(before[0].data.receivedAt) + 2 * 3600_000 });
    await acknowledge(path, body);
    await finishDeferred();
    expect((await entries()).map((e) => [e.id, e.data.status])).toEqual([[before[0].id, 'done']]);
    if (path === 'failed') expect(await savedOrder()).toMatchObject({ locationCode: KITCHEN, status: 'failed' });
    else expect(await repo.listOrders()).toEqual([]);
  });

  it('matches the full provider order reference and keeps different stores from sharing one fallback receipt', async () => {
    const sharedPrefix = 'test-skip-'.padEnd(220, 'x');
    const stopped = sharedPrefix + '-stopped';
    const waiting = sharedPrefix + '-waiting';
    const otherStore = 'fixture-other-store';
    await mappedStore(otherStore, 'FIXTURE_OTHER');
    await acknowledge('cancel', cancel(stopped));
    await finishDeferred();
    for (const id of [waiting, stopped]) {
      await acknowledge('failed', backup(STORE, id));
      await finishDeferred();
    }
    const otherOrder = await savedOrder(waiting);
    expect(otherOrder).toMatchObject({ status: 'failed', locationCode: KITCHEN });
    expect(await savedOrder(stopped)).toMatchObject({ status: 'cancelled', locationCode: KITCHEN });

    await acknowledge('failed', backup(otherStore, waiting));
    await finishDeferred();
    expect(await savedOrder(waiting)).toEqual(otherOrder);
    const conflict = (await inboxSummary({ withBodies: true })).entries.find((e) => e.reference === waiting && e.kind === 'skip_backup');
    expect(conflict).toMatchObject({ status: 'failed', body: backup(otherStore, waiting) });
    if (!conflict) throw new Error('The mismatched store notice must remain available for review');
    for (const kitchen of [KITCHEN, 'FIXTURE_OTHER']) {
      const manager = { username: 'fixture', name: 'Fixture manager', source: 'dashboard' as const, locations: [kitchen] };
      expect((await inboxSummary({ withBodies: true, locations: manager.locations })).entries).not.toContainEqual(expect.objectContaining({ id: conflict.id }));
      expect(await replayInboxEntry(conflict.id, manager)).toBeNull();
    }
  });

  it.each([{ viaPos: 'clover' }, { viaHub: 'relay' }, { viaHub: 'screen' }] as const)('preserves existing kitchen and POS references for an order from %o', async (source) => {
    const parsed = parseSkipFailedOrder(backup());
    if (!parsed) throw new Error('Unreadable fixture');
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parsed, ...source, locationCode: KITCHEN });
    const before = await repo.patchOrder(order.id, { posMerchantId: 'FIXTURE-REGISTER' }, {
      status: 'ready', posOrderId: 'fixture-pos-id', channelError: 'Existing evidence',
    });
    await acknowledge('cancel', cancel());
    await acknowledge('failed', backup());
    await finishDeferred();
    expect(await savedOrder()).toEqual(before);
    expect(await repo.listEvents(order.id)).toEqual([]);
    expect((await inboxSummary({ withBodies: true, locations: [KITCHEN] })).entries).toEqual([]);
  });

  it('replays a retained notice on the original saved order after the platform store is reassigned', async () => {
    const parsed = parseSkipFailedOrder(backup());
    if (!parsed) throw new Error('Unreadable fixture');
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parsed, locationCode: KITCHEN });
    await repo.patchOrder(order.id, { posMerchantId: 'FIXTURE-REGISTER' }, { status: 'ready', posOrderId: 'fixture-pos-id' });
    await acknowledge('failed', backup());
    deferred.length = 0;
    const [receipt] = await entries();
    const store = await repo.findStore('skip', STORE);
    if (!store) throw new Error('Missing fixture mapping');
    await repo.updateStore(store.id, { locationCode: 'NEW_KITCHEN' });
    const manager = { username: 'fixture', name: 'Fixture manager', source: 'dashboard' as const };
    expect(await replayInboxEntry(receipt.id, { ...manager, locations: ['NEW_KITCHEN'] })).toBeNull();
    expect(await replayInboxEntry(receipt.id, { ...manager, locations: [KITCHEN] })).toMatchObject({ status: 'done', orderId: order.id });
    expect(await savedOrder()).toMatchObject({
      id: order.id, locationCode: KITCHEN, status: 'ready', posOrderId: 'fixture-pos-id',
      timeline: { posMerchantId: 'FIXTURE-REGISTER', skipBackupReported: true },
    });
  });

  it('replays a legacy fallback job only for its own kitchen and keeps it out of normal order processing', async () => {
    const repo = getRepo();
    const password = 'synthetic-skip-replay-password';
    const passwordHash = hashPassword(password);
    for (const [username, kitchen] of [['manager-local', KITCHEN], ['manager-other', 'OTHER_KITCHEN']]) {
      await repo.saveUser({ username, name: username, role: 'manager', locations: [kitchen], active: true, passwordHash });
    }
    const body = backup();
    // The old payload carries no captured mapping. This pre-existing order identifies the original kitchen.
    const original = parseSkipFailedOrder(body);
    if (!original) throw new Error('Unreadable fixture');
    await repo.insertOrderIfNew({ ...original, locationCode: KITCHEN });
    const job = await repo.addJob({
      channel: 'skip', kind: 'webhook_unparsed', reference: ORDER, status: 'error',
      request: { body, label: `skip failed order ${ORDER}` }, result: { reason: 'Fixture retained by older release' },
    });
    const replay = (username: string) => replayWebhook(new Request('http://hub.local/api/foodhub/inbox', {
      method: 'POST', body: JSON.stringify({ jobId: job.id }),
      headers: { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` },
    }), undefined);
    expect((await replay('manager-other')).status).toBe(404);
    expect(await entries()).toEqual([]);
    expect((await replay('manager-local')).status).toBe(200);
    const order = await savedOrder();
    expect(order).toMatchObject({ status: 'failed', locationCode: KITCHEN, timeline: { skipBackupReported: true } });
    expect((await entries()).map((e) => e.data)).toMatchObject([{ kind: 'skip_backup', status: 'done', orderId: order.id }]);
  });

  it.each([
    { status: 'dispatched', driverCode: 'onItsWay', paid: false },
    { status: 'dispatched', driverCode: 'onItsWay', paid: true },
    { status: 'completed', driverCode: 'delivered', paid: false },
    { status: 'completed', driverCode: 'delivered', paid: true },
  ] as const)('retains the Clover ticket, handoff and payment evidence on a late cancellation ($status, paid=$paid)', async ({ status, driverCode, paid }) => {
    vi.stubEnv('FOODHUB_CLOVER_RECORD_PAYMENT', 'off');
    const repo = getRepo();
    const parsed = parseSkipFailedOrder(backup());
    if (!parsed) throw new Error('Unreadable fixture');
    const { order } = await repo.insertOrderIfNew({ ...parsed, locationCode: KITCHEN });
    await repo.patchOrder(order.id, {
      posMerchantId: 'FIXTURE-REGISTER', ...(paid ? { posPaymentId: 'fixture-payment' } : {}),
    }, { status: 'ready', posOrderId: 'fixture-pos-order' });
    await acknowledge('driver', { orderID: ORDER, driverStatus: { code: driverCode }, happenedAt: new Date().toISOString() });
    await finishDeferred();
    const before = await savedOrder();
    expect(before.status).toBe(status);
    const originalEvents = await repo.listEvents(order.id);
    expect(originalEvents.some((e) => e.type === 'courier')).toBe(true);

    vi.stubEnv('FOODHUB_CLOVER_RECORD_PAYMENT', 'on');
    vi.stubEnv('FOODHUB_CLOVER_DELETE_CANCELLED', 'on');
    const close = vi.spyOn(cloverBooks, 'closeCancelledCloverOrder');
    const payment = vi.spyOn(cloverBooks, 'recordCloverPayment');
    const notice = cancel();
    await acknowledge('cancel', notice);
    await finishDeferred();
    await acknowledge('cancel', notice);
    await finishDeferred();
    await sweepInbox({ now: Date.now() + 180_000 });

    const final = await savedOrder();
    expect(final).toMatchObject({
      id: order.id, status: 'cancelled', locationCode: KITCHEN, posOrderId: before.posOrderId,
      timeline: { ...before.timeline, skipCancelledAfterFulfillment: status, cancelReason: 'CUSTOMER_REQUEST' },
    });
    expect(final.timeline?.posPaymentId).toBe(before.timeline?.posPaymentId);
    expect(final.timeline?.posClosedAt).toBe(before.timeline?.posClosedAt);
    const events = await repo.listEvents(order.id);
    for (const event of originalEvents) expect(events).toContainEqual(event);
    expect(events.filter((e) => e.type === 'platform_status' && e.detail.state === 'cancelled')).toMatchObject([
      { detail: { previousStatus: status, message: expect.any(String) } },
    ]);
    expect(close).not.toHaveBeenCalled();
    expect(payment).not.toHaveBeenCalled();
  });

  it.each([
    { kind: 'cancel', mode: 'worker' }, { kind: 'cancel', mode: 'manual' },
    { kind: 'failed', mode: 'worker' }, { kind: 'failed', mode: 'manual' },
  ] as const)('keeps a $kind receipt whose body names a different order from mutating either order on $mode replay', async ({ kind, mode }) => {
    const repo = getRepo();
    const other = 'fixture-other-order';
    const originalOrders = [];
    for (const reference of [ORDER, other]) {
      const parsed = parseSkipFailedOrder(backup(STORE, reference));
      if (!parsed) throw new Error('Unreadable fixture');
      const { order } = await repo.insertOrderIfNew({ ...parsed, locationCode: KITCHEN });
      originalOrders.push(order);
    }
    const body = (reference: string) => kind === 'cancel' ? cancel(reference) : backup(STORE, reference);
    await acknowledge(kind, body(ORDER));
    const [receipt] = await entries();
    await repo.putDocs(RECEIPTS, [{ ...receipt, data: { ...receipt.data, body: body(other) } }]);
    if (mode === 'worker') await finishDeferred();
    else {
      deferred.length = 0;
      await replayInboxEntry(receipt.id, { username: 'fixture-owner', name: 'Fixture owner', source: 'dashboard' });
    }
    expect((await entries())[0].data.status).not.toBe('done');
    for (const original of originalOrders) {
      expect(await repo.getOrder(original.id)).toEqual(original);
      expect(await repo.listEvents(original.id)).toEqual([]);
    }
  });

  it.each(['unknown after submission', 'skipped before submission'] as const)('retries a first Clover closure only when no request was sent ($0)', async (outcome) => {
    const repo = getRepo();
    const parsed = parseSkipFailedOrder(backup());
    if (!parsed) throw new Error('Unreadable fixture');
    const { order } = await repo.insertOrderIfNew({ ...parsed, locationCode: KITCHEN });
    await repo.patchOrder(order.id, { posMerchantId: 'FIXTURE-REGISTER' }, { status: 'ready', posOrderId: 'fixture-pos-order' });
    const skipped = outcome === 'skipped before submission';
    const close = vi.spyOn(cloverBooks, 'closeCancelledCloverOrder')
      .mockResolvedValueOnce({ ok: false, ...(skipped ? { skipped: true } : {}), message: skipped ? 'Disabled before send' : 'Uncertain transport response' })
      .mockResolvedValue({ ok: true, message: 'Fixture closure confirmed' });
    const notice = cancel();
    await acknowledge('cancel', notice);
    await finishDeferred();
    expect(close).toHaveBeenCalledTimes(1);
    expect((await savedOrder()).timeline?.posClosedAt).toBeFalsy();
    await acknowledge('cancel', notice);
    await finishDeferred();
    await settleInClover(await savedOrder());
    await settleInClover(await savedOrder());
    expect(close).toHaveBeenCalledTimes(skipped ? 2 : 1);
    const saved = await savedOrder();
    expect(saved.status).toBe('cancelled');
    if (skipped) expect(saved.timeline?.posClosedAt).toEqual(expect.any(String));
    else expect(saved.timeline?.posClosedAt).toBeFalsy();
  });

});
