import { logActivity } from '../activity';
import { parseSkipFailedOrder } from '../adapters/skip';
import { settleInClover } from '../clover-settle';
import { mevOnOrderChange } from '../mev/hooks';
import { getRepo } from '../repo';
import { getLegacySkipReceipt, getSkipOrderReceipt, SKIP_LEGACY_ROUTE } from '../skip-order-receipt';
import type { NormalizedOrder } from '../types';
import { matchesSkipReceipt, SKIP_LIFECYCLE_INBOX, skipBackupReceiptId, skipCancelReceiptId, type SkipCancelNotice } from '../skip-cancel-receipt';

export function skipCancelReceipt(body: { orderID?: unknown; reason?: { code?: unknown }; happenedAt?: unknown } | null) {
  if (!body || (typeof body.orderID !== 'string' && typeof body.orderID !== 'number')) return null;
  const reference = String(body.orderID);
  if (!reference.trim()) return null;
  const notice: SkipCancelNotice = { orderID: reference, reason: body.reason, happenedAt: body.happenedAt };
  return { kind: 'skip_cancel' as const, reference, body: notice, id: skipCancelReceiptId(reference) };
}

export function skipBackupReceipt(body: unknown) {
  const parsed = parseSkipFailedOrder(body);
  return parsed ? { kind: 'skip_backup' as const, reference: parsed.externalOrderId, body, id: skipBackupReceiptId(parsed) } : null;
}

export async function applySkipCancellation(externalOrderId: string, detail: Record<string, unknown>, order?: NormalizedOrder & { locationCode?: string }) {
  const result = await getRepo().applySkipLifecycle({ kind: 'cancel', externalOrderId, detail, order });
  if (result.outcome === 'cancelled' && result.order) {
    const saved = result.order;
    if (result.transitioned) {
      await logActivity({ actor: 'SkipTheDishes', source: 'platform', kind: 'order', action: 'platform_cancel', status: 'info', channel: 'skip', brandName: saved.brandName, locationCode: saved.locationCode, orderId: saved.id,
        summary: `Skip cancelled #${saved.displayId || saved.externalOrderId.slice(0, 8)}.` });
    }
    // The durable cancellation worker owns settlement. A concurrent arrival only records the cancelled order.
    if (!order) await settleInClover(saved);
  }
  return result;
}

export async function handleSkipCancellation(body: SkipCancelNotice) {
  const result = await applySkipCancellation(body.orderID, { reason: body.reason?.code, happenedAt: body.happenedAt });
  if (result.outcome === 'cancelled') return { result: 'Skip cancellation recorded.', orderId: result.order?.id };
  return { result: result.outcome === 'parked' ? 'Skip cancellation kept for the matching order.' : 'Skip order left unchanged.', orderId: result.order?.id };
}

function applyBackup(order: NormalizedOrder & { locationCode?: string }, failure: string, body: Record<string, unknown>) {
  const message = `Skip reported fallback routing after order validation failed: ${failure}. Check the Skip tablet${failure.includes('unknown item') ? ' and fix the item id in Menu Manager' : ''}.`;
  return getRepo().applySkipLifecycle({
    kind: 'backup', order, message,
    detail: { validationError: body.validationError, unknownReference: body.unknownReference, menuId: body.menuId, source: 'provider_notice' },
  });
}

/** Ordinary intake may arrive before the worker of an already acknowledged fallback. Use its own mapped order. */
export async function applyRecordedSkipBackup(order: NormalizedOrder & { locationCode?: string }) {
  if (order.channel !== 'skip' || order.viaHub || order.viaPos || !order.channelStoreId) return null;
  const repo = getRepo();
  const id = skipBackupReceiptId(order);
  const doc = await repo.getDoc<{ id: string; status: string; channel: string; kind: string; reference: string; body: Record<string, unknown> }>(SKIP_LIFECYCLE_INBOX, id);
  if (!doc) {
    // Earlier releases recorded a provider notice directly on the order, before introducing the lifecycle inbox.
    const saved = await repo.findOrder('skip', order.externalOrderId);
    if (!saved || saved.viaHub || saved.viaPos || saved.channelStoreId !== order.channelStoreId) return null;
    const reported = await repo.findReportedSkipBackup(saved);
    if (!reported) return null;
    if (order.locationCode && saved.locationCode && order.locationCode !== saved.locationCode) {
      throw new Error('The recorded Skip fallback and the current store mapping name different kitchens.');
    }
    const message = typeof reported.detail.message === 'string' ? reported.detail.message : 'Skip reported fallback routing. Check the Skip tablet.';
    return repo.applySkipLifecycle({ kind: 'backup', order: saved, detail: reported.detail, message });
  }
  if (!matchesSkipReceipt(doc, id)) throw new Error('The saved Skip fallback notice could not be matched with this store and order.');
  const e = doc.data;
  const parsed = parseSkipFailedOrder(e.body);
  if (!parsed || parsed.externalOrderId !== order.externalOrderId || parsed.channelStoreId !== order.channelStoreId) {
    throw new Error('The saved Skip fallback notice names another store or order.');
  }
  return applyBackup(order, parsed.failure, e.body);
}

async function skipBackupDestination(order: NormalizedOrder) {
  const repo = getRepo();
  const saved = await repo.findOrder('skip', order.externalOrderId);
  if (saved) return saved;

  const receipt = await getSkipOrderReceipt(order.externalOrderId);
  if (!receipt) {
    if (await getLegacySkipReceipt(order.externalOrderId)) throw new Error(SKIP_LEGACY_ROUTE);
    return order.channelStoreId ? repo.findStore('skip', order.channelStoreId) : null;
  }
  if (receipt.body.channelStoreId !== order.channelStoreId || receipt.skipRoute?.channelStoreId !== order.channelStoreId) {
    throw new Error('The first Skip order receipt has no matching store assignment for this fallback.');
  }
  return receipt.skipRoute;
}

export async function handleSkipBackup(body: Record<string, unknown>) {
  const parsed = parseSkipFailedOrder(body);
  if (!parsed) throw new Error('Skip fallback notice has no readable order.');
  const { failure, ...order } = parsed;
  const store = await skipBackupDestination(order);
  const result = await applyBackup({ ...order, brandName: store?.brandName, locationCode: store?.locationCode }, failure, body);
  if (result.outcome === 'conflicting_store') throw new Error('Skip fallback notice does not match the saved order source and store.');
  // Only the cancellation worker settles Clover. A concurrent fallback is an observation of routing.
  if (result.outcome === 'backed_up' && result.order?.status === 'failed') {
    await mevOnOrderChange(result.order);
    if (result.isNew) {
      await logActivity({ actor: 'SkipTheDishes', source: 'platform', kind: 'order', action: 'skip_backup_flow', status: 'failed', channel: 'skip', brandName: result.order.brandName, locationCode: result.order.locationCode, orderId: result.order.id,
        summary: `Skip #${order.displayId || order.externalOrderId.slice(0, 8)} has a fallback routing notice from Skip — ${failure}` });
    }
  }
  return { result: 'Skip fallback routing notice recorded.', orderId: result.order?.id };
}
