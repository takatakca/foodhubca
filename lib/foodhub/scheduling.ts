// Scheduled (advance) orders: the platform sends them early; the kitchen must start at the right time.
// Food Hub still puts them in Clover and accepts them right away (platform rule), but the kitchen ticket
// prints at "fire time" = customer time − prep time, and they wait in a "Scheduled" lane until then.
import { logActivity } from './activity';
import { UBER_POLL_ROUTE_REVIEW } from './adapters/uber-link';
import { CHANNEL_LABELS, nowIso } from './config';
import { doorDashRouteFingerprint, isDirectDoorDashOrder } from './doordash/route-binding';
import { cloverAutoPrintEnabled, defaultCloverMerchant } from './pos/clover';
import { CLOVER_REPRINT_KITCHEN_CHANGED, cloverKitchenChanged, printKitchenTicket } from './pos/clover-order';
import { getRepo, hasUnresolvedLegacySkipCloverReceipt } from './repo';
import { holdUnresolvedLegacySkipCloverReceipt } from './clover-settle';
import { localTimeLabel } from './time';
import type { ChannelStore, NormalizedOrder, StoredOrder } from './types';

/** Fire-time print attempts before the order is released to the kitchen lane with a "Ticket not printed" flag. */
export const MAX_FIRE_PRINT_ATTEMPTS = 3;

/** An order counts as scheduled when the customer wants it this many minutes after it arrives (default 60). */
export function scheduledThresholdMin() {
  const v = Number(process.env.FOODHUB_SCHEDULED_AFTER_MIN);
  return Number.isFinite(v) && v > 0 ? v : 60;
}

export function scheduledInfo(n: Pick<NormalizedOrder, 'readyBy'>, prepMinutes: number, now = Date.now()): { scheduledFor: string; fireAt: string } | null {
  if (!n.readyBy) return null;
  const due = Date.parse(n.readyBy);
  if (!Number.isFinite(due) || due - now < scheduledThresholdMin() * 60_000) return null;
  // Kitchen should already have started (prep ≥ time left): not scheduled, print once on arrival like any order.
  if (due - prepMinutes * 60_000 <= now) return null;
  return { scheduledFor: new Date(due).toISOString(), fireAt: new Date(due - prepMinutes * 60_000).toISOString() };
}

export function isWaitingScheduled(o: Pick<StoredOrder, 'timeline' | 'status'>, now = Date.now()) {
  return Boolean(o.timeline?.fireAt && !o.timeline.firedAt && Date.parse(o.timeline.fireAt) > now && ['new', 'accepted'].includes(o.status));
}

const KITCHEN_ATTENTION_MS = 3 * 3600_000;

export function kitchenAttentionAt(o: Pick<StoredOrder, 'createdAt' | 'status' | 'timeline'>): string {
  return o.status === 'accepted' ? o.timeline?.firedAt ?? o.createdAt : o.createdAt;
}

export function unseenKitchenAgeMs(o: StoredOrder, now: number): number | null {
  if (o.status !== 'accepted' || o.timeline?.seenAt || o.timeline?.inactiveKitchenHold || isWaitingScheduled(o, now)) return null;
  const age = now - Date.parse(kitchenAttentionAt(o));
  return age >= 0 && age < KITCHEN_ATTENTION_MS ? age : null;
}

/** A release can be recent even when the order was placed days ago. Read this lane separately from history. */
export function listRecentUnseenReleases(now: number, locationCodes?: string[]): Promise<StoredOrder[]> {
  return getRepo().listOrders({
    statuses: ['accepted'], limit: 500, locationCodes,
    unseenFiredWithin: { since: new Date(now - KITCHEN_ATTENTION_MS).toISOString(), through: new Date(now).toISOString() },
  });
}

const DOORDASH_SCHEDULED_PRINT_REVIEW = 'The original DoorDash kitchen or Clover register could not be verified. Compare the order and store mapping before reprinting.';

function canFireScheduled(order: StoredOrder, now: number): boolean {
  const { timeline, status } = order;
  return (status === 'new' || status === 'accepted') && Boolean(timeline?.fireAt && Date.parse(timeline.fireAt) <= now)
    && !timeline?.firedAt && !timeline?.inactiveKitchenHold && (status !== 'new' || !timeline?.doorDashAutoIntakePending)
    && order.channelError !== UBER_POLL_ROUTE_REVIEW && order.posError !== UBER_POLL_ROUTE_REVIEW;
}

async function matchesScheduledDoorDashRegister(order: StoredOrder, store: ChannelStore | null): Promise<boolean> {
  const receiptMerchant = order.timeline?.posMerchantId;
  if (!store || !order.locationCode || store.locationCode !== order.locationCode || !receiptMerchant) return false;
  const register = store.cloverMerchantId || await defaultCloverMerchant();
  if (register !== receiptMerchant) return false;
  const savedRoute = order.timeline?.doorDashIntakeRoute;
  return Boolean(savedRoute && doorDashRouteFingerprint(store, register) === savedRoute);
}

/** Housekeeping: print the kitchen ticket of every scheduled order whose fire time has come. */
export async function fireDueScheduled(now = Date.now()): Promise<number> {
  const repo = getRepo();
  // Open orders only, with no createdAt bound: advance orders can be placed days before their fire time.
  const open = await repo.listOrders({ limit: 5000, statuses: ['new', 'accepted'] });
  const due = open.filter((o) => canFireScheduled(o, now));
  let fired = 0;
  for (const o of due) {
    if (hasUnresolvedLegacySkipCloverReceipt(o)) {
      await holdUnresolvedLegacySkipCloverReceipt(o);
      continue;
    }
    const store = await repo.findStore(o.channel, o.channelStoreId);
    const tag = `${CHANNEL_LABELS[o.channel]} #${o.displayId || o.externalOrderId.slice(0, 8)}`;
    const dueLabel = localTimeLabel(o.timeline!.scheduledFor ?? o.timeline!.fireAt!);
    let printedAt: string | undefined;
    let printError: string | undefined;
    const autoPrint = cloverAutoPrintEnabled();
    const verifyDoorDashPrint = Boolean(o.posOrderId && o.timeline?.doorDashIntakeRoute) && autoPrint && isDirectDoorDashOrder(o);
    const routeError = verifyDoorDashPrint ? DOORDASH_SCHEDULED_PRINT_REVIEW : CLOVER_REPRINT_KITCHEN_CHANGED;
    let mappingChanged = Boolean(o.posOrderId) && autoPrint && (verifyDoorDashPrint
      ? !await matchesScheduledDoorDashRegister(o, store) : cloverKitchenChanged(o, store));
    const attempts = (o.timeline?.printAttempts ?? 0) + 1;
    if (mappingChanged) {
      printError = routeError;
      await repo.addEvent(o.id, 'print_failed', { message: printError });
    } else if (o.posOrderId && autoPrint) {
      const blocked: { reason?: 'stale_order' | 'route_changed' } = {};
      const p = await printKitchenTicket(o.posOrderId, o.timeline?.posMerchantId ?? store?.cloverMerchantId, o.locationCode,
        verifyDoorDashPrint ? async (merchantId) => {
          const fresh = await repo.getOrder(o.id).catch(() => null);
          if (!fresh || !canFireScheduled(fresh, now) || !isDirectDoorDashOrder(fresh)
            || fresh.posOrderId !== o.posOrderId || fresh.locationCode !== o.locationCode
            || fresh.timeline?.fireAt !== o.timeline?.fireAt || fresh.channelStoreId !== o.channelStoreId
            || fresh.timeline?.posMerchantId !== o.timeline?.posMerchantId
            || fresh.timeline?.doorDashIntakeRoute !== o.timeline?.doorDashIntakeRoute) {
            blocked.reason = 'stale_order';
            throw new Error('The scheduled order changed before printing.');
          }
          const currentStore = await repo.findStore(fresh.channel, fresh.channelStoreId).catch(() => null);
          if (merchantId !== fresh.timeline?.posMerchantId || !await matchesScheduledDoorDashRegister(fresh, currentStore)) {
            blocked.reason = 'route_changed';
            throw new Error(routeError);
          }
        } : undefined);
      if (blocked.reason === 'stale_order') continue;
      mappingChanged = blocked.reason === 'route_changed';
      if (p.ok) printedAt = nowIso(); else printError = mappingChanged ? routeError : p.message;
      await repo.addEvent(o.id, p.ok ? 'printed' : 'print_failed', { message: `${printError ?? p.message} (scheduled order — fire time, attempt ${attempts})` });
    } else if (!o.posOrderId) {
      printError = 'order is not in Clover — use "Send to Clover", then Reprint';
    }
    if (printError && !mappingChanged && o.posOrderId && attempts < MAX_FIRE_PRINT_ATTEMPTS) {
      // Ticket did not print: keep the order in the Scheduled lane (firedAt unset) and retry on the next sync.
      await repo.patchOrder(o.id, { printError, printAttempts: attempts });
      await logActivity({ actor: 'TAKATAK automation', source: 'automation', kind: 'order', action: 'scheduled_fire', status: 'failed', channel: o.channel, brandName: o.brandName, locationCode: o.locationCode, orderId: o.id,
        summary: `Scheduled ${tag}: kitchen ticket did NOT print (${printError}) — retry ${attempts}/${MAX_FIRE_PRINT_ATTEMPTS} on the next sync (due ${dueLabel})` });
      continue;
    }
    await repo.patchOrder(o.id, { firedAt: nowIso(), ...(!mappingChanged ? { printAttempts: attempts } : {}), ...(printedAt ? { printedAt, printError: undefined } : printError ? { printError } : {}) });
    const firedMessage = mappingChanged
      ? 'Scheduled order released to the original kitchen lane for review.'
      : printError ? 'Scheduled order released to the kitchen lane — ticket NOT printed, use Reprint' : 'Scheduled order sent to the kitchen';
    await repo.addEvent(o.id, 'fired', { message: firedMessage });
    const summary = mappingChanged
      ? `Scheduled ${tag}: ${printError} (due ${dueLabel})`
      : printError ? `Scheduled ${tag}: kitchen ticket did NOT print after ${attempts} attempts (${printError}) — press Reprint (due ${dueLabel})`
        : `Scheduled ${tag} sent to the kitchen (due ${dueLabel})`;
    await logActivity({ actor: 'TAKATAK automation', source: 'automation', kind: 'order', action: 'scheduled_fire', status: printError ? 'failed' : 'info', channel: o.channel, brandName: o.brandName, locationCode: o.locationCode, orderId: o.id,
      summary });
    fired++;
  }
  return fired;
}
