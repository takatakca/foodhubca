/**
 * One immutable payment-method reservation shared by manual Interac and BMO.
 *
 * The key is derived from the server-generated DirectOrder.id. Both lanes must
 * use that exact internal ID (never the customer-facing order number).
 *
 * Supabase FoodHubRepo.claimKv performs one INSERT into fh_kv. Its primary-key
 * constraint is the cross-process/cross-container arbiter: exactly one lane
 * wins. The claim is intentionally never released, including after expiry,
 * cancellation, or a manual refund; a new payment attempt requires a new order.
 *
 * Memory mode is useful for unit tests and local development only. BMO refuses
 * it; production manual and BMO paths resolve the same Supabase fh_kv key.
 *
 * No payment provider, bank API, SMS, or customer action is called here.
 * — signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-06
 */
import { createHash } from 'node:crypto';
import { getRepo, type FoodHubRepo } from '../repo';

export type PaymentLane = 'manual_interac' | 'bmo_request_money';

export interface PaymentLaneInput {
  /** Internal DirectOrder.id, shared by both payment methods. */
  orderId: string;
  lane: PaymentLane;
  amountCents: number;
  currency: string;
  /** Required by BMO; omitted by the legacy manual Interac lane. */
  tenantKey?: string;
  merchantKey?: string;
  settlementBindingId?: string;
}

export interface PaymentLaneClaim extends PaymentLaneInput {
  version: 1;
  claimedAt: string;
}

export interface PaymentLaneReservation {
  /** True only for the process that inserted the unique fh_kv row. */
  created: boolean;
  claim: PaymentLaneClaim;
}

export interface PaymentLaneStore {
  readonly mode: FoodHubRepo['mode'];
  reserve(input: PaymentLaneInput): Promise<PaymentLaneReservation>;
  read(orderId: string): Promise<PaymentLaneClaim | null>;
}

type PaymentLaneRepo = Pick<FoodHubRepo, 'mode' | 'claimKv' | 'getKv'>;
const PREFIX = 'foodhub:payment-lane:v1:';
const OPAQUE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

export class PaymentLaneConflictError extends Error {
  readonly orderId: string;
  readonly existingLane: PaymentLane;
  readonly requestedLane: PaymentLane;

  constructor(orderId: string, existingLane: PaymentLane, requestedLane: PaymentLane) {
    super('This Food Hub order already has a different payment method/lane reserved; do not request or accept another payment.');
    this.name = 'PaymentLaneConflictError';
    this.orderId = orderId;
    this.existingLane = existingLane;
    this.requestedLane = requestedLane;
  }
}

function validateInput(input: PaymentLaneInput): void {
  if (!input || typeof input.orderId !== 'string' || !OPAQUE_ID.test(input.orderId) ||
      input.orderId.trim() !== input.orderId)
    throw new Error('A valid internal Food Hub DirectOrder.id is required for payment reservation');
  if (input.lane !== 'manual_interac' && input.lane !== 'bmo_request_money')
    throw new Error('Unknown Food Hub payment lane');
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0)
    throw new Error('Payment lane amount must be positive integer cents');
  if (typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency))
    throw new Error('Payment lane currency must be a three-letter uppercase code');
  for (const [field, value] of [
    ['tenantKey', input.tenantKey],
    ['merchantKey', input.merchantKey],
    ['settlementBindingId', input.settlementBindingId],
  ] as const) {
    if (value !== undefined && (typeof value !== 'string' || !OPAQUE_ID.test(value) || value.trim() !== value))
      throw new Error(`Invalid payment lane ${field}`);
  }
  if (input.lane === 'bmo_request_money' &&
      (!input.tenantKey || !input.merchantKey || !input.settlementBindingId || input.currency !== 'CAD'))
    throw new Error('BMO payment lane requires tenant, merchant, approved settlement binding and CAD');
  if (input.lane === 'manual_interac' &&
      (input.tenantKey !== undefined || input.merchantKey !== undefined || input.settlementBindingId !== undefined))
    throw new Error('Manual Interac reservation must not carry BMO settlement identity');
}

function keyFor(orderId: string): string {
  return PREFIX + createHash('sha256').update(orderId).digest('hex');
}

function isClaim(value: unknown): value is PaymentLaneClaim {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<PaymentLaneClaim>;
  return v.version === 1 && typeof v.orderId === 'string' &&
    (v.lane === 'manual_interac' || v.lane === 'bmo_request_money') &&
    Number.isSafeInteger(v.amountCents) && (v.amountCents ?? 0) > 0 &&
    typeof v.currency === 'string' && /^[A-Z]{3}$/.test(v.currency) &&
    typeof v.claimedAt === 'string' && Number.isFinite(Date.parse(v.claimedAt));
}

function sameReservation(existing: PaymentLaneClaim, input: PaymentLaneInput): boolean {
  return existing.version === 1 &&
    existing.orderId === input.orderId &&
    existing.lane === input.lane &&
    existing.amountCents === input.amountCents &&
    existing.currency === input.currency &&
    existing.tenantKey === input.tenantKey &&
    existing.merchantKey === input.merchantKey &&
    existing.settlementBindingId === input.settlementBindingId;
}

export function createPaymentLaneStore(
  repo: PaymentLaneRepo = getRepo(),
  now: () => Date = () => new Date(),
): PaymentLaneStore {
  return {
    mode: repo.mode,
    async read(orderId) {
      if (typeof orderId !== 'string' || !OPAQUE_ID.test(orderId) || orderId.trim() !== orderId)
        throw new Error('Invalid Food Hub DirectOrder.id');
      const value = await repo.getKv<unknown>(keyFor(orderId));
      if (value === null || value === undefined) return null;
      if (!isClaim(value) || value.orderId !== orderId)
        throw new Error('Corrupt Food Hub payment lane reservation; manual reconciliation required');
      return structuredClone(value);
    },
    async reserve(input) {
      validateInput(input);
      const claim: PaymentLaneClaim = { ...input, version: 1, claimedAt: now().toISOString() };
      const key = keyFor(input.orderId);
      if (await repo.claimKv(key, claim)) return { created: true, claim };
      const existing = await repo.getKv<unknown>(key);
      if (!isClaim(existing) || existing.orderId !== input.orderId)
        throw new Error('Payment lane reservation exists but cannot be verified; manual reconciliation required');
      if (!sameReservation(existing, input))
        throw new PaymentLaneConflictError(input.orderId, existing.lane, input.lane);
      return { created: false, claim: structuredClone(existing) };
    },
  };
}

// — signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-06
