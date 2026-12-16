// Direct-channel lifecycle marketing: behavioural segments and automated campaigns (welcome, win-back, VIP, seasonal).
// PURE and PLAN-ONLY: given customers, send history and "now", it says who WOULD get which message and why a customer
// was skipped. It never sends anything and never reads the clock; nothing here is proof that a message reached anyone.
//
// Rules that are not negotiable:
//  - Only customers of OUR direct channel (website, Clover, phone, AI phone) are marketable. A delivery-platform
//    customer belongs to that platform and is never an input of this module (see data.ts).
//  - No explicit marketing consent (Québec Loi 25 / CASL) or no contact point = skipped, whatever the segment.
//  - One marketing message per customer per run, and none inside the frequency-cap window.
//  - SMS is held until the morning (quiet hours); e-mail is preferred when both exist.
import { foodhubTimeZone } from '../time';

export type CampaignKind = 'welcome' | 'win_back' | 'vip' | 'seasonal';
export type MessageChannel = 'sms' | 'email';
export type Segment = 'new' | 'active' | 'vip' | 'at_risk' | 'lapsed' | 'lost';

export interface CountedOrder { /** epoch ms */ at: number; total: number }

export interface MarketableCustomer {
  id: string;
  phone?: string;
  email?: string;
  lang: 'fr' | 'en';
  /** Explicit opt-in recorded on the customer record. Default false: never inferred from an order. */
  marketingConsent: boolean;
  /** Direct-channel counted orders only. */
  orders: CountedOrder[];
}

export interface SeasonalWindow {
  /** Stable id, e.g. "holiday-2026": each window is sent at most once per customer. */
  id: string;
  /** Inclusive local dates YYYY-MM-DD. */
  from: string;
  to: string;
}

export interface LifecycleConfig {
  welcomeWithinDays: number;
  winBackMinDays: number;
  winBackMaxDays: number;
  vipMinOrders: number;
  vipMinSpend: number;
  vipWindowDays: number;
  /** A customer who got any marketing message in this many days gets none. */
  capDays: number;
  /** Do not repeat the same kind within this many days (seasonal: once per window id). */
  cooldownDays: Record<Exclude<CampaignKind, 'seasonal'>, number>;
  /** Local hours [start, end): SMS is only planned inside it. */
  smsHours: [number, number];
  seasonal: SeasonalWindow[];
}

export const DEFAULT_LIFECYCLE_CONFIG: LifecycleConfig = {
  welcomeWithinDays: 3, winBackMinDays: 45, winBackMaxDays: 120,
  vipMinOrders: 5, vipMinSpend: 150, vipWindowDays: 90,
  capDays: 7, cooldownDays: { welcome: 3650, win_back: 60, vip: 90 }, smsHours: [9, 21], seasonal: [],
};

export interface SendRecord {
  customerId: string;
  kind: CampaignKind;
  /** welcome | win_back | vip | seasonal:<window id> */
  campaignKey: string;
  /** epoch ms */
  at: number;
}

export interface PlannedSend {
  customerId: string;
  kind: CampaignKind;
  campaignKey: string;
  channel: MessageChannel;
  lang: 'fr' | 'en';
  segment: Segment;
  /** ISO: not before this instant (SMS quiet hours). Equal to `now` when it can go at once. */
  notBefore: string;
  reason: string;
}

export type SkipReason = 'no_consent' | 'no_contact' | 'frequency_cap' | 'cooldown' | 'not_eligible';
export interface Skipped { customerId: string; reason: SkipReason }

const DAY = 86400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function localHour(ms: number, tz = foodhubTimeZone()): number {
  const h = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(ms);
  return Number(h) % 24;
}

export function localDay(ms: number, tz = foodhubTimeZone()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

/** First instant at or after `ms` whose local hour is inside [start, end). Steps of 15 minutes, DST safe. */
export function nextSmsSlot(ms: number, hours: [number, number], tz = foodhubTimeZone()): number {
  let t = ms;
  for (let i = 0; i < 96 && !(localHour(t, tz) >= hours[0] && localHour(t, tz) < hours[1]); i++) t += 15 * 60_000;
  return t;
}

/** Behavioural segment from the order history alone. A customer with no counted order has no segment. */
export function segmentOf(c: Pick<MarketableCustomer, 'orders'>, now: number, cfg: LifecycleConfig = DEFAULT_LIFECYCLE_CONFIG): Segment | null {
  const orders = c.orders.filter((o) => o.at <= now);
  if (!orders.length) return null;
  const last = Math.max(...orders.map((o) => o.at));
  const sinceLast = (now - last) / DAY;
  if (sinceLast > cfg.winBackMaxDays) return 'lost';
  if (sinceLast >= cfg.winBackMinDays) return 'lapsed';
  const recent = orders.filter((o) => now - o.at <= cfg.vipWindowDays * DAY);
  if (recent.length >= cfg.vipMinOrders || recent.reduce((s, o) => s + o.total, 0) >= cfg.vipMinSpend) return 'vip';
  if (orders.length === 1) return 'new';
  return sinceLast >= cfg.winBackMinDays / 2 ? 'at_risk' : 'active';
}

export function segmentSummary(customers: MarketableCustomer[], now: number, cfg: LifecycleConfig = DEFAULT_LIFECYCLE_CONFIG): Record<Segment | 'never_ordered', number> {
  const out: Record<Segment | 'never_ordered', number> = { new: 0, active: 0, vip: 0, at_risk: 0, lapsed: 0, lost: 0, never_ordered: 0 };
  for (const c of customers) out[segmentOf(c, now, cfg) ?? 'never_ordered']++;
  return out;
}

function seasonalWindow(now: number, cfg: LifecycleConfig): SeasonalWindow | null {
  const day = localDay(now);
  return cfg.seasonal.find((w) => day >= w.from && day <= w.to) ?? null;
}

/**
 * Who would get what. Priority per customer: welcome > vip > win_back > seasonal (one message per run).
 * A rule that does not apply is silent; only a rule that applied and was blocked produces a `skipped` row.
 */
export function planLifecycle(customers: MarketableCustomer[], history: SendRecord[], now: number, cfg: LifecycleConfig = DEFAULT_LIFECYCLE_CONFIG): { planned: PlannedSend[]; skipped: Skipped[] } {
  const planned: PlannedSend[] = [];
  const skipped: Skipped[] = [];
  const win = seasonalWindow(now, cfg);
  const byCustomer = new Map<string, SendRecord[]>();
  for (const h of history) (byCustomer.get(h.customerId) ?? byCustomer.set(h.customerId, []).get(h.customerId)!).push(h);

  for (const c of customers) {
    const seg = segmentOf(c, now, cfg);
    if (!seg) continue;
    const past = byCustomer.get(c.id) ?? [];
    const orders = c.orders.filter((o) => o.at <= now);
    const first = Math.min(...orders.map((o) => o.at));

    // Which rule applies, in priority order.
    let kind: CampaignKind | null = null;
    let reason = '';
    if (orders.length === 1 && now - first <= cfg.welcomeWithinDays * DAY) { kind = 'welcome'; reason = 'first direct order within the welcome window'; }
    else if (seg === 'vip') { kind = 'vip'; reason = `${cfg.vipMinOrders}+ orders or $${cfg.vipMinSpend}+ in ${cfg.vipWindowDays} days`; }
    else if (seg === 'lapsed') { kind = 'win_back'; reason = `last order ${cfg.winBackMinDays}-${cfg.winBackMaxDays} days ago`; }
    else if (win && seg !== 'lost') { kind = 'seasonal'; reason = `seasonal window ${win.id}`; }
    if (!kind) continue;
    const campaignKey = kind === 'seasonal' ? `seasonal:${win!.id}` : kind;

    // Blocks, most legally significant first.
    if (!c.marketingConsent) { skipped.push({ customerId: c.id, reason: 'no_consent' }); continue; }
    const email = String(c.email ?? '').trim();
    const phone = String(c.phone ?? '').trim();
    if (!email.includes('@') && !phone) { skipped.push({ customerId: c.id, reason: 'no_contact' }); continue; }
    if (past.some((h) => now - h.at < cfg.capDays * DAY)) { skipped.push({ customerId: c.id, reason: 'frequency_cap' }); continue; }
    const cooldown = kind === 'seasonal' ? Infinity : cfg.cooldownDays[kind];
    if (past.some((h) => h.campaignKey === campaignKey && (kind === 'seasonal' || now - h.at < cooldown * DAY))) { skipped.push({ customerId: c.id, reason: 'cooldown' }); continue; }

    const channel: MessageChannel = email.includes('@') ? 'email' : 'sms';
    const notBefore = channel === 'sms' ? nextSmsSlot(now, cfg.smsHours) : now;
    planned.push({ customerId: c.id, kind, campaignKey, channel, lang: c.lang, segment: seg, notBefore: new Date(notBefore).toISOString(), reason });
  }
  return { planned, skipped };
}

export interface CampaignRevenueRow {
  campaignKey: string;
  sends: number;
  convertedCustomers: number;
  orders: number;
  revenue: number;
  conversionPct: number;
  revenuePerSend: number;
}

/**
 * Revenue per campaign from SENT messages only (pass real send records, never planned ones). An order is credited to
 * the latest send to that customer made before it, within `attributionDays`; each order is credited once. Orders placed
 * before the send, or after the window, credit nothing. This is last-touch attribution, not proof of causation.
 */
export function campaignRevenue(sends: SendRecord[], ordersByCustomer: Map<string, CountedOrder[]>, attributionDays = 7): CampaignRevenueRow[] {
  const rows = new Map<string, { sends: number; customers: Set<string>; orders: number; revenue: number }>();
  const row = (k: string) => rows.get(k) ?? rows.set(k, { sends: 0, customers: new Set(), orders: 0, revenue: 0 }).get(k)!;
  const sendsBy = new Map<string, SendRecord[]>();
  for (const s of sends) { row(s.campaignKey).sends++; (sendsBy.get(s.customerId) ?? sendsBy.set(s.customerId, []).get(s.customerId)!).push(s); }
  for (const [customerId, list] of sendsBy) {
    list.sort((a, b) => a.at - b.at);
    for (const o of ordersByCustomer.get(customerId) ?? []) {
      let credit: SendRecord | null = null;
      for (const s of list) if (s.at <= o.at && o.at - s.at <= attributionDays * DAY) credit = s;
      if (!credit) continue;
      const r = row(credit.campaignKey);
      r.customers.add(customerId); r.orders++; r.revenue += o.total;
    }
  }
  return [...rows.entries()].map(([campaignKey, r]) => ({
    campaignKey, sends: r.sends, convertedCustomers: r.customers.size, orders: r.orders, revenue: r2(r.revenue),
    conversionPct: r.sends ? r2((r.customers.size / r.sends) * 100) : 0,
    revenuePerSend: r.sends ? r2(r.revenue / r.sends) : 0,
  })).sort((a, b) => b.revenue - a.revenue || a.campaignKey.localeCompare(b.campaignKey));
}
