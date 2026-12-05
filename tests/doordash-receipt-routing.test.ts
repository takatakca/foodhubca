import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as inboxGet, POST as inboxPost } from '../app/api/foodhub/inbox/route';
import { POST } from '../app/api/foodhub/webhooks/doordash/route';
import { doorDashOrderReceiptId } from '../lib/foodhub/doordash/order-receipt';
import { doorDashReceiptProposal, getInboxEntry, inboxSummary, replayInboxEntry, runInboxEntry, sweepInbox } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';
import { fireDueScheduled } from '../lib/foodhub/scheduling';

const queued = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (work: () => Promise<unknown>) => { queued.push(work); },
}));

const STORE = 'dd-routing-test';
const FIRST = 'TESTMERCH0001';
const SECOND = 'TESTMERCH0002';
const OWNER = { role: 'owner' as const, name: 'Test owner', username: 'owner', source: 'dashboard' as const };
const calls: { path: string; method: string }[] = [];

function order(id = 'dd-routed-order') {
  return {
    order: {
      id, delivery_short_code: 'T42', store: { merchant_supplied_id: STORE },
      subtotal: 1200, tax: 0, fulfillment_type: 'pickup',
      categories: [{ items: [{ name: 'Test meal', price: 1200, quantity: 1, line_item_id: 'line-test' }] }],
    },
  };
}

function submit(body: unknown) {
  return POST(new NextRequest('http://hub.test/api/foodhub/webhooks/doordash', {
    method: 'POST', headers: { Authorization: 'test-webhook-secret' }, body: JSON.stringify(body),
  }));
}

function mapOriginal(cloverMerchantId: string | null = FIRST) {
  return getRepo().upsertStore({
    channel: 'doordash', channelStoreId: STORE, brandName: 'Test brand', locationCode: 'TEST_NORTH',
    cloverMerchantId, autoAccept: true, online: true, meta: {},
  });
}

async function accepted(body = order()) {
  expect((await submit(body)).status).toBe(202);
  const { entries } = await inboxSummary({ withBodies: true });
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ status: 'received', body, reference: body.order.id });
  expect(await getRepo().findOrder('doordash', body.order.id)).toBeNull();
  expect(calls).toEqual([]);
  return entries[0];
}

async function oldReceipt(status: 'received' | 'processing' | 'failed' | 'done' = 'received') {
  const body = order('historical-dd-order');
  const at = new Date(Date.now() - 125_000).toISOString();
  const entry = {
    id: 'old-webhook-id', channel: 'doordash' as const, kind: 'doordash' as const,
    reference: body.order.id, body, status, attempts: status === 'received' ? 0 : 1,
    ...(status === 'failed' ? { nextAt: at } : {}), receivedAt: at, updatedAt: at,
  };
  await getRepo().putDocs('webhook_inbox', [{ id: entry.id, key: status, at, data: entry }]);
  return entry;
}

function withoutClover() {
  vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', undefined);
  vi.stubEnv('CLOVER_ACCESS_TOKEN', undefined);
  vi.stubEnv('CLOVER_CLIENT_ID', undefined);
  vi.stubEnv('CLOVER_CLIENT_SECRET', undefined);
}

async function finishResponseWork() {
  while (queued.length) await queued.shift()!();
}

function posCreates() {
  return calls.filter(c => c.path.endsWith('/atomic_order/orders') && c.method === 'POST').map(c => c.path);
}

beforeEach(() => {
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  queued.length = calls.length = 0;
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('FOODHUB_POS_INJECTION', 'on');
  vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('DOORDASH_WEBHOOK_SECRET', 'test-webhook-secret');
  vi.stubEnv('DOORDASH_DEVELOPER_ID', 'dev');
  vi.stubEnv('DOORDASH_PROVIDER_TYPE', 'fixture_provider');
  vi.stubEnv('DOORDASH_KEY_ID', 'key');
  vi.stubEnv('DOORDASH_SIGNING_SECRET', 'c2VjcmV0');
  vi.stubEnv('DOORDASH_ENV', undefined);
  vi.stubEnv('DOORDASH_SANDBOX_STORE_IDS', undefined);
  vi.stubEnv('CLOVER_BASE_URL', 'https://clover.test');
  vi.stubEnv('CLOVER_MERCHANT_ID', FIRST);
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', JSON.stringify({ [FIRST]: 'token-1', [SECOND]: 'token-2' }));
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ path: url.pathname, method: init?.method ?? 'GET' });
    let data: object = {};
    if (url.hostname === 'clover.test') {
      if (url.pathname.endsWith('/atomic_order/orders')) data = { id: 'test-pos-order', total: 1200 };
      else if (url.pathname.endsWith('/print_event')) data = { id: 'test-print', state: 'CREATED' };
      else data = { elements: [] };
    } else if (url.hostname !== 'openapi.doordash.com') throw new Error('Unexpected test HTTP destination');
    return Response.json(data);
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('DoorDash order-create receipt and kitchen assignment', () => {
  it.each([
    ['kitchen', { locationCode: 'TEST_SOUTH' }],
    ['brand', { brandName: 'Other test brand' }],
    ['register', { cloverMerchantId: SECOND }],
  ] as const)('holds an order when only its %s changed before the worker', async (_field, change) => {
    const original = await mapOriginal();
    const receipt = await accepted();
    await getRepo().updateStore(original.id, change);
    await finishResponseWork();

    expect(await getInboxEntry(receipt.id)).toMatchObject({ status: 'failed', nextAt: null });
    expect(await getRepo().findOrder('doordash', order().order.id)).toBeNull();
    expect(calls).toEqual([]);
    expect((await replayInboxEntry(receipt.id, OWNER))?.status).toBe('failed');
    expect(calls).toEqual([]);

    await mapOriginal();
    expect((await replayInboxEntry(receipt.id, OWNER))?.status).toBe('done');
    expect(await getRepo().findOrder('doordash', order().order.id)).toMatchObject({
      locationCode: 'TEST_NORTH', brandName: 'Test brand', posOrderId: 'test-pos-order',
    });
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
  });

  it('keeps the original payload and assignment across redelivery and worker restart', async () => {
    const original = await mapOriginal();
    const receipt = await accepted();
    queued.length = 0; // Process stopped after the 202.
    await getRepo().updateStore(original.id, { locationCode: 'TEST_SOUTH', cloverMerchantId: SECOND });
    const retry = order();
    retry.order.delivery_short_code = 'T43';
    expect((await submit(retry)).status).toBe(202);
    const { entries } = await inboxSummary({ withBodies: true });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: receipt.id, receivedAt: receipt.receivedAt, body: receipt.body });
    await sweepInbox({ now: Date.parse(receipt.updatedAt) + 125_000 });
    expect(await getInboxEntry(receipt.id)).toMatchObject({ status: 'failed', nextAt: null, attempts: 1 });
    await finishResponseWork();
    expect(await getRepo().findOrder('doordash', order().order.id)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('allows ordinary status updates and sends a stable mapping to its recorded register only once', async () => {
    const original = await mapOriginal();
    const receipt = await accepted();
    await getRepo().updateStore(original.id, { meta: { updatedByPoll: true } });
    expect((await submit(order())).status).toBe(202);
    await finishResponseWork();
    expect((await getInboxEntry(receipt.id))?.status).toBe('done');
    expect((await runInboxEntry(receipt.id))?.status).toBe('done');
    expect((await submit(order())).status).toBe(202);
    await finishResponseWork();
    expect(await getRepo().findOrder('doordash', order().order.id)).toMatchObject({
      locationCode: 'TEST_NORTH', posOrderId: 'test-pos-order', timeline: { posMerchantId: FIRST },
    });
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
    expect(calls.filter(c => c.method === 'PATCH' && c.path.endsWith('/orders/dd-routed-order'))).toHaveLength(1);
  });

  it('holds a change of the effective default Clover register', async () => {
    await mapOriginal(null);
    const receipt = await accepted();
    vi.stubEnv('CLOVER_MERCHANT_ID', SECOND);
    await finishResponseWork();
    expect((await getInboxEntry(receipt.id))?.status).toBe('failed');
    expect(await getRepo().findOrder('doordash', order().order.id)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('requires manual replay after mapping a store that was unknown on receipt', async () => {
    const receipt = await accepted();
    await mapOriginal();
    await finishResponseWork();
    expect(await getInboxEntry(receipt.id)).toMatchObject({ status: 'failed', nextAt: null, body: receipt.body });
    expect(await getRepo().findOrder('doordash', order().order.id)).toBeNull();
    expect(calls).toEqual([]);
    await replayInboxEntry(receipt.id, { ...OWNER, role: 'manager' });
    expect((await getInboxEntry(receipt.id))?.status).toBe('failed');
    expect(calls).toEqual([]);
    expect((await replayInboxEntry(receipt.id, OWNER))?.status).toBe('done');
    expect((await getInboxEntry(receipt.id))?.body).toEqual(receipt.body);
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
  });

  it('holds a deleted and recreated store row even at the same location and register', async () => {
    const first = await mapOriginal();
    const receipt = await accepted();
    await getRepo().deleteStore(first.id);
    const replacement = await mapOriginal();
    expect(first.id).not.toBe(replacement.id);
    await finishResponseWork();
    expect(await getInboxEntry(receipt.id)).toMatchObject({ status: 'failed', nextAt: null });
    expect(await getRepo().findOrder('doordash', order().order.id)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('continues to handle an older cancellation receipt stored in the generic inbox', async () => {
    await mapOriginal();
    const receipt = await accepted();
    await finishResponseWork();
    const at = new Date().toISOString();
    const legacy = {
      id: 'legacy-dd-cancellation', reference: receipt.reference, channel: 'doordash', kind: 'doordash',
      attempts: 0, status: 'received', receivedAt: at, updatedAt: at,
      body: { external_order_id: order().order.id, cancel_reason: 'Test cancellation' },
    };
    await getRepo().putDocs('webhook_inbox', [{ id: legacy.id, key: 'received', at, data: legacy }]);
    expect((await runInboxEntry(legacy.id))?.status).toBe('done');
    expect(await getRepo().findOrder('doordash', order().order.id)).toMatchObject({ status: 'cancelled' });
    expect(posCreates()).toHaveLength(1);
    expect((await getInboxEntry(receipt.id))?.status).toBe('done');
  });

  it('preserves a mapped Food Hub kitchen without Clover configured', async () => {
    withoutClover();
    await mapOriginal(null);
    const receipt = await accepted();
    await finishResponseWork();
    expect((await getInboxEntry(receipt.id))?.status).toBe('done');
    expect(await getRepo().findOrder('doordash', order().order.id)).toMatchObject({
      locationCode: 'TEST_NORTH', brandName: 'Test brand',
    });
    expect(posCreates()).toEqual([]);
  });

  it('holds an order if a formerly register-free kitchen gains a Clover register before processing', async () => {
    withoutClover();
    const store = await mapOriginal(null);
    const receipt = await accepted();
    await getRepo().updateStore(store.id, { cloverMerchantId: SECOND });
    await finishResponseWork();
    expect(await getInboxEntry(receipt.id)).toMatchObject({ status: 'failed', nextAt: null });
    expect(await getRepo().findOrder('doordash', order().order.id)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('keeps a scheduled ticket off a newly assigned register', async () => {
    const store = await mapOriginal();
    const due = Date.now() + 3 * 60 * 60_000;
    const payload = order();
    const scheduled = { order: { ...payload.order, estimated_pickup_time: new Date(due).toISOString() } };
    const receipt = await accepted(scheduled);
    await finishResponseWork();
    expect((await getInboxEntry(receipt.id))?.status).toBe('done');
    const saved = await getRepo().findOrder('doordash', payload.order.id);
    expect(saved?.timeline?.fireAt).toBeTruthy();
    expect(calls.filter(c => c.path.endsWith('/print_event'))).toHaveLength(0);
    await getRepo().updateStore(store.id, { cloverMerchantId: SECOND });
    await fireDueScheduled(due);
    expect(calls.filter(c => c.path.includes('/merchants/' + SECOND + '/'))).toEqual([]);
    expect((await getRepo().getOrder(saved!.id))?.timeline?.firedAt).toBeTruthy();
  });

  it('returns a retryable response if the receipt cannot be saved, and accepts the next delivery', async () => {
    await mapOriginal();
    vi.spyOn(getRepo(), 'insertDocIfNew').mockRejectedValueOnce(new Error('test database unavailable'));
    const response = await submit(order());
    expect(response.status).toBe(503);
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await inboxSummary()).entries).toHaveLength(0);
    expect(queued).toHaveLength(0);
    expect(calls).toHaveLength(0);
    await accepted();
    await finishResponseWork();
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
  });

  it('retains the original assignment if the initial write landed but the database reply was lost', async () => {
    const original = await mapOriginal();
    const repo = getRepo();
    const insert = repo.insertDocIfNew.bind(repo);
    vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, doc) => {
      await insert(collection, doc);
      throw new Error('test lost insert reply');
    });

    expect((await submit(order())).status).toBe(503);
    expect(queued).toHaveLength(0);
    expect(await repo.findOrder('doordash', order().order.id)).toBeNull();
    await repo.updateStore(original.id, { cloverMerchantId: SECOND });
    const receipt = await accepted();
    await finishResponseWork();
    expect(await getInboxEntry(receipt.id)).toMatchObject({ status: 'failed', nextAt: null });
    expect(calls).toEqual([]);
  });

  it('acknowledges a durable receipt after losing the state-change reply and sends one order', async () => {
    await mapOriginal();
    const repo = getRepo();
    const replace = repo.replaceDocRevision.bind(repo);
    vi.spyOn(repo, 'replaceDocRevision').mockImplementationOnce(async (collection, doc, previous, expectedKey) => {
      await replace(collection, doc, previous, expectedKey);
      throw new Error('test lost promotion reply');
    });

    const receipt = await accepted();
    expect((await submit(order())).status).toBe(202);
    await finishResponseWork();
    expect((await getInboxEntry(receipt.id))?.status).toBe('done');
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
  });
});

describe('historical DoorDash order receipts without a saved assignment', () => {
  it('holds the interrupted receipt after a reassignment until the owner reviews it', async () => {
    const store = await mapOriginal();
    const old = await oldReceipt();
    await getRepo().updateStore(store.id, { locationCode: 'TEST_SOUTH', cloverMerchantId: SECOND });
    const scopedView = () => inboxSummary({ locations: ['TEST_SOUTH'], withBodies: true });
    expect((await scopedView()).entries).toEqual([]);
    await sweepInbox();
    expect((await scopedView()).entries).toEqual([]);
    expect(await getInboxEntry(old.id)).toMatchObject({
      status: 'failed', nextAt: null, body: old.body, requiresDoorDashRouteConfirmation: true,
    });
    expect(await getRepo().findOrder('doordash', old.reference)).toBeNull();
    expect(calls).toEqual([]);
    const current = await doorDashReceiptProposal(old.id);
    expect(current).toMatchObject({ locationCode: 'TEST_SOUTH', merchantId: SECOND, brandName: 'Test brand' });
    if (!current) throw new Error('Expected the current mapping for review');
    await replayInboxEntry(old.id, { ...OWNER, role: 'manager' }, current);
    await replayInboxEntry(old.id, { ...OWNER, locations: ['TEST_SOUTH'] }, current);
    await replayInboxEntry(old.id, OWNER);
    await replayInboxEntry(old.id, OWNER, { ...current, locationCode: 'TEST_NORTH' });
    await replayInboxEntry(old.id, OWNER, { ...current, merchantId: FIRST });
    expect(calls).toEqual([]);
    expect(await getRepo().findOrder('doordash', old.reference)).toBeNull();

    await getRepo().updateStore(store.id, { brandName: 'Brand changed during review' });
    await replayInboxEntry(old.id, OWNER, current);
    expect(await getRepo().findOrder('doordash', old.reference)).toBeNull();
    expect(calls).toEqual([]);

    await mapOriginal();
    const reviewed = await doorDashReceiptProposal(old.id);
    expect(reviewed).toMatchObject({ locationCode: 'TEST_NORTH', merchantId: FIRST });
    if (!reviewed) throw new Error('Expected the restored mapping for review');
    vi.stubEnv('DASHBOARD_PASSWORD', 'Test-Owner-Password');
    const authorization = 'Basic ' + Buffer.from('owner:Test-Owner-Password').toString('base64');
    const endpoint = 'http://hub.test/api/foodhub/inbox';
    const proposalResponse = await inboxGet(new Request(endpoint + '?doorDashReceiptProposal=' + old.id, {
      headers: { authorization },
    }), {} as never);
    expect(proposalResponse.status).toBe(200);
    expect((await proposalResponse.json()).proposal).toEqual(reviewed);
    const reviewRequest = (confirmation: typeof current) => new Request(endpoint, {
      method: 'POST', headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({
        confirmDoorDashReceiptId: old.id,
        confirmedDoorDashRoute: { locationCode: confirmation.locationCode, merchantId: confirmation.merchantId, revision: confirmation.revision },
      }),
    });
    expect((await inboxPost(reviewRequest(current), {} as never)).status).toBe(409);
    expect(calls).toEqual([]);
    const review = await inboxPost(reviewRequest(reviewed), {} as never);
    expect(review.status).toBe(200);
    expect((await review.json()).entry.status).toBe('done');
    expect((await getInboxEntry(old.id))?.status).toBe('done');
    expect(await getRepo().findOrder('doordash', old.reference)).toMatchObject({
      brandName: 'Test brand', locationCode: 'TEST_NORTH', posOrderId: 'test-pos-order',
    });
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
    await getRepo().updateStore(store.id, { locationCode: 'TEST_SOUTH', cloverMerchantId: SECOND });
    const boundId = doorDashOrderReceiptId(old.reference);
    const bound = await getInboxEntry(boundId);
    expect(bound?.status).toBe('done');
    const verifiedTarget = bound?.resolvedDoorDashRoute?.target ?? bound?.doorDashRoute?.target;
    expect(verifiedTarget).toMatchObject({ locationCode: 'TEST_NORTH', merchant: FIRST });
    await replayInboxEntry(old.id, OWNER, current);
    expect((await submit(old.body)).status).toBe(202);
    await finishResponseWork();
    expect((await getInboxEntry(old.id))?.body).toEqual(old.body);
    expect(await getInboxEntry(boundId)).toEqual(bound);
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
  });

  it.each(['failed', 'processing'] as const)('holds a prior %s receipt when its automatic retry is due', async (status) => {
    const store = await mapOriginal();
    const old = await oldReceipt(status);
    await getRepo().updateStore(store.id, { locationCode: 'TEST_SOUTH', cloverMerchantId: SECOND });
    await sweepInbox();
    expect(await getInboxEntry(old.id)).toMatchObject({
      status: 'failed', nextAt: null, requiresDoorDashRouteConfirmation: true,
    });
    expect(await getRepo().findOrder('doordash', old.reference)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('a normal redelivery cannot reroute a still-pending historical order before review', async () => {
    const store = await mapOriginal();
    const old = await oldReceipt();
    await getRepo().updateStore(store.id, { locationCode: 'TEST_SOUTH', cloverMerchantId: SECOND });
    expect((await submit(old.body)).status).toBe(202);
    await finishResponseWork();
    await sweepInbox();
    expect(await getRepo().findOrder('doordash', old.reference)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('allows reviewed recovery when a matching newer bound receipt already exists after an upgrade', async () => {
    await mapOriginal();
    // The previous build saved the redelivery separately from the older generic receipt.
    // Restore that deployment's two persisted documents before running any work.
    const bound = await accepted(order('historical-dd-order'));
    queued.length = 0;
    const old = await oldReceipt();
    await runInboxEntry(bound.id);
    await runInboxEntry(old.id);
    expect(await getRepo().findOrder('doordash', old.reference)).toBeNull();
    expect(calls).toEqual([]);
    const proposal = await doorDashReceiptProposal(old.id);
    if (!proposal) throw new Error('Expected an owner-reviewable mapping');
    const resumed = await replayInboxEntry(old.id, OWNER, proposal);
    expect(resumed?.status).toBe('done');
    expect((await getInboxEntry(bound.id))?.status).toBe('done');
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
  });

  it('reconciles two historical deliveries of the same order after one confirmed send', async () => {
    await mapOriginal();
    const first = await oldReceipt();
    const laterAt = new Date(Date.parse(first.receivedAt) + 1000).toISOString();
    const second = { ...first, id: 'old-redelivery-id', receivedAt: laterAt, updatedAt: laterAt };
    await getRepo().putDocs('webhook_inbox', [{ id: second.id, key: second.status, at: laterAt, data: second }]);
    await sweepInbox();
    for (const receipt of [first, second]) {
      const confirmed = await doorDashReceiptProposal(receipt.id);
      if (!confirmed) throw new Error('Expected an owner-reviewable receipt');
      expect((await replayInboxEntry(receipt.id, OWNER, confirmed))?.status).toBe('done');
    }
    expect(posCreates()).toEqual([`/v3/merchants/${FIRST}/atomic_order/orders`]);
    expect((await getInboxEntry(first.id))?.orderId).toBe((await getInboxEntry(second.id))?.orderId);
  });

  it('leaves a completed historical order receipt intact during automatic recovery', async () => {
    await mapOriginal();
    const old = await oldReceipt('done');
    await sweepInbox();
    expect(await getInboxEntry(old.id)).toEqual(old);
    expect(calls).toEqual([]);
  });
});
