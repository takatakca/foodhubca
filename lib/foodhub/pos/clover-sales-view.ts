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
}): { rows: Row[]; coverage: CloverSalesCoverage } {
  const { sync, dayStart, now, configured, excluded, scope, stores, defaultMerchantId } = input;
  const empty = (state: CloverSalesCoverage['state']) => ({ rows: [], coverage: { state, expected: null, verified: 0, asOf: null } });
  if (excluded) return empty('excluded');
  if (!configured) return empty('unconfigured');
  const at = sync ? Date.parse(sync.at) : NaN;
  if (!sync || !Number.isFinite(at) || at < dayStart || at > now + 60_000 || Date.parse(sync.businessDayStart) !== dayStart || !Array.isArray(sync.clover)) {
    return empty('unavailable');
  }

  // The persisted report is a historical observation. A scoped user may see a merchant only if
  // BOTH its current assignments and the report's assignments match and are entirely authorized.
  const current = new Map<string, Set<string>>();
  for (const store of stores) {
    const id = store.cloverMerchantId || defaultMerchantId;
    if (!id) continue;
    const locations = current.get(id) ?? new Set<string>();
    locations.add(store.locationCode);
    current.set(id, locations);
  }
  const selected = scope?.length ? new Set(scope) : null;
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
    const mapped = current.get(row.merchantId);
    if (selected && !relevant.has(row.merchantId)) continue;
    const locs = Array.isArray(row.locationCodes) && row.locationCodes.every((l) => typeof l === 'string' && l.length > 0)
      ? new Set(row.locationCodes) : null;
    const matches = Boolean(locs && mapped?.size && locs.size === mapped.size && [...mapped].every((l) => locs.has(l)));
    const inScope = !selected || Boolean(mapped?.size && [...mapped].every((l) => selected.has(l)) && locs?.size && [...locs].every((l) => selected.has(l)));
    if (!matches || !inScope || counts.get(row.merchantId) !== 1 || (inventory && !inventory.has(row.merchantId)) || typeof row.ok !== 'boolean'
      || (row.ok && (!Number.isFinite(row.net) || !Number.isFinite(row.payments)))) {
      rejected = true;
      continue;
    }
    eligible.push(row);
  }
  const verified = eligible.filter((row) => row.ok).length;
  const fresh = now - at <= FRESH_MS;
  const complete = Boolean(configured && sync.cloverConfigured && !sync.platformErrors?.clover && expectedIds?.size
    && !rejected && eligible.length === expectedIds.size && verified === expectedIds.size
    && eligible.every((row) => expectedIds.has(row.merchantId)));
  const state: CloverSalesCoverage['state'] = verified === 0 ? 'unavailable' : !fresh ? 'stale' : complete ? 'complete' : 'partial';
  return { rows: eligible, coverage: { state, expected: expectedIds?.size ?? null, verified, asOf: new Date(at).toISOString() } };
}
