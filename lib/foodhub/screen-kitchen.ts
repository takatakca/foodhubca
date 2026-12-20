// Safety checks for approved store mappings and order dispatch. The reference list is a veto on
// inconsistent routes. It never supplies a destination or writes a store mapping.
import { createHash } from 'node:crypto';
import routeIndex from './option-a-references.json';
import optionA from '../../data/actual/option-a-live-apply-payload.template.json';
import type { PlatformScreen } from './screens';
import type { ChannelStore } from './types';

const idKey = (id: string) => id.trim().toLowerCase();
const register = (store: ChannelStore) => store.cloverMerchantId?.trim().toUpperCase() || '';
const reserved = new Set(['YJ4W50YPJQSQ1', 'RNVTBYMCKXEJ1']);
// Keep provider IDs and merchant labels out of source. These fingerprints only
// veto mismatches. Destinations must still come from the current inventory.
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const references = new Map<string, { locationCode: string; brand: string; label: string }>(Object.entries(routeIndex));
const fixtures = new Map(optionA.mappings.map(row => [idKey(row.channelStoreId), row] as const));
const kitchens = new Set([...references.values()].map(row => row.locationCode));
export const isOptionAKitchen = (code: string) => kitchens.has(code);
const fixture = (key: string) => process.env.NODE_ENV === 'test' ? fixtures.get(key) : undefined;
const knownId = (key: string) => references.has(digest(key)) || !!fixture(key);

export function optionARoute(store: Pick<ChannelStore, 'channel' | 'channelStoreId' | 'brandName'>) {
  if (store.channel !== 'uber_eats') return undefined;
  const key = idKey(store.channelStoreId);
  const row = references.get(digest(key));
  if (!row) return fixture(key);
  // Keep a known but inconsistent row visible to the kitchen-wide conflict check.
  const valid = digest(key + '|brand|' + store.brandName) === row.brand;
  return { locationCode: row.locationCode, brandName: valid ? store.brandName : null };
}

// Check one change at a time so the seven legacy rows can be repaired individually.
// The screen guard below still checks the entire inventory before a real dispatch.
export function blockedOptionAMapping(candidate: Omit<ChannelStore, 'id'>, inventory: ChannelStore[], currentId?: string) {
  const route = optionARoute(candidate);
  if (!route) return false;
  const merchant = candidate.cloverMerchantId?.trim().toUpperCase();
  if (!merchant || reserved.has(merchant) || route.locationCode !== candidate.locationCode
      || route.brandName !== candidate.brandName) return true;
  return inventory.some(store => {
    if (store.id === currentId) return false;
    if (store.channel === candidate.channel && idKey(store.channelStoreId) === idKey(candidate.channelStoreId)) return true;
    const other = register(store);
    return !!other && (other === merchant) !== (store.locationCode === candidate.locationCode);
  });
}

export function matchesOptionALabel(store: ChannelStore, folded: string, fold: (s: string) => string) {
  if (!folded) return false;
  if (fold(store.brandName) === folded) return true;
  const key = idKey(store.channelStoreId);
  const row = references.get(digest(key));
  if (row) return digest(key + '|label|' + folded) === row.label;
  const test = fixture(key);
  return !!test && fold(test.platformStoreName) === folded;
}

/** Use the same inventory read for selection and register comparison. Re-evaluated before dispatch. */
export function blockedScreenKitchen(screen: PlatformScreen, selected: ChannelStore[], inventory: ChannelStore[]) {
  // Neither a wildcard assignment nor the default register is safe in either production kitchen.
  // DoorDash and Skip have their own IDs. Never infer them from the Uber reference list.
  if (screen.platform !== 'ubereats') {
    if (!kitchens.has(screen.locationCode)) return false;
    const assigned = new Set(screen.storeIds ?? []);
    if (!assigned.size || assigned.size !== selected.length || assigned.size !== screen.storeIds?.length) return true;
    const merchant = register(selected[0]);
    if (!merchant || reserved.has(merchant)) return true;
    for (const store of selected) {
      if (store.channel !== screen.platform || store.locationCode !== screen.locationCode ||
          !store.channelStoreId.trim() || !assigned.delete(store.channelStoreId) || register(store) !== merchant) return true;
    }
    return inventory.some(store => !!register(store) && (register(store) === merchant) !== (store.locationCode === screen.locationCode));
  }
  const ids = new Set(screen.storeIds ?? []);
  const applies = kitchens.has(screen.locationCode) || selected.some(optionARoute)
    || [...ids].some(id => knownId(idKey(id)));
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
