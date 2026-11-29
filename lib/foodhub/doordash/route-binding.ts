import crypto from 'node:crypto';
import type { ChannelStore, NormalizedOrder } from '../types';

export function isDirectDoorDashOrder(order: Pick<NormalizedOrder, 'channel' | 'viaHub' | 'viaPos'>): boolean {
  return order.channel === 'doordash' && !order.viaHub && !order.viaPos;
}

/** Keep the saved binding format stable for orders already in flight. */
export function doorDashRouteFingerprint(store: ChannelStore, effectiveRegister: string | null): string {
  return crypto.createHash('sha256').update(JSON.stringify([
    store.id, store.channelStoreId, store.brandName, store.locationCode, store.cloverMerchantId || null, effectiveRegister || null,
  ])).digest('hex');
}
