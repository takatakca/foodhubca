// Direct Skip cancellation receipts are persisted before JET receives its response. Orders can arrive before the worker.
import { createHash } from 'node:crypto';
import { parseSkipFailedOrder } from './adapters/skip';
import { getRepo, type Doc } from './repo';
import { isSkipRouteForStore, type NormalizedOrder, type SkipOrderRoute } from './types';

export const SKIP_LIFECYCLE_INBOX = 'skip_lifecycle_inbox';
export const skipCancelReceiptId = (externalOrderId: string) => `skip-cancel:${externalOrderId}`;

export interface SkipCancelNotice {
  orderID: string;
  reason?: { code?: unknown };
  happenedAt?: unknown;
}

export function skipBackupReceiptId(order: Pick<NormalizedOrder, 'externalOrderId' | 'channelStoreId'>) {
  const digest = createHash('sha256').update(JSON.stringify([order.externalOrderId, order.channelStoreId])).digest('hex');
  return `skip-backup:${digest}`;
}

interface StoredReceipt {
  receivedAt?: string;
  skipRoute?: SkipOrderRoute | null;
  id: string;
  status: string;
  channel: string;
  kind: string;
  reference: string | null;
  body: unknown;
}

/** A stored lifecycle notification must still describe the order and store that gave the row its original key. */
export function matchesSkipReceipt(doc: Doc<StoredReceipt>, id = doc.id): boolean {
  const e = doc.data;
  if (!e || doc.id !== id || e.id !== id || e.channel !== 'skip' || (typeof e.reference !== 'string' || !e.reference.trim())
      || e.status !== doc.key || !['received', 'processing', 'failed', 'done'].includes(e.status)) return false;
  if (e.kind === 'skip_cancel') {
    return id === skipCancelReceiptId(e.reference) && (e.body as SkipCancelNotice | null)?.orderID === e.reference;
  }
  if (e.kind !== 'skip_backup') return false;
  try {
    const parsed = parseSkipFailedOrder(e.body);
    return !!parsed && parsed.externalOrderId === e.reference && skipBackupReceiptId(parsed) === id
      && (e.skipRoute == null || isSkipRouteForStore(e.skipRoute, parsed.channelStoreId));
  } catch {
    return false;
  }
}

export async function getSkipBackupReceipt(order: Pick<NormalizedOrder, 'externalOrderId' | 'channelStoreId'>) {
  const id = skipBackupReceiptId(order);
  const doc = await getRepo().getDoc<StoredReceipt & { body: Record<string, unknown> }>(SKIP_LIFECYCLE_INBOX, id);
  if (!doc) return null;
  if (!matchesSkipReceipt(doc, id)) throw new Error('The saved Skip fallback notice could not be matched with this store and order.');
  return doc.data;
}

/** A database read error propagates: a failed lookup cannot establish that the order is still active. */
export async function getSkipCancellationReceipt(externalOrderId: string) {
  const id = skipCancelReceiptId(externalOrderId);
  const doc = await getRepo().getDoc<StoredReceipt & { body: SkipCancelNotice }>(SKIP_LIFECYCLE_INBOX, id);
  if (!doc) return null;
  if (!matchesSkipReceipt(doc, id)) {
    throw new Error('The saved Skip cancellation could not be matched with its provider order.');
  }
  return { reason: doc.data.body.reason?.code, happenedAt: doc.data.body.happenedAt };
}
