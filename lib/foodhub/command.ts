// TAKATAK Command Center — everything on one screen.
// Pure aggregation over what Food Hub already stores (orders, stores, jobs) plus the
// last sync report (platform store states + Clover in-store sales). No platform calls here,
// so the screen can refresh every few seconds without touching any API limits.
import rawLocations from '../../data/actual/locations.json';
import { CHANNEL_KEYS, getAdapter } from './adapters';
import { groupDoorDashArchives, ownerSeedStores, type OwnerSeedStore } from './owner-seed';
import { isOwnerTenant } from './tenant';
import { CHANNEL_LABELS, liveConnectorsGloballyEnabled, round2 } from './config';
import { getCatalog } from './catalog';
import { cloverReadiness } from './pos/clover';
import { cloverSalesView } from './pos/clover-sales-view';
import { syncReadSummary } from './sync-summary';
import { allowedActions } from './pipeline';
import { skipHandoffEvidence, skipHandoffInstructions, skipHandoffLabel } from './skip-handoff';
import { listCloverPriceChanges, VERIFY_KEY } from './clover-sync';
import { listCases, RECOVERABLE } from './recon/engine';
import { isWaitingScheduled } from './scheduling';
import { getPrepSettings, DEFAULT_PREP } from './prep';
import { getRepo } from './repo';
import type { CellPresentation } from './scope';
import { storeStatusEvidence } from './store-availability/status-evidence';
import { lastSyncReport, type SyncReport } from './sync';
import { foodhubTimeZone, localDateLabel, localHour, startOfLocalDayMs } from './time';
import type { ChannelKey, ChannelStore, PlatformState, PlatformStatus, StoredOrder } from './types';

export const REQUIRED_CHANNELS: ChannelKey[] = ['uber_eats', 'doordash', 'skip'];

/**
 * The platforms every brand × location must be on. The owner's group: Uber Eats, DoorDash and Skip. Another merchant's
 * instance: only those of the three it actually uses (at least one mapped store), so a platform it never signed up for
 * is never reported as missing.
 */
export function requiredChannels(stores: ReadonlyArray<Pick<ChannelStore, 'channel'>>, env: NodeJS.ProcessEnv = process.env): ChannelKey[] {
  if (isOwnerTenant(env)) return REQUIRED_CHANNELS;
  return REQUIRED_CHANNELS.filter((ch) => stores.some((s) => s.channel === ch));
}

import { deadlineFor, ORDER_DEADLINE_MIN } from './deadline';
export { deadlineFor, ORDER_DEADLINE_MIN };

export type CellState = PlatformState | 'not_synced' | 'missing';

export interface MatrixCell {
  state: CellState;
  source: 'live' | 'screenshot' | 'none';
  stores: number;
  storeIds: string[];
  /** Archived listings of this mapped DoorDash group still awaiting an individual match. */
  historicalListings?: number;
  detail?: string;
  until?: string | null;
  checkedAt?: string;
  /** Display evidence, separate from the operational state used for counts and alerts. */
  presentation?: CellPresentation;
}

export interface MatrixRow {
  brandName: string;
  locationCode: string;
  cells: Record<ChannelKey, MatrixCell>;
  issues: number;
}

export interface Alert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail?: string;
  href?: string;
  at?: string;
  orderId?: string;
}

type SeedStore = OwnerSeedStore;

const LOCATIONS = rawLocations as Array<{ code: string; name: string; address_line_1: string }>;

const STATE_RANK: Record<CellState, number> = { online: 6, closed: 5, paused: 4, not_synced: 3, unknown: 2, deactivated: 1, missing: 0 };
const OPEN: StoredOrder['status'][] = ['new', 'accepted', 'ready', 'dispatched'];
// 'failed' = handed back to the platform (Skip tablet) — still a sale, made from the tablet.
const COUNTED = (o: StoredOrder) => o.status !== 'cancelled';

function storeState(s: ChannelStore): { state: CellState; detail?: string; until?: string | null; checkedAt?: string } {
  const ps = s.meta?.platformStatus as PlatformStatus | undefined;
  if (ps?.state) return { state: ps.state, detail: ps.detail, until: ps.until ?? s.pausedUntil ?? null, checkedAt: ps.checkedAt };
  // Skip / TGTG are push-only and Uber/DoorDash before the first sync: use what we know.
  if (!s.online) return { state: 'paused', until: s.pausedUntil ?? null, detail: 'Paused from TAKATAK' };
  return { state: s.channel === 'uber_eats' || s.channel === 'doordash' ? 'not_synced' : 'online' };
}

function seedState(rows: SeedStore[]): CellState {
  // "Operations suspended" in the DoorDash portal: the store exists but takes no orders until DoorDash lifts it → paused.
  const states = rows.map<CellState>((r) => (r.activation_status === 'deactivated' ? 'deactivated' : r.open_status === 'suspended' ? 'paused' : r.open_status === 'closed' ? 'closed' : r.open_status === 'open' ? 'online' : 'unknown'));
  return states.sort((a, b) => STATE_RANK[b] - STATE_RANK[a])[0] ?? 'missing';
}

function mappingKey(id: string, store: Pick<ChannelStore, 'channel' | 'channelStoreId' | 'brandName' | 'locationCode'>): string {
  return JSON.stringify([id, store.channel, store.channelStoreId, store.brandName, store.locationCode]);
}

function mappedCellPresentation(stores: ChannelStore[], now: number, failedReads: ReadonlyMap<string, number>): CellPresentation {
  const snapshots = stores.map((store): CellPresentation => {
    const { report, savedState, readError } = storeStatusEvidence(store, now);
    const lastReported = report && savedState ? { kind: 'reported' as const, state: savedState, report } : undefined;
    const failedAt = failedReads.get(mappingKey(store.id, store));
    // The sync report is stamped after the poll. An equal-time report does not establish success after the failure.
    if (failedAt !== undefined && (!lastReported || failedAt >= Date.parse(lastReported.report.at))) {
      return { kind: 'unverified', readError: true, lastReported };
    }
    return lastReported ?? { kind: 'unverified', readError };
  });
  const reports = snapshots.filter((cell) => cell.kind === 'reported')
    .sort((a, b) => STATE_RANK[b.state] - STATE_RANK[a.state] || Date.parse(b.report.at) - Date.parse(a.report.at));
  if (reports[0]?.state === 'online') return reports[0];
  const unverified = snapshots.filter((cell) => cell.kind === 'unverified');
  return unverified.find((cell) => cell.readError) ?? unverified[0] ?? reports[0] ?? { kind: 'unverified' };
}

export function buildMatrix(
  stores: ChannelStore[],
  locOrder: string[] = LOCATIONS.map((l) => l.code),
  scope?: string[],
  required: ChannelKey[] = REQUIRED_CHANNELS,
  now = Date.now(),
  sync?: { at: string; stores?: SyncReport['stores'] } | null,
): MatrixRow[] {
  const syncAt = sync ? Date.parse(sync.at) : NaN;
  const failedReads = new Map(Array.isArray(sync?.stores) && syncAt <= now
    ? sync.stores.filter((store) => store.polled && !store.ok).map((store) => [mappingKey(store.storeId, store), syncAt])
    : []);
  // The owner's DoorDash list only on the owner's own instance (never another merchant's brands).
  const SEED_DD = ownerSeedStores();
  const archives = groupDoorDashArchives(SEED_DD);
  const keys = new Map<string, { brandName: string; locationCode: string }>();
  const add = (brandName: string, locationCode: string) => keys.set(`${brandName}|${locationCode}`, { brandName, locationCode });
  for (const s of SEED_DD) if (!scope?.length || scope.includes(s.location_code)) add(s.brand_name, s.location_code);
  for (const s of stores) if (s.channel !== 'tgtg' && (!scope?.length || scope.includes(s.locationCode))) add(s.brandName, s.locationCode);

  const rows: MatrixRow[] = [];
  for (const { brandName, locationCode } of keys.values()) {
    const cells = {} as Record<ChannelKey, MatrixCell>;
    let issues = 0;
    for (const ch of CHANNEL_KEYS) {
      const mapped = stores.filter((s) => s.channel === ch && s.brandName === brandName && s.locationCode === locationCode);
      const archive = ch === 'doordash' ? archives.get(JSON.stringify([brandName, locationCode])) : undefined;
      if (mapped.length) {
        const best = mapped.map((s) => ({ s, ...storeState(s) })).sort((a, b) => STATE_RANK[b.state] - STATE_RANK[a.state])[0];
        cells[ch] = {
          state: best.state, source: 'live', stores: mapped.length, storeIds: mapped.map((s) => s.id),
          detail: best.detail, until: best.until, checkedAt: best.checkedAt, presentation: mappedCellPresentation(mapped, now, failedReads),
          ...(archive && archive.length > 1 ? { historicalListings: archive.length } : {}),
        };
      } else if (archive) {
        cells[ch] = { state: seedState(archive), source: 'screenshot', stores: archive.length, storeIds: [], detail: archive.map((s) => s.store_name).join(' · '), presentation: { kind: 'archive' } };
      } else {
        cells[ch] = { state: 'missing', source: 'none', stores: 0, storeIds: [], presentation: { kind: 'missing' } };
      }
      if (required.includes(ch) && ['missing', 'deactivated', 'paused', 'unknown'].includes(cells[ch].state)) issues++;
    }
    rows.push({ brandName, locationCode, cells, issues });
  }
  return rows.sort((a, b) => a.brandName.localeCompare(b.brandName, 'fr') || locOrder.indexOf(a.locationCode) - locOrder.indexOf(b.locationCode));
}


function sum(list: StoredOrder[]) { return round2(list.reduce((s, o) => s + (Number(o.total) || 0), 0)); }

function shortId(o: StoredOrder) { return o.displayId || o.externalOrderId.slice(0, 8); }


/** Average minutes from "accepted" to "ready" over orders that have both (null when none). */
export function averagePrepMinutes(orders: StoredOrder[]): number | null {
  const mins = orders
    .map((o) => (o.timeline?.acceptedAt && o.timeline?.readyAt ? (Date.parse(o.timeline.readyAt) - Date.parse(o.timeline.acceptedAt)) / 60_000 : NaN))
    .filter((m) => Number.isFinite(m) && m >= 0 && m < 240);
  return mins.length ? Math.round(mins.reduce((a, m) => a + m, 0) / mins.length) : null;
}

/**
 * `locationCodes`: the kitchens shown (empty = all). `brandNames`: the console's brand scope (empty = every brand):
 * orders, stores and the store matrix are narrowed to those brands; Clover in-store sales (per kitchen, not per brand)
 * are then left out and `brandScoped` says so. `channelKeys`: the console's platform scope (empty = every platform):
 * orders and stores of those platforms only, the store grid keeps the lines that have a store there (built from every
 * platform first, so each line's other cells stay right), Clover in-store sales are left out and `channelScoped` says so.
 * Without `channelKeys` the result is exactly what it was before the platform axis existed.
 */
export async function buildCommandCenter(opts: { now?: number; locationCodes?: string[]; brandNames?: string[]; channelKeys?: ChannelKey[] } = {}) {
  const now = opts.now ?? Date.now();
  const scope = opts.locationCodes?.length ? opts.locationCodes : undefined;
  const brandScope = opts.brandNames?.length ? new Set(opts.brandNames) : null;
  const brandOk = (name?: string | null) => !brandScope || (!!name && brandScope.has(name));
  const channelScope = opts.channelKeys?.length ? new Set<string>(opts.channelKeys) : null;
  const chOk = (ch?: string | null) => !channelScope || (!!ch && channelScope.has(ch));
  const repo = getRepo();
  const catalog = await getCatalog();
  const LOCATIONS = catalog.locations.filter((l) => l.active && (!scope || scope.includes(l.code))).map((l) => ({ code: l.code, name: l.name, address_line_1: l.address }));
  const locName = (code?: string | null) => (!code ? 'unmapped store' : catalog.locations.find((l) => l.code === code)?.name ?? code);
  const prepSettings = await getPrepSettings();
  const tz = foodhubTimeZone();
  const dayStart = startOfLocalDayMs(now);
  const yStart = startOfLocalDayMs(dayStart - 3600_000);
  const sinceYesterday = new Date(yStart).toISOString();

  const [allOrdersRaw, allStores, jobs, sync] = await Promise.all([
    repo.listOrders({ since: sinceYesterday, limit: 5000, locationCodes: scope, excludeCloverOperatorTests: true }),
    repo.listStores(),
    repo.listJobs(200),
    lastSyncReport(),
  ]);
  const required = requiredChannels(allStores);
  // Every platform of the scope (the store grid is built from these), then the platform scope on top.
  const scopeStores = allStores.filter((s) => (!scope || scope.includes(s.locationCode)) && brandOk(s.brandName));
  const stores = scopeStores.filter((s) => chOk(s.channel));
  const inOrderScope = (o: StoredOrder) => brandOk(o.brandName) && chOk(o.channel);
  const allOrders = allOrdersRaw.filter(inOrderScope);
  const today = allOrders.filter((o) => new Date(o.createdAt).getTime() >= dayStart);
  // Open orders stay on the queue and in the alerts whatever day they arrived (an advance order can be days old).
  const openEver = (await repo.listOrders({ statuses: OPEN, limit: 500, locationCodes: scope, excludeCloverOperatorTests: true })).filter(inOrderScope);
  const todayIds = new Set(today.map((o) => o.id));
  const active = [...today, ...openEver.filter((o) => !todayIds.has(o.id))];
  const yesterday = allOrders.filter((o) => { const t = new Date(o.createdAt).getTime(); return t >= yStart && t < dayStart; });
  const yesterdaySameTime = yesterday.filter((o) => new Date(o.createdAt).getTime() - yStart <= now - dayStart);
  const counted = today.filter(COUNTED);
  const live = liveConnectorsGloballyEnabled();

  // ---------- Clover in-store (from the last sync, only if it is from today's business day) ----------
  // A brand or platform scope leaves Clover out: its in-store sales are per kitchen (merchant), not per brand or platform.
  const cloverInfo = cloverReadiness();
  const { rows: cloverFresh, coverage: cloverCoverage, knownFailures: cloverErrors } = cloverSalesView({
    sync, dayStart, now, configured: cloverInfo.configured, excluded: Boolean(brandScope || channelScope),
    scope, stores: allStores, defaultMerchantId: process.env.CLOVER_MERCHANT_ID,
  });
  const inStore = round2(cloverFresh.filter((c) => c.ok).reduce((s, c) => s + c.net, 0));

  // ---------- KPIs ----------
  const deliverySales = sum(counted);
  const kpis = {
    deliverySales,
    deliveryOrders: counted.length,
    avgTicket: counted.length ? round2(deliverySales / counted.length) : 0,
    yesterdaySameTime: sum(yesterdaySameTime.filter(COUNTED)),
    openOrders: today.filter((o) => OPEN.includes(o.status)).length,
    newOrders: today.filter((o) => o.status === 'new').length,
    cancelled: today.filter((o) => o.status === 'cancelled').length,
    inStore,
    inStorePayments: cloverFresh.reduce((s, c) => s + (c.ok ? c.payments : 0), 0),
    combinedSales: round2(deliverySales + inStore),
    storesMapped: stores.length,
    storesOnline: stores.filter((s) => storeState(s).state === 'online').length,
    storesPaused: stores.filter((s) => storeState(s).state === 'paused').length,
    storesDeactivated: stores.filter((s) => storeState(s).state === 'deactivated').length,
    avgPrepMin: averagePrepMinutes(today),
  };

  // ---------- Channels ----------
  const channels = CHANNEL_KEYS.map((ch) => {
    const r = getAdapter(ch).readiness();
    const chOrders = counted.filter((o) => o.channel === ch);
    const chStores = stores.filter((s) => s.channel === ch);
    return {
      channel: ch,
      label: CHANNEL_LABELS[ch],
      configured: r.configured,
      canSend: r.canSend,
      missing: r.missing,
      note: r.note,
      orders: chOrders.length,
      sales: sum(chOrders),
      open: today.filter((o) => o.channel === ch && OPEN.includes(o.status)).length,
      storesMapped: chStores.length,
      storesOnline: chStores.filter((s) => storeState(s).state === 'online').length,
      lastOrderAt: today.find((o) => o.channel === ch)?.createdAt ?? null,
    };
  });

  // ---------- Breakdowns ----------
  const brandMap = new Map<string, { brandName: string; orders: number; sales: number }>();
  for (const o of counted) {
    const k = o.brandName || 'Unmapped store';
    const b = brandMap.get(k) ?? { brandName: k, orders: 0, sales: 0 };
    b.orders++; b.sales = round2(b.sales + Number(o.total || 0));
    brandMap.set(k, b);
  }
  const byBrand = [...brandMap.values()].sort((a, b) => b.sales - a.sales);
  // One line of the console's brand list = a brand in a kitchen: today's orders, sales and what is still open.
  const brandLocMap = new Map<string, { brandName: string; locationCode: string; orders: number; sales: number; open: number }>();
  for (const o of today) {
    if (!o.brandName || !o.locationCode) continue;
    const k = `${o.brandName}|${o.locationCode}`;
    const b = brandLocMap.get(k) ?? { brandName: o.brandName, locationCode: o.locationCode, orders: 0, sales: 0, open: 0 };
    if (COUNTED(o)) { b.orders++; b.sales = round2(b.sales + Number(o.total || 0)); }
    if (OPEN.includes(o.status)) b.open++;
    brandLocMap.set(k, b);
  }
  const byBrandLocation = [...brandLocMap.values()];

  const byLocation = LOCATIONS.map((l) => {
    const list = counted.filter((o) => o.locationCode === l.code);
    const clover = cloverFresh.filter((c) => c.ok && c.locationCodes.length === 1 && c.locationCodes[0] === l.code);
    return { locationCode: l.code, name: l.name, address: l.address_line_1, orders: list.length, sales: sum(list), inStore: round2(clover.reduce((s, c) => s + c.net, 0)) };
  });

  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, sales: 0, orders: 0, yesterday: 0 }));
  for (const o of counted) { const h = localHour(new Date(o.createdAt).getTime(), tz); byHour[h].sales = round2(byHour[h].sales + Number(o.total || 0)); byHour[h].orders++; }
  for (const o of yesterday.filter(COUNTED)) { const h = localHour(new Date(o.createdAt).getTime(), tz); byHour[h].yesterday = round2(byHour[h].yesterday + Number(o.total || 0)); }

  // ---------- Action queue ----------
  const rank: Record<string, number> = { new: 0, accepted: 1, ready: 2, dispatched: 3 };
  const waitRank = (o: StoredOrder) => (isWaitingScheduled(o, now) ? 10 : 0);
  const queue = active
    .filter((o) => OPEN.includes(o.status))
    .sort((a, b) => (rank[a.status] ?? 3) + waitRank(a) - ((rank[b.status] ?? 3) + waitRank(b)) || (a.timeline?.fireAt ?? a.createdAt).localeCompare(b.timeline?.fireAt ?? b.createdAt))
    .slice(0, 40)
    .map((o) => ({
      id: o.id, channel: o.channel, displayId: shortId(o), brandName: o.brandName ?? null, locationCode: o.locationCode ?? null,
      status: o.status, total: o.total, fulfillment: o.fulfillment, customerName: o.customerName ?? null, createdAt: o.createdAt,
      deadlineAt: o.status === 'new' ? deadlineFor(o) : null, posOrderId: o.posOrderId ?? null, posError: o.posError ?? null, channelError: o.channelError ?? null,
      notes: o.notes ?? null, items: o.lines.reduce((s, l) => s + l.quantity, 0),
      lines: o.lines.slice(0, 6).map((l) => ({ quantity: l.quantity, name: l.name, modifiers: l.modifiers.map((m) => m.name) })),
      moreLines: Math.max(0, o.lines.length - 6),
      readyTarget: o.timeline?.readyTarget ?? null,
      scheduledFor: o.timeline?.scheduledFor ?? null,
      fireAt: o.timeline?.fireAt ?? null,
      waitingScheduled: isWaitingScheduled(o, now),
      courier: o.timeline?.courier ?? null,
      posPaid: Boolean(o.timeline?.posPaymentId),
      actions: allowedActions(o),
    }));

  // ---------- Matrix ----------
  // Built from every platform of the scope, then (platform scope) only the lines that have a store on that platform.
  const fullMatrix = buildMatrix(scopeStores, LOCATIONS.map((l) => l.code), scope, required, now, sync).filter((r) => brandOk(r.brandName));
  const matrix = fullMatrix
    .filter((r) => !channelScope || [...channelScope].some((ch) => r.cells[ch as ChannelKey] && r.cells[ch as ChannelKey].state !== 'missing'));

  // ---------- Alerts ----------
  const alerts: Alert[] = [];
  for (const o of active.filter((x) => x.status === 'new')) {
    const ageS = (now - new Date(o.createdAt).getTime()) / 1000;
    if (ageS < 45) continue;
    const deadline = deadlineFor(o);
    const left = deadline ? (new Date(deadline).getTime() - now) / 1000 : null;
    alerts.push({
      id: `new:${o.id}`,
      severity: left !== null && left < 180 ? 'critical' : 'warning',
      title: left !== null && left <= 0 ? `${CHANNEL_LABELS[o.channel]} #${shortId(o)} passed its answer deadline` : `${CHANNEL_LABELS[o.channel]} #${shortId(o)} is waiting to be accepted`,
      detail: `${o.brandName ?? 'Unmapped store'} · ${locName(o.locationCode)}${o.channel === 'skip' && !o.viaHub ? ' · Check the Skip tablet if the five-minute deadline passes' : ''}`,
      at: o.createdAt, orderId: o.id,
    });
  }
  for (const o of active.filter((x) => x.posOrderId && x.timeline?.printError && !x.timeline?.printedAt && OPEN.includes(x.status))) {
    alerts.push({ id: `print:${o.id}`, severity: 'warning', title: `Kitchen ticket not printed for ${CHANNEL_LABELS[o.channel]} #${shortId(o)}`, detail: `${o.timeline?.printError} — press Reprint on the order.`, at: o.updatedAt, orderId: o.id });
  }
  for (const o of active.filter((x) => x.posError && !x.posOrderId && OPEN.includes(x.status))) {
    alerts.push({ id: `pos:${o.id}`, severity: 'critical', title: `Clover receipt unconfirmed for ${CHANNEL_LABELS[o.channel]} #${shortId(o)}`, detail: o.posError ?? undefined, at: o.createdAt, orderId: o.id });
  }
  const english = (_fr: string, en: string) => en;
  for (const o of active.filter((x) => now - new Date(x.updatedAt).getTime() < 3 * 3600_000)) {
    const evidence = skipHandoffEvidence(o);
    if (!evidence) continue;
    alerts.push({ id: `tablet:${o.id}`, severity: 'warning', title: `SkipTheDishes #${shortId(o)} · ${skipHandoffLabel(evidence, english)}`, detail: `${o.brandName ?? 'Unmapped store'} · ${locName(o.locationCode)} — ${skipHandoffInstructions(o, english)}`, at: o.updatedAt, orderId: o.id });
  }
  for (const o of active.filter((x) => x.channelError && OPEN.includes(x.status))) {
    alerts.push({ id: `ch:${o.id}`, severity: 'warning', title: `${CHANNEL_LABELS[o.channel]} not updated for #${shortId(o)}`, detail: o.channelError ?? undefined, at: o.updatedAt, orderId: o.id });
  }
  const unmapped = new Map<string, StoredOrder>();
  for (const o of today.filter((x) => !x.locationCode)) unmapped.set(`${o.channel}|${o.channelStoreId}`, o);
  for (const o of unmapped.values()) {
    alerts.push({ id: `unmapped:${o.channel}:${o.channelStoreId}`, severity: 'warning', title: `Orders from an unmapped ${CHANNEL_LABELS[o.channel]} store`, detail: `Store id ${o.channelStoreId || '(none)'} — add it under Stores so orders get the right brand, location and Clover.`, href: '/stores', at: o.createdAt });
  }
  if (kpis.cancelled) alerts.push({ id: 'cancelled', severity: 'info', title: `${kpis.cancelled} order(s) cancelled today`, href: '/orders' });

  for (const s of stores) {
    const st = storeState(s);
    const ps = s.meta?.platformStatus as PlatformStatus | undefined;
    const name = `${s.brandName} · ${locName(s.locationCode)} on ${CHANNEL_LABELS[s.channel]}`;
    if (st.state === 'deactivated') alerts.push({ id: `deact:${s.id}`, severity: 'critical', title: `${name} is DEACTIVATED`, detail: [st.detail, ps?.error].filter(Boolean).join(' — ') || undefined, href: '/stores', at: st.checkedAt });
    else if (st.state === 'paused' && ps?.source !== 'dashboard') alerts.push({ id: `pause:${s.id}`, severity: 'warning', title: `${name} was paused by the platform`, detail: st.detail, href: '/stores', at: st.checkedAt });
    else if (st.state === 'paused') alerts.push({ id: `pause:${s.id}`, severity: 'info', title: `${name} paused from TAKATAK`, detail: st.until ? `Re-opens automatically at ${new Date(st.until).toLocaleTimeString('fr-CA', { timeZone: tz, hour: '2-digit', minute: '2-digit' })}` : 'Until you resume it', href: '/stores' });
    if (ps?.error && st.state !== 'deactivated') alerts.push({ id: `syncerr:${s.id}`, severity: 'warning', title: `Could not read ${name}`, detail: ps.error, href: '/settings/channels', at: ps.checkedAt });
  }

  // Counted before the platform trim: with Uber Eats picked, a brand/location with no Uber Eats store is exactly what
  // must show (the trimmed matrix only keeps the lines that have one).
  for (const ch of required.filter((c) => chOk(c))) {
    const missing = fullMatrix.filter((r) => r.cells[ch].state === 'missing').length;
    if (missing) alerts.push({ id: `missing:${ch}`, severity: 'warning', title: `${CHANNEL_LABELS[ch]} not connected for ${missing} brand/location${missing > 1 ? 's' : ''}`, detail: required === REQUIRED_CHANNELS ? 'Required service (DoorDash + Uber Eats + SkipTheDishes for every brand/location). Map the store id under Stores.' : 'Map the store id under Stores.', href: '/stores' });
  }
  const ddSeedDeact = chOk('doordash') ? matrix.filter((r) => r.cells.doordash.source === 'screenshot' && r.cells.doordash.state === 'deactivated').length : 0;
  if (ddSeedDeact) alerts.push({ id: 'seed:dd-deact', severity: 'warning', title: `DoorDash: ${ddSeedDeact} brand/location${ddSeedDeact > 1 ? 's' : ''} deactivated (from your screenshots)`, detail: 'Not yet verified live — map the DoorDash store ids so Food Hub checks them automatically.', href: '/stores' });

  for (const c of channels.filter((x) => chOk(x.channel))) {
    if (!c.configured) alerts.push({ id: `cfg:${c.channel}`, severity: 'info', title: `${c.label} not connected yet`, detail: `Needs ${c.missing.join(', ')} — run npm run setup.`, href: '/settings/channels' });
  }
  if (!cloverInfo.configured) alerts.push({ id: 'cfg:clover', severity: 'warning', title: 'Clover not connected — delivery orders will not reach the kitchen POS', detail: `Needs ${cloverInfo.missing.join(', ')}.`, href: '/settings/channels' });
  for (const c of cloverFresh.filter((x) => !x.ok)) alerts.push({ id: `clover:${c.merchantId}`, severity: 'warning', title: `Clover sales unavailable for merchant ${c.merchantId}`, detail: c.error });
  if (!live && channels.some((c) => c.configured)) alerts.push({ id: 'live-off', severity: 'warning', title: 'Live switch is OFF', detail: 'Orders are received, but nothing is sent back to the platforms (no accept, no menu, no pause). Set LIVE_CONNECTORS_GLOBAL_ENABLED=true.', href: '/settings/channels' });

  const dayAgo = new Date(now - 24 * 3600_000).toISOString();
  const unparsed = jobs.filter((j) => j.kind === 'webhook_unparsed' && j.createdAt >= dayAgo);
  if (unparsed.length) alerts.push({ id: 'unparsed', severity: 'warning', title: `${unparsed.length} webhook payload(s) could not be read`, detail: 'Kept safely — see Channels → Unparsed payloads.', href: '/settings/channels' });
  const failedJobs = jobs.filter((j) => j.status === 'error' && j.kind !== 'webhook_unparsed' && j.createdAt >= dayAgo);
  if (failedJobs.length) alerts.push({ id: 'jobs-failed', severity: 'warning', title: `${failedJobs.length} menu/item/store action(s) failed in the last 24 h`, detail: [...new Set(failedJobs.map((j) => `${CHANNEL_LABELS[j.channel as ChannelKey] ?? j.channel} ${j.kind.replace('_', ' ')}`))].join(', '), href: '/settings/channels' });
  const stuck = jobs.filter((j) => j.status === 'queued' && now - new Date(j.createdAt).getTime() > 30 * 60_000 && j.createdAt >= dayAgo);
  if (stuck.length) alerts.push({ id: 'jobs-stuck', severity: 'info', title: `${stuck.length} platform confirmation(s) still pending after 30 min`, href: '/settings/channels' });

  // Every timed automation (re-opens, timed 86s, scheduled publishes and orders, Clover sales) runs inside the sync:
  // after 10 minutes without one, say so — always, whatever is mapped.
  if (!sync || now - new Date(sync.at).getTime() > 10 * 60_000) {
    alerts.push({ id: 'sync-stale', severity: 'warning', title: sync ? 'No sync for 10+ min — timers and scheduled orders are waiting' : 'Store status never synced yet', detail: 'Keep the Command Center open (it syncs every 2 min) or call /api/foodhub/cron/sync every 5 min with the CRON_SECRET (Vercel Pro cron or a pinger such as cron-job.org).' });
  }

  // Clover bookkeeping, inventory sync and money
  const unpaid = active.filter((o) => o.posOrderId && !o.timeline?.posPaymentId && o.timeline?.posPaymentError && o.status !== 'cancelled');
  if (unpaid.length) alerts.push({ id: 'clover-unpaid', severity: 'warning', title: `${unpaid.length} delivery order(s) not recorded as paid in Clover`, detail: unpaid[0].timeline?.posPaymentError, href: '/settings/channels' });
  const priceChanges = await listCloverPriceChanges().catch(() => []);
  if (priceChanges.length) alerts.push({ id: 'clover-prices', severity: 'info', title: `${priceChanges.length} price(s) changed in Clover`, detail: priceChanges.slice(0, 3).map((c) => `${c.name} (${c.brandName}): ${c.foodhubPrice.toFixed(2)} → ${c.cloverPrice.toFixed(2)} $`).join(' · '), href: '/menu' });
  const verification = await repo.getKv<{ code: string; at: string }>(VERIFY_KEY).catch(() => null);
  if (verification && !process.env.CLOVER_WEBHOOK_AUTH) alerts.push({ id: 'clover-verify', severity: 'info', title: 'Finish connecting Clover webhooks', detail: 'Clover sent a verification code — see Channels & Setup.', href: '/settings/channels', at: verification.at });
  // Activation sent to Uber but not confirmed by its store.provisioned webhook after 15 minutes.
  for (const s of stores.filter((x) => x.meta?.awaitingProvision === true && Date.now() - Date.parse(String(x.meta?.provisionedAt ?? '')) > 15 * 60_000)) {
    alerts.push({ id: `prov-wait:${s.id}`, severity: 'warning', title: `${s.brandName} · ${locName(s.locationCode)}: Uber has not confirmed the activation yet`, detail: 'Orders may still go to the Uber tablet. Check the store in Uber Eats Manager, or ask Uber support to enable the integration for this store.', href: '/stores/mapping' });
  }
  for (const s of stores.filter((x) => x.meta?.provisioned === false)) {
    alerts.push({ id: `deprov:${s.id}`, severity: 'critical', title: `${s.brandName} · ${locName(s.locationCode)} was disconnected by ${CHANNEL_LABELS[s.channel]}`, detail: 'Orders from this store no longer reach Food Hub or Clover. Reconnect it under Stores.', href: '/stores' });
  }
  if (!scope && !brandScope && !channelScope) {
    const all = await listCases({ status: ['open', 'disputed'] }).catch(() => []);
    const cases = all.filter((c) => RECOVERABLE.includes(c.type));
    const unknown = all.filter((c) => c.type === 'unknown_order').length;
    const unmatchedCases = `${unknown} unmatched statement ${unknown === 1 ? 'case' : 'cases'}`;
    const owed = Math.round(cases.reduce((a, c) => a + c.amount, 0) * 100) / 100;
    if (cases.length) alerts.push({ id: 'recon-cases', severity: 'warning', title: `${owed.toFixed(2)} $ to recover from the platforms (${cases.length} case${cases.length > 1 ? 's' : ''})`, detail: `Short payouts, missing orders, error charges — see Disputes.${unknown ? ` Check the store and order reference for ${unmatchedCases}.` : ''}`, href: '/money/disputes' });
    else if (unknown) alerts.push({ id: 'recon-unknown', severity: 'warning', title: unmatchedCases, detail: 'Compare the store, date and full order reference in Disputes.', href: '/money/disputes' });
  }

  const sevRank = { critical: 0, warning: 1, info: 2 };
  alerts.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || (b.at ?? '').localeCompare(a.at ?? ''));

  const kitchen = LOCATIONS.map((l) => {
    const p = { ...DEFAULT_PREP, ...prepSettings[l.code] };
    return { locationCode: l.code, name: l.name, isBusy: p.isBusy, normal: p.normal, busy: p.busy, minutes: p.isBusy ? p.busy : p.normal };
  });

  return {
    kitchen,
    scoped: Boolean(scope),
    brandScoped: Boolean(brandScope),
    ...(channelScope ? { channelScoped: true } : {}),
    generatedAt: new Date(now).toISOString(),
    businessDay: localDateLabel(now, tz),
    timezone: tz,
    mode: repo.mode,
    liveEnabled: live,
    dashboardProtected: Boolean(process.env.DASHBOARD_PASSWORD),
    kpis,
    channels,
    clover: { configured: cloverInfo.configured, coverage: cloverCoverage, merchants: cloverFresh.map((c) => ({ merchantId: c.merchantId, ok: c.ok, net: c.net, payments: c.payments, error: c.error ?? null, locationCodes: c.locationCodes })) },
    byBrand,
    byBrandLocation,
    byLocation,
    byHour,
    queue,
    matrix,
    matrixSummary: {
      rows: matrix.length,
      complete: matrix.filter((r) => r.issues === 0).length,
      brands: catalog.brands.filter((b) => b.active).length,
    },
    alerts,
    alertCounts: { critical: alerts.filter((a) => a.severity === 'critical').length, warning: alerts.filter((a) => a.severity === 'warning').length, info: alerts.filter((a) => a.severity === 'info').length },
    lastSync: syncReadSummary({ sync, stores, selection: Boolean(scope || brandScope || channelScope), now, cloverErrors, cloverReadState: cloverCoverage.state }),
    recent: today.slice(0, 12).map((o) => ({ id: o.id, channel: o.channel, displayId: shortId(o), brandName: o.brandName ?? null, locationCode: o.locationCode ?? null, status: o.status, total: o.total, createdAt: o.createdAt })),
  };
}

export type CommandCenter = Awaited<ReturnType<typeof buildCommandCenter>>;
