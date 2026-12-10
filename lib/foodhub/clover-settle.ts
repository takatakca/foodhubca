// Clover follows each delivery order to the end (what UrbanPiper's POS integration does):
//   order arrives      → created in Clover (open, platform order type, kitchen ticket)
//   leaves the kitchen → recorded as PAID with the platform tender ("Uber Eats", "DoorDash"…) — picked up,
//                        completed, delivered, or auto-completed (an order entered by hand from a platform screen:
//                        as soon as it is accepted)
//   cancelled before   → removed from the Clover register (or renamed "CANCELLED" if Clover refuses)
// Payments cannot be deleted or refunded through Clover's REST API, so they are only recorded once the
// order can no longer be cancelled by the restaurant — that keeps Clover's sales equal to the real sales.
import { randomUUID } from 'node:crypto';
import { logActivity } from './activity';
import { mevOnOrderChange } from './mev/hooks';
import { CHANNEL_LABELS, nowIso } from './config';
import { closeCancelledCloverOrder, cloverRecordPaymentEnabled, recordCloverPayment } from './pos/clover-books';
import { getRepo } from './repo';
import { captureBindingHold, holdCapturedOrder, ScreenCaptureBindingHold, withCaptureBinding } from './screen-capture-binding';
import { isTgtgEmailOrder } from './tgtg-email/ids';
import type { OrderTimeline, StoredOrder } from './types';

async function patch(order: StoredOrder, t: OrderTimeline): Promise<StoredOrder> {
  return (await getRepo().patchOrder(order.id, t)) ?? { ...order, timeline: { ...(order.timeline ?? {}), ...t } };
}

interface SkipClosure {
  state: 'sending' | 'confirmed' | 'review';
  at: string;
  eventId: string;
  merchantId?: string;
  message: string;
}

async function recordSkipClosure(order: StoredOrder, receipt: SkipClosure): Promise<StoredOrder> {
  const repo = getRepo();
  const confirmed = receipt.state === 'confirmed';
  await repo.addEvent(order.id, confirmed ? 'pos_cancelled' : 'pos_cancel_failed', { message: receipt.message,
    posOrderId: order.posOrderId, posMerchantId: receipt.merchantId }, receipt.eventId);
  if (!confirmed) return order;
  const updated = await repo.patchOrder(order.id, { posClosedAt: receipt.at }, {}, (o) => o.status === 'cancelled'
    && o.posOrderId === order.posOrderId && !(receipt.merchantId && o.timeline?.posMerchantId && receipt.merchantId !== o.timeline.posMerchantId) && !o.timeline?.posClosedAt && !o.timeline?.skipCancelledAfterFulfillment);
  return updated ?? await repo.getOrder(order.id) ?? order;
}

/** A JET worker and a POS receipt can both discover the same cancelled ticket. Only its first claimant contacts Clover. */
async function closeDirectSkipTicket(order: StoredOrder): Promise<StoredOrder> {
  const repo = getRepo();
  const key = 'skip:clover-cancel:' + JSON.stringify([order.id, order.posOrderId]);
  const claim: SkipClosure = { state: 'sending', at: nowIso(), eventId: randomUUID(),
    message: 'Clover closure is pending. If no confirmation follows, check the original ticket on its register before taking action.' };
  if (!await repo.claimKv(key, claim)) {
    const prior = await repo.getKv<SkipClosure>(key);
    const current = await repo.getOrder(order.id) ?? order;
    if (current.posOrderId !== order.posOrderId || current.timeline?.posClosedAt || current.timeline?.skipCancelledAfterFulfillment) return current;
    return prior && prior.state !== 'sending' ? recordSkipClosure(current, prior) : current;
  }
  let canRelease = true;
  try {
    // The first callback might have been waiting while another settlement recorded a payment, closure or handoff.
    const current = await repo.getOrder(order.id);
    if (!current || current.status !== 'cancelled' || current.channel !== 'skip' || current.viaHub || current.viaPos
        || current.posOrderId !== order.posOrderId || current.timeline?.posClosedAt || current.timeline?.skipCancelledAfterFulfillment || current.timeline?.posPaymentId) {
      canRelease = false; // A lost acknowledgement must not release a later caller's claim.
      await repo.releaseKv(key);
      if (current?.status === 'cancelled' && current.timeline?.posPaymentId && !current.timeline.posClosedAt
          && !current.timeline.skipCancelledAfterFulfillment && current.posOrderId === order.posOrderId) {
        return await settleCloverOnly(current) ?? current;
      }
      return current ?? order;
    }
    const history = await repo.listEvents(order.id);
    const priorClosure = history.some((e) => ['pos_cancelled', 'pos_cancel_failed', 'pos_paid_then_cancelled'].includes(e.type));
    let receipt: SkipClosure;
    if (priorClosure) {
      // Old releases wrote this event before saving posClosedAt, without identifying the original Clover ticket.
      receipt = { ...claim, state: 'review', message: 'An earlier Clover cancellation has been recorded. Check the original ticket and payment on the register before taking further action.' };
    } else {
      const store = await repo.findStore(current.channel, current.channelStoreId);
      if (!history.some((e) => e.type === 'pos_cancel_pending' && e.detail.posOrderId === current.posOrderId)) {
        await repo.addEvent(current.id, 'pos_cancel_pending', { message: claim.message, posOrderId: current.posOrderId });
      }
      canRelease = false;
      let result: Awaited<ReturnType<typeof closeCancelledCloverOrder>>;
      try {
        result = await closeCancelledCloverOrder(current, store?.cloverMerchantId);
      } catch {
        result = { ok: false, message: 'The Clover closure response was lost.' };
      }
      if (result.skipped) {
        await repo.releaseKv(key); // The adapter confirms it issued no mutation. A later run can try again.
        return current;
      }
      receipt = { ...claim, at: nowIso(), state: result.ok ? 'confirmed' : 'review',
        merchantId: current.timeline?.posMerchantId ?? store?.cloverMerchantId ?? undefined,
        message: result.ok ? result.message : result.message + ' Check the original ticket and payment on the register before taking further action.' };
    }
    // Save the outcome before its history and timeline. A retry can finish those local writes without calling Clover.
    canRelease = false;
    await repo.setKv(key, receipt);
    return await recordSkipClosure(current, receipt);
  } catch (error) {
    if (canRelease) await repo.releaseKv(key);
    throw error;
  }
}

/**
 * Every status change of a platform order goes through here, so this is also where the Revenu Québec invoice (Takatak
 * MEV) follows the order: sale once accepted, credit note when cancelled after it (mev/hooks.ts). Off = no cost.
 */
export async function settleInClover(order: StoredOrder | null): Promise<StoredOrder | null> {
  if (!order) return null;
  return withCaptureBinding(order, async () => {
    const hold = await captureBindingHold(order);
    const settled = hold ?? await settleCloverOnly(order);
    const after = await captureBindingHold(settled ?? order);
    // A confirmed receipt/payment belongs to the original order even if its association changed during the reply.
    // Keep the existing fiscal reconciliation of that recorded lifecycle; a hold only suspends new Clover effects.
    await mevOnOrderChange(after ?? settled ?? order);
    return after ?? settled;
  });
}

async function settleCloverOnly(order: StoredOrder | null): Promise<StoredOrder | null> {
  if (!order?.posOrderId) return order;
  // Orders that came through Clover's own platform integration are already paid / closed by that integration.
  if (order.viaPos) return order;
  // The signed late cancellation is in its history. Keep the original ticket and payment for reconciliation.
  if (order.channel === 'skip' && !order.viaHub && order.status === 'cancelled' && order.timeline?.skipCancelledAfterFulfillment) return order;
  const repo = getRepo();
  const tag = `${CHANNEL_LABELS[order.channel]} #${order.displayId || order.externalOrderId.slice(0, 8)}`;
  try {
    // Entered by hand from a platform screen: the platform already charged the customer and the order was accepted on its
    // screen, so it is paid as soon as it is accepted (the owner's "send it to Clover as paid already").
    const leftKitchen = order.status === 'dispatched' || order.status === 'completed';
    const paidOnAccept = order.viaHub === 'screen' && (order.status === 'accepted' || order.status === 'ready');
    if ((leftKitchen || paidOnAccept) && !order.timeline?.posPaymentId && cloverRecordPaymentEnabled()) {
      const store = await repo.findStore(order.channel, order.channelStoreId);
      if (order.locationCode && store?.locationCode && order.locationCode !== store.locationCode) {
        const error = 'The store is now mapped to a different kitchen. Verify the payment on the original Clover order and record it on that register if needed.';
        if (order.timeline?.posPaymentError === error) return order;
        await repo.addEvent(order.id, 'pos_payment_failed', { error });
        return patch(order, { posPaymentError: error });
      }
      const r = await recordCloverPayment(order, order.timeline?.posMerchantId ?? store?.cloverMerchantId);
      if (r.ok) {
        await repo.addEvent(order.id, 'pos_paid', { message: `Recorded as paid in Clover (${r.amount.toFixed(2)} $, ${CHANNEL_LABELS[order.channel]} tender)`, paymentId: r.paymentId });
        return patch(order, { posPaymentId: r.paymentId, posPaymentError: undefined });
      }
      if ('skipped' in r && r.skipped) return order;
      await repo.addEvent(order.id, 'pos_payment_failed', { error: r.error });
      return patch(order, { posPaymentError: r.error });
    }
    // Preserve the existing Clover settlement policy after failure or cancellation.
    if ((order.status === 'cancelled' || order.status === 'failed') && !order.timeline?.posClosedAt) {
      if (order.timeline?.posPaymentId) {
        await repo.addEvent(order.id, 'pos_paid_then_cancelled', { message: 'Cancelled after it was recorded as paid in Clover — refund it in the Clover app if the platform did not pay you.' });
        await logActivity({ actor: 'Food Hub', source: 'automation', kind: 'order', action: 'clover_paid_cancelled', status: 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
          summary: `${tag} was cancelled after it was recorded as paid in Clover — check the payout; refund it in Clover if the platform did not pay you.` });
        return patch(order, { posClosedAt: nowIso() });
      }
      if (order.channel === 'skip' && !order.viaHub && order.status === 'cancelled') return await closeDirectSkipTicket(order);
      const store = await repo.findStore(order.channel, order.channelStoreId);
      const r = await closeCancelledCloverOrder(order, store?.cloverMerchantId, { flagOnly: isTgtgEmailOrder(order) });
      if (r.skipped) return order;
      await repo.addEvent(order.id, r.ok ? 'pos_cancelled' : 'pos_cancel_failed', { message: order.status === 'failed' ? `${r.message} (order processing failed)` : r.message });
      if (!r.ok) {
        await logActivity({ actor: 'Food Hub', source: 'automation', kind: 'order', action: 'clover_cancel_failed', status: 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id, summary: `${tag} ${order.status === 'failed' ? 'failed' : 'cancelled'}, but Food Hub could not confirm closure in Clover: ${r.message}` });
      }
      return r.ok ? patch(order, { posClosedAt: nowIso() }) : order;
    }
  } catch (error) {
    if (error instanceof ScreenCaptureBindingHold) return holdCapturedOrder(order, error.message);
    await repo.addEvent(order.id, 'pos_settle_failed', { error: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
  }
  return order;
}
