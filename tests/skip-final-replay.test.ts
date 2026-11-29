import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as replayInbox } from '../app/api/foodhub/inbox/route';
import { POST as finalWebhook } from '../app/api/foodhub/webhooks/skip/final/route';
import { parseSkipOrder } from '../lib/foodhub/adapters/skip';
import { hashPassword } from '../lib/foodhub/auth';
import { INBOX, type InboxEntry } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';

const { deferred } = vi.hoisted(() => ({ deferred: [] as Array<() => Promise<void>> }));
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<void>) => { deferred.push(task); },
}));

const AUTH = 'synthetic-jet-signing-key';
const PASSWORD = 'synthetic-replay-owner-password';
const STORE = 'fixture-skip-store';
const KITCHEN = 'FIXTURE_KITCHEN';
const fetchMock = vi.fn<typeof fetch>();

function payload(id = 'fixture-picked', total = 700) {
  return {
    id, posLocationId: STORE, created_at: new Date().toISOString(), type: 'collection',
    payment: { items_in_cart: { inc_tax: total, tax: 0 }, final: { inc_tax: total, tax: 0 } },
    items: [{ name: 'Fixture dish', plu: 'fixture-plu', quantity: 1, price: total }],
  };
}

async function signedFinal(body: ReturnType<typeof payload>) {
  const raw = JSON.stringify(body);
  const signature = createHmac('sha256', AUTH).update(raw).digest('base64');
  return finalWebhook(new NextRequest('http://hub.local/api/foodhub/webhooks/skip/final', {
    method: 'POST', body: raw, headers: { 'x-jet-connect-hash': `t=${Date.now()},signature=${signature}` },
  }));
}

async function sendFinal(body: ReturnType<typeof payload>, flush = true) {
  const response = await signedFinal(body);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ OrderId: body.id });
  if (flush) for (const task of deferred.splice(0)) await task();
}

const replay = (id: string, login = 'owner', field: 'id' | 'jobId' = 'jobId') => replayInbox(new Request('http://hub.local/api/foodhub/inbox', {
  method: 'POST', body: JSON.stringify({ [field]: id }),
  headers: { authorization: `Basic ${Buffer.from(`${login}:${PASSWORD}`).toString('base64')}` },
}), undefined);

async function latestJob() {
  const job = (await getRepo().listJobs(10)).find((row) => row.kind === 'webhook_unparsed');
  if (!job) throw new Error('The fixture notice was not retained');
  return job;
}

async function receipt() {
  const [stored] = await getRepo().listDocs<InboxEntry>(INBOX, { limit: 1 });
  if (!stored) throw new Error('The fixture receipt was not retained');
  return stored.data;
}

async function initialOrder(externalId: string, total: number) {
  const initial = parseSkipOrder(payload(externalId, total));
  if (!initial) throw new Error('The fixture order did not parse');
  const { order } = await getRepo().insertOrderIfNew({ ...initial, locationCode: KITCHEN });
  await getRepo().patchOrder(order.id, {}, { status: 'completed' });
  return order;
}

async function expectHeld(job: Awaited<ReturnType<typeof latestJob>>, orderId: string) {
  const result = await replay(job.id);
  expect(await getRepo().findOrder('skip', orderId)).toBeNull();
  expect(result.status).toBe(422);
  expect(await result.json()).toMatchObject({
    error: 'This Skip final-picked notice is kept for reconciliation and cannot be replayed as a new order.',
  });
  expect(await latestJob()).toEqual(job);
  expect(await getRepo().listDocs(INBOX, { limit: 10 })).toEqual([]);
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', AUTH);
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('FOODHUB_POS_INJECTION', 'off');
  vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubGlobal('__foodhubMem', undefined);
  fetchMock.mockReset().mockRejectedValue(new Error('Unexpected provider request'));
  vi.stubGlobal('fetch', fetchMock);
  await getRepo().upsertStore({
    channel: 'skip', channelStoreId: STORE, brandName: 'Fixture brand', locationCode: KITCHEN,
    autoAccept: false, online: true, meta: {},
  });
});

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  expect(deferred).toHaveLength(0);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Skip final-picked notification replay', () => {
  it('stores the signed reconciliation before acknowledging, even when the worker is interrupted', async () => {
    const body = payload('fixture-interrupted');
    const order = await initialOrder(body.id, 900);
    await sendFinal(body, false);
    expect(deferred.splice(0)).toHaveLength(1);
    expect(await getRepo().listDocs(INBOX, { limit: 10 })).toMatchObject([{
      key: 'received', data: { kind: 'skip_final', reference: body.id, body: { finalPicked: body } },
    }]);
    expect(await getRepo().getOrder(order.id)).toMatchObject({ total: 9 });
    const received = await receipt();
    expect((await replay(received.id, 'owner', 'id')).status).toBe(200);
    expect(await receipt()).toMatchObject({ status: 'done', orderId: order.id });
    expect(await getRepo().getOrder(order.id)).toMatchObject({ total: 7, status: 'completed' });
  });

  it('asks JET to resend when the valid final notice cannot be saved', async () => {
    vi.spyOn(getRepo(), 'insertDocIfAbsent').mockRejectedValueOnce(new Error('Synthetic receipt write unavailable'));
    const response = await signedFinal(payload('fixture-write-failed'));
    deferred.splice(0);
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('30');
  });

  it('keeps the original receipt when the committed insert response is lost and JET redelivers', async () => {
    const repo = getRepo();
    const insert = repo.insertDocIfAbsent.bind(repo);
    vi.spyOn(repo, 'insertDocIfAbsent').mockImplementationOnce(async (...args) => {
      await insert(...args);
      throw new Error('Synthetic commit response lost');
    });
    const body = payload('fixture-ambiguous');
    const order = await initialOrder(body.id, 900);
    expect((await signedFinal(body)).status).toBe(503);
    const original = await receipt();
    expect(original).toMatchObject({ status: 'received' });
    await sendFinal(body);
    expect(await receipt()).toEqual(original);
    expect(await repo.listDocs(INBOX)).toHaveLength(1);
    expect((await replay(original.id, 'owner', 'id')).status).toBe(200);
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 7 });
  });

  it('preserves an early final notice until the matching original order arrives', async () => {
    const body = payload();
    await sendFinal(body);
    const saved = await receipt();
    expect(saved).toMatchObject({ kind: 'skip_final', status: 'failed', body: { finalPicked: body }, nextAt: expect.any(String) });
    expect((await replay(saved.id, 'owner', 'id')).status).toBe(200);
    expect(await getRepo().findOrder('skip', body.id)).toBeNull();
    expect(await receipt()).toMatchObject({ status: 'failed' });
    const order = await initialOrder(body.id, 900);
    expect((await replay(saved.id, 'owner', 'id')).status).toBe(200);
    expect(await receipt()).toMatchObject({ status: 'done', orderId: order.id });
    expect(await getRepo().getOrder(order.id)).toMatchObject({ total: 7, status: 'completed' });
  });

  it.each([
    { request: {}, reason: 'Skip final picked order for an order Food Hub does not have (yet)' },
    { request: { label: 'skip final order fixture-picked' }, reason: 'Synthetic original processing fault' },
  ])('protects a legacy retained final notice with recognizable evidence', async ({ request, reason }) => {
    const body = payload();
    const job = await getRepo().addJob({
      kind: 'webhook_unparsed', channel: 'skip', status: 'error', reference: body.id,
      request: { body, ...request }, result: { reason },
    });
    await expectHeld(job, body.id);
  });

  it('keeps explicit provenance on a deferred handling failure of a signed final notice', async () => {
    const repo = getRepo();
    vi.spyOn(repo, 'findOrder').mockRejectedValueOnce(new Error('Synthetic final-order lookup outage'));
    const body = payload();
    await sendFinal(body);
    expect(await receipt()).toMatchObject({ kind: 'skip_final', status: 'failed', lastError: 'Synthetic final-order lookup outage', body: { finalPicked: body } });
    expect(await repo.findOrder('skip', body.id)).toBeNull();
  });

  it('scopes replay to the original order kitchen after the store is mapped elsewhere', async () => {
    const body = payload();
    const order = await initialOrder(body.id, 900);
    await sendFinal(body, false);
    deferred.splice(0);
    const saved = await receipt();
    const repo = getRepo();
    const store = await repo.findStore('skip', STORE);
    if (!store) throw new Error('Missing test store');
    await repo.updateStore(store.id, { locationCode: 'FIXTURE_OTHER' });
    await repo.saveUser({
      username: 'other-manager', name: 'Fixture manager', role: 'manager', locations: ['FIXTURE_OTHER'],
      active: true, passwordHash: hashPassword(PASSWORD),
    });
    await repo.saveUser({
      username: 'original-manager', name: 'Fixture original manager', role: 'manager', locations: [KITCHEN],
      active: true, passwordHash: hashPassword(PASSWORD),
    });
    expect((await replay(saved.id, 'other-manager', 'id')).status).toBe(404);
    expect(await receipt()).toEqual(saved);
    expect((await replay(saved.id, 'original-manager', 'id')).status).toBe(200);
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 7, status: 'completed', locationCode: KITCHEN });
  });

  it('keeps a signed notice with a conflicting store without mutating the original order', async () => {
    const order = await initialOrder('fixture-conflict', 900);
    await sendFinal({ ...payload(order.externalOrderId), posLocationId: 'foreign-fixture-store' });
    expect(await receipt()).toMatchObject({ status: 'failed', lastError: expect.stringContaining('stored order’s store') });
    expect(await getRepo().getOrder(order.id)).toMatchObject({ total: 9, status: 'completed' });
    expect(await getRepo().listEvents(order.id)).toEqual([]);
  });

  it('still replays retained initial-order input from its legitimate source', async () => {
    const body = payload('fixture-direct');
    const job = await getRepo().addJob({
      kind: 'webhook_unparsed', channel: 'skip', status: 'error', reference: body.id,
      request: { body }, result: { reason: 'JET Connect order could not be read earlier' },
    });
    expect((await replay(job.id)).status).toBe(200);
    expect(await getRepo().findOrder('skip', body.id)).toMatchObject({ locationCode: KITCHEN, status: 'new', total: 7 });
    expect(await latestJob()).toMatchObject({ id: job.id, status: 'done' });
  });

  it('applies a final correction once across an interrupted write, repeated delivery and newer correction', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const repo = getRepo();
    const order = await initialOrder('fixture-existing', 900);
    const first = payload(order.externalOrderId, 700);
    vi.spyOn(repo, 'patchOrder').mockRejectedValueOnce(new Error('Synthetic financial write interrupted'));
    await sendFinal(first);
    const interrupted = await receipt();
    expect(interrupted.status).toBe('failed');
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 9 });
    expect(await repo.listEvents(order.id)).toEqual([]);

    expect((await replay(interrupted.id, 'owner', 'id')).status).toBe(200);
    await sendFinal(first);
    expect(await repo.listDocs(INBOX)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1_000);
    await sendFinal(payload(order.externalOrderId, 800));
    await repo.deleteDocs(INBOX, [interrupted.id]);
    vi.setSystemTime(Date.now() + 1_000);
    await sendFinal(first);
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 8, status: 'completed', lines: order.lines });
    expect(await repo.listEvents(order.id)).toMatchObject([
      { type: 'skip_final_picked', detail: { previousTotal: 9, finalTotal: 7 } },
      { type: 'skip_final_picked', detail: { previousTotal: 7, finalTotal: 8 } },
    ]);
  });

  it('preserves a later correction when an earlier unprocessed receipt is replayed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const repo = getRepo();
    const order = await initialOrder('fixture-ordered', 900);
    const old = payload(order.externalOrderId, 700);
    await sendFinal(old, false);
    deferred.splice(0);
    const earlier = await receipt();
    vi.setSystemTime(Date.now() + 1_000);
    await sendFinal(payload(order.externalOrderId, 800));

    expect((await replay(earlier.id, 'owner', 'id')).status).toBe(200);
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 8, lines: order.lines });
    expect(await repo.listEvents(order.id)).toMatchObject([
      { type: 'skip_final_picked', detail: { previousTotal: 9, finalTotal: 8 } },
      { type: 'skip_final_picked', detail: { ignored: true } },
    ]);
  });

  it('rebuilds an interrupted audit from the stored correction before accepting newer totals', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const repo = getRepo();
    const order = await initialOrder('fixture-audit', 900);
    vi.spyOn(repo, 'addEvent').mockRejectedValueOnce(new Error('Synthetic audit write interrupted'));
    await sendFinal(payload(order.externalOrderId, 700));
    expect(await receipt()).toMatchObject({ status: 'failed' });
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 7 });
    expect(await repo.listEvents(order.id)).toEqual([]);

    vi.setSystemTime(Date.now() + 1_000);
    await sendFinal(payload(order.externalOrderId, 800));
    expect(await repo.getOrder(order.id)).toMatchObject({ total: 8, lines: order.lines });
    expect(await repo.listEvents(order.id)).toMatchObject([
      { type: 'skip_final_picked', detail: { previousTotal: 9, finalTotal: 7 } },
      { type: 'skip_final_picked', detail: { previousTotal: 7, finalTotal: 8 } },
    ]);
  });

});
