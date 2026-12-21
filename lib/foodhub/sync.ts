import { GUARD_REASON } from './store-availability/common';
// TAKATAK Food Hub — automatic sync engine.
//
// Every run (dashboard auto-trigger every 2 min, Vercel cron, or "Sync now"):
//   1. Re-opens stores whose timed pause has ended.
//   2. Reads the LIVE status of every mapped store from its platform
//      (Uber Eats store status, DoorDash store_details). Skip and Too Good To Go
//      push their status to us by webhook, so their last pushed state is kept.
//   3. Reads today's in-store sales from every Clover merchant (payments since local
//      midnight, minus refunds, excluding delivery orders Food Hub injected).
//   4. Saves one report the Command Center reads.
// Read-only status checks never change anything on a platform.
import { fetchDoorDashStoreStatus } from './adapters/doordash';
import { isRelayStore } from './adapters/relay';
import { fetchUberStoreStatus } from './adapters/uber-eats';
import { recoverMissedUberOrders } from './adapters/uber-events';
import { nowIso } from './config';
import { logActivity } from './activity';
import { CHANNEL_LABELS } from './config';
import { pollCloverInventory } from './clover-sync';
import { settleInClover } from './clover-settle';
import { dailyReconciliation } from './recon/automation';
import { runAutopilot } from './autopilot';
import { runDuePublishes } from './menu/schedule';
import { fireDueScheduled } from './scheduling';
import { applyHolidayClosures, reenableExpiredItems, reopenExpiredPauses } from './ops';
import { sendDueReports } from './reports';
import { cloverReadiness, cloverSalesSince, allCloverMerchants, knownCloverMerchants, type CloverSales } from './pos/clover';
import { importCloverPlatformOrders } from './pos/clover-platform-orders';
import { importCloverWebsiteOrders } from './pos/clover-website-orders';
import { tickExtraBrandBilling } from './pos/clover-extra-brands';
import { runOrderRecovery } from './recovery';
import { getRepo } from './repo';
import { isScreenCapture } from './screen-capture-binding';
import { claimSync, finishSync, renewSync } from './sync-claim';
import { startOfLocalDayMs } from './time';
import { runWatch, type WatchReport } from './watch/engine';
import type { ChannelKey, ChannelStore, PlatformState, PlatformStatus, StoredOrder } from './types';

export interface StoreSyncRow {
  storeId: string;
  channel: ChannelStore['channel'];
  brandName: string;
  locationCode: string;
  channelStoreId: string;
  polled: boolean;
  ok: boolean;
  state: PlatformState;
  detail?: string;
  error?: string;
  changed: boolean;
}

export interface SyncReport {
  at: string;
  durationMs: number;
  trigger: string;
  businessDayStart: string;
  reopened: number;
  /** Uber orders found waiting on Uber (created-orders) that no webhook brought, then processed. */
  uberMissed?: { recovered: number; error?: string };
  /** Orders accepted/ready/dispatched for longer than FOODHUB_AUTO_COMPLETE_MIN (default 90) and closed automatically. */
  autoCompleted: number;
  /** Timed 86s that ended and were switched back on. */
  itemsReenabled: number;
  /** Skip stores taken offline for a closed holiday. */
  holidayClosures: number;
  /** Scheduled menu publishes that ran. */
  scheduledPublishes: number;
  /** Scheduled report emails sent. */
  reportsSent: number;
  /** Scheduled (advance) orders whose kitchen ticket went out this run. */
  scheduledFired: number;
  /** Clover inventory sync: items switched off / back on everywhere because of Clover, price changes seen. */
  cloverInventory: { turnedOff: number; turnedOn: number; priceChanges: number; errors: string[] };
  /** Once a day: reconciliation cases opened / closed. */
  recon: { opened: number; closed: number } | null;
  stores: StoreSyncRow[];
  clover: Array<CloverSales & { locationCodes: string[]; platformOrders?: number; platformOrdersError?: string; websiteOrders?: number; websiteOrdersPending?: true; websiteOrdersError?: string }>;
  cloverConfigured: boolean;
  /** Merchant IDs enumerated for this run; omitted when the OAuth merchant registry could not be read. */
  cloverExpectedMerchantIds?: string[];
  /** Per-platform problems of this run (a platform that stopped answering, Clover sales failures…). Partial reports are still saved. */
  platformErrors?: Partial<Record<ChannelKey | 'clover', string>>;
  /** Watchtower run that followed the sync. */
  watch?: WatchReport | null;
}

const LAST_KEY = 'sync:last';
const LOCK_KEY = '__foodhubSyncRunning';
/** Status reads are cheap: a platform that does not answer in this time is treated as unreadable, not waited for. */
const STATUS_READ_TIMEOUT_MS = 5_000;
const MAX_CONSECUTIVE_TIMEOUTS = 3;

function minIntervalMs() {
  return Math.max(10, Number(process.env.FOODHUB_SYNC_MIN_INTERVAL_S) || 60) * 1000;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)} s`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export async function lastSyncReport(): Promise<SyncReport | null> {
  return getRepo().getKv<SyncReport>(LAST_KEY);
}

/** When the last sync ran and how many Clover merchants did not answer it — all /api/health needs. */
export const SYNC_AT_KEY = 'sync:at';
export interface SyncAt { at: string; cloverDown: number }

// Sales can succeed while either order import fails. Count affected merchants once,
// including those missing from an incomplete batch. A registry failure is a warning
// even if every merchant in the fallback list answered successfully.
function cloverFailures(report: Pick<SyncReport, 'clover' | 'cloverExpectedMerchantIds' | 'platformErrors'>) {
  const rows = report.clover ?? [];
  const incomplete = new Set(report.cloverExpectedMerchantIds ?? []);
  for (const row of rows) if (row.ok) incomplete.delete(row.merchantId);
  for (const row of rows) {
    if (!row.ok || row.platformOrdersError || row.websiteOrdersError) incomplete.add(row.merchantId);
  }
  return Math.max(incomplete.size, report.platformErrors?.clover ? 1 : 0);
}

export async function lastSyncAt(): Promise<SyncAt | null> {
  const tiny = await getRepo().getKv<SyncAt>(SYNC_AT_KEY);
  if (tiny?.at) return tiny;
  // Until the first sync after an upgrade writes sync:at.
  const full = await lastSyncReport();
  return full ? { at: full.at, cloverDown: cloverFailures(full) } : null;
}

async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

type Fetched = { ok: boolean; state: PlatformState; detail?: string; until?: string | null; error?: string };

// Providers may echo a generic pause and Uber sends the guard deadline with whole-second precision.
function agreesWithGuardPause(store: ChannelStore, fetched: Fetched): boolean {
  if (fetched.state !== 'paused') return false;
  if (fetched.until) {
    const precision = store.channel === 'uber_eats' ? 1000 : 1;
    if (Math.floor(Date.parse(fetched.until) / precision) !== Math.floor(Date.parse(store.pausedUntil ?? '') / precision)) return false;
  }
  const detail = fetched.detail?.trim().toLowerCase();
  const guard = GUARD_REASON.toLowerCase();
  if (!detail || detail === guard) return true;
  return store.channel === 'uber_eats' ? detail === 'paused' || detail === 'offline'
    : detail === 'operational_issues' || detail === `operational_issues — ${guard}`;
}

/** Polls one store; `timedOut` reports back so the caller can stop hammering a platform that stopped answering. */
async function pollStore(store: ChannelStore, opts: { skipReason?: string; timedOut?: (v: boolean) => void; onUberScopeRefused?: (reason: string) => void } = {}): Promise<StoreSyncRow> {
  const base = { storeId: store.id, channel: store.channel, brandName: store.brandName, locationCode: store.locationCode, channelStoreId: store.channelStoreId };
  const previous = (store.meta?.platformStatus ?? null) as PlatformStatus | null;
  let fetched: Fetched | null = null;
  // Relay-mapped stores ("relay:<id>") are not platform API stores: their status is never read from the platform.
  const polled = (store.channel === 'uber_eats' || store.channel === 'doordash') && !isRelayStore(store);
  if (polled && opts.skipReason) {
    return { ...base, polled: true, ok: false, state: previous?.state ?? 'unknown', detail: previous?.detail, error: opts.skipReason, changed: false };
  }
  if (polled) {
    const read = store.channel === 'uber_eats'
      ? fetchUberStoreStatus(store.channelStoreId).then((result) => {
        if (result.oauthScopeRefused && result.error) opts.onUberScopeRefused?.(result.error);
        return result;
      })
      : fetchDoorDashStoreStatus(store.channelStoreId);
    try {
      fetched = await withTimeout(read, STATUS_READ_TIMEOUT_MS, `${CHANNEL_LABELS[store.channel]} status read`);
      opts.timedOut?.(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      opts.timedOut?.(/timed out/.test(msg));
      fetched = { ok: false, state: 'unknown', error: msg };
    }
  }

  if (!fetched) {
    // Pushed by webhook (Skip offline notification) or set by us; keep the last known state.
    const state: PlatformState = previous?.state ?? (store.online ? 'online' : 'paused');
    return { ...base, polled: false, ok: true, state, detail: previous?.detail, changed: false };
  }

  const guardPause = store.meta?.tabletGuardPause !== null && previous?.detail === GUARD_REASON
    && previous.state === 'paused' && !store.online && !!store.pausedUntil && store.lastStatusSource === 'foodhub';
  if ((!fetched.ok || guardPause) && fetched.state === 'unknown') {
    // Keep the last good state but record the error so the dashboard can flag it.
    const error = fetched.error || 'The provider did not report the current state.';
    const source = guardPause ? 'dashboard' : 'sync';
    const status: PlatformStatus = { ...previous, state: previous?.state ?? 'unknown', checkedAt: nowIso(), source, error };
    await getRepo().updateStore(store.id, { meta: { ...store.meta, platformStatus: status } }, store);
    return { ...base, polled: true, ok: false, state: status.state, detail: status.detail, error, changed: false };
  }

  const guardReplaced = guardPause && !agreesWithGuardPause(store, fetched);
  const keepDashboard = previous && previous.state === fetched.state
    && (guardPause ? !guardReplaced : previous.source === 'dashboard');
  const status: PlatformStatus = keepDashboard
    ? { ...previous, source: 'dashboard', checkedAt: nowIso(), error: fetched.ok ? undefined : fetched.error }
    : { state: fetched.state, detail: fetched.detail, until: fetched.until ?? null, checkedAt: nowIso(), source: 'sync', error: fetched.ok ? undefined : fetched.error };
  const patch: Partial<ChannelStore> = { meta: { ...store.meta, platformStatus: status } };
  if (guardReplaced) {
    patch.meta = { ...patch.meta, tabletGuardPause: null };
    patch.pausedUntil = null;
    patch.lastStatusSource = `${store.channel}:platform`;
  }
  // The platform is the source of truth for whether the store takes orders.
  if (fetched.state === 'online' && !store.online) { patch.online = true; patch.pausedUntil = null; patch.lastStatusSource = `${store.channel}:platform`; }
  if ((fetched.state === 'paused' || fetched.state === 'deactivated') && store.online) {
    patch.online = false;
    patch.pausedUntil = fetched.state === 'paused' ? fetched.until ?? null : null;
    patch.lastStatusSource = `${store.channel}:platform`;
  }
  const saved = await getRepo().updateStore(store.id, patch, store);
  const changed = Boolean(saved) && previous?.state !== fetched.state;
  if (changed && previous) {
    await logActivity({ actor: CHANNEL_LABELS[store.channel], source: 'platform', kind: 'store_status', action: `platform_${fetched.state}`, status: fetched.state === 'online' ? 'success' : 'info',
      channel: store.channel, brandName: store.brandName, locationCode: store.locationCode, storeId: store.id,
      summary: `${store.brandName} · ${store.locationCode} on ${CHANNEL_LABELS[store.channel]} is now ${fetched.state}${fetched.detail ? ` (${fetched.detail})` : ''}`, detail: { from: previous.state, to: fetched.state } });
  }
  return { ...base, polled: true, ok: fetched.ok, state: fetched.state, detail: fetched.detail, error: fetched.error, changed };
}

/** When the kitchen was expected to be done with an order: the later of arrival, fire time and ready target. */
export function autoCompleteBaseMs(o: Pick<StoredOrder, 'createdAt' | 'timeline'>): number {
  const created = new Date(o.createdAt).getTime();
  const expected = Date.parse(o.timeline?.fireAt ?? o.timeline?.readyTarget ?? o.createdAt);
  return Math.max(created, Number.isFinite(expected) ? expected : created);
}

/** Keeps "Orders to handle" clean: in-kitchen/ready orders older than the threshold are closed (logged). */
export async function autoCompleteOldOrders(now = Date.now()): Promise<number> {
  const minutes = Number(process.env.FOODHUB_AUTO_COMPLETE_MIN ?? 90);
  if (!(minutes > 0)) return 0;
  const repo = getRepo();
  // A timer cannot confirm a dispatch. Automatic capture requires a receipt even
  // when the worker stopped before persisting an error. Manual entry stays separate.
  const eligible = (order: StoredOrder) => {
    if (!order.posOrderId?.trim() && (isScreenCapture(order) || (order.posError && !order.viaPos))) return false;
    const age = now - autoCompleteBaseMs(order);
    return age > minutes * 60_000 && age < 48 * 3600_000;
  };
  const stale = (await repo.listOrders({ statuses: ['accepted', 'ready', 'dispatched'], limit: 1000, excludeCloverOperatorTests: true }))
    .filter(eligible);
  let completed = 0;
  for (const order of stale) {
    // The repository re-evaluates the predicate on each optimistic retry.
    const done = await repo.patchOrder(order.id, { completedAt: order.timeline?.completedAt ?? new Date(now).toISOString() },
      { status: 'completed' }, current => current.status === order.status && eligible(current));
    if (!done) continue;
    completed++;
    await repo.addEvent(order.id, 'auto_completed', { afterMinutes: minutes });
    await settleInClover(done);
  }
  return completed;
}

export async function runSync(opts: { trigger?: string; force?: boolean } = {}): Promise<{ ran: boolean; reason?: string; report: SyncReport | null }> {
  const repo = getRepo();
  const last = await lastSyncReport();
  // Timer ticks include startup. A second host must respect the last successful run,
  // even when invoked by a caller that previously forced every tick.
  // With no internal timer the authenticated cron endpoint is the scheduler. It must
  // still process due tickets and closures after an unrelated dashboard sync.
  const cron = opts.trigger === 'cron';
  const limited = !opts.force || opts.trigger === 'timer' || opts.trigger === 'dashboard-auto'
    || (cron && Number(process.env.FOODHUB_INTERNAL_SYNC_MIN) > 0);
  const recent = (report: SyncReport | null) => report && (limited || (cron && report.trigger === 'timer'))
    && Date.now() - Date.parse(report.at) < minIntervalMs();
  if (last && recent(last)) {
    return { ran: false, reason: `Last sync ${Math.round((Date.now() - Date.parse(last.at)) / 1000)} s ago`, report: last };
  }
  const g = globalThis as unknown as Record<string, boolean>;
  if (g[LOCK_KEY]) return { ran: false, reason: 'A sync is already running', report: last };
  const claimed = await claimSync(repo);
  if (!claimed) return { ran: false, reason: 'A sync is already running (another instance)', report: last };
  let mine = claimed;
  g[LOCK_KEY] = true;
  const started = Date.now();
  const platformErrors: NonNullable<SyncReport['platformErrors']> = {};
  try {
    // Another server could have finished between the first read and our successful claim.
    if (limited || cron) {
      const current = await lastSyncReport();
      if (recent(current)) return { ran: false, reason: 'Another instance just finished a sync', report: current };
    }
    // Orders first: due Clover retries and webhooks that were saved but not processed or failed — Uber's included, while
    // the 11.5-minute accept window is still open (recovery.ts → inbox.ts).
    await runOrderRecovery({ trigger: `sync:${opts.trigger || 'manual'}` }).catch(() => null);
    // …and orders still waiting on Uber that no webhook ever announced (stores where Food Hub is the order manager).
    const uberMissed = await recoverMissedUberOrders().catch((e) => ({ recovered: 0, error: e instanceof Error ? e.message : String(e) }));
    mine = await renewSync(repo, mine);
    const reopened = await reopenExpiredPauses().catch(() => []);
    const autoCompleted = await autoCompleteOldOrders().catch(() => 0);
    const itemsReenabled = await reenableExpiredItems().catch(() => 0);
    const holidayClosures = await applyHolidayClosures().catch(() => 0);
    const scheduledPublishes = await runDuePublishes().catch(() => 0);
    const reportsSent = await sendDueReports().catch(() => 0);
    mine = await renewSync(repo, mine);
    const scheduledFired = await fireDueScheduled().catch(() => 0);
    const inv = await pollCloverInventory().catch((e) => ({ turnedOff: 0, turnedOn: 0, priceChanges: 0, errors: [String(e?.message ?? e)] }));
    const recon = await dailyReconciliation().catch(() => null);
    // Settings → Autopilot: remembers what the housekeeping above did, then runs the new automations that are switched
    // on (all OFF by default: with every switch off it only reads its switches).
    await runAutopilot({ sync: { reopened: reopened.length, itemsReenabled, scheduledPublishes, autoCompleted, holidayClosures, recon, cloverInventory: inv } }).catch(() => null);
    // Clover extra-brand billing (off unless FOODHUB_CLOVER_METERED_ENABLED=true; at most once an hour).
    await tickExtraBrandBilling().catch((e) => console.error('[foodhub] extra-brand billing failed', e instanceof Error ? e.message : e));
    mine = await renewSync(repo, mine);
    const stores = await repo.listStores();
    const dayStart = startOfLocalDayMs();
    const todays = await repo.listOrders({ since: new Date(dayStart).toISOString(), limit: 2000 });
    const injected = new Set(todays.map((o) => o.posOrderId).filter(Boolean) as string[]);
    const storeMerchantIds = stores.map((s) => s.cloverMerchantId);
    const expectedMerchants = await allCloverMerchants(storeMerchantIds, { strict: true }).catch(() => null);
    // Discovery can outlast the lease. Check ownership before starting any store polls or order imports.
    mine = await renewSync(repo, mine);
    // Preserve the prior best-effort sync of known merchants, but do not certify complete recovery on a registry failure.
    const merchants = expectedMerchants ?? knownCloverMerchants(storeMerchantIds);
    if (expectedMerchants === null) platformErrors.clover = 'Clover merchant registry unavailable. Sync coverage is incomplete.';

    // Each platform polls with its own pool, so one platform that hangs never starves the others; after
    // MAX_CONSECUTIVE_TIMEOUTS in a row the rest of that platform is skipped for this run (reported, not hidden).
    const errorRow = (s: ChannelStore, e: unknown): StoreSyncRow => ({
      storeId: s.id, channel: s.channel, brandName: s.brandName, locationCode: s.locationCode, channelStoreId: s.channelStoreId,
      polled: true, ok: false, state: 'unknown' as PlatformState, error: e instanceof Error ? e.message : String(e), changed: false,
    });
    const pollPlatform = async (channel: ChannelKey) => {
      let streak = 0;
      let uberScopeRefusal: string | undefined;
      const rows = await pool(stores.filter((s) => s.channel === channel), 4, (s) => {
        const skipReason = uberScopeRefusal ?? (streak >= MAX_CONSECUTIVE_TIMEOUTS ? `${CHANNEL_LABELS[channel]} stopped answering (${streak} status reads timed out) — skipped for this run` : undefined);
        if (skipReason) platformErrors[channel] = skipReason;
        return pollStore(s, {
          skipReason,
          timedOut: (t) => { streak = t ? streak + 1 : 0; },
          onUberScopeRefused: (reason) => { uberScopeRefusal ??= reason; },
        }).catch((e) => errorRow(s, e));
      });
      // A late reply can still stop queued reads. Only report what was observed before this group finished.
      if (uberScopeRefusal) platformErrors[channel] = uberScopeRefusal;
      return rows;
    };
    const groups: Array<[string, Promise<StoreSyncRow[]>]> = [
      ['uber_eats', pollPlatform('uber_eats')],
      ['doordash', pollPlatform('doordash')],
      ['push-only', pool(stores.filter((s) => s.channel !== 'uber_eats' && s.channel !== 'doordash'), 8, (s) => pollStore(s).catch((e) => errorRow(s, e)))],
    ];
    const cloverRun = pool(merchants, 3, async (mid) => {
      // Delivery orders that reached Clover through Clover's own platform integration: added to Food Hub
      // (read-only) and kept out of the in-store sales.
      const viaClover = await importCloverPlatformOrders(mid).catch((e) => ({ imported: 0, posOrderIds: [] as string[], error: String(e?.message ?? e) }));
      // Website orders taken by Clover Online Ordering: mirrored on the kitchen screen (Clover keeps control). They are
      // the restaurant's own Clover sales, so they stay in the in-store total.
      const website = await importCloverWebsiteOrders(mid).catch((e) => ({ imported: 0, pending: undefined, error: String(e?.message ?? e) }));
      const excluded = new Set([...injected, ...viaClover.posOrderIds]);
      // Token lookup can reject before cloverSalesSince reaches its own error handler.
      // Settle just this merchant so other workers finish before the shared lease is released.
      const sales = await cloverSalesSince(mid, dayStart, excluded).catch((): CloverSales => ({
        merchantId: mid, ok: false, gross: 0, tips: 0, tax: 0, refunds: 0, net: 0, payments: 0,
        error: 'Clover sales read failed.',
      }));
      const locationCodes = [...new Set(stores.filter((s) => (s.cloverMerchantId || process.env.CLOVER_MERCHANT_ID) === mid).map((s) => s.locationCode))];
      return {
        ...sales, locationCodes, platformOrders: viaClover.imported,
        ...(viaClover.error ? { platformOrdersError: viaClover.error } : {}),
        websiteOrders: website.imported,
        ...(website.pending ? { websiteOrdersPending: website.pending } : {}),
        ...(website.error ? { websiteOrdersError: website.error } : {}),
      };
    });
    const settled = await Promise.allSettled([...groups.map(([, p]) => p), cloverRun]);
    const storeRows: StoreSyncRow[] = [];
    groups.forEach(([name, _p], i) => {
      const r = settled[i];
      if (r.status === 'fulfilled') storeRows.push(...(r.value as StoreSyncRow[]));
      else platformErrors[name as ChannelKey] = r.reason instanceof Error ? r.reason.message : String(r.reason);
    });
    const cloverRes = settled[groups.length];
    const clover: SyncReport['clover'] = cloverRes.status === 'fulfilled' ? (cloverRes.value as SyncReport['clover']) : [];
    if (cloverRes.status === 'rejected') platformErrors.clover = 'Clover sync did not finish.';
    if (clover.some(row => row.platformOrdersError || row.websiteOrdersError)) {
      platformErrors.clover ??= 'Clover order import incomplete. Verify platform and website receipts.';
    }
    storeRows.sort((a, b) => (a.brandName + a.locationCode + a.channel).localeCompare(b.brandName + b.locationCode + b.channel));

    const report: SyncReport = {
      at: nowIso(),
      durationMs: Date.now() - started,
      trigger: opts.trigger || 'manual',
      businessDayStart: new Date(dayStart).toISOString(),
      reopened: reopened.length,
      uberMissed,
      autoCompleted,
      itemsReenabled,
      holidayClosures,
      scheduledPublishes,
      reportsSent,
      scheduledFired,
      cloverInventory: { turnedOff: inv.turnedOff, turnedOn: inv.turnedOn, priceChanges: inv.priceChanges, errors: inv.errors },
      recon,
      stores: storeRows,
      clover,
      cloverConfigured: cloverReadiness().configured,
      ...(expectedMerchants !== null ? { cloverExpectedMerchantIds: expectedMerchants } : {}),
      ...(Object.keys(platformErrors).length ? { platformErrors } : {}),
    };
    mine = await renewSync(repo, mine);
    await repo.setKv(LAST_KEY, report);
    // /api/health reads only this tiny key (the full report holds every store row and Clover's sales).
    await repo.setKv(SYNC_AT_KEY, { at: report.at, cloverDown: cloverFailures(report) } satisfies SyncAt).catch(() => undefined);
    // The Watchtower looks at the fresh statuses right away (tablets, late orders, stores…).
    report.watch = await runWatch({ trigger: `sync:${report.trigger}`, force: true }).catch(() => null);
    return { ran: true, report };
  } finally {
    g[LOCK_KEY] = false;
    await finishSync(repo, mine).catch(() => console.warn('[foodhub] sync lock release failed, waiting for expiry'));
  }
}
