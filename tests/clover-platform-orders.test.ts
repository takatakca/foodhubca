// Delivery orders created in Clover by Clover's own platform integrations (Clover ↔ DoorDash…) — read-only in Food Hub.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as listKitchenOrders } from '../app/api/foodhub/orders/route';
import { hashPassword } from '../lib/foodhub/auth';
import { detectPlatform, importCloverPlatformOrders, platformFromLabel } from '../lib/foodhub/pos/clover-platform-orders';
import { allowedActions } from '../lib/foodhub/pipeline';
import { settleInClover } from '../lib/foodhub/clover-settle';
import { getRepo } from '../lib/foodhub/repo';

const MID = 'TESTMERCH0002'; // made-up merchant ID (public repository)
const OTHER_MID = 'TESTMERCH0003';
const FOREIGN_RECEIPT_MERCHANT = 'TESTMERCH0004';
const BASE = 'https://clover.example.test';
const realFetch = globalThis.fetch;
let cloverOrders: any[] = [];
let calls: string[] = [];
let orderRequests: URLSearchParams[] = [];
let orderResponse: ((query: URLSearchParams) => Response | Promise<Response> | undefined) | undefined;
type Catalog = 'order_types' | 'tenders';
let labelResponse: ((catalog: Catalog, query: URLSearchParams, signal?: AbortSignal | null) => Response | undefined) | undefined;
let labelRequests: Array<{ catalog: Catalog; query: URLSearchParams }>;

const sinceKey = `clover_platform_orders_since:${MID}`;
const windowKey = `clover_platform_orders_window:${MID}`;
const day = 24 * 60 * 60_000;

function mockClover() {
  globalThis.fetch = vi.fn(async (input: any, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(BASE);
    expect(init?.method ?? 'GET').toBe('GET');
    calls.push(url.pathname);
    const json = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname.endsWith('/order_types') || url.pathname.endsWith('/tenders')) {
      const catalog = url.pathname.endsWith('/order_types') ? 'order_types' : 'tenders';
      labelRequests.push({ catalog, query: url.searchParams });
      const elements = catalog === 'order_types'
        ? [{ id: 'OT-DD', label: 'DoorDash' }, { id: 'OT-HERE', label: 'Sur place' }]
        : [{ id: 'T-CASH', label: 'Cash' }, { id: 'T-UBER', label: 'Uber Eats' }];
      return labelResponse?.(catalog, url.searchParams, init?.signal) ?? json({ elements });
    }
    if (url.pathname.endsWith('/orders')) {
      const { searchParams } = url;
      orderRequests.push(searchParams);
      const intercepted = orderResponse?.(searchParams);
      if (intercepted) return intercepted;
      const filters = searchParams.getAll('filter');
      const since = Number(filters.find((filter) => filter.startsWith('createdTime>='))?.split('>=')[1] ?? 0);
      const until = Number(filters.find((filter) => filter.startsWith('createdTime<'))?.split('<')[1] ?? Infinity);
      const offset = Number(searchParams.get('offset') ?? 0);
      const limit = Number(searchParams.get('limit') ?? 100);
      const direction = searchParams.get('orderBy') === 'createdTime ASC,id ASC' ? 1 : -1;
      const rows = cloverOrders.filter((order) => order.createdTime >= since && order.createdTime < until)
        .sort((a, b) => direction * (a.createdTime - b.createdTime || a.id.localeCompare(b.id)));
      return json({ elements: rows.slice(offset, offset + limit) });
    }
    return new Response('{}', { status: 404 });
  }) as any;
}

async function useOAuth(otherStatus: 'active' | 'pending' = 'pending') {
  vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
  vi.stubEnv('CLOVER_ACCESS_TOKEN', undefined);
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', undefined);
  vi.stubEnv('FOODHUB_MEV', 'off');
  const connection = (merchantId: string, status: 'active' | 'pending') => ({
    merchantId, status, accessToken: 'test-oauth-token', connectedAt: new Date().toISOString(),
    accessTokenExpiration: Math.floor(Date.now() / 1000) + 3600,
  });
  await getRepo().setKv('clover_oauth_merchants', { [MID]: connection(MID, 'active'), [OTHER_MID]: connection(OTHER_MID, otherStatus) });
}

async function mapKitchen(channelStoreId: string, locationCode: string, cloverMerchantId: string | null, meta: Record<string, unknown> = {}) {
  return getRepo().upsertStore({ channel: 'doordash', channelStoreId, brandName: `Test brand ${locationCode}`, locationCode, cloverMerchantId, autoAccept: false, online: true, meta });
}

async function visibleKitchenOrders(username: string, locationCode: string, requestedLocation?: string) {
  const password = 'synthetic-native-clover-manager';
  await getRepo().saveUser({ username, name: 'Test manager', role: 'manager', active: true, locations: [locationCode], passwordHash: hashPassword(password) });
  const url = new URL('https://hub.example.test/api/foodhub/orders');
  if (requestedLocation) url.searchParams.set('locations', requestedLocation);
  const response = await listKitchenOrders(new Request(url, { headers: { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` } }), {});
  expect(response.status).toBe(200);
  return (await response.json()).orders;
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
  process.env.CLOVER_BASE_URL = BASE;
  process.env.CLOVER_MERCHANT_ID = MID;
  process.env.CLOVER_ACCESS_TOKEN = 'ENV-TOKEN';
  delete process.env.FOODHUB_CLOVER_PLATFORM_ORDERS;
  cloverOrders = []; calls = []; orderRequests = []; orderResponse = undefined; labelResponse = undefined; labelRequests = [];
  mockClover();
});
afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs(); });

describe('platform orders received through Clover', () => {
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

  it.each([
    { ageMinutes: 10, status: 'accepted' },
    { ageMinutes: 100, status: 'completed' },
  ])('records the Clover receipt and $status status even if the import stops after the insert', async ({ ageMinutes, status }) => {
    const now = Date.now();
    const createdAt = now - ageMinutes * min;
    const repo = getRepo();
    const insert = repo.insertOrderIfNew.bind(repo);
    const externalOrderId = 'clover-DDNATIVE-INTERRUPTED';
    cloverOrders = [cloverOrder('DDNATIVE-INTERRUPTED', createdAt, { orderType: { id: 'OT-DD' } })];

    const interrupted = vi.spyOn(repo, 'insertOrderIfNew').mockImplementationOnce(async (...args) => {
      await insert(...args);
      throw new Error('Connection lost after the order insert committed');
    });
    try {
      const first = await importCloverPlatformOrders(MID, { now });
      expect(first.error).toBe('Connection lost after the order insert committed');
    } finally {
      interrupted.mockRestore();
    }

    const persistedOnInsert = await repo.findOrder('doordash', externalOrderId);
    const replay = await importCloverPlatformOrders(MID, { now: now + min });
    expect(replay).toMatchObject({ imported: 0, posOrderIds: [] });
    expect(replay.error).toBeUndefined();
    const rows = (await repo.listOrders()).filter((order) => order.externalOrderId === externalOrderId);
    expect(rows).toEqual([persistedOnInsert]);
    expect(rows[0]).toMatchObject({
      viaPos: 'clover',
      status,
      posOrderId: 'DDNATIVE-INTERRUPTED',
      timeline: {
        acceptedAt: new Date(createdAt).toISOString(),
        acceptedBy: 'clover',
        seenAt: expect.any(String),
        seenBy: 'Clover',
      },
    });
    expect(rows[0].timeline?.completedAt).toEqual(status === 'completed' ? expect.any(String) : undefined);
    expect((await repo.listEvents(rows[0].id)).filter((event) => event.type === 'via_clover')).toEqual([
      expect.objectContaining({ detail: expect.objectContaining({ cloverOrderId: 'DDNATIVE-INTERRUPTED' }) }),
    ]);
  });

  it.each([false, true])('recovers receipt evidence after an event error (already saved: %s)', async (alreadySaved) => {
    const now = Date.now();
    const repo = getRepo();
    const addEvent = repo.addEvent.bind(repo);
    const posOrderId = 'DDNATIVE-RECEIPT-EVENT';
    cloverOrders = [cloverOrder(posOrderId, now - 10 * min)];
    const interrupted = vi.spyOn(repo, 'addEvent').mockImplementationOnce(async (...args) => {
      if (alreadySaved) await addEvent(...args);
      throw new Error('Receipt event storage unavailable');
    });
    try {
      const first = await importCloverPlatformOrders(MID, { now });
      expect(first.error).toBe('Receipt event storage unavailable');
      expect.soft(first.posOrderIds).toEqual([posOrderId]);
    } finally {
      interrupted.mockRestore();
    }

    const order = (await repo.findOrder('doordash', `clover-${posOrderId}`))!;
    expect(order).toMatchObject({ posOrderId, viaPos: 'clover' });
    expect(await repo.listEvents(order.id)).toHaveLength(Number(alreadySaved));
    let attempts = 0;
    let release!: () => void;
    const bothWriting = new Promise<void>((resolve) => { release = resolve; });
    // Both retries must pass the event read before either one inserts the previously missing event.
    const concurrent = vi.spyOn(repo, 'addEvent').mockImplementation(async (...args) => {
      if (++attempts === 2) release();
      await bothWriting;
      await addEvent(...args);
    });
    try {
      const replays = await Promise.all(Array.from({ length: 2 }, () => importCloverPlatformOrders(MID, { now: now + min })));
      expect(replays.every((replay) => !replay.error && replay.imported === 0)).toBe(true);
      expect(attempts).toBe(alreadySaved ? 0 : 2);
    } finally {
      concurrent.mockRestore();
    }
    expect(await repo.listOrders()).toHaveLength(1);
    expect((await repo.listEvents(order.id)).filter((event) => event.type === 'via_clover')).toEqual([
      expect.objectContaining({ detail: expect.objectContaining({ cloverOrderId: posOrderId }) }),
    ]);
  });

  it('excludes a Clover receipt recovered as a duplicate from the same sales report', async () => {
    const now = Date.now();
    const repo = getRepo();
    const insert = repo.insertOrderIfNew.bind(repo);
    const posOrderId = 'DDNATIVE-RECOVERED';
    cloverOrders = [cloverOrder(posOrderId, now - 10 * min, { orderType: { id: 'OT-DD' } })];

    // The Supabase repository reads back the committed row when the insert response is lost.
    const recovered = vi.spyOn(repo, 'insertOrderIfNew').mockImplementationOnce(async (...args) => {
      const { order } = await insert(...args);
      return { order, isNew: false };
    });
    try {
      const result = await importCloverPlatformOrders(MID, { now });
      expect(result).toMatchObject({ imported: 0, skipped: 1, posOrderIds: [posOrderId] });
    } finally {
      recovered.mockRestore();
    }

    const order = await repo.findOrder('doordash', `clover-${posOrderId}`);
    expect(order).toMatchObject({ status: 'accepted', viaPos: 'clover', posOrderId });
    expect(await repo.listEvents(order!.id)).toEqual([
      expect.objectContaining({ type: 'via_clover', detail: expect.objectContaining({ cloverOrderId: posOrderId }) }),
    ]);
  });

  it.each([
    { name: 'a historical event', storeId: 'fixture-store', savedEvent: true, result: 1 },
    { name: 'a historical receipt with no event', storeId: `clover:${MID}`, result: 1 },
    { name: 'a historical receipt without a saved merchant', storeId: 'fixture-store', result: 0 },
    { name: 'an earlier receipt with the same ID', storeId: `clover:${MID}`, placedOffset: min, result: 0 },
    { name: 'another register in the stored receipt', storeId: 'fixture-store', merchant: FOREIGN_RECEIPT_MERCHANT, result: 0 },
    { name: 'another register in the historical store ID', storeId: `clover:${FOREIGN_RECEIPT_MERCHANT}`, result: 0 },
  ])('checks the saved receipt identity for $name', async ({ storeId, savedEvent, merchant, placedOffset = 0, result }) => {
    const now = Date.now();
    const createdTime = now - 10 * min;
    const repo = getRepo();
    const posOrderId = 'DDNATIVE-REPLAY-IDENTITY';
    cloverOrders = [cloverOrder(posOrderId, createdTime)];
    const { order } = await repo.insertOrderIfNew({
      channel: 'doordash', marketplace: 'doordash', externalOrderId: `clover-${posOrderId}`, channelStoreId: storeId,
      fulfillment: 'delivery', placedAt: new Date(createdTime - placedOffset).toISOString(), currency: 'CAD',
      subtotal: 10, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 10, lines: [], viaPos: 'clover',
      raw: { cloverOrderId: posOrderId, cloverMerchantId: merchant },
    }, { status: 'accepted', posOrderId });
    if (savedEvent) await repo.addEvent(order.id, 'via_clover', { cloverOrderId: posOrderId });

    const oldEvents = await repo.listEvents(order.id);
    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 0 });
    const events = await repo.listEvents(order.id);
    expect(events).toHaveLength(result);
    if (savedEvent) expect(events).toEqual(oldEvents);
    expect(await repo.getOrder(order.id)).toEqual(order);
  });

  it('resumes a bounded window across the page budget without losing orders sharing the same creation time', async () => {
    const now = Date.now();
    const placed = now - 5 * min;
    const repo = getRepo();
    await repo.setKv(sinceKey, now - 10 * min);
    cloverOrders = Array.from({ length: 1003 }, (_, i) => {
      const id = `ORDER${String(i).padStart(4, '0')}`;
      return cloverOrder(id, placed, i === 0 || i === 990 || i === 991 || i === 1002 ? {} : { title: 'Table 4' });
    });
    cloverOrders.push(cloverOrder('JUSTAGED', now - 2 * min), cloverOrder('FRESH', now - 2 * min + 1));

    const first = await importCloverPlatformOrders(MID, { now });
    expect(first.error).toBeUndefined();
    expect(orderRequests).toHaveLength(10);
    expect(first.posOrderIds).toEqual(['ORDER0000', 'ORDER0990']);
    expect(await repo.getKv(sinceKey)).toBe(now - 10 * min);
    expect(orderRequests[0].getAll('filter')).toEqual([`createdTime>=${now - 10 * min}`, `createdTime<${now - 2 * min + 1}`]);
    expect(orderRequests[0].get('orderBy')).toBe('createdTime ASC,id ASC');

    const next = await importCloverPlatformOrders(MID, { now: now + day + min });
    expect(next).toMatchObject({ imported: 3, posOrderIds: ['ORDER0991', 'ORDER1002', 'JUSTAGED'] });
    expect(orderRequests[10].getAll('filter')).toEqual(orderRequests[0].getAll('filter'));
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
    expect(await repo.findOrder('doordash', 'clover-FRESH')).toBeNull();

    const last = await importCloverPlatformOrders(MID, { now: now + day + 2 * min });
    expect(last.posOrderIds).toEqual(['FRESH']);
    const orders = await repo.listOrders();
    expect(orders).toHaveLength(6);
  });

  it('restarts the same window if Clover removes an order before the current page', async () => {
    const now = Date.now();
    const repo = getRepo();
    cloverOrders = Array.from({ length: 105 }, (_, i) => {
      const id = `ORDER${String(i).padStart(4, '0')}`;
      return cloverOrder(id, now - 5 * min, i === 100 ? {} : { title: 'Table 4' });
    });
    orderResponse = (query) => {
      if (query.get('offset') === '99') {
        cloverOrders.shift();
        orderResponse = undefined;
      }
      return undefined;
    };

    const result = await importCloverPlatformOrders(MID, { now });
    expect(result.posOrderIds).toEqual(['ORDER0100']);
    expect(orderRequests.map((query) => query.get('offset'))).toEqual(['0', '99', '0', '99']);
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
  });

  it('does not duplicate orders or move the cursor back when an older poll finishes late', async () => {
    const now = Date.now();
    const repo = getRepo();
    const early = cloverOrder('EARLY', now - 5 * min);
    cloverOrders = [early, cloverOrder('LATER', now - min)];
    let release = () => {};
    let signal = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { signal = resolve; });
    orderResponse = async () => {
      orderResponse = undefined;
      signal();
      await held;
      return Response.json({ elements: [early] });
    };

    const late = importCloverPlatformOrders(MID, { now });
    let second, third;
    try {
      await entered;
      second = await importCloverPlatformOrders(MID, { now: now + 3 * min });
      third = await importCloverPlatformOrders(MID, { now: now + 6 * min });
    } finally {
      release();
    }
    expect(second?.posOrderIds).toEqual(['EARLY']);
    expect(third?.posOrderIds).toEqual(['LATER']);
    expect((await late).imported).toBe(0);
    expect(await repo.getKv(sinceKey)).toBe(now + 4 * min + 1);
    expect(await repo.listOrders()).toHaveLength(2);
  });

  it.each([
    { catalog: 'order_types', channel: 'doordash', label: 'DoorDash', receipt: { orderType: { id: 'LATER-LABEL' } } },
    { catalog: 'tenders', channel: 'uber_eats', label: 'Uber Eats', receipt: { payments: { elements: [{ tender: { id: 'LATER-LABEL' } }] } } },
  ] as const)('reads platform labels from later $catalog pages', async ({ catalog, channel, label, receipt }) => {
    const now = Date.now();
    const since = now - 10 * min;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    const firstPage = Array.from({ length: 200 }, (_, index) => ({ id: `LABEL-${index}`, label: 'Sur place' }));
    labelResponse = (kind, query) => kind === catalog
      ? Response.json({ elements: query.has('offset')
        ? [...(query.get('offset') === '199' ? firstPage.slice(-1) : []), { id: 'LATER-LABEL', labelKey: label }]
        : firstPage })
      : undefined;
    cloverOrders = [cloverOrder('LATER-RECEIPT', now - 5 * min, { title: 'Table 4', payments: { elements: [] }, ...receipt })];

    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 1, posOrderIds: ['LATER-RECEIPT'] });
    expect(await repo.findOrder(channel, 'clover-LATER-RECEIPT')).toMatchObject({ viaPos: 'clover', posOrderId: 'LATER-RECEIPT' });
    expect(labelRequests.filter((r) => r.catalog === catalog).map((r) => r.query.toString())).toEqual(['limit=200', 'limit=200&offset=199']);
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
  });

  it.each(['HTTP failure', 'repeated page', 'missing label', 'malformed label', 'shifted boundary'])('holds an unresolved receipt after a later catalogue %s and preserves explicit and known evidence', async (failure) => {
    const now = Date.now();
    const since = now - 10 * min;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    const firstPage = [{ id: 'KNOWN', label: 'DoorDash' }, ...Array.from({ length: 199 }, (_, index) => ({ id: `LABEL-${index}`, label: 'Sur place' }))];
    let broken = true;
    labelResponse = (kind, query) => {
      if (kind !== 'order_types') return undefined;
      if (!query.has('offset')) return Response.json({ elements: firstPage });
      const overlap = query.get('offset') === '199' ? firstPage.slice(-1) : [];
      if (!broken) return Response.json({ elements: [...overlap, { id: 'LATER-LABEL', labelKey: 'DoorDash' }] });
      if (failure === 'HTTP failure') return new Response(null, { status: 503 });
      if (failure === 'repeated page') return Response.json({ elements: firstPage });
      if (failure === 'shifted boundary') return Response.json({ elements: [{ id: 'UNEXPECTED', label: 'Sur place' }] });
      const invalid = failure === 'missing label' ? { id: 'LATER-LABEL' } : { id: 'LATER-LABEL', label: '   ', labelKey: 7 };
      return Response.json({ elements: [...overlap, invalid] });
    };
    cloverOrders = [
      cloverOrder('A-UNRESOLVED', now - 5 * min, { title: 'Table 4', orderType: { id: 'LATER-LABEL' }, payments: { elements: [] } }),
      cloverOrder('B-EXPLICIT', now - 5 * min, { note: 'DoorDash order', title: 'Table 5', orderType: { id: 'LATER-LABEL' }, payments: { elements: [] } }),
      cloverOrder('C-KNOWN', now - 5 * min, { title: 'Table 6', orderType: { id: 'KNOWN' }, payments: { elements: [] } }),
    ];

    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({
      imported: 2, posOrderIds: ['B-EXPLICIT', 'C-KNOWN'], error: expect.stringContaining('current order page will be retried'),
    });
    expect(await repo.getKv(sinceKey)).toBe(since);
    expect(await repo.getKv(windowKey)).toMatchObject({ since, offset: 0 });

    broken = false;
    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 1, posOrderIds: ['A-UNRESOLVED'] });
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
    expect(await repo.listOrders()).toHaveLength(3);
  });

  it('can read a later catalogue page while a preceding label remains unavailable', async () => {
    const now = Date.now();
    const since = now - 10 * min;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    const firstPage = [{ id: 'UNLABELLED' }, ...Array.from({ length: 199 }, (_, index) => ({ id: `LABEL-${index}`, label: 'Sur place' }))];
    labelResponse = (catalog, query) => catalog === 'order_types' ? Response.json({
      elements: query.has('offset') ? [...firstPage.slice(-1), { id: 'LATER-LABEL', label: 'DoorDash' }] : firstPage,
    }) : undefined;
    cloverOrders = [
      cloverOrder('UNRESOLVED', now - 5 * min, { title: 'Table 4', orderType: { id: 'UNLABELLED' }, payments: { elements: [] } }),
      cloverOrder('IDENTIFIED', now - 5 * min, { title: 'Table 5', orderType: { id: 'LATER-LABEL' }, payments: { elements: [] } }),
    ];

    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({
      imported: 1, posOrderIds: ['IDENTIFIED'], error: expect.stringContaining('current order page will be retried'),
    });
    expect(await repo.getKv(sinceKey)).toBe(since);
    expect(await repo.findOrder('doordash', 'clover-UNRESOLVED')).toBeNull();
  });

  it('treats the overlap alone after a full catalogue page as a complete read', async () => {
    const now = Date.now();
    const since = now - 10 * min;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    const firstPage = Array.from({ length: 200 }, (_, index) => ({ id: `LABEL-${index}`, label: 'Sur place' }));
    labelResponse = (catalog, query) => catalog === 'order_types' ? Response.json({
      elements: query.has('offset') ? firstPage.slice(-1) : firstPage,
    }) : undefined;
    cloverOrders = [cloverOrder('IN-STORE', now - 5 * min, { title: 'Table 4', orderType: { id: 'UNKNOWN' }, payments: { elements: [] } })];

    const result = await importCloverPlatformOrders(MID, { now });
    expect(result).toMatchObject({ imported: 0, posOrderIds: [] });
    expect(result.error).toBeUndefined();
    expect(labelRequests.filter((r) => r.catalog === 'order_types').map((r) => r.query.toString())).toEqual(['limit=200', 'limit=200&offset=199']);
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
  });

  it('bounds the full catalogue read, including its response body, and imports earlier known labels', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const now = Date.now();
    const since = now - 10 * min;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    const firstPage = [{ id: 'KNOWN', label: 'DoorDash' }, ...Array.from({ length: 199 }, (_, index) => ({ id: `LABEL-${index}`, label: 'Sur place' }))];
    let entered!: () => void;
    let release!: () => void;
    const bodyStarted = new Promise<void>((resolve) => { entered = resolve; });
    const unblockBody = new Promise<void>((resolve) => { release = resolve; });
    let connection: AbortSignal | null | undefined;
    labelResponse = (catalog, query, signal) => {
      if (catalog !== 'order_types') return undefined;
      if (!query.has('offset')) return Response.json({ elements: firstPage });
      connection = signal;
      return new Response(new ReadableStream<Uint8Array>({
        async pull(controller) {
          entered();
          await unblockBody;
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ elements: firstPage.slice(-1) })));
          controller.close();
        },
      }, { highWaterMark: 0 }));
    };
    cloverOrders = [
      cloverOrder('A-UNRESOLVED', now - 5 * min, { title: 'Table 4', orderType: { id: 'LATER-LABEL' }, payments: { elements: [] } }),
      cloverOrder('B-KNOWN', now - 5 * min, { title: 'Table 5', orderType: { id: 'KNOWN' }, payments: { elements: [] } }),
    ];
    const finished = vi.fn();
    const pending = importCloverPlatformOrders(MID, { now }).then((result) => { finished(result); return result; });
    try {
      await Promise.race([bodyStarted, pending.then(() => { throw new Error('The later label response body was not read'); })]);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(connection?.aborted).toBe(true);
      expect(finished).toHaveBeenCalledWith(expect.objectContaining({
        imported: 1, posOrderIds: ['B-KNOWN'], error: expect.stringContaining('current order page will be retried'),
      }));
      expect(await repo.getKv(sinceKey)).toBe(since);
      expect(labelRequests.filter((r) => r.catalog === 'order_types').map((r) => r.query.toString())).toEqual(['limit=200', 'limit=200&offset=199']);
    } finally {
      release();
      await pending;
      vi.useRealTimers();
    }
  });

  it('preserves the current window on provider errors and malformed results', async () => {
    const now = Date.now();
    const since = now - 2 * day;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    cloverOrders = [cloverOrder('OLDER', since + min)];
    orderResponse = () => new Response('{"error":"unavailable"}', { status: 503 });
    expect((await importCloverPlatformOrders(MID, { now })).error).toBeTruthy();
    expect(await repo.getKv(sinceKey)).toBe(since);
    orderResponse = () => new Response('{"unexpected":[]}');
    expect((await importCloverPlatformOrders(MID, { now })).error).toBeTruthy();
    expect(await repo.getKv(sinceKey)).toBe(since);
    orderResponse = () => new Response('{"elements":[{"id":"BROKEN"}]}');
    expect((await importCloverPlatformOrders(MID, { now })).error).toBeTruthy();
    expect(await repo.getKv(sinceKey)).toBe(since);

    orderResponse = undefined;
    expect((await importCloverPlatformOrders(MID, { now })).posOrderIds).toEqual(['OLDER']);
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
  });

  it.each([
    { catalog: 'order_types', channel: 'doordash', receipt: { orderType: { id: 'OT-DD' } }, failure: () => new Response(null, { status: 503 }) },
    { catalog: 'tenders', channel: 'uber_eats', receipt: { payments: { elements: [{ tender: { id: 'T-UBER' } }] } }, failure: () => Response.json({ unexpected: [] }) },
  ] as const)('keeps page progress and replays a receipt whose $catalog labels were unavailable', async ({ catalog, channel, receipt, failure }) => {
    const now = Date.now();
    const since = now - 10 * min;
    const placed = now - 5 * min;
    const repo = getRepo();
    const ordinary = { title: 'Table 4', payments: { elements: [] } };
    await repo.upsertStore({ channel, channelStoreId: 'fixture-store', brandName: 'Fixture brand', locationCode: 'FIXTURE_KITCHEN', cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
    await repo.setKv(sinceKey, since);
    cloverOrders = [
      ...Array.from({ length: 100 }, (_, i) => cloverOrder(`ORDER${String(i).padStart(4, '0')}`, placed, ordinary)),
      cloverOrder('ORDER0100', placed, { ...ordinary, ...receipt }),
      cloverOrder('ORDER0101', placed, { ...ordinary, orderType: { label: 'SkipTheDishes' } }),
      cloverOrder('ORDER0102', placed),
      cloverOrder('ORDER0103', placed, ordinary),
    ];
    labelResponse = (path) => path === catalog ? failure() : undefined;

    const interrupted = await importCloverPlatformOrders(MID, { now });
    expect.soft(interrupted).toMatchObject({ imported: 2, posOrderIds: ['ORDER0101', 'ORDER0102'], error: expect.stringContaining('platform labels are unavailable') });
    expect.soft(await repo.getKv(sinceKey)).toBe(since);
    expect.soft(await repo.getKv(windowKey)).toEqual({ since, until: now - 2 * min + 1, offset: 100, lastId: 'ORDER0099' });
    expect.soft(await repo.findOrder(channel, 'clover-ORDER0100')).toBeNull();
    expect(orderRequests.map((query) => query.get('offset'))).toEqual(['0', '99']);

    labelResponse = undefined;
    const recovered = await importCloverPlatformOrders(MID, { now: now + min });
    expect(recovered).toMatchObject({ imported: 1, posOrderIds: ['ORDER0100'] });
    expect(recovered.error).toBeUndefined();
    expect(orderRequests[2]?.get('offset')).toBe('99');
    expect(orderRequests[2]?.getAll('filter')).toEqual(orderRequests[1].getAll('filter'));
    expect(await repo.findOrder(channel, 'clover-ORDER0100')).toMatchObject({ viaPos: 'clover', locationCode: 'FIXTURE_KITCHEN', posOrderId: 'ORDER0100' });
    expect(await repo.getKv(sinceKey)).toBe(now - 2 * min + 1);
    expect((await importCloverPlatformOrders(MID, { now: now + 2 * min })).imported).toBe(0);
    expect(await repo.listOrders()).toHaveLength(3);
  });

  it('finishes a window when the label catalogs return empty successfully', async () => {
    const now = Date.now();
    cloverOrders = [cloverOrder('UNRECOGNIZED', now - 5 * min, { title: 'Table 4', orderType: { id: 'no-match' } })];
    labelResponse = () => Response.json({ elements: [] });
    const result = await importCloverPlatformOrders(MID, { now });
    expect(result.imported).toBe(0);
    expect(result.error).toBeUndefined();
    expect(await getRepo().getKv(sinceKey)).toBe(now - 2 * min + 1);
  });

  it('reports a saved cursor outside Clover’s documented history without acknowledging it', async () => {
    const now = Date.now();
    const since = now - 91 * day;
    const repo = getRepo();
    await repo.setKv(sinceKey, since);
    const result = await importCloverPlatformOrders(MID, { now });
    expect(result.error).toMatch(/90 days/);
    expect(orderRequests).toHaveLength(0);
    expect(await repo.getKv(sinceKey)).toBe(since);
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

  it('imports from the sole approved OAuth default into the mapped kitchen without exposing the order to another kitchen', async () => {
    await useOAuth();
    const store = await mapKitchen('synthetic-default-store', 'KITCHEN_A', null);
    await mapKitchen('synthetic-pinned-store', 'KITCHEN_B', OTHER_MID);
    const now = Date.now();
    cloverOrders = [cloverOrder('OAUTHNATIVE', now - 5 * min, { orderType: { id: 'OT-DD' } })];

    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 1, posOrderIds: ['OAUTHNATIVE'] });
    const visible = await visibleKitchenOrders('test-kitchen-a', 'KITCHEN_A');
    expect(visible).toEqual([expect.objectContaining({ channelStoreId: store.channelStoreId, brandName: store.brandName, locationCode: 'KITCHEN_A', viaPos: 'clover', posOrderId: 'OAUTHNATIVE' })]);
    expect(visible[0]).not.toHaveProperty('raw');
    expect(await visibleKitchenOrders('test-kitchen-b', 'KITCHEN_B', 'KITCHEN_A')).toEqual([]);
  });

  it.each([
    { case: 'two same-provider unpinned kitchens', otherStatus: 'pending' as const, addOtherStore: true, locked: false },
    { case: 'two approved OAuth merchants', otherStatus: 'active' as const, addOtherStore: false, locked: false },
    { case: 'a protected unpinned store', otherStatus: 'pending' as const, addOtherStore: false, locked: true },
    { case: 'both a protected and an eligible unpinned store', otherStatus: 'pending' as const, addOtherStore: true, locked: true },
  ])('keeps a native order unassigned with $case', async ({ otherStatus, addOtherStore, locked }) => {
    await useOAuth(otherStatus);
    await mapKitchen('synthetic-default-store', 'KITCHEN_A', null, locked ? { menuLocked: true } : {});
    if (addOtherStore) await mapKitchen('synthetic-other-store', 'KITCHEN_B', null);
    const now = Date.now();
    cloverOrders = [cloverOrder('OAUTHUNKNOWN', now - 5 * min, { orderType: { id: 'OT-DD' } })];

    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 1 });
    const order = await getRepo().findOrder('doordash', 'clover-OAUTHUNKNOWN');
    expect(order?.channelStoreId).toBe(`clover:${MID}`);
    expect(order?.brandName).toBeUndefined();
    expect(order?.locationCode).toBeUndefined();
    expect(await visibleKitchenOrders('test-kitchen-a', 'KITCHEN_A')).toEqual([]);
  });

  it('keeps the configured default ahead of the sole OAuth default and preserves an explicit mapping', async () => {
    await useOAuth();
    vi.stubEnv('CLOVER_MERCHANT_ID', OTHER_MID);
    await mapKitchen('synthetic-env-store', 'KITCHEN_B', null);
    const store = await mapKitchen('synthetic-explicit-store', 'KITCHEN_A', MID);
    const now = Date.now();
    cloverOrders = [cloverOrder('EXPLICITNATIVE', now - 5 * min, { orderType: { id: 'OT-DD' } })];
    expect(await importCloverPlatformOrders(MID, { now })).toMatchObject({ imported: 1 });
    expect(await getRepo().findOrder('doordash', 'clover-EXPLICITNATIVE')).toMatchObject({ channelStoreId: store.channelStoreId, locationCode: 'KITCHEN_A' });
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
