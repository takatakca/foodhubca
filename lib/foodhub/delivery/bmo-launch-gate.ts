/**
 * BMO Request Money activation policy. Pure, disconnected and deny-by-default.
 *
 * DO NOT pass client JSON as an authorization record. The eventual server route
 * must resolve approved merchant, bank consent, account binding, audit status,
 * and active payment attempt from protected, tenant-scoped persistence.
 * This gate supplements server auth, not replaces it.
 *
 * No network, money movement, SMS, order mutations or production activation.
 * — signé : INTER-ACT (GPT-6 / ChatGPT) · 2026-12-05
 */

export type BmoPaymentLane = 'manual_interac' | 'bmo_request_money';
export type BmoAttemptState =
  | 'none' | 'manual_pending' | 'bmo_pending' | 'bmo_uncertain'
  | 'paid' | 'cancelled' | 'refunded' | 'requires_review';
export type BmoGateEnvironment = 'sandbox' | 'preproduction' | 'production';
export type BmoGateDenyReason =
  | 'invalid_request' | 'manual_lane' | 'bank_environment_disabled'
  | 'feature_disabled' | 'conflicting_payment_attempt'
  | 'approval_missing' | 'merchant_mismatch' | 'account_binding_missing'
  | 'bank_approval_missing' | 'bank_contract_missing'
  | 'consent_expired' | 'server_controls_missing';

export type BmoGateDecision =
  | { allowed: true; environment: 'sandbox' | 'preproduction' }
  | { allowed: false; reason: BmoGateDenyReason };

export interface BmoCheckoutIntent {
  tenantKey: string;
  merchantKey: string;
  settlementBindingId: string; // Opaque internal ID only; never a bank account number
  orderId: string;
  amountCents: number;
  currency: string;
  lane: BmoPaymentLane;
  existingAttempt: BmoAttemptState;
  environment: BmoGateEnvironment;
  /** Must originate from a server-side feature flag, not a customer payload. */
  featureEnabled: boolean;
}

export interface BmoServerApproval {
  /** Values below must be read from a protected store after server auth. */
  tenantKey: string;
  merchantKey: string;
  settlementBindingId: string;
  environment: BmoGateEnvironment;
  approvedByBank: boolean;
  reviewedContractId: string;
  validConsentUntil: string;
  /** Required readiness of DB uniqueness/CAS and server audit logging. */
  atomicStoreReady: boolean;
  auditReady: boolean;
  statusVerificationReady: boolean;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const deny = (reason: BmoGateDenyReason): BmoGateDecision => ({ allowed: false, reason });
const validId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
const validCents = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const validExpiry = (v: unknown, nowMs: number): boolean =>
  typeof v === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v)
  && Number.isFinite(Date.parse(v))
  && Date.parse(v) > nowMs;

/**
 * This does not authorize API credentials or represent a bank payment.
 * The bank adapter must independently verify account entitlement and consent.
 * Every admission must still atomically reserve the ONE order/payment attempt.
 */
export function evaluateBmoCheckout(
  intent: BmoCheckoutIntent,
  approved: BmoServerApproval | null | undefined,
  nowMs = Date.now(),
): BmoGateDecision {
  if (!intent || !Number.isSafeInteger(nowMs)
    || !validId(intent.tenantKey) || !validId(intent.merchantKey)
    || !validId(intent.orderId) || !validCents(intent.amountCents)
    || intent.currency !== 'CAD') return deny('invalid_request');
  if (intent.lane !== 'bmo_request_money') return deny('manual_lane');
  // Absolutely no production call: separate bank, owner, and operator approval
  // will be required in an explicit future release.
  if (intent.environment !== 'sandbox' && intent.environment !== 'preproduction')
    return deny('bank_environment_disabled');
  if (intent.featureEnabled !== true) return deny('feature_disabled');
  // A manual transfer, past payment, cancellation, or uncertain request must
  // never silently start a second bank Request Money for the same order.
  if (intent.existingAttempt !== 'none') return deny('conflicting_payment_attempt');
  if (!approved || typeof approved !== 'object') return deny('approval_missing');
  if (approved.tenantKey !== intent.tenantKey || approved.merchantKey !== intent.merchantKey
    || approved.environment !== intent.environment) return deny('merchant_mismatch');
  if (!validId(intent.settlementBindingId)
    || approved.settlementBindingId !== intent.settlementBindingId)
    return deny('account_binding_missing');
  if (approved.approvedByBank !== true) return deny('bank_approval_missing');
  if (!validId(approved.reviewedContractId)) return deny('bank_contract_missing');
  if (!validExpiry(approved.validConsentUntil, nowMs)) return deny('consent_expired');
  if (approved.atomicStoreReady !== true || approved.auditReady !== true
    || approved.statusVerificationReady !== true) return deny('server_controls_missing');
  return { allowed: true, environment: intent.environment };
}
