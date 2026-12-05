import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../app/api/foodhub/webhooks/skip/driver/route';
import { parseSkipOrder } from '../lib/foodhub/adapters/skip';
import { inboxSummary, replayInboxEntry, sweepInbox } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';
import * as cloverBooks from '../lib/foodhub/pos/clover-books';
import type { NormalizedOrder } from '../lib/foodhub/types';

const callbacks = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (work: () => Promise<unknown>) => { callbacks.push(work); },
}));

const secret = 'synthetic-skip-secret';
const orderID = 'test-skip-driver-order';
const receipts = () => getRepo().listDocs<{ status: string }>('skip_driver_inbox');
const notice = (code: string, at = Date.now()) => ({
  orderID, driverStatus: { code }, happenedAt: new Date(at).toISOString(),
});

async function post(body: ReturnType<typeof notice>, key = secret) {
  const raw = JSON.stringify(body);
  const signature = crypto.createHmac('sha256', key).update(raw).digest('base64');
  return POST(new NextRequest('http://hub.local/api/foodhub/webhooks/skip/driver', {
    method: 'POST',
    headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${signature}` },
    body: raw,
  }));
}

async function seedOrder(source: Pick<NormalizedOrder, 'viaHub' | 'viaPos'> = {}) {
  const parsed = parseSkipOrder({
    id: orderID, posLocationId: 'TEST-STORE', type: 'delivery-by-delivery-partner',
    items: [{ name: 'Demo meal', price: 1000, quantity: 1 }],
    payment: { final: { inc_tax: 1150, tax: 150 } },
  });
  return (await getRepo().insertOrderIfNew({ ...parsed!, locationCode: 'TEST-KITCHEN', ...source })).order;
}

async function runAfterResponse() {
  for (const work of callbacks.splice(0)) await work();
}

beforeEach(() => {
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  callbacks.length = 0;
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', secret);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected request to an external service'); }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Skip driver receipts', () => {
  it('persists before acknowledging and recovers the notification if the post-response task is lost', async () => {
    const order = await seedOrder();
    const body = notice('driverAtRestaurant');
    const response = await post(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(body);
    expect((await receipts()).map(r => r.data.status)).toEqual(['received']);
    expect(await getRepo().listEvents(order.id)).toEqual([]);

    callbacks.length = 0;
    await sweepInbox({ now: Date.now() + 180_000 });
    expect((await receipts()).map(r => r.data.status)).toEqual(['done']);
    expect(await getRepo().findOrder('skip', orderID)).toMatchObject({ timeline: { courier: { status: 'at_store' } } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks Skip to retry after a failed durable write and accepts a later delivery', async () => {
    vi.spyOn(getRepo(), 'insertDocIfNew').mockRejectedValueOnce(new Error('simulated storage outage'));
    const body = notice('onItsWay');
    const unavailable = await post(body);
    expect(unavailable.status).toBe(503);
    expect(Number(unavailable.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(callbacks).toHaveLength(0);
    expect(await receipts()).toEqual([]);
    expect((await post(body)).status).toBe(200);
    expect((await receipts()).map(r => r.data.status)).toEqual(['received']);
  });

  it('deduplicates redelivery before processing and after the receipt completes', async () => {
    const order = await seedOrder();
    const body = notice('driverArrivingAtRestaurant');
    expect((await post(body)).status).toBe(200);
    expect((await post(body)).status).toBe(200);
    await runAfterResponse();
    expect((await post(body)).status).toBe(200);
    await runAfterResponse();
    await sweepInbox({ now: Date.now() + 180_000 });
    expect((await receipts()).map(r => r.data.status)).toEqual(['done']);
    expect((await getRepo().listEvents(order.id)).filter(e => e.type === 'courier')).toHaveLength(1);
  });

  it('waits for an order arriving later without creating one from the driver notice', async () => {
    expect((await post(notice('onItsWay'))).status).toBe(200);
    await runAfterResponse();
    expect(await getRepo().listOrders()).toEqual([]);
    expect(await receipts()).toHaveLength(1);

    await seedOrder();
    await sweepInbox({ now: Date.now() + 180_000 });
    expect((await receipts()).map(r => r.data.status)).toEqual(['done']);
    expect(await getRepo().findOrder('skip', orderID)).toMatchObject({ timeline: { courier: { status: 'picked_up' } } });
  });

  it('preserves delivery when an older pickup notice arrives later', async () => {
    const order = await seedOrder();
    const now = Date.now();
    expect((await post(notice('delivered', now))).status).toBe(200);
    await runAfterResponse();
    expect((await post(notice('onItsWay', now - 60_000))).status).toBe(200);
    await runAfterResponse();
    expect(await getRepo().findOrder('skip', orderID)).toMatchObject({
      status: 'completed', timeline: { courier: { status: 'delivered' } },
    });
    expect((await receipts()).map(r => r.data.status)).toEqual(['done', 'done']);
    expect((await getRepo().listEvents(order.id)).filter(e => e.type === 'courier')).toHaveLength(2);
  });

  it('keeps the latest pre-pickup observation and both provider timestamps when older notices are redelivered concurrently', async () => {
    const order = await seedOrder();
    const now = Date.now();
    const atStore = notice('driverAtRestaurant', now);
    const arriving = notice('driverArrivingAtRestaurant', now - 60_000);
    expect((await post(atStore)).status).toBe(200);
    await runAfterResponse();
    expect((await Promise.all([post(arriving), post(arriving)])).map(r => r.status)).toEqual([200, 200]);
    await Promise.all(callbacks.splice(0).map(work => work()));
    await sweepInbox({ now: now + 180_000 });
    expect(await getRepo().findOrder('skip', orderID)).toMatchObject({
      timeline: { courier: { status: 'at_store', reportedAt: atStore.happenedAt } },
    });
    expect((await receipts()).map(r => r.data.status)).toEqual(['done', 'done']);
    expect((await getRepo().listEvents(order.id)).map(e => e.detail)).toEqual([
      expect.objectContaining({ status: 'at_store', happenedAt: atStore.happenedAt }),
      expect.objectContaining({ status: 'arriving', happenedAt: arriving.happenedAt }),
    ]);
  });

  it.each([{ viaHub: 'relay' }, { viaPos: 'clover' }] as const)('keeps a direct driver receipt separate from a matching non-direct order (%o)', async source => {
    const order = await seedOrder(source);
    expect((await post(notice('delivered'))).status).toBe(200);
    const entries = (await inboxSummary({ withBodies: true })).entries;
    expect(entries).toHaveLength(1);
    const locations = ['TEST-KITCHEN'];
    expect((await inboxSummary({ withBodies: true, locations })).entries).toEqual([]);
    expect(await replayInboxEntry(entries[0].id, { username: 'fixture-manager', name: 'Test manager', source: 'dashboard', locations })).toBeNull();
    await runAfterResponse();
    expect((await receipts()).map(r => r.data.status)).toEqual(['done']);
    expect(await getRepo().getOrder(order.id)).toEqual(order);
    expect(await getRepo().listEvents(order.id)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resumes the same receipt when the database committed its insert but its acknowledgement was lost', async () => {
    const order = await seedOrder();
    const body = notice('onItsWay');
    const repo = getRepo();
    const insert = repo.insertDocIfNew.bind(repo);
    vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, doc) => {
      await insert(collection, doc);
      throw new Error('simulated lost commit acknowledgement');
    });
    expect((await post(body)).status).toBe(503);
    const before = await receipts();
    expect(before.map(r => r.data.status)).toEqual(['received']);
    expect(callbacks).toHaveLength(0);
    const response = await post(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(body);
    await runAfterResponse();
    const after = await receipts();
    expect(after.map(r => [r.id, r.data.status])).toEqual([[before[0].id, 'done']]);
    expect((await repo.listEvents(order.id)).filter(e => e.type === 'courier')).toHaveLength(1);
  });

  it.each([true, false])('keeps a single original-register settlement attempt across pickup and delivery, confirmed=%s', async (confirmed) => {
    const order = await seedOrder();
    await getRepo().patchOrder(order.id, { posMerchantId: 'TEST-MERCHANT' }, { posOrderId: 'TEST-CLOVER' });
    vi.stubEnv('FOODHUB_CLOVER_RECORD_PAYMENT', 'on');
    const payment = vi.spyOn(cloverBooks, 'recordCloverPayment').mockResolvedValue(confirmed
      ? { ok: true, paymentId: 'TEST-PAYMENT', amount: 11.5 } : { ok: false, error: 'Synthetic lost payment acknowledgement' });
    const pickup = notice('onItsWay', Date.now() - 60_000);
    for (const body of [pickup, notice('delivered'), pickup]) {
      expect((await post(body)).status).toBe(200);
      await runAfterResponse();
    }
    expect(payment).toHaveBeenCalledTimes(1);
    expect(payment).toHaveBeenCalledWith(expect.objectContaining({ id: order.id, posOrderId: 'TEST-CLOVER' }), 'TEST-MERCHANT');
    const stored = await getRepo().getOrder(order.id);
    expect(stored?.status).toBe('completed');
    if (confirmed) expect(stored?.timeline?.posPaymentId).toBe('TEST-PAYMENT');
    else expect(stored?.timeline?.posPaymentError).toContain('lost payment acknowledgement');
  });

  it('echoes unknown driver codes and rejects unsigned notices without scheduling work', async () => {
    const body = notice('future-code');
    const unknown = await post(body);
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual(body);
    expect((await post(notice('delivered'), 'wrong-secret')).status).toBe(401);
    expect(callbacks).toHaveLength(0);
    expect(await receipts()).toEqual([]);
    expect(await getRepo().listOrders()).toEqual([]);
  });
});
