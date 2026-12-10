import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST as offlineWebhook } from '../app/api/foodhub/webhooks/skip/offline/route';
import { getRepo } from '../lib/foodhub/repo';
import { skipStatusBinding, skipStatusRequest } from '../lib/foodhub/store-availability/skip-status-request';

const { deferred } = vi.hoisted(() => ({ deferred: [] as Array<() => Promise<void>> }));
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (task: () => Promise<void>) => { deferred.push(task); },
}));

const SECRET = 'synthetic-skip-status-secret';
const RESTAURANT = 'fixture-skip-status';
const KITCHEN = 'FIXTURE_SKIP_KITCHEN';
const REGISTER = 'fixture-register';
const OLDER = '2030-03-01T12:00:01Z';
const LATER = '2030-03-01T07:00:02-05:00';
const noExternalFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('Unexpected provider network request'));

function notice(isOffline: boolean, timestamp?: string | number) {
  return {
    restaurantId: RESTAURANT,
    ...(timestamp === undefined ? {} : { lastChangedTimeStampUtc: timestamp }),
    delivery: { isOffline },
    collection: { isOffline },
  };
}

function documentedNotice(status: 'online' | 'offline', happenedAt: string) {
  return { restaurantID: RESTAURANT, status, reason: { code: status === 'offline' ? 'ignoredOrders' : 'none' }, happenedAt };
}

async function queue(payload: unknown, secret = SECRET) {
  const body = JSON.stringify(payload);
  const hash = createHmac('sha256', secret).update(body).digest('base64');
  return offlineWebhook(new NextRequest('http://hub.local/api/foodhub/webhooks/skip/offline', {
    method: 'POST', body, headers: { 'x-jet-connect-hash': `t=${Date.now()},signature=${hash}` },
  }));
}

async function acknowledged(payload: unknown) {
  const response = await queue(payload);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(payload);
  const work = deferred.shift();
  if (!work) throw new Error('Skip did not schedule the signed notice');
  return work;
}

async function post(payload: unknown) {
  await (await acknowledged(payload))();
}

async function mappedStore() {
  const store = await getRepo().findStore('skip', RESTAURANT);
  if (!store) throw new Error('Missing fixture Skip binding');
  return store;
}

async function holdWrite(payload: unknown) {
  const repo = getRepo();
  const updateStore = repo.updateStore.bind(repo);
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const proceed = new Promise<void>((resolve) => { release = resolve; });
  vi.spyOn(repo, 'updateStore').mockImplementationOnce(async (...args) => {
    enter();
    await proceed;
    return updateStore(...args);
  });
  const work = (await acknowledged(payload))();
  await entered;
  return async () => { release(); await work; };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2030-05-01T12:00:00Z'));
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', SECRET);
  vi.stubEnv('SKIP_WEBHOOK_API_KEY', '');
  vi.stubGlobal('__foodhubMem', undefined);
  noExternalFetch.mockClear();
  vi.stubGlobal('fetch', noExternalFetch);
  await getRepo().upsertStore({
    channel: 'skip', channelStoreId: RESTAURANT, locationCode: KITCHEN, brandName: 'Fixture brand',
    cloverMerchantId: REGISTER, autoAccept: false, online: true,
    meta: { doNotTouch: true, menuLocked: true, existing: 'original' },
  });
});

afterEach(() => {
  try {
    expect(deferred).toHaveLength(0);
    expect(noExternalFetch).not.toHaveBeenCalled();
  } finally {
    deferred.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it('rejects an incorrect signature before scheduling the Skip notice', async () => {
  expect((await queue(notice(true, OLDER), 'wrong-secret')).status).toBe(401);
  expect((await queue(documentedNotice('offline', OLDER), 'wrong-secret')).status).toBe(401);
  expect((await mappedStore()).online).toBe(true);
});

it('echoes the documented signed notification and orders both payload formats together', async () => {
  const outage = documentedNotice('offline', '2022-08-15T10:12:56.371917Z');
  await post(outage);
  const paused = await mappedStore();
  expect(paused).toMatchObject({ online: false, meta: { skipOfflineNotice: outage } });
  await post(notice(false, '2022-08-15T06:12:56.371916-04:00'));
  await post(notice(false, '2022-08-15T10:12:56.3719170Z'));
  expect(await mappedStore()).toEqual(paused);

  const reopened = notice(false, '2022-08-15T10:12:56.371918Z');
  await post(reopened);
  const current = await mappedStore();
  expect(current).toMatchObject({ online: true, meta: { skipOfflineNotice: reopened } });
  await post(outage);
  expect(await mappedStore()).toEqual(current);
  expect((await getRepo().listActivity()).map((entry) => entry.action).sort()).toEqual(['platform_online', 'platform_paused']);
});

it('retains the ordering of a previously stored legacy notice with extra documented fields', async () => {
  const store = await mappedStore();
  const stored = await getRepo().updateStore(store.id, {
    online: false,
    meta: { ...store.meta, skipOfflineNotice: { ...notice(true, LATER), status: 'online', happenedAt: '2020-01-01T00:00:00Z' } },
  });
  await post(documentedNotice('online', OLDER));
  expect(await mappedStore()).toEqual(stored);
  expect(await getRepo().listActivity()).toEqual([]);
});

const documentedOffline = documentedNotice('offline', OLDER);
it.each([
  { ...documentedOffline, restaurantId: RESTAURANT },
  { ...documentedOffline, delivery: { isOffline: false } },
  { ...documentedOffline, restaurantID: 17 },
  { ...documentedOffline, status: 'unknown' },
  { ...documentedOffline, reason: undefined },
  { ...documentedOffline, reason: {} },
  { ...documentedOffline, happenedAt: '2030-03-01T12:00:01' },
  { ...notice(false, LATER), status: 'offline' },
])('rejects an ambiguous or invalid documented status without touching the store (%j)', async (payload) => {
  const before = await mappedStore();
  expect((await queue(payload)).status).toBe(400);
  expect(await mappedStore()).toEqual(before);
  expect(await getRepo().listActivity()).toEqual([]);
});

it('retains a dated outage after an older signed reopening and then applies a newer reopening', async () => {
  const first = notice(true, LATER);
  await post(first);
  const paused = await mappedStore();
  expect(paused).toMatchObject({
    online: false, cloverMerchantId: REGISTER,
    meta: { doNotTouch: true, menuLocked: true, platformStatus: { state: 'paused' }, skipOfflineNotice: first },
  });
  await post(notice(false, OLDER));
  expect(await mappedStore()).toEqual(paused);
  expect((await getRepo().listActivity()).map((entry) => entry.action)).toEqual(['platform_paused']);

  const recovered = notice(false, '2030-03-01T12:00:03.125Z');
  await post(recovered);
  expect(await mappedStore()).toMatchObject({
    online: true, locationCode: KITCHEN, cloverMerchantId: REGISTER,
    meta: { doNotTouch: true, menuLocked: true, platformStatus: { state: 'online' }, skipOfflineNotice: recovered },
  });
});

it.each(['2030-03-01T12:00:02.000Z', undefined, '2030-03-01T13:45:00', '2030-02-30T12:00:00Z',
  '2030-04-01T24:00:00Z', '2030-04-01T12:00:00+24:00', 'Tuesday, 1 April 2030 12:00:00 GMT', 1901260800000])(
  'leaves dated Skip evidence intact after an equal or unrecognized time (%s)', async (timestamp) => {
    await post(notice(true, LATER));
    const paused = await mappedStore();
    await post(notice(false, timestamp));
    expect(await mappedStore()).toEqual(paused);
  },
);

it('accepts legacy undated notices until a provider timestamp is available', async () => {
  await post(notice(true));
  expect((await mappedStore()).online).toBe(false);
  await post(notice(false));
  expect((await mappedStore()).online).toBe(true);
  const dated = notice(true, OLDER);
  await post(dated);
  expect(await mappedStore()).toMatchObject({ online: false, meta: { skipOfflineNotice: dated } });
  await post(notice(false));
  expect(await mappedStore()).toMatchObject({ online: false, meta: { skipOfflineNotice: dated } });
});

it('orders submillisecond timestamps on a valid leap day and treats trailing zeroes as equal', async () => {
  const outage = notice(true, '2028-02-29T12:00:02.0000001Z');
  await post(outage);
  const paused = await mappedStore();
  await post(notice(false, '2028-02-29T07:00:02.000000100-05:00'));
  expect(await mappedStore()).toEqual(paused);

  const reopened = notice(false, '2028-02-29T12:00:02.0000002Z');
  await post(reopened);
  expect(await mappedStore()).toMatchObject({ online: true, meta: { skipOfflineNotice: reopened } });
});

it('does not apply an older outage whose write overlaps a newer online notification', async () => {
  const finishOlder = await holdWrite(notice(true, OLDER));
  const newer = documentedNotice('online', LATER);
  try {
    await post(newer);
  } finally {
    await finishOlder();
  }
  expect(await mappedStore()).toMatchObject({ online: true, meta: { platformStatus: { state: 'online' }, skipOfflineNotice: newer } });
  expect(await getRepo().listActivity()).toEqual([]);
});

it('applies a newer notice after a concurrent edit and keeps the same binding and its protections', async () => {
  const newer = notice(false, LATER);
  const finishNewer = await holdWrite(newer);
  try {
    await post(notice(true, OLDER));
    const store = await mappedStore();
    await getRepo().updateStore(store.id, { meta: { ...store.meta, concurrentEdit: 'retained' } });
  } finally {
    await finishNewer();
  }
  expect(await mappedStore()).toMatchObject({
    online: true, locationCode: KITCHEN, cloverMerchantId: REGISTER, meta: {
      doNotTouch: true, menuLocked: true, concurrentEdit: 'retained',
      platformStatus: { state: 'online' }, skipOfflineNotice: newer,
    },
  });
});

it.each([{ locationCode: 'FIXTURE_SKIP_MOVED' }, { cloverMerchantId: 'fixture-register-replaced' }, { brandName: 'Replacement brand' }])(
  'leaves a binding changed during notice execution intact (%j)', async (change) => {
    const repo = getRepo();
    const previous = await mappedStore();
    const finishNotice = await holdWrite(notice(true, OLDER));
    let moved;
    try {
      moved = await repo.updateStore(previous.id, change);
    } finally {
      await finishNotice();
    }
    expect(moved).toMatchObject(change);
    expect(await mappedStore()).toEqual(moved);
    expect(await repo.listActivity()).toEqual([]);
  },
);

it.each(['sending', 'queued', 'review'] as const)('preserves a manual request in phase %s while applying a documented observation', async (phase) => {
  const store = await mappedStore();
  const now = Date.now();
  const oldExpiry = new Date(now + 30 * 60_000).toISOString();
  const request = {
    id: 'fixture-manual-pause', binding: skipStatusBinding(store), online: false, untilMs: null, minutes: 0,
    requestedAt: now - 3000, sendDeadline: now + 15_000, phase,
  };
  await getRepo().updateStore(store.id, { pausedUntil: oldExpiry, meta: { ...store.meta, skipStatusRequest: request } });
  const paused = documentedNotice('offline', new Date(now - 2000).toISOString());
  await post(paused);
  const observed = await mappedStore();
  expect(observed).toMatchObject({ online: false, meta: { skipOfflineNotice: paused, doNotTouch: true } });
  expect(skipStatusRequest(observed)).toEqual(phase === 'sending' ? request : { ...request, observedAt: now - 2000 });
  expect(observed.pausedUntil).toBe(phase === 'sending' ? oldExpiry : null);

  await post(documentedNotice('online', new Date(now - 2500).toISOString()));
  expect(await mappedStore()).toEqual(observed);
  await post(documentedNotice('online', new Date(now - 1000).toISOString()));
  const reopened = await mappedStore();
  expect(reopened.online).toBe(true);
  expect(skipStatusRequest(reopened)).toEqual(phase === 'sending' ? request : undefined);
});

it.each(['legacy', 'documented'])('acknowledges a future %s notice without replacing observed status', async (format) => {
  const before = await mappedStore();
  const future = new Date(Date.now() + 60_000).toISOString();
  await post(format === 'legacy' ? notice(true, future) : documentedNotice('offline', future));
  expect(await mappedStore()).toEqual(before);
  expect(await getRepo().listActivity()).toEqual([]);
});

it('keeps a submillisecond future notification from becoming the stored observation', async () => {
  const before = await mappedStore();
  await post(documentedNotice('offline', '2030-05-01T12:00:00.0000001Z'));
  expect(await mappedStore()).toEqual(before);
  expect(await getRepo().listActivity()).toEqual([]);
});

it('does not let an earlier release\'s future documented timestamp suppress a current observation', async () => {
  const store = await mappedStore();
  await getRepo().updateStore(store.id, { meta: { ...store.meta,
    skipOfflineNotice: documentedNotice('online', new Date(Date.now() + 60_000).toISOString()),
  } });
  const current = documentedNotice('offline', new Date(Date.now() - 1000).toISOString());
  await post(current);
  expect(await mappedStore()).toMatchObject({ online: false, meta: { skipOfflineNotice: current, doNotTouch: true } });
});
