import { nowIso } from '../config';
import { defaultCloverMerchant } from '../pos/clover';
import { getRepo } from '../repo';
import type { ChannelStore } from '../types';
import { uberNotificationIds } from './uber-notification';
import { isViaClover } from './via-clover';

const UBER_FINISHED_ORDERS = 'uber_finished_orders';
export const UBER_ORDER_DESTINATIONS = 'uber_order_destinations';
export { uberNotificationIds, UBER_ORDER_NOTIFICATION } from './uber-notification';
export const UBER_ROUTE_HOLD = 'Check the original Uber order, store mapping and Clover register before replaying.';
export const UBER_PRINT_ROUTE_HOLD = 'Uber ticket held. Verify the original store, kitchen and Clover register before reprinting.';

type Target = { storeId: string; locationCode: string; brandName: string; merchantId: string | null };

export interface UberOrderRoute {
  orderId: string;
  channelStoreId: string;
  target: Target | null;
  viaClover: boolean;
}

export class UberOrderRouteHold extends Error {
  constructor(reason: string) { super(`${reason} ${UBER_ROUTE_HOLD}`); }
}

async function targetFor(store: ChannelStore | null): Promise<Target | null> {
  return store ? { storeId: store.id, locationCode: store.locationCode, brandName: store.brandName,
    merchantId: store.cloverMerchantId || await defaultCloverMerchant({ requireRead: true }) } : null;
}

export async function readUberOrderRoute(orderId: string): Promise<UberOrderRoute | null> {
  return (await getRepo().getDoc<UberOrderRoute>(UBER_ORDER_DESTINATIONS, orderId))?.data ?? null;
}

// Uber's authenticated FINISHED is final even if another notification returns an older snapshot.
export async function hasUberFinished(orderId: string): Promise<boolean> {
  return Boolean(await getRepo().getDoc(UBER_FINISHED_ORDERS, orderId));
}

export async function rememberUberFinished(orderId: string, channelStoreId: string) {
  await getRepo().insertDocIfNew(UBER_FINISHED_ORDERS, { id: orderId, at: nowIso(), data: { channelStoreId, state: 'FINISHED' } });
}

/** The unique order key outlives an individual notification. Another event for the same order cannot rebind it. */
export async function bindUberOrderRoute(orderId: string, channelStoreId: string, observedStore?: ChannelStore): Promise<UberOrderRoute> {
  const existing = await readUberOrderRoute(orderId);
  if (existing) return existing;
  const repo = getRepo();
  // An earlier binary could accept an order before this feature. A new event ID or the poller must not
  // establish a destination from today's mapping while that pre-upgrade notification is still pending.
  const legacy = await repo.hasUnboundUberNotice(orderId);
  const store = legacy || !channelStoreId ? null : observedStore ?? await repo.findStore('uber_eats', channelStoreId);
  const route = { orderId, channelStoreId, target: await targetFor(store), viaClover: isViaClover('uber_eats') };
  if (await repo.insertDocIfNew(UBER_ORDER_DESTINATIONS, { id: orderId, data: route })) return route;
  const winner = await readUberOrderRoute(orderId);
  if (!winner) throw new Error('Cannot read the saved Uber order destination.');
  return winner;
}

/** Resolve an order notice without a signed store before acknowledging it. A later mapping cannot stand in for it. */
export async function receiveUberOrderRoute(body: unknown): Promise<UberOrderRoute | null> {
  const ids = uberNotificationIds(body);
  if (!ids?.orderId) return null;
  if (ids.channelStoreId) return bindUberOrderRoute(ids.orderId, ids.channelStoreId);
  const saved = await readUberOrderRoute(ids.orderId);
  if (saved) return saved;
  if (isViaClover('uber_eats')) return bindUberOrderRoute(ids.orderId, '');
  const { fetchUberOrder } = await import('./uber-eats');
  const details = await fetchUberOrder(ids.orderId);
  const storeId = String(details?.id ?? '') === ids.orderId ? String(details?.store?.id || '') : '';
  const route = await bindUberOrderRoute(ids.orderId, storeId);
  if (storeId && route.channelStoreId === storeId && details.current_state === 'FINISHED') await rememberUberFinished(ids.orderId, storeId);
  return route;
}

/** Checks both identifiers then returns a store with the verified register pinned for the provider request. */
export async function verifyUberOrderRoute(route: UberOrderRoute, orderId: string, channelStoreId: string, store: ChannelStore | null, options: { allowFinished?: boolean } = {}): Promise<ChannelStore | null> {
  if (route.orderId !== orderId || route.channelStoreId !== channelStoreId) throw new UberOrderRouteHold('The Uber order or store identifier differs from the receipt.');
  if (route.viaClover || isViaClover('uber_eats')) throw new UberOrderRouteHold('Uber Eats is linked through Clover.');
  const orig = route.target;
  if (!orig) throw new UberOrderRouteHold('The original Uber store had no verified kitchen mapping.');
  const current = await targetFor(store);
  if (!current || orig.storeId !== current.storeId || orig.locationCode !== current.locationCode || orig.brandName !== current.brandName || orig.merchantId !== current.merchantId) {
    throw new UberOrderRouteHold('The Uber store mapping or Clover register changed.');
  }
  if (!options.allowFinished && await hasUberFinished(orderId)) throw new UberOrderRouteHold('This order was already finished on Uber.');
  return store && orig.merchantId ? { ...store, cloverMerchantId: orig.merchantId } : store;
}
