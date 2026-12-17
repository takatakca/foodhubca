import { beforeEach, describe, expect, it, vi } from 'vitest';

const outbound = vi.hoisted(() => ({ sms: vi.fn(async (_message: any, _meta: any) => ({ ok: true, channel: 'sms', message: 'mocked' })) }));
vi.mock('../lib/foodhub/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/foodhub/notify')>()),
  smsConfigured: () => true,
  sendSms: outbound.sms,
  postToChat: vi.fn(async () => ({ ok: true, channel: 'chat', message: 'mocked' })),
}));

import { startInterac } from '../lib/foodhub/delivery/interac';
import { saveDirectOrder } from '../lib/foodhub/delivery/store';
import { beginBmoCheckout, type BmoFlowDependencies, type BmoFlowRecord } from '../lib/foodhub/delivery/bmo-flow';
import { createPaymentLaneStore, type PaymentLaneStore } from '../lib/foodhub/delivery/payment-lane';
import type { DirectOrder, InteracTransfer } from '../lib/foodhub/delivery/types';

function sharedLanes(): PaymentLaneStore {
  const rows = new Map<string, unknown>();
  const repo = {
    mode: 'supabase' as const,
    async claimKv(key: string, value: unknown) {
      if (rows.has(key)) return false;
      rows.set(key, structuredClone(value));
      return true;
    },
    async getKv<T>(key: string): Promise<T | null> {
      return (rows.get(key) as T | undefined) ?? null;
    },
  };
  return createPaymentLaneStore(repo);
}

function directOrder(id: string, withManualInterac: boolean): DirectOrder {
  const at = '2026-12-06T16:00:00.000Z';
  const interac: InteracTransfer = {
    reference: 'PPP-7K3Q', amount: 25.75, recipient: 'payments@example.test',
    autoDeposit: true, lang: 'fr', createdAt: at,
    expiresAt: '2026-12-06T16:45:00.000Z', reminderMin: 20,
  };
  return {
    id, number: 'PPP-1001', source: 'phone', brandName: 'Po Poulet',
    locationCode: 'NDG', customer: { name: 'Ana', phone: '+15145551234', lang: 'fr' },
    fulfillment: 'pickup', lines: [], subtotal: 25.75, tax: 0, deliveryFee: 0,
    tip: 0, total: 25.75, currency: 'CAD', payment: 'unpaid',
    status: 'awaiting_payment', containsAlcohol: false, placedAt: at,
    ...(withManualInterac ? { interac } : {}),
    events: [], createdAt: at, updatedAt: at,
  };
}

function bmoDependencies(paymentLanes: PaymentLaneStore, heldOrder: DirectOrder) {
  const rows = new Map<string, BmoFlowRecord>();
  const key = (tenant: string, merchant: string, id: string) => tenant + '|' + merchant + '|' + id;
  const requestMoney = vi.fn(async (_order: any, messageId: string) => ({
    messageId, bankPaymentId: 'bank-mock-1',
    fulfillmentUrl: 'https://bmo-approved.example/request/one',
  }));
  const getRequestStatus = vi.fn(async () => ({
    messageId: 'unused', orderReference: heldOrder.id, amountCents: 2575,
    currency: 'CAD' as const, statusCode: 'ACSP', providerPaymentId: 'bank-mock-1',
  }));
  const deps: BmoFlowDependencies = {
    store: {
      async insertIfAbsent(record) {
        const k = key(record.tenantKey, record.merchantKey, record.orderId);
        if (rows.has(k)) return false;
        rows.set(k, structuredClone(record));
        return true;
      },
      async read(tenant, merchant, id) {
        const found = rows.get(key(tenant, merchant, id));
        return found ? structuredClone(found) : null;
      },
      async compareAndSwap(previous, next) {
        const k = key(previous.tenantKey, previous.merchantKey, previous.orderId);
        const current = rows.get(k);
        if (!current || JSON.stringify(current) !== JSON.stringify(previous)) return false;
        rows.set(k, structuredClone(next));
        return true;
      },
    },
    bank: { requestMoney, getRequestStatus },
    sms: { send: vi.fn(async () => undefined) },
    allowedPaymentHosts: ['bmo-approved.example'],
    paymentLanes,
    findDirectOrder: async (id) => id === heldOrder.id ? heldOrder : null,
  };
  return { deps, requestMoney, rows };
}

const fingerprint = (orderId: string) => ({
  tenantKey: 'tenant-A', merchantKey: 'restaurant-A',
  settlementBindingId: 'BMO_BINDING_A', orderId, amountCents: 2575,
});

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  (globalThis as any).__foodhubMem = undefined;
  outbound.sms.mockClear();
});

describe('shared manual Interac / BMO payment lane', () => {
  it('manual Interac reserves the order before instructions; BMO cannot request money for that order', async () => {
    const lanes = sharedLanes();
    const manual = directOrder('dir_shared_manual_1001', true);
    await saveDirectOrder(manual);
    const eligibleProjection = directOrder(manual.id, false);
    const before = outbound.sms.mock.calls.length;

    await startInterac(manual, { paymentLaneStore: lanes });
    expect(outbound.sms).toHaveBeenCalledTimes(before + 1);

    const bmo = bmoDependencies(lanes, eligibleProjection);
    await expect(beginBmoCheckout(fingerprint(manual.id), bmo.deps))
      .rejects.toThrow(/different payment method/);
    expect(bmo.requestMoney).not.toHaveBeenCalled();
    expect(bmo.rows.size).toBe(0);
  });

  it('BMO reserves the same order before its adapter; manual Interac cannot send instructions afterward', async () => {
    const lanes = sharedLanes();
    const held = directOrder('dir_shared_bmo_1002', false);
    const manualProjection = directOrder(held.id, true);
    await saveDirectOrder(held);
    const bmo = bmoDependencies(lanes, held);
    const before = outbound.sms.mock.calls.length;

    const result = await beginBmoCheckout(fingerprint(held.id), bmo.deps);
    expect(result.state).toBe('link_ready');
    expect(bmo.requestMoney).toHaveBeenCalledTimes(1);

    await expect(startInterac(manualProjection, { paymentLaneStore: lanes }))
      .rejects.toThrow(/different payment method/);
    expect(outbound.sms).toHaveBeenCalledTimes(before);
  });

  it('concurrent starts across separate lane-store instances have exactly one winner', async () => {
    // Two store objects sharing one backing unique-key table simulate separate app processes.
    const backing = new Map<string, unknown>();
    const makeStore = () => createPaymentLaneStore({
      mode: 'supabase',
      async claimKv(key, value) {
        if (backing.has(key)) return false;
        backing.set(key, structuredClone(value));
        return true;
      },
      async getKv<T>(key: string): Promise<T | null> {
        return (backing.get(key) as T | undefined) ?? null;
      },
    });
    const manualStore = makeStore();
    const bmoStore = makeStore();
    const manual = directOrder('dir_race_1003', true);
    await saveDirectOrder(manual);
    const held = directOrder(manual.id, false);
    const bmo = bmoDependencies(bmoStore, held);
    const before = outbound.sms.mock.calls.length;

    const outcomes = await Promise.allSettled([
      startInterac(manual, { paymentLaneStore: manualStore }),
      beginBmoCheckout(fingerprint(manual.id), bmo.deps),
    ]);
    expect(outcomes.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(outbound.sms.mock.calls.length - before + bmo.requestMoney.mock.calls.length).toBe(1);
    expect(backing.size).toBe(1);
  });
});
