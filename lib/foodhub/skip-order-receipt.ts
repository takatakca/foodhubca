// Direct JET orders name a restaurant by posLocationId. Keep its first kitchen and register with the signed delivery.
import { createHash } from 'node:crypto';
import type { InboxEntry } from './inbox';
import { defaultCloverMerchant } from './pos/clover';
import { getRepo, type Doc } from './repo';
import type { ChannelStore, NormalizedOrder, SkipOrderRoute } from './types';

export const SKIP_ORDER_INBOX = 'skip_order_inbox';
export const SKIP_ORDER_PREFIX = 'skip-order:';
export const skipOrderReceiptId = (reference: string) => SKIP_ORDER_PREFIX + createHash('sha256').update(reference).digest('hex');
export const SKIP_ROUTE_CHANGED = 'The original Skip restaurant, kitchen or Clover register cannot be confirmed. Check the Skip tablet and the original mapping before replaying this order.';
export const SKIP_LEGACY_ROUTE = 'This earlier Skip order has no recorded intake route. Check the original restaurant, register and Skip tablet before handling it.';
export const SKIP_CLOVER_INTAKE_HOLD = 'Skip orders routed through Clover are read from Clover. Check the original register and Skip tablet before handling this direct delivery.';
export class SkipOrderRouteChanged extends Error {
  constructor(reason = SKIP_ROUTE_CHANGED) { super(reason); }
}

export interface SkipOrderReceipt extends InboxEntry {
  kind: 'skip_order';
  reference: string;
  body: NormalizedOrder;
  skipRoute: SkipOrderRoute | null;
}

export function isDirectSkip(order: Pick<NormalizedOrder, 'channel' | 'viaHub' | 'viaPos'> | null | undefined) {
  return order?.channel === 'skip' && !order.viaHub && !order.viaPos;
}

export function matchesSkipOrderReceipt(doc: Doc<InboxEntry>, id = doc.id): doc is Doc<SkipOrderReceipt> {
  const e = doc.data;
  const order = e?.body as NormalizedOrder | undefined;
  if (!e || doc.id !== id || e.id !== id || e.kind !== 'skip_order' || e.channel !== 'skip' || !e.reference ||
      id !== skipOrderReceiptId(e.reference) || e.reference !== order?.externalOrderId || !isDirectSkip(order) ||
      e.status !== doc.key || !['received', 'processing', 'done', 'failed', 'refused'].includes(e.status)) return false;
  const route = e.skipRoute;
  return route === null || Boolean(route && route.storeId && route.brandName && route.locationCode &&
    route.channelStoreId === order.channelStoreId && (route.merchantId === null || typeof route.merchantId === 'string'));
}

export async function getSkipOrderReceipt(reference: string): Promise<SkipOrderReceipt | null> {
  const id = skipOrderReceiptId(reference);
  const doc = await getRepo().getDoc<InboxEntry>(SKIP_ORDER_INBOX, id);
  if (!doc) return null;
  if (!matchesSkipOrderReceipt(doc, id)) throw new SkipOrderRouteChanged();
  return doc.data;
}

/** Earlier releases used a UUID and truncated the searchable reference; compare the full normalized ID as well. */
export async function getLegacySkipReceipt(reference: string): Promise<InboxEntry | null> {
  const docs = await getRepo().listDocs<InboxEntry>('webhook_inbox', { reference: reference.slice(0, 200), keys: ['received', 'processing', 'failed', 'done'] });
  return docs.find(({ data }) => {
    const order = data.body as NormalizedOrder | null;
    return data.channel === 'skip' && data.kind === 'order' && isDirectSkip(order) && order?.externalOrderId === reference;
  })?.data ?? null;
}

export async function readSkipRoute(store: ChannelStore | null): Promise<SkipOrderRoute | null> {
  if (!store?.id || !store.brandName || !store.locationCode || !store.channelStoreId) return null;
  return { storeId: store.id, channelStoreId: store.channelStoreId, locationCode: store.locationCode,
    brandName: store.brandName, merchantId: store.cloverMerchantId || await defaultCloverMerchant() };
}

/** Pass the verified register explicitly to the POS call, including when it was supplied by the default. */
export async function verifiedSkipStore(store: ChannelStore | null, expected: SkipOrderRoute | null): Promise<ChannelStore | null> {
  const now = await readSkipRoute(store);
  if (!now && !expected) return null;
  if (!store || !now || !expected || now.storeId !== expected.storeId || now.channelStoreId !== expected.channelStoreId ||
      now.locationCode !== expected.locationCode || now.brandName !== expected.brandName || now.merchantId !== expected.merchantId) {
    throw new SkipOrderRouteChanged();
  }
  return { ...store, cloverMerchantId: expected.merchantId };
}
