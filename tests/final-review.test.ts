// Release 1.4.0 review follow-ups: the behaviours the adversarial review found untested.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as cloverSettlement from '../lib/foodhub/clover-settle';
import { basicOwner, clientIp, resetThrottle } from '../lib/foodhub/session';
import { acceptNeedsClover, allowedActions, applyExternalStatus, processIncomingOrder } from '../lib/foodhub/pipeline';
import { readPending } from '../lib/foodhub/courier';
import { getRepo } from '../lib/foodhub/repo';
import { autoCompleteBaseMs, autoCompleteOldOrders } from '../lib/foodhub/sync';
import { recordBackgroundFailure } from '../lib/foodhub/webhook-utils';
import type { NormalizedOrder, StoredOrder } from '../lib/foodhub/types';

const H = 3600_000;
const order = (over: Partial<StoredOrder> = {}): StoredOrder => ({
  id: 'o1', channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: 'ext-1', displayId: 'EXT1', channelStoreId: 's1', fulfillment: 'delivery',
  placedAt: new Date().toISOString(), currency: 'CAD', subtotal: 10, tax: 1.5, total: 11.5, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {},
  status: 'new', timeline: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...over,
} as StoredOrder);
const incoming = (externalOrderId: string, over: Partial<NormalizedOrder> & { createdAt?: string } = {}): NormalizedOrder => ({
  channel: 'doordash', marketplace: 'doordash', externalOrderId, displayId: externalOrderId.toUpperCase(), channelStoreId: 'dd-unmapped', fulfillment: 'delivery',
  placedAt: new Date().toISOString(), currency: 'CAD', subtotal: 10, tax: 1.5, total: 11.5, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {}, createdAt: new Date().toISOString(), ...over,
} as NormalizedOrder);

describe('sign-in gate follow-ups', () => {
  beforeEach(() => { resetThrottle(); process.env.DASHBOARD_PASSWORD = 'owner-pass-123'; });
  const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
  it('the owner password only counts under the owner username (or none), so rotating usernames cannot dodge the throttle', () => {
    expect(basicOwner(basic('owner', 'owner-pass-123'))).toBe(true);
    expect(basicOwner(basic('', 'owner-pass-123'))).toBe(true);
    expect(basicOwner(basic('alice', 'owner-pass-123'))).toBe(false);
    expect(basicOwner(basic('owner', 'nope'))).toBe(false);
  });
  it('x-forwarded-for is only honoured behind a trusted proxy', () => {
    const h = new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' });
    delete process.env.FOODHUB_TRUST_PROXY; delete process.env.VERCEL;
    expect(clientIp(h)).toBe('local');
    process.env.FOODHUB_TRUST_PROXY = 'true';
    expect(clientIp(h)).toBe('203.0.113.9');
    delete process.env.FOODHUB_TRUST_PROXY; process.env.VERCEL = '1';
    expect(clientIp(h)).toBe('203.0.113.9');
    delete process.env.VERCEL;
  });
});

describe('never accept an order Clover did not receive', () => {
  const env = { ...process.env };
  beforeEach(() => { process.env = { ...env }; delete process.env.CLOVER_MERCHANT_ID; delete process.env.CLOVER_ACCESS_TOKEN; delete process.env.CLOVER_MERCHANT_TOKENS; delete process.env.FOODHUB_POS_INJECTION; });
  it('with Clover configured, a new order without a Clover copy only offers the explicit override', () => {
    process.env.CLOVER_MERCHANT_ID = 'M1'; process.env.CLOVER_ACCESS_TOKEN = 't';
    expect(acceptNeedsClover(order())).toBe(true);
    expect(allowedActions(order())).toContain('accept_no_pos');
    expect(allowedActions(order())).not.toContain('accept');
    expect(allowedActions(order({ posOrderId: 'CLV1' }))).toContain('accept');
  });
  it('without any Clover, plain accept is offered — unless this order\'s own injection failed', () => {
    expect(acceptNeedsClover(order())).toBe(false);
    expect(allowedActions(order())).toContain('accept');
    expect(acceptNeedsClover(order({ posError: 'No Clover API token for merchant M9' }))).toBe(true);
  });
  it('"Send to Clover" is never offered for orders on the Skip tablet, cancelled or done', () => {
    expect(allowedActions(order({ status: 'failed' }))).not.toContain('retry_pos');
    expect(allowedActions(order({ status: 'cancelled' }))).not.toContain('retry_pos');
    expect(allowedActions(order({ status: 'completed' }))).not.toContain('retry_pos');
    expect(allowedActions(order({ status: 'accepted' }))).toContain('retry_pos');
  });
});

describe('auto-complete respects the current kitchen order', () => {
  beforeEach(() => { process.env.FOODHUB_FORCE_MEMORY = 'true'; (globalThis as any).__foodhubMem = undefined; delete process.env.FOODHUB_AUTO_COMPLETE_MIN; });
  afterEach(() => vi.restoreAllMocks());

  async function insertAccepted(ext: string, createdAt: number, timeline: StoredOrder['timeline'] = {}) {
    const repo = getRepo();
    const { order: o } = await repo.insertOrderIfNew(incoming(ext, { createdAt: new Date(createdAt).toISOString() }));
    await repo.updateOrder(o.id, { status: 'accepted', timeline });
    return o.id;
  }

  it('ages a scheduled order from its fire time, not its arrival', () => {
    const now = Date.now();
    const o = order({ createdAt: new Date(now - 5 * H).toISOString(), timeline: { fireAt: new Date(now - 1 * H).toISOString() } });
    expect(autoCompleteBaseMs(o)).toBe(now - 1 * H);
  });
  it('completes a 2-hour-old accepted order, keeps a waiting scheduled order and a 3-day-old one', async () => {
    const repo = getRepo();
    const now = Date.now();
    const stale = await insertAccepted('stale', now - 2 * H);
    const scheduled = await insertAccepted('sched', now - 3 * H, { fireAt: new Date(now + 2 * H).toISOString(), scheduledFor: new Date(now + 2.5 * H).toISOString() });
    const ancient = await insertAccepted('ancient', now - 72 * H);
    expect(await autoCompleteOldOrders(now)).toBe(1);
    expect((await repo.getOrder(stale))?.status).toBe('completed');
    expect((await repo.getOrder(scheduled))?.status).toBe('accepted');
    expect((await repo.getOrder(ancient))?.status).toBe('accepted');
  });
  it('preserves a provider cancellation after listing and finishes the other order', async () => {
    const repo = getRepo();
    const now = Date.now();
    const cancelled = await insertAccepted('dd-cancel-during-sweep', now - 2 * H);
    const unaffected = await insertAccepted('dd-complete-during-sweep', now - 2 * H);
    const listOrders = repo.listOrders.bind(repo);
    vi.spyOn(repo, 'listOrders').mockImplementationOnce(async (filter) => {
      const orders = await listOrders(filter);
      await applyExternalStatus('doordash', 'dd-cancel-during-sweep', 'cancelled', { event: 'order.cancel' });
      return orders;
    });
    const settle = vi.spyOn(cloverSettlement, 'settleInClover');

    expect(await autoCompleteOldOrders(now)).toBe(1);
    expect(await repo.getOrder(cancelled)).toMatchObject({ status: 'cancelled', timeline: { cancelledAt: expect.any(String) } });
    expect((await repo.listEvents(cancelled)).map((event) => event.type)).not.toContain('auto_completed');
    expect(await repo.getOrder(unaffected)).toMatchObject({ status: 'completed' });
    expect(settle.mock.calls.map(([o]) => [o?.id, o?.status])).toEqual([[cancelled, 'cancelled'], [unaffected, 'completed']]);
  });
  it('rechecks new holds and scheduled fire times from the current timeline', async () => {
    const repo = getRepo();
    const now = Date.now();
    const held = await insertAccepted('dd-held-during-sweep', now - 2 * H);
    const rescheduled = await insertAccepted('dd-rescheduled-during-sweep', now - 2 * H);
    const listOrders = repo.listOrders.bind(repo);
    const fireAt = new Date(now + H).toISOString();
    vi.spyOn(repo, 'listOrders').mockImplementationOnce(async (filter) => {
      const orders = await listOrders(filter);
      await repo.patchOrder(held, { inactiveKitchenHold: true });
      await repo.patchOrder(rescheduled, { fireAt });
      return orders;
    });

    expect(await autoCompleteOldOrders(now)).toBe(0);
    expect(await repo.getOrder(held)).toMatchObject({ status: 'accepted', timeline: { inactiveKitchenHold: true } });
    expect(await repo.getOrder(rescheduled)).toMatchObject({ status: 'accepted', timeline: { fireAt } });
    expect(await repo.listEvents(held)).toEqual([]);
    expect(await repo.listEvents(rescheduled)).toEqual([]);
  });
  it('counts one completion and settles once when two passes see the same order', async () => {
    const repo = getRepo();
    const now = Date.now();
    const id = await insertAccepted('dd-concurrent-sweeps', now - 2 * H);
    const settle = vi.spyOn(cloverSettlement, 'settleInClover');

    const counts = await Promise.all([autoCompleteOldOrders(now), autoCompleteOldOrders(now)]);

    expect(counts.sort()).toEqual([0, 1]);
    expect((await repo.listEvents(id)).filter((event) => event.type === 'auto_completed')).toHaveLength(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });
  it('passes no stale completion to Clover after a cancellation during event recording', async () => {
    const repo = getRepo();
    const now = Date.now();
    const id = await insertAccepted('dd-cancel-before-settlement', now - 2 * H);
    const addEvent = repo.addEvent.bind(repo);
    vi.spyOn(repo, 'addEvent').mockImplementationOnce(async (...args) => {
      await addEvent(...args);
      await applyExternalStatus('doordash', 'dd-cancel-before-settlement', 'cancelled', { event: 'order.cancel' });
    });
    const settle = vi.spyOn(cloverSettlement, 'settleInClover');

    expect(await autoCompleteOldOrders(now)).toBe(1);
    expect(await repo.getOrder(id)).toMatchObject({ status: 'cancelled' });
    expect(settle.mock.calls.map(([o]) => o?.status)).toEqual(['cancelled']);
  });
});

describe('platform events that arrive before (or during) the order itself', () => {
  beforeEach(() => { process.env.FOODHUB_FORCE_MEMORY = 'true'; (globalThis as any).__foodhubMem = undefined; delete process.env.CLOVER_MERCHANT_ID; delete process.env.CLOVER_ACCESS_TOKEN; });
  it('a cancel for an unknown order waits, then cancels the order on arrival without accepting it', async () => {
    expect(await applyExternalStatus('doordash', 'dd-early', 'cancelled', { event: 'order.cancel' })).toBeNull();
    expect((await readPending('doordash', 'dd-early'))?.status?.platformState).toBe('cancelled');
    const out = await processIncomingOrder(incoming('dd-early'));
    expect(out.order.status).toBe('cancelled');
    expect(out.accept).toBeUndefined();
    expect(await readPending('doordash', 'dd-early')).toBeNull(); // consumed
    const events = await getRepo().listEvents(out.order.id);
    expect(events.map((e) => e.type)).toContain('platform_status');
    expect(events.map((e) => e.type)).not.toContain('pos_injected');
  });
  it('a cancel that lands while the order is being processed is applied directly and marked consumed', async () => {
    const out = await processIncomingOrder(incoming('dd-late'));
    expect(out.order.status).not.toBe('cancelled');
    const after = await applyExternalStatus('doordash', 'dd-late', 'cancelled', { event: 'order.cancel' });
    expect(after?.status).toBe('cancelled');
  });
});

describe('deferred webhook work never fails silently', () => {
  beforeEach(() => { process.env.FOODHUB_FORCE_MEMORY = 'true'; (globalThis as any).__foodhubMem = undefined; });
  it('keeps the payload as an unparsed job and logs a failed activity entry', async () => {
    await recordBackgroundFailure('order doordash:dd-x', new Error('Clover timed out'), { channel: 'doordash', body: { id: 'dd-x' }, reference: 'dd-x', kind: 'order' });
    const repo = getRepo();
    const job = (await repo.listJobs(10)).find((j) => j.kind === 'webhook_unparsed');
    expect(job?.status).toBe('error');
    expect(job?.reference).toBe('dd-x');
    expect(String((job?.result as any)?.reason)).toMatch(/Clover timed out/);
    const activity = await repo.listActivity({ limit: 10 });
    expect(activity.some((a) => a.action === 'webhook_failed' && a.status === 'failed')).toBe(true);
  });
});

describe('orders from a store nobody mapped (go-live audit)', () => {
  beforeEach(() => { process.env.FOODHUB_FORCE_MEMORY = 'true'; (globalThis as any).__foodhubMem = undefined; delete process.env.CLOVER_MERCHANT_ID; delete process.env.CLOVER_ACCESS_TOKEN; delete process.env.CLOVER_MERCHANT_TOKENS; });
  it('is never accepted automatically: it waits for a person, with the reason on the order', async () => {
    const out = await processIncomingOrder(incoming('dd-unmapped-1'));
    expect(out.accept).toBeUndefined();
    expect(out.order.status).toBe('new');
    const events = (await getRepo().listEvents(out.order.id)).map((e) => e.type);
    expect(events).toContain('unmapped_store');
    expect(events).toContain('needs_attention');
  });
  it('is not dropped into a guessed Clover register when several merchants exist', async () => {
    process.env.CLOVER_MERCHANT_ID = 'M1'; process.env.CLOVER_ACCESS_TOKEN = 't1'; process.env.CLOVER_MERCHANT_TOKENS = JSON.stringify({ M2: 't2' });
    const out = await processIncomingOrder(incoming('dd-unmapped-2'));
    expect(out.pos?.ok).toBe(false);
    expect(out.pos?.skipped).toBe(false);
    expect(String(out.pos?.error)).toMatch(/not mapped/);
    expect(acceptNeedsClover(out.order)).toBe(true);
  });
});
