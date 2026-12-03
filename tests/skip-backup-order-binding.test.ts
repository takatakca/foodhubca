import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as receiveFallback } from '../app/api/foodhub/webhooks/skip/failed/route';
import { POST as receiveOrder } from '../app/api/foodhub/webhooks/skip/orders/route';
import { parseSkipOrder } from '../lib/foodhub/adapters/skip';
import { INBOX, inboxSummary, replayInboxEntry, type InboxEntry } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';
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
