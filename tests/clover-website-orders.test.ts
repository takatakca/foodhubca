// Website orders taken by Clover Online Ordering, mirrored on the Food Hub kitchen screen. Clover is the source of truth.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyCloverState, classifyCloverOrder, cloverOnlineBlockedReason, handleCloverOrderEvents, importCloverWebsiteOrders, isCloverOnlineOrderType,
  isFoodHubTitle, isSiteWebMarked, listOpenWebsiteOrders, readCloverOrderState, runWebsiteOrderAction, upsertCloverOnlineOrder, websiteOrderDocId,
} from '../lib/foodhub/pos/clover-website-orders';
import { getDirectOrder, listDirectOrders } from '../lib/foodhub/delivery/store';
import { runDirectAction } from '../lib/foodhub/delivery/orders';
import { createDirectOrderInClover } from '../lib/foodhub/delivery/clover-direct';
import { isOwnDeliveryOrder } from '../lib/foodhub/delivery/clover-source';
import { getRepo } from '../lib/foodhub/repo';

const MID = 'TESTMERCH0003'; // made-up merchant ID (public repository)
const realFetch = globalThis.fetch;
const min = 60_000;
const actor = { username: 'cook', name: 'Cook', source: 'dashboard' as const };
let cloverOrders: any[] = [];
let calls: Array<{ method: string; path: string }> = [];
let mockOrderRead: ((url: URL, signal?: AbortSignal | null) => Response | undefined) | undefined;
let orderLists: URL[] = [];

function orderRange(url: URL): { start: number; end: number } {
  const filters = url.searchParams.getAll('filter');
  return {
    start: Number(filters.find((filter) => filter.startsWith('createdTime>='))?.slice('createdTime>='.length) ?? 0),
    end: Number(filters.find((filter) => filter.startsWith('createdTime<'))?.slice('createdTime<'.length) ?? Infinity),
  };
}

function orderListQueries() {
  return orderLists.splice(0).map((url) => ({
    ...orderRange(url), limit: Number(url.searchParams.get('limit')),
    offset: url.searchParams.get('offset'), orderBy: url.searchParams.get('orderBy'),
  }));
}

const ORDER_TYPES = [{ id: 'OT-OLP', label: 'Online Order Pick Up' }, { id: 'OT-OLD', label: 'Online Order Delivery' }, { id: 'OT-DINE', label: 'Dine In' }, { id: 'OT-DD', label: 'DoorDash' }];

function mockClover() {
  globalThis.fetch = vi.fn(async (input: any, init?: any) => {
    const url = new URL(String(input));
    const method = String(init?.method || 'GET').toUpperCase();
    calls.push({ method, path: url.pathname });
    if (method === 'GET' && url.pathname.endsWith('/orders')) orderLists.push(url);
    const override = method === 'GET' ? mockOrderRead?.(url, init?.signal) : undefined;
    if (override) return override;
    const json = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname.endsWith('/order_types')) return json({ elements: ORDER_TYPES });
    if (url.pathname.endsWith('/tenders')) return json({ elements: [{ id: 'T-CARD', label: 'Credit Card' }, { id: 'T-DD', label: 'DoorDash' }] });
    if (url.pathname.endsWith('/orders')) {
      const { start, end } = orderRange(url);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      return json({ elements: cloverOrders.filter((order) => order.createdTime >= start && order.createdTime < end).slice(offset, offset + limit) });
    }
    const one = url.pathname.match(/\/orders\/([^/]+)$/);
    if (one && method === 'GET') { const o = cloverOrders.find((x) => x.id === one[1]); return o ? json(o) : json({ message: 'Not Found' }, 404); }
    return json({}, 404);
  }) as any;
}

function webOrder(id: string, createdTime: number, extra: Record<string, unknown> = {}) {
  return {
    id, createdTime, title: '', total: 2299, currency: 'CAD', state: 'locked', paymentState: 'PAID', orderType: { id: 'OT-OLP' },
    lineItems: { elements: [
      { id: `${id}-L1`, name: 'Pizza Pepperoni', price: 1599, item: { id: 'clv-pizza' }, printed: true, modifications: { elements: [{ name: 'Extra fromage', amount: 200 }] } },
      { id: `${id}-L2`, name: 'Coke', price: 300, printed: true, note: 'allergie arachides' },
    ] },
    payments: { elements: [{ id: `${id}-P`, amount: 2299, taxAmount: 300, tipAmount: 0, result: 'SUCCESS', tender: { id: 'T-CARD' } }] },
    customers: { elements: [{ firstName: 'Léa', lastName: 'Tremblay' }] },
    ...extra,
  };
}

const posts = () => calls.filter((c) => c.method !== 'GET');

function deferredJson(signal: AbortSignal, fallback: unknown) {
  let finish: () => void = () => undefined;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      finish = () => {
        if (signal.aborted) return;
        controller.enqueue(new TextEncoder().encode(JSON.stringify(fallback)));
        controller.close();
      };
    },
  }));
  return { response, finish, signal };
}

beforeEach(async () => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  (globalThis as any).__foodhubMem = undefined;
  process.env.CLOVER_BASE_URL = 'https://api.clover.com';
  process.env.CLOVER_MERCHANT_ID = MID;
  process.env.CLOVER_ACCESS_TOKEN = 'ENV-TOKEN';
  for (const k of ['FOODHUB_CLOVER_WEBSITE_ORDERS', 'FOODHUB_CLOVER_WEBSITE_ORDER_TYPES', 'FOODHUB_CLOVER_WEBSITE_LOCATION', 'FOODHUB_CLOVER_WEBSITE_BRAND', 'FOODHUB_CLOVER_WEBSITE_CLOSE_MIN']) delete process.env[k];
  cloverOrders = []; calls = []; orderLists = []; mockOrderRead = undefined;
  mockClover();
  // One kitchen uses this Clover: website orders go there.
  await getRepo().upsertStore({ channel: 'doordash', channelStoreId: 'dd-ppp', brandName: 'PPP Pizzeria', locationCode: 'NDG_6284', cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
});
afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs(); });

describe('recognising a website order in Clover', () => {
  const types = new Map(ORDER_TYPES.map((t) => [t.id, t.label]));
  const tenders = new Map([['T-CARD', 'Credit Card'], ['T-DD', 'DoorDash']]);
  const kind = (co: any, known?: Set<string>) => classifyCloverOrder(co, { orderTypes: types, tenders, known });

  it('a Clover online-ordering order type is a website order; platforms, Food Hub tickets and in-store orders are not', () => {
    expect(kind({ id: 'A', orderType: { id: 'OT-OLP' } })).toBe('website');
    expect(kind({ id: 'A', orderType: { id: 'OT-OLD' } })).toBe('website');
    expect(kind({ id: 'A', orderType: { id: 'OT-DINE' } })).toBe('other');
    expect(kind({ id: 'A' })).toBe('other');
    expect(kind({ id: 'A', orderType: { id: 'OT-DD' } })).toBe('platform');
    // Food Hub's own tickets use the same "Online Order Pick Up" type: recognised by title or by their known Clover id.
    expect(kind({ id: 'A', title: 'DoorDash #P41', orderType: { id: 'OT-OLP' } })).toBe('foodhub');
    expect(kind({ id: 'A', title: 'CANCELLED — Uber Eats #9F3K2', orderType: { id: 'OT-OLP' } })).toBe('foodhub');
    expect(kind({ id: 'A', title: '🌐 W-1043 · Po Poulet', orderType: { id: 'OT-OLP' } })).toBe('foodhub');
    expect(kind({ id: 'FH1', title: '', orderType: { id: 'OT-OLP' } }, new Set(['FH1']))).toBe('foodhub');
    // A delivery platform paid through Clover with an online type is still that platform's order.
    expect(kind({ id: 'A', orderType: { id: 'OT-OLP' }, payments: { elements: [{ tender: { id: 'T-DD' } }] } })).toBe('platform');
    expect(isFoodHubTitle('Léa T.')).toBe(false);
  });

  it('a brand website paying with Clover Hosted Checkout marks its order "Site web" (no online order type needed)', () => {
    expect(kind({ id: 'A', title: '🌐 Site web · PPP-AB12C · Marie' })).toBe('website');
    expect(kind({ id: 'A', title: '', note: 'SITE WEB pppmtl.com | POUR EMPORTER / PICKUP | PAYÉ EN LIGNE / PAID ONLINE (Clover)' })).toBe('website');
    expect(kind({ id: 'A', title: 'Website order', orderType: { id: 'OT-DINE' } })).toBe('website');
    expect(isSiteWebMarked({ title: 'Table 4 — site visit' })).toBe(false);
    // Food Hub's own website tickets and platform orders keep their kind.
    expect(kind({ id: 'A', title: '🌐 W-1043 · PPP Pizzeria' })).toBe('foodhub');
    expect(kind({ id: 'A', title: '🌐 Site web · PPP-AB12C', payments: { elements: [{ tender: { id: 'T-DD' } }] } })).toBe('platform');
    expect(kind({ id: 'FH1', title: '🌐 Site web · PPP-AB12C' }, new Set(['FH1']))).toBe('foodhub');
    process.env.FOODHUB_CLOVER_WEBSITE_ORDERS = 'off';
    expect(kind({ id: 'A', title: '🌐 Site web · PPP-AB12C · Marie' })).toBe('other');
  });

  it('FOODHUB_CLOVER_WEBSITE_ORDER_TYPES pins the types; =off turns the whole thing off', () => {
    process.env.FOODHUB_CLOVER_WEBSITE_ORDER_TYPES = 'Dine In';
    expect(isCloverOnlineOrderType({ orderType: { id: 'OT-DINE' } }, types)).toBe(true);
    expect(isCloverOnlineOrderType({ orderType: { id: 'OT-OLP' } }, types)).toBe(false);
    process.env.FOODHUB_CLOVER_WEBSITE_ORDER_TYPES = 'ot-olp';
    expect(isCloverOnlineOrderType({ orderType: { id: 'OT-OLP' } }, types)).toBe(true);
    delete process.env.FOODHUB_CLOVER_WEBSITE_ORDER_TYPES;
    process.env.FOODHUB_CLOVER_WEBSITE_ORDERS = 'off';
    expect(kind({ id: 'A', orderType: { id: 'OT-OLP' } })).toBe('other');
  });

  it('the own-delivery reader leaves Clover online "Delivery" orders to the website mirror (never imported twice)', () => {
    expect(isOwnDeliveryOrder({ orderType: { id: 'OT-OLD' } }, types)).toBe(false);
    expect(isOwnDeliveryOrder({ orderType: { id: 'X' } }, new Map([['X', 'Livraison']]))).toBe(true);
    process.env.FOODHUB_CLOVER_WEBSITE_ORDERS = 'off';
    expect(isOwnDeliveryOrder({ orderType: { id: 'OT-OLD' } }, types)).toBe(true);
  });
});

describe('what Clover says about the order', () => {
  it('reads deleted, refunded, voided, partly refunded, paid and printed — never a "ready" Clover does not have', () => {
    expect(readCloverOrderState(null)).toMatchObject({ gone: true });
    expect(readCloverOrderState({ deleted: true })).toMatchObject({ gone: true });
    expect(readCloverOrderState({ total: 1000, paymentState: 'REFUNDED' })).toMatchObject({ refunded: true, paid: false, reason: 'Refunded in Clover' });
    expect(readCloverOrderState({ total: 1000, paymentState: 'CREDITED' })).toMatchObject({ refunded: true });
    expect(readCloverOrderState({ total: 1000, payments: { elements: [{ amount: 1000, result: 'VOIDED' }] } })).toMatchObject({ refunded: true, reason: 'Payment voided in Clover' });
    expect(readCloverOrderState({ total: 1000, paymentState: 'PARTIALLY_REFUNDED' })).toMatchObject({ refunded: false, partlyRefunded: true });
    expect(readCloverOrderState({ total: 1000, refunds: { elements: [{ amount: 1000 }] } })).toMatchObject({ refunded: true });
    const s = readCloverOrderState({ total: 1000, paymentState: 'PAID', lineItems: { elements: [{ printed: false }, { printed: true }] } });
    expect(s).toMatchObject({ gone: false, refunded: false, paid: true, printed: true });
    expect(Object.keys(s)).not.toContain('ready');
  });
});

describe('poller: Clover → Food Hub kitchen screen', () => {
  it('shows a website order once, as accepted in Clover, without ever writing to Clover', async () => {
    const now = Date.now();
    cloverOrders = [
      webOrder('WEB1', now - 2 * min),
      webOrder('INSTORE1', now - 2 * min, { orderType: { id: 'OT-DINE' } }),
      webOrder('DD1', now - 2 * min, { orderType: { id: 'OT-DD' }, title: 'DoorDash #A1' }),
      webOrder('FHTICKET', now - 2 * min, { title: 'Uber Eats #9F3K2' }),
      webOrder('TOOFRESH', now - 3_000),
    ];
    const r = await importCloverWebsiteOrders(MID, { now });
    expect(r.error).toBeUndefined();
    expect(r.imported).toBe(1);
    const o = (await getDirectOrder(websiteOrderDocId('WEB1')))!;
    expect(o).toMatchObject({
      source: 'clover_online', sourceRef: 'WEB1', posOrderId: 'WEB1', posMerchantId: MID, status: 'in_kitchen', payment: 'paid',
      brandName: 'PPP Pizzeria', locationCode: 'NDG_6284', fulfillment: 'pickup', total: 22.99, tax: 3, customer: { name: 'Léa T.' },
    });
    expect(o.number).toMatch(/^WEB-\d+$/);
    expect(o.posPrintedAt).toBeTruthy();
    expect(o.events.find((e) => e.type === 'clover_printed')?.message).toBe('Clover marked at least one kitchen item as printed.');
    const activity = (await getRepo().listActivity()).find((a) => a.action === 'clover_website_order');
    expect(activity?.summary).toContain('Clover marked at least one kitchen item as printed.');
    expect(o.lines[0]).toMatchObject({ name: 'Pizza Pepperoni', posItemRef: 'clv-pizza', unitPrice: 15.99, total: 17.99 });
    expect(o.events[0].message).toMatch(/accepted in Clover/);
    // Read-only: no Clover order created, no print event, nothing written.
    expect(posts()).toEqual([]);
    // Next run: the fresh one is old enough now; nothing shown twice.
    const r2 = await importCloverWebsiteOrders(MID, { now: now + min });
    expect(r2.imported).toBe(1);
    expect((await importCloverWebsiteOrders(MID, { now: now + 2 * min })).imported).toBe(0);
    expect((await listDirectOrders()).filter((d) => d.sourceRef === 'WEB1')).toHaveLength(1);
    expect((await listOpenWebsiteOrders({ locationCodes: ['NDG_6284'], now: now + 2 * min })).map((d) => d.sourceRef)).toEqual(['WEB1', 'TOOFRESH']);
    expect(await listOpenWebsiteOrders({ locationCodes: ['HOCHELAGA'], now: now + 2 * min })).toEqual([]);
  });

  it.each([
    ['Clover Online Ordering', '', false],
    ['brand Hosted Checkout', '🌐 Site web · PPP-AB12C · Test', true],
  ])('records only kitchen item print markers when importing from %s', async (_source, title, refundedMarker) => {
    const now = Date.now();
    await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'sim-second-register', brandName: 'Test',
      locationCode: 'HOCHELAGA', cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    vi.stubEnv('CLOVER_PRINT_DEVICES', JSON.stringify({ [MID + '|NDG_6284']: 'register-a', [MID + '|HOCHELAGA']: 'register-b' }));
    vi.stubEnv('FOODHUB_CLOVER_WEBSITE_LOCATION', JSON.stringify({ [MID]: 'HOCHELAGA' }));
    const co = webOrder('PRINTREVIEW', now - 2 * min, { title });
    const [first, second] = co.lineItems.elements;
    Object.assign(first, { refunded: refundedMarker, printed: refundedMarker });
    second.printed = false;
    cloverOrders = [co];

    expect((await importCloverWebsiteOrders(MID, { now })).imported).toBe(1);
    const getOrder = () => getDirectOrder(websiteOrderDocId(co.id));
    const order = (await getOrder())!;
    expect(order).toMatchObject({ posOrderId: co.id, posMerchantId: MID, locationCode: 'HOCHELAGA', payment: 'paid' });
    expect(order.lines).toHaveLength(refundedMarker ? 1 : 2);
    expect(order.posPrintedAt).toBeUndefined();
    expect(order.events.map((e) => e.type)).not.toContain('clover_printed');
    expect(order.events.find((e) => e.type === 'received')?.message).not.toMatch(/print|KDS/i);
    const activity = (await getRepo().listActivity()).find((a) => a.action === 'clover_website_order');
    expect(activity?.locationCode).toBe('HOCHELAGA');
    expect(activity?.summary).not.toMatch(/print|KDS/i);

    second.printed = true;
    await importCloverWebsiteOrders(MID, { now: now + min });
    const later = (await getOrder())!;
    expect(later.posPrintedAt).toBeTruthy();
    expect(later.events.filter((e) => e.type === 'clover_printed').map((e) => e.message))
      .toEqual(['Clover marked at least one kitchen item as printed.']);
    await importCloverWebsiteOrders(MID, { now: now + 2 * min });
    const replay = (await getOrder())!;
    expect(replay.posPrintedAt).toBe(later.posPrintedAt);
    expect(replay.events.filter((e) => e.type === 'clover_printed')).toHaveLength(1);
    expect(posts()).toEqual([]);
  });

  it.each([
    { label: 'invalid JSON', body: '{' },
    { label: 'no elements array', body: '{"elements":null}' },
  ])('retains the cursor after an HTTP 200 order list with $label', async ({ body }) => {
    const now = Date.now();
    const cursorKey = `clover_website_orders_since:${MID}`;
    const cursor = now - 10 * min;
    const repo = getRepo();
    await repo.setKv(cursorKey, cursor);
    // This order is newer than the original cursor but older than the normal two-minute overlap.
    cloverOrders = [webOrder('LIST-RETRY', now - 4 * min)];
    mockOrderRead = (url) => url.pathname.endsWith('/orders') ? new Response(body, { status: 200 }) : undefined;

    const incomplete = await importCloverWebsiteOrders(MID, { now });
    expect(incomplete.imported).toBe(0);
    expect(await repo.getKv(cursorKey)).toBe(cursor);
    expect(incomplete.error).toBeTruthy();

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 15_000 })).toMatchObject({ imported: 1 });
    expect(await getDirectOrder(websiteOrderDocId('LIST-RETRY'))).toMatchObject({ status: 'in_kitchen' });
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 0 });
    expect(posts()).toEqual([]);
  });

  it.each([
    { mode: 'an existing watermark', saved: true },
    { mode: 'a first-ever scan', saved: false },
  ])('drains a bounded window behind 500 unrelated orders with $mode', async ({ saved }) => {
    const now = Date.now();
    const initial = saved ? now - 10 * min : null;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const ref = 'BEHIND-500';
    if (initial !== null) await getRepo().setKv(cursorKey, initial);
    cloverOrders = [
      ...Array.from({ length: 500 }, (_, i) => ({ id: `DINE-${i}`, createdTime: now - min - i, orderType: { id: 'OT-DINE' } })),
      webOrder(ref, now - 5 * min),
    ];

    let imported = 0;
    let completed = false;
    for (let run = 0; run < 30; run++) {
      const result = await importCloverWebsiteOrders(MID, { now: now + run * 30_000 });
      imported += result.imported;
      const requests = orderListQueries();
      expect(requests.length).toBeLessThanOrEqual(5);
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.every(({ start, end, limit, offset, orderBy }) =>
        start < end && Number.isFinite(end) && (limit === 100 || limit === 1000) && offset === null && orderBy === null)).toBe(true);
      expect(result.error).toBeUndefined();
      const cursor = await getRepo().getKv<number>(cursorKey);
      if (run === 0) expect(cursor).toBe(initial);
      if (cursor !== initial) {
        expect(cursor).toBe(now - 130_000);
        completed = true;
        break;
      }
    }
    expect(completed).toBe(true);
    expect(imported).toBe(1);
    expect(await getDirectOrder(websiteOrderDocId(ref))).toMatchObject({ status: 'in_kitchen' });
    expect((await importCloverWebsiteOrders(MID, { now: now + 31 * 30_000 })).imported).toBe(0);
    expect((await listDirectOrders()).map((order) => order.sourceRef)).toEqual([ref]);
    expect(posts()).toEqual([]);
  });

  it('retains the failed right subrange and resumes it after a valid left subrange', async () => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const leftAt = now - 8 * min;
    const rightAt = now - 3 * min;
    await getRepo().setKv(cursorKey, initial);
    cloverOrders = [
      ...Array.from({ length: 99 }, (_, i) => ({ id: `DINE-${i}`, createdTime: i < 50 ? leftAt : rightAt, orderType: { id: 'OT-DINE' } })),
      webOrder('SPLIT-LEFT', leftAt),
      webOrder('SPLIT-RIGHT', rightAt),
    ];
    let failedRange: ReturnType<typeof orderRange> | undefined;
    mockOrderRead = (url) => {
      if (!url.pathname.endsWith('/orders')) return undefined;
      const range = orderRange(url);
      if (range.start <= initial || rightAt < range.start || rightAt >= range.end) return undefined;
      failedRange = range;
      return new Response('{', { status: 200 });
    };

    const failed = await importCloverWebsiteOrders(MID, { now });
    expect(failed).toMatchObject({ imported: 1, error: expect.any(String) });
    expect(failedRange).toBeDefined();
    expect(await getRepo().getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId('SPLIT-LEFT'))).toMatchObject({ status: 'in_kitchen' });
    expect(await getDirectOrder(websiteOrderDocId('SPLIT-RIGHT'))).toBeNull();

    orderListQueries();
    mockOrderRead = undefined;
    const retry = await importCloverWebsiteOrders(MID, { now: now + 30_000 });
    expect(retry).toMatchObject({ imported: 1 });
    expect(retry.error).toBeUndefined();
    const resumed = orderListQueries();
    expect(resumed[0]).toMatchObject(failedRange!);
    expect(resumed.every(({ start, end }) => leftAt < start || leftAt >= end)).toBe(true);
    expect(await getRepo().getKv(cursorKey)).toBe(now - 130_000);
    expect((await listDirectOrders()).map((order) => order.sourceRef).sort()).toEqual(['SPLIT-LEFT', 'SPLIT-RIGHT']);
    expect(posts()).toEqual([]);
  });

  it('does not advance the cursor when another poll has checkpointed a still-incomplete scan', async () => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const scanKey = `clover_website_orders_scan:${MID}`;
    const leftAt = now - 8 * min;
    const rightAt = now - 3 * min;
    const left = webOrder('CAS-LEFT', leftAt);
    const right = webOrder('CAS-RIGHT', rightAt);
    const repo = getRepo();
    await repo.setKv(cursorKey, initial);
    cloverOrders = [left];

    const replace = repo.replaceKvIf.bind(repo);
    const interleaving = vi.spyOn(repo, 'replaceKvIf').mockImplementationOnce(async (key, expected, value) => {
      expect(key).toBe(scanKey);
      cloverOrders = [
        left, right,
        ...Array.from({ length: 99 }, (_, i) => ({ id: `CAS-DINE-${i}`, createdTime: i < 50 ? leftAt : rightAt, orderType: { id: 'OT-DINE' } })),
      ];
      mockOrderRead = (url) => {
        if (!url.pathname.endsWith('/orders')) return undefined;
        const range = orderRange(url);
        return range.start > initial && rightAt >= range.start && rightAt < range.end ? new Response('{') : undefined;
      };
      const competing = await importCloverWebsiteOrders(MID, { now });
      expect(competing).toMatchObject({ imported: 0, error: expect.any(String) });
      return replace(key, expected, value);
    });
    try {
      expect(await importCloverWebsiteOrders(MID, { now })).toMatchObject({ imported: 1, pending: true });
    } finally {
      interleaving.mockRestore();
    }
    expect(await repo.getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(right.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
    expect(await repo.getKv(cursorKey)).toBe(now - 130_000);
    expect((await listDirectOrders()).map((order) => order.sourceRef).sort()).toEqual([left.id, right.id]);
    expect(posts()).toEqual([]);
  });

  it('holds its cursor when the order type catalog fails and imports after a valid recatalogue', async () => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const order = webOrder('TYPE-CATALOG-RETRY', now - 4 * min);
    const readable = webOrder('INLINE-TYPE', now - 6 * min, { orderType: { id: 'OT-OLP', label: 'Online Order Pick Up' } });
    const repo = getRepo();
    await repo.setKv(cursorKey, initial);
    cloverOrders = [readable, order];
    mockOrderRead = (url) => url.pathname.endsWith('/order_types') ? Response.json({ message: 'Unavailable catalog' }, { status: 403 }) : undefined;

    expect(await importCloverWebsiteOrders(MID, { now })).toMatchObject({ imported: 1, error: expect.stringContaining('order_types') });
    expect(orderListQueries()).toHaveLength(1);
    expect(await repo.getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'in_kitchen' });
    expect((await listDirectOrders()).map((stored) => stored.sourceRef).sort()).toEqual([readable.id, order.id]);
    expect(posts()).toEqual([]);
  });

  it('imports explicit-label orders that follow one waiting for the order type catalog in the same range', async () => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const waiting = webOrder('TYPE-WAITS', now - 6 * min);
    const inline = webOrder('INLINE-LATER', now - 4 * min, { orderType: { id: 'OT-OLP', label: 'Online Order Pick Up' } });
    const repo = getRepo();
    await repo.setKv(cursorKey, initial);
    cloverOrders = [waiting, inline];
    mockOrderRead = (url) => url.pathname.endsWith('/order_types') ? Response.json({ message: 'Unavailable catalog' }, { status: 403 }) : undefined;

    expect(await importCloverWebsiteOrders(MID, { now })).toMatchObject({ imported: 1, error: expect.stringContaining('order_types') });
    expect(await repo.getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(waiting.id))).toBeNull();
    expect(await getDirectOrder(websiteOrderDocId(inline.id))).toMatchObject({ status: 'in_kitchen' });

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
    expect(await repo.getKv(cursorKey)).toBe(now - 130_000);
    expect((await listDirectOrders()).map((stored) => stored.sourceRef).sort()).toEqual([inline.id, waiting.id].sort());
    expect(posts()).toEqual([]);
  });

  it('treats a blank inline order type label as missing: catalog label when readable, deferred when not', async () => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const blank = webOrder('BLANK-TYPE-LABEL', now - 4 * min, { orderType: { id: 'OT-OLP', label: '  ' } });
    const repo = getRepo();
    await repo.setKv(cursorKey, initial);
    cloverOrders = [blank];
    mockOrderRead = (url) => url.pathname.endsWith('/order_types') ? Response.json({ message: 'Unavailable catalog' }, { status: 403 }) : undefined;

    expect(await importCloverWebsiteOrders(MID, { now })).toMatchObject({ imported: 0, error: expect.stringContaining('order_types') });
    expect(await repo.getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(blank.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
    expect(await getDirectOrder(websiteOrderDocId(blank.id))).toMatchObject({ status: 'in_kitchen' });
    expect(posts()).toEqual([]);
  });

  it('refreshes a known order while the incomplete scan retains its cursor', async () => {
    const now = Date.now();
    const cursorKey = `clover_website_orders_since:${MID}`;
    const initial = now - 10 * min;
    const order = webOrder('OPEN-DURING-SCAN-FAILURE', now - 4 * min);
    const repo = getRepo();
    await repo.setKv(cursorKey, initial);
    await upsertCloverOnlineOrder(MID, order, { now });
    cloverOrders = [{ ...order, paymentState: 'REFUNDED' }];
    mockOrderRead = (url) => url.pathname.endsWith('/orders') ? new Response('{', { status: 200 }) : undefined;

    expect(await importCloverWebsiteOrders(MID, { now })).toMatchObject({ updated: 1, error: expect.stringContaining('elements') });
    expect(await repo.getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'cancelled' });
    expect(posts()).toEqual([]);
  });

  it('bounds a deferred list body, refreshes an open order, and resumes the same range', async () => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    const open = webOrder('OPEN-WHILE-BODY-WAITS', now - 4 * min);
    const fresh = webOrder('RECOVER-AFTER-BODY-TIMEOUT', now - 3 * min);
    const repo = getRepo();
    await repo.setKv(cursorKey, initial);
    await upsertCloverOnlineOrder(MID, open, { now });
    cloverOrders = [{ ...open, paymentState: 'REFUNDED' }, fresh];
    let body: ReturnType<typeof deferredJson> | undefined;
    mockOrderRead = (url, signal) => {
      if (!url.pathname.endsWith('/orders') || !signal) return undefined;
      body = deferredJson(signal, { elements: cloverOrders });
      return body.response;
    };

    vi.stubEnv('CONNECTOR_NETWORK_TIMEOUT_MS', '25');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = importCloverWebsiteOrders(MID, { now });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(body?.response.bodyUsed).toBe(true);
      await vi.advanceTimersByTimeAsync(25);
      expect(body?.signal.aborted).toBe(true);
      expect(await pending).toMatchObject({ imported: 0, updated: 1, error: expect.any(String) });
    } finally {
      body?.finish();
      await pending;
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
    expect(await repo.getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(open.id))).toMatchObject({ status: 'cancelled' });
    expect(await getDirectOrder(websiteOrderDocId(fresh.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
    expect(await importCloverWebsiteOrders(MID, { now: now + 60_000 })).toMatchObject({ imported: 0 });
    expect(await getDirectOrder(websiteOrderDocId(fresh.id))).toMatchObject({ status: 'in_kitchen' });
    expect(posts()).toEqual([]);
  });

  it('does not confirm a deletion from a token probe with successful headers and a deferred body', async () => {
    const now = Date.now();
    const order = webOrder('DELETE-REQUIRES-A-COMPLETE-PROBE', now - 4 * min);
    await getRepo().setKv(`clover_website_orders_since:${MID}`, now);
    await upsertCloverOnlineOrder(MID, order, { now });
    let body: ReturnType<typeof deferredJson> | undefined;
    mockOrderRead = (url, signal) => {
      if (!url.pathname.endsWith('/order_types') || !signal) return undefined;
      body = deferredJson(signal, { elements: [] });
      return body.response;
    };

    vi.stubEnv('CONNECTOR_NETWORK_TIMEOUT_MS', '25');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pending = importCloverWebsiteOrders(MID, { now });
    try {
      await vi.advanceTimersByTimeAsync(25);
      expect(body?.signal.aborted).toBe(true);
      expect(await pending).toMatchObject({ updated: 0 });
    } finally {
      body?.finish();
      await pending;
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'in_kitchen' });

    mockOrderRead = (url) => url.pathname.endsWith('/order_types') ? new Response('{', { status: 200 }) : undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 1_000 })).toMatchObject({ updated: 0 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'in_kitchen' });

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 2_000 })).toMatchObject({ updated: 1 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'cancelled' });
    expect(posts()).toEqual([]);
  });

  it('discards a rate-limited list body and retries using Clover’s response headers', async () => {
    const now = Date.now();
    const order = webOrder('RATE-LIMITED-LIST', now - 4 * min);
    cloverOrders = [order];
    const cancel = vi.fn();
    let rateLimited = false;
    mockOrderRead = (url) => {
      if (!url.pathname.endsWith('/orders') || rateLimited) return undefined;
      rateLimited = true;
      return new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 429, headers: { 'retry-after': '0' } });
    };

    expect(await importCloverWebsiteOrders(MID, { now })).toMatchObject({ imported: 1 });
    expect(orderListQueries()).toHaveLength(2);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'in_kitchen' });
    expect(posts()).toEqual([]);
  });

  it.each([999, 1000])('uses the documented maximum for %i orders at one millisecond', async (count) => {
    const now = Date.now();
    const at = now - 10_001;
    const cursorKey = `clover_website_orders_since:${MID}`;
    await getRepo().setKv(cursorKey, at);
    const ref = 'ONE-MILLISECOND';
    cloverOrders = [
      ...Array.from({ length: count - 1 }, (_, i) => ({ id: `DENSE-${i}`, createdTime: at, orderType: { id: 'OT-DINE' } })),
      webOrder(ref, at),
    ];

    const first = await importCloverWebsiteOrders(MID, { now });
    expect(orderListQueries()).toEqual(expect.arrayContaining([
      expect.objectContaining({ start: at, end: at + 1, limit: 1000, offset: null, orderBy: null }),
    ]));
    if (count === 999) {
      expect(first.error).toBeUndefined();
      expect(first.imported).toBe(1);
      expect(await getDirectOrder(websiteOrderDocId(ref))).toMatchObject({ status: 'in_kitchen' });
    } else {
      expect(first.error).toEqual(expect.any(String));
      expect(first.imported).toBe(0);
      expect(await getRepo().getKv(cursorKey)).toBe(at);
      expect(await getDirectOrder(websiteOrderDocId(ref))).toBeNull();

      cloverOrders.shift();
      expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
      expect(await getDirectOrder(websiteOrderDocId(ref))).toMatchObject({ status: 'in_kitchen' });
    }
    expect(posts()).toEqual([]);
  });

  it.each([
    { label: 'malformed row', bad: (valid: ReturnType<typeof webOrder>) => ({ ...valid, id: '' }) },
    { label: 'duplicate order ID', bad: (valid: ReturnType<typeof webOrder>) => ({ ...valid }) },
    { label: 'row outside the frozen range', bad: (valid: ReturnType<typeof webOrder>) => ({ ...valid, id: 'OUTSIDE', createdTime: valid.createdTime + 10 * min }) },
  ])('does not advance or partially import a complete page with a $label', async ({ bad }) => {
    const now = Date.now();
    const initial = now - 10 * min;
    const cursorKey = `clover_website_orders_since:${MID}`;
    await getRepo().setKv(cursorKey, initial);
    const valid = webOrder('VALID-BUT-INCOMPLETE-PAGE', now - 4 * min);
    cloverOrders = [valid];
    mockOrderRead = (url) => url.pathname.endsWith('/orders') ? Response.json({ elements: [valid, bad(valid)] }) : undefined;

    const incomplete = await importCloverWebsiteOrders(MID, { now });
    expect(incomplete).toMatchObject({ imported: 0, error: expect.any(String) });
    expect(await getRepo().getKv(cursorKey)).toBe(initial);
    expect(await getDirectOrder(websiteOrderDocId(valid.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await importCloverWebsiteOrders(MID, { now: now + 30_000 })).toMatchObject({ imported: 1 });
    expect(await getDirectOrder(websiteOrderDocId(valid.id))).toMatchObject({ status: 'in_kitchen' });
    expect(posts()).toEqual([]);
  });

  it('an order Clover dated a little before the last run (its clock differs from ours) is still read', async () => {
    const now = Date.now();
    await importCloverWebsiteOrders(MID, { now }); // nothing yet; the cursor moves on
    cloverOrders = [webOrder('SKEW1', now - 110_000)];
    expect((await importCloverWebsiteOrders(MID, { now: now + 15_000 })).imported).toBe(1);
  });

  it('never reads back an order Food Hub created itself (its Clover id is known)', async () => {
    const now = Date.now();
    const { order } = await getRepo().insertOrderIfNew({ channel: 'doordash', marketplace: 'doordash', externalOrderId: 'dd-1', channelStoreId: 'dd-ppp', fulfillment: 'pickup', placedAt: new Date(now - 5 * min).toISOString(), currency: 'CAD', subtotal: 10, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 10, lines: [], raw: {} });
    await getRepo().updateOrder(order.id, { posOrderId: 'FHCLV1' });
    cloverOrders = [webOrder('FHCLV1', now - 2 * min)];
    expect((await importCloverWebsiteOrders(MID, { now })).imported).toBe(0);
  });

  it('mirrors Clover: printed later, then refunded → cancelled on the kitchen screen; a deleted order too', async () => {
    const now = Date.now();
    const unprinted = webOrder('WEB2', now - 2 * min);
    unprinted.lineItems.elements.forEach((l: any) => { l.printed = false; });
    cloverOrders = [unprinted, webOrder('WEB3', now - 2 * min)];
    await importCloverWebsiteOrders(MID, { now });
    expect((await getDirectOrder(websiteOrderDocId('WEB2')))?.posPrintedAt).toBeUndefined();

    unprinted.lineItems.elements.forEach((l: any) => { l.printed = true; });
    expect((await importCloverWebsiteOrders(MID, { now: now + min })).updated).toBe(1);
    expect((await getDirectOrder(websiteOrderDocId('WEB2')))?.posPrintedAt).toBeTruthy();

    unprinted.paymentState = 'REFUNDED';
    cloverOrders = cloverOrders.filter((o) => o.id !== 'WEB3'); // deleted in Clover → 404
    await importCloverWebsiteOrders(MID, { now: now + 2 * min });
    const w2 = (await getDirectOrder(websiteOrderDocId('WEB2')))!;
    const w3 = (await getDirectOrder(websiteOrderDocId('WEB3')))!;
    expect(w2.status).toBe('cancelled');
    expect(w2.events.at(-1)?.message).toMatch(/Refunded in Clover/);
    expect(w3.status).toBe('cancelled');
    expect(w3.events.at(-1)?.message).toMatch(/Removed in Clover/);
    expect(posts()).toEqual([]);
  });

  it('an order already refunded the first time it is seen is not shown; an old one is kept as history only', async () => {
    const now = Date.now();
    cloverOrders = [webOrder('REF1', now - 2 * min, { paymentState: 'REFUNDED' }), webOrder('OLD1', now - 5 * 60 * min), webOrder('OLD2', now - 2 * 60 * min)];
    await importCloverWebsiteOrders(MID, { now });
    expect(await getDirectOrder(websiteOrderDocId('REF1'))).toBeNull();
    expect((await getDirectOrder(websiteOrderDocId('OLD1')))?.status).toBe('completed');
    expect((await getDirectOrder(websiteOrderDocId('OLD2')))?.status).toBe('completed'); // first seen 2 h late (e.g. first run after a deploy)
  });

  it('several kitchens on one Clover: the kitchen is pinned by FOODHUB_CLOVER_WEBSITE_LOCATION, else guessed and flagged', async () => {
    const now = Date.now();
    await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'ue-hoch', brandName: 'OOeuf', locationCode: 'HOCHELAGA', cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    cloverOrders = [webOrder('G1', now - 2 * min)];
    await importCloverWebsiteOrders(MID, { now });
    expect((await getDirectOrder(websiteOrderDocId('G1')))?.attention).toMatch(/FOODHUB_CLOVER_WEBSITE_LOCATION/);
    process.env.FOODHUB_CLOVER_WEBSITE_LOCATION = JSON.stringify({ [MID]: 'HOCHELAGA' });
    process.env.FOODHUB_CLOVER_WEBSITE_BRAND = 'PPP Pizzeria';
    const r = await upsertCloverOnlineOrder(MID, webOrder('G2', now - 2 * min), { now });
    expect(r.order).toMatchObject({ locationCode: 'HOCHELAGA', brandName: 'PPP Pizzeria' });
    expect(r.order?.attention).toBeUndefined();
  });
});

describe('webhook: Clover Orders events', () => {
  const hook = (...events: Array<[string, string]>) => ({ appId: 'APP', merchants: { [MID]: events.map(([id, type]) => ({ objectId: `O:${id}`, type, ts: Date.now() })) } });

  it('reads a website order again after the order-type catalog recovers', async () => {
    const now = Date.now();
    const order = webOrder('WH-TYPE-RECOVERY', now - 5_000);
    cloverOrders = [order];
    mockOrderRead = (url) => url.pathname.endsWith('/order_types') ? Response.json({ message: 'Unavailable catalog' }, { status: 403 }) : undefined;

    expect(await handleCloverOrderEvents(hook([order.id, 'CREATE']), now)).toMatchObject({ imported: 0 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await handleCloverOrderEvents(hook([order.id, 'UPDATE']), now + 1_000)).toMatchObject({ imported: 1 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'in_kitchen' });
    expect(await handleCloverOrderEvents(hook([order.id, 'UPDATE']), now + 2_000)).toMatchObject({ imported: 0 });
    expect(posts()).toEqual([]);
  });

  it('waits for an unreadable tender before classifying an online type as a website order', async () => {
    const now = Date.now();
    const order = webOrder('WH-TENDER-RECOVERY', now - 5_000, {
      payments: { elements: [{ amount: 2299, tender: { id: 'T-DD' } }] },
    });
    cloverOrders = [order];
    mockOrderRead = (url) => url.pathname.endsWith('/tenders') ? Response.json({ missing: 'elements' }) : undefined;

    expect(await handleCloverOrderEvents(hook([order.id, 'CREATE']), now)).toMatchObject({ imported: 0 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toBeNull();

    mockOrderRead = undefined;
    expect(await handleCloverOrderEvents(hook([order.id, 'UPDATE']), now + 1_000)).toMatchObject({ imported: 0 });
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toBeNull();
    expect(posts()).toEqual([]);
  });

  it('uses explicit labels even when both catalogs are temporarily unreadable', async () => {
    const now = Date.now();
    const order = webOrder('WH-INLINE-LABELS', now - 5_000, {
      orderType: { id: 'OT-OLP', label: 'Online Order Pick Up' },
      payments: { elements: [{ amount: 2299, tender: { id: 'T-CARD', label: 'Credit Card' } }] },
    });
    const ambiguous = webOrder('WH-NEEDS-LABELS', now - 5_000);
    cloverOrders = [ambiguous, order];
    mockOrderRead = (url) => /\/(order_types|tenders)$/.test(url.pathname) ? Response.json({}, { status: 403 }) : undefined;

    expect(await handleCloverOrderEvents(hook([ambiguous.id, 'CREATE'], [order.id, 'CREATE']), now)).toMatchObject({ imported: 1 });
    expect(await getDirectOrder(websiteOrderDocId(ambiguous.id))).toBeNull();
    expect(await getDirectOrder(websiteOrderDocId(order.id))).toMatchObject({ status: 'in_kitchen' });
    expect(posts()).toEqual([]);
  });

  it('a new website order shows at once; updates and deletes follow; other orders cost one read only', async () => {
    const now = Date.now();
    cloverOrders = [webOrder('WH1', now - 5_000), webOrder('INSTORE2', now - 5_000, { orderType: { id: 'OT-DINE' } })];
    const r = await handleCloverOrderEvents(hook(['WH1', 'CREATE'], ['INSTORE2', 'CREATE']), now);
    expect(r.imported).toBe(1);
    expect((await getDirectOrder(websiteOrderDocId('WH1')))?.status).toBe('in_kitchen');

    // The in-store order is not re-read on each of its updates.
    calls = [];
    await handleCloverOrderEvents(hook(['INSTORE2', 'UPDATE']), now + 1000);
    expect(calls.filter((c) => c.path.endsWith('/orders/INSTORE2'))).toEqual([]);

    // The poller meets the same order: still one copy.
    await importCloverWebsiteOrders(MID, { now: now + min });
    expect((await listDirectOrders()).filter((d) => d.sourceRef === 'WH1')).toHaveLength(1);

    // Refunded in Clover → UPDATE → cancelled here. Deleted → cancelled too.
    cloverOrders[0].paymentState = 'REFUNDED';
    await handleCloverOrderEvents(hook(['WH1', 'UPDATE']), now + 2 * min);
    expect((await getDirectOrder(websiteOrderDocId('WH1')))?.status).toBe('cancelled');
    cloverOrders.push(webOrder('WH2', now));
    await handleCloverOrderEvents(hook(['WH2', 'CREATE']), now + 2 * min);
    await handleCloverOrderEvents(hook(['WH2', 'UPDATE'], ['WH2', 'DELETE']), now + 3 * min);
    expect((await getDirectOrder(websiteOrderDocId('WH2')))?.status).toBe('cancelled');
    expect(posts()).toEqual([]);
  });

  it('an order Clover is still building (no order type yet) is looked at again on its next update', async () => {
    const now = Date.now();
    const bare = { id: 'BARE1', createdTime: now, total: 0, lineItems: { elements: [] } };
    cloverOrders = [bare];
    expect((await handleCloverOrderEvents(hook(['BARE1', 'CREATE']), now)).imported).toBe(0);
    cloverOrders = [webOrder('BARE1', now)];
    expect((await handleCloverOrderEvents(hook(['BARE1', 'UPDATE']), now + 2000)).imported).toBe(1);
  });
});

describe('unverified Clover order details', () => {
  const details = [
    { label: 'JSON null on the primary read', fallback: false, reply: () => Response.json(null) },
    { label: 'invalid JSON after expansion fallback', fallback: true, reply: () => new Response('{', { status: 200 }) },
    { label: 'another order carrying a refund', fallback: false, reply: (now: number) => Response.json(webOrder('DIFFERENT', now - min, { paymentState: 'REFUNDED' })) },
  ];

  describe.each(['poll', 'event'] as const)('%s path', (path) => {
    it.each(details)('keeps the local order unchanged after $label', async ({ fallback, reply }) => {
      const now = Date.now();
      const ref = 'DETAIL-IN-COOKING';
      await upsertCloverOnlineOrder(MID, webOrder(ref, now - min), { now });
      const id = websiteOrderDocId(ref);
      const before = await getDirectOrder(id);
      expect(before).toMatchObject({ status: 'in_kitchen' });
      mockOrderRead = (url) => {
        if (!url.pathname.endsWith(`/orders/${ref}`)) return undefined;
        if (fallback && url.searchParams.get('expand')?.includes('lineItems.modifications')) {
          return Response.json({ message: 'Nested expansion unavailable' }, { status: 400 });
        }
        return reply(now);
      };

      const result = path === 'poll' ? await importCloverWebsiteOrders(MID, { now })
        : await handleCloverOrderEvents({ merchants: { [MID]: [{ objectId: `O:${ref}`, type: 'UPDATE' }] } }, now);
      expect(await getDirectOrder(id)).toStrictEqual(before);
      expect(result.updated).toBe(0);
      expect(calls.filter((call) => call.path.endsWith(`/orders/${ref}`))).toHaveLength(fallback ? 2 : 1);
      expect(await getDirectOrder(websiteOrderDocId('DIFFERENT'))).toBeNull();
      expect(posts()).toEqual([]);
    });
  });

  it.each([200, 404])('still applies a verified %s detail after the fallback', async (status) => {
    const now = Date.now();
    const ref = 'VERIFIED-FALLBACK';
    await upsertCloverOnlineOrder(MID, webOrder(ref, now - min), { now });
    mockOrderRead = (url) => {
      if (!url.pathname.endsWith(`/orders/${ref}`)) return undefined;
      if (url.searchParams.get('expand')?.includes('lineItems.modifications')) return new Response(null, { status: 400 });
      if (status === 404) return new Response(null, { status });
      return Response.json(webOrder(ref, now - min, { paymentState: 'REFUNDED' }));
    };

    const r = await handleCloverOrderEvents({ merchants: { [MID]: [{ objectId: `O:${ref}`, type: 'UPDATE' }] } }, now);
    expect(r.updated).toBe(1);
    expect(await getDirectOrder(websiteOrderDocId(ref))).toMatchObject({ status: 'cancelled' });
    expect(posts()).toEqual([]);
  });
});

describe('Food Hub never takes control of a Clover order', () => {
  it('the kitchen screen keeps only Seen / Ready / Done, locally; everything else is "do it in Clover"', async () => {
    const now = Date.now();
    await upsertCloverOnlineOrder(MID, webOrder('ACT1', now - min), { now });
    const id = websiteOrderDocId('ACT1');
    calls = [];
    expect((await runWebsiteOrderAction(id, 'ack', actor)).seenAt).toBeTruthy();
    const ready = await runWebsiteOrderAction(id, 'ready', actor);
    expect(ready.status).toBe('ready');
    expect(ready.events.at(-1)?.message).toMatch(/Food Hub screen only/);
    expect(calls).toEqual([]); // nothing sent to Clover

    for (const a of ['cancel', 'mark_paid', 'retry_clover', 'dispatch', 'update', 'print']) expect(cloverOnlineBlockedReason(ready, a)).toMatch(/Clover/);
    expect(cloverOnlineBlockedReason(ready, 'complete')).toBeNull();
    expect(cloverOnlineBlockedReason({ source: 'phone' }, 'cancel')).toBeNull();
    await expect(runDirectAction(id, 'cancel', actor)).rejects.toThrow(/do it in Clover/);
    await expect(runDirectAction(id, 'retry_clover', actor)).rejects.toThrow(/do it in Clover/);
    // Never re-sent to Clover, even if something asked.
    expect(await createDirectOrderInClover(ready)).toMatchObject({ ok: false, skipped: true });
    expect(calls).toEqual([]);
  });

  it('Clover wins: a refund in Clover cancels an order the kitchen already marked done', async () => {
    const now = Date.now();
    await upsertCloverOnlineOrder(MID, webOrder('WIN1', now - min), { now });
    const done = await runWebsiteOrderAction(websiteOrderDocId('WIN1'), 'complete', actor);
    expect(done.status).toBe('completed');
    const r = await applyCloverState(done, readCloverOrderState({ total: 2299, paymentState: 'REFUNDED' }));
    expect(r.order.status).toBe('cancelled');
    await expect(runWebsiteOrderAction(websiteOrderDocId('WIN1'), 'ready', actor)).rejects.toThrow(/cancelled in Clover/);
  });
});
