import type { CloverSalesCoverage } from './pos/clover-sales-view';
import type { SyncReport, StoreSyncRow } from './sync';
import type { ChannelStore } from './types';

type StoreIdentity = Pick<ChannelStore, 'id' | 'channel' | 'brandName' | 'locationCode' | 'channelStoreId'>;
type ReadState = 'complete' | 'partial' | 'stale' | 'unavailable';

// Only explicit failed observations are counted. Coverage is separate: zero known failures
// does not mean every expected read ran or succeeded. Never use a financial subtotal's
// eligible rows to count operational failures.
export function syncReadSummary(input: {
  sync: SyncReport | null;
  stores: readonly StoreIdentity[];
  selection: boolean;
  now: number;
  cloverErrors: number;
  cloverReadState: CloverSalesCoverage['state'];
}) {
  const { sync, stores, selection, now, cloverErrors, cloverReadState } = input;
  if (!sync) return null;
  const current = new Map(stores.map((s) => [s.id, s]));
  const rows = Array.isArray(sync.stores) ? sync.stores.filter((r): r is StoreSyncRow => Boolean(r && typeof r.storeId === 'string' && typeof r.ok === 'boolean' && typeof r.polled === 'boolean')) : [];
  const matches = rows.filter((r) => {
    const s = current.get(r.storeId);
    return s && s.locationCode === r.locationCode && s.channel === r.channel
      && s.brandName === r.brandName && s.channelStoreId === r.channelStoreId;
  });
  const visible = selection ? matches : rows;
  const storeErrors = visible.filter((r) => r.ok === false).length;
  const at = Date.parse(sync.at);
  const validTime = Number.isFinite(at) && at <= now + 60_000;
  const unique = new Set(matches.map((r) => r.storeId));
  const complete = stores.length > 0 && unique.size === current.size && matches.length === unique.size
    && (selection || (Array.isArray(sync.stores) && matches.length === sync.stores.length
      && !Object.keys(sync.platformErrors ?? {}).some((k) => k !== 'clover')));
  const storeReadState: ReadState = !validTime || matches.length === 0 ? 'unavailable'
    : now - at > 15 * 60_000 ? 'stale' : complete ? 'complete' : 'partial';
  return {
    at: sync.at,
    trigger: selection ? null : sync.trigger,
    durationMs: selection ? null : sync.durationMs,
    scope: selection ? 'selection' as const : 'global' as const,
    polled: visible.filter((r) => r.polled).length,
    errors: storeErrors + cloverErrors,
    storeErrors,
    cloverErrors,
    storeReadState,
    cloverReadState,
  };
}

// The full sync report includes group-wide operational and financial fields. A scoped
// caller must use the scoped Command Center instead of the raw report. Preserve the
// established full report contract for users explicitly allowed every location.
export function syncReportForLocations(report: SyncReport | null, locations: readonly string[], fixedScope = false) {
  return locations.length || fixedScope ? { report: null, reportScope: 'selection' as const } : { report };
}
