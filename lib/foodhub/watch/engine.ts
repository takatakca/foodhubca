// Watchtower engine: detect → open / update / resolve incidents → escalate.
// Runs on every sync (cron or dashboard), and at most every 20 s from the live pulse that every open
// screen polls — so it keeps watching as long as one screen is open or the cron runs.
import crypto from 'node:crypto';
import { logActivity, type Actor } from '../activity';
import { getAdapter } from '../adapters';
import { isRelayStore } from '../adapters/relay';
import { CHANNEL_LABELS, publicBaseUrl } from '../config';
import { cloverRetryDueAt } from '../clover-retry-state';
import { lastOrderTimes } from '../order-retry';
import { getCatalog } from '../catalog';
import { deadlineFor } from '../deadline';
import { inboxSummary } from '../inbox';
import { effectiveHours, getHours, holidaysFor, isOpenAt, localDate, openIntervals } from '../hours';
import { DEVICE_OFFLINE_AFTER_MS, getDevice, listDevices, type Device } from '../identity/devices';
import { getScreen, listScreens, SCREEN_PLATFORM_LABEL, screenStatus, type PlatformScreen } from '../screens';
import { aiConfigured, callConfigured, maskContact, normalizePhone, placeCall, postToChat, sendSms, type SendResult } from '../notify';
import { listCases, RECOVERABLE } from '../recon/engine';
import { releaseSha, validatedReleaseSha } from '../release';
import { getRepo, KvReadError } from '../repo';
import { isWaitingScheduled, listRecentUnseenReleases, unseenKitchenAgeMs } from '../scheduling';
import { foodhubTimeZone, localParts } from '../time';
import type { ChannelKey, ChannelStore, FoodHubUser, HoursConfig, PlatformStatus, StoredOrder } from '../types';
import { explainIncident, PLAYBOOK } from './ai';
import { customerContact, lateMessage } from './customer';
import { DEFAULT_RULES, DEFAULT_WATCH, DEVICE_OFFLINE_RESOLUTIONS, INACTIVE_KITCHEN_CLOSURE, INCIDENT_KINDS, KIND_LABEL, WATCH_BACKGROUND_COMPLETION_KEY, type DeviceOfflineResolution, type Incident, type IncidentKind, type IncidentStatus, type Severity, type WatchBackgroundCompletion, type WatchSettings } from './types';

export const INCIDENTS = 'incidents';
const SETTINGS_KEY = 'watch:settings';
const LAST_KEY = 'watch:last';
const SEV: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };
const OPEN_ORDER: StoredOrder['status'][] = ['new', 'accepted', 'ready', 'dispatched'];
/** Screen incidents can call the shared destination and remain actionable until resolved. */
const SHARED_PHONE_KINDS: IncidentKind[] = ['device_offline', 'screen_down', 'screen_waiting'];
const ACTIVE_INCIDENT_STATUSES: IncidentStatus[] = ['open', 'acknowledged', 'snoozed'];

// ---------- settings ----------

export async function getWatchSettings(opts: { strict?: boolean } = {}): Promise<WatchSettings> {
  const read = getRepo().getKv<Partial<WatchSettings>>(SETTINGS_KEY);
  return effectiveWatchSettings(await (opts.strict ? read : read.catch(() => null)));
}

function effectiveWatchSettings(stored: Partial<WatchSettings> | null): WatchSettings {
  stored ??= {};
  const rules = { ...DEFAULT_RULES };
  for (const k of INCIDENT_KINDS) if (stored.rules?.[k]) rules[k] = { ...DEFAULT_RULES[k], ...stored.rules[k] };
  return {
    ...DEFAULT_WATCH, ...stored, rules,
    supportPhones: Array.isArray(stored.supportPhones) ? stored.supportPhones : [],
    screenAlertPhone: typeof stored.screenAlertPhone === 'string' ? normalizePhone(stored.screenAlertPhone) : null,
  };
}

const clampN = (v: unknown, lo: number, hi: number, def: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : def; };
const hhmm = (v: unknown, def: string) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : def);

export class WatchSettingsReadError extends Error {}

function applyWatchSettingsPatch(cur: WatchSettings, patch: Partial<WatchSettings>, actor: Actor): WatchSettings {
  const rules = { ...cur.rules };
  for (const k of INCIDENT_KINDS) {
    const r = patch.rules?.[k];
    if (r) rules[k] = { enabled: r.enabled !== false, escalate: r.escalate !== false };
  }
  const phone = patch.screenAlertPhone;
  let screenAlertPhone = cur.screenAlertPhone;
  if (phone !== undefined) {
    screenAlertPhone = typeof phone === 'string' ? normalizePhone(phone) : null;
    if (phone !== null && !screenAlertPhone) throw new Error('Enter a valid screen alert phone number or clear the field.');
  }
  const next: WatchSettings = {
    ...cur,
    enabled: patch.enabled ?? cur.enabled,
    smsAfterMin: clampN(patch.smsAfterMin, 0, 120, cur.smsAfterMin),
    callAfterMin: clampN(patch.callAfterMin, 1, 240, cur.callAfterMin),
    ownerAfterMin: clampN(patch.ownerAfterMin, 1, 480, cur.ownerAfterMin),
    unacceptedAfterSec: clampN(patch.unacceptedAfterSec, 20, 600, cur.unacceptedAfterSec),
    unseenAfterSec: clampN(patch.unseenAfterSec, 30, 1800, cur.unseenAfterSec),
    lateAfterMin: clampN(patch.lateAfterMin, 1, 60, cur.lateAfterMin),
    courierWaitMin: clampN(patch.courierWaitMin, 1, 30, cur.courierWaitMin),
    silenceAfterMin: clampN(patch.silenceAfterMin, 30, 1440, cur.silenceAfterMin),
    quietFrom: hhmm(patch.quietFrom, cur.quietFrom),
    quietTo: hhmm(patch.quietTo, cur.quietTo),
    postToChat: patch.postToChat ?? cur.postToChat,
    aiExplain: patch.aiExplain ?? cur.aiExplain,
    autoTextLateCustomers: patch.autoTextLateCustomers ?? cur.autoTextLateCustomers,
    supportPhones: Array.isArray(patch.supportPhones) ? patch.supportPhones.map((p) => normalizePhone(p)).filter((p): p is string => Boolean(p)).slice(0, 5) : cur.supportPhones,
    screenAlertPhone,
    rules,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  };
  if (next.callAfterMin < next.smsAfterMin) next.callAfterMin = next.smsAfterMin;
  if (next.ownerAfterMin < next.callAfterMin) next.ownerAfterMin = next.callAfterMin;
  return next;
}

export async function saveWatchSettings(patch: Partial<WatchSettings>, actor: Actor): Promise<WatchSettings> {
  const next = await getRepo().updateKv<WatchSettings>(SETTINGS_KEY,
    (stored) => applyWatchSettingsPatch(effectiveWatchSettings(stored), patch, actor)).catch((cause) => {
    if (cause instanceof KvReadError) throw new WatchSettingsReadError('Saved alert settings unavailable.', { cause });
    throw cause;
  });
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'watch_settings', status: 'success', summary: `Watchtower rules saved (SMS after ${next.smsAfterMin} min, call after ${next.callAfterMin} min, owner after ${next.ownerAfterMin} min)` });
  return next;
}

// ---------- incidents store ----------

function visibleIncident({ successorDetection: _reserved, ...incident }: Incident): Incident {
  return incident;
}

export async function listIncidents(filter: {
  id?: string; status?: IncidentStatus[]; since?: string; limit?: number; locationCodes?: string[]; includeOlderScreenIncidents?: boolean;
} = {}): Promise<Incident[]> {
  const repo = getRepo();
  let list: Incident[];
  if (filter.id) {
    const doc = await repo.getDoc<Incident>(INCIDENTS, filter.id);
    if (!doc || doc.data.id !== filter.id) return [];
    const withinWindow = (date?: string | null) => !filter.since || Date.parse(date ?? '') >= Date.parse(filter.since);
    const olderScreen = filter.includeOlderScreenIncidents && SHARED_PHONE_KINDS.includes(doc.data.kind);
    const retained = olderScreen && (ACTIVE_INCIDENT_STATUSES.includes(doc.data.status)
      || (doc.data.status === 'resolved' && withinWindow(doc.data.resolvedAt)));
    list = retained || withinWindow(doc.at) ? [doc.data] : [];
  } else {
    const limit = filter.limit ?? 500;
    const statuses = ACTIVE_INCIDENT_STATUSES.filter((status) => !filter.status?.length || filter.status.includes(status));
    const includeOlderScreens = filter.includeOlderScreenIncidents && filter.since;
    const includeResolved = !filter.status?.length || filter.status.includes('resolved');
    const olderScreenFilter = { until: filter.since, kinds: SHARED_PHONE_KINDS, limit, locationCodes: filter.locationCodes };
    const [recent, olderActiveScreens, recentlyResolvedScreens] = await Promise.all([
      repo.listDocs<Incident>(INCIDENTS, { since: filter.since, limit }),
      includeOlderScreens && statuses.length
        ? repo.listDocs<Incident>(INCIDENTS, { ...olderScreenFilter, statuses })
        : [],
      includeOlderScreens && includeResolved
        ? repo.listDocs<Incident>(INCIDENTS, { ...olderScreenFilter, statuses: ['resolved'], resolvedSince: filter.since })
        : [],
    ]);
    const byId = new Map<string, Incident>();
    for (const { data } of [...recent, ...olderActiveScreens, ...recentlyResolvedScreens]) {
      const previous = byId.get(data.id);
      if (!previous || data.updatedAt >= previous.updatedAt) byId.set(data.id, data);
    }
    list = [...byId.values()];
  }
  if (filter.status?.length) list = list.filter((i) => filter.status!.includes(i.status));
  if (filter.locationCodes?.length) list = list.filter((i) => !i.locationCode || filter.locationCodes!.includes(i.locationCode));
  return list.map(visibleIncident).sort((a, b) => SEV[b.severity] - SEV[a.severity] || b.openedAt.localeCompare(a.openedAt));
}

export async function getIncident(id: string): Promise<Incident | null> {
  const doc = await getRepo().getDoc<Incident>(INCIDENTS, id);
  return doc ? structuredClone(doc.data) : null;
}

function incidentDoc(i: Incident) {
  return { id: i.id, key: i.key, at: i.openedAt, data: i };
}

async function saveIncident(i: Incident): Promise<boolean> {
  const repo = getRepo();
  if (SHARED_PHONE_KINDS.includes(i.kind)) {
    const revision = crypto.randomUUID();
    if (!(await repo.replaceDocIfRevision(INCIDENTS, incidentDoc({ ...i, revision }), i.revision))) return false;
    i.revision = revision;
  } else {
    await repo.putDocs(INCIDENTS, [incidentDoc(i)]);
  }
  return true;
}

// ---------- detection ----------

interface Detection {
  key: string; kind: IncidentKind; severity: Severity;
  title: string; titleEn: string; detail?: string; detailEn?: string;
  locationCode?: string | null; brandName?: string | null; channel?: string | null; orderId?: string | null; storeId?: string | null; deviceId?: string | null;
  customer?: Incident['customer'];
}

function minutesSince(iso: string | null | undefined, now: number) { return iso ? (now - Date.parse(iso)) / 60000 : 0; }
const ord = (o: StoredOrder) => `${CHANNEL_LABELS[o.channel]} #${o.displayId || o.externalOrderId.slice(0, 8)}`;

function brandsAtLocation(stores: ChannelStore[], code: string): string[] {
  return [...new Set(stores.filter((store) => store.locationCode === code).map((store) => store.brandName))];
}

/** Is any brand open at this location right now (store hours + holidays)? No hours set → 10:00–23:00. */
function locationOpen(hours: HoursConfig, loc: string, brands: string[], now: number, tz: string): boolean {
  const holidays = holidaysFor(hours, loc, localDate(now, tz), 1);
  const fallback = () => { const h = localParts(now, tz).hour; return h >= 10 && h < 23; };
  return (brands.length ? brands : ['__none__']).some((b) => {
    const week = effectiveHours(hours, b, loc);
    return week ? isOpenAt(week, holidays, now, tz) : fallback();
  });
}

function inQuietHours(s: WatchSettings, now: number, tz: string): boolean {
  const p = localParts(now, tz);
  const m = p.hour * 60 + p.minute;
  const [fh, fm] = s.quietFrom.split(':').map(Number); const [th, tm] = s.quietTo.split(':').map(Number);
  const from = fh * 60 + fm; const to = th * 60 + tm;
  return from === to ? false : from < to ? m >= from && m < to : m >= from || m < to;
}

/** Platforms whose silence means something. Too Good To Go sells a few surplus bags at set times: quiet hours are normal there. */
const SILENCE_CHANNELS: ChannelKey[] = ['uber_eats', 'doordash', 'skip'];

/** Taking orders on its platform as far as we know: not paused here, not paused / closed / deactivated / unprovisioned there. */
function takingOrders(st: ChannelStore): boolean {
  const ps = st.meta?.platformStatus as PlatformStatus | undefined;
  return st.online !== false && (st.meta as Record<string, unknown>)?.provisioned !== false && !(ps && ['paused', 'closed', 'deactivated'].includes(ps.state));
}

/** Minutes covered by a set of [from, to] spans (overlaps between stores counted once). */
function coveredMinutes(spans: Array<[number, number]>): number {
  let total = 0; let end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end); end = b;
  }
  return total / 60000;
}

function tabletSignal(device: Device, now: number) {
  const seenAgo = device.lastSeenAt ? now - Date.parse(device.lastSeenAt) : Infinity;
  if (device.revoked) return { seenAgo, kind: null };
  if (seenAgo > DEVICE_OFFLINE_AFTER_MS) return { seenAgo, kind: 'device_offline' } as const;
  if (seenAgo <= DEVICE_OFFLINE_AFTER_MS && (device.soundOn === false || device.visible === false)) {
    return { seenAgo, kind: 'device_muted' } as const;
  }
  return { seenAgo, kind: null };
}

function screenIsDown(status: ReturnType<typeof screenStatus>) {
  return status !== 'online' && status !== 'never';
}

function screenWaitingSeconds(screen: PlatformScreen, now: number, delaySec: number): number | null {
  if (screenStatus(screen, now) !== 'online' || !screen.titleCount || !screen.waitingSince) return null;
  const waited = (now - Date.parse(screen.waitingSince)) / 1000;
  return waited >= delaySec ? waited : null;
}

interface NativeTabletObservation {
  locationCode: string;
  confirmedHeartbeatAt: number;
  outsideKnownHours: boolean;
}

async function detect(s: WatchSettings, now: number, injectedNow?: number) {
  const repo = getRepo();
  const tz = foodhubTimeZone();
  const [catalog, savedHours, orders, releases, stores, deviceSnapshot, jobs, sync, relaySnapshot] = await Promise.all([
    getCatalog({ strict: true }), getHours({ strict: true }).catch(() => null), repo.listOrders({ since: new Date(now - 24 * 3600_000).toISOString(), limit: 3000 }),
    s.rules.order_unseen?.enabled !== false ? listRecentUnseenReleases(now) : [],
    repo.listStores(), listDevices().then((devices) => ({ devices, readAt: injectedNow ?? Date.now() })),
    repo.listJobs(200), repo.getKv<{ at: string }>('sync:last').catch(() => null), listScreens().catch(() => null),
  ]);
  const hoursUnavailable = savedHours === null;
  const screens = hoursUnavailable ? [] : relaySnapshot ?? [];
  // Only an explicit inactive flag stops monitoring. Keep older bindings.
  const inactiveLocations = new Set(catalog.locations.filter(({ active }) => active === false).map(({ code }) => code));
  const hours = savedHours ?? { locations: {}, brands: {}, holidays: [] };
  const nativeTablets = new Map<string, NativeTabletObservation>();
  const loc = (code?: string | null) => (code ? catalog.locations.find((l) => l.code === code)?.name ?? code : 'magasin non relié');
  const brandsAt = (code: string) => brandsAtLocation(stores, code);
  const out: Detection[] = [];
  const on = (k: IncidentKind) => s.rules[k]?.enabled !== false;
  const mappedStores = new Set(stores.map((x) => `${x.channel}|${x.channelStoreId}`));
  /** Held for a person because nobody mapped its platform store (store_unmapped below covers it, deadline included). */
  const heldUnmapped = (o: StoredOrder) => on('store_unmapped') && o.status === 'new' && !o.viaPos && !o.locationCode && !mappedStores.has(`${o.channel}|${o.channelStoreId}`);

  const recentOrders = new Set(orders.map(({ id }) => id));
  for (const o of [...orders, ...releases.filter(({ id }) => !recentOrders.has(id))]) {
    const age = (now - Date.parse(o.createdAt)) / 1000;
    const where = `${o.brandName ?? 'Marque ?'} · ${loc(o.locationCode)}`;
    const base = { locationCode: o.locationCode ?? null, brandName: o.brandName ?? null, channel: o.channel, orderId: o.id };
    if (on('order_unaccepted') && o.status === 'new' && !heldUnmapped(o) && !isWaitingScheduled(o, now) && age >= s.unacceptedAfterSec) {
      const deadline = deadlineFor(o);
      const left = deadline ? (Date.parse(deadline) - now) / 1000 : null;
      const critical = (left !== null && left < 150) || age > 180;
      out.push({ ...base, key: `order_unaccepted:${o.id}`, kind: 'order_unaccepted', severity: critical ? 'critical' : 'warning',
        title: `${ord(o)} attend depuis ${Math.round(age / 60) || 1} min`, titleEn: `${ord(o)} waiting for ${Math.round(age / 60) || 1} min`,
        detail: `${where}${left !== null ? (left > 0 ? ` · ${Math.ceil(left / 60)} min avant l’échéance` : ' · échéance dépassée') : ''}`,
        detailEn: `${where}${left !== null ? (left > 0 ? ` · ${Math.ceil(left / 60)} min to the deadline` : ' · deadline passed') : ''}` });
    }
    const unseenAge = unseenKitchenAgeMs(o, now);
    if (on('order_unseen') && unseenAge !== null && unseenAge >= s.unseenAfterSec * 1000) {
      const minutes = Math.round(unseenAge / 60_000);
      out.push({ ...base, key: `order_unseen:${o.id}`, kind: 'order_unseen', severity: unseenAge > 300_000 ? 'critical' : 'warning',
        title: `${ord(o)} pas vue en cuisine`, titleEn: `${ord(o)} not seen in the kitchen`,
        detail: `${where} · ${o.timeline?.firedAt ? 'mise en préparation' : 'acceptée automatiquement'} il y a ${minutes} min`,
        detailEn: `${where} · ${o.timeline?.firedAt ? 'released to the kitchen' : 'auto-accepted'} ${minutes} min ago` });
    }
    if (!recentOrders.has(o.id)) continue; // Older releases only contribute to the kitchen-acknowledgement rule.
    const target = o.timeline?.readyTarget;
    if (on('order_late') && o.status === 'accepted' && target && !isWaitingScheduled(o, now)) {
      const late = minutesSince(target, now);
      if (late >= s.lateAfterMin) {
        const c = customerContact(o);
        const msg = lateMessage(o, 10);
        out.push({ ...base, key: `order_late:${o.id}`, kind: 'order_late', severity: late >= 15 ? 'critical' : 'warning',
          title: `${ord(o)} en retard de ${Math.round(late)} min`, titleEn: `${ord(o)} ${Math.round(late)} min late`, detail: where, detailEn: where,
          customer: { name: c.name, phone: c.phone, draftFr: msg.fr, draftEn: msg.en } });
      }
    }
    const courier = o.timeline?.courier;
    if (on('courier_waiting') && courier?.status === 'at_store' && o.status === 'accepted') {
      const wait = minutesSince(courier.updatedAt, now);
      if (wait >= s.courierWaitMin) {
        out.push({ ...base, key: `courier_waiting:${o.id}`, kind: 'courier_waiting', severity: wait >= 8 ? 'critical' : 'warning',
          title: `Le livreur attend ${ord(o)} depuis ${Math.round(wait)} min`, titleEn: `Courier waiting ${Math.round(wait)} min for ${ord(o)}`, detail: `${where}${courier.name ? ` · ${courier.name}` : ''}`, detailEn: `${where}${courier.name ? ` · ${courier.name}` : ''}` });
      }
    }
    if (on('pos_failed') && o.posError && !o.posOrderId && OPEN_ORDER.includes(o.status)) {
      // While Food Hub is still retrying Clover by itself (30 s, 2 min) the incident shows on screen only (info never
      // escalates); once the retries are used up it turns critical and the escalation starts at once.
      const retrying = Boolean(cloverRetryDueAt(o)) && !o.timeline?.posRetry?.gaveUpAt;
      out.push({ ...base, key: `pos_failed:${o.id}`, kind: 'pos_failed', severity: retrying ? 'info' : 'critical',
        title: retrying ? `Clover n’a pas encore reçu ${ord(o)} — nouvel essai automatique` : `Clover n’a pas reçu ${ord(o)}`,
        titleEn: retrying ? `Clover has not got ${ord(o)} yet — retrying automatically` : `Clover did not get ${ord(o)}`,
        detail: `${where} · ${o.posError}`, detailEn: `${where} · ${o.posError}` });
    }
    if (on('customer_issue') && age < 2 * 3600 && o.status === 'cancelled' && o.timeline?.cancelledBy && o.timeline.cancelledBy !== 'store') {
      const who = o.timeline.cancelledBy === 'customer' ? ['le client', 'the customer'] : ['la plateforme', 'the platform'];
      out.push({ ...base, key: `customer_issue:${o.id}`, kind: 'customer_issue', severity: 'info', title: `${ord(o)} annulée par ${who[0]}`, titleEn: `${ord(o)} cancelled by ${who[1]}`, detail: `${where}${o.timeline.cancelReason ? ` · ${o.timeline.cancelReason}` : ''}`, detailEn: `${where}${o.timeline.cancelReason ? ` · ${o.timeline.cancelReason}` : ''}` });
    }
  }

  if (on('cancel_spike')) {
    const byLoc = new Map<string, number>();
    for (const o of orders) if (o.status === 'cancelled' && o.locationCode && now - Date.parse(o.timeline?.cancelledAt ?? o.updatedAt) < 3600_000) byLoc.set(o.locationCode, (byLoc.get(o.locationCode) ?? 0) + 1);
    for (const [code, n] of byLoc) if (n >= 3) out.push({ key: `cancel_spike:${code}`, kind: 'cancel_spike', severity: 'warning', locationCode: code, title: `${n} annulations en 1 h à ${loc(code)}`, titleEn: `${n} cancellations in 1 h at ${loc(code)}` });
  }

  // Orders from a platform store nobody mapped: the pipeline does not accept them by itself (wrong brand or kitchen
  // possible) and may have kept them out of Clover. One incident per platform store, naming its id; it closes when
  // every such order is accepted / rejected / cancelled, or when the store gets mapped. Orders that came through
  // Clover's own integration are only followed (never "new"), so they never count.
  if (on('store_unmapped')) {
    const held = new Map<string, StoredOrder[]>();
    for (const o of orders) {
      if (!heldUnmapped(o)) continue;
      const k = `${o.channel}:${o.channelStoreId ?? ''}`;
      held.set(k, [...(held.get(k) ?? []), o]);
    }
    for (const [k, list] of held) {
      list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const first = list[0];
      const label = CHANNEL_LABELS[first.channel];
      const sid = first.channelStoreId || '';
      // Suggested mapping: the brand the order names and, when that brand runs from one kitchen only, that kitchen.
      // A suggestion for a person to confirm — nothing is mapped automatically.
      const named = list.map((o) => o.brandName?.trim()).find(Boolean);
      const brand = named ? catalog.brands.find((b) => b.name.toLowerCase() === named.toLowerCase())?.name ?? named : null;
      const kitchens = brand ? [...new Set(stores.filter((x) => x.brandName === brand).map((x) => x.locationCode))] : [];
      const hint = kitchens.length === 1 ? kitchens[0] : null;
      const ids = list.slice(0, 3).map((o) => `#${o.displayId || o.externalOrderId.slice(0, 8)}`).join(', ') + (list.length > 3 ? '…' : '');
      const deadline = deadlineFor(first);
      const left = deadline ? Math.ceil((Date.parse(deadline) - now) / 60000) : null;
      const due = left === null ? ['', ''] : left > 0 ? [` · ${left} min avant l’échéance`, ` · ${left} min to the deadline`] : [' · échéance dépassée', ' · deadline passed'];
      out.push({ key: `store_unmapped:${k}`, kind: 'store_unmapped', severity: 'critical', channel: first.channel, orderId: first.id, brandName: brand, locationCode: null,
        title: `Commande d’un magasin ${label} non relié : ${sid || '(sans identifiant)'}`, titleEn: `Order from an unmapped ${label} store: ${sid || '(no id)'}`,
        detail: `${list.length} commande(s) en attente (${ids}), non acceptée(s) automatiquement${due[0]}${brand ? ` · marque indiquée : ${brand}` : ''}${hint ? ` · à relier à ${brand} · ${loc(hint)} ?` : ''}`,
        detailEn: `${list.length} order(s) waiting (${ids}), not accepted automatically${due[1]}${brand ? ` · brand on the order: ${brand}` : ''}${hint ? ` · link it to ${brand} · ${loc(hint)}?` : ''}` });
    }
  }

  for (const st of stores) {
    const ps = st.meta?.platformStatus as PlatformStatus | undefined;
    const name = `${st.brandName} · ${loc(st.locationCode)} · ${CHANNEL_LABELS[st.channel]}`;
    const base = { locationCode: st.locationCode, brandName: st.brandName, channel: st.channel, storeId: st.id };
    if (on('store_deactivated') && (ps?.state === 'deactivated' || (st.meta as Record<string, unknown>)?.provisioned === false)) {
      out.push({ ...base, key: `store_deactivated:${st.id}`, kind: 'store_deactivated', severity: 'critical', title: `${name} désactivé`, titleEn: `${name} deactivated`, detail: ps?.detail ?? undefined, detailEn: ps?.detail ?? undefined });
      continue;
    }
    if (on('store_offline') && ps && ps.source !== 'dashboard' && (ps.state === 'paused' || ps.state === 'closed')) {
      const week = effectiveHours(hours, st.brandName, st.locationCode);
      const shouldBeOpen = week ? isOpenAt(week, holidaysFor(hours, st.locationCode, localDate(now, tz), 1), now, tz) : ps.state === 'paused';
      if (shouldBeOpen) out.push({ ...base, key: `store_offline:${st.id}`, kind: 'store_offline', severity: 'warning', title: `${name} hors ligne (plateforme)`, titleEn: `${name} offline (platform)`, detail: ps.detail ?? undefined, detailEn: ps.detail ?? undefined });
    }
  }

  for (const d of deviceSnapshot.devices.filter((x) => !x.revoked)) {
    const open = locationOpen(hours, d.locationCode, brandsAt(d.locationCode), now, tz);
    const heartbeatAt = Date.parse(d.lastSeenAt ?? '');
    const heartbeatMatchesKitchen = d.lastHeartbeat?.at === d.lastSeenAt && d.lastHeartbeat?.locationCode === d.locationCode;
    nativeTablets.set(d.id, {
      locationCode: d.locationCode,
      confirmedHeartbeatAt: heartbeatMatchesKitchen ? heartbeatAt : NaN,
      outsideKnownHours: savedHours !== null && !open,
    });
    if (!open || inactiveLocations.has(d.locationCode)) continue;
    const { seenAgo, kind } = tabletSignal(d, now);
    const base = { locationCode: d.locationCode, deviceId: d.id };
    if (on('device_offline') && kind === 'device_offline' && !hoursUnavailable) {
      const min = Number.isFinite(seenAgo) ? Math.round(seenAgo / 60000) : null;
      out.push({ ...base, key: `device_offline:${d.id}`, kind: 'device_offline', severity: seenAgo > 5 * 60_000 ? 'critical' : 'warning',
        title: `Tablette « ${d.name} » éteinte — ${loc(d.locationCode)}`, titleEn: `Tablet “${d.name}” is off — ${loc(d.locationCode)}`,
        detail: min !== null ? `Aucun signal depuis ${min} min${d.battery !== null && d.battery !== undefined ? ` · batterie ${Math.round(d.battery * 100)} %` : ''}` : 'Jamais connectée', detailEn: min !== null ? `No signal for ${min} min` : 'Never connected' });
    } else if (on('device_muted') && kind === 'device_muted') {
      out.push({ ...base, key: `device_muted:${d.id}`, kind: 'device_muted', severity: 'warning',
        title: `Tablette « ${d.name} » ${d.soundOn === false ? 'sans son' : 'écran caché'} — ${loc(d.locationCode)}`, titleEn: `Tablet “${d.name}” ${d.soundOn === false ? 'muted' : 'screen hidden'} — ${loc(d.locationCode)}` });
    }
  }

  // Platform screens on the relay host (lib/foodhub/screens.ts): during opening hours, a screen that stopped reporting,
  // shows its sign-in page or a crashed page rings like a tablet that is off. A screen never set up (no heartbeat yet) waits.
  for (const sc of screens) {
    const st = screenStatus(sc, now);
    if (!on('screen_down') || !screenIsDown(st)) continue;
    if (inactiveLocations.has(sc.locationCode) || !locationOpen(hours, sc.locationCode, brandsAt(sc.locationCode), now, tz)) continue;
    const label = `${SCREEN_PLATFORM_LABEL[sc.platform]} « ${sc.name} »`;
    const labelEn = `${SCREEN_PLATFORM_LABEL[sc.platform]} “${sc.name}”`;
    const seenMin = sc.lastSeenAt ? Math.round((now - Date.parse(sc.lastSeenAt)) / 60000) : null;
    const why = st === 'login_required' ? { fr: 'demande de se reconnecter', en: 'asks to sign in again' }
      : st === 'error' ? { fr: 'page plantée ou vide', en: 'page crashed or blank' } : { fr: 'hors ligne', en: 'offline' };
    out.push({ key: `screen_down:${sc.id}`, kind: 'screen_down', severity: st === 'offline' && (seenMin ?? 0) < 5 ? 'warning' : 'critical', locationCode: sc.locationCode, deviceId: sc.id,
      title: `Écran ${label} ${why.fr} — ${loc(sc.locationCode)}`, titleEn: `Screen ${labelEn} ${why.en} — ${loc(sc.locationCode)}`,
      detail: st === 'offline' && seenMin !== null ? `Aucun signal du serveur relais depuis ${seenMin} min` : sc.pageTitle ?? undefined,
      detailEn: st === 'offline' && seenMin !== null ? `No signal from the relay host for ${seenMin} min` : sc.pageTitle ?? undefined });
  }

  // Orders waiting on a platform screen (count in the page title, or the Android order app's notification count) for
  // longer than the "order waiting" delay, during opening hours: nobody is answering that screen. Only an online screen
  // counts — a screen that is down rings as screen_down instead.
  for (const sc of screens) {
    if (!on('screen_waiting')) continue;
    const waitedSec = screenWaitingSeconds(sc, now, s.unacceptedAfterSec);
    if (waitedSec === null) continue;
    if (inactiveLocations.has(sc.locationCode) || !locationOpen(hours, sc.locationCode, brandsAt(sc.locationCode), now, tz)) continue;
    const min = Math.max(1, Math.round(waitedSec / 60));
    out.push({ key: `screen_waiting:${sc.id}`, kind: 'screen_waiting', severity: 'critical', locationCode: sc.locationCode, deviceId: sc.id,
      title: `${sc.titleCount} commande(s) en attente sur ${SCREEN_PLATFORM_LABEL[sc.platform]} « ${sc.name} » — ${loc(sc.locationCode)}`,
      titleEn: `${sc.titleCount} order(s) waiting on ${SCREEN_PLATFORM_LABEL[sc.platform]} “${sc.name}” — ${loc(sc.locationCode)}`,
      detail: `Personne n’a répondu depuis ${min} min`, detailEn: `Nobody has answered for ${min} min` });
  }

  // Silence alarm: a platform that used to send orders has sent none for `silenceAfterMin` of OPENING time — a closed
  // night never counts — over its stores that are taking orders (relay-only stores are not the platform's own link),
  // while one of them is open right now: a webhook or a key is probably broken. Stores without known hours never count.
  // Too Good To Go is left out: a few surplus bags at set times make quiet hours normal there.
  if (on('platform_silent')) {
    const last = await lastOrderTimes();
    for (const ch of SILENCE_CHANNELS) {
      const lastMs = Date.parse(last[ch] ?? '');
      if (!Number.isFinite(lastMs) || now - lastMs < s.silenceAfterMin * 60_000) continue;
      const adapter = getAdapter(ch).readiness();
      if (!adapter.configured && !adapter.viaClover) continue;
      const since = Math.max(lastMs, now - 7 * 86400_000); // a week of opening hours is plenty to count
      const live = stores.flatMap((st) => {
        const week = st.channel === ch && !isRelayStore(st) && takingOrders(st) ? effectiveHours(hours, st.brandName, st.locationCode) : null;
        return week ? [{ week, off: holidaysFor(hours, st.locationCode, localDate(since, tz), 8) }] : [];
      });
      const openNow = live.filter((x) => isOpenAt(x.week, x.off, now, tz));
      if (!openNow.length) continue;
      const openMin = coveredMinutes(live.flatMap((x) => openIntervals(x.week, x.off, since, now, tz)));
      if (openMin < s.silenceAfterMin) continue;
      const hoursQuiet = Math.floor((now - lastMs) / 3600_000);
      const openHm = `${Math.floor(openMin / 60)} h ${String(Math.floor(openMin % 60)).padStart(2, '0')}`;
      const label = CHANNEL_LABELS[ch];
      out.push({ key: `platform_silent:${ch}`, kind: 'platform_silent', severity: 'warning', channel: ch,
        title: `Aucune commande ${label} depuis ${hoursQuiet || 1} h — ${openNow.length} magasin(s) ouvert(s)`, titleEn: `No ${label} order for ${hoursQuiet || 1} h — ${openNow.length} store(s) open`,
        detail: `${openHm} d’ouverture sans commande. Dernière commande : ${localDate(lastMs, tz)} ${new Date(lastMs).toLocaleTimeString('fr-CA', { timeZone: tz, hour: '2-digit', minute: '2-digit' })}. Vérifiez la tablette ${label} et la boîte de réception des webhooks.`,
        detailEn: `${openHm} of opening hours without an order. Last order: ${new Date(lastMs).toLocaleString('en-CA', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })}. Check the ${label} tablet and the webhook inbox.` });
    }
  }

  const polled = stores.filter((x) => x.channel === 'uber_eats' || x.channel === 'doordash').length;
  if (on('sync_stale') && polled && (!sync || now - Date.parse(sync.at) > 15 * 60_000)) {
    out.push({ key: 'sync_stale', kind: 'sync_stale', severity: 'warning', title: 'Statuts des magasins pas à jour depuis 15+ min', titleEn: 'Store statuses not refreshed for 15+ min' });
  }
  const hourAgo = new Date(now - 3600_000).toISOString();
  const unparsed = jobs.filter((j) => j.kind === 'webhook_unparsed' && j.createdAt >= hourAgo).length;
  if (on('webhook_unreadable') && unparsed) out.push({ key: 'webhook_unreadable', kind: 'webhook_unreadable', severity: 'warning', title: `${unparsed} message(s) de plateforme illisible(s)`, titleEn: `${unparsed} unreadable platform message(s)` });
  // Webhooks that stopped retrying by themselves (a late order kept from the kitchen, a payload that keeps failing, an
  // entry interrupted again and again) wait for a person in the webhook inbox: say so on screen, not only in the log.
  const inbox = on('webhook_unreadable') ? await inboxSummary({ now }).catch(() => null) : null;
  const waitingInbox = inbox ? inbox.failed + inbox.stuck : 0;
  if (waitingInbox) {
    out.push({ key: 'inbox_failed', kind: 'webhook_unreadable', severity: 'warning',
      title: `${waitingInbox} message(s) de plateforme en attente d’une personne`, titleEn: `${waitingInbox} platform message(s) waiting for a person`,
      detail: 'Réglages → Plateformes → Boîte de réception : vérifiez sur la plateforme, puis Rejouer.', detailEn: 'Settings → Platforms → Webhook inbox: check on the platform, then Replay.' });
  }
  // 'blocked' = never sent (no API for that platform, live switch off, a locked store…): honest, but nothing was refused.
  const failed = jobs.filter((j) => j.status === 'error' && j.kind !== 'webhook_unparsed' && (j.result as { status?: string } | null)?.status !== 'blocked' && j.createdAt >= new Date(now - 2 * 3600_000).toISOString());
  if (on('menu_failed') && failed.length) {
    const what = [...new Set(failed.map((j) => `${CHANNEL_LABELS[j.channel as keyof typeof CHANNEL_LABELS] ?? j.channel} ${j.kind.replace(/_/g, ' ')}`))].join(', ');
    out.push({ key: 'menu_failed', kind: 'menu_failed', severity: 'warning', title: `${failed.length} action(s) refusée(s) par une plateforme`, titleEn: `${failed.length} action(s) refused by a platform`, detail: what, detailEn: what });
  }
  // Settings → Autopilot "Retry refused sends": a send still refused after its 3 retries (nothing while the switch was
  // never on: no retry chain exists).
  if (on('menu_failed')) {
    const { retryIncidentDetections } = await import('../autopilot/retry');
    out.push(...(await retryIncidentDetections(now, jobs).catch(() => [])));
  }
  if (on('payout_gap')) {
    const cases = (await listCases({ status: ['open'] }).catch(() => [])).filter((c) => RECOVERABLE.includes(c.type));
    const owed = Math.round(cases.reduce((a, c) => a + c.amount, 0) * 100) / 100;
    if (owed >= 1) out.push({ key: 'payout_gap', kind: 'payout_gap', severity: 'info', title: `${owed.toFixed(2).replace('.', ',')} $ à récupérer des plateformes`, titleEn: `$${owed.toFixed(2)} to recover from the platforms`, detail: `${cases.length} cas à contester`, detailEn: `${cases.length} case(s) to dispute` });
  }
  // Revenu Québec invoices Takatak MEV has not issued yet (mevAlerts: a sale after 1 min, a copy after 15). Nothing is
  // read when FOODHUB_MEV=off.
  if (on('mev_pending')) {
    const { mevAlerts } = await import('../mev/outbox');
    for (const a of await mevAlerts(now).catch(() => [])) {
      const j = a.job;
      const what = j.kind === 'credit' ? 'Note de crédit' : j.kind === 'print' ? 'Copie de facture' : 'Facture';
      const whatEn = j.kind === 'credit' ? 'Credit note' : j.kind === 'print' ? 'Invoice copy' : 'Invoice';
      const age = a.ageMin >= 120 ? `${Math.floor(a.ageMin / 60)} h` : `${Math.round(a.ageMin)} min`;
      const human = j.status === 'needs_human';
      out.push({ key: a.key, kind: 'mev_pending', severity: a.severity, locationCode: j.order.locationCode || null, orderId: j.order.model === 'stored' ? j.order.id : null,
        title: human ? `${what} MEV à vérifier : ${j.order.label}` : `${what} MEV en attente depuis ${age} : ${j.order.label}`,
        titleEn: human ? `MEV ${whatEn.toLowerCase()} needs a person: ${j.order.label}` : `MEV ${whatEn.toLowerCase()} waiting for ${age}: ${j.order.label}`,
        detail: `${j.lastError ?? j.wait ?? ''}`.slice(0, 200) || undefined, detailEn: `${j.lastError ?? j.wait ?? ''}`.slice(0, 200) || undefined });
    }
  }
  return { detections: out, nativeTablets, nativeTabletsReadAt: deviceSnapshot.readAt, inactiveLocations, relayUnavailable: relaySnapshot === null, hoursUnavailable };
}

function nativeTabletResolution(i: Incident, observed: NativeTabletObservation | undefined, readAt: number): DeviceOfflineResolution {
  if (!observed) return 'unconfirmed';
  if (observed.locationCode !== i.locationCode) return 'reassigned';
  // A signed signal after the outage proves the tablet came back even if the signal is stale by this tick.
  if (observed.confirmedHeartbeatAt <= readAt && observed.confirmedHeartbeatAt > Date.parse(i.lastSeenAt)) return 'heartbeat-restored';
  return observed.outsideKnownHours ? 'monitoring-hours-ended' : 'unconfirmed';
}

// ---------- escalation ----------

function isRecipient(u: FoodHubUser, i: Incident, kind?: 'sms' | 'call') {
  return u.active && u.phone
    && (!i.locationCode || !u.locations?.length || u.locations.includes(i.locationCode))
    && u.prefs?.onDuty !== false
    && (!kind || (kind === 'sms' ? u.prefs?.alertSms !== false : u.prefs?.alertCall !== false));
}

function recipients(users: FoodHubUser[], i: Incident, roles: Array<FoodHubUser['role']>, kind?: 'sms' | 'call') {
  return users.filter((u) => roles.includes(u.role) && isRecipient(u, i, kind));
}

function smsText(i: Incident, lang: 'fr' | 'en') {
  const url = `${publicBaseUrl()}/alerts?i=${i.id}`;
  return lang === 'fr'
    ? `TAKATAK ${i.severity === 'critical' ? '🔴' : '🟠'} ${i.title}${i.detail ? ` — ${i.detail}` : ''}\n${PLAYBOOK[i.kind].doFr[0] ?? ''}\n${url}`
    : `TAKATAK ${i.severity === 'critical' ? '🔴' : '🟠'} ${i.titleEn}${i.detailEn ? ` — ${i.detailEn}` : ''}\n${PLAYBOOK[i.kind].doEn[0] ?? ''}\n${url}`;
}

function callText(i: Incident, lang: 'fr' | 'en') {
  return lang === 'fr'
    ? `Alerte TAKATAK. ${i.title}. ${PLAYBOOK[i.kind].doFr[0] ?? ''}. Ouvrez l'application TAKATAK pour confirmer.`
    : `TAKATAK alert. ${i.titleEn}. ${PLAYBOOK[i.kind].doEn[0] ?? ''}. Open the TAKATAK app to confirm.`;
}

const KITCHEN_KINDS: IncidentKind[] = ['order_unaccepted', 'order_unseen', 'device_offline', 'device_muted', 'screen_down', 'screen_waiting', 'courier_waiting', 'pos_failed'];
const FIRST_SCREEN_CALL_NEEDS_VOICE = 'Premier appel en attente de la configuration de Twilio Voice. / First call pending until Twilio Voice is configured.';
const FIRST_SCREEN_CALL_RESERVED = 'Premier appel déjà réservé. Vérifiez le journal des messages pour connaître le résultat. / First call already reserved. Check the message log for its outcome.';
const SCREEN_VOICE_ALREADY_RESERVED = 'Une réservation d’appel existe déjà pour cette destination et cette alerte. / A voice reservation already exists for this destination and incident.';
const FIRST_SCREEN_CALL_RECEIPT_UNAVAILABLE = 'Destination du premier appel réservé à vérifier au prochain passage. / Reserved first-call destination will be checked on the next pass.';
type FirstScreenCallReservation = { at: string; id?: string; destinationFingerprint?: string; definitelyUnsent?: true };
type ScreenVoiceReservation = { id: string; startedAt: number; attempted?: true };
const firstScreenCallFingerprint = (destination: string) => crypto.createHash('sha256').update(destination).digest('hex');

function isScreenDeviceIncident(kind: IncidentKind): boolean {
  return kind === 'device_muted' || SHARED_PHONE_KINDS.includes(kind);
}

async function currentDeviceBinding(i: Incident, s: WatchSettings, now: number): Promise<string | null> {
  if (!i.deviceId) return null;
  if (i.kind === 'screen_waiting' || i.kind === 'screen_down') {
    const screen = await getScreen(i.deviceId);
    if (!screen || screen.locationCode !== i.locationCode) return null;
    if (i.kind === 'screen_down' && !screenIsDown(screenStatus(screen, now))) return null;
    if (i.kind === 'screen_waiting' && screenWaitingSeconds(screen, now, s.unacceptedAfterSec) === null) return null;
    return JSON.stringify([
      screen.createdAt, screen.platform, [...(screen.storeIds ?? [])].sort(),
      i.kind === 'screen_waiting' ? screen.waitingSince : null,
    ]);
  }
  const tablet = await getDevice(i.deviceId);
  if (!tablet || tablet.locationCode !== i.locationCode || tabletSignal(tablet, now).kind !== i.kind) return null;
  return tablet.enrolledAt;
}

async function readDeviceDispatch(i: Incident, s: WatchSettings, readTime: () => number) {
  if (!i.locationCode) return null;
  const scope = await Promise.all([
    getCatalog({ strict: true }), currentDeviceBinding(i, s, readTime()),
    getHours({ strict: true }), getRepo().listStores(),
  ]).catch(() => null);
  if (!scope) return null;
  const [catalog, binding, hours, stores] = scope;
  const location = catalog.locations.find(({ code }) => code === i.locationCode);
  if (binding === null || location?.active === false) return null;
  if (!locationOpen(hours, i.locationCode, brandsAtLocation(stores, i.locationCode), readTime(), foodhubTimeZone())) return null;
  return { binding, phone: location?.phone ?? undefined };
}

/** The first destination for an incident that can be handled by the kitchen. */
export function firstAlertCallTarget(kind: IncidentKind, sharedPhone: string | null, kitchenPhone?: string): { to: string; purpose: 'alert_shared_screen' | 'alert_kitchen' } | null {
  if (!KITCHEN_KINDS.includes(kind)) return null;
  const screen = SHARED_PHONE_KINDS.includes(kind);
  const shared = screen ? normalizePhone(sharedPhone) : null;
  // Legacy catalog values can be invalid. Wait for a valid line before reserving a screen's first call.
  const to = shared ?? (screen ? normalizePhone(kitchenPhone) : kitchenPhone);
  return to ? { to, purpose: shared ? 'alert_shared_screen' : 'alert_kitchen' } : null;
}

type EscalationLevel = 1 | 2 | 3;

function screenEscalationAllowed(i: Incident, settings: WatchSettings, now: number, level: EscalationLevel): boolean {
  const rule = settings.rules[i.kind];
  const afterMin = level === 1 ? settings.smsAfterMin : level === 2 ? settings.callAfterMin : settings.ownerAfterMin;
  return settings.enabled && rule.enabled && rule.escalate
    && minutesSince(i.openedAt, now) >= afterMin
    && (i.severity === 'critical' || !inQuietHours(settings, now, foodhubTimeZone()));
}

const SCREEN_STAGE_SETTLE_MS = 2 * 60_000;
type ScreenStageReservation = { id?: string; startedAt: number; settled?: true };
type ScreenStageDecision = 'dispatch' | 'defer' | 'settled' | 'unconfirmed';

/** A reservation never expires for sending. Its age only bounds how long a later stage waits after a crash. */
function screenStageReservations(i: Incident) {
  const repo = getRepo();
  const owned = new Map<string, ScreenStageReservation>();
  async function stillOpen() {
    const current = await getIncident(i.id);
    return current?.key === i.key && current.locationCode === i.locationCode
      && current.status === 'open' && !current.awaitingFreshDetection;
  }
  return {
    stillOpen,
    async reserve(level: number): Promise<ScreenStageDecision> {
      if (!(await stillOpen())) return 'defer';
      const key = `watch:screen-stage:${i.id}:${level}`;
      const startedAt = Date.now();
      const reservation = { id: crypto.randomUUID(), startedAt };
      if (await repo.claimKv(key, reservation)) {
        try {
          if (!(await stillOpen())) return 'defer';
          owned.set(key, reservation);
          return 'dispatch';
        } finally {
          // A pause or failed check here prevented every provider request for this stage.
          if (!owned.has(key)) await repo.releaseKvIf(key, reservation);
        }
      }
      const previous = await repo.getKv<ScreenStageReservation>(key);
      if (previous?.settled) return 'settled';
      return previous && Number.isFinite(previous.startedAt) && startedAt - previous.startedAt >= SCREEN_STAGE_SETTLE_MS
        ? 'unconfirmed' : 'defer';
    },
    async releaseUnstarted(level: number) {
      const key = `watch:screen-stage:${i.id}:${level}`;
      const reservation = owned.get(key);
      if (!reservation) return;
      // Never settle this reservation after an ambiguous deletion. Another worker may now hold it.
      owned.delete(key);
      await repo.releaseKvIf(key, reservation);
    },
    async settle() {
      // Keep every owned stage in flight until this run finishes checking destinations across stages.
      for (const [key, reservation] of owned) {
        await repo.updateKvIf(key, reservation, { ...reservation, settled: true }).catch(() => {
          console.warn('[foodhub] Watchtower could not settle a screen escalation reservation.');
        });
      }
    },
  };
}

async function escalate(i: Incident, s: WatchSettings, users: FoodHubUser[], now: number, readTime: () => number, quiet: boolean, ordinaryKitchenPhone: (code: string) => Promise<string | undefined>): Promise<boolean> {
  if (i.status !== 'open' || i.awaitingFreshDetection) return false;
  const rule = s.rules[i.kind] ?? { enabled: true, escalate: false };
  if (!rule.escalate || i.severity === 'info') return false;
  if (quiet && i.severity !== 'critical') return false;
  const elapsed = (now - Date.parse(i.openedAt)) / 60000;
  const firstStageDue = elapsed >= s.smsAfterMin;
  const smsDue = firstStageDue && i.level < 1;
  const firstCallDue = firstStageDue && (smsDue || i.screenFirstCallPending);
  const managerCallDue = i.severity === 'critical' && i.level < 2 && elapsed >= s.callAfterMin;
  const ownerStageDue = i.severity === 'critical' && i.level < 3 && elapsed >= s.ownerAfterMin;
  if (!firstCallDue && !managerCallDue && !ownerStageDue) return false;

  // Check each device incident before claiming or sending anything. An earlier incident may have spent time awaiting the provider.
  const deviceAlert = isScreenDeviceIncident(i.kind);
  let deviceDispatch = deviceAlert ? await readDeviceDispatch(i, s, readTime) : null;
  if (deviceAlert && !deviceDispatch) return false;

  // Validate again before the provider attempt. A failed check after an earlier send suspends the rest of that stage.
  let recheckBeforeSend = false;
  const mayContinue = async (fresh = false) => {
    if (!deviceAlert || (!fresh && !recheckBeforeSend)) return true;
    const latest = await readDeviceDispatch(i, s, readTime);
    if (!latest || latest.binding !== deviceDispatch?.binding) return false;
    deviceDispatch = latest;
    recheckBeforeSend = false;
    return true;
  };
  let changed = false;
  const step = (kind: Incident['steps'][number]['kind'], to: string, ok: boolean, message: string, uncertain?: boolean, dispatchId?: string) => {
    i.steps.push({ at: new Date(now).toISOString(), kind, to, ok, message, ...(uncertain ? { uncertain } : {}), ...(dispatchId ? { dispatchId } : {}) });
    changed = true;
  };
  const screenAlert = SHARED_PHONE_KINDS.includes(i.kind);
  const readScreenSettings = () => getWatchSettings({ strict: true }).catch(() => null);
  const dispatchStep = (kind: 'call' | 'sms' | 'owner', to: string, result: SendResult) => {
    step(kind, to, result.ok, result.message, result.uncertain, screenAlert ? crypto.randomUUID() : undefined);
  };
  const reservations = screenAlert ? screenStageReservations(i) : null;
  const note = (message: string) => {
    if (i.steps.some((entry) => entry.kind === 'note' && entry.message === message)) return;
    i.steps.push({ at: new Date(now).toISOString(), kind: 'note', by: 'Watchtower', message });
    changed = true;
  };
  const mayNotify = () => reservations?.stillOpen().catch(() => {
    note('Envois restants suspendus car l’alerte n’a pas pu être vérifiée. / Remaining notifications paused because the incident could not be checked.');
    return false;
  }) ?? true;
  const currentCallRecipient = async (candidate: FoodHubUser) => {
    const user = await getRepo().getUser(candidate.username);
    if (user?.id !== candidate.id || user.role !== candidate.role || !isRecipient(user, i, 'call')) return null;
    return user;
  };

  const releaseUnstarted = async (level: number) => {
    await reservations?.releaseUnstarted(level).catch(() => {
      note('Réservation du palier d’appel à vérifier au prochain passage. / Call stage reservation will be checked on the next pass.');
    });
  };
  let stage: { level: EscalationLevel; previousLevel: number; started: boolean; changed: boolean; stepCount: number } | undefined;
  const resetUnstartedStage = async () => {
    if (!stage || stage.started) return;
    i.level = stage.previousLevel;
    changed = stage.changed || i.steps.length !== stage.stepCount;
    await releaseUnstarted(stage.level);
  };
  const readSupportPhones = async () => {
    if (!screenAlert) return s.supportPhones;
    const settings = await readScreenSettings();
    if (!settings || !screenEscalationAllowed(i, settings, readTime(), stage?.level ?? 1)) {
      await resetUnstartedStage();
      return null;
    }
    return settings.supportPhones.map(normalizePhone).filter((phone): phone is string => Boolean(phone));
  };
  const readDispatchSettings = async () => {
    if (!screenAlert) return s;
    const settings = await readScreenSettings();
    if (!settings || !screenEscalationAllowed(i, settings, readTime(), stage?.level ?? 1)
      || !(await mayNotify()) || !(await mayContinue(true))) return null;
    // Incident and device reads can wait while the owner changes the deadline or destination.
    return readScreenSettings();
  };
  const maySend = async (verifyDestination?: (settings: WatchSettings) => boolean, supportPhone?: string): Promise<'send' | 'recipient-removed' | 'stopped'> => {
    // Read the policy before the final incident and device checks, which still catch an acknowledgement or move.
    const settings = await readDispatchSettings();
    if (!settings || (screenAlert && !screenEscalationAllowed(i, settings, readTime(), stage?.level ?? 1))
      || !(await mayNotify()) || !(await mayContinue(true)) || (verifyDestination && !verifyDestination(settings))) {
      // Once a provider request starts, its claim must not be replayed.
      await resetUnstartedStage();
      return 'stopped';
    }
    if (screenAlert && supportPhone !== undefined && !settings.supportPhones.some((phone) => normalizePhone(phone) === supportPhone)) {
      return 'recipient-removed';
    }
    if (stage) stage.started = true;
    recheckBeforeSend = deviceAlert;
    return 'send';
  };
  const alertSms = async (to: string, body: string, purpose: string) => {
    const permission = await maySend(undefined, purpose === 'alert_support' ? to : undefined);
    if (permission === 'recipient-removed') return false;
    if (permission === 'stopped') return null;
    return sendSms({ to, body }, { purpose, incidentId: i.id });
  };

  const called = new Map<string, number | 'all-stages'>();
  // The old first-call fingerprint remains evidence for screen incidents started before per-destination reservations.
  const firstCallKey = `watch:first-screen-call:${i.id}`;
  let reservedFirstDestination: string | undefined;
  let firstReservationChecked = false;
  const rememberFirstReservation = (receipt: FirstScreenCallReservation | null) => {
    firstReservationChecked = true;
    reservedFirstDestination = receipt?.definitelyUnsent ? undefined : receipt?.destinationFingerprint;
  };
  const call = async (to: string, label: string, lang: 'fr' | 'en', purpose: string, options?: {
    verifyDestination?: (settings: WatchSettings) => boolean;
    firstReservation?: FirstScreenCallReservation;
    recipient?: FoodHubUser;
  }) => {
    const normalized = normalizePhone(to);
    const destination = normalized ?? to;
    const callStage = stage?.level ?? 1;
    const previousCall = called.get(destination);
    if (previousCall === 'all-stages' || previousCall === callStage
      || (reservedFirstDestination && firstScreenCallFingerprint(destination) === reservedFirstDestination)) return 'not-sent';
    const repo = getRepo();
    const key = screenAlert && normalized ? `watch:screen-voice:${i.id}:${firstScreenCallFingerprint(normalized)}` : null;
    const reservation: ScreenVoiceReservation | undefined = key ? { id: crypto.randomUUID(), startedAt: Date.now() } : undefined;
    const releaseVoice = () => key && reservation && repo.releaseKvIf(key, reservation).catch(() => {
      note('Réservation du numéro à vérifier. / Voice reservation could not be released.');
    });
    if (key && reservation) {
      const claimed = await repo.claimKv(key, reservation).catch(() => null);
      if (!claimed) {
        if (claimed === null) {
          // Even if the insert succeeded without its reply, this worker certainly did not start the call.
          await releaseVoice();
        } else {
          const prior = await repo.getKv<ScreenVoiceReservation>(key).catch(() => null);
          if (prior?.attempted || (prior && Date.now() - prior.startedAt >= SCREEN_STAGE_SETTLE_MS)) {
            if (options?.firstReservation) note(SCREEN_VOICE_ALREADY_RESERVED);
            return 'not-sent';
          }
        }
        // A fresh owner could still learn its request was unsent. Leave this rung eligible until the answer is known.
        await resetUnstartedStage();
        return 'stopped';
      }
    }
    if (screenAlert && options?.recipient) {
      // The profile can change while the per-number claim is being stored.
      const recipient = await currentCallRecipient(options.recipient).catch(() => undefined);
      if (!recipient || (normalizePhone(recipient.phone) ?? recipient.phone) !== destination) {
        await releaseVoice();
        return recipient === undefined ? 'recipient-unavailable' : 'not-sent';
      }
      label = recipient.name;
      lang = recipient.prefs?.lang ?? 'fr';
    }
    const stageHadStarted = stage?.started;
    const permission = await maySend(options?.verifyDestination, purpose === 'alert_support' ? destination : undefined);
    if (permission !== 'send') {
      await releaseVoice();
      return permission === 'recipient-removed' ? 'not-sent' : 'stopped';
    }
    const result = await placeCall({ to: destination, say: callText(i, lang), lang }, {
      purpose, incidentId: i.id, ...(screenAlert ? { trackOutcome: true } : {}),
    });
    // A confirmed screen-call refusal leaves the destination eligible in later stages of this pass.
    called.set(destination, screenAlert && result.definitelyUnsent ? callStage : 'all-stages');
    if (result.definitelyUnsent) {
      await releaseVoice();
      if (options?.firstReservation) {
        // Keep the first-rung reservation for backwards compatibility, but allow another rung to call this line.
        await repo.updateKvIf(firstCallKey, options.firstReservation, { ...options.firstReservation, definitelyUnsent: true }).catch(() => {
          console.warn('[foodhub] Watchtower could not store the definite first-call refusal.');
        });
      }
    } else if (key && reservation) {
      // An accepted or ambiguous request keeps the incident and number reserved across later rungs and restarts.
      await repo.updateKvIf(key, reservation, { ...reservation, attempted: true }).catch(() => {
        console.warn('[foodhub] Watchtower could not store the voice reservation outcome.');
      });
    }
    const attempted = Boolean(normalized) && !result.skipped;
    if (!attempted && stage) stage.started = stageHadStarted ?? false;
    dispatchStep('call', `${label} (${maskContact(destination)})`, result);
    return attempted ? 'attempted' : 'not-sent';
  };

  const reserve = async (level: EscalationLevel, firstSettings?: WatchSettings): Promise<ScreenStageDecision> => {
    if (!reservations) return 'dispatch';
    const settings = firstSettings ?? await readScreenSettings();
    if (!settings || !screenEscalationAllowed(i, settings, readTime(), level)) return 'defer';
    try {
      const decision = await reservations.reserve(level);
      if (decision !== 'dispatch') return decision;
      // Even a stage with no current recipients must wait if the owner extended its deadline during the claim.
      const latest = await readScreenSettings();
      if (latest && screenEscalationAllowed(i, latest, readTime(), level)) return 'dispatch';
      await releaseUnstarted(level);
      return 'defer';
    } catch {
      note('Réservation de l’escalade à vérifier au prochain passage. / Escalation reservation will be checked on the next pass.');
      return 'defer';
    }
  };
  const advance = (level: EscalationLevel, decision: ScreenStageDecision) => {
    if (deviceAlert && decision === 'dispatch') {
      stage = { level, previousLevel: i.level, started: false, changed, stepCount: i.steps.length };
    }
    i.level = level;
    changed = true;
    if (decision === 'unconfirmed') {
      note(`Palier ${level + 1} déjà réservé. Vérifiez son résultat dans le journal des messages. / Stage ${level + 1} already reserved. Check its outcome in the message log.`);
    }
  };

  try {
    // Refresh the shared destination before reserving any stage so a failed read can retry next tick.
    const routing = screenAlert && firstCallDue ? await readScreenSettings() : s;
    if (!routing) return changed;
    if (screenAlert && firstCallDue && !screenEscalationAllowed(i, routing, readTime(), 1)) return changed;
    const firstStage = smsDue ? await reserve(1, routing) : 'dispatch';
    if (firstStage === 'defer') return changed;
    if (firstCallDue) {
      const kitchen = deviceAlert ? deviceDispatch?.phone : i.locationCode ? await ordinaryKitchenPhone(i.locationCode) : undefined;
      const target = firstAlertCallTarget(i.kind, routing.screenAlertPhone, kitchen);
      const waitingForVoice = screenAlert && Boolean(target) && !callConfigured();
      if (target && !waitingForVoice) {
        // Keep the claim across ticks and restarts, including when Twilio's reply is uncertain.
        const destination = normalizePhone(target.to) ?? target.to;
        const firstReservation: FirstScreenCallReservation = {
          at: new Date(now).toISOString(), id: crypto.randomUUID(), destinationFingerprint: firstScreenCallFingerprint(destination),
        };
        const repo = getRepo();
        const claimed = deviceAlert ? await repo.claimKv(firstCallKey, firstReservation).catch(() => null) : true;
        const receipt = claimed === false ? await repo.getKv<FirstScreenCallReservation>(firstCallKey).catch(() => null) : undefined;
        if (claimed === null || receipt === null) {
          if (!i.screenFirstCallPending) { i.screenFirstCallPending = true; changed = true; }
          if (receipt === null) {
            note(FIRST_SCREEN_CALL_RECEIPT_UNAVAILABLE);
            return changed;
          }
        } else {
          if (claimed) {
            const verifyDestination = screenAlert ? (latest: WatchSettings) => {
              const current = firstAlertCallTarget(i.kind, latest.screenAlertPhone, deviceDispatch?.phone);
              return current?.purpose === target.purpose && (normalizePhone(current.to) ?? current.to) === destination;
            } : undefined;
            const outcome = await call(destination, target.purpose === 'alert_shared_screen' ? 'screen hotline' : i.locationCode ?? 'kitchen', 'fr', target.purpose, {
              verifyDestination, firstReservation: deviceAlert ? firstReservation : undefined,
            });
            if (outcome === 'stopped') {
              if (deviceAlert) {
                await repo.releaseKvIf(firstCallKey, firstReservation).catch(() => {
                  console.warn('[foodhub] Watchtower could not release an unstarted first phone reservation.');
                });
                await releaseUnstarted(1);
              }
              return changed;
            }
            firstReservationChecked = true;
          } else {
            // Earlier claims did not record a destination. They still block a first-call replay.
            rememberFirstReservation(receipt ?? null);
            // Another tick may have released its unstarted SMS stage after the separately claimed voice attempt.
            if (smsDue) recheckBeforeSend = deviceAlert;
            note(FIRST_SCREEN_CALL_RESERVED);
          }
          if (i.screenFirstCallPending) { delete i.screenFirstCallPending; changed = true; }
        }
      } else if (screenAlert) {
        if (!i.screenFirstCallPending) { i.screenFirstCallPending = true; changed = true; }
        if (waitingForVoice && !i.steps.some((entry) => entry.kind === 'note' && entry.message === FIRST_SCREEN_CALL_NEEDS_VOICE)) {
          i.steps.push({ at: new Date(now).toISOString(), kind: 'note', by: 'Watchtower', message: FIRST_SCREEN_CALL_NEEDS_VOICE });
          changed = true;
        }
      }
    }
    if (smsDue) {
      if (!(await mayContinue())) {
        // Only the separately claimed voice request may have started. No SMS in this stage has started.
        await releaseUnstarted(1);
        return changed;
      }
      advance(1, firstStage);
      if (firstStage !== 'dispatch') return changed;
      const to = recipients(users, i, ['manager'], 'sms');
      const list = to.length ? to : recipients(users, i, ['owner'], 'sms');
      for (const u of list) {
        const r = await alertSms(u.phone!, smsText(i, u.prefs?.lang ?? 'fr'), 'alert');
        if (!r) return changed;
        dispatchStep('sms', `${u.name} (${maskContact(u.phone!)})`, r);
      }
      if (i.severity === 'critical') {
        const supportPhones = await readSupportPhones();
        if (!supportPhones) return changed;
        for (const p of supportPhones) {
          const r = await alertSms(p, smsText(i, 'fr'), 'alert_support');
          if (r === false) continue;
          if (!r) return changed;
          dispatchStep('sms', `support (${maskContact(p)})`, r);
        }
      }
      if (!list.length) step('sms', '—', false, 'Aucun gérant de garde avec un cellulaire. / No manager on duty with a phone.');
    }
    if (screenAlert && !firstReservationChecked && (managerCallDue || ownerStageDue)) {
      // A previous tick may have stored the first call and advanced the incident before this rung became due.
      try {
        rememberFirstReservation(await getRepo().getKv<FirstScreenCallReservation>(firstCallKey));
      } catch {
        note(FIRST_SCREEN_CALL_RECEIPT_UNAVAILABLE);
        return changed;
      }
    }
    if (managerCallDue) {
      if (!(await mayContinue())) return changed;
      const permission = await reserve(2);
      if (permission === 'defer') return changed;
      if (permission !== 'dispatch') {
        advance(2, permission);
        return changed;
      }
      if (deviceAlert) advance(2, permission);
      const to = recipients(users, i, ['manager'], 'call');
      let attempted = false;
      for (const candidate of (to.length ? to : recipients(users, i, ['owner'], 'call')).slice(0, 2)) {
        const user = await currentCallRecipient(candidate).catch(() => undefined);
        if (user === null) continue;
        const outcome = user ? await call(user.phone!, user.name, user.prefs?.lang ?? 'fr', 'alert', { recipient: user }) : 'recipient-unavailable';
        if (outcome === 'recipient-unavailable') {
          if (attempted) break;
          // No request started. Give back only our own reservation so the stage can retry.
          await resetUnstartedStage();
          return changed;
        }
        if (outcome === 'stopped') return changed;
        if (outcome === 'attempted') attempted = true;
      }
      if (screenAlert && !attempted) {
        const settings = await readScreenSettings();
        if (!settings || !screenEscalationAllowed(i, settings, readTime(), 2)) {
          await resetUnstartedStage();
          return changed;
        }
      }
      if (!deviceAlert) advance(2, permission);
    }
    if (ownerStageDue) {
      if (!(await mayContinue())) return changed;
      const permission = await reserve(3);
      if (permission === 'defer') return changed;
      advance(3, permission);
      if (permission !== 'dispatch') return changed;
      let recipientUnavailable = false;
      for (const u of recipients(users, i, ['owner'])) {
        const shouldCall = u.prefs?.alertCall !== false;
        const lang = u.prefs?.lang ?? 'fr';
        if (u.prefs?.alertSms !== false) {
          const r = await alertSms(u.phone!, `${smsText(i, lang)}\n(${Math.round(elapsed)} min sans réponse / no answer)`, 'alert_owner');
          if (!r) return changed;
          dispatchStep('owner', `${u.name} (${maskContact(u.phone!)})`, r);
        }
        if (!shouldCall) continue;
        // A prior send may have waited while this owner changed their preferences.
        const user = await currentCallRecipient(u).catch(() => undefined);
        if (user === undefined) {
          recipientUnavailable = true;
          continue;
        }
        if (!user) continue;
        const outcome = await call(user.phone!, user.name, user.prefs?.lang ?? 'fr', 'alert_owner', { recipient: user });
        if (outcome === 'stopped') return changed;
        if (outcome === 'recipient-unavailable') recipientUnavailable = true;
      }
      const supportPhones = await readSupportPhones();
      if (!supportPhones) return changed;
      for (const p of supportPhones) {
        if (await call(p, 'support', 'fr', 'alert_support') === 'stopped') return changed;
      }
      // Other contacts may still be reached. Only retry a persistent screen stage with no started request.
      if (screenAlert && recipientUnavailable) await resetUnstartedStage();
    }
    return changed;
  } finally {
    await reservations?.settle();
  }
}

// ---------- the run ----------

export interface WatchReport {
  at: string; trigger: string; ran: boolean; detections: number; opened: number; updated: number; resolved: number; escalated: number; open: number;
  /** The relay list failed to load while other incident checks ran. */
  relayUnavailable?: true;
  /** Opening hours failed to load, so relay monitoring could not be evaluated. */
  hoursUnavailable?: true;
}

function canReopenIncident(i: Incident, now: number): boolean {
  const recentlyResolved = now - Date.parse(i.resolvedAt ?? '') < 10 * 60_000;
  if (i.status !== 'resolved' || i.successorReserved || i.resolvedBy !== 'auto' || !recentlyResolved) return false;
  return i.kind !== 'device_offline' || !i.steps.some((step) => step.kind === 'resolved' && step.at === i.resolvedAt && step.deviceOfflineResolution === 'heartbeat-restored');
}

/** Concurrent readers of the same predecessor must try the same insert before any call. */
function nextScreenIncidentId(key: string, predecessorId?: string): string {
  const hash = crypto.createHash('sha256').update(JSON.stringify([key, predecessorId ?? null])).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export async function runWatch(opts: { trigger?: string; force?: boolean; now?: number } = {}): Promise<WatchReport> {
  const now = opts.now ?? Date.now();
  const readTime = opts.now === undefined ? Date.now : () => now;
  const repo = getRepo();
  const empty = (ran: boolean): WatchReport => ({ at: new Date(now).toISOString(), trigger: opts.trigger ?? 'manual', ran, detections: 0, opened: 0, updated: 0, resolved: 0, escalated: 0, open: 0 });
  const s = await getWatchSettings({ strict: true });
  if (!s.enabled) return empty(false);
  const last = await repo.getKv<{ at: string }>(LAST_KEY).catch(() => null);
  if (!opts.force && last && now - Date.parse(last.at) < 20_000) return empty(false);
  const g = globalThis as unknown as { __takatakWatchRunning?: number };
  if (g.__takatakWatchRunning && now - g.__takatakWatchRunning < 60_000) return empty(false);
  g.__takatakWatchRunning = now;
  try {
    await repo.setKv(LAST_KEY, { at: new Date(now).toISOString() });
    const report = empty(true);
    const { detections, nativeTablets, nativeTabletsReadAt, inactiveLocations, relayUnavailable, hoursUnavailable } = await detect(s, now, opts.now);
    if (relayUnavailable) report.relayUnavailable = true;
    if (hoursUnavailable) report.hoursUnavailable = true;
    const missingRelayEvidence = (i: Incident) => (relayUnavailable || hoursUnavailable) && (i.kind === 'screen_down' || i.kind === 'screen_waiting');
    report.detections = detections.length;
    const [recentDocs, activeScreenDocs] = await Promise.all([
      repo.listDocs<Incident>(INCIDENTS, { since: new Date(now - 3 * 86400_000).toISOString(), limit: 2000 }),
      repo.listDocs<Incident>(INCIDENTS, { kinds: SHARED_PHONE_KINDS, statuses: ACTIVE_INCIDENT_STATUSES, limit: 2000 }),
    ]);
    const all = recentDocs.map((d) => d.data);
    const live = new Map(all.filter((i) => i.status !== 'resolved' && !SHARED_PHONE_KINDS.includes(i.kind)).map((i) => [i.key, i]));
    for (const { data } of activeScreenDocs) if (!live.has(data.key)) live.set(data.key, structuredClone(data));
    const newest = new Map([...all].reverse().map((i) => [i.key, i.id]));
    const recentlyResolved = new Map(all.filter((i) => canReopenIncident(i, now)).map((i) => [i.key, i]));
    const seen = new Set<string>();
    const iso = new Date(now).toISOString();
    const fresh: Incident[] = [];
    const dirty = new Map<string, Incident>();

    for (const d of detections) {
      seen.add(d.key);
      const screenIncident = SHARED_PHONE_KINDS.includes(d.kind);
      let cur = live.get(d.key) ?? recentlyResolved.get(d.key);
      let predecessorId = cur?.id;
      let resolvedPredecessor: Incident | undefined;
      let closingRelocation = false;
      if (screenIncident && (!cur || cur.status === 'resolved' || newest.get(d.key) !== cur.id)) {
        const [previous] = await repo.listDocs<Incident>(INCIDENTS, { keys: [d.key], limit: 1 });
        const latest = previous?.data;
        predecessorId = latest?.id;
        cur = latest && (latest.status !== 'resolved' || canReopenIncident(latest, now)) ? structuredClone(latest) : undefined;
        // A more recent worker may already have resolved the outage after this observation.
        if (latest && (latest.updatedAt > iso || (latest.resolvedAt && latest.resolvedAt >= iso))) continue;
        if (!cur && latest?.status === 'resolved') resolvedPredecessor = latest;
      }
      if (screenIncident && cur && cur.updatedAt > iso) continue;
      if (cur && cur.status !== 'resolved' && d.kind === 'device_offline' && d.deviceId
        && nativeTabletResolution(cur, nativeTablets.get(d.deviceId), nativeTabletsReadAt) === 'heartbeat-restored') {
        // Let the closure pass record the intervening heartbeat. A later tick can open the new outage.
        live.set(d.key, cur);
        seen.delete(d.key);
        continue;
      }
      if (cur && d.deviceId && (cur.locationCode ?? null) !== (d.locationCode ?? null)) {
        // The device keeps its ID, but each occurrence and its calls belong to their original kitchen.
        const wasOpen = cur.status !== 'resolved';
        const nativeReassignment = cur.kind === 'device_offline';
        const previous: Incident = wasOpen ? {
          ...cur, status: 'resolved', resolvedAt: iso, resolvedBy: 'Watchtower', updatedAt: iso,
          steps: [...cur.steps, {
            at: iso, kind: 'resolved', by: 'Watchtower', message: DEVICE_OFFLINE_RESOLUTIONS.reassigned.message.join(' / '),
            ...(nativeReassignment ? { deviceOfflineResolution: 'reassigned' } : {}),
          }],
        } : cur;
        if (screenIncident) {
          if (wasOpen && cur.awaitingFreshDetection) {
            if (await saveIncident(previous)) { live.set(d.key, previous); report.resolved++; }
            continue;
          }
          // Close the old occurrence and reserve its successor together, before opening or calling the destination.
          resolvedPredecessor = previous;
          closingRelocation = wasOpen;
        } else if (wasOpen) {
          live.set(d.key, previous);
          dirty.set(previous.id, previous);
          report.resolved++;
        }
        cur = undefined;
      }
      if (cur) {
        if (cur.awaitingFreshDetection) {
          cur.severity = d.severity;
          delete cur.awaitingFreshDetection;
        }
        const up = SEV[d.severity] > SEV[cur.severity];
        const reopened = cur.status === 'resolved';
        const unsnoozed = cur.status === 'snoozed' && cur.snoozedUntil && Date.parse(cur.snoozedUntil) <= now;
        // orderId follows the detection: store_unmapped points at its oldest waiting order, which changes as they are handled.
        Object.assign(cur, { title: d.title, titleEn: d.titleEn, detail: d.detail ?? cur.detail, detailEn: d.detailEn ?? cur.detailEn, orderId: d.orderId ?? cur.orderId, lastSeenAt: iso, updatedAt: iso, customer: d.customer ?? cur.customer });
        if (up) { cur.severity = d.severity; cur.count += 1; if (cur.status === 'acknowledged') { cur.status = 'open'; cur.steps.push({ at: iso, kind: 'reopened', message: 'Plus grave — réouvert / Got worse — reopened' }); } }
        if (reopened) { cur.status = 'open'; cur.resolvedAt = null; cur.resolvedBy = null; cur.steps.push({ at: iso, kind: 'reopened', message: 'Le problème est revenu / Problem came back' }); }
        if (unsnoozed) { cur.status = 'open'; cur.snoozedUntil = null; cur.steps.push({ at: iso, kind: 'reopened', message: 'Fin de la sourdine / Snooze ended' }); }
        if (screenIncident) live.set(d.key, cur);
        dirty.set(cur.id, cur);
        report.updated++;
      } else {
        const p = PLAYBOOK[d.kind];
        // Exact-key reads are ordered by opening time. Keep a successor newer even on a same-millisecond move.
        const openedAt = resolvedPredecessor && resolvedPredecessor.openedAt >= iso
          ? new Date(Date.parse(resolvedPredecessor.openedAt) + 1).toISOString() : iso;
        const i: Incident = {
          id: screenIncident ? nextScreenIncidentId(d.key, predecessorId) : crypto.randomUUID(), key: d.key, kind: d.kind, severity: d.severity, status: 'open', title: d.title, titleEn: d.titleEn, detail: d.detail, detailEn: d.detailEn,
          locationCode: d.locationCode ?? null, brandName: d.brandName ?? null, channel: d.channel ?? null, orderId: d.orderId ?? null, storeId: d.storeId ?? null, deviceId: d.deviceId ?? null,
          openedAt, updatedAt: iso, lastSeenAt: iso, level: 0, steps: [{ at: iso, kind: 'opened', message: KIND_LABEL[d.kind].fr }],
          explanation: `${p.fr}\n\n${p.en}`, suggestions: p.doFr, customer: d.customer ?? null, count: 1,
        };
        if (screenIncident) {
          // A manual reopen and the next generation compete on the last resolved record's revision.
          // The reservation survives a failed insert, so a later tick can use the same successor ID.
          if (resolvedPredecessor && (closingRelocation || !resolvedPredecessor.successorReserved)) {
            const { severity, title, titleEn, detail, detailEn, locationCode, brandName, channel, orderId, storeId, deviceId, lastSeenAt } = i;
            const successorDetection = { severity, title, titleEn, detail, detailEn, locationCode, brandName, channel, orderId, storeId, deviceId, lastSeenAt };
            if (!(await saveIncident({ ...resolvedPredecessor, successorReserved: true, successorDetection }))) continue;
          }
          if (closingRelocation && resolvedPredecessor) { live.set(d.key, resolvedPredecessor); report.resolved++; }
          i.revision = crypto.randomUUID();
          // The winner will escalate. A loser defers to the persisted row on the next pass.
          if (!(await repo.insertDocIfAbsent(INCIDENTS, incidentDoc(i)))) continue;
        }
        fresh.push(i);
        dirty.set(i.id, i);
        report.opened++;
      }
    }
    // Problems that went away close by themselves.
    for (const i of live.values()) {
      if (seen.has(i.key)) continue;
      if (SHARED_PHONE_KINDS.includes(i.kind) && i.updatedAt > iso) continue;
      const disabledKitchen = i.locationCode && isScreenDeviceIncident(i.kind) && inactiveLocations.has(i.locationCode);
      if (!disabledKitchen && missingRelayEvidence(i)) continue;
      const deviceOfflineResolution = !disabledKitchen && i.kind === 'device_offline'
        ? nativeTabletResolution(i, i.deviceId ? nativeTablets.get(i.deviceId) : undefined, nativeTabletsReadAt)
        : undefined;
      // Keep the outage and its call reservations when the kitchen closes. The dispatch guard checks service hours.
      if (deviceOfflineResolution === 'monitoring-hours-ended' && s.rules.device_offline.enabled) continue;
      // Retain the outage and its call reservations while the schedule is unavailable.
      if (hoursUnavailable && i.kind === 'device_offline' && !disabledKitchen
        && deviceOfflineResolution !== 'heartbeat-restored' && deviceOfflineResolution !== 'reassigned') continue;
      Object.assign(i, { status: 'resolved', resolvedAt: iso, resolvedBy: 'auto', updatedAt: iso });
      i.steps.push({
        at: iso, kind: 'resolved', by: 'auto',
        message: disabledKitchen ? INACTIVE_KITCHEN_CLOSURE : deviceOfflineResolution ? DEVICE_OFFLINE_RESOLUTIONS[deviceOfflineResolution].message.join(' / ') : 'Réglé / Fixed',
        ...(disabledKitchen ? { resolutionReason: 'inactive-kitchen' } : {}),
        ...(deviceOfflineResolution ? { deviceOfflineResolution } : {}),
      });
      dirty.set(i.id, i);
      report.resolved++;
    }

    // New warning / critical incidents → team chat; Claude explains the first few.
    for (const i of fresh) {
      if (i.severity === 'info') continue;
      if (s.postToChat) {
        const r = await postToChat({ title: i.title, text: [i.detail, PLAYBOOK[i.kind].doFr[0]].filter(Boolean).join('\n'), severity: i.severity, link: `${publicBaseUrl()}/alerts?i=${i.id}` }, { purpose: 'alert', incidentId: i.id });
        if (!r.skipped) i.steps.push({ at: iso, kind: 'chat', to: 'team chat', ok: r.ok, message: r.message });
      }
    }
    if (s.aiExplain && aiConfigured()) {
      for (const i of fresh.filter((x) => x.severity !== 'info').slice(0, 2)) {
        const text = await explainIncident(i, { location: i.locationCode, brand: i.brandName, channel: i.channel, playbook: PLAYBOOK[i.kind].fr });
        if (text) { i.explanation = text; i.steps.push({ at: iso, kind: 'ai', message: 'Explication par Claude / Explained by Claude' }); }
      }
    }

    // Late orders: courtesy text when allowed and possible.
    if (s.autoTextLateCustomers) {
      for (const i of dirty.values()) {
        if (i.kind !== 'order_late' || i.status !== 'open' || !i.customer?.phone || i.steps.some((x) => x.kind === 'customer_sms')) continue;
        const order = i.orderId ? await repo.getOrder(i.orderId) : null;
        if (!order || !customerContact(order).canSms) continue;
        const r = await sendSms({ to: i.customer.phone, body: i.customer.draftFr ?? '' }, { purpose: 'customer_late', incidentId: i.id, orderId: i.orderId ?? undefined, by: 'Watchtower' });
        i.steps.push({ at: iso, kind: 'customer_sms', to: maskContact(i.customer.phone), ok: r.ok, message: r.message, by: 'Watchtower' });
      }
    }

    const quiet = inQuietHours(s, now, foodhubTimeZone());
    const users = await repo.listUsers();
    let ordinaryCatalog: ReturnType<typeof getCatalog> | undefined;
    const ordinaryKitchenPhone = async (code: string) => {
      ordinaryCatalog ??= getCatalog();
      return (await ordinaryCatalog).locations.find((location) => location.code === code)?.phone ?? undefined;
    };
    const dispatchResults = new Map<string, Incident['steps']>();
    for (const i of dirty.values()) {
      const screenIncident = SHARED_PHONE_KINDS.includes(i.kind);
      // Persist the current status before escalation. A late writer must not overwrite a resolution or send from a stale snapshot.
      if (screenIncident && !(await saveIncident(i))) { dirty.delete(i.id); continue; }
      const stepCount = i.steps.length;
      if (!missingRelayEvidence(i) && await escalate(i, s, users, now, readTime, quiet, ordinaryKitchenPhone)) {
        report.escalated++;
        const dispatched = i.steps.slice(stepCount).filter((entry) => entry.dispatchId);
        if (dispatched.length) dispatchResults.set(i.id, dispatched);
      } else if (screenIncident) dirty.delete(i.id);
    }
    // Open incidents not touched this run can still need the next escalation step.
    for (const i of live.values()) if (!SHARED_PHONE_KINDS.includes(i.kind) && !dirty.has(i.id) && !missingRelayEvidence(i) && (await escalate(i, s, users, now, readTime, quiet, ordinaryKitchenPhone))) dirty.set(i.id, i);

    for (const i of dirty.values()) {
      if (await saveIncident(i)) continue;
      const dispatched = dispatchResults.get(i.id);
      if (dispatched) await appendDispatchResults(i, dispatched).catch(() => {
        console.warn('[foodhub] Watchtower could not save a dispatch result after a concurrent incident update.');
      });
    }
    for (const i of fresh.filter((x) => x.severity === 'critical')) {
      await logActivity({ actor: 'Watchtower', source: 'automation', kind: 'incident', action: i.kind, status: 'info', locationCode: i.locationCode, brandName: i.brandName, orderId: i.orderId, summary: i.titleEn });
    }
    report.open = [...live.values(), ...fresh].filter((i) => i.status === 'open' || i.status === 'acknowledged').length;
    if (!relayUnavailable && !hoursUnavailable && (report.trigger === 'timer' || report.trigger === 'cron')) {
      const sha = validatedReleaseSha(releaseSha());
      const completion: WatchBackgroundCompletion = { at: new Date().toISOString(), trigger: report.trigger, ...(sha ? { sha } : {}) };
      // Diagnostic only. The existing watch:last marker still controls throttling and liveness.
      await repo.setKv(WATCH_BACKGROUND_COMPLETION_KEY, completion).catch(() => undefined);
    }
    return report;
  } finally {
    g.__takatakWatchRunning = 0;
  }
}

// ---------- people actions ----------

export class SupersededIncidentError extends Error {}

/** Recover the same reserved generation an interrupted Watchtower run would have inserted. */
function reservedSuccessor(i: Incident, iso: string): Incident {
  const detection = i.successorDetection;
  if (!detection || (detection.locationCode ?? null) !== (i.locationCode ?? null)) {
    throw new SupersededIncidentError('Vérifiez l’alerte depuis la cuisine de destination. / Review the alert from the destination kitchen.');
  }
  const p = PLAYBOOK[i.kind];
  return {
    ...detection, id: nextScreenIncidentId(i.key, i.id), key: i.key, kind: i.kind, status: 'open',
    explanation: `${p.fr}\n\n${p.en}`, suggestions: p.doFr,
    openedAt: iso, updatedAt: iso, revision: crypto.randomUUID(), level: 0, count: 1, awaitingFreshDetection: true,
    steps: [{ at: iso, kind: 'opened', message: KIND_LABEL[i.kind].fr }],
  };
}

type IncidentChange = void | Incident | false;

async function changeIncident(id: string, apply: (i: Incident) => IncidentChange | Promise<IncidentChange>): Promise<Incident | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const i = await getIncident(id);
    if (!i) return null;
    const materialized = await apply(i);
    if (materialized === false) return i;
    if (materialized) return materialized;
    if (await saveIncident(i)) return i;
  }
  throw new Error('Watchtower incident changed while saving. Try again.');
}

async function appendDispatchResults(source: Incident, dispatched: Incident['steps']): Promise<void> {
  await changeIncident(source.id, (current) => {
    if (current.key !== source.key || (current.locationCode ?? null) !== (source.locationCode ?? null)) return false;
    const saved = new Set(current.steps.map((entry) => entry.dispatchId));
    const missing = dispatched.filter((entry) => !saved.has(entry.dispatchId));
    if (!missing.length) return false;
    // Retain the newer action and escalation state. The network request has already happened.
    current.steps.push(...missing);
  });
}

export async function actOnIncident(id: string, action: 'ack' | 'resolve' | 'snooze' | 'note' | 'reopen', actor: Actor, opts: { minutes?: number; note?: string } = {}): Promise<Incident | null> {
  const iso = new Date().toISOString();
  const i = await changeIncident(id, async (original) => {
    let current = original;
    if (SHARED_PHONE_KINDS.includes(current.kind) && current.status === 'resolved' && (action === 'reopen' || action === 'snooze')) {
      const [latest] = await getRepo().listDocs<Incident>(INCIDENTS, { keys: [current.key], limit: 1 });
      if (latest?.id !== current.id) {
        throw new SupersededIncidentError('Une alerte plus récente prend le relais. / A newer alert has taken over.');
      }
      if (current.successorReserved) current = reservedSuccessor(current, iso);
    }
    if (action === 'ack') { if (current.status === 'open' || current.status === 'snoozed') Object.assign(current, { status: 'acknowledged', ackBy: actor.name, ackAt: iso }); current.steps.push({ at: iso, kind: 'ack', by: actor.name, message: 'Pris en charge / On it' }); }
    if (action === 'resolve') { Object.assign(current, { status: 'resolved', resolvedAt: iso, resolvedBy: actor.name }); current.steps.push({ at: iso, kind: 'resolved', by: actor.name, message: opts.note || 'Réglé / Fixed' }); }
    if (action === 'snooze') { const m = Math.max(5, Math.min(240, Math.round(opts.minutes ?? 30))); Object.assign(current, { status: 'snoozed', snoozedUntil: new Date(Date.now() + m * 60_000).toISOString() }); current.steps.push({ at: iso, kind: 'snooze', by: actor.name, message: `Sourdine ${m} min / Snoozed ${m} min` }); }
    if (action === 'reopen') { Object.assign(current, { status: 'open', resolvedAt: null, resolvedBy: null, snoozedUntil: null }); current.steps.push({ at: iso, kind: 'reopened', by: actor.name }); }
    if (action === 'note' && opts.note) current.steps.push({ at: iso, kind: 'note', by: actor.name, message: opts.note.slice(0, 500) });
    current.updatedAt = iso;
    if (current !== original) {
      if (!(await getRepo().insertDocIfAbsent(INCIDENTS, incidentDoc(current)))) {
        throw new SupersededIncidentError('Une alerte plus récente prend le relais. / A newer alert has taken over.');
      }
      return current;
    }
  });
  if (i && action !== 'note') await logActivity({ actor: actor.name, source: actor.source, kind: 'incident', action: `incident_${action}`, status: 'success', locationCode: i.locationCode, orderId: i.orderId, summary: `${actor.name}: ${action} — ${i.titleEn}` });
  return i && visibleIncident(i);
}

export async function addIncidentStep(id: string, step: Incident['steps'][number]): Promise<void> {
  await changeIncident(id, (i) => {
    i.steps.push(step);
    i.updatedAt = new Date().toISOString();
  });
}

export function isOpenStatus(s: IncidentStatus) { return s === 'open' || s === 'acknowledged'; }
