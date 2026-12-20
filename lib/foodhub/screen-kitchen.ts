// Safety checks for automatic screen capture only. The reference list is a veto on
// inconsistent routes. It never supplies a destination or writes a store mapping.
import optionA from '../../data/actual/option-a-live-apply-payload.template.json';
import type { PlatformScreen } from './screens';
import type { ChannelStore } from './types';

const idKey = (id: string) => id.trim().toLowerCase();
const register = (store: ChannelStore) => store.cloverMerchantId?.trim().toUpperCase() || '';
const reserved = new Set(['YJ4W50YPJQSQ1', 'RNVTBYMCKXEJ1']);
const routes = new Map(optionA.mappings.map(row => [idKey(row.channelStoreId), row] as const));
const kitchens = new Set(optionA.mappings.map(row => row.locationCode));

export function optionARoute(store: ChannelStore) {
  return store.channel === 'uber_eats' ? routes.get(idKey(store.channelStoreId)) : undefined;
}

/** Use the same inventory read for selection and register comparison. Re-evaluated before dispatch. */
export function blockedScreenKitchen(screen: PlatformScreen, selected: ChannelStore[], inventory: ChannelStore[]) {
  if (screen.platform !== 'ubereats') return false;
  const ids = new Set(screen.storeIds ?? []);
  const applies = kitchens.has(screen.locationCode) || selected.some(optionARoute)
    || [...ids].some(id => routes.has(idKey(id)));
  if (!applies) return false;
  // Manual entry permits an empty list to mean the entire kitchen. Automatic routing here
  // needs every assigned ID accounted for, including absent or newly moved stores.
  if (!ids.size || ids.size !== selected.length || !kitchens.has(screen.locationCode)) return true;
  const merchant = register(selected[0]);
  if (!merchant || reserved.has(merchant)) return true;
  for (const store of selected) {
    const expected = optionARoute(store);
    if (!expected || expected.locationCode !== screen.locationCode || store.locationCode !== screen.locationCode
      || expected.brandName !== store.brandName || !ids.has(store.channelStoreId) || register(store) !== merchant) return true;
    ids.delete(store.channelStoreId);
  }
  if (ids.size) return true;
  // Detect a duplicate provider ID, a split kitchen, or a register reused by another kitchen,
  // even if the conflicting row belongs to another screen.
  const seen = new Set<string>();
  for (const store of inventory) {
    const key = register(store);
    if (key && key === merchant && store.locationCode !== screen.locationCode) return true;
    if (key && store.locationCode === screen.locationCode && key !== merchant) return true;
    const expected = optionARoute(store);
    if (!expected) continue;
    if (store.locationCode === screen.locationCode && expected.locationCode !== screen.locationCode) return true;
    if (expected.locationCode !== screen.locationCode) continue;
    const id = idKey(store.channelStoreId);
    if (seen.has(id) || store.locationCode !== expected.locationCode || store.brandName !== expected.brandName || key !== merchant) return true;
    seen.add(id);
  }
  return false;
}
