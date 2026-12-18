import { describe, expect, it, vi } from 'vitest';
import { bmoMessageId, type BmoOrderFingerprint, type BmoStatusObservation } from '../lib/foodhub/delivery/bmo-gateway';
import { createPaymentLaneStore } from '../lib/foodhub/delivery/payment-lane';
import type { DirectOrder } from '../lib/foodhub/delivery/types';
import {
  beginBmoCheckout, reconcileBmoCheckout, sendBmoCheckoutSms,
  type BmoFlowDependencies, type BmoFlowRecord,
} from '../lib/foodhub/delivery/bmo-flow';

const order = { tenantKey: 'tenant-A', merchantKey: 'test-restaurant', settlementBindingId: 'BANK_BIND_A', orderId: 'PHONE-1001', amountCents: 2575 };
const msg = bmoMessageId(order);
function directOrderFor(id: string, amountCents = 2575): DirectOrder {
  const at = '2026-12-06T16:00:00.000Z';
  return {
    id, number: 'PHONE-1001', source: 'phone', brandName: 'Test Restaurant',
    locationCode: 'TEST', customer: {}, fulfillment: 'pickup', lines: [],
    subtotal: amountCents / 100, tax: 0, deliveryFee: 0, tip: 0,
    total: amountCents / 100, currency: 'CAD', payment: 'unpaid',
    status: 'awaiting_payment', containsAlcohol: false, placedAt: at,
    events: [], createdAt: at, updatedAt: at,
  };
}
function paymentLanes() {
  const kv = new Map<string, unknown>();
  return createPaymentLaneStore({
    mode: 'supabase',
    async claimKv(key, value) {
      if (kv.has(key)) return false;
      kv.set(key, structuredClone(value));
      return true;
    },
    async getKv<T>(key: string): Promise<T | null> {
      return (kv.get(key) as T | undefined) ?? null;
    },
  });
}
function harness() {
  const rows = new Map<string, BmoFlowRecord>();
  const orders = new Map<string, DirectOrder>([[order.orderId, directOrderFor(order.orderId)]]);
  const lanes = paymentLanes();
  const key = (tenant: string, merchant: string, id: string) => tenant + '|' + merchant + '|' + id;
  const requestMoney = vi.fn(async (_order: BmoOrderFingerprint, messageId: string) => ({
    messageId, bankPaymentId: 'bank-tx-1',
    fulfillmentUrl: 'https://bmo-approved.test/request/one',
  }));
  const observation: BmoStatusObservation = {
    messageId: msg, orderReference: order.orderId, amountCents: 2575,
    currency: 'CAD', statusCode: 'ACSP', providerPaymentId: 'bank-tx-1',
  };
  const getRequestStatus = vi.fn(async () => ({ ...observation }));
  const send = vi.fn(async (_to: string, _msg: string) => {});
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
    sms: { send },
    allowedPaymentHosts: ['bmo-approved.test'],
    paymentLanes: lanes,
    findDirectOrder: async (id) => orders.get(id) ?? null,
  };
  return { deps, requestMoney, getRequestStatus, send, rows, orders, lanes };
}

describe('BMO sandbox order/SMS flow', () => {
  it('keeps distinct internal DirectOrder IDs independent across tenants', async () => {
    const h = harness();
    const tenantTwo = { ...order, tenantKey: 'tenant-B', orderId: 'PHONE-1002' };
    h.orders.set(tenantTwo.orderId, directOrderFor(tenantTwo.orderId));
    const a = await beginBmoCheckout(order, h.deps);
    const b = await beginBmoCheckout(tenantTwo, h.deps);
    expect(a.messageId).not.toBe(b.messageId);
    expect(h.rows.size).toBe(2);
    expect(h.requestMoney).toHaveBeenCalledTimes(2);
    expect((await h.deps.store.read('tenant-A', order.merchantKey, order.orderId))?.messageId).toBe(a.messageId);
    expect((await h.deps.store.read('tenant-B', order.merchantKey, tenantTwo.orderId))?.messageId).toBe(b.messageId);
  });
  it('refuses an existing manual Interac order before reserving or calling BMO', async () => {
    const h = harness();
    h.orders.set(order.orderId, {
      ...directOrderFor(order.orderId),
      interac: {
        reference: 'PPP-TEST', amount: 25.75, recipient: 'payments@example.test',
        autoDeposit: true, lang: 'fr', createdAt: '2026-12-06T12:00:00Z',
        expiresAt: '2026-12-06T12:45:00Z', reminderMin: 20,
      },
    });
    await expect(beginBmoCheckout(order, h.deps)).rejects.toThrow('another payment lane');
    expect(h.requestMoney).not.toHaveBeenCalled();
    expect(h.rows.size).toBe(0);
  });
  it('cannot reuse one internal DirectOrder.id under a second tenant or bank beneficiary', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    const other = { ...order, tenantKey: 'tenant-B', settlementBindingId: 'BANK_BIND_B' };
    await expect(beginBmoCheckout(other, h.deps)).rejects.toThrow(/different payment method/);
    expect(h.requestMoney).toHaveBeenCalledTimes(1);
  });
  it('reserves before bank call, never creates a second request, and sends one bilingual SMS', async () => {
    const h = harness();
    const created = await beginBmoCheckout(order, h.deps);
    expect(created.state).toBe('link_ready');
    expect(created.messageId).toBe(msg);
    expect(await beginBmoCheckout(order, h.deps)).toEqual(created);
    expect(h.requestMoney).toHaveBeenCalledTimes(1);
    const sent = await sendBmoCheckoutSms(order, '+15145550000', 'fr', h.deps);
    expect(sent.state).toBe('sms_sent');
    expect(h.send).toHaveBeenCalledTimes(1);
    const text = h.send.mock.calls[0][1];
    expect(text).toContain('25.75 $ CAD');
    expect(text).toContain('https://bmo-approved.test/request/one');
    await expect(sendBmoCheckoutSms(order, '+15145550000', 'fr', h.deps)).rejects.toThrow();
    expect(h.send).toHaveBeenCalledTimes(1);
  });
  it('never releases processing payment, verifies exactly matching ACCC only', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    const waiting = await reconcileBmoCheckout(order, h.deps);
    expect(waiting.verifiedPaid).toBe(false);
    expect(waiting.record.state).toBe('link_ready');
    h.getRequestStatus.mockResolvedValue({
      messageId: msg, orderReference: order.orderId, amountCents: 2575,
      currency: 'CAD', statusCode: 'ACCC', providerPaymentId: 'bank-tx-1',
    });
    const paid = await reconcileBmoCheckout(order, h.deps);
    expect(paid.verifiedPaid).toBe(true);
    expect(paid.record.state).toBe('paid_verified');
    expect((await reconcileBmoCheckout(order, h.deps)).verifiedPaid).toBe(true);
    expect(h.getRequestStatus).toHaveBeenCalledTimes(2);
  });
  it('rejects inconsistent provider transaction, even with ACCC', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    h.getRequestStatus.mockResolvedValue({
      messageId: msg, orderReference: order.orderId, amountCents: 2575,
      currency: 'CAD', statusCode: 'ACCC', providerPaymentId: 'ANOTHER-TXN',
    });
    const result = await reconcileBmoCheckout(order, h.deps);
    expect(result.verifiedPaid).toBe(false);
    expect(result.record.state).not.toBe('paid_verified');
  });
  it('never re-submits after an uncertain BMO response or an invalid link', async () => {
    const h = harness();
    h.requestMoney.mockRejectedValue(new Error('provider error possibly after acceptance'));
    await expect(beginBmoCheckout(order, h.deps)).rejects.toThrow('outcome uncertain');
    expect((await h.deps.store.read(order.tenantKey, order.merchantKey, order.orderId))?.state).toBe('submission_uncertain');
    await beginBmoCheckout(order, h.deps);
    expect(h.requestMoney).toHaveBeenCalledTimes(1);
  });
  it('refuses a poisoned stored fulfillment URL before Twilio sends any text', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    const k = order.tenantKey + '|' + order.merchantKey + '|' + order.orderId;
    const original = h.rows.get(k)!;
    h.rows.set(k, { ...original, paymentUrl: 'https://attacker.test/pay' });
    await expect(sendBmoCheckoutSms(order, '+15145550000', 'fr', h.deps)).rejects.toThrow('Unapproved');
    expect(h.send).not.toHaveBeenCalled();
  });
  it('marks SMS outcome uncertain instead of resending automatically', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    h.send.mockRejectedValue(new Error('Twilio timeout'));
    await expect(sendBmoCheckoutSms(order, '+15145550000', 'en', h.deps))
      .rejects.toThrow('SMS outcome uncertain');
    expect((await h.deps.store.read(order.tenantKey, order.merchantKey, order.orderId))?.state).toBe('sms_uncertain');
    await expect(sendBmoCheckoutSms(order, '+15145550000', 'en', h.deps)).rejects.toThrow();
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('blocks payment creation when approved bank delivery hosts are not configured', async () => {
    const h = harness();
    h.deps.allowedPaymentHosts = [];
    await expect(beginBmoCheckout(order, h.deps)).rejects.toThrow('hostnames');
    expect(h.requestMoney).not.toHaveBeenCalled();
    expect(h.rows.size).toBe(0);
  });
  it('rejects invalid phone and runtime language before claiming or sending a link', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    for (const phone of ['5145550000', '+1\n5550000', '+123', '+0'.padEnd(16, '1')]) {
      await expect(sendBmoCheckoutSms(order, phone, 'en', h.deps)).rejects.toThrow('E.164');
    }
    await expect(sendBmoCheckoutSms(order, '+15145550000', 'xx' as 'en', h.deps))
      .rejects.toThrow('language');
    expect((await h.deps.store.read(order.tenantKey, order.merchantKey, order.orderId))?.state).toBe('link_ready');
    expect(h.send).not.toHaveBeenCalled();
  });
  it('never automatically marks an already cancelled order paid on late ACCC', async () => {
    const h = harness();
    const reserved = await beginBmoCheckout(order, h.deps);
    const cancelled: BmoFlowRecord = { ...reserved, state: 'cancelled' };
    h.rows.set(order.tenantKey + '|' + order.merchantKey + '|' + order.orderId, cancelled);
    h.getRequestStatus.mockResolvedValue({
      messageId: msg, orderReference: order.orderId, amountCents: order.amountCents,
      currency: 'CAD', statusCode: 'ACCC', providerPaymentId: 'bank-tx-1',
    });
    const r = await reconcileBmoCheckout(order, h.deps);
    expect(r.verifiedPaid).toBe(false);
    expect(r.record.state).toBe('cancelled');
    expect(h.getRequestStatus).not.toHaveBeenCalled();
  });
  it('prevents an automatic paid outcome on a concurrent bank-state write', async () => {
    const h = harness();
    await beginBmoCheckout(order, h.deps);
    h.getRequestStatus.mockResolvedValue({
      messageId: msg, orderReference: order.orderId, amountCents: order.amountCents,
      currency: 'CAD', statusCode: 'ACCC', providerPaymentId: 'bank-tx-1',
    });
    const original = h.deps.store.compareAndSwap;
    h.deps.store.compareAndSwap = async (previous, next) => {
      if (next.state === 'paid_verified') {
        h.rows.set(order.tenantKey + '|' + order.merchantKey + '|' + order.orderId, { ...previous, state: 'cancelled' });
        return false;
      }
      return original(previous, next);
    };
    const r = await reconcileBmoCheckout(order, h.deps);
    expect(r.verifiedPaid).toBe(false);
    expect(r.record.state).toBe('cancelled');
  });
});
// — signé : INTER-ACT (ChatGPT) · 2026-11-01
