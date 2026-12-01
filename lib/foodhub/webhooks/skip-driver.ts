import { createHash } from 'node:crypto';
import { settleInClover } from '../clover-settle';
import { logActivity } from '../activity';
import { COURIER_LABEL, skipCourierStatus } from '../courier';
import { nowIso } from '../config';
import { cloverRecordPaymentEnabled } from '../pos/clover-books';
import { getRepo } from '../repo';
import type { CourierStatus, OrderTimeline, StoredOrder } from '../types';

export interface SkipDriverNotice {
  orderID: string;
  status: CourierStatus;
  happenedAt: string | null;
}

export function skipDriverReceipt(body: { orderID?: unknown; driverStatus?: { code?: unknown }; happenedAt?: unknown } | null) {
  const status = skipCourierStatus(body?.driverStatus?.code);
  if (!body || !status || (typeof body.orderID !== 'string' && typeof body.orderID !== 'number') || !String(body.orderID).trim()) return null;
  const timestamp = typeof body.happenedAt === 'string' ? Date.parse(body.happenedAt) : NaN;
  const notice: SkipDriverNotice = { orderID: String(body.orderID), status, happenedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null };
  return { kind: 'skip_driver' as const, body: notice, reference: notice.orderID, id: `skip-driver:${skipDriverReceiptId(notice)}` };
}

function skipDriverReceiptId(notice: SkipDriverNotice) {
  // fh_order_events.id is a UUID; keep exactly the same key through redelivery, retries and inbox retention.
  const digest = createHash('sha256').update(JSON.stringify(['skip_driver', notice.orderID, notice.status, notice.happenedAt])).digest('hex');
  return [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join('-');
}

function acceptsNotice(order: StoredOrder, notice: SkipDriverNotice) {
  if (order.viaHub || order.viaPos || order.status === 'cancelled' || order.status === 'failed') return false;
  const previous = order.timeline?.courier;
  if (order.status === 'completed' && notice.status !== 'delivered') return false;
  if (order.status === 'dispatched' && notice.status !== 'picked_up' && notice.status !== 'delivered') return false;
  if (previous?.reportedAt && notice.happenedAt && previous.reportedAt > notice.happenedAt) return false;
  if (previous?.status === 'delivered' || (previous?.status === 'picked_up' && notice.status !== 'delivered')) return false;
  if (previous?.status === 'at_store' && notice.status === 'arriving'
    && (!previous.reportedAt || !notice.happenedAt || previous.reportedAt === notice.happenedAt)) return false;
  if (previous?.status === notice.status && (!notice.happenedAt || previous.reportedAt === notice.happenedAt)) return false;
  return true;
}

async function settleDriverHandoff(order: StoredOrder) {
  const repo = getRepo();
  const latest = await repo.getOrder(order.id);
  if (!latest || latest.viaHub || latest.viaPos || (latest.status !== 'dispatched' && latest.status !== 'completed')) return;
  if (latest.posOrderId && !latest.timeline?.posPaymentId && cloverRecordPaymentEnabled()) {
    // A delivery and a pickup may overlap, or the process may die after Clover took the payment.
    // Once this attempt starts only a recorded payment or an operator can resolve an ambiguous response.
    const claim = await repo.claimKv(`skip-driver-payment:${latest.id}:${latest.posOrderId}`, { startedAt: nowIso() });
    if (!claim) {
      await repo.patchOrder(latest.id, { posPaymentError: 'Vérifiez le règlement sur la caisse Clover d’origine. Une tentative a déjà commencé. / Check the original Clover payment. An attempt has already started.' }, {},
        (o) => o.posOrderId === latest.posOrderId && !o.timeline?.posPaymentId && !o.timeline?.posPaymentError && (o.status === 'dispatched' || o.status === 'completed'));
      return;
    }
    const checked = await repo.getOrder(order.id);
    if (!checked || checked.viaHub || checked.viaPos || checked.posOrderId !== latest.posOrderId
      || checked.timeline?.posMerchantId !== latest.timeline?.posMerchantId
      || !['dispatched', 'completed'].includes(checked.status)) return;
    await settleInClover(checked);
    return;
  }
  await settleInClover(latest);
}

export async function handleSkipDriver(notice: SkipDriverNotice) {
  const repo = getRepo();
  const order = await repo.findOrder('skip', notice.orderID);
  // The inbox retries before sending this to manual replay; a courier observation can never create an order.
  if (!order) throw new Error('En attente de la commande Skip correspondante. / Waiting for the matching Skip order.');
  if (order.viaHub || order.viaPos) return { result: 'Direct Skip driver notice does not match this order source.' };

  const id = skipDriverReceiptId(notice);
  const at = nowIso();
  let current = order;
  if (acceptsNotice(order, notice)) {
    const courier = { ...order.timeline?.courier, status: notice.status, updatedAt: at, source: 'skip:driver_status',
      ...(notice.happenedAt ? { reportedAt: notice.happenedAt } : {}) };
    const patch: OrderTimeline = { courier };
    let status = order.status;
    if (notice.status === 'delivered' && order.status !== 'completed') {
      status = 'completed';
      patch.dispatchedAt = order.timeline?.dispatchedAt ?? at;
      patch.completedAt = at;
    } else if (notice.status === 'picked_up' && ['new', 'accepted', 'ready'].includes(order.status)) {
      status = 'dispatched';
      patch.dispatchedAt = at;
      patch.readyAt = order.timeline?.readyAt ?? at;
    }
    if (status !== order.status && !order.timeline?.skipDriverHandoffReceipt) patch.skipDriverHandoffReceipt = id;
    const saved = await repo.patchOrder(order.id, patch, { status }, (latest) => latest.status === order.status
      && latest.updatedAt === order.updatedAt && latest.timeline?.courier?.updatedAt === order.timeline?.courier?.updatedAt
      && acceptsNotice(latest, notice));
    // A concurrent edit won. Re-evaluate the provider's observation against its result on the next try.
    if (!saved) throw new Error('Skip order changed during driver notification. Retry with its latest state.');
    current = saved;
  }
  await repo.addEvent(order.id, 'courier', { status: notice.status, happenedAt: notice.happenedAt,
    source: 'skip:driver_status', message: COURIER_LABEL[notice.status] }, id);
  // Retry the first handoff on recovery. A later delivery is also a chance to settle a POS receipt
  // that did not exist at pickup; the order/receipt claim protects the same payment across both notices.
  if (current.timeline?.skipDriverHandoffReceipt === id || current.status !== order.status) await settleDriverHandoff(current);
  if (current.status !== order.status) {
    await logActivity({ actor: 'SkipTheDishes', source: 'platform', kind: 'order', action: `courier_${notice.status}`, status: 'info',
      channel: 'skip', brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
      summary: `Skip #${order.displayId || order.externalOrderId.slice(0, 8)}: ${COURIER_LABEL[notice.status]}` });
  }
  return { result: `Skip driver reported ${notice.status}`, orderId: order.id };
}
