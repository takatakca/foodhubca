/**
 * Durable, service-role-only reservation ledger for BMO Request Money.
 *
 * Uses Food Hub's existing fh_docs collection (unique collection/id) and
 * PostgreSQL xmin+updated_at revision compare-and-swap. No separate billable
 * project, no new database schema, and NO bank API requests.
 *
 * This store is not an authentication boundary: an eventual HTTP controller
 * must first establish TAKATAK tenant + merchant identity, approved bank
 * settlement binding, OAuth consent, MFA/role, and a single active payment
 * lane against the SAME database transaction before calling it.
 *
 * The audit trail is transactionally embedded with each document revision.
 * An independent tamper-evident audit/outbox is still needed before LIVE use.
 *
 * — signé : INTER-ACT (GPT-6 / ChatGPT) · 2026-12-06
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { getRepo, type FoodHubRepo } from '../repo';
import { assertBmoOrder, bmoMayRelease, bmoMessageId, bmoPaymentLink, type BmoOrderFingerprint } from './bmo-gateway';
import type { BmoFlowRecord, BmoFlowState, BmoFlowStore } from './bmo-flow';

export const BMO_PAYMENT_COLLECTION = 'bmo_payment_requests_v1';

export interface BmoStoredTransition {
  at: string;
  from: BmoFlowState | null;
  to: BmoFlowState;
}
type BmoStoredDocument = BmoFlowRecord & { auditTrail: BmoStoredTransition[] };
type BmoRepo = Pick<FoodHubRepo,
  'mode' | 'insertDocIfNew' | 'getDocSnapshot' | 'replaceDocIfVersion'>;

const TRANSITIONS: Record<BmoFlowState, readonly BmoFlowState[]> = {
  reserved: ['link_ready', 'submission_uncertain', 'paid_verified', 'rejected', 'cancelled'],
  link_ready: ['sms_sending', 'paid_verified', 'rejected', 'cancelled'],
  sms_sending: ['sms_sent', 'sms_uncertain', 'paid_verified', 'rejected', 'cancelled'],
  sms_sent: ['paid_verified', 'rejected', 'cancelled'],
  sms_uncertain: ['paid_verified', 'rejected', 'cancelled'],
  submission_uncertain: ['paid_verified', 'rejected', 'cancelled'],
  paid_verified: [],
  rejected: [],
  cancelled: [],
};

/** Stable, opaque, tenant-scoped document key. Never includes account data. */
export function bmoRecordId(order: Pick<BmoOrderFingerprint, 'tenantKey' | 'merchantKey' | 'orderId'>): string {
  const id = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
  if (!order || typeof order.tenantKey !== 'string' || typeof order.merchantKey !== 'string' ||
      typeof order.orderId !== 'string' || !id.test(order.tenantKey) ||
      !id.test(order.merchantKey) || !id.test(order.orderId))
    throw new Error('Invalid tenant-scoped BMO order key');
  return 'bmo_' + createHash('sha256')
    .update(JSON.stringify([order.tenantKey, order.merchantKey, order.orderId]))
    .digest('hex');
}

function validateRecord(record: BmoFlowRecord): void {
  assertBmoOrder(record);
  if (record.messageId !== bmoMessageId(record)) throw new Error('BMO fingerprint mismatch');
  if (!Object.prototype.hasOwnProperty.call(TRANSITIONS, record.state))
    throw new Error('Unknown BMO payment state');
  if (record.bankPaymentId !== undefined &&
    (typeof record.bankPaymentId !== 'string' ||
      record.bankPaymentId.length < 1 || record.bankPaymentId.length > 256 ||
      record.bankPaymentId.trim() !== record.bankPaymentId ||
      /[\u0000-\u001f\u007f]/.test(record.bankPaymentId)))
    throw new Error('Untrusted BMO transaction identifier');
  if (record.state === 'paid_verified' &&
    (!record.settlementEvidence ||
      record.bankPaymentId !== record.settlementEvidence.providerPaymentId ||
      !bmoMayRelease(record, record.messageId, record.settlementEvidence)))
    throw new Error('Completed BMO status lacks matched settlement evidence');
}

function businessRecord(raw: BmoStoredDocument): BmoFlowRecord {
  // The audit is stored in the same atomic document but is not an input
  // an untrusted caller may edit through compareAndSwap.
  const { auditTrail: _ignored, ...record } = raw;
  void _ignored;
  return structuredClone(record);
}

function assertSameIdentity(previous: BmoFlowRecord, next: BmoFlowRecord): void {
  if (previous.tenantKey !== next.tenantKey ||
    previous.merchantKey !== next.merchantKey ||
    previous.settlementBindingId !== next.settlementBindingId ||
    previous.orderId !== next.orderId ||
    previous.amountCents !== next.amountCents ||
    previous.messageId !== next.messageId)
    throw new Error('BMO identity and CAD cents must remain immutable');
  if (previous.bankPaymentId && previous.bankPaymentId !== next.bankPaymentId)
    throw new Error('BMO transaction binding cannot be reassigned');
  if (previous.paymentUrl && previous.paymentUrl !== next.paymentUrl)
    throw new Error('BMO fulfillment URL cannot be reassigned');
}

/**
 * Persistence for a future approved server-only bank adapter.
 * Explicitly rejects demo/in-memory mode, even when callers try to use it.
 */
export function createBmoDurableStore(
  repo: BmoRepo = getRepo(),
  now: () => Date = () => new Date(),
  allowedPaymentHosts: readonly string[] = [],
): BmoFlowStore {
  if (repo.mode !== 'supabase')
    throw new Error('BMO settlement persistence requires PostgreSQL; memory mode disabled');

  const validStoredLink = (record: BmoFlowRecord): void => {
    if (record.paymentUrl !== undefined)
      bmoPaymentLink(record.paymentUrl, allowedPaymentHosts); // bank-issued HTTPS hosts only
  };
  const validScope = (tenantKey: string, merchantKey: string, orderId: string) =>
    bmoRecordId({ tenantKey, merchantKey, orderId });

  return {
    async insertIfAbsent(record) {
      validateRecord(record);
      validStoredLink(record);
      if (record.state !== 'reserved' || record.bankPaymentId ||
        record.paymentUrl || record.settlementEvidence)
        throw new Error('BMO reservation must begin in an unsubmitted state');
      const at = now().toISOString();
      const doc: BmoStoredDocument = {
        ...structuredClone(record),
        auditTrail: [{ at, from: null, to: 'reserved' }],
      };
      return repo.insertDocIfNew(BMO_PAYMENT_COLLECTION, {
        id: bmoRecordId(record), key: record.tenantKey, at, data: doc,
      });
    },
    async read(tenantKey, merchantKey, orderId) {
      const id = validScope(tenantKey, merchantKey, orderId);
      const snapshot = await repo.getDocSnapshot<BmoStoredDocument>(BMO_PAYMENT_COLLECTION, id);
      if (!snapshot) return null;
      const record = businessRecord(snapshot.doc.data);
      validateRecord(record);
      validStoredLink(record);
      if (record.tenantKey !== tenantKey || record.merchantKey !== merchantKey ||
        record.orderId !== orderId) throw new Error('BMO bank record tenant mismatch');
      return record;
    },
    async compareAndSwap(previous, next) {
      validateRecord(previous);
      validateRecord(next);
      validStoredLink(previous);
      validStoredLink(next);
      assertSameIdentity(previous, next);
      if (!TRANSITIONS[previous.state].includes(next.state))
        return false; // terminal states never reopen and duplicate writes never proceed
      const id = bmoRecordId(previous);
      const snapshot = await repo.getDocSnapshot<BmoStoredDocument>(BMO_PAYMENT_COLLECTION, id);
      if (!snapshot) return false;
      const actual = businessRecord(snapshot.doc.data);
      validateRecord(actual);
      if (!isDeepStrictEqual(actual, previous)) return false;
      const history = snapshot.doc.data.auditTrail;
      if (!Array.isArray(history) || history.length < 1)
        throw new Error('BMO audit history missing');
      const at = now().toISOString();
      const document: BmoStoredDocument = {
        ...structuredClone(next),
        auditTrail: [...history, { at, from: previous.state, to: next.state }],
      };
      return repo.replaceDocIfVersion(BMO_PAYMENT_COLLECTION, {
        id, key: previous.tenantKey, at: snapshot.doc.at, data: document,
      }, snapshot.version);
    },
  };
}
