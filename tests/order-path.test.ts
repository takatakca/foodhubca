// The whole order path against simulated Clover + Uber Eats: inventory-linked Clover order with modifications, the
// delivery / pickup order type, accept only after Clover confirms, automatic Clover retries (30 s / 2 min) without a
// second ticket, cancellations winning over retries, and the webhook inbox (saved before the answer, processed again
// after a crash or a failure, replayable).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as actOnOrder } from '../app/api/foodhub/orders/[id]/route';
import { saveLocation } from '../lib/foodhub/catalog';
import { buildPrintQueue, claimTabletPrint, platformToCook } from '../lib/foodhub/kitchen/print-queue';
import { getInboxEntry, inboxSummary, receiveWebhook, replayInboxEntry, runInboxEntry, sweepInbox } from '../lib/foodhub/inbox';
import { _resetOrderTypeCache } from '../lib/foodhub/pos/clover-order';
import { allowedActions, applyExternalStatus, autoAcceptAfterClover, processIncomingOrder, recordCloverSuccess, resendToClover, runOrderAction } from '../lib/foodhub/pipeline';
import { runCloverRetries } from '../lib/foodhub/recovery';
import { buildPulse } from '../lib/foodhub/pulse';
import { getRepo } from '../lib/foodhub/repo';
import { fireDueScheduled } from '../lib/foodhub/scheduling';
import { autoCompleteOldOrders } from '../lib/foodhub/sync';
import type { MasterMenu, NormalizedOrder } from '../lib/foodhub/types';

const MID = 'TESTMERCH0001';
const realFetch = globalThis.fetch;
type Call = { method: string; path: string; body: any };
let calls: Call[] = [];
let cloverMode: 'ok' | 'down' | 'timeout-created' = 'ok';
let cloverOrders: Array<{ id: string; title: string; note: string; total: number; createdTime: number }> = [];
let uberFetchFails = 0;
let seq = 0;
let afterCloverCreate: (() => Promise<unknown>) | undefined;
let cloverReceiptsVisible = true;

const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
const sent = (method: string, re: RegExp) => calls.filter((c) => c.method === method && re.test(c.path));

function mockPlatforms() {
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return String(init.body); } })() : null;
    calls.push({ method, path: url.pathname, body });
    const p = url.pathname;
    if (url.hostname === 'auth.uber.test') return json({ access_token: 'uber-tok', expires_in: 2592000 });
    if (url.hostname === 'api.uber.test') {
      if (p.startsWith('/v2/eats/order/')) {
        if (uberFetchFails > 0) { uberFetchFails--; return json({ message: 'temporarily unavailable' }, 503); }
        return json(uberOrderDetails(p.split('/').pop()!));
      }
      return new Response(null, { status: 204 });
    }
    if (url.hostname === 'api.clover.test') {
      if (p.endsWith('/order_types')) return json({ elements: [{ id: 'OT-ONLINE-DELIV', label: 'Online Order Delivery' }, { id: 'OT-ONLINE-PICKUP', label: 'Online Order Pick Up' }, { id: 'OT-DELIV-HIDDEN', label: 'Delivery', hidden: true }] });
      if (p.endsWith('/atomic_order/orders')) {
        if (cloverMode === 'down') return json({ message: 'Service Unavailable' }, 503);
        const id = `CLV${++seq}`;
        const total = (body.orderCart.lineItems as any[]).reduce((s, l) => s + l.price + (l.modifications ?? []).reduce((m: number, x: any) => m + x.amount, 0), 0);
        cloverOrders.push({ id, title: body.orderCart.title, note: body.orderCart.note, total, createdTime: Date.now() });
        if (cloverMode === 'timeout-created') throw new Error('The operation was aborted due to timeout');
        await afterCloverCreate?.();
        return json({ id, total });
      }
      if (/\/orders$/.test(p) && method === 'GET') return json({ elements: (cloverReceiptsVisible ? cloverOrders : []).map((o) => ({ id: o.id, title: o.title, note: o.note, total: o.total, createdTime: o.createdTime })) });
      if (p.endsWith('/print_event')) return json({ id: `PE-${body?.orderRef?.id}`, state: 'CREATED' });
      if (p.endsWith('/tenders')) return method === 'POST' ? json({ id: 'T-UBER', label: body?.label }) : json({ elements: [] });
      if (/\/orders\/[^/]+\/payments$/.test(p)) return json({ id: `PAY-${++seq}` });
      if (/\/orders\/[^/]+$/.test(p)) return json({ id: p.split('/').pop() });
    }
    return json({}, 404);
  }) as any;
}

function uberOrderDetails(id: string) {
  return {
    id, display_id: id.slice(-5).toUpperCase(), store: { id: 'ue-popoulet-ndg' }, eater: { first_name: 'Marie', phone: '+15145550123', phone_code: '12345' }, type: id.includes('pickup') ? 'PICK_UP' : 'DELIVERY_BY_UBER',
    cart: { items: [{ id: 'CLV-6MCX', external_data: 'CLV-6MCX', title: '6 MCX + Frites', quantity: 1, price: { base_unit_price: { amount: 1679 }, unit_price: { amount: 1679 }, total_price: { amount: 1739 } },
      selected_modifier_groups: [{ id: 'GRP-BOISSON', selected_items: [{ id: 'mod:MOD-7UP', external_data: 'MOD-7UP', title: '7UP', quantity: 1, price: { unit_price: { amount: 0 } } }] }, { id: 'GRP-SAUCE', selected_items: [{ id: 'mod:MOD-BBQ', title: 'Sauce BBQ', quantity: 1, price: { unit_price: { amount: 60 } } }] }] }] },
    payment: { charges: { sub_total: { amount: 1739 }, tax: { amount: 260 }, total: { amount: 1999 }, tip: { amount: 300 } } },
    placed_at: new Date().toISOString(),
  };
}

const menu: MasterMenu = {
  brandName: 'Po Poulet', posMerchantId: MID,
  categories: [{ ref: 'CAT', name: 'Poulet', sortOrder: 0 }],
  items: [{ ref: 'CLV-6MCX', posItemRef: 'CLV-6MCX', name: '6 MCX + Frites + Sauce + Pepsi', price: 13.99, categoryRef: 'CAT', available: true, modifierGroupRefs: ['GRP-BOISSON', 'GRP-SAUCE'] }],
  modifierGroups: [
    { ref: 'GRP-BOISSON', name: 'Boisson', min: 1, max: 1, modifiers: [{ ref: 'MOD-7UP', posModifierRef: 'MOD-7UP', name: '7UP', price: 0, available: true }] },
    { ref: 'GRP-SAUCE', name: 'Sauce', min: 0, max: 2, modifiers: [{ ref: 'MOD-BBQ', posModifierRef: 'MOD-BBQ', name: 'Sauce BBQ', price: 0.5, available: true }] },
  ],
  updatedAt: new Date().toISOString(),
};

const ENV: Record<string, string> = {
  FOODHUB_FORCE_MEMORY: 'true', LIVE_CONNECTORS_GLOBAL_ENABLED: 'true', FOODHUB_RETRY_TIMER: 'off', DASHBOARD_PASSWORD: 'fixture-order-action-password',
  CLOVER_BASE_URL: 'https://api.clover.test', CLOVER_MERCHANT_ID: MID, CLOVER_ACCESS_TOKEN: 'clover-token',
  UBER_BASE_URL: 'https://api.uber.test', UBER_AUTH_URL: 'https://auth.uber.test/oauth/v2/token', UBER_CLIENT_ID: 'uber-id', UBER_CLIENT_SECRET: 'uber-secret',
};
const saved: Record<string, string | undefined> = {};

beforeEach(async () => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
  for (const k of ['CLOVER_MERCHANT_TOKENS', 'FOODHUB_POS_INJECTION', 'FOODHUB_CLOVER_RETRY_S', 'FOODHUB_CLOVER_ORDER_TYPE_MODE', 'CLOVER_ORDER_TYPES', 'CLOVER_CLIENT_ID']) { saved[k] = process.env[k]; delete process.env[k]; }
  (globalThis as any).__foodhubMem = undefined;
  calls = []; cloverOrders = []; cloverMode = 'ok'; uberFetchFails = 0; seq = 0; afterCloverCreate = undefined; cloverReceiptsVisible = true;
  _resetOrderTypeCache();
  mockPlatforms();
  await getRepo().saveMenu(menu);
  await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'ue-popoulet-ndg', brandName: 'Po Poulet', locationCode: 'NDG_6284', cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

async function uberOrder(id: string): Promise<NormalizedOrder> {
  const { parseUberOrder } = await import('../lib/foodhub/adapters/uber-eats');
  return parseUberOrder(uberOrderDetails(id))!;
}

describe('Uber order → Clover → accept', () => {
  it('creates the Clover order with the inventory item, its real modifications and the delivery order type — then accepts', async () => {
    const out = await processIncomingOrder(await uberOrder('uber-ord-1'));
    expect(out.order.status).toBe('accepted');
    const atomic = sent('POST', /\/atomic_order\/orders$/);
    expect(atomic).toHaveLength(1);
    const cart = atomic[0].body.orderCart;
    expect(cart.orderType).toEqual({ id: 'OT-ONLINE-DELIV' });
    expect(cart.lineItems).toEqual([{ name: '6 MCX + Frites', price: 1679, item: { id: 'CLV-6MCX' }, modifications: [{ modifier: { id: 'MOD-7UP' }, name: '7UP', amount: 0 }, { modifier: { id: 'MOD-BBQ' }, name: 'Sauce BBQ', amount: 60 }] }]);
    expect(cart.note).toMatch(/LIVRAISON \/ DELIVERY \| Client: Marie \| Tél: \+15145550123 code 12345/);
    // Order of events: Clover first, the kitchen ticket, then the platform accept carrying the Clover id.
    const order = calls.findIndex((c) => /atomic_order/.test(c.path));
    const print = calls.findIndex((c) => /print_event/.test(c.path));
    const accept = calls.findIndex((c) => /accept_pos_order$/.test(c.path));
    expect(order).toBeLessThan(print);
    expect(print).toBeLessThan(accept);
    expect(calls[accept].body.external_reference_id).toBe(out.order.posOrderId);
    expect((await getRepo().listEvents(out.order.id)).map((e) => e.type)).toEqual(expect.arrayContaining(['received', 'pos_injected', 'printed', 'accepted']));
  });

  it('pickup uses "Online Order Pick Up"; the pickup tip goes on the Clover payment when it leaves the kitchen', async () => {
    const out = await processIncomingOrder(await uberOrder('uber-pickup-2'));
    expect(sent('POST', /\/atomic_order\/orders$/)[0].body.orderCart.orderType).toEqual({ id: 'OT-ONLINE-PICKUP' });
    await runOrderAction(out.order.id, 'ready');
    await runOrderAction(out.order.id, 'complete');
    const pay = sent('POST', /\/orders\/[^/]+\/payments$/)[0]?.body;
    expect(pay).toMatchObject({ amount: 1999, taxAmount: 260, tipAmount: 300 });
  });

  it('a line Clover does not know reaches Clover as free text, with a warning on the order', async () => {
    const n = await uberOrder('uber-ord-3');
    n.lines.push({ externalId: 'not-in-menu', name: 'Chef special', quantity: 1, unitPrice: 4, total: 4, modifiers: [] });
    const out = await processIncomingOrder(n);
    expect(out.order.status).toBe('accepted');
    expect(out.order.mappingWarnings).toEqual([{ line: 1, kind: 'item', name: 'Chef special', reason: 'no_match' }]);
    expect(sent('POST', /\/atomic_order\/orders$/)[0].body.orderCart.lineItems[1]).toMatchObject({ name: 'Chef special', price: 400 });
    expect((await getRepo().listEvents(out.order.id)).find((e) => e.type === 'mapping_warning')?.detail.message).toMatch(/Chef special/);
  });
});

describe('a direct platform order mapped to a disabled catalog kitchen', () => {
  const locationCode = 'NDG_6284';
  const setKitchenActive = (active: boolean) => saveLocation({ code: locationCode, name: 'Test kitchen', address: '', active });

  it.each([['uber_eats', false], ['doordash', true], ['skip', false]] as const)('holds %s intake before any provider write or tablet claim', async (channel, noClover) => {
    if (noClover) process.env.FOODHUB_POS_INJECTION = 'off';
    await setKitchenActive(false);
    const incoming = { ...await uberOrder('disabled-kitchen'), channel, marketplace: channel };
    if (channel !== 'uber_eats') {
      await getRepo().upsertStore({ channel, channelStoreId: incoming.channelStoreId, brandName: 'Po Poulet', locationCode, cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    }
    const out = await processIncomingOrder(incoming);
    expect(out.order).toMatchObject({ status: 'new', locationCode, posError: expect.stringContaining('Kitchen disabled in the catalog'), timeline: { inactiveKitchenHold: true } });
    expect(out.order.posOrderId).toBeUndefined();
    expect(platformToCook(out.order)).toBe(false);
    expect((await buildPrintQueue({ location: locationCode })).items).toEqual([]);
    expect(await claimTabletPrint({ orderId: out.order.id, location: locationCode, deviceId: 'test-tablet', by: 'Test' })).toMatchObject({ claimed: false, reason: 'not_for_kitchen' });
    expect(await getRepo().listEvents(out.order.id)).toContainEqual(expect.objectContaining({ type: 'needs_attention' }));
    expect((await processIncomingOrder(incoming)).duplicate).toBe(true);
    expect(calls).toEqual([]);
  });

  it('persists the hold before a tablet can poll and releases a ticket behind the old cursor', async () => {
    await setKitchenActive(false);
    const repo = getRepo();
    const insert = repo.insertOrderIfNew.bind(repo);
    const spy = vi.spyOn(repo, 'insertOrderIfNew').mockImplementationOnce(async (input) => {
      const result = await insert(input);
      expect(result.order.timeline?.inactiveKitchenHold).toBe(true);
      expect((await buildPrintQueue({ location: locationCode })).items).toEqual([]);
      return result;
    });
    let held;
    try {
      held = (await processIncomingOrder(await uberOrder('held-behind-cursor'))).order;
    } finally {
      spy.mockRestore();
    }
    expect(allowedActions(held)).toEqual(['deny', 'retry_pos']);
    expect((await runOrderAction(held.id, 'accept_no_pos')).result.ok).toBe(false);
    await setKitchenActive(true);
    expect((await runOrderAction(held.id, 'accept_no_pos')).result.ok).toBe(false);
    expect(calls).toEqual([]);
    const since = new Date(Date.now() - 30_000).toISOString();
    await repo.updateOrder(held.id, { createdAt: new Date(Date.now() - 120_000).toISOString() });
    expect((await buildPrintQueue({ location: locationCode, since })).items).toEqual([]);
    const released = await resendToClover(held, { manual: true, by: 'Test' });
    expect(released.order.timeline?.inactiveKitchenReleasedAt).toBeTruthy();
    const opts = { location: locationCode, since, deviceId: 'test-tablet' };
    const ticket = { orderId: held.id, id: `platform:${held.id}:order` };
    expect((await buildPrintQueue(opts)).items).toEqual([expect.objectContaining(ticket)]);
    const claim = { orderId: held.id, location: locationCode, deviceId: opts.deviceId, by: 'Test' };
    expect(await claimTabletPrint(claim)).toMatchObject({ claimed: true });
    expect(await claimTabletPrint(claim)).toMatchObject({ claimed: false, reason: 'already_printed' });
  });

  it('keeps direct Skip held in its atomic intake and allows one explicit release after reopening', async () => {
    const repo = getRepo();
    const channelStoreId = 'skip-hold-test';
    await repo.upsertStore({ channel: 'skip', channelStoreId, brandName: 'Po Poulet', locationCode, cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    await setKitchenActive(false);
    const order: NormalizedOrder = { ...await uberOrder('skip-held-at-intake'), channel: 'skip', marketplace: 'skip', channelStoreId };
    const applyLifecycle = repo.applySkipLifecycle.bind(repo);
    const captured = vi.spyOn(repo, 'applySkipLifecycle').mockImplementation(async (operation) => {
      const result = await applyLifecycle(operation);
      if (operation.kind === 'intake') {
        expect(result.order).toMatchObject({ status: 'new', timeline: { inactiveKitchenHold: true }, posError: expect.stringContaining('Kitchen disabled') });
        expect(platformToCook(result.order!)).toBe(false);
      }
      return result;
    });
    try {
      const held = (await processIncomingOrder(order)).order;
      const identity = { orderId: held.id, externalOrderId: order.externalOrderId };
      expect(await repo.applySkipLifecycle({ kind: 'prepare_jet', ...identity, signal: 'fallback' })).toMatchObject({ outcome: 'inactive_kitchen' });
      await setKitchenActive(true);
      expect((await resendToClover(held)).inactiveKitchenHeld).toBe(true);
      expect(calls).toEqual([]);
      const released = await resendToClover(held, { manual: true, by: 'Test' });
      expect(released.order).toMatchObject({ status: 'new', posOrderId: 'CLV1', timeline: { inactiveKitchenReleasedAt: expect.any(String) } });
      expect(released.order.posError).toBeUndefined();
      expect(released.order.timeline?.inactiveKitchenHold).toBeUndefined();
      expect(platformToCook(released.order)).toBe(true);
      expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
      expect(sent('POST', /\/print_event$/)).toHaveLength(1);
      expect((await resendToClover(released.order, { manual: true })).pos.ok).toBe(true);
      expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    } finally {
      captured.mockRestore();
    }
  });

  it.each(['pending receipt', 'recorded receipt', 'signed cancellation'] as const)('handles direct Skip replay after disabling the kitchen with a %s', async (scenario) => {
    const repo = getRepo();
    const channelStoreId = 'skip-replay-hold-test';
    const incoming: NormalizedOrder = { ...await uberOrder('skip-delayed-receipt'), channel: 'skip', marketplace: 'skip', channelStoreId };
    await repo.upsertStore({ channel: 'skip', channelStoreId, brandName: 'Po Poulet', locationCode, cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    await setKitchenActive(true);
    cloverMode = 'timeout-created';
    cloverReceiptsVisible = false;
    await expect(processIncomingOrder(incoming)).rejects.toThrow('Skip Clover receipt needs review');
    const pending = await repo.findOrder('skip', incoming.externalOrderId);
    expect(pending?.timeline?.posCreateAttempt?.merchantId).toBe(MID);
    expect(pending?.posOrderId).toBeUndefined();

    if (scenario === 'recorded receipt') {
      await repo.applySkipLifecycle({ kind: 'record_receipt', externalOrderId: incoming.externalOrderId, orderId: pending!.id,
        merchantId: MID, posOrderId: 'CLV1', adopted: true });
    }
    if (scenario === 'signed cancellation') {
      await receiveWebhook({ channel: 'skip', kind: 'skip_cancel', reference: incoming.externalOrderId,
        body: { orderID: incoming.externalOrderId, happenedAt: new Date().toISOString(), reason: { code: 'fixture cancellation' } } });
    }
    await setKitchenActive(false);
    cloverReceiptsVisible = true;
    cloverMode = 'ok';
    const replay = await processIncomingOrder(incoming, { retrying: true });
    expect(replay.order.posOrderId).toBe('CLV1');
    expect(replay.accept).toBeUndefined();
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect(sent('POST', /\/print_event$/)).toHaveLength(0);
    expect((await buildPrintQueue({ location: locationCode })).items).toEqual([]);
    if (scenario === 'signed cancellation') {
      expect(replay.order.status).toBe('cancelled');
      expect(allowedActions(replay.order)).not.toContain('retry_pos');
      return;
    }
    expect(replay.order).toMatchObject({ status: 'new', timeline: { inactiveKitchenHold: true }, posError: expect.stringContaining('Kitchen disabled') });
    expect(replay.order.timeline?.skipJetAttempt).toBeUndefined();
    const id = replay.order.id;
    const retryThroughApi = async () => {
      const response = await actOnOrder(new Request(`https://foodhub.test/api/foodhub/orders/${id}`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from('owner:fixture-order-action-password').toString('base64')}` },
        body: JSON.stringify({ action: 'retry_pos' }),
      }), { params: Promise.resolve({ id }) });
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await retryThroughApi()).toMatchObject({ result: { ok: false, message: expect.stringContaining('Kitchen disabled') }, actions: expect.arrayContaining(['retry_pos']) });
    await setKitchenActive(true);
    expect((await processIncomingOrder(incoming, { retrying: true })).order.timeline?.inactiveKitchenHold).toBe(true);
    const released = await retryThroughApi();
    expect(released.result.ok).toBe(true);
    expect(released.order).toMatchObject({ status: 'new', posOrderId: 'CLV1', timeline: { inactiveKitchenReleasedAt: expect.any(String) } });
    expect(released.order?.timeline?.inactiveKitchenHold).toBeUndefined();
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect(sent('POST', /\/print_event$/)).toHaveLength(1);
  });

  it('issues only one print when two manual Skip receipt recorders race to release a retained ticket', async () => {
    const repo = getRepo();
    const channelStoreId = 'skip-print-release-race';
    const incoming: NormalizedOrder = { ...await uberOrder('skip-held-receipt-race'), channel: 'skip', marketplace: 'skip', channelStoreId };
    const store = await repo.upsertStore({ channel: 'skip', channelStoreId, brandName: 'Po Poulet', locationCode, cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    await setKitchenActive(false);
    const held = (await processIncomingOrder(incoming)).order;
    const pos = { ok: true as const, posOrderId: 'CLV1', merchantId: MID, adopted: true };
    const storedReceipt = await recordCloverSuccess(held, store, pos);
    expect(storedReceipt.timeline?.inactiveKitchenHold).toBe(true);
    expect(sent('POST', /\/print_event$/)).toHaveLength(0);
    await setKitchenActive(true);
    await Promise.all([
      recordCloverSuccess(storedReceipt, store, pos, { manual: true }),
      recordCloverSuccess(storedReceipt, store, pos, { manual: true }),
    ]);
    expect(sent('POST', /\/print_event$/)).toHaveLength(1);
    expect((await repo.getOrder(held.id))?.timeline?.inactiveKitchenHold).toBeUndefined();
  });

  it('keeps the platform acknowledgement and prevents a held scheduled order from firing', async () => {
    await setKitchenActive(false);
    await applyExternalStatus('uber_eats', 'held-scheduled-ack', 'accepted', {});
    const readyBy = new Date(Date.now() + 90 * 60_000).toISOString();
    const out = await processIncomingOrder({ ...await uberOrder('held-scheduled-ack'), readyBy });
    expect(out.order).toMatchObject({ status: 'accepted', timeline: { inactiveKitchenHold: true, scheduledFor: readyBy } });
    const due = Date.parse(readyBy) + 1;
    expect(await fireDueScheduled(due)).toBe(0);
    expect((await getRepo().getOrder(out.order.id))?.timeline?.firedAt).toBeUndefined();
    expect(platformToCook(out.order, due)).toBe(false);
    expect((await buildPulse({ now: due })).incoming).toEqual([]);
    expect(await autoCompleteOldOrders(due + 120 * 60_000)).toBe(0);
    expect(allowedActions(out.order)).toEqual(['cancel', 'retry_pos']);
    for (const action of ['ready', 'dispatch', 'complete', 'print', 'delay', 'report_missing', 'adjust_price'] as const) {
      expect((await runOrderAction(out.order.id, action, { delayMinutes: 10 })).result.ok).toBe(false);
    }
    expect((await runOrderAction(out.order.id, 'ack')).result.ok).toBe(true);
    expect((await getRepo().getOrder(out.order.id))?.status).toBe('accepted');
    expect(calls).toEqual([]);
  });

  it('keeps an existing hold when a later catalog read fails', async () => {
    await setKitchenActive(false);
    const held = (await processIncomingOrder(await uberOrder('inactive-catalog-unavailable'))).order;
    await setKitchenActive(true);
    const repo = getRepo();
    const getKv = repo.getKv.bind(repo);
    const spy = vi.spyOn(repo, 'getKv').mockImplementation((key) => key === 'catalog'
      ? Promise.reject(new Error('Catalog read failed'))
      : getKv(key));
    try {
      const retry = await resendToClover(held, { manual: true });
      expect(retry.inactiveKitchenHeld).toBe(true);
      expect(retry.order.timeline?.inactiveKitchenHold).toBe(true);
      expect(calls).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps the receipt when a Clover write already underway confirms after deactivation', async () => {
    afterCloverCreate = () => setKitchenActive(false);
    const out = await processIncomingOrder(await uberOrder('clover-in-flight-at-deactivation'));
    expect(out.order).toMatchObject({ status: 'accepted', posOrderId: 'CLV1' });
    expect(out.order.timeline?.inactiveKitchenHold).toBeUndefined();
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect((await processIncomingOrder(await uberOrder('clover-in-flight-at-deactivation'))).duplicate).toBe(true);
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
  });

  it('preserves a pending platform cancellation when the destination is inactive', async () => {
    await setKitchenActive(false);
    await applyExternalStatus('uber_eats', 'cancelled-during-inactive', 'cancelled', { reason: 'platform cancelled' });
    const out = await processIncomingOrder(await uberOrder('cancelled-during-inactive'));
    expect(out.order.status).toBe('cancelled');
    expect((await getRepo().listEvents(out.order.id)).map(e => e.type)).toEqual(expect.arrayContaining(['received', 'platform_status']));
    expect((await buildPrintQueue({ location: locationCode, deviceId: 'test-tablet' })).items).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('stops the due retry, keeps uncertainty and adopts the prior Clover receipt after reopening', async () => {
    cloverMode = 'timeout-created';
    const intake = await processIncomingOrder(await uberOrder('held-retry-with-lost-receipt'));
    const nextAt = intake.order.timeline?.posRetry?.nextAt;
    expect(nextAt).toBeTruthy();
    await setKitchenActive(false);
    const lastAt = calls.length;
    const run = await runCloverRetries({ now: Date.parse(nextAt!) + 10, trigger: 'test' });
    expect(run).toMatchObject({ due: 1, recovered: 0, failed: 1, gaveUp: 1 });
    const held = (await getRepo().getOrder(intake.order.id))!;
    expect(held.timeline).toMatchObject({ inactiveKitchenHold: true, posRetry: { nextAt: null, uncertain: true } });
    expect(calls).toHaveLength(lastAt);
    await setKitchenActive(true);
    expect(platformToCook((await getRepo().getOrder(held.id))!)).toBe(false);
    const staleRetry = new Date(Date.parse(nextAt!) + 20).toISOString();
    await getRepo().patchOrder(held.id, {
      posRetry: { ...held.timeline!.posRetry!, nextAt: staleRetry, claim: undefined, claimedAt: undefined },
    });
    const restarted = await runCloverRetries({ now: Date.parse(staleRetry) + 10, trigger: 'test' });
    expect(restarted).toMatchObject({ due: 1, recovered: 0, failed: 1, gaveUp: 1 });
    expect(calls).toHaveLength(lastAt);
    expect((await getRepo().getOrder(held.id))?.timeline?.posRetry).toMatchObject({ nextAt: null, uncertain: true });
    cloverMode = 'ok';
    const retry = await resendToClover(held, { manual: true, by: 'Test' });
    expect(retry.pos).toMatchObject({ ok: true, adopted: true, posOrderId: 'CLV1' });
    expect(retry.order.timeline?.inactiveKitchenHold).toBeFalsy();
    expect(platformToCook(retry.order)).toBe(true);
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect(sent('POST', /\/accept_pos_order$/)).toHaveLength(0);
  });

  it('keeps the existing accepted order and confirmed receipt after disabling the location', async () => {
    const intake = await processIncomingOrder(await uberOrder('already-sent-before-deactivation'));
    expect(intake.order).toMatchObject({ status: 'accepted', posOrderId: 'CLV1' });
    await setKitchenActive(false);
    expect(platformToCook((await getRepo().getOrder(intake.order.id))!)).toBe(true);
    const count = calls.length;
    const existing = await resendToClover(intake.order);
    expect(existing.pos).toMatchObject({ ok: true, adopted: true, posOrderId: 'CLV1' });
    expect(calls).toHaveLength(count);
  });
});

describe('a confirmed Clover receipt on a retained kitchen hold', () => {
  it('keeps an adopted receipt without sending automatic confirmation from a stale order snapshot', async () => {
    const repo = getRepo();
    const { order } = await repo.insertOrderIfNew({ ...await uberOrder('held-receipt-race'), locationCode: 'NDG_6284' });
    const receipt = 'CLV-LATE-CONFIRMED';
    await repo.patchOrder(order.id, { inactiveKitchenHold: true, posMerchantId: MID }, { posOrderId: receipt });
    const retry = await resendToClover(order, { attempt: 1 });
    expect(retry.pos).toMatchObject({ ok: true, adopted: true, posOrderId: receipt });
    const result = await autoAcceptAfterClover(order, receipt);
    expect(result.accept).toBeUndefined();
    expect(result.order).toMatchObject({ status: 'new', posOrderId: receipt, timeline: { inactiveKitchenHold: true, posMerchantId: MID } });
    expect(calls).toEqual([]);
  });
});

describe('automatic Clover retries (30 s, then 2 min) before waking a manager', () => {
  it('Clover down → never accepted; Clover back on the retry → in Clover, printed, accepted once', async () => {
    cloverMode = 'down';
    const out = await processIncomingOrder(await uberOrder('uber-retry-1'));
    expect(out.order.status).toBe('new');
    expect(out.order.timeline?.posRetry).toMatchObject({ attempts: 0 });
    expect(sent('POST', /accept_pos_order$/)).toHaveLength(0);
    // Not due yet.
    expect((await runCloverRetries({ now: Date.now() + 5_000 })).due).toBe(0);
    cloverMode = 'ok';
    const r = await runCloverRetries({ now: Date.now() + 31_000 });
    expect(r).toMatchObject({ due: 1, recovered: 1 });
    const o = (await getRepo().getOrder(out.order.id))!;
    expect(o.posOrderId).toBe('CLV1');
    expect(o.status).toBe('accepted');
    expect(o.posError).toBeUndefined();
    expect(sent('POST', /accept_pos_order$/)).toHaveLength(1);
    expect(sent('POST', /print_event$/)).toHaveLength(1);
    // Done: a later run does nothing.
    expect((await runCloverRetries({ now: Date.now() + 200_000 })).due).toBe(0);
  });

  it('the lost answer: Clover created it but the answer timed out → the retry links that order, no second ticket', async () => {
    cloverMode = 'timeout-created';
    const out = await processIncomingOrder(await uberOrder('uber-retry-2'));
    expect(out.order.status).toBe('new');
    expect(cloverOrders).toHaveLength(1);
    cloverMode = 'ok';
    await runCloverRetries({ now: Date.now() + 31_000 });
    const o = (await getRepo().getOrder(out.order.id))!;
    expect(o.posOrderId).toBe(cloverOrders[0].id);
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect(o.status).toBe('accepted');
    expect((await getRepo().listEvents(o.id)).some((e) => e.type === 'pos_adopted')).toBe(true);
  });

  it('still down after 30 s and 2 min → gives up and the Watchtower incident turns critical', async () => {
    cloverMode = 'down';
    const out = await processIncomingOrder(await uberOrder('uber-retry-3'));
    const t0 = Date.now();
    expect((await runCloverRetries({ now: t0 + 31_000 })).failed).toBe(1);
    expect((await getRepo().getOrder(out.order.id))!.timeline?.posRetry).toMatchObject({ attempts: 1 });
    expect((await runCloverRetries({ now: t0 + 31_000 + 121_000 })).gaveUp).toBe(1);
    const o = (await getRepo().getOrder(out.order.id))!;
    expect(o.timeline?.posRetry?.gaveUpAt).toBeTruthy();
    expect(o.status).toBe('new');
    expect(sent('POST', /accept_pos_order$/)).toHaveLength(0);
    expect((await runCloverRetries({ now: t0 + 900_000 })).due).toBe(0);
  });

  it('a cancellation that arrives while Clover is being retried wins: nothing is sent to Clover again', async () => {
    cloverMode = 'down';
    const out = await processIncomingOrder(await uberOrder('uber-retry-4'));
    await applyExternalStatus('uber_eats', 'uber-retry-4', 'cancelled', { event: 'orders.cancel' });
    cloverMode = 'ok';
    expect((await runCloverRetries({ now: Date.now() + 31_000 })).recovered).toBe(0);
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect((await getRepo().getOrder(out.order.id))!.status).toBe('cancelled');
  });
});

describe('webhook inbox — saved before the answer, never lost', () => {
  const uberEvent = (id: string) => ({ event_type: 'orders.notification', meta: { resource_id: id, user_id: 'ue-popoulet-ndg' }, resource_href: `https://api.uber.test/v2/eats/order/${id}` });

  it('a saved webhook the server never got to process (stopped right after answering) is processed by the sweep', async () => {
    const e = await receiveWebhook({ channel: 'uber_eats', kind: 'uber', body: uberEvent('uber-inbox-1'), reference: 'uber-inbox-1' });
    expect((await inboxSummary()).received).toBe(1);
    expect((await sweepInbox({ now: Date.now() + 10_000 })).processed).toBe(0); // still young: maybe being processed
    expect((await sweepInbox({ now: Date.now() + 130_000 })).processed).toBe(1);
    expect((await getInboxEntry(e.id))?.status).toBe('done');
    expect((await getRepo().findOrder('uber_eats', 'uber-inbox-1'))?.status).toBe('accepted');
  });

  it('Uber refuses the order fetch → failed, retried by itself after 30 s → order arrives', async () => {
    uberFetchFails = 2;
    const e = await receiveWebhook({ channel: 'uber_eats', kind: 'uber', body: uberEvent('uber-inbox-2'), reference: 'uber-inbox-2' });
    const failed = await runInboxEntry(e.id);
    expect(failed).toMatchObject({ status: 'failed', attempts: 1 });
    expect(failed?.lastError).toMatch(/HTTP 503/);
    expect(failed?.nextAt).toBeTruthy();
    expect(await getRepo().findOrder('uber_eats', 'uber-inbox-2')).toBeNull();
    expect((await sweepInbox({ now: Date.now() + 31_000 })).processed).toBe(1);
    expect((await getRepo().findOrder('uber_eats', 'uber-inbox-2'))?.posOrderId).toBe('CLV1');
  });

  it('after the automatic tries it waits for a person; Replay processes it, and a second Replay never duplicates the order', async () => {
    uberFetchFails = 99;
    const e = await receiveWebhook({ channel: 'uber_eats', kind: 'uber', body: uberEvent('uber-inbox-3'), reference: 'uber-inbox-3' });
    await runInboxEntry(e.id);
    await runInboxEntry(e.id);
    const third = await runInboxEntry(e.id);
    expect(third).toMatchObject({ status: 'failed', attempts: 3, nextAt: null });
    expect((await inboxSummary()).failed).toBe(1);
    uberFetchFails = 0;
    const actor = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
    expect((await replayInboxEntry(e.id, actor))?.status).toBe('done');
    expect((await replayInboxEntry(e.id, actor))?.result).toMatch(/duplicate/);
    expect(sent('POST', /\/atomic_order\/orders$/)).toHaveLength(1);
    expect((await getRepo().listActivity({})).some((a) => a.action === 'webhook_replayed')).toBe(true);
  });
});
