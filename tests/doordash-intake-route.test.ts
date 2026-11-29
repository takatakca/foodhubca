import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDoorDashOrder } from '../lib/foodhub/adapters/doordash';
import { saveLocation } from '../lib/foodhub/catalog';
import { setDoorDashSleep } from '../lib/foodhub/doordash/retry';
import { pendingKey } from '../lib/foodhub/courier';
import { inboxSummary, receiveWebhook, replayInboxEntry, runInboxEntry } from '../lib/foodhub/inbox';
import { processIncomingOrder } from '../lib/foodhub/pipeline';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { runCloverRetries } from '../lib/foodhub/recovery';
import { getRepo } from '../lib/foodhub/repo';

const storeId = 'local-dd-intake';
const externalId = 'local-signed-order';
const originalKitchen = 'FIXTURE_NORTH';
const receiptId = 'fixture-original-clover-receipt';
const review = /DoorDash store routing could not be verified/;
const newOrder = {
  id: externalId, store: { merchant_supplied_id: storeId }, fulfillment_type: 'delivery', subtotal: 1250,
  categories: [{ items: [{ merchant_supplied_id: 'local-item', name: 'Fixture lunch', price: 1250, quantity: 1 }] }],
};

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('DOORDASH_DEVELOPER_ID', 'synthetic-dev');
  vi.stubEnv('DOORDASH_KEY_ID', 'synthetic-key');
  vi.stubEnv('DOORDASH_SIGNING_SECRET', 'c2VudGhldGlj');
  vi.stubEnv('DOORDASH_WEBHOOK_SECRET', 'local-only');
  vi.stubEnv('DOORDASH_PROVIDER_TYPE', 'synthetic_merchant');
  vi.stubEnv('FOODHUB_VIA_CLOVER', '');
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', '{"fixture-a":"local-a","fixture-b":"local-b"}');
  vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'on');
  vi.stubEnv('FOODHUB_CLOVER_RETRY_S', '30,120');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
  _resetOrderTypeCache();
  setDoorDashSleep(async () => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setDoorDashSleep();
});

async function fixture(phase: 'prepare' | 'receipt' | 'uncertainReceipt' | 'conflict' | 'retry' | 'retryConflict' | 'retryPrinter' | 'retryRateLimit'
  | 'printer' | 'confirmation' | 'backoff' | 'alreadyAccepted' | 'refused' | 'none') {
  const repo = getRepo();
  const mapping = await repo.upsertStore({ channel: 'doordash', channelStoreId: storeId, brandName: 'Synthetic Kitchen',
    locationCode: originalKitchen, cloverMerchantId: 'fixture-a', autoAccept: true, online: true, meta: {} });
  const writes: string[] = [];
  let creates = 0;
  const move = async () => repo.updateStore(mapping.id, { locationCode: 'FIXTURE_SOUTH', cloverMerchantId: 'fixture-b' });
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const path = new URL(input).pathname;
    if (init.method && init.method !== 'GET') writes.push(path);
    if (path.endsWith('/order_types')) {
      if (phase === 'prepare') await move();
      return Response.json({ elements: [{ id: 'delivery', label: 'Delivery' }] });
    }
    if (path.endsWith('/atomic_order/orders')) {
      creates++;
      if (phase === 'retryRateLimit' && creates <= 2) return Response.json({ message: 'Mock Clover rate limit' }, { status: 429 });
      if (phase.startsWith('retry') && creates === 1) return Response.json({ message: 'Mock definite Clover refusal' }, { status: 422 });
      if (phase === 'retryConflict') return Response.json({ message: 'Mock unresolved retry conflict' }, { status: 409 });
      if (phase === 'receipt' || phase === 'uncertainReceipt') await move();
      if (phase === 'conflict') return Response.json({ message: 'Mock unresolved Clover conflict' }, { status: 409 });
      if (phase === 'uncertainReceipt') {
        const stored = await repo.findOrder('doordash', externalId);
        if (stored) await repo.patchOrder(stored.id, { posRetry: { attempts: 1, nextAt: new Date(Date.now() + 60_000).toISOString() } });
        return Response.json({ message: 'Mock ambiguous Clover result' }, { status: 503 });
      }
      return Response.json({ id: receiptId, total: 1250 });
    }
    if (path.endsWith('/print_event')) {
      if (phase === 'printer') await repo.updateStore(mapping.id, { autoAccept: false });
      if (phase === 'retryPrinter') await repo.updateStore(mapping.id, { cloverMerchantId: 'fixture-b' });
      return Response.json({ id: 'local-print' });
    }
    if (path.endsWith(`/orders/${externalId}`) && init.method === 'PATCH') {
      if (phase === 'confirmation') await move();
      if (phase === 'backoff' || phase === 'alreadyAccepted') return Response.json({ message: 'Mock ambiguous provider result' }, { status: 503 });
      if (phase === 'refused') return Response.json({ message: 'Mock definite provider refusal' }, { status: 422 });
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected fixture request ${path}`);
  });
  if (phase === 'backoff') setDoorDashSleep(async () => { await move(); });
  if (phase === 'alreadyAccepted') setDoorDashSleep(async () => {
    const stored = await repo.findOrder('doordash', externalId);
    if (stored) await repo.patchOrder(stored.id, { acceptedBy: 'owner', doorDashAutoIntakePending: undefined }, { status: 'accepted' });
  });
  const entry = await receiveWebhook({ channel: 'doordash', kind: 'doordash', body: { order: newOrder }, reference: externalId });
  const run = () => runInboxEntry(entry.id);
  const order = () => repo.findOrder('doordash', externalId);
  return { repo, writes, entry, run, order, mapping };
}

describe('mapped direct DoorDash intake', () => {
  async function firstCloverRefusal(f: Awaited<ReturnType<typeof fixture>>, status = 422) {
    expect(await f.run()).toMatchObject({ status: 'done' });
    const order = (await f.order())!;
    expect(order.posError).toContain('HTTP ' + status);
    const retry = order.timeline?.posRetry;
    expect(retry).toMatchObject({ attempts: 0, nextAt: null, doorDashNextAt: expect.any(String) });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(retry!.doorDashNextAt!) + 1);
  }

  it('keeps both DoorDash rate-limit retries on the guarded schedule', async () => {
    const f = await fixture('retryRateLimit');
    await firstCloverRefusal(f, 429);
    const firstAttemptAt = Date.now();
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 0, failed: 1, gaveUp: 0 });
    const nextAttemptAt = firstAttemptAt + 120_000;
    expect((await f.order())?.timeline?.posRetry).toMatchObject({
      attempts: 1, nextAt: null, doorDashNextAt: new Date(nextAttemptAt).toISOString(),
    });
    expect(await runCloverRetries()).toMatchObject({ due: 0 });

    vi.setSystemTime(nextAttemptAt + 1);
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 1 });
    const saved = (await f.order())!;
    expect(saved).toMatchObject({ status: 'accepted', posOrderId: receiptId, timeline: { posMerchantId: 'fixture-a' } });
    expect(saved.timeline?.posRetry?.nextAt).toBeNull();
    expect(saved.timeline?.posRetry?.doorDashNextAt ?? null).toBeNull();
    expect((await f.repo.listEvents(saved.id)).filter(({ type }) => type === 'pos_injected')).toHaveLength(1);
    expect(await runCloverRetries()).toMatchObject({ due: 0 });
    expect(f.writes).toEqual([
      '/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/atomic_order/orders',
      '/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/print_event', '/marketplace/api/v1/orders/' + externalId,
    ]);
  });

  it('continues to run an untagged order using its legacy Clover retry date', async () => {
    const f = await fixture('retry');
    const normalized = parseDoorDashOrder(newOrder);
    expect(normalized).not.toBeNull();
    const { order } = await processIncomingOrder(normalized!);
    expect(order.timeline?.doorDashIntakeRoute).toBeUndefined();
    const retry = order.timeline?.posRetry;
    expect(retry).toMatchObject({ attempts: 0, nextAt: expect.any(String) });
    expect(retry?.doorDashNextAt ?? null).toBeNull();

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse(retry!.nextAt!) + 1);
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 1 });
    expect(await f.order()).toMatchObject({ status: 'accepted', posOrderId: receiptId });
    expect(f.writes).toEqual([
      '/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/atomic_order/orders',
      '/v3/merchants/fixture-a/print_event', '/marketplace/api/v1/orders/' + externalId,
    ]);
  });

  it('moves an existing tagged retry to the guarded schedule after another definitive refusal', async () => {
    const f = await fixture('retryRateLimit');
    expect(await f.run()).toMatchObject({ status: 'done' });
    const order = (await f.order())!;
    expect(order.timeline?.doorDashIntakeRoute).toBeTruthy();
    const olderDueAt = Date.now() + 30_000;
    await f.repo.patchOrder(order.id, {
      posRetry: { attempts: 0, nextAt: new Date(olderDueAt).toISOString(), lastError: order.posError ?? undefined },
    });

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(olderDueAt + 1);
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 0, failed: 1 });
    expect((await f.order())?.timeline?.posRetry).toMatchObject({
      attempts: 1, nextAt: null, doorDashNextAt: new Date(Date.now() + 120_000).toISOString(),
    });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('stops a due Clover retry after its original register changes within the same kitchen', async () => {
    const f = await fixture('retry');
    await firstCloverRefusal(f);
    await f.repo.updateStore(f.mapping.id, { cloverMerchantId: 'fixture-b' });
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 0, gaveUp: 1 });
    const held = await f.order();
    expect(held).toMatchObject({ status: 'new', posError: expect.stringMatching(review),
      timeline: { posRetry: { nextAt: null } } });
    expect(held?.timeline?.posRetry?.doorDashNextAt ?? null).toBeNull();
    expect(await runCloverRetries()).toMatchObject({ due: 0 });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('runs a due Clover retry on the original route and confirms the new receipt once', async () => {
    const f = await fixture('retry');
    await firstCloverRefusal(f);
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 1 });
    expect(await f.order()).toMatchObject({ status: 'accepted', posOrderId: receiptId, timeline: { posMerchantId: 'fixture-a' } });
    expect(await runCloverRetries()).toMatchObject({ due: 0 });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/atomic_order/orders',
      '/v3/merchants/fixture-a/print_event', `/marketplace/api/v1/orders/${externalId}`]);
  });

  it('retires a due retry with an ambiguous Clover response', async () => {
    const f = await fixture('retryConflict');
    await firstCloverRefusal(f);
    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 0, gaveUp: 1 });
    const held = await f.order();
    expect(held).toMatchObject({ status: 'new', posError: expect.stringMatching(review),
      timeline: { posRetry: { nextAt: null, uncertain: true } } });
    expect(held?.timeline?.posRetry?.doorDashNextAt ?? null).toBeNull();
    expect(await runCloverRetries()).toMatchObject({ due: 0 });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('removes both retry dates when the original kitchen is disabled before the due retry', async () => {
    const f = await fixture('retry');
    const kitchen = { code: originalKitchen, name: 'Synthetic Kitchen', address: '', active: true };
    await saveLocation(kitchen);
    await firstCloverRefusal(f);
    await saveLocation({ ...kitchen, active: false });

    expect(await runCloverRetries()).toMatchObject({ due: 1, recovered: 0, gaveUp: 1 });
    expect(await f.order()).toMatchObject({
      status: 'new', posError: expect.stringContaining('Kitchen disabled in the catalog'),
      timeline: { inactiveKitchenHold: true, posRetry: { nextAt: null, doorDashNextAt: null } },
    });
    expect(await runCloverRetries()).toMatchObject({ due: 0 });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('rechecks the original route before confirming a receipt recovered by a due retry', async () => {
    const f = await fixture('retryPrinter');
    await firstCloverRefusal(f);
    expect(await runCloverRetries()).toMatchObject({ due: 1 });
    expect(await f.order()).toMatchObject({ status: 'new', posOrderId: receiptId, channelError: expect.stringMatching(review),
      timeline: { posMerchantId: 'fixture-a', posRetry: { nextAt: null } } });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/atomic_order/orders',
      '/v3/merchants/fixture-a/print_event']);
  });

  async function interruptBeforeClover(f: Awaited<ReturnType<typeof fixture>>) {
    const received = f.repo.addEvent.bind(f.repo);
    const outage = vi.spyOn(f.repo, 'addEvent').mockImplementation(async (...args) => {
      if (args[1] === 'received') throw new Error('Synthetic stop after storing the signed order');
      return received(...args);
    });
    try {
      expect(await f.run()).toMatchObject({ status: 'failed' });
    } finally {
      outage.mockRestore();
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 100_000);
  }

  it('does not look for or create a receipt on a new register in the same kitchen after a worker stopped', async () => {
    const f = await fixture('none');
    await interruptBeforeClover(f);
    const [mapping] = await f.repo.listStores('doordash');
    await f.repo.updateStore(mapping.id, { cloverMerchantId: 'fixture-b' });
    const first = (await f.order())!;
    expect(await f.run()).toMatchObject({ status: 'failed', nextAt: null, orderId: first.id, lastError: expect.stringMatching(review) });
    expect(await f.order()).toMatchObject({ locationCode: originalKitchen, status: 'new', posError: expect.stringMatching(review) });
    expect(f.writes).toEqual([]);
  });

  it('resumes a certainly unsent order on its original verified route only once', async () => {
    const f = await fixture('none');
    await interruptBeforeClover(f);
    const first = await f.order();
    expect(first?.timeline?.doorDashIntakeRoute).toMatch(/^[a-f0-9]{64}$/);
    expect(first?.timeline?.doorDashCloverCreateStarted).toBeUndefined();
    expect(await f.run()).toMatchObject({ status: 'done', orderId: first?.id });
    expect(await f.order()).toMatchObject({ status: 'accepted', posOrderId: receiptId, timeline: { posMerchantId: 'fixture-a' } });
    expect(await runInboxEntry(f.entry.id, { replayBy: 'Fixture owner' })).toMatchObject({ status: 'done' });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/print_event', `/marketplace/api/v1/orders/${externalId}`]);
  });

  it('keeps the original route for review if a locally unlinked Clover create was already attempted', async () => {
    const f = await fixture('none');
    const patchOrder = f.repo.patchOrder.bind(f.repo);
    const outage = vi.spyOn(f.repo, 'patchOrder').mockImplementation(async (...args) => {
      if (args[2]?.posOrderId) throw new Error('Synthetic stop after one Clover create and before saving the receipt');
      return patchOrder(...args);
    });
    try {
      expect(await f.run()).toMatchObject({ status: 'failed' });
    } finally {
      outage.mockRestore();
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 100_000);
    expect(await f.run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect(await runInboxEntry(f.entry.id, { replayBy: 'Fixture owner' })).toMatchObject({ status: 'failed', nextAt: null });
    expect(await f.order()).toMatchObject({ status: 'new', posError: expect.stringMatching(review),
      timeline: { doorDashCloverCreateStarted: true, posRetry: { uncertain: true, nextAt: null } } });
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('keeps an unresolved Clover conflict off the automatic retry schedule even when the route still matches', async () => {
    const f = await fixture('conflict');
    expect(await f.run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect(await f.order()).toMatchObject({ status: 'new', posError: expect.stringMatching(review),
      timeline: { doorDashCloverCreateStarted: true, posRetry: { uncertain: true, nextAt: null } } });
    expect((await f.repo.listEvents((await f.order())!.id)).map((event) => event.type)).not.toContain('pos_retry_scheduled');
    expect(f.writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('applies a pending cancellation before resuming an interrupted unsent order', async () => {
    const f = await fixture('none');
    await f.repo.setKv(pendingKey('doordash', externalId), {
      status: { platformState: 'cancelled', detail: { reason: 'Synthetic cancellation' }, at: new Date().toISOString() },
    });
    const insertOrder = f.repo.insertOrderIfNew.bind(f.repo);
    const outage = vi.spyOn(f.repo, 'insertOrderIfNew').mockImplementation(async (...args) => {
      await insertOrder(...args);
      throw new Error('Synthetic stop just after storing the order, before consuming its pending cancellation');
    });
    try {
      expect(await f.run()).toMatchObject({ status: 'failed' });
    } finally {
      outage.mockRestore();
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 100_000);
    expect(await f.run()).toMatchObject({ status: 'done' });
    expect(await f.order()).toMatchObject({ status: 'cancelled' });
    expect(f.writes).toEqual([]);
  });

  it('parks an already mapped legacy order when its first register was never recorded', async () => {
    const f = await fixture('none');
    await interruptBeforeClover(f);
    const first = (await f.order())!;
    await f.repo.patchOrder(first.id, { doorDashIntakeRoute: undefined, posRetry: undefined });
    expect(await f.run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect(f.writes).toEqual([]);
  });

  it('parks the original order when the mapping changes during Clover preparation', async () => {
    const { run, order, writes, entry, repo } = await fixture('prepare');
    expect.soft(await run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect.soft(await order()).toMatchObject({ locationCode: originalKitchen, status: 'new', posError: expect.stringMatching(review) });
    expect.soft(writes).toEqual([]);
    const saved = (await order())!;
    expect.soft(saved.posOrderId).toBeUndefined();
    expect.soft(await runInboxEntry(entry.id, { replayBy: 'Fixture owner' })).toMatchObject({ status: 'failed', nextAt: null });
    expect.soft((await repo.listEvents(saved.id)).filter((event) => event.type === 'needs_attention')).toHaveLength(1);
    expect(writes).toEqual([]);
  });

  it('links the receipt to the original register before parking a remap, without print or confirmation', async () => {
    const { run, order, writes, entry } = await fixture('receipt');
    expect.soft(await run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect.soft(await order()).toMatchObject({ locationCode: originalKitchen, status: 'new', posOrderId: receiptId,
      channelError: expect.stringMatching(review), timeline: { posMerchantId: 'fixture-a', doorDashAutoIntakePending: true } });
    expect.soft(await runInboxEntry(entry.id, { replayBy: 'Fixture owner' })).toMatchObject({ status: 'failed', nextAt: null });
    expect(writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('limits a parked receipt, including Replay, to the order’s original kitchen', async () => {
    const { run, entry, writes } = await fixture('receipt');
    expect(await run()).toMatchObject({ status: 'failed' });
    expect((await inboxSummary({ locations: ['FIXTURE_SOUTH'] })).entries).toEqual([]);
    expect((await inboxSummary({ locations: [originalKitchen] })).entries.map(({ id }) => id)).toEqual([entry.id]);
    const actor = { username: 'fixture', name: 'Fixture manager', source: 'dashboard' as const };
    expect(await replayInboxEntry(entry.id, { ...actor, locations: ['FIXTURE_SOUTH'] })).toBeNull();
    expect(await replayInboxEntry(entry.id, { ...actor, locations: [originalKitchen] })).toMatchObject({ status: 'failed', nextAt: null });
    expect(writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('parks an uncertain first Clover response when the route changed with no automatic resend', async () => {
    const { run, order, writes, entry } = await fixture('uncertainReceipt');
    expect(await run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect(await order()).toMatchObject({ status: 'new', posError: expect.stringMatching(review), timeline: { posRetry: { attempts: 1, uncertain: true, nextAt: null } } });
    expect(await runInboxEntry(entry.id, { replayBy: 'Fixture owner' })).toMatchObject({ status: 'failed', nextAt: null });
    expect(writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders']);
  });

  it('honours auto-confirm being turned off before the first approval request', async () => {
    const { run, order, writes } = await fixture('printer');
    expect.soft(await run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect.soft(await order()).toMatchObject({ status: 'new', posOrderId: receiptId, timeline: { posMerchantId: 'fixture-a', printedAt: expect.any(String), doorDashAutoIntakePending: true } });
    expect(writes).toEqual(['/v3/merchants/fixture-a/atomic_order/orders', '/v3/merchants/fixture-a/print_event']);
  });

  it('leaves an ambiguous confirmation pending when the mapping moves before its next attempt', async () => {
    const { run, order, writes } = await fixture('backoff');
    expect.soft(await run()).toMatchObject({ status: 'failed', nextAt: null, lastError: expect.stringMatching(review) });
    expect.soft(await order()).toMatchObject({ status: 'new', posOrderId: receiptId, timeline: { posMerchantId: 'fixture-a', doorDashAutoIntakePending: true } });
    expect(writes.filter((path) => path.endsWith(`/orders/${externalId}`))).toHaveLength(1);
  });

  it('does not resend after a known acceptance is recorded during backoff', async () => {
    const { run, order, writes } = await fixture('alreadyAccepted');
    expect(await run()).toMatchObject({ status: 'done', nextAt: null });
    expect(await order()).toMatchObject({ status: 'accepted', posOrderId: receiptId, timeline: { acceptedBy: 'owner' } });
    expect(writes.filter((path) => path.endsWith(`/orders/${externalId}`))).toHaveLength(1);
  });

  it.each(['none', 'confirmation'] as const)('records a confirmed provider response with original receipt (%s)', async (phase) => {
    const { run, order, writes } = await fixture(phase);
    expect(await run()).toMatchObject({ status: 'done', nextAt: null });
    const saved = await order();
    expect(saved).toMatchObject({ locationCode: originalKitchen, status: 'accepted', posOrderId: receiptId, timeline: { posMerchantId: 'fixture-a' } });
    expect(saved?.timeline?.doorDashAutoIntakePending).toBeUndefined();
    expect(writes).toHaveLength(3);
  });

  it('retains the known provider refusal outcome and clears the interrupted-confirmation marker', async () => {
    const { run, order, writes } = await fixture('refused');
    expect(await run()).toMatchObject({ status: 'done', nextAt: null });
    const saved = await order();
    expect(saved).toMatchObject({ status: 'new', posOrderId: receiptId, channelError: expect.stringContaining('422') });
    expect(saved?.timeline?.doorDashAutoIntakePending).toBeUndefined();
    expect(writes).toHaveLength(3);
  });
});
