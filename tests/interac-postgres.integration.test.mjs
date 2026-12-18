import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getRepo } from '../lib/foodhub/repo';
import {
  createPaymentLaneStore,
  PaymentLaneConflictError,
} from '../lib/foodhub/delivery/payment-lane';
import {
  BMO_PAYMENT_COLLECTION,
  bmoRecordId,
  createBmoDurableStore,
} from '../lib/foodhub/delivery/bmo-durable-store';
import { bmoMessageId } from '../lib/foodhub/delivery/bmo-gateway';
import { startRestProxy } from '../scripts/e2e/postgrest.mjs';

const target = process.env.FOODHUB_CRASH_POSTGREST_URL;
const serviceKey = process.env.FOODHUB_CRASH_SERVICE_KEY;
const enabled = process.env.FOODHUB_INTERAC_PG_E2E === '1' && Boolean(target && serviceKey);
const suite = enabled ? describe : describe.skip;

suite('INTER-ACT PostgreSQL integration (disposable CI database only)', () => {
  let repo;
  let proxy;
  const laneKeys = new Set();
  const documentIds = new Set();

  const newOrderId = () => {
    const orderId = `dir_interac_pg_${randomUUID()}`;
    laneKeys.add(
      `foodhub:payment-lane:v1:${createHash('sha256').update(orderId).digest('hex')}`,
    );
    return orderId;
  };

  const bmoOrder = (orderId, tenantKey = 'tenant_A', settlementBindingId = 'BMO_BINDING_A') => ({
    tenantKey,
    merchantKey: 'merchant_A',
    settlementBindingId,
    orderId,
    amountCents: 2575,
  });

  const reserved = (order) => ({
    ...order,
    messageId: bmoMessageId(order),
    state: 'reserved',
  });

  beforeAll(async () => {
    const parsed = new URL(target);
    if (parsed.hostname !== '127.0.0.1' || parsed.port !== '3000') {
      throw new Error('INTER-ACT integration refuses any non-loopback/non-CI PostgREST target');
    }
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
    proxy = await startRestProxy({ target, port: 0 });
    if (new URL(proxy.url).hostname !== '127.0.0.1') {
      throw new Error('INTER-ACT Supabase-compatible proxy must remain loopback-only');
    }
    vi.stubEnv('SUPABASE_URL', proxy.url);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', serviceKey);
    repo = getRepo();
    expect(repo.mode).toBe('supabase');
  });

  afterAll(async () => {
    // Cleanup is permitted only because the workflow owns a disposable Postgres database.
    if (repo) {
      for (const key of laneKeys) await repo.releaseKv(key);
      if (documentIds.size) await repo.deleteDocs(BMO_PAYMENT_COLLECTION, [...documentIds]);
    }
    await proxy?.close();
    vi.unstubAllEnvs();
  });

  it('uses the PostgreSQL unique key as the concurrent manual/BMO lane arbiter', async () => {
    const orderId = newOrderId();
    const manual = { orderId, lane: 'manual_interac', amountCents: 2575, currency: 'CAD' };
    const bmo = {
      orderId,
      lane: 'bmo_request_money',
      amountCents: 2575,
      currency: 'CAD',
      tenantKey: 'tenant_A',
      merchantKey: 'merchant_A',
      settlementBindingId: 'BMO_BINDING_A',
    };
    const manualStore = createPaymentLaneStore(repo);
    const bmoStore = createPaymentLaneStore(repo);

    const outcomes = await Promise.allSettled([
      manualStore.reserve(manual),
      bmoStore.reserve(bmo),
    ]);
    expect(outcomes.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((item) => item.status === 'rejected');
    expect(rejected.reason).toBeInstanceOf(PaymentLaneConflictError);
    const saved = await manualStore.read(orderId);
    expect(['manual_interac', 'bmo_request_money']).toContain(saved?.lane);
  });

  it('makes same-lane retries idempotent across independent store instances', async () => {
    const orderId = newOrderId();
    const input = { orderId, lane: 'manual_interac', amountCents: 2575, currency: 'CAD' };
    const [first, second] = await Promise.all([
      createPaymentLaneStore(repo).reserve(input),
      createPaymentLaneStore(repo).reserve(input),
    ]);
    expect([first, second].filter((item) => item.created)).toHaveLength(1);
    expect(first.claim).toEqual(second.claim);
    expect((await createPaymentLaneStore(repo).read(orderId))?.lane).toBe('manual_interac');
  });

  it('rejects reuse of one internal order ID by another tenant', async () => {
    const orderId = newOrderId();
    const storeA = createPaymentLaneStore(repo);
    const storeB = createPaymentLaneStore(repo);
    const tenantA = {
      orderId, lane: 'bmo_request_money', amountCents: 2575, currency: 'CAD',
      tenantKey: 'tenant_A', merchantKey: 'merchant_A', settlementBindingId: 'BMO_BINDING_A',
    };
    const tenantB = {
      ...tenantA, tenantKey: 'tenant_B', merchantKey: 'merchant_B', settlementBindingId: 'BMO_BINDING_B',
    };
    expect((await storeA.reserve(tenantA)).created).toBe(true);
    await expect(storeB.reserve(tenantB)).rejects.toBeInstanceOf(PaymentLaneConflictError);
  });

  it('keeps BMO documents tenant-scoped and distinct for separate internal order IDs', async () => {
    const store = createBmoDurableStore(repo, () => new Date('2026-12-13T12:00:00.000Z'));
    const internalA = newOrderId();
    const internalB = newOrderId();
    const orderA = bmoOrder(internalA, 'tenant_A', 'BMO_BINDING_A');
    const orderB = bmoOrder(internalB, 'tenant_B', 'BMO_BINDING_B');
    const idA = bmoRecordId(orderA);
    const idB = bmoRecordId(orderB);
    documentIds.add(idA);
    documentIds.add(idB);
    expect(idA).not.toBe(idB);
    expect(await store.insertIfAbsent(reserved(orderA))).toBe(true);
    expect(await store.insertIfAbsent(reserved(orderB))).toBe(true);
    expect((await store.read('tenant_A', 'merchant_A', internalA))?.tenantKey).toBe('tenant_A');
    expect((await store.read('tenant_B', 'merchant_A', internalB))?.tenantKey).toBe('tenant_B');
  });

  it('allows only one competing BMO state transition to win a real PostgreSQL CAS', async () => {
    const order = bmoOrder(newOrderId());
    const id = bmoRecordId(order);
    documentIds.add(id);
    const now = () => new Date('2026-12-13T12:00:00.000Z');
    const storeA = createBmoDurableStore(repo, now, ['bank-approved.example']);
    const storeB = createBmoDurableStore(repo, now, ['bank-approved.example']);
    const initial = reserved(order);
    expect(await storeA.insertIfAbsent(initial)).toBe(true);

    const [previousA, previousB] = await Promise.all([
      storeA.read(order.tenantKey, order.merchantKey, order.orderId),
      storeB.read(order.tenantKey, order.merchantKey, order.orderId),
    ]);
    const linkReady = {
      ...previousA,
      state: 'link_ready',
      bankPaymentId: `bank_${randomUUID()}`,
      paymentUrl: `https://bank-approved.example/request/${randomUUID()}`,
    };
    const uncertain = { ...previousB, state: 'submission_uncertain' };

    const results = await Promise.all([
      storeA.compareAndSwap(previousA, linkReady),
      storeB.compareAndSwap(previousB, uncertain),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);

    const winnerState = results[0] ? 'link_ready' : 'submission_uncertain';
    expect((await storeA.read(order.tenantKey, order.merchantKey, order.orderId))?.state).toBe(winnerState);
    const snapshot = await repo.getDocSnapshot(BMO_PAYMENT_COLLECTION, id);
    expect(snapshot.doc.data.auditTrail).toHaveLength(2);
    expect(snapshot.doc.data.auditTrail[1].to).toBe(winnerState);
  });
});
