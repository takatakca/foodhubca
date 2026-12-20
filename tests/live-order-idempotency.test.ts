// Exercise the real in-memory repository and outbound dispatch with no provider traffic.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cloverSendingClaimKey, processIncomingOrder, resendToClover } from '../lib/foodhub/pipeline';
import { cloverOrderTitle } from '../lib/foodhub/pos/clover-order';
import { getRepo } from '../lib/foodhub/repo';
import type { NormalizedOrder } from '../lib/foodhub/types';

const merchant = 'FIXTUREMID01';
const incoming = (): NormalizedOrder => ({
  channel: 'uber_eats', marketplace: 'uber_eats', channelStoreId: 'fixture-shop', externalOrderId: 'fixture-order',
  displayId: 'T101', fulfillment: 'delivery', placedAt: new Date().toISOString(), currency: 'CAD', subtotal: 10,
  tax: 1.5, deliveryFee: 0, tip: 0, discount: 0, total: 11.5, raw: {},
  lines: [{ name: 'Item', quantity: 1, unitPrice: 10, total: 10, modifiers: [] }],
});
let writes: number;
let onWrite: (() => Promise<void>) | undefined;
let lookup: () => Response;
beforeEach(async () => {
  for (const [name, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_POS_INJECTION: 'on', FOODHUB_RETRY_TIMER: 'off', FOODHUB_MEV: 'off',
    FOODHUB_CLOVER_RECORD_PAYMENT: 'off', FOODHUB_CLOVER_AUTOPRINT: 'off', LIVE_CONNECTORS_GLOBAL_ENABLED: 'false',
    CLOVER_BASE_URL: 'https://api.clover.test', CLOVER_MERCHANT_ID: merchant, CLOVER_ACCESS_TOKEN: 'test-only',
    CLOVER_MERCHANT_TOKENS: '', CLOVER_CLIENT_ID: '', FOODHUB_VIA_CLOVER: '',
  })) vi.stubEnv(name, value);
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubGlobal('__foodhubCloverSending', undefined);
  writes = 0;
  onWrite = undefined;
  lookup = () => Response.json({ elements: [] });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.clover.test') throw new Error('External requests disabled');
    if (url.pathname.endsWith('/atomic_order/orders')) {
      writes++;
      await onWrite?.();
      return Response.json({ id: 'NEW', total: 1150 });
    }
    if (url.pathname.endsWith('/orders')) return lookup();
    if (url.pathname.endsWith('/order_types')) return Response.json({ elements: [{ id: 'T', label: 'Online Order Delivery' }] });
    return Response.json({}, { status: 404 });
  }));
  await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'fixture-shop', brandName: 'Fixture',
    locationCode: 'FIXTURE', cloverMerchantId: merchant, autoAccept: false, online: true, meta: {} });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function saved() {
  return (await getRepo().insertOrderIfNew({ ...incoming(), locationCode: 'FIXTURE', brandName: 'Fixture' })).order;
}

it('holds the shared send claim during the first POST, through receipt persistence', async () => {
  let seen = false;
  onWrite = async () => {
    const [row] = await getRepo().listOrders();
    seen = Boolean(await getRepo().getKv(cloverSendingClaimKey(row.id)));
  };
  const result = await processIncomingOrder(incoming());
  expect(writes).toBe(1);
  expect(seen).toBe(true);
  expect(await getRepo().getKv(cloverSendingClaimKey(result.order.id))).toBeNull();
});

it('keeps a successor claim when an old attempt finishes late', async () => {
  const order = await saved();
  const key = cloverSendingClaimKey(order.id);
  const next = { at: new Date().toISOString(), owner: 'another-worker' };
  onWrite = () => getRepo().setKv(key, next);
  await resendToClover(order);
  expect(writes).toBe(1);
  expect(await getRepo().getKv(key)).toEqual(next);
});

it('does not clear another worker or send when the shared claim cannot be acquired', async () => {
  const order = await saved();
  const key = cloverSendingClaimKey(order.id);
  const other = { at: new Date().toISOString(), owner: 'peer' };
  await getRepo().setKv(key, other);
  vi.spyOn(getRepo(), 'claimKv').mockRejectedValueOnce(new Error('connection unavailable'));
  const result = await resendToClover(order);
  expect(writes).toBe(0);
  expect(result.pos.ok).toBe(false);
  expect(await getRepo().getKv(key)).toEqual(other);
});

it('replaces an expired claim only if it is still the exact observed claim', async () => {
  const order = await saved();
  const repo = getRepo();
  const key = cloverSendingClaimKey(order.id);
  const other = { at: new Date().toISOString(), owner: 'peer' };
  await repo.setKv(key, { at: new Date(Date.now() - 660000).toISOString() });
  const read = repo.getKv.bind(repo);
  vi.spyOn(repo, 'getKv').mockImplementationOnce(async <T>(name: string) => {
    const before = await read<T>(name);
    await repo.setKv(key, other);
    return before;
  });
  await resendToClover(order);
  expect(writes).toBe(0);
  expect(await read(key)).toEqual(other);
});

it.each(['cancelled', 'received'] as const)('does not dispatch a stale retry when the live order is %s', async state => {
  const order = await saved();
  await getRepo().updateOrder(order.id, state === 'cancelled' ? { status: 'cancelled' } : { posOrderId: 'ALREADY' });
  await resendToClover(order, { manual: true });
  expect(writes).toBe(0);
});

it.each(['outage', 'malformed', 'ambiguous', 'truncated'] as const)('holds an uncertain retry on %s lookup until a receipt is proved', async problem => {
  const order = await saved();
  const receipt = { id: 'ORIGINAL', title: cloverOrderTitle(order), total: 1150 };
  await getRepo().updateOrder(order.id, { posError: 'Clover network error: timed out' });
  lookup = () => {
    if (problem === 'outage') return Response.json({}, { status: 503 });
    if (problem === 'malformed') return Response.json({});
    if (problem === 'ambiguous') return Response.json({ elements: [receipt, { ...receipt, id: 'OTHER' }] });
    return Response.json({ elements: Array.from({ length: 100 }, (_, i) => ({ id: String(i), title: 'Unrelated' })) });
  };
  const held = await resendToClover(order);
  expect(writes).toBe(0);
  expect(held.pos).toMatchObject({ ok: false, uncertain: true });
  expect(held.order.posOrderId).toBeFalsy();
  expect((await getRepo().listEvents(order.id)).some(event => event.type === 'needs_attention')).toBe(true);
  lookup = () => Response.json({ elements: [receipt] });
  expect((await resendToClover(order)).pos).toMatchObject({ ok: true, adopted: true, posOrderId: receipt.id });
  expect(writes).toBe(0);
});

it('reconciles an expired send even if the worker crashed before saving any error or receipt', async () => {
  const order = await saved();
  await getRepo().setKv(cloverSendingClaimKey(order.id), { at: new Date(Date.now() - 660000).toISOString(), owner: 'lost-worker' });
  lookup = () => Response.json({ elements: [{ id: 'ORIGINAL', title: cloverOrderTitle(order), total: 1150 }] });
  const next = await resendToClover(order);
  expect(writes).toBe(0);
  expect(next.pos).toMatchObject({ ok: true, adopted: true, posOrderId: 'ORIGINAL' });
});

it('a manual retry cannot bypass an inconclusive lookup after a crashed sender', async () => {
  const order = await saved();
  await getRepo().setKv(cloverSendingClaimKey(order.id), { at: new Date(Date.now() - 660000).toISOString() });
  lookup = () => Response.json({}, { status: 503 });
  const first = await resendToClover(order);
  expect(first.pos).toMatchObject({ ok: false, uncertain: true });
  expect((await getRepo().getOrder(order.id))?.timeline?.posRetry?.uncertain).toBe(true);
  const manual = await resendToClover(order, { manual: true });
  expect(manual.pos).toMatchObject({ ok: false, uncertain: true });
  expect(writes).toBe(0);
});

it.each(['initial throw', 'initial null', 'retry throw', 'retry null'] as const)('holds a confirmed but unlinked receipt after %s', async failure => {
  const repo = getRepo();
  const prior = failure.startsWith('retry') ? await saved() : null;
  onWrite = async () => {
    if (writes !== 1) return;
    vi.spyOn(repo, 'patchOrder').mockImplementationOnce(async () => {
      if (failure.endsWith('throw')) throw new Error('Receipt write unavailable');
      return null;
    });
  };
  const first = await (prior ? resendToClover(prior) : processIncomingOrder(incoming())).catch(() => null);
  const [order] = await repo.listOrders();
  const key = cloverSendingClaimKey(order.id);
  const held = await repo.getKv<Record<string, unknown>>(key);
  expect(order.posOrderId).toBeFalsy();
  expect(first?.pos?.ok).toBeFalsy();
  await resendToClover(order, { manual: true });
  expect(writes).toBe(1);
  expect(held).toMatchObject({ awaitingReceipt: true, receipt: { posOrderId: 'NEW', merchantId: merchant } });
  expect((await repo.listEvents(order.id)).some(event => event.type === 'needs_attention')).toBe(true);
  await repo.setKv(key, { ...held, at: new Date(Date.now() - 660000).toISOString() });
  await resendToClover(order, { manual: true });
  expect(writes).toBe(1);
});

it('retains the pre-POST guard when receipt storage and the fallback hold are both unavailable', async () => {
  const repo = getRepo();
  const order = await saved();
  const key = cloverSendingClaimKey(order.id);
  onWrite = async () => {
    if (writes !== 1) return;
    vi.spyOn(repo, 'patchOrder').mockRejectedValueOnce(new Error('Receipt storage unavailable'));
    vi.spyOn(repo, 'replaceKvIf').mockRejectedValueOnce(new Error('Hold storage unavailable'));
  };
  await resendToClover(order).catch(() => null);
  const held = await repo.getKv<Record<string, unknown>>(key);
  expect(held).toMatchObject({ awaitingReceipt: true });
  await repo.setKv(key, { ...held, at: new Date(Date.now() - 660000).toISOString() });
  await resendToClover(order, { manual: true });
  expect(writes).toBe(1);
});
