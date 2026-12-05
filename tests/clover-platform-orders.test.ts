// Delivery orders created in Clover by Clover's own platform integrations (Clover ↔ DoorDash…) — read-only in Food Hub.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as ordersList } from '../app/api/foodhub/orders/route';
import { detectPlatform, importCloverPlatformOrders, platformFromLabel } from '../lib/foodhub/pos/clover-platform-orders';
import { buildCloverOrderCart } from '../lib/foodhub/pos/clover-order';
import { CLOVER_OPERATOR_TEST_NOTE, CLOVER_OPERATOR_TEST_PAYMENT_PREFIX, isStoredCloverOperatorTest } from '../lib/foodhub/pos/clover-test-markers';
import { testOrder } from '../lib/foodhub/pos/clover-test-order';
import * as mev from '../lib/foodhub/mev/hooks';
import { lastOrderTimes } from '../lib/foodhub/order-retry';
import { allowedActions } from '../lib/foodhub/pipeline';
import { settleInClover } from '../lib/foodhub/clover-settle';
import { getRepo } from '../lib/foodhub/repo';
import { ownerSessionVersion, SESSION_COOKIE, signSession } from '../lib/foodhub/session';

const MID = 'TESTMERCH0002'; // made-up merchant ID (public repository)
const realFetch = globalThis.fetch;
let cloverOrders: any[] = [];
let calls: string[] = [];

function mockClover() {
  globalThis.fetch = vi.fn(async (input: any) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    const json = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname.endsWith('/order_types')) return json({ elements: [{ id: 'OT-DD', label: 'DoorDash' }, { id: 'OT-HERE', label: 'Sur place' }] });
    if (url.pathname.endsWith('/tenders')) return json({ elements: [{ id: 'T-CASH', label: 'Cash' }, { id: 'T-UBER', label: 'Uber Eats' }] });
    if (url.pathname.endsWith('/payments')) return json({ elements: [] });
    if (url.pathname.endsWith('/orders')) {
      const filters = url.searchParams.getAll('filter');
      const since = Number(filters.find(v => v.startsWith('createdTime>='))?.slice(13));
      const until = Number(filters.find(v => v.startsWith('createdTime<'))?.slice(12));
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const rows = cloverOrders.filter(o => o.createdTime >= since && o.createdTime < until).sort((a, b) => a.createdTime - b.createdTime);
      return json({ elements: rows.slice(offset, offset + Number(url.searchParams.get('limit'))) });
    }
    return new Response('{}', { status: 404 });
  }) as any;
}

const min = 60_000;
function cloverOrder(id: string, createdTime: number, extra: Record<string, unknown> = {}) {
  return {
    id, createdTime, title: `DoorDash #${id}`, total: 2499, currency: 'CAD', state: 'locked',
    lineItems: { elements: [{ id: `${id}-L1`, name: 'Poulet Grillé', price: 1599, item: { id: 'clv-item-1' }, modifications: { elements: [{ name: 'Piri-piri', amount: 100 }] } }, { id: `${id}-L2`, name: 'Frites', price: 499 }] },
    payments: { elements: [{ id: `${id}-P`, amount: 2499, taxAmount: 301, tipAmount: 0, tender: { id: 'T-OTHER' } }] },
    customers: { elements: [{ firstName: 'Ana', lastName: 'B.' }] },
    ...extra,
  };
}

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  (globalThis as any).__foodhubMem = undefined;
  process.env.CLOVER_BASE_URL = 'https://api.clover.com';
  process.env.CLOVER_MERCHANT_ID = MID;
  process.env.CLOVER_ACCESS_TOKEN = 'ENV-TOKEN';
  delete process.env.FOODHUB_CLOVER_PLATFORM_ORDERS;
  cloverOrders = []; calls = [];
  mockClover();
});
afterEach(() => { globalThis.fetch = realFetch; });

describe('platform orders received through Clover', () => {
  it('leaves paid and unpaid Food Hub operator tests out of order intake', async () => {
    const now = Date.now();
    const at = now - 10 * min;
    const test = testOrder(new Date(at));
    const cart = buildCloverOrderCart(test).body.orderCart;
    const bookkeeping = vi.spyOn(mev, 'mevOnOrderChange').mockResolvedValue(undefined);
    cloverOrders = [
      cloverOrder('CLOVER-UNPAID-TEST', at, { title: cart.title, note: cart.note, payments: { elements: [] }, orderType: { label: 'Uber Eats' } }),
      cloverOrder('CLOVER-PAID-TEST', at, { title: cart.title, payments: { elements: [
        { amount: 2499, tender: { id: 'T-UBER' }, externalPaymentId: `${CLOVER_OPERATOR_TEST_PAYMENT_PREFIX}${test.displayId}` },
      ] } }),
      cloverOrder('CLOVER-TEST-TITLE-STRIPPED', at, { title: null, note: cart.note, payments: { elements: [
        { amount: 2499, tender: { id: 'T-UBER' }, externalPaymentId: `${CLOVER_OPERATOR_TEST_PAYMENT_PREFIX}${test.displayId}` },
      ] } }),
    ];
    try {
      expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 0, posOrderIds: [] });
      expect(await getRepo().listOrders()).toEqual([]);
      expect(await lastOrderTimes()).toEqual({});
      expect(bookkeeping).not.toHaveBeenCalled();
    } finally {
      bookkeeping.mockRestore();
    }
  });

  it('keeps an ordinary Uber receipt with the same test-shaped title and a different note', async () => {
    const now = Date.now();
    const at = now - 10 * min;
    const cart = buildCloverOrderCart(testOrder(new Date(at))).body.orderCart;
    cloverOrders = [
      cloverOrder('CLOVER-OPERATOR-TEST', at, { title: cart.title, note: cart.note }),
      cloverOrder('CLOVER-UBER-RECEIPT', at, { title: cart.title, note: 'Leave the order at the door.', payments: { elements: [
        { amount: 2499, tender: { id: 'T-UBER' }, externalPaymentId: 'foodhub-test-customer-checkout' },
      ] } }),
    ];
    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 1, posOrderIds: ['CLOVER-UBER-RECEIPT'] });
    expect(await getRepo().findOrder('uber_eats', 'clover-CLOVER-UBER-RECEIPT')).toMatchObject({ viaPos: 'clover' });
    expect(await getRepo().findOrder('uber_eats', 'clover-CLOVER-OPERATOR-TEST')).toBeNull();
    expect(await lastOrderTimes()).toEqual({ uber_eats: new Date(at).toISOString() });
  });

  it('keeps Uber receipts that contradict their reserved-looking payment references', async () => {
    const now = Date.now();
    const at = now - 10 * min;
    const markedPayment = { elements: [{ amount: 2499, tender: { id: 'T-UBER' }, externalPaymentId: 'foodhub-test-TEST-ABCD' }] };
    cloverOrders = [
      cloverOrder('CLOVER-DIFFERENT-REF', at, { title: 'Uber Eats #TEST-ABC0', note: CLOVER_OPERATOR_TEST_NOTE, payments: markedPayment }),
      cloverOrder('CLOVER-WRONG-TITLE', at, { title: 'Uber Eats #REAL-123', note: CLOVER_OPERATOR_TEST_NOTE, payments: markedPayment }),
      cloverOrder('CLOVER-UNCORROBORATED', at, { title: null, payments: markedPayment }),
    ];
    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({
      imported: 3, posOrderIds: ['CLOVER-DIFFERENT-REF', 'CLOVER-WRONG-TITLE', 'CLOVER-UNCORROBORATED'],
    });
    const stored = await getRepo().findOrder('uber_eats', 'clover-CLOVER-DIFFERENT-REF');
    expect(stored).toMatchObject({ raw: { cloverOperatorTest: false } });
    expect(stored && isStoredCloverOperatorTest(stored)).toBe(false);

    vi.stubEnv('DASHBOARD_PASSWORD', 'clover-order-list-fixture-only');
    try {
      const cookie = await signSession({
        u: 'owner', n: 'Owner', r: 'owner', l: [], exp: Math.floor(now / 1000) + 60, b: true, v: ownerSessionVersion(),
      });
      const response = await ordersList(new Request('https://hub.example.test/api/foodhub/orders', {
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      }), undefined);
      expect(response.status).toBe(200);
      const { orders } = await response.json();
      expect(orders).toHaveLength(3);
      const projected = orders.find((order: { id: string }) => order.id === stored?.id);
      expect(projected).not.toHaveProperty('raw');
      expect(projected).toMatchObject({ cloverOperatorTest: false });
      expect(isStoredCloverOperatorTest(projected)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('identifies only corroborated historic tests in both complete and sanitized order data', () => {
    const sanitized = {
      viaPos: 'clover', channel: 'uber_eats', marketplace: 'uber_eats',
      externalOrderId: 'clover-CLOVER-OPERATOR-TEST', displayId: 'TEST-ABCD',
      notes: `LIVRAISON / DELIVERY | ${CLOVER_OPERATOR_TEST_NOTE} | Free-text line`,
    } as const;
    expect(isStoredCloverOperatorTest(sanitized)).toBe(true);
    expect(isStoredCloverOperatorTest({ ...sanitized, viaPos: undefined, cloverOperatorTest: true })).toBe(false);
    expect(isStoredCloverOperatorTest({ ...sanitized, cloverOperatorTest: false })).toBe(false);
    expect(isStoredCloverOperatorTest({ ...sanitized, externalOrderId: 'direct-TEST-ABCD' })).toBe(false);
    expect(isStoredCloverOperatorTest({ ...sanitized, notes: `Quoted request: ${CLOVER_OPERATOR_TEST_NOTE}` })).toBe(false);
    expect(isStoredCloverOperatorTest({ ...sanitized, raw: { title: 'Uber Eats #TEST-ABC0' } })).toBe(false);
    expect(isStoredCloverOperatorTest({ ...sanitized, notes: undefined, raw: {
      title: 'Uber Eats #TEST-ABCD', payments: { elements: [{ externalPaymentId: 'foodhub-test-TEST-ABCD' }] },
    } })).toBe(true);
    expect(isStoredCloverOperatorTest({ ...sanitized, notes: undefined, raw: {
      title: 'Uber Eats #TEST-ABCD', payments: { elements: [{ externalPaymentId: 'foodhub-test-TEST-ABC0' }] },
    } })).toBe(false);
    expect(isStoredCloverOperatorTest({ ...sanitized, raw: {
      title: 'Uber Eats #TEST-ABCD', payments: { elements: [{ externalPaymentId: 'foodhub-test-TEST-ABC0' }] },
    } })).toBe(false);
  });

  it('recognises the platform from an order type, a tender, a title or a note', () => {
    expect(platformFromLabel('DoorDash')).toBe('doordash');
    expect(platformFromLabel('UBER EATS')).toBe('uber_eats');
    expect(platformFromLabel('SkipTheDishes')).toBe('skip');
    expect(platformFromLabel('Too Good To Go')).toBe('tgtg');
    expect(platformFromLabel('Sur place')).toBeNull();
    const types = new Map([['OT-DD', 'DoorDash']]);
    const tenders = new Map([['T-UBER', 'Uber Eats']]);
    expect(detectPlatform({ orderType: { id: 'OT-DD' } }, types, tenders)).toBe('doordash');
    expect(detectPlatform({ payments: { elements: [{ tender: { id: 'T-UBER' } }] } }, types, tenders)).toBe('uber_eats');
    expect(detectPlatform({ title: 'Table 4' }, types, tenders)).toBeNull();
    // free text at the register only counts with the full platform name (go-live audit)
    expect(detectPlatform({ title: 'Table 4', note: 'skip the pickles' }, types, tenders)).toBeNull();
    expect(detectPlatform({ title: 'Uber' }, types, tenders)).toBeNull();
    expect(detectPlatform({ title: 'SkipTheDishes #4471' }, types, tenders)).toBe('skip');
    expect(detectPlatform({ note: 'Uber Eats order 9F3K2' }, types, tenders)).toBe('uber_eats');
  });

  it('adds the DoorDash order read-only (via Clover), skips in-store and Food Hub orders, never twice', async () => {
    const now = Date.now();
    cloverOrders = [
      cloverOrder('DDNATIVE1', now - 10 * min, { orderType: { id: 'OT-DD' } }),
      cloverOrder('INSTORE1', now - 9 * min, { title: 'Table 4', orderType: { id: 'OT-HERE' }, payments: { elements: [{ amount: 1500, tender: { id: 'T-CASH' } }] } }),
      cloverOrder('FOODHUB1', now - 8 * min, { orderType: { id: 'OT-DD' } }),
      cloverOrder('TOONEW', now - 30_000, { orderType: { id: 'OT-DD' } }),
    ];
    const r = await importCloverPlatformOrders(MID, { now, knownPosOrderIds: new Set(['FOODHUB1']) });
    expect(r.error).toBeUndefined();
    expect(r.imported).toBe(1);
    expect(r.posOrderIds).toEqual(['DDNATIVE1']);
    const o = await getRepo().findOrder('doordash', 'clover-DDNATIVE1');
    expect(o?.viaPos).toBe('clover');
    expect(o?.status).toBe('accepted');
    expect(o?.posOrderId).toBe('DDNATIVE1');
    expect(o?.displayId).toBe('DDNATIVE1');
    expect(o?.customerName).toBe('Ana B.');
    expect(o?.total).toBe(24.99);
    expect(o?.tax).toBe(3.01);
    expect(o?.lines[0]).toMatchObject({ name: 'Poulet Grillé', posItemRef: 'clv-item-1', unitPrice: 15.99, total: 16.99 });
    expect(o?.timeline?.seenAt).toBeTruthy(); // no new-order pop-up: Clover already printed it

    // next run: the too-new order is now old enough; nothing is added twice
    const r2 = await importCloverPlatformOrders(MID, { now: now + 3 * min, knownPosOrderIds: new Set(['FOODHUB1', 'DDNATIVE1']) });
    expect(r2.posOrderIds).toEqual(['TOONEW']);
    const r3 = await importCloverPlatformOrders(MID, { now: now + 6 * min });
    expect(r3.imported).toBe(0);
  });

  it('never reads back an order Food Hub created itself, even when its Clover id was not saved', async () => {
    const now = Date.now();
    await getRepo().insertOrderIfNew({ channel: 'doordash', marketplace: 'doordash', externalOrderId: 'dd-real-1', displayId: 'A1B2C3', channelStoreId: 'dd-store', fulfillment: 'delivery', placedAt: new Date(now - 20 * min).toISOString(), currency: 'CAD', subtotal: 10, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 10, lines: [], raw: {} });
    cloverOrders = [cloverOrder('ORPHAN1', now - 10 * min, { title: 'DoorDash #A1B2C3', orderType: { id: 'OT-DD' } })];
    expect((await importCloverPlatformOrders(MID, { now })).imported).toBe(0);
  });

  it('only lets the kitchen move it on its own screen and never records a Clover payment', async () => {
    const now = Date.now();
    cloverOrders = [cloverOrder('DDNATIVE2', now - 10 * min, { orderType: { id: 'OT-DD' } })];
    await importCloverPlatformOrders(MID, { now });
    const o = (await getRepo().findOrder('doordash', 'clover-DDNATIVE2'))!;
    expect(allowedActions(o)).toEqual(['ready', 'complete', 'print']);
    calls = [];
    const done = await getRepo().updateOrder(o.id, { status: 'completed' });
    expect(await settleInClover(done)).toEqual(done);
    expect(calls).toEqual([]);
  });

  it('old orders arrive as completed, and FOODHUB_CLOVER_PLATFORM_ORDERS=off turns it off', async () => {
    const now = Date.now();
    cloverOrders = [cloverOrder('OLD1', now - 5 * 60 * min, { orderType: { id: 'OT-DD' } })];
    process.env.FOODHUB_CLOVER_PLATFORM_ORDERS = 'off';
    expect((await importCloverPlatformOrders(MID, { now })).imported).toBe(0);
    delete process.env.FOODHUB_CLOVER_PLATFORM_ORDERS;
    await importCloverPlatformOrders(MID, { now });
    expect((await getRepo().findOrder('doordash', 'clover-OLD1'))?.status).toBe('completed');
  });

  it('many brands on one Clover: the brand comes from the order when it names one, otherwise it stays unknown (never guessed)', async () => {
    const now = Date.now();
    const repo = getRepo();
    for (const [brand, loc, id] of [['Po Poulet', 'NDG_6284', 'dd-pp'], ['Pi Pita', 'NDG_6284', 'dd-pita'], ['OOeuf', 'HOCHELAGA', 'dd-oeuf']] as const) {
      await repo.upsertStore({ channel: 'doordash', channelStoreId: id, brandName: brand, locationCode: loc, cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    }
    cloverOrders = [
      cloverOrder('NAMED1', now - 5 * min, { orderType: { id: 'OT-DD' }, note: 'DoorDash — Pi Pita (NDG)' }),
      cloverOrder('ANON1', now - 5 * min, { orderType: { id: 'OT-DD' } }),
    ];
    await importCloverPlatformOrders(MID, { now });
    expect(await repo.findOrder('doordash', 'clover-NAMED1')).toMatchObject({ brandName: 'Pi Pita', locationCode: 'NDG_6284' });
    const anon = await repo.findOrder('doordash', 'clover-ANON1');
    expect(anon?.brandName).toBeUndefined();
    expect(anon?.locationCode).toBeUndefined();
  });
});

describe('platforms linked to Clover directly (FOODHUB_VIA_CLOVER)', async () => {
  const { getAdapter } = await import('../lib/foodhub/adapters');
  it('shows DoorDash as linked through Clover and refuses platform actions without pretending they were done', async () => {
    process.env.FOODHUB_VIA_CLOVER = 'doordash';
    try {
      const dd = getAdapter('doordash');
      const r = dd.readiness();
      expect(r).toMatchObject({ configured: true, canSend: false, viaClover: true, missing: [] });
      expect(r.noteFr).toMatch(/Relié par Clover/);
      const store = { id: 's1', channel: 'doordash', channelStoreId: 'dd-1', brandName: 'Po Poulet', locationCode: 'NDG_MAIN', autoAccept: true, online: true, meta: {} } as any;
      const res = await dd.setStoreOnline(store, false);
      expect(res.ok).toBe(false);
      expect(res.status).toBe('blocked');
      expect(res.message).toMatch(/linked through Clover/);
      expect(getAdapter('uber_eats').readiness().viaClover).toBeUndefined();
    } finally {
      delete process.env.FOODHUB_VIA_CLOVER;
    }
    expect(getAdapter('doordash').readiness().viaClover).toBeUndefined();
  });
});
