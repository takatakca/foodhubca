import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as receiveFallback } from '../app/api/foodhub/webhooks/skip/failed/route';
import { POST as receiveOrder } from '../app/api/foodhub/webhooks/skip/orders/route';
import { parseSkipOrder } from '../lib/foodhub/adapters/skip';
import { INBOX, inboxSummary, replayInboxEntry, type InboxEntry } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';
import { SKIP_LIFECYCLE_INBOX, skipBackupReceiptId } from '../lib/foodhub/skip-cancel-receipt';
import { handleSkipBackup } from '../lib/foodhub/webhooks/skip';

const waiting = vi.hoisted(() => [] as Array<() => Promise<unknown>>);
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (work: () => Promise<unknown>) => { waiting.push(work); },
}));

const store = 'fixture-jet-restaurant';
const orderId = 'fixture-jet-order';
const secret = 'fixture-jet-hmac';
const provider = vi.fn<typeof fetch>();

async function mapStore(locationCode: string, brandName: string, restaurant = store) {
  await getRepo().upsertStore({
    channel: 'skip', channelStoreId: restaurant, locationCode, brandName,
    autoAccept: false, online: true, meta: {},
  });
}

function ordinaryOrder() {
  return {
    id: orderId, posLocationId: store, transmission_id: 'fixture-transmission',
    type: 'delivery-by-delivery-partner', created_at: new Date().toISOString(),
    items: [{ name: 'Fixture meal', price: 1000, quantity: 1 }],
    payment: { items_in_cart: { inc_tax: 1150, tax: 150 }, final: { inc_tax: 1150, tax: 150 } },
  };
}

function signedRequest(path: 'orders' | 'failed', body: unknown) {
  const raw = JSON.stringify(body);
  const signature = createHmac('sha256', secret).update(raw).digest('base64');
  return new NextRequest(`http://hub.local/api/foodhub/webhooks/skip/${path}`, {
    method: 'POST', body: raw, headers: { 'X-JET-Connect-Hash': `HMAC-SHA256 t=${Date.now()},signature=${signature}` },
  });
}

async function receiveOrdinaryOrder() {
  const response = await receiveOrder(signedRequest('orders', ordinaryOrder()));
  expect(response.status).toBe(202);
  expect(waiting).toHaveLength(1);
}

function notice(restaurant = store) {
  return { validationError: 'unknownReference', order: { orderId, restaurant: { id: restaurant }, items: [] } };
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', secret);
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubGlobal('__foodhubMem', undefined);
  waiting.length = 0;
  provider.mockReset().mockRejectedValue(new Error('Unexpected provider request'));
  vi.stubGlobal('fetch', provider);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(provider).not.toHaveBeenCalled();
});

it('materializes the tablet fallback at the first ordinary receipt destination when its worker is delayed', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  await receiveOrdinaryOrder();
  await mapStore('KITCHEN_B', 'Second brand');
  expect(await getRepo().listOrders()).toEqual([]);

  await Promise.all([handleSkipBackup(notice()), handleSkipBackup(notice())]);

  const orders = await getRepo().listOrders();
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ locationCode: 'KITCHEN_A', brandName: 'First brand', status: 'failed' });
  expect(await getRepo().listOrders({ locationCodes: ['KITCHEN_B'] })).toEqual([]);
  const events = await getRepo().listEvents(orders[0].id);
  expect(events.filter((event) => event.type === 'routed_to_skip_tablet')).toHaveLength(1);
});

it('holds a fallback naming a different restaurant before the ordinary order worker has run', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  await mapStore('KITCHEN_B', 'Second brand', 'other-restaurant');
  await receiveOrdinaryOrder();

  await expect(handleSkipBackup(notice('other-restaurant'))).rejects.toThrow(/store|restaurant/i);
  expect(await getRepo().listOrders()).toEqual([]);
});

it('keeps a store unmapped at receipt out of a kitchen assigned after receipt', async () => {
  await receiveOrdinaryOrder();
  await mapStore('KITCHEN_B', 'Second brand');

  await expect(handleSkipBackup(notice())).rejects.toThrow(/store/);
  expect(await getRepo().listOrders()).toEqual([]);
});

it('holds an earlier ordinary receipt without a recorded route when a backup worker arrives first', async () => {
  const normalized = parseSkipOrder(ordinaryOrder());
  const at = new Date().toISOString();
  const entry: InboxEntry = {
    id: 'legacy-ordinary', channel: 'skip', kind: 'order', reference: orderId,
    status: 'received', receivedAt: at, updatedAt: at, attempts: 0, body: normalized,
  };
  await getRepo().putDocs(INBOX, [{ id: entry.id, key: entry.status, at, data: entry }]);
  await mapStore('KITCHEN_B', 'Second brand');

  await expect(handleSkipBackup(notice())).rejects.toThrow(/earlier|original/i);
  expect(await getRepo().listOrders()).toEqual([]);
});

it('exposes a pending fallback only in the original kitchen before either worker processes the order', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  await receiveOrdinaryOrder();
  await mapStore('KITCHEN_B', 'Second brand');
  const body = notice();
  const response = await receiveFallback(signedRequest('failed', body));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(body);
  expect(waiting).toHaveLength(2);

  const scoped = (kitchen: string) => inboxSummary({ withBodies: true, locations: [kitchen] });
  const receipt = (await scoped('KITCHEN_A')).entries.find((entry) => entry.kind === 'skip_backup');
  expect(receipt?.body).toEqual(body);
  if (!receipt) throw new Error('Missing original kitchen receipt');
  expect((await scoped('KITCHEN_B')).entries).toEqual([]);
  expect(await replayInboxEntry(receipt.id, {
    username: 'fixture', name: 'Fixture manager', source: 'dashboard', locations: ['KITCHEN_B'],
  })).toBeNull();
  expect(await getRepo().listOrders()).toEqual([]);
});

it('keeps a fallback received before any ordinary order with its first kitchen after reassignment', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(200);
  await mapStore('KITCHEN_B', 'Second brand');
  const pending = (kitchen: string) => inboxSummary({ withBodies: true, locations: [kitchen] });
  expect.soft((await pending('KITCHEN_A')).entries).toHaveLength(1);
  expect.soft((await pending('KITCHEN_B')).entries).toEqual([]);
  await waiting[0]();
  expect(await getRepo().listOrders()).toMatchObject([{ locationCode: 'KITCHEN_A', brandName: 'First brand', status: 'failed' }]);
});

it('keeps the first route when the ordinary worker runs before the earlier backup worker', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(200);
  await mapStore('KITCHEN_B', 'Second brand');
  expect((await receiveOrder(signedRequest('orders', ordinaryOrder()))).status).toBe(202);
  expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(200);
  expect(waiting).toHaveLength(3);
  await waiting[1]();
  await waiting[0]();
  await waiting[2]();
  const orders = await getRepo().listOrders();
  expect(orders).toMatchObject([{ locationCode: 'KITCHEN_A', brandName: 'First brand', status: 'failed' }]);
  const events = await getRepo().listEvents(orders[0].id);
  expect(events.filter(e => e.type === 'routed_to_skip_tablet')).toHaveLength(1);
  expect(events.some(e => e.type === 'printed')).toBe(false);
});

it('keeps a restaurant missing at fallback receipt out of a kitchen assigned later', async () => {
  expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(200);
  await mapStore('KITCHEN_B', 'Second brand');
  expect((await receiveOrder(signedRequest('orders', ordinaryOrder()))).status).toBe(202);
  await Promise.all(waiting.map(worker => worker()));
  expect(await getRepo().listOrders()).toEqual([]);
  expect((await inboxSummary({ withBodies: true, locations: ['KITCHEN_B'] })).entries).toEqual([]);
  expect((await inboxSummary({ withBodies: true })).entries.find(e => e.kind === 'skip_backup')).toMatchObject({
    status: 'failed', skipRoute: null, nextAt: null,
  });
});

it('preserves the original kitchen after losing the shared binding write acknowledgement', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  const repo = getRepo();
  const insert = repo.insertDocIfNew.bind(repo);
  const fault = vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, doc) => {
    expect(collection).toBe('skip_intake_routes');
    await insert(collection, doc);
    throw new Error('Synthetic acknowledgement loss');
  });
  try {
    expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(503);
  } finally { fault.mockRestore(); }
  expect(waiting).toHaveLength(0);
  await mapStore('KITCHEN_B', 'Second brand');
  expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(200);
  await waiting[0]();
  expect(await repo.listOrders()).toMatchObject([{ locationCode: 'KITCHEN_A', status: 'failed' }]);
});

it.each(['ordinary', 'fallback'] as const)('converges on one durable destination with %s intake racing a move', async (first) => {
  await mapStore('KITCHEN_A', 'First brand');
  const repo = getRepo();
  const insert = repo.insertDocIfNew.bind(repo);
  let signal!: () => void;
  let resume!: () => void;
  const reading = new Promise<void>(resolve => { signal = resolve; });
  const permit = new Promise<void>(resolve => { resume = resolve; });
  const hook = vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, doc) => {
    expect(collection).toBe('skip_intake_routes');
    signal();
    await permit;
    return insert(collection, doc);
  });
  const ordinary = () => receiveOrder(signedRequest('orders', ordinaryOrder()));
  const fallback = () => receiveFallback(signedRequest('failed', notice()));
  const delayed = first === 'ordinary' ? ordinary() : fallback();
  try {
    await reading;
    await mapStore('KITCHEN_B', 'Second brand');
    const winner = await (first === 'ordinary' ? fallback() : ordinary());
    expect(winner.status).toBe(first === 'ordinary' ? 200 : 202);
  } finally {
    resume();
    hook.mockRestore();
  }
  expect((await delayed).status).toBe(first === 'ordinary' ? 202 : 200);
  const retained = (await inboxSummary({ withBodies: true, locations: ['KITCHEN_B'] })).entries;
  expect(retained).toHaveLength(2);
  expect(retained.map(e => e.skipRoute?.locationCode)).toEqual(['KITCHEN_B', 'KITCHEN_B']);
  expect((await inboxSummary({ withBodies: true, locations: ['KITCHEN_A'] })).entries).toEqual([]);
  await Promise.all(waiting.map(worker => worker()));
  expect(await repo.listOrders()).toMatchObject([{ locationCode: 'KITCHEN_B', status: 'failed' }]);
});

async function oldBackup(at: string) {
  const id = skipBackupReceiptId({ externalOrderId: orderId, channelStoreId: store });
  const entry: InboxEntry = { id, channel: 'skip', kind: 'skip_backup', reference: orderId, body: notice(),
    status: 'received', receivedAt: at, updatedAt: at, attempts: 0 };
  await getRepo().putDocs(SKIP_LIFECYCLE_INBOX, [{ id, at, key: entry.status, data: entry }]);
  return id;
}

it('retains the earlier ordinary receipt as proof for a legacy backup after it materializes the order', async () => {
  await mapStore('KITCHEN_A', 'First brand');
  await receiveOrdinaryOrder();
  const original = (await inboxSummary({ withBodies: true })).entries[0];
  const backupAt = new Date(Date.parse(original.receivedAt) + 1).toISOString();
  const id = await oldBackup(backupAt);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(backupAt) + 10_000);
  try {
    const actor = { username: 'fixture', name: 'Manager', source: 'dashboard' as const, locations: ['KITCHEN_A'] };
    expect((await replayInboxEntry(id, actor))?.status).toBe('done');
    await waiting[0]();
    const saved = (await getRepo().listOrders())[0];
    expect(saved).toMatchObject({ locationCode: 'KITCHEN_A', status: 'failed' });
    expect(Date.parse(saved.createdAt)).toBeGreaterThan(Date.parse(backupAt));
    expect((await replayInboxEntry(id, actor))?.status).toBe('done');
    expect((await getRepo().listEvents(saved.id)).filter(e => e.type === 'routed_to_skip_tablet')).toHaveLength(1);
  } finally { vi.useRealTimers(); }
});

it('holds a legacy backup with no earlier store evidence after an ordinary receipt arrives from a later mapping', async () => {
  const legacy = await oldBackup('2020-01-01T00:00:00.000Z');
  await mapStore('KITCHEN_B', 'Second brand');
  await receiveOrdinaryOrder();
  await waiting[0]();
  const actor = { username: 'fixture', name: 'Manager', source: 'dashboard' as const };
  expect(await replayInboxEntry(legacy, { ...actor, locations: ['KITCHEN_B'] })).toBeNull();
  expect((await replayInboxEntry(legacy, actor))?.status).toBe('failed');
  expect(await getRepo().listOrders()).toEqual([]);
});

it('keeps a fallback off a known ticket from another register within the same kitchen', async () => {
  const repo = getRepo();
  await repo.upsertStore({ channel: 'skip', channelStoreId: store, locationCode: 'KITCHEN_A', brandName: 'First brand',
    cloverMerchantId: 'fixture-register-A', autoAccept: false, online: true, meta: {} });
  expect((await receiveFallback(signedRequest('failed', notice()))).status).toBe(200);
  const raw = parseSkipOrder(ordinaryOrder());
  if (!raw) throw new Error('Invalid fixture');
  const { order } = await repo.insertOrderIfNew({ ...raw, locationCode: 'KITCHEN_A', brandName: 'First brand' });
  await repo.patchOrder(order.id, { posMerchantId: 'fixture-register-B' }, { posOrderId: 'fixture-other-ticket', status: 'ready' });
  await waiting[0]();
  expect(await repo.listEvents(order.id)).toEqual([]);
  expect(await repo.getOrder(order.id)).toMatchObject({ posOrderId: 'fixture-other-ticket', status: 'ready' });
  expect((await inboxSummary({ withBodies: true, locations: ['KITCHEN_A'] })).entries).toEqual([]);
  expect((await inboxSummary({ withBodies: true })).entries).toMatchObject([{ status: 'failed', nextAt: null }]);
});
