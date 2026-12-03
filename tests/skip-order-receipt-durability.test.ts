import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/foodhub/webhooks/skip/orders/route';
import { INBOX, replayInboxEntry, sweepInbox, type InboxEntry } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';
import { getSkipOrderReceipt, SKIP_ORDER_INBOX } from '../lib/foodhub/skip-order-receipt';
import * as webhookUtils from '../lib/foodhub/webhook-utils';

const workers = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (work: () => Promise<unknown>) => { workers.push(work); },
}));

const secret = 'fixture-jet-durability';
const provider = vi.fn<typeof fetch>();
const clover = 'https://clover.example.test';
const jet = 'https://jet.example.test';
const orderId = 'fixture-durability-order';
const restaurant = 'fixture-durability-restaurant';
const owner = { username: 'fixture-owner', name: 'Fixture owner', source: 'dashboard' as const };

function assign(kitchen: 'A' | 'B') {
  return getRepo().upsertStore({
    channel: 'skip', channelStoreId: restaurant, locationCode: kitchen, brandName: `Fixture brand ${kitchen}`,
    cloverMerchantId: `REGISTER${kitchen}`, autoAccept: true, online: true, meta: {},
  });
}

function post(transmission = 'first-transmission') {
  const raw = JSON.stringify({
    id: orderId, posLocationId: restaurant, transmission_id: transmission,
    type: 'delivery-by-delivery-partner', created_at: new Date().toISOString(),
    items: [{ name: 'Fixture meal', price: 900, quantity: 1 }],
    payment: { items_in_cart: { inc_tax: 900, tax: 0 }, final: { inc_tax: 900, tax: 0 } },
  });
  const signature = createHmac('sha256', secret).update(raw).digest('base64');
  return POST(new NextRequest('http://hub.local/api/foodhub/webhooks/skip/orders', {
    method: 'POST', body: raw, headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${signature}` },
  }));
}

async function finishOnceInA() {
  expect(workers).toHaveLength(1);
  await workers.shift()!();
  expect((await getSkipOrderReceipt(orderId))?.status).toBe('done');
  const orders = await getRepo().listOrders();
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ externalOrderId: orderId, locationCode: 'A', status: 'accepted' });
  const writes = provider.mock.calls.filter(([, init]) => init?.method === 'POST').map(([url]) => String(url));
  expect(writes).toEqual([`${clover}/v3/merchants/REGISTERA/atomic_order/orders`, `${jet}/order/${orderId}/sent-to-pos-success`]);
}

beforeEach(async () => {
  workers.length = 0;
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
  vi.stubEnv('FOODHUB_POS_INJECTION', 'on');
  vi.stubEnv('FOODHUB_CLOVER_ORDER_TYPES', 'off');
  vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'off');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', secret);
  vi.stubEnv('SKIP_JET_API_KEY', 'fixture-jet-key');
  vi.stubEnv('SKIP_JET_BASE_URL', jet);
  vi.stubEnv('CLOVER_BASE_URL', clover);
  vi.stubEnv('CLOVER_MERCHANT_ID', 'REGISTERA');
  vi.stubEnv('CLOVER_ACCESS_TOKEN', 'fixture-token');
  provider.mockReset().mockImplementation(async (url, init) => {
    const target = String(url);
    if (target === `${clover}/v3/merchants/REGISTERA/atomic_order/orders` && init?.method === 'POST') {
      return Response.json({ id: 'fixture-clover-order' });
    }
    if (target.startsWith(`${clover}/v3/merchants/REGISTERA/orders`) && (!init?.method || init.method === 'GET')) {
      return Response.json({ elements: [] });
    }
    if (target === `${jet}/order/${orderId}/sent-to-pos-success` && init?.method === 'POST') {
      return new Response(null, { status: 204 });
    }
    throw new Error('Unexpected provider request');
  });
  vi.stubGlobal('fetch', provider);
  await assign('A');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(['read', 'write'] as const)('returns 503 when the initial receipt %s fails before commit', async (operation) => {
  const repo = getRepo();
  if (operation === 'read') vi.spyOn(repo, 'getDoc').mockRejectedValueOnce(new Error('Fixture read unavailable'));
  else vi.spyOn(repo, 'insertDocIfNew').mockRejectedValueOnce(new Error('Fixture write unavailable'));
  const response = await post();

  expect(response.status).toBe(503);
  expect(response.headers.get('Retry-After')).toBe('30');
  await sweepInbox({ now: Date.now() + 180_000 });
  expect(workers).toHaveLength(0);
  expect(await repo.listDocs(SKIP_ORDER_INBOX)).toEqual([]);
  expect(await repo.listOrders()).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});

it('reserves the first route through a lost insert acknowledgement without allowing a sweep or replay', async () => {
  const repo = getRepo();
  const insert = repo.insertDocIfNew.bind(repo);
  vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, doc) => {
    await insert(collection, doc);
    throw new Error('Fixture lost insert acknowledgement');
  });
  expect((await post()).status).toBe(503);
  expect(workers).toHaveLength(0);
  const reservation = await getSkipOrderReceipt(orderId);
  expect(reservation).toMatchObject({ status: 'refused', attempts: 0, skipRoute: { locationCode: 'A' } });
  if (!reservation) throw new Error('Missing reservation');
  await assign('B');
  expect((await sweepInbox({ now: Date.now() + 180_000 })).processed).toBe(0);
  expect((await replayInboxEntry(reservation.id, owner))?.status).toBe('refused');
  expect(provider).not.toHaveBeenCalled();

  expect((await post('second-transmission')).status).toBe(202);
  expect(await getSkipOrderReceipt(orderId)).toMatchObject({
    status: 'received', skipRoute: { locationCode: 'A' }, body: { raw: { transmission_id: 'first-transmission' } },
  });
  expect(workers).toHaveLength(1);
  await workers.shift()!();
  expect(await getSkipOrderReceipt(orderId)).toMatchObject({ status: 'failed', nextAt: null });
  expect(await repo.listOrders({ locationCodes: ['B'] })).toEqual([]);
  expect(provider).not.toHaveBeenCalled();
});

it('confirms a committed ready transition after its acknowledgement is lost and starts one worker', async () => {
  const repo = getRepo();
  const replace = repo.replaceDocIfUnchanged.bind(repo);
  vi.spyOn(repo, 'replaceDocIfUnchanged').mockImplementationOnce(async (collection, doc, expected) => {
    expect(await replace(collection, doc, expected)).toBe(true);
    throw new Error('Fixture lost ready acknowledgement');
  });
  const first = await post();
  expect(first.status).toBe(202);
  expect(await first.json()).toEqual({ OrderId: orderId });
  expect((await post()).status).toBe(202);
  expect(provider).not.toHaveBeenCalled();
  await finishOnceInA();
});

it('creates a new bound receipt when Skip redelivers after the earlier route returned 503', async () => {
  const repo = getRepo();
  const put = repo.putDocs.bind(repo);
  vi.spyOn(repo, 'putDocs').mockImplementationOnce(async (collection, docs) => {
    await put(collection, docs);
    throw new Error('Fixture lost the older generic write acknowledgement');
  });
  // Earlier releases used this generic queue for direct Skip orders. Exercise its actual 503/refusal path once.
  vi.spyOn(webhookUtils, 'queueOrder').mockImplementationOnce((order) => webhookUtils.saveThenProcess({
    channel: 'skip', kind: 'order', body: order, reference: order.externalOrderId,
  }));
  expect((await post()).status).toBe(503);
  const historical = await repo.listDocs<InboxEntry>(INBOX);
  expect(historical.map(({ data }) => data)).toMatchObject([{ kind: 'order', status: 'refused', reference: orderId }]);
  expect(await repo.listDocs(SKIP_ORDER_INBOX)).toEqual([]);
  expect(workers).toHaveLength(0);

  expect((await post()).status).toBe(202);
  expect(await getSkipOrderReceipt(orderId)).toMatchObject({ status: 'received', skipRoute: { locationCode: 'A' } });
  expect(await repo.listDocs(INBOX)).toEqual(historical);
  await finishOnceInA();
});
