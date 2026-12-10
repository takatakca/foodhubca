// Direct JET orders name a restaurant by posLocationId. Keep its first kitchen and register with the signed delivery.
import { createHash } from 'node:crypto';
import type { InboxEntry } from './inbox';
import { defaultCloverMerchant } from './pos/clover';
import { getRepo, type Doc } from './repo';
import { getSkipBackupReceipt, skipBackupReceiptId } from './skip-cancel-receipt';
import { isSkipRouteForStore, type ChannelStore, type NormalizedOrder, type StoredOrder, type SkipOrderRoute } from './types';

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
  return route === null || isSkipRouteForStore(route, order.channelStoreId);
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

/** Both authentic notifications may race while a listing is moving. The first insert owns the route for both. */
export async function firstSkipIntakeRoute(order: Pick<NormalizedOrder, 'externalOrderId' | 'channelStoreId'>, kind: 'ordinary' | 'backup') {
  const repo = getRepo();
  const collection = 'skip_intake_routes';
  const id = skipBackupReceiptId(order);
  type Binding = { route: SkipOrderRoute | null };
  const read = async () => {
    const doc = await repo.getDoc<Binding>(collection, id);
    if (doc && doc.data.route !== null && !isSkipRouteForStore(doc.data.route, order.channelStoreId)) throw new SkipOrderRouteChanged();
    return doc;
  };
  const previous = await repo.findOrder('skip', order.externalOrderId);
  if (previous && kind === 'ordinary' && previous.channelStoreId !== order.channelStoreId) throw new SkipOrderRouteChanged();
  const bound = await read();
  if (bound) return bound.data.route;
  let route: SkipOrderRoute | null;
  if (previous) {
    route = previous.channelStoreId === order.channelStoreId ? previous.timeline?.skipOrderRoute ?? null : null;
  } else {
    const other = kind === 'backup' ? await getSkipOrderReceipt(order.externalOrderId) : await getSkipBackupReceipt(order);
    if (other) route = isSkipRouteForStore(other.skipRoute, order.channelStoreId) ? other.skipRoute : null;
    else if (kind === 'backup' && await getLegacySkipReceipt(order.externalOrderId)) route = null;
    else route = await readSkipRoute(await repo.findStore('skip', order.channelStoreId));
  }
  if (await repo.insertDocIfNew<Binding>(collection, { id, data: { route } })) return route;
  const winner = await read();
  if (!winner) throw new SkipOrderRouteChanged();
  return winner.data.route;
}

type FallbackOrigin = { skipRoute?: SkipOrderRoute | null; receivedAt?: string };

function agreesWithSavedOrder(route: SkipOrderRoute, saved: StoredOrder) {
  const original = saved.timeline?.skipOrderRoute;
  return route.locationCode === saved.locationCode && route.brandName === saved.brandName
    && (!original || original.storeId === route.storeId)
    && [original?.merchantId, saved.timeline?.posMerchantId].every(id => !id || !route.merchantId || id === route.merchantId);
}

/** Legacy notifications can be linked to an earlier order or ordinary receipt, never to a later store assignment. */
export async function skipFallbackDestination(order: Pick<NormalizedOrder, 'externalOrderId' | 'channelStoreId'>, origin?: FallbackOrigin) {
  const saved = await getRepo().findOrder('skip', order.externalOrderId);
  const route = origin?.skipRoute;
  const observedBy = (at: string) => !origin?.receivedAt || Date.parse(at) <= Date.parse(origin.receivedAt);
  if (saved) {
    if (!isDirectSkip(saved) || saved.channelStoreId !== order.channelStoreId || !saved.locationCode) return null;
    if (route) return agreesWithSavedOrder(route, saved) ? route : null;
    // An old order is evidence of its own kitchen. A later order does not retroactively identify this fallback.
    if (observedBy(saved.createdAt)) return saved;
  }
  if (route !== undefined) return route;
  const ordinary = await getSkipOrderReceipt(order.externalOrderId);
  if (ordinary?.skipRoute && observedBy(ordinary.receivedAt) && ordinary.body.channelStoreId === order.channelStoreId) {
    if (saved && !agreesWithSavedOrder(ordinary.skipRoute, saved)) return null;
    return ordinary.skipRoute;
  }
  return null;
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
