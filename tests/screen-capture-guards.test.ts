// In-memory regression fixtures only: never point these tests at a live server or register.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import { buildCapturedOrder, capturedOrderSchema, captureScreenOrders } from '../lib/foodhub/screen-capture';
import { autoAcceptAfterClover, processIncomingOrder, recordCloverSuccess, resendToClover, runOrderAction } from '../lib/foodhub/pipeline';
import { CAPTURE_RECEIPT_HOLD, CAPTURE_RECEIPT_PENDING, captureBindingHold, captureBindingSnapshot, holdCapturedOrder, ScreenCaptureBindingHold, withCaptureBinding } from '../lib/foodhub/screen-capture-binding';
import { cloverFetch } from '../lib/foodhub/pos/clover-http';
import { cloverOrderTitle } from '../lib/foodhub/pos/clover-order';
import { settleInClover } from '../lib/foodhub/clover-settle';
import { fireDueScheduled } from '../lib/foodhub/scheduling';
import { scheduleCloverRetry } from '../lib/foodhub/order-retry';
import { runCloverRetries } from '../lib/foodhub/recovery';
import * as mevHooks from '../lib/foodhub/mev/hooks';
import { addScreen, confirmScreenBinding, recordHeartbeat, updateScreen, type PlatformScreen } from '../lib/foodhub/screens';
import type { ChannelStore } from '../lib/foodhub/types';

const MID = 'CAPTURETEST001';
const OWNER = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
const STORE: ChannelStore = { id: 'fixture-guard-store', channel: 'doordash', channelStoreId: 'dd-capture-guard', brandName: 'OOeuf', locationCode: 'NDG_6284', cloverMerchantId: MID, autoAccept: false, online: true, meta: {} };
const ORDER = { code: 'GUARD001', storeId: STORE.channelStoreId, lines: [{ name: 'Eggs', quantity: 1, unitPrice: 10 }] };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' } });
type Call = { method: string; path: string; body: any };
let calls: Call[];
let intercept: ((call: Call) => Promise<Response | undefined>) | undefined;
const posts = (match: RegExp) => calls.filter((c) => c.method === 'POST' && match.test(c.path));
const environment = { FOODHUB_FORCE_MEMORY: 'true', FOODHUB_MEV: 'off', FOODHUB_RETRY_TIMER: 'off', FOODHUB_CLOVER_RETRY_S: 'off', FOODHUB_CLOVER_RETRY_MS: '0',
  CLOVER_BASE_URL: 'https://api.clover.test', CLOVER_MERCHANT_ID: MID, CLOVER_ACCESS_TOKEN: 'fixture-token', FOODHUB_SCREEN_CAPTURE_CHANNELS: 'doordash' };

beforeEach(() => {
  for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
  for (const key of ['CLOVER_MERCHANT_TOKENS', 'CLOVER_CLIENT_ID', 'FOODHUB_VIA_CLOVER', 'FOODHUB_POS_INJECTION', 'FOODHUB_CLOVER_ORDER_TYPE_MODE', 'CLOVER_ORDER_TYPES', 'FOODHUB_CLOVER_ORDER_TYPES', 'FOODHUB_CLOVER_RECORD_PAYMENT', 'FOODHUB_CLOVER_AUTOPRINT']) vi.stubEnv(key, '');
  (globalThis as any).__foodhubMem = undefined;
  _resetOrderTypeCache();
  calls = [];
  intercept = undefined;
  vi.stubGlobal('fetch', vi.fn(async (input: any, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.clover.test') throw new Error('Fixture refuses external fetch');
    const call = { method: String(init.method || 'GET'), path: url.pathname, body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    const overridden = await intercept?.(call);
    if (overridden) return overridden;
    if (call.path.endsWith('/order_types')) return json({ elements: [{ id: 'OT-DD', label: 'DoorDash' }] });
    if (call.path.endsWith('/tenders')) return json({ elements: [{ id: 'T-DD', label: 'DoorDash' }] });
    if (call.path.endsWith('/atomic_order/orders')) return json({ id: `RECEIPT-${posts(/atomic_order/).length}`, total: 1149 });
    if (call.path.endsWith('/print_event')) return json({ id: 'PRINT-1', state: 'CREATED' });
    if (call.path.endsWith('/payments')) return json({ id: 'PAY-1' });
    if (/\/orders\/[^/]+$/.test(call.path)) return json({ id: 'RECEIPT-1', total: 1149 });
    return json({ elements: [] });
  }));
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function setup() {
  await getRepo().upsertStore(STORE);
  const screen = await addScreen({ name: 'Capture fixture', platform: 'doordash', locationCode: STORE.locationCode, viewUrl: 'https://screens.example.test/s01/' }, OWNER);
  if ('error' in screen) throw new Error(screen.error);
  return screen;
}
async function request(screen: PlatformScreen, orders: unknown[] = [ORDER]) {
  const hb = await recordHeartbeat({ screens: [], assignmentFor: screen.id });
  // The baseline did not advertise this protocol field; keeping the fallback lets each regression exercise its bug.
  const revision = (hb.assignment as { bindingRevision?: string } | undefined)?.bindingRevision ?? 'baseline-without-capture-context';
  return { screenId: screen.id, bindingRevision: revision, orders };
}
async function reassign(screen: PlatformScreen) {
  const changed = await updateScreen(screen.id, { viewUrl: 'https://screens.example.test/reassigned/' }, OWNER);
  if (!changed || 'error' in changed) throw new Error('Fixture reassign failed');
  const confirmed = await confirmScreenBinding(screen.id, changed.bindingConfirmationId, OWNER, () => true);
  if (!confirmed || 'error' in confirmed) throw new Error('Fixture confirmation failed');
  return confirmed;
}
async function onlyOrder() {
  const orders = await getRepo().listOrders();
  expect(orders).toHaveLength(1);
  return orders[0];
}

describe('the immutable request binding', () => {
  it('refuses an older agent with no capture binding', async () => {
    const screen = await setup();
    expect(await captureScreenOrders({ screenId: screen.id, orders: [ORDER] })).toMatchObject({ ok: false, status: 409 });
    expect(posts(/atomic_order/)).toHaveLength(0);
  });
  it('rejects a delayed payload after a same-kitchen reassignment has been confirmed', async () => {
    const screen = await setup();
    const body = await request(screen);
    await reassign(screen);
    expect(await captureScreenOrders(body)).toMatchObject({ ok: false, status: 409 });
    expect(posts(/atomic_order/)).toHaveLength(0);
  });
  it('rejects a delayed payload when only the Clover merchant mapping changed', async () => {
    const screen = await setup();
    const body = await request(screen);
    await getRepo().upsertStore({ ...STORE, cloverMerchantId: 'OTHERTEST0002' });
    expect(await captureScreenOrders(body)).toMatchObject({ ok: false, status: 409 });
    expect(posts(/atomic_order/)).toHaveLength(0);
  });
  it('revalidates after menu resolution instead of stamping the new binding on an old order', async () => {
    const screen = await setup();
    const body = await request(screen);
    const repo = getRepo();
    vi.spyOn(repo, 'getMenu').mockImplementationOnce(async () => { await reassign(screen); return null; });
    await captureScreenOrders(body);
    expect(posts(/atomic_order/)).toHaveLength(0);
  });
});

describe('the last Clover dispatch and post-receipt effects', () => {
  it('checks after order-type lookup, before any preparation or atomic-order POST', async () => {
    const screen = await setup();
    const body = await request(screen);
    let changed = false;
    intercept = async (call) => {
      if (!changed && call.method === 'GET' && call.path.endsWith('/order_types')) { changed = true; await reassign(screen); return json({ elements: [] }); }
    };
    await captureScreenOrders(body);
    expect(changed).toBe(true);
    expect(posts(/order_types|atomic_order|print_event|payments/)).toHaveLength(0);
    const held = await onlyOrder();
    expect(held.status).toBe('new');
    expect(held.timeline?.posRetry?.uncertain).not.toBe(true);
    expect(held.timeline?.posRetry?.nextAt).toBeNull();
  });
  it('rechecks a 429 retry without inventing an uncertain order creation', async () => {
    const screen = await setup();
    const body = await request(screen);
    intercept = async (call) => {
      if (call.path.endsWith('/atomic_order/orders') && posts(/atomic_order/).length === 1) { await reassign(screen); return json({}, 429); }
    };
    await captureScreenOrders(body);
    expect(posts(/atomic_order/)).toHaveLength(1);
    const held = await onlyOrder();
    expect(held).toMatchObject({ status: 'new' });
    expect(held.posOrderId).toBeFalsy();
    expect(held.timeline?.posRetry?.uncertain).not.toBe(true);
    expect(held.timeline?.posRetry?.nextAt).toBeNull();
  });
  it('keeps a confirmed original receipt and stops printing, acceptance and payment after reassignment', async () => {
    const screen = await setup();
    const body = await request(screen);
    intercept = async (call) => { if (call.path.endsWith('/atomic_order/orders')) await reassign(screen); };
    await captureScreenOrders(body);
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/print_event|payments/)).toHaveLength(0);
    const held = await onlyOrder();
    expect(held).toMatchObject({ status: 'new', posOrderId: 'RECEIPT-1', channelStoreId: STORE.channelStoreId, locationCode: STORE.locationCode, timeline: { posMerchantId: MID } });
    expect((await getRepo().listEvents(held.id)).some((event) => event.type === 'needs_attention')).toBe(true);
  });
  it('does not start the second order of a batch with the first order’s stale context', async () => {
    const screen = await setup();
    const body = await request(screen, [ORDER, { ...ORDER, code: 'GUARD002' }]);
    intercept = async (call) => { if (call.path.endsWith('/atomic_order/orders')) await reassign(screen); };
    await captureScreenOrders(body);
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/print_event|payments/)).toHaveLength(0);
  });
  it('holds if the binding cannot be reread before dispatch, without inventing network uncertainty', async () => {
    const screen = await setup();
    const body = await request(screen);
    let unavailable = false;
    const repo = getRepo();
    const read = repo.getDoc.bind(repo);
    vi.spyOn(repo, 'getDoc').mockImplementation(async (...args) => {
      if (unavailable && args[0] === 'platform_screens') throw new Error('fixture database unavailable');
      return read(...args);
    });
    intercept = async (call) => { if (call.path.endsWith('/order_types')) unavailable = true; };
    await captureScreenOrders(body);
    expect(posts(/atomic_order/)).toHaveLength(0);
    const held = await onlyOrder();
    expect(held.timeline?.posRetry?.uncertain).not.toBe(true);
    expect(held.posError).toContain('verification is unavailable');
  });
  it('holds tender preparation and payment if the mapping changes during tender lookup', async () => {
    const screen = await setup();
    const body = await request(screen);
    intercept = async (call) => {
      if (call.method === 'GET' && call.path.endsWith('/tenders')) { await reassign(screen); return json({ elements: [] }); }
    };
    await captureScreenOrders(body);
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/tenders|payments/)).toHaveLength(0);
    const held = await onlyOrder();
    expect(held).toMatchObject({ status: 'accepted', posOrderId: 'RECEIPT-1', timeline: { posMerchantId: MID, posRetry: { nextAt: null } } });
    expect(held.timeline?.posPaymentId).toBeFalsy();
  });
  it('preserves a confirmed payment and fiscal reconciliation if the mapping changes during its reply', async () => {
    const screen = await setup();
    const body = await request(screen);
    const fiscal = vi.spyOn(mevHooks, 'mevOnOrderChange').mockResolvedValue(undefined);
    intercept = async (call) => { if (call.method === 'POST' && call.path.endsWith('/payments')) await reassign(screen); };
    await captureScreenOrders(body);
    const held = await onlyOrder();
    expect(held).toMatchObject({ status: 'accepted', posOrderId: 'RECEIPT-1', locationCode: STORE.locationCode,
      timeline: { posMerchantId: MID, posPaymentId: 'PAY-1', posRetry: { nextAt: null } } });
    expect(fiscal).toHaveBeenCalledWith(expect.objectContaining({ id: held.id, locationCode: STORE.locationCode,
      timeline: expect.objectContaining({ posMerchantId: MID, posPaymentId: 'PAY-1' }) }));
    const paymentReference = posts(/payments/)[0].body.externalPaymentId;
    await settleInClover(held);
    expect(posts(/payments/)).toHaveLength(1);
    expect(posts(/payments/)[0].body.externalPaymentId).toBe(paymentReference);
  });
});

describe('reconciliation and retry ownership keep the original receipt', () => {
  async function uncertainOrder() {
    const screen = await setup();
    intercept = async (call) => { if (call.path.endsWith('/atomic_order/orders')) throw new Error('fixture connection lost'); };
    await captureScreenOrders(await request(screen));
    intercept = undefined;
    return { screen, order: await onlyOrder() };
  }
  it.each([{ receipt: 'FIRST-RECEIPT', merchant: MID }, { receipt: 'RECEIPT-1', merchant: 'FIRSTMERCHANT2' }])(
    'keeps the first receipt tuple and reports it after an initial response races $receipt/$merchant', async ({ receipt, merchant }) => {
      const screen = await setup();
      const snapshot = await captureBindingSnapshot(screen);
      const built = buildCapturedOrder(capturedOrderSchema.parse(ORDER), { channel: STORE.channel, store: STORE, menu: null, province: 'QC', screen,
        binding: { v: 1, screenId: screen.id, revision: snapshot.bindingRevision, ...snapshot.destinations[0] } });
      if ('error' in built) throw new Error(built.error);
      intercept = async (call) => {
        if (call.path.endsWith('/atomic_order/orders')) {
          const stored = await onlyOrder();
          await getRepo().patchOrder(stored.id, { posMerchantId: merchant, posPaymentId: 'FIRST-PAYMENT' }, { posOrderId: receipt });
        }
      };
      const result = await processIncomingOrder(built.order);
      expect(result.pos).toMatchObject({ ok: true, posOrderId: receipt });
      expect(result.order).toMatchObject({ status: 'new', posOrderId: receipt, posError: CAPTURE_RECEIPT_HOLD,
        timeline: { posMerchantId: merchant, posPaymentId: 'FIRST-PAYMENT', posRetry: { nextAt: null } } });
      const event = (await getRepo().listEvents(result.order.id)).find((item) => item.type === 'pos_duplicate');
      expect(event?.detail).toMatchObject({ posOrderId: 'RECEIPT-1', merchantId: MID, kept: receipt, keptMerchantId: merchant });
      const followUp = await autoAcceptAfterClover(result.order, receipt);
      expect(followUp.order.status).toBe('new');
      await settleInClover(followUp.order);
      expect(posts(/atomic_order/)).toHaveLength(1);
      expect(posts(/print_event|payments/)).toHaveLength(0);
      expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
    });
  it('adopts an uncertain receipt only from the original register after a merchant-only remap', async () => {
    const { order } = await uncertainOrder();
    await getRepo().upsertStore({ ...STORE, cloverMerchantId: 'OTHERTEST0002' });
    intercept = async (call) => call.method === 'GET' && call.path.endsWith('/orders')
      ? json({ elements: [{ id: 'ORIGINAL-RECEIPT', title: cloverOrderTitle(order), total: 1149, createdTime: Date.now() }] }) : undefined;
    const result = await resendToClover(order, { manual: true });
    expect(result).toMatchObject({ mappingChanged: true, pos: { ok: true, adopted: true, merchantId: MID },
      order: { status: 'new', posOrderId: 'ORIGINAL-RECEIPT', locationCode: STORE.locationCode, timeline: { posMerchantId: MID, posRetry: { uncertain: true, nextAt: null } } } });
    expect(calls.filter((call) => call.method === 'GET' && call.path.endsWith('/orders')).every((call) => call.path.includes(`/merchants/${MID}/`))).toBe(true);
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/print_event|payments/)).toHaveLength(0);
    const accepted = await autoAcceptAfterClover(result.order, result.order.posOrderId!);
    expect(accepted.order.status).toBe('new');
  });
  it('keeps uncertainty across repeated stale retries with no receipt found', async () => {
    const { screen, order } = await uncertainOrder();
    await reassign(screen);
    const first = await resendToClover(order, { manual: true });
    const second = await resendToClover(first.order, { manual: true });
    for (const result of [first, second]) expect(result).toMatchObject({ mappingChanged: true, pos: { ok: false, uncertain: true },
      order: { status: 'new', timeline: { posRetry: { uncertain: true, nextAt: null } } } });
    expect(posts(/atomic_order/)).toHaveLength(1);
  });
  it.each(['lookup', 'receipt link'] as const)('keeps a receipt recorded concurrently during %s instead of replacing it with an adopted match', async (during) => {
    const { screen, order } = await uncertainOrder();
    await reassign(screen);
    const repo = getRepo();
    const patch = repo.patchOrder.bind(repo);
    let raced = false;
    const saveReceipt = async () => {
      raced = true;
      await patch(order.id, { posMerchantId: MID, posPaymentId: 'FIRST-PAYMENT' }, { posOrderId: 'FIRST-RECEIPT' });
    };
    intercept = async (call) => {
      if (call.method === 'GET' && call.path.endsWith('/orders')) {
        if (during === 'lookup') await saveReceipt();
        return json({ elements: [{ id: 'LATER-MATCH', title: cloverOrderTitle(order), total: 1149, createdTime: Date.now() }] });
      }
    };
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (during === 'receipt link' && !raced && args[2]?.posOrderId === 'LATER-MATCH') await saveReceipt();
      return patch(...args);
    });
    const result = await resendToClover(order, { manual: true });
    expect(raced).toBe(true);
    expect(result.order).toMatchObject({ posOrderId: 'FIRST-RECEIPT', timeline: { posMerchantId: MID, posPaymentId: 'FIRST-PAYMENT' } });
    expect(result.pos).toMatchObject({ ok: true, posOrderId: 'FIRST-RECEIPT' });
    expect((await repo.getOrder(order.id))?.posOrderId).toBe('FIRST-RECEIPT');
    expect((await repo.listEvents(order.id)).find((item) => item.type === 'pos_duplicate')?.detail)
      .toMatchObject({ posOrderId: 'LATER-MATCH', merchantId: MID, kept: 'FIRST-RECEIPT', keptMerchantId: MID });
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/print_event|payments/)).toHaveLength(0);
  });
  it('keeps both receipt references on a normal retry without deleting the receipt returned after the first one was saved', async () => {
    const { order } = await uncertainOrder();
    intercept = async (call) => {
      if (call.path.endsWith('/atomic_order/orders')) {
        await getRepo().patchOrder(order.id, { posMerchantId: MID, posPaymentId: 'FIRST-PAYMENT' }, { posOrderId: 'FIRST-RECEIPT' });
      }
    };
    const result = await resendToClover(order, { manual: true });
    expect(result.pos).toMatchObject({ ok: true, posOrderId: 'FIRST-RECEIPT', merchantId: MID });
    expect(result.order).toMatchObject({ posOrderId: 'FIRST-RECEIPT', posError: CAPTURE_RECEIPT_HOLD,
      timeline: { posMerchantId: MID, posPaymentId: 'FIRST-PAYMENT', posRetry: { uncertain: true, nextAt: null } } });
    expect((await getRepo().listEvents(order.id)).find((item) => item.type === 'pos_duplicate')?.detail)
      .toMatchObject({ posOrderId: 'RECEIPT-2', merchantId: MID, kept: 'FIRST-RECEIPT', keptMerchantId: MID });
    expect(posts(/atomic_order/)).toHaveLength(2); // The original failed attempt and this still-current retry, never a third.
    expect(posts(/print_event|payments/)).toHaveLength(0);
    expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(0);
  });
  it('preserves a newer retry claim and uncertainty while recording an adopted receipt', async () => {
    const { screen, order } = await uncertainOrder();
    await reassign(screen);
    const repo = getRepo();
    const patch = repo.patchOrder.bind(repo);
    let raced = false;
    intercept = async (call) => call.method === 'GET' && call.path.endsWith('/orders')
      ? json({ elements: [{ id: 'ORIGINAL-RECEIPT', title: cloverOrderTitle(order), total: 1149, createdTime: Date.now() }] }) : undefined;
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (!raced && args[1].posRetry?.doneAt) {
        raced = true;
        await patch(order.id, { posRetry: { attempts: 7, nextAt: new Date().toISOString(), claim: 'new-claim', claimedAt: '2026-12-08T07:00:00Z', uncertain: true } });
      }
      return patch(...args);
    });
    const result = await resendToClover(order, { manual: true });
    expect(raced).toBe(true);
    expect(result.order).toMatchObject({ posOrderId: 'ORIGINAL-RECEIPT', timeline: { posMerchantId: MID,
      posRetry: { attempts: 7, nextAt: null, claim: 'new-claim', claimedAt: '2026-12-08T07:00:00Z', uncertain: true } } });
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/print_event|payments/)).toHaveLength(0);
  });
  it.each([2, Infinity])('retries %s optimistic link conflicts without claiming an unpersisted receipt or sending again', async (conflicts) => {
    const { screen, order } = await uncertainOrder();
    await reassign(screen);
    const repo = getRepo();
    const patch = repo.patchOrder.bind(repo);
    let links = 0;
    intercept = async (call) => call.method === 'GET' && call.path.endsWith('/orders')
      ? json({ elements: [{ id: 'ORIGINAL-RECEIPT', title: cloverOrderTitle(order), total: 1149, createdTime: Date.now() }] }) : undefined;
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (args[2]?.posOrderId === 'ORIGINAL-RECEIPT' && ++links <= conflicts) return null;
      return patch(...args);
    });
    const result = await resendToClover(order, { manual: true });
    if (Number.isFinite(conflicts)) {
      expect(links).toBe(3);
      expect(result).toMatchObject({ pos: { ok: true, posOrderId: 'ORIGINAL-RECEIPT', merchantId: MID }, order: { posOrderId: 'ORIGINAL-RECEIPT' } });
    } else {
      expect(links).toBe(8);
      expect(result.pos).toMatchObject({ ok: false, error: CAPTURE_RECEIPT_PENDING, mappingChanged: true });
      expect(result.order.posOrderId).toBeFalsy();
      expect(result.order.posError).toBe(CAPTURE_RECEIPT_PENDING);
      expect((await repo.listEvents(order.id)).find((item) => item.type === 'pos_receipt_unlinked')?.detail)
        .toMatchObject({ posOrderId: 'ORIGINAL-RECEIPT', merchantId: MID });
      const again = await resendToClover(result.order, { manual: true });
      expect(again.pos.ok).toBe(false);
    }
    expect(posts(/atomic_order/)).toHaveLength(1);
    expect(posts(/print_event|payments/)).toHaveLength(0);
  });
  it('rereads a receipt hold recorded by another worker after the dispatch scope began', async () => {
    const { order } = await uncertainOrder();
    await expect(withCaptureBinding(order, async () => {
      await holdCapturedOrder(order, CAPTURE_RECEIPT_HOLD);
      return cloverFetch(`https://api.clover.test/v3/merchants/${MID}/print_event`, { method: 'POST', body: '{}' });
    })).rejects.toThrow(CAPTURE_RECEIPT_HOLD);
    expect(posts(/print_event/)).toHaveLength(0);
  });
  it('does not replace a pending known receipt with another delayed response', async () => {
    const { order } = await uncertainOrder();
    await getRepo().addEvent(order.id, 'pos_receipt_unlinked', { posOrderId: 'FIRST-KNOWN', merchantId: MID });
    await holdCapturedOrder(order, CAPTURE_RECEIPT_PENDING);
    const kept = await recordCloverSuccess(order, STORE, { ok: true, posOrderId: 'SECOND-ANSWER', merchantId: MID });
    expect(kept.posOrderId).toBeFalsy();
    expect(kept.posError).toBe(CAPTURE_RECEIPT_PENDING);
    const receipts = (await getRepo().listEvents(order.id)).filter((item) => item.type === 'pos_receipt_unlinked').map((item) => item.detail.posOrderId);
    expect(receipts).toEqual(expect.arrayContaining(['FIRST-KNOWN', 'SECOND-ANSWER']));
    expect(posts(/print_event|payments/)).toHaveLength(0);
  });
  it.each([CAPTURE_RECEIPT_PENDING, CAPTURE_RECEIPT_HOLD])('preserves a priority receipt hold against a stale generic decision: %s', async (reason) => {
    const { order } = await uncertainOrder();
    await holdCapturedOrder(order, reason);
    const kept = await holdCapturedOrder(order, new ScreenCaptureBindingHold().message);
    expect(kept.posError).toBe(reason);
    expect(kept.timeline?.posRetry?.lastError).toBe(reason);
    await expect(withCaptureBinding(order, () => cloverFetch(`https://api.clover.test/v3/merchants/${MID}/atomic_order/orders`,
      { method: 'POST', body: '{}' }))).rejects.toThrow(reason);
    expect(posts(/atomic_order/)).toHaveLength(1);
  });
  it.each(['arrival', 'retry'].flatMap((phase) => ['http', 'network'].flatMap((failure) => [CAPTURE_RECEIPT_PENDING, CAPTURE_RECEIPT_HOLD]
    .map((reason) => ({ phase, failure, reason })))))('keeps a receipt hold through a late $failure failure on $phase: $reason', async ({ phase, failure, reason }) => {
    const prior = phase === 'retry' ? await uncertainOrder() : null;
    const screen = prior?.screen ?? await setup();
    vi.stubEnv('FOODHUB_CLOVER_RETRY_S', '30,120');
    intercept = async (call) => {
      if (call.path.endsWith('/atomic_order/orders')) {
        await holdCapturedOrder(await onlyOrder(), reason);
        if (failure === 'network') throw new Error('fixture response lost');
        return json({}, 503);
      }
    };
    if (prior) {
      const result = await resendToClover(prior.order, { manual: true });
      expect(result).toMatchObject({ mappingChanged: true, pos: { ok: false, mappingChanged: true } });
    } else await captureScreenOrders(await request(screen));
    const held = await onlyOrder();
    expect(held.posError).toBe(reason);
    expect(held.timeline?.posRetry).toMatchObject({ lastError: reason, nextAt: null, uncertain: true });
    const count = posts(/atomic_order/).length;
    await resendToClover(held, { manual: true });
    expect(posts(/atomic_order/)).toHaveLength(count);
    expect(posts(/print_event|payments/)).toHaveLength(0);
  });
  it('preserves a renewed claim and uncertainty through an ordinary failure and initial retry scheduling', async () => {
    const screen = await setup();
    vi.stubEnv('FOODHUB_CLOVER_RETRY_S', '30,120');
    intercept = async (call) => {
      if (call.path.endsWith('/atomic_order/orders')) {
        await getRepo().patchOrder((await onlyOrder()).id, { posRetry: { attempts: 7, nextAt: null, claim: 'renewed-claim', claimedAt: '2026-12-08T07:00:00Z', uncertain: true } });
        return json({}, 503);
      }
    };
    await captureScreenOrders(await request(screen));
    const kept = await onlyOrder();
    expect(kept.timeline?.posRetry).toMatchObject({ attempts: 7, claim: 'renewed-claim', claimedAt: '2026-12-08T07:00:00Z', uncertain: true });
    expect(kept.timeline?.posRetry?.nextAt).toEqual(expect.any(String));
    expect(posts(/atomic_order/)).toHaveLength(1);
  });
  it('does not arm a retry over a new receipt hold and claim written just before scheduling', async () => {
    const { order } = await uncertainOrder();
    vi.stubEnv('FOODHUB_CLOVER_RETRY_S', '30,120');
    const repo = getRepo();
    const patch = repo.patchOrder.bind(repo);
    let raced = false;
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (!raced && args[1].posRetry?.nextAt) {
        raced = true;
        await patch(order.id, { posRetry: { attempts: 7, nextAt: null, claim: 'renewed-claim', uncertain: true } }, { posError: CAPTURE_RECEIPT_PENDING });
      }
      return patch(...args);
    });
    expect(await scheduleCloverRetry(order, { error: 'temporary refusal', uncertain: true })).toBe(false);
    expect(raced).toBe(true);
    expect((await repo.getOrder(order.id))).toMatchObject({ posError: CAPTURE_RECEIPT_PENDING,
      timeline: { posRetry: { attempts: 7, nextAt: null, claim: 'renewed-claim', uncertain: true } } });
  });
  it('does not replace a new receipt hold or claim with recovery’s late failed-attempt state', async () => {
    const { order } = await uncertainOrder();
    vi.stubEnv('FOODHUB_CLOVER_RETRY_S', '30,120');
    const repo = getRepo();
    const patch = repo.patchOrder.bind(repo);
    await patch(order.id, { posRetry: { attempts: 0, nextAt: new Date(Date.now() - 1000).toISOString(), uncertain: true } });
    intercept = async (call) => call.path.endsWith('/atomic_order/orders') ? json({}, 503) : undefined;
    let raced = false;
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (!raced && args[1].posRetry?.attempts === 1 && args[1].posRetry.lastError?.includes('503')) {
        raced = true;
        await patch(order.id, { posRetry: { attempts: 7, nextAt: null, claim: 'renewed-claim', uncertain: true } }, { posError: CAPTURE_RECEIPT_HOLD });
      }
      return patch(...args);
    });
    await runCloverRetries({ trigger: 'fixture' });
    expect(raced).toBe(true);
    expect((await repo.getOrder(order.id))).toMatchObject({ posError: CAPTURE_RECEIPT_HOLD,
      timeline: { posRetry: { attempts: 7, nextAt: null, claim: 'renewed-claim', uncertain: true } } });
    expect(posts(/atomic_order/)).toHaveLength(2);
  });
  it('finishes only its own retry claim so configured short retries can run on the same order', async () => {
    const { order } = await uncertainOrder();
    const now = Date.now();
    vi.stubEnv('FOODHUB_CLOVER_RETRY_S', '1,1,1');
    await getRepo().patchOrder(order.id, { posRetry: { attempts: 0, nextAt: new Date(now - 1000).toISOString(), uncertain: true } });
    intercept = async (call) => call.path.endsWith('/atomic_order/orders') ? json({}, 503) : undefined;
    await runCloverRetries({ trigger: 'fixture', now });
    const first = (await getRepo().getOrder(order.id))!;
    expect(first.timeline?.posRetry).toMatchObject({ attempts: 1, uncertain: true });
    expect(first.timeline?.posRetry?.claim).toBeUndefined();
    expect(first.timeline?.posRetry?.claimedAt).toBeUndefined();
    await runCloverRetries({ trigger: 'fixture', now: now + 2000 });
    expect((await getRepo().getOrder(order.id))?.timeline?.posRetry?.attempts).toBe(2);
    expect(posts(/atomic_order/)).toHaveLength(3);
  });
  it.each(['Clover network error: aborted', 'Clover network error: timed out', 'Clover returned HTTP 503', 'Clover response did not include an order id.'])(
    'preserves uncertainty from the first error without an existing retry row: %s', async (posError) => {
      const { screen, order } = await uncertainOrder();
      const saved = (await getRepo().updateOrder(order.id, { posError, timeline: {} }))!;
      await reassign(screen);
      const held = await captureBindingHold(saved);
      expect(held?.timeline?.posRetry).toMatchObject({ uncertain: true, nextAt: null });
    });
  it('does not overwrite a claim and uncertain result written while the hold is being saved', async () => {
    const { order } = await uncertainOrder();
    const repo = getRepo();
    const patch = repo.patchOrder.bind(repo);
    await patch(order.id, { posRetry: { attempts: 1, nextAt: null, claim: 'old-claim', uncertain: false } }, { posError: 'definite refusal' });
    let raced = false;
    vi.spyOn(repo, 'patchOrder').mockImplementation(async (...args) => {
      if (!raced && args[1].posRetry?.lastError) {
        raced = true;
        await patch(order.id, { posRetry: { attempts: 7, nextAt: new Date().toISOString(), claim: 'new-claim', claimedAt: '2026-12-08T07:00:00Z', uncertain: true } });
      }
      return patch(...args);
    });
    const held = await holdCapturedOrder(order, new ScreenCaptureBindingHold().message);
    expect(raced).toBe(true);
    expect(held.timeline?.posRetry).toMatchObject({ attempts: 7, nextAt: null, claim: 'new-claim', claimedAt: '2026-12-08T07:00:00Z', uncertain: true });
  });
  it('a manual order clears the surrounding capture guard instead of inheriting a replay’s stale binding', async () => {
    const { screen, order } = await uncertainOrder();
    await reassign(screen);
    const manual = { ...order, raw: { source: 'screen_entry' } };
    await withCaptureBinding(order, () => withCaptureBinding(manual, () => cloverFetch(`https://api.clover.test/v3/merchants/${MID}/print_event`, { method: 'POST', body: '{}' })));
    expect(posts(/print_event/)).toHaveLength(1);
    await expect(withCaptureBinding(order, () => cloverFetch(`https://api.clover.test/v3/merchants/${MID}/print_event`, { method: 'POST', body: '{}' }))).rejects.toBeInstanceOf(ScreenCaptureBindingHold);
  });
  it('holds scheduled and manual printing of an existing original receipt', async () => {
    const screen = await setup();
    await captureScreenOrders(await request(screen));
    const order = await onlyOrder();
    const beforePrints = posts(/print_event/).length;
    await getRepo().patchOrder(order.id, { fireAt: '2020-01-01T00:00:00Z', firedAt: undefined });
    await reassign(screen);
    expect(await fireDueScheduled()).toBe(0);
    expect(await runOrderAction(order.id, 'print')).toMatchObject({ result: { ok: false }, order: { posOrderId: order.posOrderId } });
    expect(posts(/print_event/)).toHaveLength(beforePrints);
    expect((await getRepo().getOrder(order.id))?.timeline?.firedAt).toBeUndefined();
  });
});
