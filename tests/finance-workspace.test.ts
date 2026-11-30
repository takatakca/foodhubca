// Real authenticated finance reads: workspace filters change reported money, never authorization or the ledger boundary.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as reconGet } from '../app/api/foodhub/recon/route';
import { GET as casesGet } from '../app/api/foodhub/recon/cases/route';
import { GET as importsGet } from '../app/api/foodhub/recon/imports/route';
import { GET as payoutsGet } from '../app/api/foodhub/recon/payouts/route';
import { GET as ledgerGet } from '../app/api/foodhub/recon/ledger/route';
import { sessionCookieFor } from '../lib/foodhub/auth';
import { COL, importStatement, syncCases, reconcile, type ReconCase } from '../lib/foodhub/recon/engine';
import { getRepo } from '../lib/foodhub/repo';
import type { ChannelKey, NormalizedOrder } from '../lib/foodhub/types';

const at = '2026-09-10T16:00:00.000Z';
const range = 'from=2026-09-01&to=2026-09-30';
const enc = (s: string) => new TextEncoder().encode(s);
const actor = { username: 'test', name: 'Test', source: 'dashboard' as const };
const uberHeader = 'Order ID,Workflow ID,Order Status,Order Date,Payout Date,Sales (excluding tax),Tax on Sales,Marketplace fee,Tax on Marketplace fee,Other payments,Other payments description,Total payout,Payout reference ID';
const ddHeader = 'Timestamp local date,Transaction type,DoorDash order ID,Merchant Store ID,Subtotal,Subtotal tax passed to merchant,Commission,Error charges,Net total,Payout date';

async function addOrder(id: string, channel: ChannelKey, brandName: string, locationCode: string, options: Partial<Pick<NormalizedOrder, 'displayId' | 'viaPos' | 'viaHub' | 'channelStoreId' | 'raw'>> & { createdAt?: string } = {}) {
  const order: NormalizedOrder & { locationCode: string; createdAt: string } = {
    channel, marketplace: channel, externalOrderId: id, displayId: id.toUpperCase(), channelStoreId: `${channel}-${brandName}-${locationCode}`,
    brandName, locationCode, fulfillment: 'delivery', placedAt: at, createdAt: at, currency: 'CAD', subtotal: 20, tax: 2.99, total: 22.99,
    deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {}, ...options,
  };
  const { order: saved } = await getRepo().insertOrderIfNew(order);
  await getRepo().updateOrder(saved.id, { status: 'completed' });
  return saved.id;
}

async function seed() {
  await addOrder('uber-a-ndg', 'uber_eats', 'Brand A', 'NDG');
  await addOrder('uber-a-verdun', 'uber_eats', 'Brand A', 'VERDUN');
  await addOrder('uber-b-ndg', 'uber_eats', 'Brand B', 'NDG');
  await addOrder('dd-a-ndg', 'doordash', 'Brand A', 'NDG');
  await importStatement({ fileName: 'uber.csv', bytes: enc([
    uberHeader,
    'UBER-A-NDG,uber-a-ndg,Completed,2026-09-10,2026-09-17,20,2.99,-5,-0.75,0,,12.24,P-U',
    'UBER-A-VERDUN,uber-a-verdun,Completed,2026-09-10,2026-09-17,20,2.99,-5,-0.75,0,,10.24,P-U',
    'UBER-B-NDG,uber-b-ndg,Completed,2026-09-10,2026-09-17,20,2.99,-5,-0.75,0,,9.24,P-U',
    'UNKNOWN,uber-unknown,Completed,2026-09-10,2026-09-17,20,2.99,-5,-0.75,0,,17.24,P-U',
    ',,,,2026-09-17,0,0,0,0,-15,Ads campaign,-15,P-U',
  ].join('\n')), actor });
  await importStatement({ fileName: 'dd.csv', bytes: enc([
    ddHeader, '2026-09-10,DELIVERY,dd-a-ndg,dd-store,20,2.99,-5,0,8.24,2026-09-17',
  ].join('\n')), actor });
  await syncCases(await reconcile({ from: '2026-09-01T00:00:00Z', to: '2026-10-01T00:00:00Z' }), actor);
}

async function request(query: string, cookie = '', path = '/api/foodhub/recon') {
  return new Request(`https://hub.test${path}?${query}`, { headers: cookie ? { cookie } : {} });
}

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  process.env.SESSION_SECRET = 'finance-workspace-test-secret-0123456789-abcdef';
  process.env.DASHBOARD_PASSWORD = 'finance-workspace-owner-password';
  (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
});
afterEach(() => vi.restoreAllMocks());

describe('finance workspace API reads', () => {
  it('intersects platform, brand and kitchen, with only their order money and channel summaries', async () => {
    await seed();
    const cookie = (await sessionCookieFor(null, 'password')).split(';')[0];
    const response = await reconGet(await request(`${range}&channels=uber_eats&brands=Brand%20A&locations=NDG`, cookie), {});
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.orders.map((o: { ref: string }) => o.ref)).toEqual(['uber-a-ndg']);
    expect(body.channels.map((c: { channel: string }) => c.channel)).toEqual(['uber_eats']);
    expect(body.totals).toMatchObject({ orders: 1, paid: 12.24, missingMoney: 5, unknownOrders: 0, otherCharges: 0 });
    expect(body.other).toEqual([]);
    expect(body.unmatched).toEqual([]);

    const allRestaurants = await (await reconGet(await request(`${range}&channels=uber_eats`, cookie), {})).json();
    expect(allRestaurants.orders).toHaveLength(3);
    expect(allRestaurants.totals).toMatchObject({ paid: 31.72, missingMoney: 20, unknownOrders: 1, otherCharges: -15 });
    expect(allRestaurants.other).toHaveLength(1);
    const skip = await (await reconGet(await request(`${range}&channels=skip`, cookie), {})).json();
    expect(skip.imports).toBe(0);
    expect(skip.totals.paid).toBe(0);
  });

  it('filters disputes across the same dimensions and keeps unassigned disputes in the full platform view', async () => {
    await seed();
    const cookie = (await sessionCookieFor(null, 'password')).split(';')[0];
    const all = await (await casesGet(await request('channels=uber_eats', cookie), {})).json();
    expect(all.cases).toHaveLength(4);
    expect(all.cases.some((c: { type: string }) => c.type === 'unknown_order')).toBe(true);
    const scoped = await (await casesGet(await request('channels=uber_eats&brands=Brand%20A&locations=NDG&status=open', cookie), {})).json();
    expect(scoped.cases).toHaveLength(1);
    expect(scoped.cases[0]).toMatchObject({ ref: 'UBER-A-NDG', amount: 5, brandName: 'Brand A', locationCode: 'NDG' });
    expect((await getRepo().listDocs(COL.cases, {}))).toHaveLength(5); // a read never closes or deletes the other platform's cases
  });

  it('limits statement lists, bank payouts and ledger entries to the selected platform', async () => {
    await seed();
    const cookie = (await sessionCookieFor(null, 'password')).split(';')[0];
    const imported = await (await importsGet(await request('channels=doordash', cookie), {})).json();
    expect(imported.imports).toHaveLength(1);
    expect(imported.imports[0].channel).toBe('doordash');
    const payouts = await (await payoutsGet(await request(`${range}&channels=doordash`, cookie), {})).json();
    expect(payouts.payouts).toHaveLength(1);
    expect(payouts.payouts[0]).toMatchObject({ channel: 'doordash', net: 8.24 });
    const ledger = await (await ledgerGet(await request(`${range}&channels=doordash`, cookie), {})).json();
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0].channel).toBe('doordash');
    expect(ledger.entries[0].balanced).toBe(true);
  });

  it('keeps authentication, role and all-location finance restrictions even for a scoped query', async () => {
    const query = `${range}&channels=uber_eats&locations=NDG`;
    expect((await reconGet(await request(query), {})).status).toBe(401);
    await getRepo().saveUser({ username: 'local-analyst', name: 'Local analyst', role: 'analyst', locations: ['NDG'], active: true, passwordHash: null });
    const user = (await getRepo().getUser('local-analyst'))!;
    const localCookie = (await sessionCookieFor(user, 'otp')).split(';')[0];
    for (const get of [reconGet, casesGet, importsGet, payoutsGet, ledgerGet]) {
      expect((await get(await request(query, localCookie), {})).status).toBe(403);
    }
    await getRepo().saveUser({ username: 'cook', name: 'Cook', role: 'operator', locations: [], active: true, passwordHash: null });
    const cookCookie = (await sessionCookieFor((await getRepo().getUser('cook'))!, 'otp')).split(';')[0];
    expect((await reconGet(await request(query, cookCookie), {})).status).toBe(403);
  });
});

async function doorDashStatement(lines: string[]) {
  await importStatement({ fileName: 'transactions.csv', bytes: enc([`${ddHeader},Merchant delivery ID`, ...lines].join('\n')), actor });
}

async function doorDashRecon(query = range) {
  const cookie = (await sessionCookieFor(null, 'password')).split(';')[0];
  const response = await reconGet(await request(`${query}&channels=doordash`, cookie), {});
  expect(response.status).toBe(200);
  return await response.json() as Awaited<ReturnType<typeof reconcile>>;
}

async function mappedDoorDashKitchens() {
  for (const [locationCode, platformStoreId] of [['NDG', '10190001'], ['VERDUN', '10190002']]) {
    await getRepo().upsertStore({ channel: 'doordash', channelStoreId: `doordash-Brand A-${locationCode}`, brandName: 'Brand A',
      locationCode, cloverMerchantId: null, autoAccept: false, online: true, meta: { platformStoreId } });
  }
}

describe('DoorDash payout identity across kitchen and date filters', () => {
  it.each(['', 'Brand A', 'Brand A NDG'])('keeps a reused display reference unmatched with store value %j', async (storeRef) => {
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'SHARED' });
    await addOrder('provider-west', 'doordash', 'Brand A', 'VERDUN', { displayId: 'SHARED' });
    await doorDashStatement([`2026-09-10,DELIVERY,SHARED,${storeRef},20,2.99,-5,0,8.24,2026-09-17,`]);

    const unscoped = await doorDashRecon();
    expect(unscoped.orders).toHaveLength(2);
    expect(unscoped.orders.every(order => order.actual === null)).toBe(true);
    expect(unscoped.orders.map(order => order.status)).toEqual(['review', 'review']);
    expect(unscoped.totals).toMatchObject({ paid: 0, missingMoney: 0, unknownOrders: 1 });
    expect(unscoped.unmatched).toEqual([expect.objectContaining({ ref: 'SHARED', storeRef: storeRef || null, net: 8.24 })]);
    for (const location of ['NDG', 'VERDUN']) {
      const scoped = await doorDashRecon(`${range}&locations=${location}`);
      expect(scoped.orders).toEqual([expect.objectContaining({ locationCode: location, actual: null })]);
      expect(scoped.totals.paid).toBe(0);
      expect(scoped.unmatched).toEqual([]);
    }
  });

  it('matches an exact provider store number, never its prefix', async () => {
    await mappedDoorDashKitchens();
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'SHARED' });
    await addOrder('provider-west', 'doordash', 'Brand A', 'VERDUN', { displayId: 'SHARED' });
    await doorDashStatement([
      '2026-09-10,DELIVERY,SHARED,10190001,20,2.99,-5,0,8.24,2026-09-17,',
      '2026-09-10,DELIVERY,SHARED,101900019,20,2.99,-5,0,11.24,2026-09-17,',
    ]);

    const result = await doorDashRecon();
    expect(result.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ locationCode: 'NDG', actual: 8.24 }), expect.objectContaining({ locationCode: 'VERDUN', actual: null }),
    ]));
    expect(result.unmatched).toEqual([expect.objectContaining({ net: 11.24 })]);
  });

  it('reserves a full provider ID before consulting local orders in the visible date range', async () => {
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'SHARED' });
    await addOrder('provider-west', 'doordash', 'Brand A', 'VERDUN', { createdAt: '2026-09-11T16:00:00.000Z' });
    await doorDashStatement(['2026-09-10,DELIVERY,provider-west,,20,2.99,-5,0,8.24,2026-09-17,SHARED']);

    const east = await doorDashRecon('from=2026-09-10&to=2026-09-10&locations=NDG');
    expect(east.orders).toEqual([expect.objectContaining({ ref: 'provider-east', actual: null })]);
    const west = await doorDashRecon(`${range}&locations=VERDUN`);
    expect(west.orders).toEqual([expect.objectContaining({ ref: 'provider-west', actual: 8.24 })]);
    const narrowAllStores = await doorDashRecon('from=2026-09-10&to=2026-09-10');
    expect(narrowAllStores.unmatched).toEqual([]);
  });

  it('leaves opposing exact store and order evidence unmatched', async () => {
    await mappedDoorDashKitchens();
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG');
    await doorDashStatement(['2026-09-10,DELIVERY,provider-east,10190002,20,2.99,-5,0,8.24,2026-09-17,other-reference']);

    const result = await doorDashRecon();
    expect(result.orders).toEqual([expect.objectContaining({ ref: 'provider-east', actual: null, status: 'review' })]);
    expect(result.unmatched).toEqual([expect.objectContaining({ ref: 'provider-east', alternateRef: 'other-reference', storeRef: '10190002', net: 8.24 })]);
  });

  it('preserves a unique direct short reference within one day and keeps a Clover title clue unresolved', async () => {
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'DIRECT' });
    await addOrder('clover-mirror-only', 'doordash', 'Brand A', 'VERDUN', { displayId: 'CLOVER01', viaPos: 'clover' });
    await doorDashStatement([
      '2026-09-11,DELIVERY,DIRECT,,20,2.99,-5,0,8.24,2026-09-17,',
      '2026-09-12,DELIVERY,DIRECT,,20,2.99,-5,0,9.24,2026-09-17,',
      '2026-09-10,DELIVERY,CLOVER01,,20,2.99,-5,0,10.24,2026-09-17,',
    ]);

    const result = await doorDashRecon();
    expect(result.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'provider-east', actual: 8.24 }), expect.objectContaining({ ref: 'clover-mirror-only', actual: null }),
    ]));
    expect(result.unmatched).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'DIRECT', net: 9.24 }), expect.objectContaining({ ref: 'CLOVER01', net: 10.24 }),
    ]));
  });

  it('keeps only genuinely missing mature orders eligible for a dispute', async () => {
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'SHARED' });
    await addOrder('provider-west', 'doordash', 'Brand A', 'VERDUN', { displayId: 'SHARED' });
    await addOrder('provider-missing', 'doordash', 'Brand A', 'NDG', { displayId: 'ABSENT' });
    await doorDashStatement(['2026-09-10,DELIVERY,SHARED,,20,2.99,-5,0,8.24,2026-09-17,']);
    const result = await reconcile({ from: '2026-09-01T04:00:00Z', to: '2026-10-01T04:00:00Z', now: Date.parse('2026-10-20T16:00:00Z') });
    expect(result.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'provider-east', status: 'review' }),
      expect.objectContaining({ ref: 'provider-west', status: 'review' }),
      expect.objectContaining({ ref: 'provider-missing', status: 'missing' }),
    ]));
    const { opened, closed } = await syncCases(result, actor);
    expect({ opened, closed }).toEqual({ opened: 2, closed: 0 });
    const cases = await getRepo().listDocs<ReconCase>(COL.cases, {});
    expect(cases.map(({ data }) => [data.type, data.ref]).sort()).toEqual([['missing', 'ABSENT'], ['unknown_order', 'SHARED']]);
  });

  it('keeps short and competing full references under review if the global candidate read hits its cap', async () => {
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'SHORT' });
    await addOrder('provider-full', 'doordash', 'Brand A', 'NDG');
    await addOrder('provider-control', 'doordash', 'Brand A', 'NDG');
    await doorDashStatement([
      '2026-09-10,DELIVERY,SHORT,,20,2.99,-5,0,8.24,2026-09-17,',
      '2026-09-10,DELIVERY,provider-full,,20,2.99,-5,0,9.24,2026-09-17,possibly-outside-limit',
      '2026-09-10,DELIVERY,provider-control,,20,2.99,-5,0,10.24,2026-09-17,',
    ]);
    const repo = getRepo();
    const listOrders = repo.listOrders.bind(repo);
    const candidates = await listOrders();
    vi.spyOn(repo, 'listOrders').mockImplementation((filter) => filter?.limit === 100_000
      ? Promise.resolve([...candidates, ...Array<Awaited<ReturnType<typeof listOrders>>[number]>(100_000 - candidates.length).fill(candidates[0])]) : listOrders(filter));
    const result = await doorDashRecon();
    expect(result.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'provider-east', actual: null, status: 'review' }),
      expect.objectContaining({ ref: 'provider-full', actual: null, status: 'review' }),
      expect.objectContaining({ ref: 'provider-control', actual: 10.24 }),
    ]));
    expect(result.unmatched.map((line) => line.ref).sort()).toEqual(['SHORT', 'provider-full']);
    expect(result.totals).toMatchObject({ paid: 10.24, unknownOrders: 2 });
  });

  it('keeps local keys as clues and still accepts an independent full provider order ID', async () => {
    await addOrder('screen-fixture', 'doordash', 'Brand A', 'NDG', { displayId: 'ENTRÉE', viaHub: 'screen' });
    await addOrder('clover-old', 'doordash', 'Brand A', 'NDG', { raw: { cloverOrderId: 'old' } });
    await addOrder('relay-fixture', 'doordash', 'Brand A', 'NDG', { displayId: 'RELAYSH', viaHub: 'relay', channelStoreId: 'relay:fixture' });
    await addOrder('provider-west', 'doordash', 'Brand A', 'VERDUN');
    await doorDashStatement([
      '2026-09-10,DELIVERY,screen-fixture,,20,2.99,-5,0,8.24,2026-09-17,provider-west',
      '2026-09-10,DELIVERY,clover-old,,20,2.99,-5,0,9.24,2026-09-17,',
      '2026-09-10,DELIVERY,relay-fixture,,20,2.99,-5,0,10.24,2026-09-17,',
      '2026-09-10,DELIVERY,RELAYSH,relay:fixture,20,2.99,-5,0,11.24,2026-09-17,',
    ]);
    const result = await doorDashRecon();
    expect(result.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'provider-west', actual: 8.24 }),
      expect.objectContaining({ ref: 'clover-old', actual: null, status: 'review' }),
      expect.objectContaining({ ref: 'relay-fixture', actual: null, status: 'review' }),
    ]));
    expect(result.totals.unknownOrders).toBe(3);
  });

  it('attaches a same-store adjustment to a full match and shows the unsupported adjustment separately', async () => {
    await mappedDoorDashKitchens();
    await addOrder('provider-east', 'doordash', 'Brand A', 'NDG', { displayId: 'SHORT' });
    await doorDashStatement([
      '2026-09-10,DELIVERY,provider-east,10190001,20,2.99,-5,0,20,2026-09-17,',
      '2026-09-10,Refund,SHORT,10190001,20,2.99,-5,0,-2,2026-09-17,',
      '2026-09-10,Refund,SHORT,,20,2.99,-5,0,-3,2026-09-17,',
    ]);
    const result = await doorDashRecon();
    expect(result.orders).toEqual([expect.objectContaining({ actual: 18, refunds: -2, lines: 2 })]);
    expect(result.unmatched).toEqual([expect.objectContaining({ kind: 'refund', net: -3 })]);
  });

  it('only closes a legacy unmatched case when the same channel and day have a full match', async () => {
    await addOrder('provider-full', 'doordash', 'Brand A', 'NDG');
    await addOrder('provider-short-only', 'doordash', 'Brand A', 'NDG', { displayId: 'SHORT' });
    await doorDashStatement([
      '2026-09-10,DELIVERY,provider-full,,20,2.99,-5,0,20,2026-09-17,',
      '2026-09-10,DELIVERY,SHORT,,20,2.99,-5,0,20,2026-09-17,',
    ]);
    const pending: [string, ChannelKey, string, string][] = [
      ['exact', 'doordash', 'provider-full', '2026-09-10'], ['wrong-day', 'doordash', 'provider-full', '2026-09-11'],
      ['wrong-channel', 'uber_eats', 'provider-full', '2026-09-10'], ['short-only', 'doordash', 'provider-short-only', '2026-09-10'],
    ];
    await getRepo().putDocs<ReconCase>(COL.cases, pending.map(([id, channel, ref, orderDate]) => ({ id, at, key: channel,
      data: { id, channel, ref, orderDate, type: 'unknown_order', orderId: null, brandName: null, locationCode: null, amount: 20,
        status: 'open', notes: [], openedAt: at, updatedAt: at },
    })));
    const result = await reconcile({ from: '2026-09-01T04:00:00Z', to: '2026-10-01T04:00:00Z' });
    expect((await syncCases(result, actor)).closed).toBe(1);
    const cases = await getRepo().listDocs<ReconCase>(COL.cases, {});
    expect(cases.filter(({ data }) => data.status === 'resolved').map(({ id }) => id)).toEqual(['exact']);
  });
});
