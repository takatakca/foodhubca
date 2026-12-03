import { readSkipRoute, SKIP_ORDER_INBOX } from '../lib/foodhub/skip-order-receipt';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as receiveSkipCancellation } from '../app/api/foodhub/webhooks/skip/cancel/route';
import { POST as receiveSkipOrder } from '../app/api/foodhub/webhooks/skip/orders/route';
import { POST as receiveSkipFallback } from '../app/api/foodhub/webhooks/skip/failed/route';
import { buildCommandCenter } from '../lib/foodhub/command';
import { skipHandoffEvidence, skipHandoffEvent, skipHandoffInstructions, skipHandoffLabel } from '../lib/foodhub/skip-handoff';
import { parseSkipOrder, skipAdapter } from '../lib/foodhub/adapters/skip';
import { INBOX, sweepInbox, type InboxEntry } from '../lib/foodhub/inbox';
import { autoAcceptAfterClover, processIncomingOrder, runOrderAction } from '../lib/foodhub/pipeline';
import { getRepo } from '../lib/foodhub/repo';

const afterCallbacks = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  after: (work: () => Promise<unknown>) => { afterCallbacks.push(work); },
}));

const JET = 'https://jet.example.test';
const CLOVER = 'https://clover.example.test';
const SECRET = 'test-jet-shared-secret';
const STORE = 'TEST-SKIP-STORE';
const MERCHANT = 'TESTMERCH0001';
const POS = 'test-clover-order';
const fetchMock = vi.fn<typeof fetch>();
let fallbackStatus: number;
let cloverReceipt: boolean;

const event = (id = 'skip-test-order') => ({
  id, posLocationId: STORE, type: 'delivery-by-delivery-partner', transmission_id: 'synthetic-transmission', created_at: new Date().toISOString(),
  items: [{ name: 'Test meal', price: 1000, quantity: 1 }], payment: { items_in_cart: { inc_tax: 1150, tax: 150 }, final: { inc_tax: 1150, tax: 150 } },
});

function outbound() {
  return fetchMock.mock.calls.map(([url]) => String(url));
}

const jetRequest = (id: string, result: 'success' | 'failed') => `${JET}/order/${id}/sent-to-pos-${result}`;

async function handleSignedOrder(body = event(), secret = SECRET) {
  const raw = JSON.stringify(body);
  const sig = crypto.createHmac('sha256', secret).update(raw).digest('base64');
  const response = await receiveSkipOrder(new NextRequest('http://hub.local/api/foodhub/webhooks/skip/orders', {
    method: 'POST', headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${sig}` }, body: raw,
  }));
  return response;
}

async function saveNoticeWithWorkerWithheld(path: 'failed' | 'cancel', body: unknown, reference: string) {
  const raw = JSON.stringify(body);
  const signature = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
  const waiting = afterCallbacks.length;
  const handler = path === 'failed' ? receiveSkipFallback : receiveSkipCancellation;
  const response = await handler(new NextRequest(`http://hub.local/api/foodhub/webhooks/skip/${path}`, {
    method: 'POST', headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${signature}` }, body: raw,
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(body);
  const kind = path === 'failed' ? 'skip_backup' : 'skip_cancel';
  expect((await getRepo().listDocs<InboxEntry>('skip_lifecycle_inbox')).map((r) => r.data)).toContainEqual(
    expect.objectContaining({ kind, status: 'received', reference, body }),
  );
  const work = afterCallbacks.splice(waiting);
  expect(work).toHaveLength(1);
  return work[0];
}

function saveCancellationWithWorkerWithheld(orderID: string) {
  return saveNoticeWithWorkerWithheld('cancel', { orderID, reason: { code: 'CUSTOMER_REQUEST' }, happenedAt: new Date().toISOString() }, orderID);
}

function saveBackupWithWorkerWithheld(orderId: string, storeId = STORE) {
  const body = { order: { orderId, restaurant: { id: storeId }, items: [] }, validationError: 'Fixture reference missing' };
  return saveNoticeWithWorkerWithheld('failed', body, orderId);
}

async function processQueuedOrder(order = event()) {
  const response = await handleSignedOrder(order);
  expect(response.status).toBe(202);
  expect(await response.json()).toEqual({ OrderId: order.id });
  expect(await getRepo().listDocs(SKIP_ORDER_INBOX)).toHaveLength(1);
  expect(fetchMock).not.toHaveBeenCalled();
  const work = afterCallbacks.shift();
  expect(work).toBeDefined();
  await work?.();
  const stored = await getRepo().findOrder('skip', order.id);
  expect(stored).toBeTruthy();
  return stored!;
}

beforeEach(async () => {
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  afterCallbacks.length = 0;
  fallbackStatus = 204;
  cloverReceipt = true;
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
  vi.stubEnv('FOODHUB_RELAY_CALLBACK_URL', undefined);
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('SKIP_JET_API_KEY', 'test-jet-api-key');
  vi.stubEnv('SKIP_JET_BASE_URL', JET);
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', SECRET);
  vi.stubEnv('CLOVER_BASE_URL', CLOVER);
  vi.stubEnv('CLOVER_MERCHANT_ID', MERCHANT);
  vi.stubEnv('CLOVER_ACCESS_TOKEN', 'test-clover-token');
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', undefined);
  vi.stubEnv('CLOVER_CLIENT_ID', undefined);
  vi.stubEnv('CLOVER_CLIENT_SECRET', undefined);
  vi.stubEnv('FOODHUB_POS_INJECTION', 'off');
  vi.stubEnv('FOODHUB_CLOVER_ORDER_TYPES', 'off');
  vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'off');
  fetchMock.mockReset().mockImplementation(async (url, init) => {
    const { origin, pathname } = new URL(String(url));
    if (origin === JET && init?.method === 'POST') {
      if (pathname.endsWith('/sent-to-pos-success')) return new Response(null, { status: 204 });
      if (pathname.endsWith('/sent-to-pos-failed')) return new Response(null, { status: fallbackStatus });
    }
    if (origin === CLOVER) {
      if (pathname.endsWith('/atomic_order/orders') && init?.method === 'POST') return Response.json(cloverReceipt ? { id: POS } : {});
      if (pathname.endsWith('/orders') && (!init?.method || init.method === 'GET')) return Response.json({ elements: [] });
    }
    throw new Error('Unexpected provider request');
  });
  vi.stubGlobal('fetch', fetchMock);
  await getRepo().upsertStore({ channel: 'skip', channelStoreId: STORE, brandName: 'Test brand', locationCode: 'TEST', autoAccept: true, online: true, meta: {} });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('automatic receipt of direct Skip orders', () => {
  it.each(['Clover off', 'no merchant'] as const)('uses the tablet backup when injection is skipped for %s', async (setup) => {
    if (setup === 'no merchant') {
      vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
      vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
      vi.stubEnv('CLOVER_ACCESS_TOKEN', undefined);
    }
    const incoming = event();
    const stored = await processQueuedOrder(incoming);
    expect(stored).toMatchObject({ status: 'failed', timeline: { skipHandoffRequest: 'acknowledged' }, channelError: expect.stringContaining('Skip acknowledged the tablet fallback request') });
    expect(stored.posOrderId).toBeUndefined();
    expect(outbound()).toEqual([jetRequest(incoming.id, 'failed')]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({ transmissionId: 'synthetic-transmission', errorCode: 'INACTIVE' });
    expect((await getRepo().listEvents(stored.id)).map((e) => e.type)).toContain('routed_to_skip_tablet');
  });

  it('keeps the order new and describes a refused tablet handoff without claiming success', async () => {
    fallbackStatus = 503;
    const stored = await processQueuedOrder();
    expect(stored).toMatchObject({ status: 'new', timeline: { skipHandoffRequest: 'unconfirmed' }, channelError: expect.stringContaining('fallback request unconfirmed') });
    const events = (await getRepo().listEvents(stored.id)).map((e) => e.type);
    expect(events).toContain('routed_to_skip_tablet_failed');
    expect(events).not.toContain('routed_to_skip_tablet');
    expect(outbound()).toEqual([jetRequest(event().id, 'failed')]);
  });

  it('respects signature verification and the connector live switch', async () => {
    expect((await handleSignedOrder(event(), 'invalid-secret')).status).toBe(401);
    expect(afterCallbacks).toHaveLength(0);
    expect(await getRepo().listDocs(INBOX)).toEqual([]);
    vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
    const stored = await processQueuedOrder();
    expect(stored).toMatchObject({ status: 'new', timeline: { skipHandoffRequest: 'unconfirmed' }, channelError: expect.stringContaining('fallback request unconfirmed') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls sent-to-pos-success only after Clover returns the ID', async () => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const stored = await processQueuedOrder();
    expect(stored).toMatchObject({ status: 'accepted', posOrderId: POS });
    expect(outbound()).toEqual([`${CLOVER}/v3/merchants/${MERCHANT}/atomic_order/orders`, jetRequest(event().id, 'success')]);
  });

  it('does not acknowledge a resumed delivery without a receipt', async () => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    cloverReceipt = false;
    const incoming = event();
    const { order } = await getRepo().insertOrderIfNew({ ...parseSkipOrder(incoming)!, locationCode: 'TEST', createdAt: new Date(Date.now() - 100_000).toISOString() });
    await getRepo().patchOrder(order.id, { skipOrderRoute: await readSkipRoute(await getRepo().findStore('skip', STORE)) });
    const stored = await processQueuedOrder(incoming);
    expect(stored).toMatchObject({ status: 'new', posError: expect.stringContaining('did not include an order id') });
    expect((await getRepo().listEvents(stored.id)).map((e) => e.type)).toContain('resumed');
    expect(outbound().some((url) => url.startsWith(JET))).toBe(false);
    await autoAcceptAfterClover(stored);
    expect(outbound().some((url) => url.startsWith(JET))).toBe(false);
  });

  it('keeps deliberate holds and explicit staff confirmation separate from automatic acknowledgement', async () => {
    const held = await processIncomingOrder(parseSkipOrder(event())!, { holdClover: 'Held for staff review' });
    expect(held.order).toMatchObject({ status: 'new', posError: 'Held for staff review' });
    expect(fetchMock).not.toHaveBeenCalled();
    const confirmed = await runOrderAction(held.order.id, 'accept_no_pos');
    expect(confirmed.order?.status).toBe('accepted');
    expect(outbound()).toEqual([jetRequest(event().id, 'success')]);
  });

  it('keeps manual-accept and unmapped orders pending when Clover is optional', async () => {
    await getRepo().upsertStore({ channel: 'skip', channelStoreId: STORE, brandName: 'Test brand', locationCode: 'TEST', autoAccept: false, online: true, meta: {} });
    const manual = await processQueuedOrder();
    expect(manual).toMatchObject({ status: 'new', posError: expect.stringContaining('turned off') });
    const unmapped = await processIncomingOrder(parseSkipOrder({ ...event('unmapped-test'), posLocationId: 'UNMAPPED' })!);
    expect(unmapped.order).toMatchObject({ status: 'new', posError: expect.stringContaining('turned off') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves the read-only via-Clover adapter and makes no calls to JET', async () => {
    vi.stubEnv('FOODHUB_VIA_CLOVER', 'skip');
    expect((await handleSignedOrder(event())).status).toBe(202);
    for (const worker of afterCallbacks.splice(0)) await worker();
    const [receipt] = await getRepo().listDocs<InboxEntry>(SKIP_ORDER_INBOX);
    expect(receipt.data).toMatchObject({ status: 'failed', nextAt: null, skipViaClover: true });
    expect(await getRepo().listOrders()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not route screen and relay orders back to the Skip API', async () => {
    const screen = await processIncomingOrder({ ...parseSkipOrder(event('screen-test'))!, viaHub: 'screen' });
    expect(screen.order.status).toBe('accepted');
    await processIncomingOrder({ ...parseSkipOrder(event('relay-test'))!, viaHub: 'relay' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('direct Skip intake while the cancellation worker is stopped', () => {
  it.each(['first delivery', 'interrupted delivery', 'manual Clover resend'] as const)('honors the saved cancellation before Clover on %s', async (scenario) => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const repo = getRepo();
    const incoming = event();
    const existing = scenario === 'first delivery' ? null : (await repo.insertOrderIfNew({
      ...parseSkipOrder(incoming)!, locationCode: 'TEST', createdAt: new Date(Date.now() - 180_000).toISOString(),
    })).order;
    await saveCancellationWithWorkerWithheld(incoming.id);
    const insert = vi.spyOn(repo, 'insertOrderIfNew');
    try {
      if (scenario === 'manual Clover resend' && existing) {
        const store = await repo.findStore('skip', STORE);
        await repo.updateStore(store!.id, { locationCode: 'NEW_KITCHEN', cloverMerchantId: 'NEW_REGISTER' });
        await runOrderAction(existing.id, 'retry_pos');
      } else {
        await processQueuedOrder(incoming);
      }
      const order = await repo.findOrder('skip', incoming.id);
      expect(order).toMatchObject({ status: 'cancelled', locationCode: 'TEST', channelStoreId: STORE, timeline: { cancelReason: 'CUSTOMER_REQUEST' } });
      expect(order?.posOrderId).toBeFalsy();
      expect(skipHandoffEvidence(order!)).toBeNull();
      if (existing) expect(order?.id).toBe(existing.id);
      if (scenario === 'first delivery') expect(insert).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect((await repo.listOrders()).map((o) => o.status)).toEqual(['cancelled']);
    } finally { insert.mockRestore(); }
  });

  it.each(['cancellation', 'fallback'] as const)('retains the Clover reference and skips printing when a signed %s arrives during creation', async (notice) => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'on');
    const incoming = event();
    const fallback = fetchMock.getMockImplementation()!;
    let interrupted = false;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/atomic_order/orders') && init?.method === 'POST') {
        if (notice === 'cancellation') await saveCancellationWithWorkerWithheld(incoming.id);
        else await saveBackupWithWorkerWithheld(incoming.id);
        interrupted = true;
        return Response.json({ id: POS });
      }
      if (init?.method === 'DELETE' && String(url).endsWith(`/orders/${POS}`)) return new Response(null, { status: 204 });
      return fallback(url, init);
    });
    const order = await processQueuedOrder(incoming);
    expect(interrupted).toBe(true);
    expect(order).toMatchObject({ status: notice === 'cancellation' ? 'cancelled' : 'failed', posOrderId: POS, locationCode: 'TEST', timeline: { posMerchantId: MERCHANT } });
    expect(skipHandoffEvidence(order)).toBe(notice === 'cancellation' ? null : 'reported');
    expect(order.timeline?.printedAt).toBeFalsy();
    expect(order.timeline?.acceptedAt).toBeFalsy();
    expect(outbound().filter((url) => url.endsWith('/atomic_order/orders'))).toHaveLength(1);
    expect(outbound().filter((url) => url.startsWith(JET) || url.includes('print'))).toEqual([]);
  });

  it('holds direct intake before creating an order when the cancellation receipt cannot be read, then recovers', async () => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const repo = getRepo();
    const incoming = event();
    await saveCancellationWithWorkerWithheld(incoming.id);
    const get = repo.getDoc.bind(repo);
    const failure = vi.spyOn(repo, 'getDoc').mockImplementation((collection, id) => {
      if (collection === 'skip_lifecycle_inbox' && id === `skip-cancel:${incoming.id}`) throw new Error('Fixture could not read the cancellation');
      return get(collection, id);
    });
    try {
      expect((await handleSignedOrder(incoming)).status).toBe(202);
      for (const task of afterCallbacks.splice(0)) await task();
      expect(await repo.listOrders()).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally { failure.mockRestore(); }
    const [receipt] = await repo.listDocs<InboxEntry>(SKIP_ORDER_INBOX);
    expect(receipt.data).toMatchObject({ status: 'failed', nextAt: expect.any(String), reference: incoming.id });
    await sweepInbox({ now: Date.parse(receipt.data.nextAt!) + 1 });
    expect(await repo.findOrder('skip', incoming.id)).toMatchObject({ status: 'cancelled', locationCode: 'TEST' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([{ viaPos: 'clover' }, { viaHub: 'relay' }, { viaHub: 'screen' }] as const)('does not apply a direct receipt to an existing %o order with the same reference', async (source) => {
    const incoming = event();
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(incoming)!, ...source, locationCode: 'ORIGINAL_KITCHEN' });
    const saved = await repo.patchOrder(order.id, { posMerchantId: 'ORIGINAL_REGISTER' }, { status: 'completed', posOrderId: 'original-pos-order' });
    await saveCancellationWithWorkerWithheld(incoming.id);
    await processQueuedOrder(incoming);
    expect(await repo.getOrder(order.id)).toEqual(saved);
    expect(await repo.listEvents(order.id)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('direct Skip intake with saved fallback routing evidence', () => {
  it.each(['normal intake', 'manual resend'] as const)('holds %s when the signed fallback for this store arrived before its worker', async (scenario) => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const incoming = event();
    const repo = getRepo();
    const existing = scenario === 'manual resend'
      ? (await repo.insertOrderIfNew({ ...parseSkipOrder(incoming)!, locationCode: 'TEST' })).order
      : null;
    await saveBackupWithWorkerWithheld(incoming.id);
    if (existing) await runOrderAction(existing.id, 'retry_pos');
    else await processQueuedOrder(incoming);
    const order = await repo.findOrder('skip', incoming.id);
    expect(order).toMatchObject({ status: 'failed', locationCode: 'TEST', timeline: { skipBackupReported: true } });
    expect(skipHandoffEvidence(order!)).toBe('reported');
    expect(order?.posOrderId).toBeFalsy();
    expect(fetchMock).not.toHaveBeenCalled();
    await sweepInbox({ now: Date.now() + 180_000 });
    const history = await repo.listEvents(order!.id);
    expect(history.filter((e) => skipHandoffEvent(order!, e) === 'reported')).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('continues direct intake when the only signed fallback belongs to another provider store', async () => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const incoming = event();
    await saveBackupWithWorkerWithheld(incoming.id, 'DIFFERENT-STORE');
    const order = await processQueuedOrder(incoming);
    expect(order).toMatchObject({ status: 'accepted', locationCode: 'TEST', posOrderId: POS });
    expect(order.timeline?.skipBackupReported).not.toBe(true);
    expect(outbound()).toEqual([`${CLOVER}/v3/merchants/${MERCHANT}/atomic_order/orders`, jetRequest(incoming.id, 'success')]);
  });

  it.each([
    { source: 'provider_notice', message: 'Skip reported fallback routing after order validation failed: unknown item.' },
    { message: 'Skip sent this order to the tablet: validation failed. Make it from the Skip tablet.' },
  ])('holds a resend when the only remaining evidence is a historical provider event ($message)', async (detail) => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const incoming = event();
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(incoming)!, locationCode: 'TEST' });
    await repo.addEvent(order.id, 'routed_to_skip_tablet', detail);
    const original = await repo.listEvents(order.id);
    expect(await repo.listDocs('skip_lifecycle_inbox')).toEqual([]);
    expect(order.timeline?.skipBackupReported).toBeUndefined();
    await runOrderAction(order.id, 'retry_pos');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await repo.getOrder(order.id)).toMatchObject({ status: 'failed', timeline: { skipBackupReported: true } });
    expect((await repo.listEvents(order.id)).filter((e) => skipHandoffEvent(order, e) === 'reported')).toEqual(original);
  });

  it('allows an explicit resend when historical evidence only records a JET request acknowledgement', async () => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    const incoming = event();
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(incoming)!, locationCode: 'TEST' });
    // The acknowledgement event and the order update were distinct writes on the previous release.
    await repo.addEvent(order.id, 'routed_to_skip_tablet', { status: 'done', message: 'Sent to the Skip tablet (backup flow).' });
    await repo.patchOrder(order.id, { skipOrderRoute: await readSkipRoute(await repo.findStore('skip', STORE)) });
    await runOrderAction(order.id, 'retry_pos');
    const current = await repo.getOrder(order.id);
    expect(current).toMatchObject({ locationCode: 'TEST', posOrderId: POS });
    expect(current?.timeline?.skipBackupReported).not.toBe(true);
    expect(outbound().filter((url) => url.endsWith('/atomic_order/orders'))).toHaveLength(1);
    expect((await repo.listEvents(order.id)).map((e) => skipHandoffEvent(order, e)).filter(Boolean)).toEqual(['acknowledged']);
  });
});

describe('Skip races at the final acceptance and Clover cancellation writes', () => {
  it.each([
    { mode: 'automatic', notice: 'cancellation' }, { mode: 'automatic', notice: 'fallback' },
    { mode: 'manual', notice: 'cancellation' }, { mode: 'manual', notice: 'fallback' },
  ])('keeps a signed $notice that is processed at the final $mode acceptance write', async ({ mode, notice }) => {
    const incoming = event();
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(incoming)!, locationCode: 'TEST' });
    const before = (await repo.patchOrder(order.id, { posMerchantId: MERCHANT }, { posOrderId: POS }))!;
    vi.stubEnv('FOODHUB_CLOVER_DELETE_CANCELLED', 'off');
    const patch = repo.patchOrder.bind(repo);
    let intervened = false;
    const intercept = vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (!intervened && args[0] === order.id && args[2]?.status === 'accepted') {
        intervened = true;
        const work = notice === 'cancellation' ? await saveCancellationWithWorkerWithheld(incoming.id) : await saveBackupWithWorkerWithheld(incoming.id);
        await work();
      }
      return patch(...args);
    });
    try {
      if (mode === 'manual') await runOrderAction(order.id, 'accept');
      else await autoAcceptAfterClover(before, POS);
    } finally { intercept.mockRestore(); }
    expect(intervened).toBe(true);
    const saved = (await repo.getOrder(order.id))!;
    expect(saved).toMatchObject({ status: notice === 'cancellation' ? 'cancelled' : 'failed', posOrderId: POS });
    expect(saved.timeline?.acceptedAt).toBeFalsy();
    expect(skipHandoffEvidence(saved)).toBe(notice === 'cancellation' ? null : 'reported');
    const history = await repo.listEvents(order.id);
    expect(history.filter((e) => ['accept', 'accepted', 'accept_without_pos'].includes(e.type))).toEqual([]);
    expect(outbound()).toEqual([jetRequest(incoming.id, 'success')]);
  });

  it('closes the original Clover ticket once when the cancellation worker resumes during its closure', async () => {
    vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
    vi.stubEnv('FOODHUB_CLOVER_DELETE_CANCELLED', 'on');
    const incoming = event();
    const previous = fetchMock.getMockImplementation()!;
    let cancelWorker: (() => Promise<unknown>) | undefined;
    let workerRanDuringClosure = false;
    fetchMock.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/atomic_order/orders') && init?.method === 'POST') {
        cancelWorker = await saveCancellationWithWorkerWithheld(incoming.id);
        return Response.json({ id: POS });
      }
      if (String(url).endsWith(`/orders/${POS}`) && init?.method === 'DELETE') {
        const work = cancelWorker;
        cancelWorker = undefined;
        if (work) {
          workerRanDuringClosure = true;
          await work();
        }
        return new Response(null, { status: 204 });
      }
      return previous(url, init);
    });
    const order = await processQueuedOrder(incoming);
    expect(workerRanDuringClosure).toBe(true);
    await sweepInbox({ now: Date.now() + 180_000 });
    expect(await getRepo().getOrder(order.id)).toMatchObject({ status: 'cancelled', posOrderId: POS, timeline: { posClosedAt: expect.any(String) } });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url))).toEqual([
      `${CLOVER}/v3/merchants/${MERCHANT}/orders/${POS}`,
    ]);
    expect(outbound().filter((url) => url.endsWith('/atomic_order/orders'))).toHaveLength(1);
    expect(outbound().filter((url) => url.startsWith(JET) || url.includes('print'))).toEqual([]);
  });
});

describe('evidence in the kitchen after a direct Skip fallback', () => {
  it('retains a real Clover reference when a manager asks Skip to take over and displays the actual source', async () => {
    const { order } = await getRepo().insertOrderIfNew({ ...parseSkipOrder(event())!, locationCode: 'TEST' });
    await getRepo().updateOrder(order.id, { posOrderId: POS });
    const result = await runOrderAction(order.id, 'deny', { reason: 'Restaurant requested Skip tablet fallback' });
    expect(result.result.ok).toBe(true);
    expect(result.order).toMatchObject({ status: 'failed', posOrderId: POS, timeline: { skipHandoffRequest: 'acknowledged' } });
    const alert = (await buildCommandCenter()).alerts.find((a) => a.id === `tablet:${order.id}`);
    expect(alert?.title).toContain('Skip acknowledged the fallback request');
    expect(alert?.detail).toContain('A Clover order reference is recorded');
    expect(skipHandoffInstructions(result.order!, (fr) => fr)).toContain('Une référence Clover est enregistrée');
    expect(outbound().filter((url) => url.startsWith(JET))).toEqual([jetRequest(event().id, 'failed')]);
  });

  async function signedNotice(orderId: string, storeId: string) {
    const raw = JSON.stringify({ order: { orderId, restaurant: { id: storeId }, items: [] }, validationError: 'Unrecognised item' });
    const sig = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
    const response = await receiveSkipFallback(new NextRequest('http://hub.local/api/foodhub/webhooks/skip/failed', {
      method: 'POST', headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${sig}` }, body: raw,
    }));
    expect(response.status).toBe(200);
    for (const work of afterCallbacks.splice(0)) await work();
  }

  it('presents a provider notice as reported routing, separately from the earlier request and the missing Clover reference', async () => {
    const order = await processQueuedOrder();
    await signedNotice(order.externalOrderId, STORE);
    const saved = (await getRepo().getOrder(order.id))!;
    expect(saved.timeline).toMatchObject({ skipBackupReported: true, skipHandoffRequest: 'acknowledged' });
    expect(skipHandoffEvidence(saved)).toBe('reported');
    const alerts = (await buildCommandCenter()).alerts.filter((a) => a.id === `tablet:${order.id}`);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ title: expect.stringContaining('Skip reported fallback routing'), detail: expect.stringContaining('no Clover reference') });
    const history = (await getRepo().listEvents(order.id)).filter((e) => e.type === 'routed_to_skip_tablet');
    expect(history.map((e) => skipHandoffEvent(saved, e))).toEqual(['acknowledged', 'reported']);
  });

  it.each(['accepted', 'ready', 'dispatched', 'completed', 'cancelled'] as const)('preserves a %s order across repeated late notices', async (status) => {
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(event())!, locationCode: 'TEST' });
    await repo.updateOrder(order.id, { status, posOrderId: POS, channelError: 'Prior outcome' });
    await signedNotice(order.externalOrderId, STORE);
    await signedNotice(order.externalOrderId, STORE);
    const saved = (await repo.getOrder(order.id))!;
    expect(saved).toMatchObject({ status, posOrderId: POS, channelError: 'Prior outcome', timeline: { skipBackupReported: true } });
    expect(skipHandoffEvidence(saved)).toBeNull();
    const history = (await repo.listEvents(order.id)).filter((e) => e.type === 'routed_to_skip_tablet');
    expect(history).toHaveLength(1);
    expect(skipHandoffEvent(saved, history[0])).toBe('reported');
    expect((await buildCommandCenter()).alerts.some((a) => a.id === `tablet:${order.id}`)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves fulfillment which progresses between matching a notice and updating the order', async () => {
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(event())!, locationCode: 'TEST' });
    const apply = repo.applySkipLifecycle.bind(repo);
    const concurrent = vi.spyOn(repo, 'applySkipLifecycle').mockImplementationOnce(async (input) => {
      await repo.updateOrder(order.id, { status: 'completed', posOrderId: POS });
      return apply(input);
    });
    try {
      await signedNotice(order.externalOrderId, STORE);
      expect(await repo.getOrder(order.id)).toMatchObject({ status: 'completed', posOrderId: POS, timeline: { skipBackupReported: true } });
    } finally { concurrent.mockRestore(); }
  });

  it('keeps the original notice and timestamp when an old database row is replayed after an upgrade', async () => {
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(event())!, locationCode: 'TEST' });
    const message = 'Skip sent this order to the tablet: historical validation error. Make it from the Skip tablet.';
    await repo.updateOrder(order.id, { status: 'failed', channelError: message });
    await repo.addEvent(order.id, 'routed_to_skip_tablet', { message });
    const original = await repo.listEvents(order.id);
    expect(original[0].id).not.toBe(order.id);
    await signedNotice(order.externalOrderId, STORE);
    expect(await repo.listEvents(order.id)).toEqual(original);
    expect(await repo.getOrder(order.id)).toMatchObject({ status: 'failed', channelError: message, timeline: { skipBackupReported: true } });
  });

  it('recovers a lost write acknowledgement without duplicating the provider notice in history', async () => {
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...parseSkipOrder(event())!, locationCode: 'TEST' });
    await repo.updateOrder(order.id, { status: 'completed' });
    const apply = repo.applySkipLifecycle.bind(repo);
    const lost = vi.spyOn(repo, 'applySkipLifecycle').mockImplementationOnce(async (input) => {
      await apply(input);
      throw new Error('Synthetic lost transaction acknowledgement');
    });
    try {
      await signedNotice(order.externalOrderId, STORE);
      const [receipt] = await repo.listDocs<InboxEntry>('skip_lifecycle_inbox');
      expect(receipt.data).toMatchObject({ status: 'failed', attempts: 1, nextAt: expect.any(String) });
      expect(await repo.getOrder(order.id)).toMatchObject({ status: 'completed', timeline: { skipBackupReported: true } });
      const originalEvents = await repo.listEvents(order.id);
      expect(originalEvents.filter((e) => e.type === 'routed_to_skip_tablet')).toHaveLength(1);
      await signedNotice(order.externalOrderId, STORE);
      await sweepInbox({ now: Date.parse(receipt.data.nextAt!) + 1 });
      expect((await repo.getDoc<InboxEntry>('skip_lifecycle_inbox', receipt.id))?.data).toMatchObject({ status: 'done', attempts: 2 });
      expect(await repo.listEvents(order.id)).toEqual(originalEvents);
    } finally { lost.mockRestore(); }
  });

  it('keeps queued and skipped outcomes distinct from an acknowledged direct Skip request', async () => {
    fallbackStatus = 202;
    const automatic = await processQueuedOrder();
    expect(automatic).toMatchObject({ status: 'new', timeline: { skipHandoffRequest: 'unconfirmed' } });
    expect(outbound()).toEqual([jetRequest(event().id, 'failed')]);
    const manual = await runOrderAction(automatic.id, 'deny');
    expect(manual.result.ok).toBe(false);
    expect(manual.order?.status).toBe('new');
    const skipped = vi.spyOn(skipAdapter, 'denyOrder').mockResolvedValueOnce({ ok: true, channel: 'skip', status: 'skipped', message: 'Skipped' });
    try {
      const result = await runOrderAction(automatic.id, 'deny');
      expect(result.result.ok).toBe(false);
      expect(result.order).toMatchObject({ status: 'new', timeline: { skipHandoffRequest: 'unconfirmed' } });
      expect((await getRepo().listEvents(automatic.id)).some((e) => e.type === 'deny' || e.type === 'routed_to_skip_tablet')).toBe(false);
    } finally { skipped.mockRestore(); }
  });

  it('keeps a notice for another store out of the original order', async () => {
    const order = await processQueuedOrder();
    await signedNotice(order.externalOrderId, 'OTHER-STORE');
    expect(skipHandoffEvidence((await getRepo().getOrder(order.id))!)).toBe('acknowledged');
    expect((await getRepo().listJobs()).filter((job) => job.kind === 'webhook_unparsed')).toEqual([]);
  });

  it('keeps a failed request actionable and gives no Skip attribution to a relay, Clover import, or different provider', async () => {
    fallbackStatus = 503;
    const order = await processQueuedOrder();
    expect(skipHandoffEvidence(order)).toBe('unconfirmed');
    const alert = (await buildCommandCenter()).alerts.find((a) => a.id === `tablet:${order.id}`);
    expect(alert?.title).toContain('Fallback request unconfirmed');
    expect(skipHandoffLabel('unconfirmed', (fr) => fr)).toBe('Demande de relève non confirmée');

    const failed = { ...order, status: 'failed' as const, timeline: {}, channelError: undefined };
    expect(skipHandoffEvidence(failed)).toBe('unknown');
    expect(skipHandoffEvidence({ ...failed, channelError: 'Sent to the Skip tablet (backup flow).' })).toBe('acknowledged');
    expect(skipHandoffEvidence({ ...failed, channelError: 'Skip sent this order to the tablet: historical notice.' })).toBe('reported');
    expect(skipHandoffEvidence({ ...failed, channel: 'doordash' })).toBeNull();
    expect(skipHandoffEvidence({ ...order, viaHub: 'relay' })).toBeNull();
    expect(skipHandoffEvidence({ ...order, viaPos: 'clover' })).toBeNull();
    expect(skipHandoffEvidence({ ...order, status: 'cancelled' })).toBeNull();
  });
});
