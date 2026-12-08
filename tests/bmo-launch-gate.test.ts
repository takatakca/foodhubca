import { describe, expect, it } from 'vitest';
import {
  evaluateBmoCheckout, type BmoCheckoutIntent, type BmoServerApproval,
} from '../lib/foodhub/delivery/bmo-launch-gate';

const nowMs = Date.parse('2026-12-05T12:00:00Z');
const intent: BmoCheckoutIntent = {
  tenantKey: 'TENANT_A', merchantKey: 'RESTAURANT_A',
  settlementBindingId: 'BMO_BINDING_A',
  orderId: 'ORDER-1001', amountCents: 3875, currency: 'CAD',
  lane: 'bmo_request_money', existingAttempt: 'none',
  environment: 'sandbox', featureEnabled: true,
};
const approval: BmoServerApproval = {
  tenantKey: 'TENANT_A', merchantKey: 'RESTAURANT_A',
  settlementBindingId: 'BMO_BINDING_A', environment: 'sandbox',
  approvedByBank: true, reviewedContractId: 'BMO-4.3.1',
  validConsentUntil: '2026-12-06T12:00:00Z',
  atomicStoreReady: true, auditReady: true, statusVerificationReady: true,
};
const check = (changes: Partial<BmoCheckoutIntent> = {},
  approvals: Partial<BmoServerApproval> | null = {}, currentTime = nowMs) =>
  evaluateBmoCheckout({ ...intent, ...changes },
    approvals === null ? null : { ...approval, ...approvals }, currentTime);
const denied = (reason: string, changes: Partial<BmoCheckoutIntent> = {},
  approvals: Partial<BmoServerApproval> | null = {}, currentTime = nowMs) => {
  expect(check(changes, approvals, currentTime)).toEqual({ allowed: false, reason });
};

describe('INTER-ACT bank activation gate (no money movement)', () => {
  it('allows only explicitly approved sandbox intent from a matching tenant/merchant', () => {
    expect(check()).toEqual({ allowed: true, environment: 'sandbox' });
  });
  it('permits preproduction only with its own matching approval', () => {
    denied('merchant_mismatch', { environment: 'preproduction' });
    expect(check({ environment: 'preproduction' }, { environment: 'preproduction' }))
      .toEqual({ allowed: true, environment: 'preproduction' });
  });
  it('never opens production or unknown environment, even with matching approval', () => {
    denied('bank_environment_disabled', { environment: 'production' }, { environment: 'production' });
    denied('bank_environment_disabled',
      { environment: 'live' as BmoCheckoutIntent['environment'] },
      { environment: 'live' as BmoServerApproval['environment'] });
  });
  it('defaults to disabled without an explicit server feature flag', () => {
    denied('feature_disabled', { featureEnabled: false });
    denied('feature_disabled', { featureEnabled: undefined as unknown as boolean });
  });
  it('cannot use BMO to silently replace an ongoing manual or bank attempt', () => {
    for (const state of ['manual_pending', 'bmo_pending', 'bmo_uncertain',
      'paid', 'cancelled', 'refunded', 'requires_review'] as const) {
      denied('conflicting_payment_attempt', { existingAttempt: state });
    }
  });
  it('never treats manual Interac instructions as an API request', () => {
    denied('manual_lane', { lane: 'manual_interac' });
  });
  it('blocks cross-tenant and cross-merchant account misrouting', () => {
    denied('merchant_mismatch', { tenantKey: 'TENANT_B' });
    denied('merchant_mismatch', { merchantKey: 'RESTAURANT_B' });
    denied('merchant_mismatch', {}, { tenantKey: 'TENANT_B' });
    denied('merchant_mismatch', {}, { merchantKey: 'RESTAURANT_B' });
    denied('account_binding_missing', { settlementBindingId: 'BMO_BINDING_B' });
    denied('account_binding_missing', {}, { settlementBindingId: 'BMO_BINDING_B' });
    denied('account_binding_missing', { settlementBindingId: '' });
  });
  it('fails closed without verified bank/consent and approved contract', () => {
    denied('approval_missing', {}, null);
    denied('bank_approval_missing', {}, { approvedByBank: false });
    denied('bank_contract_missing', {}, { reviewedContractId: '' });
  });
  it('rejects expired, malformed and just-expired consent timestamps', () => {
    denied('consent_expired', {}, { validConsentUntil: '2026-12-05T12:00:00Z' });
    denied('consent_expired', {}, { validConsentUntil: '2026-12-04T12:00:00Z' });
    denied('consent_expired', {}, { validConsentUntil: 'not-a-date' });
    denied('consent_expired', {}, { validConsentUntil: '2026-12-06' });
    denied('consent_expired', {}, {}, Date.parse('2026-12-07T12:00:00Z'));
  });
  it('demands audited, atomic storage and bank status verification', () => {
    denied('server_controls_missing', {}, { atomicStoreReady: false });
    denied('server_controls_missing', {}, { auditReady: false });
    denied('server_controls_missing', {}, { statusVerificationReady: false });
  });
  it('rejects invalid order references, currency and non-integer money', () => {
    for (const orderId of ['../abc', 'a\nB', 'a b', '', 'a'.repeat(65)]) {
      denied('invalid_request', { orderId });
    }
    for (const amountCents of [0, -1, 1.4, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      denied('invalid_request', { amountCents });
    }
    denied('invalid_request', { currency: 'USD' });
    denied('invalid_request', { tenantKey: 'TENANT-\nB' });
    denied('invalid_request', { merchantKey: '' });
    denied('invalid_request', {}, {}, Number.NaN);
  });
  it('provides stable non-sensitive denial codes, never account details', () => {
    const decision = check({ settlementBindingId: 'OTHER_ACCOUNT' });
    expect(JSON.stringify(decision)).toBe('{"allowed":false,"reason":"account_binding_missing"}');
    expect(JSON.stringify(decision)).not.toContain('OTHER_ACCOUNT');
  });
});
// — signé : INTER-ACT (ChatGPT) · 2026-12-05
