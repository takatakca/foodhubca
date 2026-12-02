import crypto from 'node:crypto';
import { cloverExpected, readDefaultCloverMerchant } from '../pos/clover';
import { getRepo } from '../repo';
import type { ChannelStore, NormalizedOrder, StoredOrder } from '../types';

export const DOORDASH_ORDER_INBOX = 'doordash_order_inbox';
export const receiptPrefix = 'dd-order:';

export function doorDashOrderReceiptId(externalOrderId: string): string {
  return receiptPrefix + crypto.createHash('sha256').update(externalOrderId).digest('hex');
}

export interface DoorDashTarget {
  storeId: string;
  brandName: string;
  locationCode: string;
  configuredMerchant: string | null;
  merchant: string | null;
  foodHubOnly: boolean;
}
export interface DoorDashOrderRoute {
  orderId: string;
  channelStoreId: string;
  target: DoorDashTarget | null;
  ambiguous: boolean;
}

export const DOORDASH_PRINT_ROUTE_HOLD = 'DoorDash ticket held. Verify the original store, kitchen and Clover register before reprinting.';

export class DoorDashRouteHold extends Error {
  constructor() {
    super('DoorDash order held. Verify the original store, kitchen and Clover register in DoorDash before replaying this receipt.');
  }
}

export async function readDoorDashRoute(order: Pick<NormalizedOrder, 'externalOrderId' | 'channelStoreId'>) {
  // DoorDash's merchant-supplied ID is an exact key. Provider aliases, archived names and similar kitchens are not routing evidence.
  const stores = order.channelStoreId ? await getRepo().listStores('doordash', order.channelStoreId) : [];
  const store = stores.length === 1 ? stores[0] : null;
  const fallback = store && !store.cloverMerchantId ? await readDefaultCloverMerchant() : null;
  const merchant = store?.cloverMerchantId || fallback?.merchant || null;
  const target: DoorDashTarget | null = store ? {
    storeId: store.id, brandName: store.brandName, locationCode: store.locationCode,
    configuredMerchant: store.cloverMerchantId || null,
    merchant, foodHubOnly: !merchant && !fallback?.ambiguous && !cloverExpected(),
  } : null;
  const route: DoorDashOrderRoute = { orderId: order.externalOrderId, channelStoreId: order.channelStoreId, target, ambiguous: stores.length > 1 };
  return { route, store };
}

export function completeDoorDashTarget(target: DoorDashTarget | null): target is DoorDashTarget & ({ merchant: string } | { foodHubOnly: true }) {
  return Boolean(target?.storeId && target.brandName && target.locationCode && (target.merchant || target.foodHubOnly === true));
}

export async function verifiedDoorDashStore(order: NormalizedOrder, expected: DoorDashOrderRoute): Promise<ChannelStore> {
  if (order.channel !== 'doordash' || order.viaHub || order.viaPos || expected.orderId !== order.externalOrderId
    || expected.channelStoreId !== order.channelStoreId || expected.ambiguous || !completeDoorDashTarget(expected.target)) throw new DoorDashRouteHold();
  const { route, store } = await readDoorDashRoute(order);
  const seen = route.target;
  if (!store || !seen || seen.storeId !== expected.target.storeId || seen.locationCode !== expected.target.locationCode
    || seen.brandName !== expected.target.brandName || seen.configuredMerchant !== expected.target.configuredMerchant
    || seen.merchant !== expected.target.merchant || seen.foodHubOnly !== expected.target.foodHubOnly) throw new DoorDashRouteHold();
  // Pin a resolved default too: injection, order type and ticket must not resolve a different default after verification.
  return { ...store, cloverMerchantId: expected.target.merchant };
}

/** The receipt stays the authority after a failed send and when a scheduled ticket fires. */
export async function storedDoorDashRouteMatches(order: StoredOrder): Promise<boolean> {
  const expected = order.doorDashOrderRoute;
  if (!expected) return true;
  if (order.locationCode !== expected.target?.locationCode || order.brandName !== expected.target?.brandName
    || (order.timeline?.posMerchantId && order.timeline.posMerchantId !== expected.target?.merchant)) return false;
  try {
    await verifiedDoorDashStore(order, expected);
    return true;
  } catch (error) {
    if (error instanceof DoorDashRouteHold) return false;
    throw error;
  }
}
