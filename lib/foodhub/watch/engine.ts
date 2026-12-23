// Watchtower engine: detect → open / update / resolve incidents → escalate.
// Runs on every sync (cron or dashboard), and at most every 20 s from the live pulse that every open
// screen polls — so it keeps watching as long as one screen is open or the cron runs.
import crypto from 'node:crypto';
import { logActivity, type Actor } from '../activity';
import { getAdapter } from '../adapters';
import { isRelayStore } from '../adapters/relay';
import { CHANNEL_LABELS, publicBaseUrl } from '../config';
import { lastOrderTimes } from '../order-retry';
import { getCatalog, seedCatalog } from '../catalog';
import { deadlineFor } from '../deadline';
import { inboxSummary } from '../inbox';
import { effectiveHours, getHours, holidaysFor, isOpenAt, localDate, openIntervals } from '../hours';
import { DEVICE_OFFLINE_AFTER_MS, deviceHeartbeatAt, deviceSilentSince, listDevices } from '../identity/devices';
import { isScreenCapture } from '../screen-capture-binding';
import { getScreen, listScreens, SCREEN_PLATFORM_LABEL, screenStatus, type PlatformScreen } from '../screens';
import { aiConfigured, callConfigured, maskContact, normalizePhone, OUTBOX, type OutboxEntry, placeCall, postToChat, sendSms } from '../notify';
import { listCases, RECOVERABLE } from '../recon/engine';
import { getRepo } from '../repo';
import { isWaitingScheduled } from '../scheduling';
import type { SyncReport } from '../sync';
import { foodhubTimeZone, localParts, localTimestamp } from '../time';
import type { ChannelKey, ChannelStore, FoodHubUser, HoursConfig, PlatformStatus, StoredOrder } from '../types';
import { explainIncident, PLAYBOOK } from './ai';
import { customerContact, lateMessage } from './customer';
import { DEFAULT_RULES, DEFAULT_WATCH, INCIDENT_KINDS, KIND_LABEL, WATCH_BACKGROUND_COMPLETION_KEY, type Incident, type IncidentKind, type IncidentStatus, type Severity, type WatchBackgroundCompletion, type WatchSettings, type TabletResolution } from './types';

export const INCIDENTS = 'incidents';
const SETTINGS_KEY = 'watch:settings';
const LAST_KEY = 'watch:last';
const SEV: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };
const OPEN_ORDER: StoredOrder['status'][] = ['new', 'accepted', 'ready', 'dispatched'];

// ---------- settings ----------

export function readStoredWatchSettings() {
  return getRepo().getKv<Partial<WatchSettings>>(SETTINGS_KEY);
}

export async function getWatchSettings(opts: { strict?: boolean } = {}): Promise<WatchSettings> {
  const read = readStoredWatchSettings();
  const stored = (await (opts.strict ? read : read.catch(() => null))) ?? {};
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

export async function saveWatchSettings(patch: Partial<WatchSettings>, actor: Actor): Promise<WatchSettings> {
  const cur = await getWatchSettings();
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
  await getRepo().setKv(SETTINGS_KEY, next);
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'watch_settings', status: 'success', summary: `Watchtower rules saved (SMS after ${next.smsAfterMin} min, call after ${next.callAfterMin} min, owner after ${next.ownerAfterMin} min)` });
  return next;
}

// ---------- incidents store ----------

const SCREEN_INCIDENTS: IncidentKind[] = ['screen_down', 'screen_waiting'];

export async function listIncidents(filter: { id?: string; status?: IncidentStatus[]; since?: string; limit?: number; locationCodes?: string[]; activeScreens?: boolean } = {}): Promise<Incident[]> {
  const repo = getRepo();
  // The history window applies to fixed alerts. A screen can still need a person days
  // after the first detection. Keep explicit links and historical queries date-bound.
  const includeScreens = filter.activeScreens && filter.since && !filter.id;
  const limit = filter.limit ?? 500;
  const [recent, ongoing] = await Promise.all([
    repo.listDocs<Incident>(INCIDENTS, { since: filter.since, ids: filter.id ? [filter.id] : undefined, limit }),
    includeScreens ? repo.listDocs<Incident>(INCIDENTS, {
      kinds: SCREEN_INCIDENTS, statuses: ['open', 'acknowledged', 'snoozed'], limit,
    }) : [],
  ]);
  // Even an outage inside the time window may have fallen off the latest page.
  // Keep the normal page's status when an incident is present in both reads.
  let list = [...new Map([...ongoing, ...recent].map(d => [d.id, d.data])).values()];
  if (filter.id) list = list.filter((i) => i.id === filter.id);
  if (filter.status?.length) list = list.filter((i) => filter.status!.includes(i.status));
  if (filter.locationCodes?.length) list = list.filter((i) => !i.locationCode || filter.locationCodes!.includes(i.locationCode));
  return list.sort((a, b) => SEV[b.severity] - SEV[a.severity] || b.openedAt.localeCompare(a.openedAt));
}

export async function getIncident(id: string): Promise<Incident | null> {
  return (await getRepo().getDoc<Incident>(INCIDENTS, id))?.data ?? null;
}

const incidentDoc = (i: Incident) => ({ id: i.id, key: i.key, at: i.openedAt, data: i });

async function saveIncident(i: Incident) {
  await getRepo().putDocs<Incident>(INCIDENTS, [incidentDoc(i)]);
  return i;
}

// ---------- detection ----------

interface Detection {
  key: string; kind: IncidentKind; severity: Severity;
  title: string; titleEn: string; detail?: string; detailEn?: string;
  locationCode?: string | null; brandName?: string | null; channel?: string | null; orderId?: string | null; storeId?: string | null; deviceId?: string | null;
  bindingRevision?: string | null;
  customer?: Incident['customer'];
}

type ScreenBinding = Pick<Incident, 'locationCode' | 'bindingRevision'>;
function sameBinding(previous: ScreenBinding, current: ScreenBinding) {
  return (previous.locationCode ?? null) === (current.locationCode ?? null)
    && (previous.bindingRevision ?? null) === (current.bindingRevision ?? null);
}

// An absent detection can also mean closed hours, a failed read or an uncertain order view.
function screenRecovered(i: Incident, screen: PlatformScreen | undefined, now: number) {
  if (!screen || screen.state !== 'ok' || screen.foregroundUncertain || screen.orderCountUncertain) return false;
  const at = Date.parse(screen.lastSeenAt ?? '');
  if (!(at >= Date.parse(i.lastSeenAt) && at <= now) || screenStatus(screen, now) !== 'online') return false;
  if (i.kind === 'screen_down') return true;
  // Android must report zero. A confirmed web order view with no badge also means zero.
  return !screen.waitingReadInterrupted && (screen.titleCount === 0
    || (screen.mode !== 'android' && screen.orderCountUncertain === false && screen.titleCount == null));
}

function resolveReassigned(incident: Incident, at: string) {
  Object.assign(incident, { status: 'resolved', resolvedAt: at, resolvedBy: 'Watchtower', updatedAt: at });
  incident.steps.push({
    at, kind: 'resolved', by: 'Watchtower',
    message: incident.kind === 'device_offline' ? TABLET_RESOLUTION.reassigned : 'Affectation de l’appareil modifiée. / Device assignment changed.',
    ...(incident.kind === 'device_offline' ? { deviceOfflineResolution: 'reassigned' } : {}),
  });
}

function minutesSince(iso: string | null | undefined, now: number) { return iso ? (now - Date.parse(iso)) / 60000 : 0; }
const ord = (o: StoredOrder) => `${CHANNEL_LABELS[o.channel]} #${o.displayId || o.externalOrderId.slice(0, 8)}`;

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

interface TabletObservation {
  locationCode: string;
  revoked: boolean;
  heartbeatAt: number;
}

const TABLET_RESOLUTION: Record<TabletResolution, string> = {
  'heartbeat-restored': 'Signal reçu de la tablette. / Tablet checked in.',
  reassigned: 'Appareil réaffecté à une autre cuisine. / Device reassigned to another kitchen.',
  revoked: 'Inscription de la tablette révoquée. / Tablet enrollment revoked.',
  'inactive-kitchen': 'Cuisine désactivée. / Kitchen deactivated.',
  'disabled-rule': 'Surveillance des tablettes désactivée. / Tablet monitoring disabled.',
};

function tabletResolution(i: Incident, tablets: Map<string, TabletObservation>, inactive: Set<string>, enabled: boolean): TabletResolution | undefined {
  if (!enabled) return 'disabled-rule';
  if (i.locationCode && inactive.has(i.locationCode)) return 'inactive-kitchen';
  const tablet = i.deviceId && tablets.get(i.deviceId);
  if (!tablet) return;
  if (tablet.revoked) return 'revoked';
  if (tablet.locationCode !== i.locationCode) return 'reassigned';
  // The signal which caused the outage was already at least 90 seconds old at detection.
  if (tablet.heartbeatAt >= Date.parse(i.lastSeenAt)) return 'heartbeat-restored';
}

async function detect(s: WatchSettings, now: number) {
  const suspendedScreenAlerts = new Map<string, PlatformScreen>();
  const repo = getRepo();
  const tz = foodhubTimeZone();
  const [savedCatalog, savedHours, orders, stores, devices, jobs, sync, screens] = await Promise.all([
    getCatalog({ strict: true }).catch(() => null), getHours({ strict: true }).catch(() => null), repo.listOrders({ since: new Date(now - 24 * 3600_000).toISOString(), limit: 3000, excludeCloverOperatorTests: true }),
    repo.listStores(), listDevices({ all: true }), repo.listJobs(200), repo.getKv<Pick<SyncReport, 'at' | 'platformErrors' | 'uberMissed' | 'stores' | 'clover' | 'cloverConfigured' | 'cloverExpectedMerchantIds'>>('sync:last').catch(() => null), listScreens().catch(() => []),
  ]);
  const catalog = savedCatalog ?? seedCatalog();
  const loc = (code?: string | null) => (code ? catalog.locations.find((l) => l.code === code)?.name ?? code : 'magasin non relié');
  const hours = savedHours ?? { locations: {}, brands: {}, holidays: [] };
  const inactive = new Set(catalog.locations.filter((l) => l.active === false).map((l) => l.code));
  const tablets = new Map<string, TabletObservation>();
  const brandsAt = (code: string) => [...new Set(stores.filter((x) => x.locationCode === code).map((x) => x.brandName))];
  const out: Detection[] = [];
  const on = (k: IncidentKind) => s.rules[k]?.enabled !== false;
  const mappedStores = new Set(stores.map((x) => `${x.channel}|${x.channelStoreId}`));
  /** Held for a person because nobody mapped its platform store (store_unmapped below covers it, deadline included). */
  const heldUnmapped = (o: StoredOrder) => on('store_unmapped') && o.status === 'new' && !o.viaPos && !o.locationCode && !mappedStores.has(`${o.channel}|${o.channelStoreId}`);

  for (const o of orders) {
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
    if (on('order_unseen') && o.status === 'accepted' && !o.timeline?.seenAt && !isWaitingScheduled(o, now) && age >= s.unseenAfterSec && age < 3 * 3600) {
      out.push({ ...base, key: `order_unseen:${o.id}`, kind: 'order_unseen', severity: age > 300 ? 'critical' : 'warning',
        title: `${ord(o)} pas vue en cuisine`, titleEn: `${ord(o)} not seen in the kitchen`, detail: `${where} · acceptée automatiquement il y a ${Math.round(age / 60)} min`, detailEn: `${where} · auto-accepted ${Math.round(age / 60)} min ago` });
    }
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
    if (on('pos_failed') && isScreenCapture(o) && !o.viaPos && !o.posError && !o.posOrderId?.trim()
        && OPEN_ORDER.includes(o.status) && age >= 90) {
      // A process can stop after insertion or after the POS request. Never infer that a replay is safe.
      out.push({ ...base, key: `pos_failed:${o.id}`, kind: 'pos_failed', severity: 'critical',
        title: `Reçu Clover à vérifier pour ${ord(o)}`, titleEn: `Verify Clover receipt for ${ord(o)}`,
        detail: `${where} · Vérifier la caisse d’origine et le billet avant tout renvoi.`,
        detailEn: `${where} · Check the original register and kitchen ticket before any resend.` });
    }
    if (on('pos_failed') && o.posError && !o.posOrderId?.trim() && OPEN_ORDER.includes(o.status)) {
      // While Food Hub is still retrying Clover by itself (30 s, 2 min) the incident shows on screen only (info never
      // escalates); once the retries are used up it turns critical and the escalation starts at once.
      // A stranded retry must not suppress the kitchen alarm indefinitely.
      const retrying = cloverRetryPending(o, now);
      out.push({ ...base, key: `pos_failed:${o.id}`, kind: 'pos_failed', severity: retrying ? 'info' : 'critical',
        title: retrying ? `Reçu Clover en attente pour ${ord(o)}` : `Vérifier la livraison Clover de ${ord(o)}`,
        titleEn: retrying ? `Awaiting Clover receipt for ${ord(o)}` : `Verify Clover delivery for ${ord(o)}`,
        detail: `${where} · ${PLAYBOOK.pos_failed.fr}`, detailEn: `${where} · ${PLAYBOOK.pos_failed.en}` });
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

  for (const d of devices) {
    const observed = deviceHeartbeatAt(d, now);
    const heartbeatAt = Date.parse(observed ?? '');
    tablets.set(d.id, { locationCode: d.locationCode, revoked: Boolean(d.revoked), heartbeatAt });
    if (d.revoked || inactive.has(d.locationCode) || !locationOpen(hours, d.locationCode, brandsAt(d.locationCode), now, tz)) continue;
    const silentSince = deviceSilentSince(d, now);
    const silentFor = now - (silentSince ?? now);
    const base = { locationCode: d.locationCode, deviceId: d.id };
    if (savedCatalog && savedHours && on('device_offline') && silentFor > DEVICE_OFFLINE_AFTER_MS) {
      const min = Math.round(silentFor / 60000);
      out.push({ ...base, key: `device_offline:${d.id}`, kind: 'device_offline', severity: silentFor > 5 * 60_000 ? 'critical' : 'warning',
        title: observed ? `Tablette « ${d.name} » éteinte — ${loc(d.locationCode)}` : `Tablette « ${d.name} » sans premier signal — ${loc(d.locationCode)}`,
        titleEn: observed ? `Tablet “${d.name}” is off — ${loc(d.locationCode)}` : `Tablet “${d.name}” has never checked in — ${loc(d.locationCode)}`,
        detail: observed ? `Aucun signal depuis ${min} min${d.battery !== null && d.battery !== undefined ? ` · batterie ${Math.round(d.battery * 100)} %` : ''}` : 'Jamais connectée',
        detailEn: observed ? `No signal for ${min} min` : 'Never connected' });
    } else if (on('device_muted') && observed && silentFor <= DEVICE_OFFLINE_AFTER_MS && (d.soundOn === false || d.visible === false)) {
      out.push({ ...base, key: `device_muted:${d.id}`, kind: 'device_muted', severity: 'warning',
        title: `Tablette « ${d.name} » ${d.soundOn === false ? 'sans son' : 'écran caché'} — ${loc(d.locationCode)}`, titleEn: `Tablet “${d.name}” ${d.soundOn === false ? 'muted' : 'screen hidden'} — ${loc(d.locationCode)}` });
    }
  }

  // Platform screens on the relay host (lib/foodhub/screens.ts): during opening hours, a screen that stopped reporting,
  // shows its sign-in page or a crashed page rings like a tablet that is off. A screen never set up (no heartbeat yet) waits.
  for (const sc of screens) {
    const st = screenStatus(sc, now);
    if (st === 'online' && (sc.foregroundUncertain || sc.orderCountUncertain)) {
      // A reachable browser may be on a management page. Give an existing incident a chance to resume on a known order view.
      if (locationOpen(hours, sc.locationCode, brandsAt(sc.locationCode), now, tz)) {
        for (const kind of ['screen_down', 'screen_waiting'] as const) {
          if (on(kind)) suspendedScreenAlerts.set(`${kind}:${sc.id}`, sc);
        }
      }
      continue;
    }
    if (!on('screen_down') || st === 'online' || st === 'never' || st === 'binding_unverified') continue;
    if (!locationOpen(hours, sc.locationCode, brandsAt(sc.locationCode), now, tz)) continue;
    const label = `${SCREEN_PLATFORM_LABEL[sc.platform]} « ${sc.name} »`;
    const labelEn = `${SCREEN_PLATFORM_LABEL[sc.platform]} “${sc.name}”`;
    const observedFrom = sc.lastSeenAt ?? sc.bindingConfirmedAt;
    const seenMin = observedFrom ? Math.round((now - Date.parse(observedFrom)) / 60000) : null;
    const why = st === 'login_required' ? { fr: 'demande de se reconnecter', en: 'asks to sign in again' }
      : st === 'error' ? { fr: 'page plantée ou vide', en: 'page crashed or blank' } : { fr: 'hors ligne', en: 'offline' };
    out.push({ key: `screen_down:${sc.id}`, kind: 'screen_down', severity: st === 'offline' && (seenMin ?? 0) < 5 ? 'warning' : 'critical', locationCode: sc.locationCode, deviceId: sc.id, bindingRevision: sc.bindingRevision,
      title: `Écran ${label} ${why.fr} — ${loc(sc.locationCode)}`, titleEn: `Screen ${labelEn} ${why.en} — ${loc(sc.locationCode)}`,
      detail: st === 'offline' && seenMin !== null
        ? (sc.lastSeenAt ? `Aucun signal du serveur relais depuis ${seenMin} min` : `Aucun premier signal depuis la confirmation du restaurant il y a ${seenMin} min`)
        : sc.pageTitle ?? undefined,
      detailEn: st === 'offline' && seenMin !== null
        ? (sc.lastSeenAt ? `No signal from the relay host for ${seenMin} min` : `No first signal since restaurant confirmation ${seenMin} min ago`)
        : sc.pageTitle ?? undefined });
  }

  // Orders waiting on a platform screen (count in the page title, or the Android order app's notification count) for
  // longer than the "order waiting" delay, during opening hours: nobody is answering that screen. Only an online screen
  // counts — a screen that is down rings as screen_down instead.
  for (const sc of screens) {
    if (!on('screen_waiting') || sc.foregroundUncertain || sc.orderCountUncertain || screenStatus(sc, now) !== 'online') continue;
    const key = `screen_waiting:${sc.id}`;
    const waitedSec = sc.waitingSince ? (now - Date.parse(sc.waitingSince)) / 1000 : 0;
    const qualifies = !!sc.titleCount && waitedSec >= s.unacceptedAfterSec;
    if (!qualifies && !sc.waitingReadInterrupted) continue;
    if (!locationOpen(hours, sc.locationCode, brandsAt(sc.locationCode), now, tz)) continue;
    // A failed count neither closes a known incident nor justifies a call. A positive count must qualify again.
    if (!qualifies) { suspendedScreenAlerts.set(key, sc); continue; }
    const min = Math.max(1, Math.round(waitedSec / 60));
    const android = sc.mode === 'android';
    const plural = sc.titleCount === 1 ? '' : 's';
    const signal = android ? `notification${plural} Android` : 'commande(s) en attente';
    const signalEn = android ? `Android notification${plural}` : 'order(s) waiting';
    out.push({ key, kind: 'screen_waiting', severity: 'critical', locationCode: sc.locationCode, deviceId: sc.id, bindingRevision: sc.bindingRevision,
      title: `${sc.titleCount} ${signal} sur ${SCREEN_PLATFORM_LABEL[sc.platform]} « ${sc.name} » — ${loc(sc.locationCode)}`,
      titleEn: `${sc.titleCount} ${signalEn} on ${SCREEN_PLATFORM_LABEL[sc.platform]} “${sc.name}” — ${loc(sc.locationCode)}`,
      detail: android ? `Notifications présentes depuis ${min} min. Vérifiez les commandes dans l’appli.` : `Personne n’a répondu depuis ${min} min`,
      detailEn: android ? `Notifications present for ${min} min. Check the app for orders.` : `Nobody has answered for ${min} min` });
  }

  // The activity timestamp may come from a webhook, screen entry or Clover import, including a test.
  // Count scheduled time for eligible stores. Neither this timestamp nor the schedule reports provider sales or live status.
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
      const scheduledTime = `${Math.floor(openMin / 60)} h ${Math.floor(openMin % 60)} min`;
      const label = CHANNEL_LABELS[ch];
      const count = openNow.length;
      const activityAt = `${localTimestamp(lastMs, tz)} (${tz})`;
      out.push({ key: `platform_silent:${ch}`, kind: 'platform_silent', severity: 'warning', channel: ch,
        title: `Vérifier la réception des commandes ${label} dans Food Hub`, titleEn: `Check ${label} order intake in Food Hub`,
        detail: `Dernière activité de commande dans Food Hub le ${activityAt}, source non vérifiée. L’horaire compte ${scheduledTime} d’ouverture depuis cette activité sur les 7 derniers jours. ${count === 1 ? '1 magasin devrait être ouvert' : `${count} magasins devraient être ouverts`} selon l’horaire.`,
        detailEn: `Last order activity in Food Hub was dated ${activityAt}, source unverified. The schedule covers ${scheduledTime} of opening time since that activity within the past 7 days. ${count === 1 ? '1 store is' : `${count} stores are`} scheduled to be open now.` });
    }
  }

  const polled = stores.filter((x) => x.channel === 'uber_eats' || x.channel === 'doordash').length;
  if (on('sync_stale') && polled && (!sync || now - Date.parse(sync.at) > 15 * 60_000)) {
    out.push({ key: 'sync_stale', kind: 'sync_stale', severity: 'warning', title: 'Statuts des magasins pas à jour depuis 15+ min', titleEn: 'Store statuses not refreshed for 15+ min' });
  }
  const syncAt = sync?.at ? Date.parse(sync.at) : NaN;
  const syncAgeMs = now - syncAt;
  const syncFresh = Number.isFinite(syncAt) && syncAgeMs >= -60_000 && syncAgeMs <= 15 * 60_000;
  const authFailure = /\b(?:invalid_scope|insufficient_scope|missing_scope|invalid_token|access_denied|unauthorized)\b|(?:token|credential)s?\s+(?:has\s+)?expired|expired\s+(?:token|credential)|(?:OAuth|API)\s+(?:scope|credential).*(?:refused|denied|missing)|permission\s+denied/i;
  const refusedAuthChannels = new Set<string>();
  if (syncFresh && sync) {
    // Store inspection and missed-order polling use different OAuth grants.
    const pollError = sync.uberMissed?.error;
    if (typeof pollError === 'string' && (authFailure.test(pollError) || /^Uber (?:order-list token refused:|created-orders) HTTP (?:401|403)\b/.test(pollError))) {
      refusedAuthChannels.add('uber_eats');
    }
    for (const [channel, error] of Object.entries(sync.platformErrors ?? {})) {
      if (typeof error !== 'string' || !authFailure.test(error)) continue;
      if (channel !== 'clover' && !Object.prototype.hasOwnProperty.call(CHANNEL_LABELS, channel)) continue;
      refusedAuthChannels.add(channel);
    }
    // The adapters report individual HTTP failures in rows, not necessarily in platformErrors.
    // Recognize only explicit authorization responses on actual status/payment reads, never 400/404/5xx or relay rows.
    for (const row of Array.isArray(sync.stores) ? sync.stores : []) {
      if (row.polled !== true || row.ok !== false) continue;
      if (row.channel === 'doordash' && /^DoorDash store_details HTTP (401|403)$/.test(row.error ?? '')) refusedAuthChannels.add(row.channel);
      if (row.channel === 'uber_eats' && /^Uber status HTTP (401|403)$/.test(row.error ?? '')) refusedAuthChannels.add(row.channel);
    }
    if (Array.isArray(sync.clover) && sync.clover.some((row) => row.ok === false && /^Clover payments HTTP (401|403)$/.test(row.error ?? ''))) {
      refusedAuthChannels.add('clover');
    }
  }
  if (on('platform_auth_failed')) {
    for (const channel of refusedAuthChannels) {
      const label = channel === 'clover' ? 'Clover' : CHANNEL_LABELS[channel as ChannelKey];
      out.push({
        key: 'platform_auth_failed:' + channel,
        kind: 'platform_auth_failed',
        severity: 'critical',
        channel,
        title: 'Autorisation ' + label + ' refusée',
        titleEn: label + ' authorization refused',
        detail: 'Le fournisseur refuse une autorisation de l’intégration. Les commandes ou les statuts de ce canal peuvent ne pas être synchronisés. Vérifiez les droits et les portées dans le portail marchand du fournisseur.',
        detailEn: 'The provider refused an integration authorization. Orders or store statuses for this channel may not sync. Verify the required permissions and OAuth scopes in the provider’s merchant portal.',
      });
    }
  }
  // A missing/stale/partial sync is not evidence of restored authorization. Only a fresh
  // successful provider read for every currently mapped API store can close this incident.
  const recoveredAuthChannels = new Set<string>();
  if (syncFresh && sync) {
    for (const channel of ['uber_eats', 'doordash'] as const) {
      if (sync.platformErrors?.[channel] || (channel === 'uber_eats' && sync.uberMissed?.error)) continue;
      const expected = stores.filter((store) => store.channel === channel && !isRelayStore(store));
      const rows = Array.isArray(sync.stores) ? sync.stores.filter((row) => row.channel === channel && row.polled === true) : [];
      if (expected.length > 0 && expected.every((store) => rows.some((row) => row.storeId === store.id && row.ok === true)) && rows.every((row) => row.ok === true)) {
        recoveredAuthChannels.add(channel);
      }
    }
    // A non-empty but incomplete Clover report is not positive recovery evidence. The sync must
    // have enumerated the merchant inventory successfully and returned a successful payment read for each.
    const expectedClover = sync.cloverExpectedMerchantIds;
    if (!sync.platformErrors?.clover && sync.cloverConfigured === true && Array.isArray(expectedClover) && expectedClover.length > 0
      && Array.isArray(sync.clover) && sync.clover.every((row) => row.ok === true)
      && expectedClover.every((id) => sync.clover.some((row) => row.merchantId === id && row.ok === true))) {
      recoveredAuthChannels.add('clover');
    }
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
  return { detections: out, recoveredAuthChannels, suspendedScreenAlerts, screenBindings: new Map(screens.map(sc => [sc.id, sc])), tablets, inactive, hoursUnavailable: savedHours === null, catalogUnavailable: savedCatalog === null };
}

// ---------- escalation ----------

function recipients(users: FoodHubUser[], i: Incident, roles: Array<FoodHubUser['role']>, kind: 'sms' | 'call') {
  return users.filter((u) => u.active && u.phone && roles.includes(u.role)
    && (!i.locationCode || !u.locations?.length || u.locations.includes(i.locationCode))
    && u.prefs?.onDuty !== false
    && (kind === 'sms' ? u.prefs?.alertSms !== false : u.prefs?.alertCall !== false));
}

function smsText(i: Incident, lang: 'fr' | 'en') {
  const url = `${publicBaseUrl()}/alerts?i=${i.id}`;
  return lang === 'fr'
    ? `TAKATAK ${i.severity === 'critical' ? '🔴' : '🟠'} ${i.title}${i.detail ? ` — ${i.detail}` : ''}\n${PLAYBOOK[i.kind].doFr[0] ?? ''}\n${url}`
    : `TAKATAK ${i.severity === 'critical' ? '🔴' : '🟠'} ${i.titleEn}${i.detailEn ? ` — ${i.detailEn}` : ''}\n${PLAYBOOK[i.kind].doEn[0] ?? ''}\n${url}`;
}

function callText(i: Incident, lang: 'fr' | 'en', others = 0) {
  const more = !others ? ''
    : lang === 'fr' ? ` ${others === 1 ? '1 autre alerte du même type est ouverte' : `${others} autres alertes du même type sont ouvertes`}.`
      : ` ${others === 1 ? '1 other alert of the same kind is open' : `${others} other alerts of the same kind are open`}.`;
  return lang === 'fr'
    ? `Alerte TAKATAK. ${i.title}.${more} ${PLAYBOOK[i.kind].doFr[0] ?? ''}. Ouvrez l'application TAKATAK pour confirmer.`
    : `TAKATAK alert. ${i.titleEn}.${more} ${PLAYBOOK[i.kind].doEn[0] ?? ''}. Open the TAKATAK app to confirm.`;
}

/** Incidents the kitchen itself can fix: the kitchen phone rings first (like Uber calling the restaurant). */
const DEVICE_ALERT_KINDS: IncidentKind[] = ['device_offline', ...SCREEN_INCIDENTS];
const KITCHEN_KINDS: IncidentKind[] = ['order_unaccepted', 'order_unseen', 'device_offline', 'device_muted', 'screen_down', 'screen_waiting', 'courier_waiting', 'pos_failed'];
const FIRST_CALL_NEEDS_VOICE = 'Premier appel en attente de la configuration de Twilio Voice. / First call pending until Twilio Voice is configured.';

/** The first destination for an incident that can be handled by the kitchen. */
export function firstAlertCallTarget(kind: IncidentKind, sharedPhone: string | null, kitchenPhone?: string): { to: string; purpose: 'alert_shared_screen' | 'alert_kitchen' } | null {
  if (!KITCHEN_KINDS.includes(kind)) return null;
  const shared = DEVICE_ALERT_KINDS.includes(kind) ? sharedPhone : null;
  const to = shared ?? kitchenPhone;
  return to ? { to, purpose: shared ? 'alert_shared_screen' : 'alert_kitchen' } : null;
}

/** A failed claim reply precedes dispatch. Release only this attempt's reservation, never another call's. */
async function claimFirstCall(incidentId: string, now: number, screenAlert: boolean): Promise<boolean | null> {
  const key = screenAlert ? `watch:first-screen-call:${incidentId}` : `watch:first-kitchen-call:${incidentId}`;
  const reservation = { at: new Date(now).toISOString(), id: crypto.randomUUID() };
  const repo = getRepo();
  try {
    return await repo.claimKv(key, reservation);
  } catch {
    await repo.releaseKvIf(key, reservation).catch(() => {
      console.warn(`[Watchtower] Could not confirm cleanup of a first ${screenAlert ? 'screen' : 'kitchen'} call reservation.`);
    });
    return null;
  }
}

function cloverRetryPending(order: StoredOrder, now: number) {
  const retry = order.timeline?.posRetry;
  const retryAt = Date.parse(retry?.nextAt ?? '');
  return Number.isFinite(retryAt) && now - retryAt < 90_000 && !retry?.gaveUpAt;
}

/** A promoted retry already has a durable incident ID. A failed incident save after
 * dispatch must not send that promotion again, even if the chat reply was lost. */
async function reservePromotionChat(i: Incident, at: string): Promise<boolean> {
  const repo = getRepo();
  const key = `watch:pos-chat:${i.id}`;
  const claim = { at, id: crypto.randomUUID() };
  try {
    if (await repo.claimKv(key, claim)) return true;
  } catch {
    // We have not called the provider. Only our own failed reservation is safe to release.
    await repo.releaseKvIf(key, claim).catch(() => {
      console.warn('[Watchtower] Could not confirm cleanup of a chat reservation.');
    });
    i.posChatPending = true;
    return false;
  }

  // Another tick claimed it. A reservation alone does not prove chat delivery.
  const rows = await repo.listDocs<OutboxEntry>(OUTBOX, { keys: [i.id] }).catch(() => []);
  const prior = rows.find(r => r.id === r.data.id && r.data.incidentId === i.id
    && r.data.channel === 'chat' && r.data.purpose === 'alert')?.data;
  if (prior?.skipped) return false;
  const ok = prior?.ok === true && !prior.uncertain;
  i.steps.push({ at: prior?.at ?? at, kind: 'chat', to: 'team chat', ok,
    ...(!prior || prior.uncertain ? { uncertain: true } : {}),
    message: ok ? 'Posted' : 'Vérifier le clavardage avant tout renvoi. / Check team chat before resending.' });
  return false;
}

// A call can be delayed by configuration or storage failures. Check again after detection
// so we don't call a former kitchen, report a seen order, or chase a confirmed receipt.
async function orderStillWaiting(i: Incident, now: number) {
  if (!i.orderId) return false;
  const order = await getRepo().getOrder(i.orderId).catch(() => {
    console.warn('[Watchtower] Order recheck failed. Deferring this escalation until the next detection.');
    return null;
  });
  if (!order || (order.locationCode ?? null) !== i.locationCode || order.channel !== i.channel) return false;
  switch (i.kind) {
    case 'order_unseen': return order.status === 'accepted' && !order.timeline?.seenAt && !isWaitingScheduled(order, now);
    case 'order_unaccepted': return order.status === 'new' && !isWaitingScheduled(order, now);
    case 'courier_waiting': return order.status === 'accepted' && order.timeline?.courier?.status === 'at_store';
    case 'pos_failed': return OPEN_ORDER.includes(order.status) && !order.posOrderId?.trim() && !(order.posError && cloverRetryPending(order, now));
    default: return false;
  }
}

/** One Watchtower pass: the phones already rung for a kind of device alert, and every incident that is still open. */
interface CallPass { rung: Map<string, Incident>; open: () => Incident[] }

async function escalate(i: Incident, s: WatchSettings, users: FoodHubUser[], now: number, quiet: boolean, kitchenPhones: Map<string, string> | null, pass: CallPass): Promise<boolean> {
  if (i.status !== 'open') return false;
  const rule = s.rules[i.kind] ?? { enabled: true, escalate: false };
  if (!rule.escalate || i.severity === 'info') return false;
  if (quiet && i.severity !== 'critical') return false;
  const elapsed = (now - Date.parse(i.openedAt)) / 60000;
  // The owner can move the slot after this tick took its detection snapshot. Check again before dispatching.
  if (elapsed >= s.smsAfterMin && i.deviceId && (i.kind === 'screen_down' || i.kind === 'screen_waiting')) {
    const current = await getScreen(i.deviceId);
    if (!current || current.bindingConfirmationId || !sameBinding(i, current)) return false;
  }
  let changed = false;
  const step = (kind: Incident['steps'][number]['kind'], to: string, ok: boolean, message: string, uncertain?: boolean) => {
    i.steps.push({ at: new Date(now).toISOString(), kind, to, ok, message, ...(uncertain ? { uncertain } : {}) });
    changed = true;
  };

  // A delayed tick can make several escalation stages due at once. One phone
  // can be listed in multiple roles; later ticks can still escalate normally.
  const called = new Set<string>();
  const screenAlert = DEVICE_ALERT_KINDS.includes(i.kind);
  const number = (phone: string) => normalizePhone(phone) ?? phone;
  // `reached` gives the phones that another incident would ring at the same stage, to say how many alerts one call stands for.
  const call = async (to: string, label: string, lang: 'fr' | 'en', purpose: string, reached: (x: Incident) => Array<string | null | undefined>) => {
    const destination = number(to);
    if (called.has(destination)) return;
    called.add(destination);
    // Six screens lost together placed six calls to one kitchen phone within two seconds, and only one can be answered.
    // One call per phone and kind of device alert in a pass. An order alert always gets its own call.
    const key = `${i.kind}|${destination}`;
    const first = screenAlert ? pass.rung.get(key) : undefined;
    if (first) {
      i.steps.push({ at: new Date(now).toISOString(), kind: 'note', by: 'Watchtower', message: `Un seul appel pour plusieurs alertes : voir « ${first.title} ». / One call for several alerts: see "${first.titleEn}".` });
      changed = true;
      return;
    }
    const others = screenAlert ? pass.open().filter((x) => x.id !== i.id && x.kind === i.kind && reached(x).some((p) => p && number(p) === destination)).length : 0;
    const result = await placeCall({ to: destination, say: callText(i, lang, others), lang }, { purpose, incidentId: i.id });
    if (result.ok || result.uncertain) pass.rung.set(key, i);
    step('call', `${label} (${maskContact(destination)})`, result.ok, result.message, result.uncertain);
  };

  const firstStageDue = elapsed >= s.smsAfterMin;
  const smsDue = firstStageDue && i.level < 1;
  const pending = screenAlert ? 'screenFirstCallPending' : 'kitchenFirstCallPending';
  if (firstStageDue && (smsDue || i[pending])) {
    if (i.orderId && KITCHEN_KINDS.includes(i.kind) && !await orderStillWaiting(i, now)) return false;
    const kitchen = i.locationCode ? kitchenPhones?.get(i.locationCode) : undefined;
    const target = firstAlertCallTarget(i.kind, s.screenAlertPhone, kitchen);
    const needsCatalog = !target && !kitchenPhones && Boolean(i.locationCode) && KITCHEN_KINDS.includes(i.kind);
    const waitingForVoice = Boolean(target) && !callConfigured();
    let retry = needsCatalog || waitingForVoice || (screenAlert && !target);
    if (target && !waitingForVoice) {
      // Keep the same reservation on a retry, including when the provider's reply is uncertain.
      const claimed = await claimFirstCall(i.id, now, screenAlert);
      retry = claimed === null;
      if (claimed) await call(target.to, target.purpose === 'alert_shared_screen' ? 'screen hotline' : i.locationCode ?? 'kitchen', 'fr', target.purpose,
        (x) => [firstAlertCallTarget(x.kind, s.screenAlertPhone, kitchenPhones?.get(x.locationCode ?? ''))?.to]);
      else if (claimed === false) called.add(number(target.to));
    }
    if (retry && !i[pending]) { i[pending] = true; changed = true; }
    if (!retry && i[pending]) { delete i[pending]; changed = true; }
    if (waitingForVoice && !i.steps.some((entry) => entry.kind === 'note' && entry.message === FIRST_CALL_NEEDS_VOICE)) {
      i.steps.push({ at: new Date(now).toISOString(), kind: 'note', by: 'Watchtower', message: FIRST_CALL_NEEDS_VOICE });
      changed = true;
    }
  }
  if (smsDue) {
    i.level = 1; changed = true;
    const to = recipients(users, i, ['manager'], 'sms');
    const list = to.length ? to : recipients(users, i, ['owner'], 'sms');
    for (const u of list) {
      const r = await sendSms({ to: u.phone!, body: smsText(i, u.prefs?.lang ?? 'fr') }, { purpose: 'alert', incidentId: i.id });
      step('sms', `${u.name} (${maskContact(u.phone!)})`, r.ok, r.message);
    }
    if (i.severity === 'critical') {
      for (const p of s.supportPhones) {
        const r = await sendSms({ to: p, body: smsText(i, 'fr') }, { purpose: 'alert_support', incidentId: i.id });
        step('sms', `support (${maskContact(p)})`, r.ok, r.message);
      }
    }
    if (!list.length) step('sms', '—', false, 'Aucun gérant de garde avec un cellulaire. / No manager on duty with a phone.');
  }
  if (i.level < 2 && elapsed >= s.callAfterMin && i.severity === 'critical') {
    i.level = 2; changed = true;
    const managers = (x: Incident) => {
      const to = recipients(users, x, ['manager'], 'call');
      return (to.length ? to : recipients(users, x, ['owner'], 'call')).slice(0, 2);
    };
    for (const u of managers(i)) await call(u.phone!, u.name, u.prefs?.lang ?? 'fr', 'alert', (x) => managers(x).map((m) => m.phone));
  }
  if (i.level < 3 && elapsed >= s.ownerAfterMin && i.severity === 'critical') {
    i.level = 3; changed = true;
    for (const u of recipients(users, i, ['owner'], 'sms')) {
      const r = await sendSms({ to: u.phone!, body: `${smsText(i, u.prefs?.lang ?? 'fr')}\n(${Math.round(elapsed)} min sans réponse / no answer)` }, { purpose: 'alert_owner', incidentId: i.id });
      step('owner', `${u.name} (${maskContact(u.phone!)})`, r.ok, r.message);
      if (u.prefs?.alertCall !== false) await call(u.phone!, u.name, u.prefs?.lang ?? 'fr', 'alert_owner', (x) => recipients(users, x, ['owner'], 'sms').map((o) => o.phone));
    }
    for (const p of s.supportPhones) await call(p, 'support', 'fr', 'alert_support', () => s.supportPhones);
  }
  return changed;
}

// ---------- the run ----------

export interface WatchReport { catalogUnavailable?: true; hoursUnavailable?: true; at: string; trigger: string; ran: boolean; detections: number; opened: number; updated: number; resolved: number; escalated: number; open: number }

function canReopen(i: Incident, now: number, latest: Map<string, Incident>) {
  const recent = i.resolvedAt && now - Date.parse(i.resolvedAt) < 10 * 60_000;
  if (i.status !== 'resolved' || i.resolvedBy !== 'auto' || !recent) return false;
  if (i.kind !== 'device_offline') return true;
  return latest.get(i.key)?.id === i.id && !i.steps.some((step) => step.at === i.resolvedAt && step.deviceOfflineResolution);
}

export async function runWatch(opts: { trigger?: string; force?: boolean; now?: number } = {}): Promise<WatchReport> {
  const now = opts.now ?? Date.now();
  const repo = getRepo();
  const empty = (ran: boolean): WatchReport => ({ at: new Date(now).toISOString(), trigger: opts.trigger ?? 'manual', ran, detections: 0, opened: 0, updated: 0, resolved: 0, escalated: 0, open: 0 });
  const s = await getWatchSettings({ strict: true });
  if (!s.enabled) return empty(false);
  const last = await repo.getKv<{ at: string }>(LAST_KEY).catch(() => null);
  if (!opts.force && last && now - Date.parse(last.at) < 20_000) return empty(false);
  // A slow tick can still send alerts from an unsaved snapshot. Force bypasses
  // the interval only. Keep this process's guard until the tick settles.
  const g = globalThis as unknown as { __takatakWatchRunning?: boolean };
  if (g.__takatakWatchRunning) return empty(false);
  g.__takatakWatchRunning = true;
  try {
    await repo.setKv(LAST_KEY, { at: new Date(now).toISOString() });
    const report = empty(true);
    const { detections, recoveredAuthChannels, suspendedScreenAlerts, screenBindings, tablets, inactive, hoursUnavailable, catalogUnavailable } = await detect(s, now);
    if (catalogUnavailable) report.catalogUnavailable = true;
    if (hoursUnavailable) report.hoursUnavailable = true;
    const resolutionFor = (incident: Incident) => tabletResolution(incident, tablets, inactive, s.rules.device_offline.enabled);
    report.detections = detections.length;
    const since = new Date(now - 3 * 86400_000).toISOString();
    const [recent, activePersistent] = await Promise.all([
      repo.listDocs<Incident>(INCIDENTS, { since, limit: 2000 }),
      repo.listDocs<Incident>(INCIDENTS, { kinds: [...DEVICE_ALERT_KINDS, 'platform_auth_failed'], statuses: ['open', 'snoozed', 'acknowledged'] }),
    ]);
    const all = recent.map((d) => d.data);
    const live = new Map(all.filter((i) => i.status !== 'resolved' && !DEVICE_ALERT_KINDS.includes(i.kind)).map((i) => [i.key, i]));
    // A tablet or provider authorization outage can outlast the report window. Retain the latest active incident.
    const latest = new Map([...all].reverse().map((i) => [i.key, i]));
    for (const { data } of activePersistent) {
      if (!latest.has(data.key)) {
        const [record] = await repo.listDocs<Incident>(INCIDENTS, { keys: [data.key], limit: 1 });
        if (record) latest.set(data.key, record.data);
      }
      const newest = latest.get(data.key);
      if (!live.has(data.key) && newest && data.openedAt >= newest.openedAt) live.set(data.key, data);
    }
    const recentlyResolved = new Map(all.filter((i) => canReopen(i, now, latest)).map((i) => [i.key, i]));
    const seen = new Set<string>();
    const iso = new Date(now).toISOString();
    const fresh: Incident[] = [];
    const criticalReceipts: Incident[] = [];
    const receiptAlerts = new Set<Incident>();
    const scheduledRetries = new Set<string>();
    const dirty = new Map<string, Incident>();

    for (const d of detections) {
      let cur = live.get(d.key) ?? recentlyResolved.get(d.key);
      // A signed check-in between ticks separates two outages even if the tablet is already silent again.
      if (cur && cur.status !== 'resolved' && d.kind === 'device_offline' && resolutionFor(cur) === 'heartbeat-restored') continue;
      seen.add(d.key);
      if (d.kind === 'pos_failed' && d.severity === 'info') scheduledRetries.add(d.key);
      if (cur && d.deviceId && !sameBinding(cur, d)) {
        // The device ID stays the same after a move, but its alert history and phone belong to the original kitchen.
        if (cur.status !== 'resolved') {
          resolveReassigned(cur, iso);
          dirty.set(cur.id, cur);
          report.resolved++;
        }
        cur = undefined;
      }
      const p = PLAYBOOK[d.kind];
      const guidance = { explanation: `${p.fr}\n\n${p.en}`, suggestions: p.doFr };
      if (cur) {
        // Refresh legacy sale/open-state claims on the existing incident without resetting its escalation or acknowledgement.
        if (d.kind === 'platform_silent' || d.kind === 'pos_failed') Object.assign(cur, guidance);
        const up = SEV[d.severity] > SEV[cur.severity];
        const reopened = cur.status === 'resolved';
        const unsnoozed = cur.status === 'snoozed' && cur.snoozedUntil && Date.parse(cur.snoozedUntil) <= now;
        // Older screen alerts saved order-only instructions alongside their title. Refresh that saved guidance
        // once on renewed evidence so the detail drawer and the next call describe the same screen.
        if (d.kind === 'screen_waiting' && cur.suggestions?.join('\n') !== PLAYBOOK.screen_waiting.doFr.join('\n')) {
          const p = PLAYBOOK.screen_waiting;
          cur.explanation = `${p.fr}\n\n${p.en}`;
          cur.suggestions = p.doFr;
        }
        // orderId follows the detection: store_unmapped points at its oldest waiting order, which changes as they are handled.
        Object.assign(cur, { title: d.title, titleEn: d.titleEn, detail: d.detail ?? cur.detail, detailEn: d.detailEn ?? cur.detailEn, orderId: d.orderId ?? cur.orderId, lastSeenAt: iso, updatedAt: iso, customer: d.customer ?? cur.customer });
        if (up) { cur.severity = d.severity; cur.count += 1; if (cur.status === 'acknowledged') { cur.status = 'open'; cur.steps.push({ at: iso, kind: 'reopened', message: 'Plus grave — réouvert / Got worse — reopened' }); } }
        if (reopened) { cur.status = 'open'; cur.resolvedAt = null; cur.resolvedBy = null; cur.steps.push({ at: iso, kind: 'reopened', message: 'Le problème est revenu / Problem came back' }); }
        if (unsnoozed) { cur.status = 'open'; cur.snoozedUntil = null; cur.steps.push({ at: iso, kind: 'reopened', message: 'Fin de la sourdine / Snooze ended' }); }
        // During a Clover retry the open incident was informational, so it never reached chat.
        // Keep the same incident and escalation history. Snoozing defers chat until a fresh detection.
        if (d.kind === 'pos_failed' && up && d.severity === 'critical') {
          criticalReceipts.push(cur);
          if (s.postToChat) cur.posChatPending = true;
        }
        if (cur.posChatPending && (cur.status === 'acknowledged' || !s.postToChat)) delete cur.posChatPending;
        // An intervening retry can be informational even though the saved peak severity is critical.
        if (cur.posChatPending && cur.status === 'open' && d.kind === 'pos_failed' && d.severity === 'critical') {
          receiptAlerts.add(cur);
          delete cur.posChatPending;
        }
        dirty.set(cur.id, cur);
        report.updated++;
      } else {
        const i: Incident = {
          id: crypto.randomUUID(), key: d.key, kind: d.kind, severity: d.severity, status: 'open', title: d.title, titleEn: d.titleEn, detail: d.detail, detailEn: d.detailEn,
          locationCode: d.locationCode ?? null, brandName: d.brandName ?? null, channel: d.channel ?? null, orderId: d.orderId ?? null, storeId: d.storeId ?? null, deviceId: d.deviceId ?? null, bindingRevision: d.bindingRevision,
          openedAt: iso, updatedAt: iso, lastSeenAt: iso, level: 0, steps: [{ at: iso, kind: 'opened', message: KIND_LABEL[d.kind].fr }],
          ...guidance, customer: d.customer ?? null, count: 1,
        };
        fresh.push(i);
        dirty.set(i.id, i);
        report.opened++;
      }
    }
    // Problems that went away close by themselves.
    for (const i of live.values()) {
      const held = suspendedScreenAlerts.get(i.key);
      if (seen.has(i.key) || (held && sameBinding(i, held))) continue;
      if (i.kind === 'platform_auth_failed' && (!i.channel || !recoveredAuthChannels.has(i.channel))) continue;
      const isScreen = i.kind === 'screen_down' || i.kind === 'screen_waiting';
      const current = isScreen && i.deviceId ? screenBindings.get(i.deviceId) : undefined;
      if (current && !sameBinding(i, current)) {
        resolveReassigned(i, iso);
      } else {
        const reason = i.kind === 'device_offline' ? resolutionFor(i) : undefined;
        // Closing time, an unreadable schedule and a missing observation cannot confirm a recovery.
        if (i.kind === 'device_offline' && !reason) continue;
        if (isScreen && !screenRecovered(i, current, now)) continue;
        Object.assign(i, { status: 'resolved', resolvedAt: iso, resolvedBy: 'auto', updatedAt: iso });
        i.steps.push({ at: iso, kind: 'resolved', by: 'auto', message: reason ? TABLET_RESOLUTION[reason] : 'Réglé / Fixed', ...(reason ? { deviceOfflineResolution: reason } : {}) });
      }
      delete i.posChatPending;
      dirty.set(i.id, i);
      report.resolved++;
    }

    // A promotion is an update, not another open incident. Keep it out of the fresh counts.
    for (const i of [...fresh, ...receiptAlerts]) {
      if (i.severity === 'info') continue;
      if (s.postToChat) {
        if (receiptAlerts.has(i) && !await reservePromotionChat(i, iso)) continue;
        // Leave provider errors and order identifiers inside the authenticated console.
        const message = i.kind === 'pos_failed'
          ? { title: KIND_LABEL.pos_failed.fr, text: PLAYBOOK.pos_failed.doFr[0] }
          : { title: i.title, text: [i.detail, PLAYBOOK[i.kind].doFr[0]].filter(Boolean).join('\n') };
        const r = await postToChat({ ...message, severity: i.severity, link: `${publicBaseUrl()}/alerts?i=${i.id}` }, { purpose: 'alert', incidentId: i.id });
        if (!r.skipped) i.steps.push({ at: iso, kind: 'chat', to: 'team chat', ok: r.ok, message: r.message, ...(r.uncertain ? { uncertain: true } : {}) });
      }
    }
    if (s.aiExplain && aiConfigured()) {
      // Local silence and a missing receipt cannot establish what the provider did. Keep the verified guidance.
      for (const i of fresh.filter((x) => x.severity !== 'info' && x.kind !== 'platform_silent' && x.kind !== 'pos_failed').slice(0, 2)) {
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
    // Re-read kitchen destinations at dispatch. A failed lookup leaves just that call pending.
    const [users, dispatchCatalog] = await Promise.all([repo.listUsers(), getCatalog({ strict: true }).catch(() => null)]);
    if (!dispatchCatalog) report.catalogUnavailable = true;
    const kitchenPhones = dispatchCatalog && new Map(dispatchCatalog.locations.filter((l) => l.phone).map((l) => [l.code, l.phone!] as const));
    const immediate = new Set(s.smsAfterMin === 0 ? fresh.filter(i =>
      i.orderId && i.severity !== 'info' && KITCHEN_KINDS.includes(i.kind) && s.rules[i.kind]?.escalate) : []);
    const logCritical = (i: Incident) => logActivity({ actor: 'Watchtower', source: 'automation', kind: 'incident', action: i.kind, status: 'info', locationCode: i.locationCode, brandName: i.brandName, orderId: i.orderId, summary: i.titleEn });
    const versions = new Map<string, string>();
    const pass: CallPass = { rung: new Map(), open: () => [...new Map([...live.values(), ...dirty.values()].map((i) => [i.id, i])).values()].filter((i) => i.status === 'open') };
    for (const i of dirty.values()) {
      // A past critical peak must not trigger calls or texts while the current retry is informational.
      if (scheduledRetries.has(i.key)) continue;
      // First-call reservations use the incident ID. Save it before an immediate call,
      // even when a later write fails. Preserve any intervening operator action.
      if (immediate.has(i)) {
        await saveIncident(i);
        if (i.severity === 'critical') await logCritical(i);
        const saved = await repo.getDocSnapshot<Incident>(INCIDENTS, i.id);
        if (!saved || saved.doc.data.status !== 'open') continue;
        // The snapshot can already include a note added after the first save.
        Object.assign(i, saved.doc.data);
        versions.set(i.id, saved.version);
      }
      if (await escalate(i, s, users, now, quiet, kitchenPhones, pass)) report.escalated++;
    }
    // Only escalate device alerts on a current detection. An unobserved incident remains untouched.
    for (const i of live.values()) if (!DEVICE_ALERT_KINDS.includes(i.kind) && !dirty.has(i.id) && (await escalate(i, s, users, now, quiet, kitchenPhones, pass))) dirty.set(i.id, i);

    for (const i of dirty.values()) {
      const version = versions.get(i.id);
      if (version) await repo.replaceDocIfVersion(INCIDENTS, incidentDoc(i), version);
      else if (!immediate.has(i)) await saveIncident(i);
    }
    for (const i of [...fresh, ...criticalReceipts]) if (i.severity === 'critical' && !immediate.has(i)) await logCritical(i);
    report.open = [...live.values(), ...fresh].filter((i) => i.status === 'open' || i.status === 'acknowledged').length;
    if (!hoursUnavailable && !report.catalogUnavailable && (report.trigger === 'timer' || report.trigger === 'cron')) {
      const completion: WatchBackgroundCompletion = { at: new Date().toISOString(), trigger: report.trigger };
      // Diagnostic only. The existing watch:last marker still controls throttling and liveness.
      await repo.setKv(WATCH_BACKGROUND_COMPLETION_KEY, completion).catch(() => undefined);
    }
    return report;
  } finally {
    g.__takatakWatchRunning = false;
  }
}

// ---------- people actions ----------

export async function actOnIncident(id: string, action: 'ack' | 'resolve' | 'snooze' | 'note' | 'reopen', actor: Actor, opts: { minutes?: number; note?: string } = {}): Promise<Incident | null> {
  const i = await getIncident(id);
  if (!i) return null;
  const iso = new Date().toISOString();
  if (action === 'ack') { if (i.status === 'open' || i.status === 'snoozed') Object.assign(i, { status: 'acknowledged', ackBy: actor.name, ackAt: iso }); i.steps.push({ at: iso, kind: 'ack', by: actor.name, message: 'Pris en charge / On it' }); }
  if (action === 'resolve') { Object.assign(i, { status: 'resolved', resolvedAt: iso, resolvedBy: actor.name }); i.steps.push({ at: iso, kind: 'resolved', by: actor.name, message: opts.note || 'Réglé / Fixed' }); }
  if (action === 'snooze') { const m = Math.max(5, Math.min(240, Math.round(opts.minutes ?? 30))); Object.assign(i, { status: 'snoozed', snoozedUntil: new Date(Date.now() + m * 60_000).toISOString() }); i.steps.push({ at: iso, kind: 'snooze', by: actor.name, message: `Sourdine ${m} min / Snoozed ${m} min` }); }
  if (action === 'reopen') { Object.assign(i, { status: 'open', resolvedAt: null, resolvedBy: null, snoozedUntil: null }); i.steps.push({ at: iso, kind: 'reopened', by: actor.name }); }
  if (action === 'note' && opts.note) i.steps.push({ at: iso, kind: 'note', by: actor.name, message: opts.note.slice(0, 500) });
  i.updatedAt = iso;
  await saveIncident(i);
  if (action !== 'note') await logActivity({ actor: actor.name, source: actor.source, kind: 'incident', action: `incident_${action}`, status: 'success', locationCode: i.locationCode, orderId: i.orderId, summary: `${actor.name}: ${action} — ${i.titleEn}` });
  return i;
}

export async function addIncidentStep(id: string, step: Incident['steps'][number]): Promise<void> {
  const i = await getIncident(id);
  if (!i) return;
  i.steps.push(step);
  i.updatedAt = new Date().toISOString();
  await saveIncident(i);
}

export function isOpenStatus(s: IncidentStatus) { return s === 'open' || s === 'acknowledged'; }
