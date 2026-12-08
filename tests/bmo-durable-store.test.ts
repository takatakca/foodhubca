import { describe, expect, it } from 'vitest';
import {
  createBmoDurableStore, bmoRecordId, BMO_PAYMENT_COLLECTION,
} from '../lib/foodhub/delivery/bmo-durable-store';
import { bmoMessageId, type BmoStatusObservation } from '../lib/foodhub/delivery/bmo-gateway';
import type { BmoFlowRecord } from '../lib/foodhub/delivery/bmo-flow';
import type { Doc, DocSnapshot, FoodHubRepo } from '../lib/foodhub/repo';

const order = { tenantKey: 'tenant-A', merchantKey: 'merchant-A', settlementBindingId: 'BANK_BIND_A', orderId: 'ORDER-1234', amountCents: 3275 };
const reserved = (changes: Partial<BmoFlowRecord> = {}): BmoFlowRecord => ({
  ...order, messageId: bmoMessageId(order), state: 'reserved', ...changes,
});
type Repo = Pick<FoodHubRepo, 'mode' | 'getDocSnapshot' | 'insertDocIfNew' | 'replaceDocIfVersion'>;

function repository() {
  const docs = new Map<string, { doc: Doc<unknown>; version: number }>();
  const key = (collection: string, id: string) => collection + '|' + id;
  const repo = {
    mode: 'supabase' as const,
    async insertDocIfNew<T>(collection: string, doc: Doc<T>) {
      const k = key(collection, doc.id);
      if (docs.has(k)) return false;
      docs.set(k, { doc: structuredClone(doc), version: 1 });
      return true;
    },
    async getDocSnapshot<T>(collection: string, id: string): Promise<DocSnapshot<T> | null> {
      const found = docs.get(key(collection, id));
      if (!found) return null;
      return { doc: structuredClone(found.doc) as Doc<T>, version: String(found.version) };
    },
    async replaceDocIfVersion<T>(collection: string, doc: Doc<T>, version: string) {
      const k = key(collection, doc.id);
      const found = docs.get(k);
      if (!found || String(found.version) !== version) return false;
      docs.set(k, { doc: structuredClone(doc), version: found.version + 1 });
      return true;
    },
  } satisfies Repo;
  return { repo, docs };
}
const date = () => new Date('2026-12-06T12:00:00Z');

describe('INTER-ACT durable bank reservation and reconciliation ledger', () => {
  it('fails closed when the Food Hub repository is memory/demo, not PostgreSQL', () => {
    const { repo } = repository();
    expect(() => createBmoDurableStore({ ...repo, mode: 'memory' })).toThrow('PostgreSQL');
  });
  it('atomically reserves a single request per merchant/order/tenant', async () => {
    const { repo, docs } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const [first, second] = await Promise.all([
      store.insertIfAbsent(reserved()), store.insertIfAbsent(reserved()),
    ]);
    expect([first, second].sort()).toEqual([false, true]);
    expect(docs.size).toBe(1);
    const doc = docs.get(BMO_PAYMENT_COLLECTION + '|' + bmoRecordId(order));
    expect(doc?.doc.data).toMatchObject({ state: 'reserved', auditTrail: [
      { at: date().toISOString(), from: null, to: 'reserved' },
    ] });
  });
  it('cannot mix separate tenants even with the same merchant and order reference', async () => {
    const { repo, docs } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const second = { ...order, tenantKey: 'tenant-B' };
    expect(bmoRecordId(second)).not.toBe(bmoRecordId(order));
    expect(await store.insertIfAbsent(reserved())).toBe(true);
    expect(await store.insertIfAbsent({ ...second, messageId: bmoMessageId(second), state: 'reserved' })).toBe(true);
    expect(docs.size).toBe(2);
    expect((await store.read(second.tenantKey, second.merchantKey, second.orderId))?.tenantKey).toBe('tenant-B');
    expect(await store.read('tenant-C', order.merchantKey, order.orderId)).toBeNull();
  });
  it('audits each successful state transition atomically with its database revision', async () => {
    const { repo, docs } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const original = reserved();
    expect(await store.insertIfAbsent(original)).toBe(true);
    const linkReady: BmoFlowRecord = {
      ...original, state: 'link_ready', bankPaymentId: 'bank-123',
      paymentUrl: 'https://bank-approved.example/request/123',
    };
    expect(await store.compareAndSwap(original, linkReady)).toBe(true);
    const saved = await store.read(order.tenantKey, order.merchantKey, order.orderId);
    expect(saved).toEqual(linkReady);
    expect('auditTrail' in (saved ?? {})).toBe(false);
    const doc = docs.get(BMO_PAYMENT_COLLECTION + '|' + bmoRecordId(order));
    expect((doc?.doc.data as { auditTrail?: unknown[] }).auditTrail).toHaveLength(2);
    expect((doc?.doc.data as { auditTrail?: unknown[] }).auditTrail?.[1]).toMatchObject({
      from: 'reserved', to: 'link_ready',
    });
  });
  it('refuses stale revisions, duplicate sends, terminal reopening and changed bank identifiers', async () => {
    const { repo } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const initial = reserved();
    await store.insertIfAbsent(initial);
    const ready: BmoFlowRecord = { ...initial, state: 'link_ready', bankPaymentId: 'BANK-1' };
    expect(await store.compareAndSwap(initial, ready)).toBe(true);
    expect(await store.compareAndSwap(initial, { ...initial, state: 'submission_uncertain' })).toBe(false);
    await expect(store.compareAndSwap(ready, { ...ready, settlementBindingId: 'BANK_BIND_B', messageId: bmoMessageId({ ...ready, settlementBindingId: 'BANK_BIND_B' }), state: 'sms_sending' }))
      .rejects.toThrow('immutable');
    await expect(store.compareAndSwap(ready, { ...ready, bankPaymentId: 'BANK-2', state: 'sms_sending' }))
      .rejects.toThrow('reassigned');
    const sending = { ...ready, state: 'sms_sending' as const };
    expect(await store.compareAndSwap(ready, sending)).toBe(true);
    expect(await store.compareAndSwap(ready, sending)).toBe(false);
  });
  it('requires authenticated, exact bank settlement evidence and never reopens a paid record', async () => {
    const { repo } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const initial = reserved();
    await store.insertIfAbsent(initial);
    const ready: BmoFlowRecord = { ...initial, state: 'link_ready', bankPaymentId: 'BANK-1' };
    await store.compareAndSwap(initial, ready);
    const evidence: BmoStatusObservation = {
      messageId: initial.messageId, orderReference: initial.orderId,
      amountCents: initial.amountCents, currency: 'CAD', statusCode: 'ACCC',
      providerPaymentId: 'BANK-1',
    };
    await expect(store.compareAndSwap(ready, { ...ready, state: 'paid_verified' }))
      .rejects.toThrow('settlement evidence');
    const paid = { ...ready, state: 'paid_verified' as const, settlementEvidence: evidence };
    expect(await store.compareAndSwap(ready, paid)).toBe(true);
    expect(await store.compareAndSwap(paid, { ...paid, state: 'cancelled' })).toBe(false);
    expect(await store.compareAndSwap(paid, paid)).toBe(false);
    expect((await store.read(order.tenantKey, order.merchantKey, order.orderId))?.state).toBe('paid_verified');
  });
  it('fails closed on an unapproved fulfillment link during write or read', async () => {
    const { repo, docs } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const initial = reserved();
    await store.insertIfAbsent(initial);
    const unsafe: BmoFlowRecord = {
      ...initial, state: 'link_ready', bankPaymentId: 'BANK-1',
      paymentUrl: 'https://bank-approved.example.evil.test/pay',
    };
    await expect(store.compareAndSwap(initial, unsafe)).rejects.toThrow('Unapproved BMO payment hostname');
    const key = BMO_PAYMENT_COLLECTION + '|' + bmoRecordId(order);
    const raw = docs.get(key)!;
    docs.set(key, { ...raw, doc: { ...raw.doc, data: { ...initial, paymentUrl: 'https://evil.example/pay', auditTrail: [] } } });
    await expect(store.read(order.tenantKey, order.merchantKey, order.orderId))
      .rejects.toThrow('Unapproved BMO payment hostname');
  });
  it('never permits tampering with amount, message identity or unsubmitted bank details', async () => {
    const { repo } = repository();
    const store = createBmoDurableStore(repo, date, ['bank-approved.example']);
    const initial = reserved();
    await expect(store.insertIfAbsent({ ...initial, state: 'link_ready' })).rejects.toThrow('unsubmitted');
    await expect(store.insertIfAbsent({ ...initial, bankPaymentId: 'BANK-1' })).rejects.toThrow('unsubmitted');
    await store.insertIfAbsent(initial);
    await expect(store.compareAndSwap(initial, { ...initial, amountCents: 1 }))
      .rejects.toThrow('fingerprint');
    await expect(store.compareAndSwap(initial, { ...initial, messageId: 'WRONG', state: 'link_ready' }))
      .rejects.toThrow('fingerprint');
    expect((await store.read(order.tenantKey, order.merchantKey, order.orderId))?.state).toBe('reserved');
  });
});
// — signé : INTER-ACT (GPT-6 / ChatGPT) · 2026-12-06
