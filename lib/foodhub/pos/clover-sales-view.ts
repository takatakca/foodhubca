import type { SyncReport } from '../sync';
import type { ChannelStore } from '../types';

type Row = SyncReport['clover'][number];
type Report = Pick<SyncReport, 'at' | 'businessDayStart' | 'clover' | 'cloverConfigured' | 'cloverExpectedMerchantIds' | 'platformErrors'>;
export interface CloverSalesCoverage {
  state: 'excluded' | 'unconfigured' | 'unavailable' | 'partial' | 'stale' | 'complete';
  expected: number | null;
  verified: number;
  asOf: string | null;
}
// Same freshness window as the Watchtower's status-sync observation, not a settlement guarantee.
const FRESH_MS = 15 * 60_000;

export function cloverSalesView(input: {
  sync: Report | null;
  dayStart: number;
  now: number;
  configured: boolean;
  excluded: boolean;
  scope?: string[];
  stores: ReadonlyArray<Pick<ChannelStore, 'locationCode' | 'cloverMerchantId'>>;
  defaultMerchantId?: string;
}): { rows: Row[]; coverage: CloverSalesCoverage; knownFailures: number } {
  const { sync, dayStart, now, configured, excluded, scope, stores, defaultMerchantId } = input;
  // A row is attributable to a kitchen only when its report and current assignments agree.
  const current = new Map<string, Set<string>>();
  for (const store of stores) {
    const id = store.cloverMerchantId || defaultMerchantId;
    if (!id || typeof store.locationCode !== 'string' || !store.locationCode.trim()) continue;
    const locations = current.get(id) ?? new Set<string>();
    locations.add(store.locationCode);
    current.set(id, locations);
  }
  const selected = scope?.length ? new Set(scope) : null;
  const assigned = (row: Row) => {
    const mapped = current.get(row.merchantId);
    const locs = Array.isArray(row.locationCodes) && row.locationCodes.every((l) => typeof l === 'string' && l.trim().length > 0)
      ? new Set(row.locationCodes) : null;
    return Boolean(mapped?.size && locs?.size && locs.size === mapped.size
      && [...mapped].every((l) => locs.has(l) && (!selected || selected.has(l))));
  };
  // Count explicitly failed observations separately from eligible financial rows. A stale,
  // duplicated or currently unconfigured read is not evidence that its recorded failure vanished.
  // Restricted users see only failures whose complete assignments are proven to be in scope.
  const knownFailures = excluded || !Array.isArray(sync?.clover) ? 0
    : sync.clover.filter((row) => row?.ok === false && (!selected || assigned(row))).length;
  const empty = (state: CloverSalesCoverage['state']) => ({ rows: [], coverage: { state, expected: null, verified: 0, asOf: null }, knownFailures });
  if (excluded) return empty('excluded');
  if (!configured) return empty('unconfigured');
  const at = sync ? Date.parse(sync.at) : NaN;
  if (!sync || !Number.isFinite(at) || at < dayStart || at > now + 60_000 || Date.parse(sync.businessDayStart) !== dayStart || !Array.isArray(sync.clover)) {
    return empty('unavailable');
  }
  const relevant = new Set([...current.entries()].filter(([, locs]) => !selected || [...locs].some((l) => selected.has(l))).map(([id]) => id));
  const ids = sync.cloverExpectedMerchantIds;
  const inventory = Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === 'string' && id.length > 0) && new Set(ids).size === ids.length
    ? new Set(ids) : null;
  const expectedIds = inventory && [...relevant].every((id) => inventory.has(id)) ? (selected ? relevant : inventory) : null;
  const eligible: Row[] = [];
  let rejected = false;
  const counts = new Map<string, number>();
  for (const row of sync.clover) {
    if (row && typeof row.merchantId === 'string') counts.set(row.merchantId, (counts.get(row.merchantId) ?? 0) + 1);
  }
  for (const row of sync.clover) {
    if (!row || typeof row.merchantId !== 'string' || !row.merchantId) {
      if (!selected) rejected = true;
      continue;
    }
    if (selected && !relevant.has(row.merchantId)) continue;
    if (!assigned(row) || counts.get(row.merchantId) !== 1 || (inventory && !inventory.has(row.merchantId)) || typeof row.ok !== 'boolean'
      || (row.ok && (!Number.isFinite(row.net) || !Number.isFinite(row.payments)))) {
      rejected = true;
      continue;
    }
    eligible.push(row);
  }
  const verified = eligible.filter((row) => row.ok).length;
  const fresh = now - at <= FRESH_MS;
  const complete = Boolean(configured && sync.cloverConfigured && (selected || !sync.platformErrors?.clover) && expectedIds?.size
    && !rejected && eligible.length === expectedIds.size && verified === expectedIds.size
    && eligible.every((row) => expectedIds.has(row.merchantId)));
  const state: CloverSalesCoverage['state'] = verified === 0 ? 'unavailable' : !fresh ? 'stale' : complete ? 'complete' : 'partial';
  return { rows: eligible, coverage: { state, expected: expectedIds?.size ?? null, verified, asOf: new Date(at).toISOString() }, knownFailures };
}
