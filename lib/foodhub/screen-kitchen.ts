// Safety checks for approved store mappings and order dispatch. The reference list is a veto on
// inconsistent routes. It never supplies a destination or writes a store mapping.
import { createHash } from 'node:crypto';
import routeIndex from './option-a-references.json';
import optionA from '../../data/actual/option-a-live-apply-payload.template.json';
import type { PlatformScreen } from './screens';
import type { ChannelStore } from './types';

const idKey = (id: string) => id.trim().toLowerCase();
const register = (store: ChannelStore) => store.cloverMerchantId?.trim().toUpperCase() || '';
// The 16 verified Uber identities share the owner's NDG fulfillment counter.
// The source addresses in the reference index are provider metadata only.
const LIVE_KITCHEN = 'NDG_6284';
const LIVE_REGISTER = 'YJ4W50YPJQSQ1';
const reserved = new Set([LIVE_REGISTER, 'RNVTBYMCKXEJ1']);
// Keep provider IDs and merchant labels out of source. These fingerprints only
// veto mismatches. Destinations must still come from the current inventory.
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const references = new Map<string, { locationCode: string; brand: string; label: string }>(Object.entries(routeIndex));
const fixtures = new Map(optionA.mappings.map(row => [idKey(row.channelStoreId), row] as const));
const kitchens = new Set<string>([...references.values()].map(row => row.locationCode));
export const isOptionAKitchen = (code: string) => code === LIVE_KITCHEN || kitchens.has(code);
export const isCounterScreen = (id: string) => /^s(?:01|02|09|10|15|16)$/.test(id);
const fixture = (key: string) => process.env.NODE_ENV === 'test' ? fixtures.get(key) : undefined;
const knownId = (key: string) => references.has(digest(key)) || !!fixture(key);
const liveUber = (store: Pick<ChannelStore, 'channel' | 'channelStoreId'>) =>
  store.channel === 'uber_eats' && references.has(digest(idKey(store.channelStoreId)));
const liveInventory = (inventory: ChannelStore[]) =>
  inventory.some(store => liveUber(store) || register(store) === LIVE_REGISTER);
const wrongRegister = (merchant: string, live: boolean) =>
  live ? merchant !== LIVE_REGISTER : !merchant || reserved.has(merchant);

// DoorDash and Skip never inherit an Uber ID. The live kitchen requires a
// separate explicit mapping for each of their confirmed provider stores.
export function singleCounterMapping(channel: string, location: string, merchant: string | null | undefined, inventory: ChannelStore[]) {
  return (channel === 'doordash' || channel === 'skip') && location === LIVE_KITCHEN
    && (merchant?.trim().toUpperCase() === LIVE_REGISTER || liveInventory(inventory));
}

export function optionARoute(store: Pick<ChannelStore, 'channel' | 'channelStoreId' | 'brandName'>) {
  if (store.channel !== 'uber_eats') return undefined;
  const key = idKey(store.channelStoreId);
  const row = references.get(digest(key));
  if (!row) return fixture(key);
  // Keep a known but inconsistent row visible to the kitchen-wide conflict check.
  const valid = digest(key + '|brand|' + store.brandName) === row.brand;
  return { locationCode: LIVE_KITCHEN, brandName: valid ? store.brandName : null };
}

// Validate one mapping per write so existing rows can be repaired individually.
// The screen guard below still checks the entire inventory before a real dispatch.
export function blockedOptionAMapping(candidate: Omit<ChannelStore, 'id'>, inventory: ChannelStore[], currentId?: string) {
  const route = optionARoute(candidate);
  const counter = singleCounterMapping(candidate.channel, candidate.locationCode, candidate.cloverMerchantId, inventory);
  if (!route && !counter) return false;
  const live = counter || liveUber(candidate);
  const supplied = candidate.cloverMerchantId?.trim() || '';
  const merchant = live ? supplied : supplied.toUpperCase();
  if (wrongRegister(merchant, live) || !candidate.channelStoreId.trim()) return true;
  if (route && (route.locationCode !== candidate.locationCode || route.brandName !== candidate.brandName)) return true;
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
  // A stale kitchen on a rollout screen must not opt it out of the single-counter rule.
  const counterScreen = isCounterScreen(screen.id);
  if (counterScreen && screen.locationCode !== LIVE_KITCHEN && liveInventory(inventory)) return true;
  // Preserve unrelated stores and isolated fixtures. The numbered production
  // slots fail closed even before their first mapping has been staged.
  const live = screen.locationCode === LIVE_KITCHEN &&
    (counterScreen || liveInventory(inventory) || selected.some(liveUber));
  // DoorDash and Skip have their own IDs. Never infer them from the Uber reference list.
  if (screen.platform !== 'ubereats') {
    if (!live && !kitchens.has(screen.locationCode)) return false;
    const assigned = new Set(screen.storeIds ?? []);
    if (!assigned.size || assigned.size !== selected.length || assigned.size !== screen.storeIds?.length) return true;
    const merchant = live ? selected[0].cloverMerchantId?.trim() || '' : register(selected[0]);
    if (wrongRegister(merchant, live)) return true;
    for (const store of selected) {
      if (store.channel !== screen.platform || store.locationCode !== screen.locationCode ||
          !store.channelStoreId.trim() || !assigned.delete(store.channelStoreId) || register(store) !== merchant || (live && store.cloverMerchantId !== LIVE_REGISTER)) return true;
    }
    return inventory.some(store => !!register(store) && (register(store) === merchant) !== (store.locationCode === screen.locationCode));
  }
  const ids = new Set(screen.storeIds ?? []);
  const applies = live || kitchens.has(screen.locationCode) || selected.some(optionARoute)
    || [...ids].some(id => knownId(idKey(id)));
  if (!applies) return false;
  // Manual entry permits an empty list to mean the entire kitchen. Automatic routing here
  // needs every assigned ID accounted for, including absent or newly moved stores.
  if (!ids.size || ids.size !== selected.length || ids.size !== screen.storeIds?.length || !isOptionAKitchen(screen.locationCode)) return true;
  const merchant = register(selected[0]);
  if (wrongRegister(merchant, live)) return true;
  for (const store of selected) {
    const expected = optionARoute(store);
    if (!expected || expected.locationCode !== screen.locationCode || store.locationCode !== screen.locationCode
      || expected.brandName !== store.brandName || !ids.has(store.channelStoreId) || register(store) !== merchant || (live && store.cloverMerchantId !== LIVE_REGISTER)) return true;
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
