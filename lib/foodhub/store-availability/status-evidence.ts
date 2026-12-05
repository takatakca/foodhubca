import type { ChannelStore, PlatformState } from '../types';

export const REPORTED_STATES = ['online', 'paused', 'closed', 'deactivated'] as const;
type ReportedState = typeof REPORTED_STATES[number];
export type StoreStatusReport = { source: 'sync' | 'webhook'; at: string };

export interface StoreStatusEvidence {
  state: PlatformState;
  report: StoreStatusReport | null;
  savedState: ReportedState | null;
  detail: string | null;
  readError: boolean;
}

/** Provider observations are saved as complete timestamps. A normalized calendar rollover is not a capture. */
export function storeStatusTime(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const ms = Date.parse(value);
  const date = value.slice(0, 10);
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(ms) && Number.isFinite(day.getTime()) && day.toISOString().startsWith(date) ? ms : null;
}

type StatusStore = Pick<ChannelStore, 'meta'> & Partial<Pick<ChannelStore, 'channel' | 'channelStoreId'>>;

function recordOf(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

function explicitlyReportedNotice(store: StatusStore, state: ReportedState, detail: string | null, capturedAt: number): boolean {
  // Earlier Uber receipts mapped every unrecognized/missing status to paused. OFFLINE and PAUSED are explicit.
  if (store.channel === 'uber_eats' && state === 'paused') return /^(OFFLINE|PAUSED)$/i.test(detail ?? '');
  if (store.channel !== 'skip') return true;

  // The legacy Skip handler inferred online when neither service supplied state. Use the retained signed payload
  // to distinguish that behavior from an explicit service state or the documented newer top-level state.
  const notice = recordOf(store.meta.skipOfflineNotice);
  const id = notice.restaurantID ?? notice.restaurantId;
  if (typeof id !== 'string' && typeof id !== 'number') return false;
  if (store.channelStoreId && String(id) !== store.channelStoreId) return false;
  if (notice.restaurantID !== undefined) {
    const occurredAt = storeStatusTime(notice.happenedAt);
    if (typeof notice.restaurantID !== 'string' || !notice.restaurantID.trim() || occurredAt === null || occurredAt > capturedAt
      || typeof recordOf(notice.reason).code !== 'string' || !String(recordOf(notice.reason).code).trim()) return false;
    return (state === 'online' && notice.status === 'online') || (state === 'paused' && notice.status === 'offline');
  }
  const occurredAt = storeStatusTime(notice.lastChangedTimeStampUtc);
  if (notice.lastChangedTimeStampUtc != null && (occurredAt === null || occurredAt > capturedAt)) return false;
  const delivery = recordOf(notice.delivery).isOffline;
  const collection = recordOf(notice.collection).isOffline;
  if ([delivery, collection].some((value) => value !== undefined && typeof value !== 'boolean')) return false;
  if (state === 'online') return delivery === false || collection === false;
  return state === 'paused' && delivery === true && collection !== false;
}

/** Display evidence only. The local online flag and local action eligibility have a different contract. */
export function storeStatusEvidence(store: StatusStore, now = Date.now()): StoreStatusEvidence {
  const ps = recordOf(store.meta?.platformStatus);
  const savedState = REPORTED_STATES.find((state) => state === ps.state) ?? null;
  const atMs = storeStatusTime(ps.checkedAt);
  const readError = ps.error != null && ps.error !== '';
  const source = ps.source;
  const detail = typeof ps.detail === 'string' && ps.detail.trim() ? ps.detail : null;
  const report: StoreStatusReport | null = savedState && (source === 'sync' || source === 'webhook') && !readError
    && atMs !== null && atMs <= now && typeof ps.checkedAt === 'string'
    && (source !== 'webhook' || explicitlyReportedNotice(store, savedState, detail, atMs))
    ? { source, at: ps.checkedAt } : null;
  return {
    state: report && savedState ? savedState : 'unknown',
    report, savedState,
    detail, readError,
  };
}

/** The provider's deadline or a locally recorded deadline is a plan, not a confirmed reopening. */
export function storePauseDeadline(store: Pick<ChannelStore, 'meta' | 'online' | 'pausedUntil'>, status: StoreStatusEvidence, now = Date.now()): { at: string; source: 'provider' | 'local' } | null {
  if (status.savedState !== 'paused') return null;
  const ps = recordOf(store.meta.platformStatus);
  const capturedAt = storeStatusTime(ps.checkedAt);
  const local = ps.source === 'dashboard' && !status.readError && !store.online && capturedAt !== null && capturedAt <= now;
  const source = status.report ? 'provider' : local ? 'local' : null;
  if (!source) return null;
  const at = source === 'provider' ? ps.until : store.pausedUntil;
  const ms = storeStatusTime(at);
  return typeof at === 'string' && ms !== null && ms > now ? { at, source } : null;
}
