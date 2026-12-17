import { describe, expect, it } from 'vitest';
import {
  createPaymentLaneStore, PaymentLaneConflictError,
  type PaymentLaneInput,
} from '../lib/foodhub/delivery/payment-lane';

function sharedRepo() {
  const rows = new Map<string, unknown>();
  return {
    mode: 'supabase' as const,
    async claimKv(key: string, value: unknown) {
      if (rows.has(key)) return false;
      rows.set(key, structuredClone(value));
      return true;
    },
    async getKv<T>(key: string): Promise<T | null> {
      return (rows.get(key) as T | undefined) ?? null;
    },
    rows,
  };
}
const manual: PaymentLaneInput = {
  orderId: 'dir_payment_lane_1001', lane: 'manual_interac',
  amountCents: 2575, currency: 'CAD',
};
const bmo: PaymentLaneInput = {
  orderId: manual.orderId, lane: 'bmo_request_money',
  amountCents: 2575, currency: 'CAD',
  tenantKey: 'tenant-A', merchantKey: 'merchant-A',
  settlementBindingId: 'BMO_BINDING_A',
};

describe('shared immutable Food Hub payment lane', () => {
  it('uses one atomic unique claim across two store instances and rejects the losing lane', async () => {
    const repo = sharedRepo();
    const manualProcess = createPaymentLaneStore(repo);
    const bmoProcess = createPaymentLaneStore(repo);
    const results = await Promise.allSettled([
      manualProcess.reserve(manual),
      bmoProcess.reserve(bmo),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(PaymentLaneConflictError);
    expect(repo.rows.size).toBe(1);
  });

  it('is idempotent only for the exact same lane, order, amount, currency and BMO beneficiary', async () => {
    const repo = sharedRepo();
    const first = createPaymentLaneStore(repo);
    const second = createPaymentLaneStore(repo);
    expect(await first.reserve(bmo)).toMatchObject({ created: true, claim: { lane: 'bmo_request_money' } });
    expect(await second.reserve(bmo)).toMatchObject({ created: false, claim: { lane: 'bmo_request_money' } });
    await expect(second.reserve({ ...bmo, amountCents: 2576 })).rejects.toBeInstanceOf(PaymentLaneConflictError);
    await expect(second.reserve({ ...bmo, settlementBindingId: 'BMO_BINDING_B' }))
      .rejects.toBeInstanceOf(PaymentLaneConflictError);
    await expect(second.reserve(manual)).rejects.toBeInstanceOf(PaymentLaneConflictError);
  });

  it('does not allow changing a manual amount or currency by retrying the same order id', async () => {
    const repo = sharedRepo();
    const store = createPaymentLaneStore(repo);
    await store.reserve(manual);
    await expect(store.reserve({ ...manual, amountCents: 2600 })).rejects.toBeInstanceOf(PaymentLaneConflictError);
    await expect(store.reserve({ ...manual, currency: 'USD' })).rejects.toBeInstanceOf(PaymentLaneConflictError);
    expect(await store.read(manual.orderId)).toMatchObject(manual);
  });

  it('rejects malformed order IDs, non-cent amounts and BMO claims without full merchant binding', async () => {
    const store = createPaymentLaneStore(sharedRepo());
    await expect(store.reserve({ ...manual, orderId: ' ' })).rejects.toThrow(/DirectOrder.id/);
    await expect(store.reserve({ ...manual, amountCents: 0 })).rejects.toThrow(/positive integer cents/);
    await expect(store.reserve({ ...bmo, settlementBindingId: undefined })).rejects.toThrow(/BMO payment lane requires/);
  });
});
