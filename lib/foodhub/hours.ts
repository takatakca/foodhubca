// Store hours, brand overrides, holidays and category schedules (Atlas "Schedules" / "Timing groups").
// One place to set hours; every platform receives them with the menu:
//   Uber Eats  → menus[].service_availability (+ POST holiday-hours)
//   DoorDash   → open_hours + special_hours (+ item hours for scheduled categories)
//   Skip       → menus[].availability (+ Food Hub takes the store offline on closed holidays)
import { nowIso } from './config';
import { getRepo } from './repo';
import { foodhubTimeZone, localParts, startOfLocalDayMs } from './time';
import type { DayKey, Holiday, HoursConfig, PublishContext, WeeklyHours } from './types';

export const DAYS: DayKey[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export type Slot = { open: string; close: string };
const KEY = 'hours';

export function emptyWeek(): WeeklyHours {
  return Object.fromEntries(DAYS.map((d) => [d, []])) as unknown as WeeklyHours;
}

export function allDayWeek(): WeeklyHours {
  return Object.fromEntries(DAYS.map((d) => [d, [{ open: '00:00', close: '23:59' }]])) as unknown as WeeklyHours;
}

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** Sorts, merges overlaps and splits overnight slots (22:00–02:00 → 22:00–23:59 + next day 00:00–02:00). */
export function normalizeWeek(week: Partial<WeeklyHours> | null | undefined): WeeklyHours {
  const out = emptyWeek();
  if (!week) return out;
  const add = (day: DayKey, a: number, b: number) => { if (b > a) out[day].push({ open: toHHMM(a), close: toHHMM(Math.min(b, 1439)) }); };
  DAYS.forEach((day, i) => {
    for (const s of week[day] ?? []) {
      if (!TIME.test(s.open) || !TIME.test(s.close)) continue;
      const a = toMin(s.open); const b = toMin(s.close);
      if (b > a) add(day, a, b);
      else if (b < a) { add(day, a, 1439); add(DAYS[(i + 1) % 7], 0, b); }
    }
  });
  for (const day of DAYS) {
    const sorted = out[day].map((s) => [toMin(s.open), toMin(s.close)]).sort((x, y) => x[0] - y[0]);
    const merged: number[][] = [];
    for (const [a, b] of sorted) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]);
    }
    out[day] = merged.map(([a, b]) => ({ open: toHHMM(a), close: toHHMM(b) }));
  }
  return out;
}

export function weekErrors(week: Partial<WeeklyHours> | null | undefined): string[] {
  const errors: string[] = [];
  for (const day of DAYS) for (const s of week?.[day] ?? []) {
    if (!TIME.test(s.open) || !TIME.test(s.close)) errors.push(`${day}: times must be HH:MM (got ${s.open}–${s.close})`);
    else if (s.open === s.close) errors.push(`${day}: ${s.open}–${s.close} is an empty slot`);
  }
  return errors;
}

export function intersectWeeks(a: WeeklyHours, b: WeeklyHours): WeeklyHours {
  const out = emptyWeek();
  for (const day of DAYS) for (const x of a[day] ?? []) for (const y of b[day] ?? []) {
    const start = Math.max(toMin(x.open), toMin(y.open)); const end = Math.min(toMin(x.close), toMin(y.close));
    if (end > start) out[day].push({ open: toHHMM(start), close: toHHMM(end) });
  }
  return normalizeWeek(out);
}

export function weekIsEmpty(week: WeeklyHours | null | undefined): boolean {
  return !week || DAYS.every((d) => (week[d] ?? []).length === 0);
}

export function weekMinutes(week: WeeklyHours): number {
  return DAYS.reduce((sum, d) => sum + (week[d] ?? []).reduce((s, p) => s + toMin(p.close) - toMin(p.open), 0), 0);
}

// ---------- storage ----------

/** With strict reads, an unavailable schedule is distinct from one that has not been set up. */
export async function getHours(opts: { strict?: boolean } = {}): Promise<HoursConfig> {
  const read = getRepo().getKv<HoursConfig>(KEY);
  const stored = await (opts.strict ? read : read.catch(() => null));
  return { locations: stored?.locations ?? {}, brands: stored?.brands ?? {}, holidays: stored?.holidays ?? [], updatedAt: stored?.updatedAt };
}

export async function saveHours(cfg: HoursConfig): Promise<HoursConfig> {
  const errors = [
    ...Object.entries(cfg.locations).flatMap(([loc, w]) => weekErrors(w).map((e) => `${loc} ${e}`)),
    ...Object.entries(cfg.brands).flatMap(([b, w]) => weekErrors(w).map((e) => `${b} ${e}`)),
    ...cfg.holidays.flatMap((h) => (/^\d{4}-\d{2}-\d{2}$/.test(h.date) ? [] : [`Holiday "${h.name}": date must be YYYY-MM-DD`])),
    ...cfg.holidays.flatMap((h) => holidaySlotErrors(h).map((e) => `Holiday "${h.name}": ${e}`)),
  ];
  if (errors.length) throw new Error(errors.slice(0, 5).join('; '));
  const clean: HoursConfig = {
    locations: Object.fromEntries(Object.entries(cfg.locations).map(([k, w]) => [k, normalizeWeek(w)])),
    brands: Object.fromEntries(Object.entries(cfg.brands).filter(([, w]) => w).map(([k, w]) => [k, normalizeWeek(w)])),
    holidays: cfg.holidays.map((h) => ({ ...h, name: h.name?.trim() || 'Holiday', locationCodes: h.locationCodes ?? [], slots: h.closed ? [] : normalizeSlots(h.slots ?? []) }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    updatedAt: nowIso(),
  };
  await getRepo().setKv(KEY, clean);
  return clean;
}

function normalizeSlots(slots: Slot[]): Slot[] {
  return normalizeWeek({ monday: slots } as Partial<WeeklyHours>).monday;
}

/** Holiday special hours are one local day: a slot that crosses midnight (18:00–02:00) would silently lose its after-midnight part. */
export function holidaySlotErrors(h: Pick<Holiday, 'closed' | 'slots'>): string[] {
  if (h.closed) return [];
  const errors: string[] = [];
  for (const s of h.slots ?? []) {
    if (!TIME.test(s.open) || !TIME.test(s.close)) errors.push(`times must be HH:MM (got ${s.open}–${s.close})`);
    else if (toMin(s.close) <= toMin(s.open)) errors.push(`${s.open}–${s.close} must end after it starts (holiday hours cannot cross midnight — use a closing time up to 23:59)`);
  }
  return errors;
}

/** Epoch ms of local wall-clock `date` + `minutes` in the hub zone (same two-pass offset trick as startOfLocalDayMs, so DST days stay right). */
function localMs(date: string, minutes: number, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const offsetAt = (ms: number) => { const p = localParts(ms, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
  const first = guess - offsetAt(guess);
  return guess - offsetAt(first);
}

/** Brand override wins; otherwise the location's hours; null = never set. */
export function effectiveHours(cfg: HoursConfig, brandName: string, locationCode: string): WeeklyHours | null {
  const week = cfg.brands[brandName] ?? cfg.locations[locationCode];
  return week ? normalizeWeek(week) : null;
}

export function localDate(ms: number, tz = foodhubTimeZone()): string {
  const p = localParts(ms, tz);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function holidaysFor(cfg: HoursConfig, locationCode: string, fromDate: string, days = 90): Holiday[] {
  const end = new Date(Date.parse(`${fromDate}T12:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
  return cfg.holidays.filter((h) => h.date >= fromDate && h.date <= end && (h.locationCodes.length === 0 || h.locationCodes.includes(locationCode)));
}

export async function publishContext(brandName: string, locationCode: string, cfg?: HoursConfig, now = Date.now()): Promise<PublishContext> {
  const hours = cfg ?? await getHours();
  const tz = foodhubTimeZone();
  const today = localDate(now, tz);
  return { hours: effectiveHours(hours, brandName, locationCode), holidays: holidaysFor(hours, locationCode, today), timezone: tz, today };
}

/** Day key of a local YYYY-MM-DD date. */
export function dayKeyOf(date: string): DayKey {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return DAYS[(dow + 6) % 7];
}

/** Open intervals (epoch ms) between from and to, honouring holidays. Used for "offline during open hours". */
export function openIntervals(week: WeeklyHours, holidays: Holiday[], fromMs: number, toMs: number, tz = foodhubTimeZone()): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let dayStart = startOfLocalDayMs(fromMs, tz); dayStart < toMs; dayStart = startOfLocalDayMs(dayStart + 36 * 3600_000, tz)) {
    const date = localDate(dayStart + 12 * 3600_000, tz);
    const holiday = holidays.find((h) => h.date === date);
    const slots = holiday ? (holiday.closed ? [] : holiday.slots ?? []) : week[dayKeyOf(date)] ?? [];
    for (const s of slots) {
      // Build the slot instants through the zone, not dayStart + minutes: DST days are 23 h / 25 h long.
      const a = Math.max(fromMs, localMs(date, toMin(s.open), tz));
      const b = Math.min(toMs, localMs(date, toMin(s.close), tz) + 60_000);
      if (b > a) out.push([a, b]);
    }
  }
  return out;
}

export function isOpenAt(week: WeeklyHours | null, holidays: Holiday[], ms: number, tz = foodhubTimeZone()): boolean {
  if (!week) return true;
  return openIntervals(week, holidays, ms, ms + 1, tz).length > 0;
}

// ---------- spoken hours (phone assistants) ----------

const DAY_EN: Record<DayKey, string> = { monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday', sunday: 'Sunday' };

/** Open intervals from `fromMs` on, with back-to-back slots joined (23:59 then 00:00 = one night). */
function joinedIntervals(week: WeeklyHours, holidays: Holiday[], fromMs: number, toMs: number, tz: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of openIntervals(week, holidays, fromMs, toMs, tz)) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 60_000) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

const hhmm = (ms: number, tz: string) => { const p = localParts(ms, tz); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; };

/** One local day's opening, overnight slots joined to the next morning: "16:30 to 03:15 (next morning)". */
function dayText(week: WeeklyHours, holidays: Holiday[], date: string, tz: string): string {
  const start = localMs(date, 0, tz);
  const end = localMs(date, 24 * 60, tz);
  // From a little before midnight (a night that started the day before) to 30 hours after.
  const all = joinedIntervals(week, holidays, start - 60_000, end + 30 * 3600_000, tz);
  const parts: string[] = [];
  for (const [a, b1] of all) {
    const b = b1 - 60_000; // openIntervals ends one minute after the closing time
    if (a <= start && b >= end - 2 * 60_000) { parts.push('open all day'); continue; }
    // Only openings that START this day: the after-midnight tail belongs to the night before.
    if (a < start || a >= end) continue;
    parts.push(`${hhmm(a, tz)} to ${b >= end ? `${hhmm(b, tz)} (next morning)` : hhmm(b, tz)}`);
  }
  const holiday = holidays.find((h) => h.date === date);
  const label = holiday ? ` (holiday: ${holiday.name})` : '';
  return parts.length ? `${parts.join(' and ')}${label}` : `closed${label}`;
}

export interface HoursFacts {
  state: 'open' | 'closed' | 'unknown';
  /** Model-facing English text, times as HH:MM on a 0–23 clock (the assistant says them the local way). */
  text: string;
  closesAt?: number;
  opensAt?: number;
}

/**
 * The hours of some brands at one kitchen, as the phone assistants are told: today and tomorrow, and whether it is open
 * now. "unknown" when none of the brands has hours there (the assistant is then told never to claim it is open).
 */
export function describeHours(cfg: HoursConfig, brands: string[], locationCode: string, now = Date.now(), tz = foodhubTimeZone()): HoursFacts {
  const groups = new Map<string, { week: WeeklyHours; brands: string[] }>();
  const missing: string[] = [];
  for (const b of brands) {
    const w = effectiveHours(cfg, b, locationCode);
    if (!w) { missing.push(b); continue; }
    const key = JSON.stringify(w);
    const g = groups.get(key);
    if (g) g.brands.push(b); else groups.set(key, { week: w, brands: [b] });
  }
  if (!groups.size) return { state: 'unknown', text: 'HOURS: NOT SET in Food Hub for this kitchen — never state opening hours or say that it is open; offer a team member or a message.' };
  const holidays = holidaysFor(cfg, locationCode, localDate(now - 86400_000, tz), 10);
  const today = localDate(now, tz);
  const tomorrow = localDate(startOfLocalDayMs(now, tz) + 36 * 3600_000, tz);
  let state: HoursFacts['state'] = 'closed';
  let closesAt: number | undefined;
  let opensAt: number | undefined;
  const lines: string[] = [];
  for (const g of groups.values()) {
    const iv = joinedIntervals(g.week, holidays, now - 36 * 3600_000, now + 8 * 86400_000, tz);
    const cur = iv.find(([a, b]) => a <= now && now < b);
    const nextOpen = iv.find(([a]) => a > now)?.[0];
    if (cur) { state = 'open'; closesAt = Math.max(closesAt ?? 0, cur[1] - 60_000); } else if (nextOpen && (!opensAt || nextOpen < opensAt)) opensAt = nextOpen;
    const when = (ms: number) => (localDate(ms, tz) === today ? 'today' : localDate(ms, tz) === tomorrow ? 'tomorrow' : `on ${DAY_EN[dayKeyOf(localDate(ms, tz))]}`);
    const nowText = cur
      ? (cur[1] - now > 6 * 86400_000 ? 'OPEN now' : `OPEN now, closes ${when(cur[1] - 60_000) === 'today' ? '' : `${when(cur[1] - 60_000)} `}at ${hhmm(cur[1] - 60_000, tz)}`)
      : nextOpen ? `CLOSED now, opens ${when(nextOpen)} at ${hhmm(nextOpen, tz)}` : 'CLOSED now (no opening in the next 7 days)';
    const who = groups.size > 1 || missing.length ? `${g.brands.join(', ')}: ` : '';
    lines.push(`${who}today ${DAY_EN[dayKeyOf(today)]} ${dayText(g.week, holidays, today, tz)}; tomorrow ${DAY_EN[dayKeyOf(tomorrow)]} ${dayText(g.week, holidays, tomorrow, tz)}; ${nowText}.`);
  }
  if (missing.length) lines.push(`${missing.join(', ')}: hours NOT SET — never state hours for ${missing.length > 1 ? 'them' : 'it'}.`);
  return { state, text: `HOURS (Montréal time, from Food Hub): ${lines.join(' ')}`, ...(closesAt ? { closesAt } : {}), ...(opensAt && state !== 'open' ? { opensAt } : {}) };
}

/** Is this brand open at this kitchen at `ms`? "unknown" when its hours were never set (phone orders are then refused). */
export function brandHoursState(cfg: HoursConfig, brand: string, locationCode: string, ms: number, tz = foodhubTimeZone()): 'open' | 'closed' | 'unknown' {
  const w = effectiveHours(cfg, brand, locationCode);
  if (!w) return 'unknown';
  return isOpenAt(w, holidaysFor(cfg, locationCode, localDate(ms - 86400_000, tz), 3), ms, tz) ? 'open' : 'closed';
}
