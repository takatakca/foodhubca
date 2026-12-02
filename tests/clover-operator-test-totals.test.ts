import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAnalytics } from '../lib/foodhub/analytics';
import { buildCustomerInsights } from '../lib/foodhub/customer-insights';
import { buildOpsQuality } from '../lib/foodhub/ops-quality';
import { CLOVER_OPERATOR_TEST_NOTE } from '../lib/foodhub/pos/clover-test-markers';
import { cloverSalesSince } from '../lib/foodhub/pos/clover';
import { DIRECTORY_SEED, getPublicDirectory, resetPublicDirectoryCache } from '../lib/foodhub/public-directory';
import { buildPulse } from '../lib/foodhub/pulse';
import { COL, payoutBatches, reconcile } from '../lib/foodhub/recon/engine';
import type { PayoutLine } from '../lib/foodhub/recon/statements';
import { getRepo } from '../lib/foodhub/repo';
import { buildReport } from '../lib/foodhub/reports';
import { buildSalesMix } from '../lib/foodhub/sales-mix';
import type { OrderStatus } from '../lib/foodhub/types';

const range = { from: '2026-10-06T04:00:00.000Z', to: '2026-10-07T04:00:00.000Z' };
const today = '2026-10-06T16:00:00.000Z';
const yesterday = '2026-10-05T16:00:00.000Z';
const asOf = Date.parse('2026-10-21T16:00:00.000Z');

async function mirror(id: string, at: string, total: number, operatorTest: boolean, status: OrderStatus = 'completed', brandName = 'Fixture brand') {
  const repo = getRepo();
  const { order } = await repo.insertOrderIfNew({
    channel: 'uber_eats', marketplace: 'uber_eats', viaPos: 'clover',
    externalOrderId: `clover-${id}`, displayId: 'TEST-ABCD', channelStoreId: 'fixture-store',
    brandName, locationCode: 'NDG_MAIN', fulfillment: 'delivery',
    placedAt: at, createdAt: at, currency: 'CAD', subtotal: total - 2, tax: 2, deliveryFee: 0, tip: 0, discount: 0, total,
    notes: operatorTest ? `LIVRAISON / DELIVERY | ${CLOVER_OPERATOR_TEST_NOTE}` : 'Customer requested extra ketchup',
    raw: { cloverOrderId: id, title: 'Uber Eats #TEST-ABCD' },
    lines: [{
      name: operatorTest ? 'TEST · Poutine' : 'Poutine', unitPrice: total - 2, total: total - 2, quantity: 1,
      modifiers: [{ name: operatorTest ? 'TEST · Cheese' : 'Cheese', unitPrice: 1, quantity: 1 }],
    }],
  });
  await repo.updateOrder(order.id, { status });
  return order.id;
}

describe('historical Clover operator tests in merchant totals', () => {
  beforeEach(() => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    vi.stubEnv('FOODHUB_TIMEZONE', 'America/Toronto');
    vi.stubGlobal('__foodhubMem', undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('excludes exact tests from both periods, lost sales and sale exports while keeping operational history', async () => {
    const real = await mirror('Genuine', today, 25, false);
    const test = await mirror('AcceptedTest', today, 19.5, true);
    const cancelled = await mirror('CancelledTest', today, 19.5, true, 'cancelled');
    await mirror('PriorGenuine', yesterday, 18, false);
    await mirror('PriorTest', yesterday, 19.5, true);

    const [analytics, mix, transactions, items, options, summary, transitions, pulse] = await Promise.all([
      buildAnalytics(range, asOf), buildSalesMix(range, asOf),
      buildReport('order_transactions', range), buildReport('item_wise', range), buildReport('option_wise', range),
      buildReport('items_summary', range), buildReport('order_status_transitions', range),
      buildPulse({ now: Date.parse('2026-10-06T18:00:00.000Z') }),
    ]);
    expect(analytics.kpis).toMatchObject({
      orders: { value: 1, previous: 1 }, sales: { value: 25, previous: 18 }, lostOrders: { value: 0, previous: 0 },
    });
    expect(analytics.daily[0]).toMatchObject({ orders: 1, sales: 25, prevOrders: 1, prevSales: 18 });
    expect(mix.totals).toMatchObject({ orders: 1, sales: 23, prevOrders: 1, prevSales: 16, lostOrders: 0, lostSales: 0 });
    expect(pulse.orders).toMatchObject({ today: 1, sales: 25, cancelled: 0 });
    expect(mix.items).toMatchObject([{ name: 'Poutine', qty: 1, prevQty: 1, lostQty: 0 }]);
    for (const table of [transactions, items, options]) expect(table.rows.map((row) => row[0])).toEqual([real]);
    expect(summary.rows).toHaveLength(1);
    expect(summary.rows[0]).toContain('Poutine');
    expect(transitions.rows.map((row) => row[0])).toEqual(expect.arrayContaining([real, test, cancelled]));
    expect((await getRepo().getOrder(test))?.status).toBe('completed');
    expect((await getRepo().getOrder(cancelled))?.status).toBe('cancelled');
  });

  it('excludes the test from expected payouts and leaves imported statement totals and unknown orders intact', async () => {
    await getRepo().upsertStore({
      channel: 'uber_eats', channelStoreId: 'fixture-store', brandName: 'Fixture brand', locationCode: 'NDG_MAIN',
      autoAccept: false, online: true, pausedUntil: null, meta: {},
    });
    await mirror('Genuine', today, 25, false);
    await mirror('AcceptedTest', today, 19.5, true);
    const line = (id: string, orderRef: string, net: number, storeRef: string | null = null): PayoutLine => ({
      id, importId: 'fixture-import', channel: 'uber_eats', orderRef, orderRef2: null, storeRef,
      orderDate: '2026-10-06', payoutDate: '2026-10-06', payoutRef: 'fixture-payout', kind: 'order',
      description: '', sales: net, tax: 0, commission: 0, commissionTax: 0, promotions: 0, adjustments: 0, otherFees: 0, net,
      hasBreakdown: true, row: 1,
    });
    const lines = [line('known', 'TEST-ABCD', 17, 'fixture-store'), line('unknown', 'genuinely-unknown', 6)];
    await getRepo().putDocs(COL.lines, lines.map((data) => ({ id: data.id, key: data.channel, at: today, data })));

    const result = await reconcile({ ...range, channels: ['uber_eats'], now: asOf });
    expect(result.orders).toMatchObject([{ ref: 'clover-Genuine', total: 25, actual: 17 }]);
    expect(result.channels).toMatchObject([{ orders: 1, sales: 25, paid: 17, unknownOrders: 1 }]);
    expect(result.unmatched).toMatchObject([{ ref: 'genuinely-unknown', net: 6 }]);
    expect(await payoutBatches(range)).toMatchObject([{ net: 23 }]);
  });

  it('excludes test orders from anonymous customer totals and kitchen quality denominators', async () => {
    await mirror('Genuine', today, 25, false);
    await mirror('AcceptedTest', today, 19.5, true);
    await mirror('CancelledTest', today, 19.5, true, 'cancelled');

    const [customers, quality] = await Promise.all([buildCustomerInsights(range), buildOpsQuality(range, asOf)]);
    expect.soft(customers.totals).toMatchObject({ orders: 1, sales: 25, unidentifiedOrders: 1, unidentifiedSales: 25 });
    expect.soft(quality.overall.missingIncorrect).toMatchObject({ numerator: 0, denominator: 1 });
    expect.soft(quality.overall.avoidableCancel).toMatchObject({ numerator: 0, denominator: 1 });
  });

  it('requires three genuine recent orders before a brand trends in the public directory', async () => {
    const brand = DIRECTORY_SEED.brands.find((entry) => entry.foodhubBrandNames.length)!;
    const brandName = brand.foodhubBrandNames[0];
    const now = Date.parse('2026-10-06T18:00:00.000Z');
    await mirror('GenuineOne', today, 25, false, 'completed', brandName);
    await mirror('GenuineTwo', today, 25, false, 'completed', brandName);
    await mirror('AcceptedTest', today, 19.5, true, 'completed', brandName);
    resetPublicDirectoryCache();
    try {
      expect((await getPublicDirectory(now)).trending).not.toContain(brand.id);
      await mirror('GenuineThree', today, 25, false, 'completed', brandName);
      resetPublicDirectoryCache();
      expect((await getPublicDirectory(now)).trending).toContain(brand.id);
    } finally {
      resetPublicDirectoryCache();
    }
  });

  it('excludes exact Clover payment references and linked refunds without hiding genuine or unidentified refunds', async () => {
    vi.stubEnv('CLOVER_BASE_URL', 'https://clover-fixture.invalid');
    vi.stubEnv('CLOVER_MERCHANT_ID', 'fixture-clover');
    vi.stubEnv('CLOVER_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('CLOVER_MERCHANT_TOKENS', '{}');
    const payments = [
      { id: 'operator-payment', order: { id: 'shared-order' }, amount: 1950, taxAmount: 200, externalPaymentId: 'foodhub-test-TEST-ABCD' },
      { id: 'genuine-payment', order: { id: 'shared-order' }, amount: 3000, taxAmount: 300 },
      { id: 'near-miss', amount: 2000, taxAmount: 200, externalPaymentId: 'foodhub-test-genuine-checkout' },
    ];
    const refunds = [
      { amount: 1950, payment: { id: 'operator-payment' } },
      { amount: 1950, payment: { externalPaymentId: 'foodhub-test-TEST-ABC0' } },
      { amount: 700, orderRef: { id: 'shared-order' }, payment: { id: 'genuine-payment' } },
      { amount: 100 },
    ];
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = new URL(input);
      expect(url.origin).toBe('https://clover-fixture.invalid');
      return Response.json({ elements: url.pathname.endsWith('/payments') ? payments : refunds });
    }));

    expect(await cloverSalesSince('fixture-clover', Date.parse(range.from))).toMatchObject({
      ok: true, gross: 50, tax: 5, refunds: 8, net: 42, payments: 2,
    });
  });
});
