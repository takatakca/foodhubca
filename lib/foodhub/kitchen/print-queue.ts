// Print queue of the Food Hub tablet app (apps/kitchen-tablet): the kitchen's new orders (platform + our own) with a
// plain-text ticket each, for the tablet's own thermal printer. Where a Clover printer exists, Clover's print_event
// (pos/clover-order.ts printKitchenTicket) stays the first choice: the tablet's auto-print is switched off there.
//
//   GET  /api/foodhub/kitchen/print-queue?since=<iso>&location=<code>&device=<id>&paper=58|80&lang=fr|en
//   POST /api/foodhub/kitchen/print-queue/<orderId>/printed  { deviceId, source?, kind? }
//
// The tablet reserves a ticket BEFORE printing it. After the order is rechecked, an atomic insert confirms the
// reservation; only the caller whose confirmation succeeds may print. One claim per device, order and
// kind ('order' = the ticket, 'cancel' = the short « ANNULÉE » ticket, only for an order this device printed).
// A cancelled order is never printed. The first claim of a ticket in a kitchen also leaves a kitchen-wide mark: a
// reinstalled app (new device id, empty memory) is told what the kitchen already printed (printedElsewhere) and does
// not print it again.
//
// Who may call: a signed-in person who can see the kitchen ('view', location in scope), or an enrolled kitchen tablet
// (its signed device cookie, its own location only) — so printing goes on while the tablet sits on its PIN screen.
import { getActor, inScope, type AuthUser } from '../auth';
import { listDirectOrders, getDirectOrder } from '../delivery/store';
import { KITCHEN_SOURCES } from '../delivery/kitchen';
import type { DirectOrder } from '../delivery/types';
import { fail } from '../http';
import { deviceFromRequest, getDevice } from '../identity/devices';
import { isStoredCloverOperatorTest } from '../pos/clover-test-markers';
import { getRepo } from '../repo';
import { isWaitingScheduled } from '../scheduling';
import { can } from '../session';
import type { StoredOrder } from '../types';
import {
  directLabel, platformLabel, platformNumber, renderCancelTicket, renderKitchenTicket, ticketFromDirectOrder, ticketFromStoredOrder,
  type TicketLang, type TicketWidth,
} from './ticket-text';

export type PrintSource = 'platform' | 'direct';
export type PrintKind = 'order' | 'cancel';

export interface PrintQueueItem {
  /** Unique per ticket: `${source}:${orderId}:${kind}`. */
  id: string;
  orderId: string;
  source: PrintSource;
  kind: PrintKind;
  /** Platform (uber_eats, doordash…) or own-order source (phone, website…). */
  channel: string;
  number: string;
  brandName: string | null;
  locationCode: string;
  createdAt: string;
  /** When it reached the kitchen (fire time / payment released / created), or when it was cancelled. */
  at: string;
  /** Already claimed by this device (null when no device id was given). */
  printed: boolean | null;
  /**
   * Not claimed by this device, but already printed by another tablet of this kitchen (null when no device id was
   * given). The app reads it on its first run after an install or a data wipe: no second ticket for what the previous
   * install printed. Afterwards each tablet prints its own copy, as before.
   */
  printedElsewhere: boolean | null;
  ticket: string;
}

/** Default and furthest look-back of the since cursor. */
export const DEFAULT_SINCE_MS = 15 * 60_000;
export const MAX_SINCE_MS = 24 * 3600_000;
/** How far back orders are read to find the ones that reached the kitchen since the cursor (scheduled, paid later). */
const PLATFORM_WINDOW_MS = 24 * 3600_000;
const DIRECT_WINDOW_MS = 12 * 3600_000; // same as the kitchen screen (delivery/kitchen.ts)
const MAX_ITEMS = 50;

// ------------------------------------------------------------------ small pure helpers

export function validDeviceId(s: unknown): s is string {
  return typeof s === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(s);
}

export function ticketWidth(paper: unknown): TicketWidth {
  return String(paper ?? '').trim() === '58' ? 32 : 42;
}

export function ticketLang(lang: unknown): TicketLang {
  return String(lang ?? '').trim().toLowerCase().startsWith('en') ? 'en' : 'fr';
}

/** The since cursor: a valid ISO date, never in the future, never more than 24 h back. Default: 15 minutes back. */
export function parseSince(raw: unknown, now = Date.now()): string {
  const t = typeof raw === 'string' && raw ? Date.parse(raw) : NaN;
  const v = Number.isFinite(t) ? Math.min(now, Math.max(now - MAX_SINCE_MS, t)) : now - DEFAULT_SINCE_MS;
  return new Date(v).toISOString();
}

export function claimKey(deviceId: string, kind: PrintKind, source: PrintSource, orderId: string): string {
  return `tablet_print:${deviceId}:${kind}:${source}:${orderId}`;
}

/** Temporary claim. Older readers also recognize only the separate, confirmed key. */
export function printReservationKey(deviceId: string, kind: PrintKind, source: PrintSource, orderId: string): string {
  return `tablet_print_pending:${deviceId}:${kind}:${source}:${orderId}`;
}

/** Kitchen-wide mark left by the first tablet that printed this ticket (any device). */
export function kitchenPrintKey(kind: PrintKind, source: PrintSource, orderId: string): string {
  return `tablet_print_any:${kind}:${source}:${orderId}`;
}

function later(a: string, b?: string | null): string {
  if (!b) return a;
  const first = Date.parse(a);
  const next = Date.parse(b);
  return Number.isFinite(next) && (!Number.isFinite(first) || next > first) ? b : a;
}

/**
 * When a platform order reached the kitchen: its fire time for a scheduled order, else its arrival. An order that
 * came in through Clover's own DoorDash / Uber integration (viaPos) reaches Food Hub only at the next Clover import
 * (every few minutes) but keeps Clover's creation time: it counts from its import (timeline.seenAt, set then).
 */
export function platformKitchenAt(o: Pick<StoredOrder, 'createdAt' | 'timeline' | 'viaPos'>): string {
  const at = o.timeline?.firedAt ?? o.createdAt;
  return o.viaPos ? later(at, o.timeline?.seenAt) : at;
}

/** A platform order to cook now (not cancelled, not waiting for its fire time). */
export function platformToCook(o: Pick<StoredOrder, 'status' | 'timeline'>, now = Date.now()): boolean {
  return (o.status === 'new' || o.status === 'accepted') && !isWaitingScheduled(o, now);
}

/**
 * When an own order reached the kitchen: when it left the payment hold — paid (paylink.releasedAt) or switched to
 * « pay at the counter » (that event; the link is stopped at the same moment, paylink.cancelledAt) — else when it was
 * placed. Never earlier than its creation. (payAtCounter does not set releasedAt: that field means "paid".)
 */
export function directKitchenAt(o: Pick<DirectOrder, 'createdAt' | 'placedAt' | 'paylink' | 'events' | 'status'>): string {
  const pl = o.paylink as { releasedAt?: string; cancelledAt?: string } | undefined;
  const counter = [...(o.events ?? [])].reverse().find((e) => e.type === 'pay_at_counter')?.at;
  const leftHold = o.status === 'new' || o.status === 'in_kitchen' ? pl?.cancelledAt : undefined;
  let at = o.createdAt ?? o.placedAt;
  for (const t of [pl?.releasedAt, counter, leftHold]) at = later(at, t);
  return at;
}

/** An own order to cook now: one of the kitchen screen's sources, not held for payment, not done or cancelled. */
export function directToCook(o: Pick<DirectOrder, 'source' | 'status'>): boolean {
  return KITCHEN_SOURCES.includes(o.source) && (o.status === 'new' || o.status === 'in_kitchen');
}

function directCancelledAt(o: DirectOrder): string {
  return [...(o.events ?? [])].reverse().find((e) => e.type === 'cancelled')?.at ?? o.updatedAt;
}

// ------------------------------------------------------------------ who is calling

export type PrintCaller = { location: string; label: string; actor: AuthUser | null };

/** A staff session (with 'view', location in scope) or an enrolled tablet's device cookie (its own location). 401 otherwise. */
export async function resolvePrintCaller(req: Request, requested?: string | null): Promise<PrintCaller | Response> {
  const want = (requested ?? '').trim() || null;
  const actor = await getActor(req);
  if (actor) {
    if (!can(actor.role, 'view')) return fail(`Your role (${actor.role}) cannot do this.`, 403);
    let location = want;
    if (!location && actor.deviceId) location = (await getDevice(actor.deviceId))?.locationCode ?? null;
    if (!location && actor.locations.length === 1) location = actor.locations[0];
    if (!location) return fail('Choose the kitchen: add ?location=<code> (Settings in the tablet app).', 400, { needLocation: true });
    if (!inScope(actor, location)) return fail('This kitchen is not in your locations.', 403);
    return { location, label: actor.name, actor };
  }
  const device = await deviceFromRequest(req);
  if (device) {
    if (want && want !== device.locationCode) return fail('This tablet is enrolled for another kitchen.', 403);
    return { location: device.locationCode, label: `Tablet ${device.name}`, actor: null };
  }
  return fail('Please sign in.', 401);
}

// ------------------------------------------------------------------ the queue

export interface QueueOptions {
  location: string;
  since?: string | null;
  deviceId?: string | null;
  paper?: unknown;
  lang?: unknown;
  now?: number;
}

export async function buildPrintQueue(opts: QueueOptions): Promise<{ items: PrintQueueItem[]; since: string; serverTime: string; width: TicketWidth; lang: TicketLang }> {
  const now = opts.now ?? Date.now();
  const since = parseSince(opts.since, now);
  const sinceMs = Date.parse(since);
  const width = ticketWidth(opts.paper);
  const lang = ticketLang(opts.lang);
  const timeZone = process.env.FOODHUB_TIMEZONE || 'America/Toronto';
  const device = validDeviceId(opts.deviceId) ? opts.deviceId : null;
  const repo = getRepo();

  const [platform, direct] = await Promise.all([
    repo.listOrders({
      since: new Date(now - PLATFORM_WINDOW_MS).toISOString(), statuses: ['new', 'accepted', 'cancelled'], locationCodes: [opts.location], limit: 500,
      excludeCloverOperatorTests: true,
    }),
    listDirectOrders({ since: new Date(now - DIRECT_WINDOW_MS).toISOString(), limit: 1000, locationCodes: [opts.location] }),
  ]);

  type Draft = Omit<PrintQueueItem, 'printed' | 'printedElsewhere' | 'ticket'> & { render: () => string };
  const drafts: Draft[] = [];
  for (const o of platform) {
    if (o.locationCode !== opts.location) continue;
    const base = { orderId: o.id, source: 'platform' as const, channel: o.channel, number: platformNumber(o), brandName: o.brandName ?? null, locationCode: opts.location, createdAt: o.createdAt };
    const kitchenAt = platformKitchenAt(o);
    if (platformToCook(o, now) && Date.parse(kitchenAt) >= sinceMs) {
      drafts.push({ ...base, id: `platform:${o.id}:order`, kind: 'order', at: kitchenAt, render: () => renderKitchenTicket(ticketFromStoredOrder(o), { width, lang, timeZone }) });
    } else if (o.status === 'cancelled' && device) {
      const at = o.timeline?.cancelledAt ?? o.updatedAt;
      if (Date.parse(at) >= sinceMs) drafts.push({ ...base, id: `platform:${o.id}:cancel`, kind: 'cancel', at, render: () => renderCancelTicket({ platform: platformLabel(o.channel), number: platformNumber(o), brandName: o.brandName, cancelledAt: at, reason: o.timeline?.cancelReason }, { width, lang, timeZone }) });
    }
  }
  for (const o of direct) {
    if (o.locationCode !== opts.location || !KITCHEN_SOURCES.includes(o.source)) continue;
    const base = { orderId: o.id, source: 'direct' as const, channel: o.source, number: o.number, brandName: o.brandName ?? null, locationCode: opts.location, createdAt: o.createdAt };
    const kitchenAt = directKitchenAt(o);
    if (directToCook(o) && Date.parse(kitchenAt) >= sinceMs) {
      drafts.push({ ...base, id: `direct:${o.id}:order`, kind: 'order', at: kitchenAt, render: () => renderKitchenTicket(ticketFromDirectOrder(o, lang), { width, lang, timeZone }) });
    } else if (o.status === 'cancelled' && device) {
      const at = directCancelledAt(o);
      if (Date.parse(at) >= sinceMs) drafts.push({ ...base, id: `direct:${o.id}:cancel`, kind: 'cancel', at, render: () => renderCancelTicket({ platform: directLabel(o.source, lang), number: o.number, brandName: o.brandName, cancelledAt: at }, { width, lang, timeZone }) });
    }
  }
  drafts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const items: PrintQueueItem[] = [];
  for (const d of drafts) {
    if (items.length >= MAX_ITEMS) break;
    let printed: boolean | null = null;
    let printedElsewhere: boolean | null = null;
    if (device) {
      const receipt = await repo.getKv<{ deviceId?: string; at?: string; kitchenRecorded?: boolean }>(claimKey(device, d.kind, d.source, d.orderId));
      printed = Boolean(receipt);
      // Older servers recorded the installation first. Its next signed read can recover the kitchen marker.
      if (d.kind === 'order' && receipt?.deviceId === device && receipt.kitchenRecorded !== true &&
          typeof receipt.at === 'string' && Number.isFinite(Date.parse(receipt.at))) {
        const kitchenKey = kitchenPrintKey(d.kind, d.source, d.orderId);
        if (!await repo.getKv(kitchenKey)) await repo.claimKv(kitchenKey, { at: receipt.at, deviceId: device });
      }
      // A cancel ticket only for an order this tablet printed (and only once).
      if (d.kind === 'cancel' && (printed || !(await repo.getKv(claimKey(device, 'order', d.source, d.orderId))))) continue;
      printedElsewhere = !printed && d.kind === 'order' && Boolean(await repo.getKv(kitchenPrintKey(d.kind, d.source, d.orderId)));
    }
    const { render, ...rest } = d;
    items.push({ ...rest, printed, printedElsewhere, ticket: render() });
  }
  return { items, since, serverTime: new Date(now).toISOString(), width, lang };
}

// ------------------------------------------------------------------ the claim

type OrderPrintRefusal = 'other_kitchen' | 'cancelled' | 'not_cancelled' | 'not_for_kitchen';

export type ClaimResult =
  | { claimed: true; id: string; recovered?: true }
  | { claimed: false; id?: string; reason: OrderPrintRefusal | 'already_printed' | 'not_printed_here' | 'not_found' | 'conflict' };

type Found = { source: 'platform'; order: StoredOrder } | { source: 'direct'; order: DirectOrder };

async function findOrder(orderId: string, source?: PrintSource | null): Promise<Found | null> {
  if (source !== 'direct') {
    const o = await getRepo().getOrder(orderId);
    if (o) return isStoredCloverOperatorTest(o) ? null : { source: 'platform', order: o };
  }
  if (source !== 'platform') {
    const d = await getDirectOrder(orderId);
    if (d) return { source: 'direct', order: d };
  }
  return null;
}

function orderPrintRefusal(found: Found, kind: PrintKind, location: string, now?: number): OrderPrintRefusal | null {
  if (found.order.locationCode !== location) return 'other_kitchen';
  const cancelled = found.order.status === 'cancelled';
  if (kind === 'cancel') return cancelled ? null : 'not_cancelled';
  if (cancelled) return 'cancelled';
  const toCook = found.source === 'platform' ? platformToCook(found.order, now) : directToCook(found.order);
  return toCook ? null : 'not_for_kitchen';
}

export interface CancelPrintAttempt {
  id: string;
  authority: string;
  isCurrent: () => Promise<boolean>;
}

type TabletPrintClaim = {
  at: string;
  cancelAttempt?: { id: string; authority: string; location: string };
};

type ClaimArgs = {
  orderId: string;
  deviceId: string;
  location: string;
  by: string;
  source?: PrintSource | null;
  kind?: PrintKind | null;
  now?: number;
  cancelAttempt?: CancelPrintAttempt;
};

function cancelAttemptOf(opts: ClaimArgs, kind: PrintKind): TabletPrintClaim['cancelAttempt'] {
  return kind === 'cancel' && opts.cancelAttempt
    ? { id: opts.cancelAttempt.id, authority: opts.cancelAttempt.authority, location: opts.location }
    : undefined;
}

async function cancellationClaimRefusal(opts: ClaimArgs, source: PrintSource, orderId: string, id: string): Promise<Extract<ClaimResult, { claimed: false }> | null> {
  const current = await findOrder(orderId, source);
  if (!current) return { claimed: false, reason: 'not_found' };
  if (current.order.locationCode !== opts.location) return { claimed: false, reason: 'other_kitchen' };
  if (current.order.status !== 'cancelled') return { claimed: false, id, reason: 'not_cancelled' };
  if (!await getRepo().getKv(claimKey(opts.deviceId, 'order', source, orderId))) return { claimed: false, id, reason: 'not_printed_here' };
  return await opts.cancelAttempt?.isCurrent() ? null : { claimed: false, reason: 'other_kitchen' };
}

async function previouslyClaimed(opts: ClaimArgs, kind: PrintKind, source: PrintSource, orderId: string, id: string): Promise<ClaimResult> {
  const attempt = kind === 'cancel' ? opts.cancelAttempt : undefined;
  if (attempt) {
    const repo = getRepo();
    const saved = await repo.getKv<TabletPrintClaim>(claimKey(opts.deviceId, 'cancel', source, orderId));
    const age = (opts.now ?? Date.now()) - Date.parse(saved?.at ?? '');
    const recorded = saved?.cancelAttempt;
    if (age >= 0 && age <= MAX_SINCE_MS && recorded?.id === attempt.id && recorded.authority === attempt.authority && recorded.location === opts.location) {
      const refusal = await cancellationClaimRefusal(opts, source, orderId, id);
      if (refusal) return refusal;
      return { claimed: true, id, recovered: true };
    }
  }
  return { claimed: false, id, reason: 'already_printed' };
}

/**
 * Confirms one ticket for one device, before it is printed. A retry can resume the reservation and recheck the
 * order. Ordinary tickets can recover via the queue. A cancellation is hidden once claimed. Its originating
 * installation can replay a matching confirmed attempt.
 */
export async function claimTabletPrint(opts: ClaimArgs): Promise<ClaimResult> {
  const kind: PrintKind = opts.kind === 'cancel' ? 'cancel' : 'order';
  const found = await findOrder(opts.orderId, opts.source);
  if (!found) return { claimed: false, reason: 'not_found' };
  const { source, order } = found;
  const refusal = orderPrintRefusal(found, kind, opts.location, opts.now);
  if (refusal === 'other_kitchen') return { claimed: false, reason: refusal };
  const id = `${source}:${order.id}:${kind}`;
  if (refusal) return { claimed: false, id, reason: refusal };
  const repo = getRepo();
  if (kind === 'cancel' && !(await repo.getKv(claimKey(opts.deviceId, 'order', source, order.id)))) {
    return { claimed: false, id, reason: 'not_printed_here' };
  }
  const key = claimKey(opts.deviceId, kind, source, order.id);
  if (await repo.getKv(key)) return previouslyClaimed(opts, kind, source, order.id, id);
  const pendingKey = printReservationKey(opts.deviceId, kind, source, order.id);
  const proposed = { at: new Date(opts.now ?? Date.now()).toISOString(), nonce: crypto.randomUUID() };
  const pending = await repo.claimKv(pendingKey, proposed) ? proposed : await repo.getKv<typeof proposed>(pendingKey);
  if (!pending?.nonce) return { claimed: false, id, reason: 'conflict' };
  try {
    // Recheck after reserving. A pending claim is invisible to the queue and cannot produce a cancel ticket.
    const current = await findOrder(order.id, source);
    const currentRefusal = current ? orderPrintRefusal(current, kind, opts.location, opts.now) : 'not_found';
    if (currentRefusal === 'not_found' || currentRefusal === 'other_kitchen') return { claimed: false, reason: currentRefusal };
    if (currentRefusal) return { claimed: false, id, reason: currentRefusal };
    const cancelAttempt = cancelAttemptOf(opts, kind);
    if (cancelAttempt) {
      const currentRefusal = await cancellationClaimRefusal(opts, source, order.id, id);
      if (currentRefusal) return currentRefusal;
    }
    const confirmed = await repo.confirmTabletPrint(
      key, { at: proposed.at, nonce: pending.nonce, deviceId: opts.deviceId, by: opts.by, kitchenRecorded: true, ...(cancelAttempt ? { cancelAttempt } : {}) },
      kitchenPrintKey(kind, source, order.id), { at: proposed.at, deviceId: opts.deviceId },
    );
    if (!confirmed) return { claimed: false, id, reason: 'conflict' };
  } finally {
    await repo.releaseKvIf(pendingKey, pending).catch(() => undefined);
  }
  if (source === 'platform') {
    await repo.addEvent(order.id, kind === 'cancel' ? 'tablet_cancel_printed' : 'tablet_printed', { message: `${kind === 'cancel' ? 'Cancel ticket' : 'Ticket'} claimed by the kitchen tablet app`, deviceId: opts.deviceId, by: opts.by }).catch(() => undefined);
  }
  return { claimed: true, id };
}
