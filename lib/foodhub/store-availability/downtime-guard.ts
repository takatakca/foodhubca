// "Garde tablette éteinte" (OFF by default, per kitchen). When every kitchen tablet of an open kitchen has been off for
// graceMin minutes, the platforms keep sending orders nobody sees: the guard pauses the kitchen's stores on the chosen
// channels for a limited time (pauseMin, re-extended every pauseMin/2 while the tablets stay off, so a crash never leaves
// a store paused for long — the existing timed-pause re-open takes over). When a tablet is back, it resumes only the
// stores it paused itself and that still carry its reason: a person's pause in the meantime wins.
// Never: relay stores, "do not touch" stores, the DoorDash stores the owner forbids (FORBIDDEN_STORE_IDS).
import { z } from 'zod';
import { logActivity, type Actor } from '../activity';
import { brandHoursState, effectiveHours, getHours, holidaysFor, localDate, openIntervals } from '../hours';
import { deviceSilentSince, deviceStatus, listDevices, type Device } from '../identity/devices';
import { guardConfirmedEpisode, guardPauseIdentity, guardPauseVersion, isGuardRefusal, resumeGuardPause, setStoresOnline, storesFor, type FanOut } from '../ops';
import { getRepo } from '../repo';
import { foodhubTimeZone } from '../time';
import type { ChannelKey, ChannelStore, HoursConfig } from '../types';
import { AVAILABILITY_CHANNELS, BilingualError, GUARD_ACTOR, GUARD_REASON, isLockedStore, isStoreOnline, platformStatusOf, safely } from './common';
import { skipStatusHeld } from './skip-status-request';

export const GUARD_KEY = 'downtime_guard_v1';
export const GUARD_STATE_KEY = 'downtime_guard_state_v1';

export const guardConfigSchema = z.object({
  enabled: z.boolean().default(false),
  graceMin: z.number().int().min(3).max(30).default(5),
  pauseMin: z.number().int().min(15).max(120).default(30),
  channels: z.array(z.enum(AVAILABILITY_CHANNELS as [ChannelKey, ...ChannelKey[]])).min(1).default([...AVAILABILITY_CHANNELS]),
});
export type GuardConfig = { enabled: boolean; graceMin: number; pauseMin: number; channels: ChannelKey[] };
export const DEFAULT_GUARD: GuardConfig = { enabled: false, graceMin: 5, pauseMin: 30, channels: [...AVAILABILITY_CHANNELS] };

/** One guard episode at a kitchen (from "every tablet off" until a tablet is back):
 *  - storeIds: stores the guard paused that took the pause (re-extended while they keep the guard's reason);
 *  - attemptedIds: every store the guard tried to pause in this episode; never targeted again in the episode, except
 *    the pendingIds (so a store a person resumed stays online: a person's change wins);
 *  - pendingIds: stores of an attempt that did not take the pause (blocked = not sent, failed = refused), tried again
 *    every pauseMin/2 while they are still online; blocked / failed: counts of the last attempt. */
export interface GuardState {
  storeIds: string[]; attemptedIds?: string[]; pendingIds?: string[];
  pausedAt: string; extendedAt: string; untilMs: number; blocked?: number; failed?: number; unconfirmed?: number;
  guardEpisode?: string;
  guardPauses?: Record<string, PauseSnapshot>;
  /** An unconfirmed request stays visible across outages until a new observation or mapping supersedes it. */
  holds?: Record<string, PauseSnapshot & { action: 'pause' | 'resume'; online: boolean }>;
  /** An older guard reads storeIds only. It must not resend an outstanding reopen on rollback. */
  resume?: { retryIds: string[]; heldIds: string[]; attempts: number; nextAt: number };
}

type PauseSnapshot = { identity: string; version: string };
type GuardHolds = NonNullable<GuardState['holds']>;
type GuardReadOptions = { strict?: boolean };

async function readGuardMap<T>(key: string, opts: GuardReadOptions): Promise<Record<string, T>> {
  const read = getRepo().getKv<Record<string, T>>(key);
  const stored = (await (opts.strict ? read : read.catch(() => null))) ?? {};
  if (opts.strict && (typeof stored !== 'object' || Array.isArray(stored))) throw new Error(`Invalid tablet guard data (${key}).`);
  return stored;
}

async function readGuardConfigEntries(opts: GuardReadOptions) {
  const raw = await readGuardMap<unknown>(GUARD_KEY, opts);
  return Object.entries(raw).map(([loc, config]) => [loc, guardConfigSchema.safeParse(opts.strict ? config : config ?? {})] as const);
}

export async function getGuardConfigs(opts: GuardReadOptions = {}): Promise<Record<string, GuardConfig>> {
  return Object.fromEntries((await readGuardConfigEntries(opts)).map(([loc, parsed]) => {
    if (opts.strict && !parsed.success) throw new Error(`Invalid tablet guard settings for ${loc}.`);
    return [loc, parsed.success ? parsed.data : { ...DEFAULT_GUARD }];
  }));
}

export async function guardConfigFor(locationCode: string): Promise<GuardConfig> {
  return (await getGuardConfigs())[locationCode] ?? { ...DEFAULT_GUARD };
}

export function getGuardState(opts: GuardReadOptions = {}): Promise<Record<string, GuardState>> {
  return readGuardMap<GuardState>(GUARD_STATE_KEY, opts);
}

export async function saveGuardConfig(locationCode: string, input: unknown, actor: Actor): Promise<GuardConfig> {
  const parsed = guardConfigSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new BilingualError(parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'config'}: ${i.message}`).join('; '),
      'Réglages invalides : délai de 3 à 30 min, pause de 15 à 120 min, au moins une plateforme.');
  }
  const cfg: GuardConfig = { ...parsed.data, channels: [...new Set(parsed.data.channels)] };
  const all = await readGuardMap<unknown>(GUARD_KEY, { strict: true });
  await getRepo().setKv(GUARD_KEY, { ...all, [locationCode]: cfg });
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'downtime_guard', status: 'success', locationCode,
    summary: `Tablet-off guard ${locationCode}: ${cfg.enabled ? `ON — after ${cfg.graceMin} min, pause ${cfg.pauseMin} min on ${cfg.channels.join(', ')}` : 'OFF'}` });
  return cfg;
}

/** Since when every tablet of the kitchen has been silent (latest heartbeat; enrolment time for one never seen). */
function offSince(devices: Device[], now: number): number {
  return Math.max(...devices.map((d) => deviceSilentSince(d, now) ?? now));
}

/**
 * When the brand's current opening started (epoch ms), or null when the brand is closed or its hours are unknown.
 * Back-to-back slots (an overnight 16:00–03:00 split at midnight) count as one opening.
 */
export function openSince(hours: HoursConfig, brand: string, loc: string, now: number, tz = foodhubTimeZone()): number | null {
  if (brandHoursState(hours, brand, loc, now, tz) !== 'open') return null;
  const week = effectiveHours(hours, brand, loc);
  if (!week) return null;
  const holidays = holidaysFor(hours, loc, localDate(now - 2 * 86400_000, tz), 4);
  let start: number | null = null;
  let end = -Infinity;
  for (const [a, b] of openIntervals(week, holidays, now - 36 * 3600_000, now + 1, tz)) {
    if (start === null || a > end + 60_000) start = a;
    end = Math.max(end, b);
  }
  // Should not happen (the brand is open): count from now, the safe side (a full grace time).
  return start !== null && start <= now && now < end ? start : now;
}

export interface GuardTick { paused: string[]; extended: string[]; resumed: string[]; blocked: number }

/** Still paused, still with the guard's reason: anything else means a person (or the platform) took over. */
function guardPaused(s: ChannelStore): boolean {
  return !isLockedStore(s) && !skipStatusHeld(s) && !isStoreOnline(s) && platformStatusOf(s)?.detail === GUARD_REASON;
}

async function ownStores(loc: string, st: GuardState, ids = st.storeIds): Promise<ChannelStore[]> {
  // An empty storeIds filter means every store in storesFor.
  if (!ids.length) return [];
  return (await storesFor({ storeIds: ids, locationCode: loc })).filter((store) => {
    if (!guardPaused(store) || store.online || !store.pausedUntil) return false;
    const saved = st.guardPauses?.[store.id];
    if (saved) return saved.identity === guardPauseIdentity(store) && saved.version === guardPauseVersion(store);
    // Legacy episodes recorded the kitchen deadline only. A different deadline may be a newer manual pause.
    return Date.parse(store.pausedUntil) === st.untilMs;
  });
}

function pauseSnapshots(st: GuardState | undefined, kept: string[], rows: FanOut | undefined): GuardState['guardPauses'] {
  const snapshots: NonNullable<GuardState['guardPauses']> = {};
  for (const id of kept) {
    const snapshot = st?.guardPauses?.[id];
    if (snapshot) snapshots[id] = snapshot;
  }
  for (const row of rows ?? []) if (row.guardPause) snapshots[row.storeId] = row.guardPause;
  return snapshots;
}

function guardHold(store: ChannelStore, action: 'pause' | 'resume') {
  return { action, online: store.online, identity: guardPauseIdentity(store), version: guardPauseVersion(store) };
}

async function currentHolds(loc: string, holds: GuardHolds): Promise<GuardHolds> {
  const ids = Object.keys(holds);
  if (!ids.length) return holds;
  const kept: GuardHolds = {};
  for (const store of await storesFor({ storeIds: ids, locationCode: loc })) {
    const h = holds[store.id];
    if (h.online === store.online && h.identity === guardPauseIdentity(store) && h.version === guardPauseVersion(store)) kept[store.id] = h;
  }
  return Object.keys(kept).length === ids.length ? holds : kept;
}

function pauseHolds(prior: GuardHolds | undefined, rows: FanOut | undefined, targets: ChannelStore[]): GuardHolds {
  const holds = { ...prior };
  for (const row of rows ?? []) {
    if (row.guardPause || row.guardReleased || isGuardRefusal(row.result)) continue;
    const target = targets.find((store) => store.id === row.storeId);
    if (target) holds[row.storeId] = guardHold(target, 'pause');
  }
  return holds;
}

function unconfirmedPauses(holds: GuardHolds) {
  return Object.values(holds).filter((hold) => hold.action === 'pause').length;
}

/** Recover a successful store write when the episode write was interrupted or overtaken by another worker. */
function adoptConfirmedPauses(st: GuardState | undefined, marked: ChannelStore[], cfg: GuardConfig, now: number) {
  const missing = marked.filter((store) => {
    if (Date.parse(store.pausedUntil!) <= now || st?.holds?.[store.id]) return false;
    const saved = st?.guardPauses?.[store.id];
    return !saved || saved.identity !== guardPauseIdentity(store) || saved.version !== guardPauseVersion(store);
  });
  if (!missing.length) return st;
  const untilMs = Math.max(...missing.map((store) => Date.parse(store.pausedUntil!)));
  const pausedAt = new Date(Math.min(now, untilMs - cfg.pauseMin * 60_000)).toISOString();
  const episode: GuardState = st ?? { storeIds: [], pausedAt, extendedAt: pausedAt, untilMs, guardEpisode: guardConfirmedEpisode(missing[0]) ?? undefined };
  const ids = missing.map((store) => store.id);
  const snapshots = { ...episode.guardPauses };
  for (const store of missing) snapshots[store.id] = { identity: guardPauseIdentity(store), version: guardPauseVersion(store) };
  const next: GuardState = { ...episode, untilMs: Math.max(untilMs, episode.untilMs), guardPauses: snapshots,
    attemptedIds: [...new Set([...(episode.attemptedIds ?? episode.storeIds), ...ids])],
    pendingIds: episode.pendingIds?.filter((id) => !ids.includes(id)) };
  if (episode.resume) next.resume = { ...episode.resume, retryIds: [...new Set([...episode.resume.retryIds, ...ids])] };
  else next.storeIds = [...new Set([...episode.storeIds, ...ids])];
  return next;
}

const RESUME_RETRY_MIN = [5, 15, 60];

async function resumeOwn(loc: string, st: GuardState, now: number, out: GuardTick): Promise<GuardState | undefined> {
  const prior = st.resume;
  const pending = prior ? [...prior.retryIds, ...prior.heldIds] : st.storeIds;
  const owned = await ownStores(loc, st, pending);
  const retryIds: string[] = [];
  const holds = { ...st.holds };
  let attempted = false;
  for (const store of owned) {
    if (holds[store.id]) continue;
    // The timer takes over at this store's deadline. An old pause without a store marker still needs this
    // episode as its ownership proof until the timer observes a successful reopen or a new status.
    if (Date.parse(store.pausedUntil!) <= now) {
      if (store.meta.tabletGuardPause === undefined) retryIds.push(store.id);
      continue;
    }
    if (prior && now < prior.nextAt) {
      retryIds.push(store.id);
      continue;
    }
    // The store ledger decides whether a request can be sent again after a storage/transport error.
    // An unavailable store must not prevent another kitchen brand from recovering.
    const attempt = await safely('tablet guard reopen', () => resumeGuardPause(store, now), null);
    attempted = true;
    if (!attempt) {
      retryIds.push(store.id);
      continue;
    }
    const { outcome, row } = attempt;
    if (outcome === 'resumed') out.resumed.push(store.id);
    if (row?.result.status === 'blocked') out.blocked++;
    if (outcome === 'retry' || outcome === 'deferred') retryIds.push(store.id);
    if (outcome === 'held') holds[store.id] = guardHold(store, 'resume');
  }
  const heldIds = Object.keys(holds).filter((id) => holds[id].action === 'resume');
  const unconfirmed = unconfirmedPauses(holds);
  if (!retryIds.length && !heldIds.length && !unconfirmed) return undefined;
  if (prior && !attempted && retryIds.length === prior.retryIds.length && heldIds.length === prior.heldIds.length) return st;
  let attempts = prior?.attempts ?? 0;
  let nextAt = prior?.nextAt ?? now;
  if (attempted) {
    const delay = RESUME_RETRY_MIN[Math.min(attempts, RESUME_RETRY_MIN.length - 1)];
    attempts++;
    nextAt = now + delay * 60_000;
  }
  const unfinished = new Set([...retryIds, ...heldIds]);
  const guardPauses: NonNullable<GuardState['guardPauses']> = {};
  for (const store of owned) {
    if (unfinished.has(store.id)) guardPauses[store.id] = { identity: guardPauseIdentity(store), version: guardPauseVersion(store) };
  }
  return { ...st, storeIds: [], pendingIds: [], blocked: 0, failed: 0, unconfirmed, guardPauses, holds,
    resume: { retryIds, heldIds, attempts, nextAt } };
}

function pauseResults(rows: FanOut) {
  const blocked = rows.summary.blockedCount;
  const failed = rows.filter((r) => r.result.status !== 'blocked' && isGuardRefusal(r.result)).length;
  const unconfirmed = rows.filter((r) => !r.guardPause && !r.guardReleased && !isGuardRefusal(r.result)).length;
  return { blocked, failed, unconfirmed };
}

async function logNotPaused(loc: string, rows: FanOut): Promise<void> {
  const { blocked, failed, unconfirmed } = pauseResults(rows);
  if (!blocked && !failed && !unconfirmed) return;
  const details = [
    blocked ? `${blocked} blocked before sending` : '',
    failed ? `${failed} refused by the provider` : '',
    unconfirmed ? `${unconfirmed} unconfirmed; check the provider before sending another request` : '',
  ].filter(Boolean).join(', ');
  await logActivity({ actor: GUARD_ACTOR.name, source: GUARD_ACTOR.source, kind: 'device', action: 'guard_blocked', status: 'failed', locationCode: loc,
    summary: `Tablet-off guard ${loc}: ${details}.`, detail: { notSent: blocked > 0, summary: rows.summary, unconfirmed } });
}

/** One heartbeat of the guard. Never throws. */
export async function tickDowntimeGuard(now = Date.now()): Promise<GuardTick> {
  const out: GuardTick = { paused: [], extended: [], resumed: [], blocked: 0 };
  try {
    const entries = await readGuardConfigEntries({ strict: true });
    const configs = new Map(entries);
    const state = await getGuardState({ strict: true });
    const enabledLocs = entries.filter(([, config]) => config.success && config.data.enabled).map(([loc]) => loc);
    const configured = new Set([...configs.keys(), ...Object.keys(state)]);
    if (!configured.size) return out;
    const marked = (await safely('tablet guard store markers', () => storesFor({ locationCodes: [...configured] }), [] as ChannelStore[]))
      .filter((store) => !store.online && store.pausedUntil && guardPaused(store) && guardConfirmedEpisode(store));
    const locations = new Set([...enabledLocs, ...Object.keys(state), ...marked.map((s) => s.locationCode)]);
    if (!locations.size) return out;
    const devices = await listDevices();
    const hours = await safely('tablet-off guard hours read', () => getHours({ strict: true }), null);
    let changed = false;
    for (const loc of locations) {
      try {
        const parsed = configs.get(loc);
        if (parsed && !parsed.success) throw new Error('Invalid tablet guard settings.');
        const cfg = parsed?.data ?? DEFAULT_GUARD;
        let st = state[loc];
        if (st?.holds) {
          const holds = await currentHolds(loc, st.holds);
          if (holds !== st.holds) {
            st = { ...st, holds, unconfirmed: unconfirmedPauses(holds) };
            state[loc] = st;
            changed = true;
          }
        }
        const observed = adoptConfirmedPauses(st, marked.filter((store) => store.locationCode === loc), cfg, now);
        if (observed && observed !== st) {
          st = observed;
          state[loc] = st;
          changed = true;
        }
        const kitchen = devices.filter((d) => d.locationCode === loc && !d.revoked);
        const anyOnline = kitchen.some((d) => deviceStatus(d, now) === 'online');
        // A tablet is back (or the guard was switched off, or no tablet is enrolled any more): give back what it paused.
        if (st && (anyOnline || !cfg.enabled || !kitchen.length)) {
          const remaining = await resumeOwn(loc, st, now, out);
          if (remaining !== st) {
            if (remaining) state[loc] = remaining;
            else delete state[loc];
            changed = true;
          }
          continue;
        }
        if (!cfg.enabled || !kitchen.length || anyOnline) continue;
        if (st?.resume) {
          // A fresh outage cancels early reopen retries. An already reopened store can be paused again after grace.
          // A provider request with an uncertain outcome remains under review and is never extended here.
          const { resume, ...episode } = st;
          const retained = (await ownStores(loc, st, resume.retryIds)).map((s) => s.id);
          st = { ...episode, guardEpisode: undefined, storeIds: retained, attemptedIds: [...retained, ...Object.keys(st.holds ?? {})], pendingIds: [],
            guardPauses: pauseSnapshots(st, retained, undefined), blocked: 0, failed: 0 };
          state[loc] = st;
          changed = true;
        }
        if (!hours) continue;
        // Brands open right now (unknown hours never count as open: the guard acts only when someone should be cooking).
        const brands = [...new Set((await storesFor({ locationCode: loc })).map((s) => s.brandName))];
        const opened = brands.flatMap((b) => { const since = openSince(hours, b, loc, now); return since === null ? [] : [{ brand: b, since }]; });
        if (!opened.length) {
          // Closed now: the guard's timed pauses end on their own (timed-pause re-open); forget them once they are over.
          if (st && now >= st.untilMs) {
            const legacy = (await ownStores(loc, st)).filter((s) => s.meta.tabletGuardPause === undefined);
            if (!legacy.length && !Object.keys(st.holds ?? {}).length) {
              delete state[loc];
              changed = true;
            }
          }
          continue;
        }
        // "Off for N minutes during the opening hours": the grace time counts from the later of the last heartbeat and
        // the brand's opening, so a tablet switched off overnight is not "off for 13 h" on the first minute of service.
        const silentSince = offSince(kitchen, now);
        // Two workers starting the same episode before either writes state must describe the same outage.
        const guardEpisode = st?.guardEpisode ?? JSON.stringify([loc, silentSince]);
        const ready = new Set(opened.filter((o) => now - Math.max(silentSince, o.since) >= cfg.graceMin * 60_000).map((o) => o.brand));
        if (!ready.size) continue;
        const untilMs = now + cfg.pauseMin * 60_000;
        const targets = await candidates(loc, cfg.channels, ready);
        const online = targets.map((s) => s.id);
        if (st) {
          // Every pauseMin/2: re-extend the stores still paused by the guard (brands still open) and try again the ones of
          // the last attempt that did not take the pause and are still online. A brand that opens during the episode is
          // paused as soon as its own grace time is over (no wait). A store already targeted in this episode that a
          // person resumed (or re-paused) is left alone: never paused again until the episode ends.
          const attempted = new Set(st.attemptedIds ?? st.storeIds);
          const due = now - Date.parse(st.extendedAt) >= cfg.pauseMin * 30_000;
          const newIds = online.filter((id) => !attempted.has(id));
          if (!due && !newIds.length) continue;
          const own = due ? await ownStores(loc, st) : [];
          const extendIds = own.filter((s) => ready.has(s.brandName)).map((s) => s.id);
          const retryIds = due ? online.filter((id) => (st.pendingIds ?? []).includes(id)) : [];
          const fresh = [...new Set([...retryIds, ...newIds])];
          const ids = [...extendIds, ...fresh];
          let ok: string[] = [];
          let pauseRows: FanOut | undefined;
          let blocked = 0;
          let failed = 0;
          if (ids.length) {
            const rows = await setStoresOnline(ids, false, { untilMs, reason: GUARD_REASON, actor: GUARD_ACTOR, guardTargets: [...own, ...targets], guardEpisode, guardNow: now });
            pauseRows = rows;
            ok = rows.filter((r) => r.guardPause).map((r) => r.storeId);
            ({ blocked, failed } = pauseResults(rows));
            out.blocked += blocked;
            out.extended.push(...ok.filter((id) => extendIds.includes(id)));
            out.paused.push(...ok.filter((id) => fresh.includes(id)));
            if (fresh.length) await logNotPaused(loc, rows);
          }
          // An uncertain extension may already have changed the provider deadline.
          // Retain an old pause only if no extension was attempted, it succeeded, or it was definitely refused.
          const uncertain = new Set(pauseRows?.filter((r) => !r.guardPause && !isGuardRefusal(r.result)).map((r) => r.storeId));
          const kept = due ? own.filter((s) => !uncertain.has(s.id)).map((s) => s.id) : st.storeIds;
          const stillPending = due ? [] : (st.pendingIds ?? []);
          const retryable = (pauseRows ?? []).filter((r) => fresh.includes(r.storeId) && isGuardRefusal(r.result)).map((r) => r.storeId);
          const holds = pauseHolds(st.holds, pauseRows, [...own, ...targets]);
          state[loc] = {
            ...st, guardEpisode,
            storeIds: [...new Set([...kept, ...ok])], guardPauses: pauseSnapshots(st, kept, pauseRows),
            attemptedIds: [...new Set([...attempted, ...fresh])],
            pendingIds: [...new Set([...stillPending, ...retryable])],
            extendedAt: due ? new Date(now).toISOString() : st.extendedAt,
            untilMs: ok.length ? Math.max(untilMs, st.untilMs) : st.untilMs,
            blocked, failed, holds, unconfirmed: unconfirmedPauses(holds),
          };
          changed = true;
          continue;
        }
        const ids = online;
        if (!ids.length) continue;
        const rows = await setStoresOnline(ids, false, { untilMs, reason: GUARD_REASON, actor: GUARD_ACTOR, guardTargets: targets, guardEpisode, guardNow: now });
        const ok = rows.filter((r) => r.guardPause).map((r) => r.storeId);
        out.paused.push(...ok);
        out.blocked += rows.summary.blockedCount;
        await logNotPaused(loc, rows);
        // Remembered even when nothing went through (blocked or failed): the next attempt waits pauseMin/2, not every tick.
        state[loc] = {
          guardEpisode, storeIds: ok, attemptedIds: ids, pendingIds: rows.filter((r) => isGuardRefusal(r.result)).map((r) => r.storeId),
          guardPauses: pauseSnapshots(undefined, [], rows), holds: pauseHolds(undefined, rows, targets),
          pausedAt: new Date(now).toISOString(), extendedAt: new Date(now).toISOString(), untilMs,
          ...pauseResults(rows),
        };
        changed = true;
      } catch (e) {
        console.error(`[foodhub] tablet-off guard ${loc} failed`, e instanceof Error ? e.message : e);
      }
    }
    if (changed) await getRepo().setKv(GUARD_STATE_KEY, state);
  } catch (e) {
    console.error('[foodhub] tablet-off guard tick failed', e instanceof Error ? e.message : e);
  }
  return out;
}

/** Online stores of the chosen channels and of open brands at the kitchen — never relay, "do not touch" or forbidden stores. */
async function candidates(loc: string, channels: ChannelKey[], brands: Set<string>): Promise<ChannelStore[]> {
  return (await storesFor({ locationCode: loc, channels })).filter((s) => brands.has(s.brandName) && !isLockedStore(s) && !skipStatusHeld(s) && isStoreOnline(s));
}
