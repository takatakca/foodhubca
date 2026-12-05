import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as editStoreMapping } from '../app/api/foodhub/stores/route';
import { POST as storeStatus } from '../app/api/foodhub/stores/status/route';
import { POST as kitchenStatus } from '../app/api/foodhub/order-tools/kitchen/status/route';
import { POST as orderTimeNotice } from '../app/api/foodhub/webhooks/skip/order-time/route';
import { POST as offlineNotice } from '../app/api/foodhub/webhooks/skip/offline/route';
import { reopenExpiredPauses, setStoresOnline } from '../lib/foodhub/ops';
import { retryableJob } from '../lib/foodhub/autopilot/retry';
import { skipStatusRequest } from '../lib/foodhub/store-availability/skip-status-request';
import { storeStatusFeedback } from '../lib/foodhub/store-availability/status-action-feedback';
import { getRepo } from '../lib/foodhub/repo';
import type { PlatformStatus } from '../lib/foodhub/types';

const locationCode = 'SKIP_TEST_KITCHEN';
const password = 'synthetic-manual-status-test';
const authorization = `Basic ${Buffer.from(`owner:${password}`).toString('base64')}`;

const background: Array<() => Promise<unknown>> = [];
vi.mock('next/server', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/server')>(),
  after: (work: () => Promise<unknown>) => background.push(work),
}));

function manual(path: string, id: string, online: boolean, minutes = 30) {
  return new Request(`http://fixture.invalid${path}`, {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ locationCode, storeIds: [id], online, minutes }),
  });
}

async function observe(ref: string, at: string, offline: boolean, collection: unknown = offline) {
  const body = JSON.stringify({ restaurantId: ref, lastChangedTimeStampUtc: at, delivery: { isOffline: offline }, collection: { isOffline: collection } });
  const hash = createHmac('sha256', 'fixture-secret').update(body).digest('base64');
  const response = await offlineNotice(new Request('http://fixture.invalid/api/foodhub/webhooks/skip/offline', {
    method: 'POST', body, headers: { 'x-jet-connect-hash': `HMAC-SHA256 t=0,signature=${hash}` },
  }) as Parameters<typeof offlineNotice>[0]);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(body);
  const work = background.shift();
  if (!work) throw new Error('Missing deferred observation');
  await work();
}

const entries = [
  ['stores', '/api/foodhub/stores/status', storeStatus],
  ['kitchen', '/api/foodhub/order-tools/kitchen/status', kitchenStatus],
] as const;

async function seed(ref: string, online: boolean) {
  const pausedUntil = online ? null : '2026-12-01T22:30:00.000Z';
  const platformStatus: PlatformStatus = {
    state: online ? 'online' : 'paused', until: pausedUntil, checkedAt: '2026-11-30T11:00:00.000Z', source: 'webhook',
  };
  const saved = await getRepo().upsertStore({
    channel: 'skip', channelStoreId: ref, brandName: 'Synthetic fixture', locationCode,
    autoAccept: false, online, pausedUntil, lastStatusSource: 'skip:platform', meta: { platformStatus, extraNote: 'keep' },
  });
  return { saved, fields: { online, pausedUntil, lastStatusSource: 'skip:platform', meta: { platformStatus, extraNote: 'keep' } } };
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('SKIP_JET_BASE_URL', 'http://127.0.0.1:6490');
  vi.stubEnv('SKIP_JET_API_KEY', 'fixture-key');
  vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', 'fixture-secret');
});

afterEach(() => {
  background.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(entries)('manual Skip action from %s', (surface, path, post) => {
  it.each([false, true])('keeps the provider observation while a desired online=%s is queued', async (online) => {
    const providerStore = `fixture-${surface}-${online}`;
    const expectedUrl = `http://127.0.0.1:6490/restaurants/${providerStore}/${online ? 'online' : 'offline'}`;
    const jet = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(expectedUrl);
      expect(init?.method).toBe('PUT');
      return new Response(null, { status: 202 });
    });
    vi.stubGlobal('fetch', jet);
    const { saved, fields } = await seed(providerStore, !online);
    const res = await post(manual(path, saved.id, online), {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ results: [{ storeId: saved.id, result: { status: 'queued', ok: true } }] });
    expect(jet).toHaveBeenCalledTimes(1);
    expect(await getRepo().getStore(saved.id)).toMatchObject(fields);
  });
});

const action = (id: string, online: boolean, minutes?: number) =>
  storeStatus(manual('/api/foodhub/stores/status', id, online, minutes), {});

const read = async (id: string) => {
  const row = await getRepo().getStore(id);
  if (!row) throw new Error('Missing fixture store');
  return row;
};

async function status(response: Promise<Response>) {
  const res = await response;
  expect(res.status).toBe(200);
  const body = await res.json();
  return body.results[0]?.result.status as string | undefined;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

it('preserves the explicit Stores manager pause on a Skip row protected from automation', async () => {
  const { saved } = await seed('fixture-do-not-touch-stores', true);
  await getRepo().updateStore(saved.id, { meta: { ...saved.meta, doNotTouch: true } });
  const fetcher = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  expect(await status(action(saved.id, false))).toBe('queued');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await read(saved.id)).toMatchObject({ online: true, meta: { doNotTouch: true, skipStatusRequest: { phase: 'queued' } } });
});

it('continues excluding the same do-not-touch Skip setting from kitchen actions', async () => {
  const { saved } = await seed('fixture-do-not-touch-kitchen', true);
  await getRepo().updateStore(saved.id, { meta: { ...saved.meta, doNotTouch: true } });
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const res = await kitchenStatus(manual('/api/foodhub/order-tools/kitchen/status', saved.id, false), {});
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ results: [], notSent: [{ storeId: saved.id, reason: 'do_not_touch' }] });
  expect(fetcher).not.toHaveBeenCalled();
  expect(skipStatusRequest(await read(saved.id))).toBeUndefined();
});

it('keeps a manual reservation when an older signed Skip prep-time notice finishes saving', async () => {
  const { saved } = await seed('fixture-prep-note', true);
  const fetcher = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  const repo = getRepo();
  const update = repo.updateStore.bind(repo);
  const entered = deferred<void>(), resumeSave = deferred<void>();
  vi.spyOn(repo, 'updateStore').mockImplementation(async (id, patch, expected) => {
    if (id === saved.id && patch.meta?.skipOrderTimes && !expected?.meta.skipOrderTimes && !patch.meta.skipStatusRequest) {
      entered.resolve();
      await resumeSave.promise;
    }
    return update(id, patch, expected);
  });
  const body = JSON.stringify({ restaurantId: saved.channelStoreId, serviceType: 'Delivery', dayOfWeek: 'Monday', lowerBoundMinutes: 25, upperBoundMinutes: 35 });
  const hash = createHmac('sha256', 'fixture-secret').update(body).digest('base64');
  const response = await orderTimeNotice(new Request('http://fixture.invalid/api/foodhub/webhooks/skip/order-time', {
    method: 'POST', body, headers: { 'x-jet-connect-hash': `HMAC-SHA256 t=0,signature=${hash}` },
  }) as Parameters<typeof orderTimeNotice>[0]);
  expect(response.status).toBe(200);
  const work = background.shift();
  if (!work) throw new Error('Expected the deferred Skip note');
  const saving = work();
  await entered.promise;
  expect(await status(action(saved.id, false))).toBe('queued');
  resumeSave.resolve();
  await saving;
  expect(await status(action(saved.id, false))).toBe('queued');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await read(saved.id)).toMatchObject({
    online: true, meta: { skipStatusRequest: { phase: 'queued' }, skipOrderTimes: { delivery: { monday: { from: 25, to: 35 } } } },
  });
});

it('lets a stale mapping edit retry without overwriting an already queued pause', async () => {
  const { saved } = await seed('fixture-edit-while-queueing', true);
  const repo = getRepo();
  const mapped = await repo.updateStore(saved.id, { locationCode: 'NDG_MAIN', brandName: 'Po Poulet' });
  if (!mapped) throw new Error('Expected mapped fixture');
  const request = () => new Request('http://fixture.invalid/api/foodhub/stores', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ id: mapped.id, channel: 'skip', channelStoreId: mapped.channelStoreId, locationCode: mapped.locationCode, brandName: mapped.brandName, autoAccept: true }),
  });
  const update = repo.updateStore.bind(repo);
  const upsert = repo.upsertStore.bind(repo);
  const entered = deferred<void>(), resumeSave = deferred<void>();
  vi.spyOn(repo, 'updateStore').mockImplementation(async (id, patch, expected) => {
    if (id === mapped.id && patch.autoAccept === true) {
      entered.resolve();
      await resumeSave.promise;
    }
    return update(id, patch, expected);
  });
  vi.spyOn(repo, 'upsertStore').mockImplementation(async (patch) => {
    if (patch.id === mapped.id && patch.autoAccept === true) {
      entered.resolve();
      await resumeSave.promise;
    }
    return upsert(patch);
  });
  const fetcher = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  const olderEdit = editStoreMapping(request(), {});
  await entered.promise;
  expect(await status(action(mapped.id, false))).toBe('queued');
  resumeSave.resolve();
  expect((await olderEdit).status).toBe(409);
  expect((await editStoreMapping(request(), {})).status).toBe(200);
  expect(await status(action(mapped.id, false))).toBe('queued');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await read(mapped.id)).toMatchObject({ autoAccept: true, online: true, meta: { skipStatusRequest: { phase: 'queued' } } });
});

it('does not overwrite a newer Skip binding when an earlier mapping create finds no row', async () => {
  const ref = 'fixture-created-while-pending';
  const repo = getRepo();
  const find = repo.findStore.bind(repo);
  const entered = deferred<void>(), resumeLookup = deferred<void>();
  vi.spyOn(repo, 'findStore').mockImplementationOnce(async (channel, id) => {
    const snapshot = await find(channel, id);
    entered.resolve();
    await resumeLookup.promise;
    return snapshot;
  });
  const fetcher = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  const olderEdit = editStoreMapping(new Request('http://fixture.invalid/api/foodhub/stores', {
    method: 'POST', headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'skip', channelStoreId: ref, locationCode: 'NDG_MAIN', brandName: 'Po Poulet', autoAccept: true }),
  }), {});
  await entered.promise;
  const { saved } = await seed(ref, true);
  expect(await status(action(saved.id, false))).toBe('queued');
  resumeLookup.resolve();
  expect((await olderEdit).status).toBe(409);
  expect(await read(saved.id)).toMatchObject({ autoAccept: false, locationCode, meta: { skipStatusRequest: { phase: 'queued' } } });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('coalesces concurrent and identical sends, distinguishes a different duration, and allows an explicit opposite request', async () => {
  const { saved } = await seed('fixture-coalesce', true);
  const entered = deferred<void>(), dispatched = deferred<Response>();
  const fetcher = vi.fn().mockImplementationOnce(() => { entered.resolve(); return dispatched.promise; })
    .mockImplementation(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  const first = action(saved.id, false, 15);
  await entered.promise;
  expect(await status(action(saved.id, true))).toBe('blocked');
  dispatched.resolve(new Response(null, { status: 202 }));
  expect(await status(first)).toBe('queued');
  const start = skipStatusRequest(await read(saved.id));
  expect(start).toMatchObject({ online: false, minutes: 15, phase: 'queued' });
  expect(await status(action(saved.id, false, 15))).toBe('queued');
  expect(await status(action(saved.id, false, 60))).toBe('blocked');
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(await status(action(saved.id, true))).toBe('queued');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(skipStatusRequest(await read(saved.id))).toMatchObject({ online: true, minutes: 0, phase: 'queued' });
  expect(skipStatusRequest(await read(saved.id))?.id).not.toBe(start?.id);
});

it('uses newer signed observations independently and prevents an old pause from taking ownership again', async () => {
  const { saved } = await seed('fixture-observer', true);
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 202 })));
  await getRepo().updateStore(saved.id, { meta: { ...saved.meta, skipOfflineNotice: {
    restaurantId: saved.channelStoreId, lastChangedTimeStampUtc: new Date(start + 60_000).toISOString(),
    delivery: { isOffline: false }, collection: { isOffline: false },
  } } });
  expect(await status(action(saved.id, false, 0))).toBe('queued');
  clock.mockReturnValue(start + 10_000);
  const at = (offset: number) => new Date(start + offset).toISOString();
  await observe(saved.channelStoreId, at(1000), true, 'true');
  await observe(saved.channelStoreId, at(20_000), true);
  expect((await read(saved.id)).online).toBe(true);
  expect(skipStatusRequest(await read(saved.id))?.observedAt).toBeUndefined();

  await observe(saved.channelStoreId, at(2000), true);
  const observed = await read(saved.id);
  expect(observed).toMatchObject({ online: false, pausedUntil: null, lastStatusSource: 'skip:platform', meta: { platformStatus: { state: 'paused', source: 'webhook' } } });
  expect(skipStatusRequest(observed)?.observedAt).toBe(start + 2000);

  await observe(saved.channelStoreId, at(1000), false);
  expect((await read(saved.id)).online).toBe(false);
  await observe(saved.channelStoreId, at(3000), false);
  expect((await read(saved.id)).online).toBe(true);
  expect(skipStatusRequest(await read(saved.id))).toBeUndefined();
  await observe(saved.channelStoreId, at(4000), true);
  expect((await read(saved.id)).online).toBe(false);
  expect(skipStatusRequest(await read(saved.id))).toBeUndefined();
});

it('retains a newer signed observation while a manual PUT acknowledgement is still outstanding', async () => {
  const { saved } = await seed('fixture-observed-before-202', true);
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  const entered = deferred<void>(), response = deferred<Response>();
  vi.stubGlobal('fetch', vi.fn(() => { entered.resolve(); return response.promise; }));
  const first = action(saved.id, false);
  await entered.promise;
  clock.mockReturnValue(start + 2000);
  await observe(saved.channelStoreId, new Date(start + 1000).toISOString(), true);
  expect((await read(saved.id)).online).toBe(false);
  expect(skipStatusRequest(await read(saved.id))).toMatchObject({ phase: 'sending' });
  await getRepo().updateStore(saved.id, { meta: { ...(await read(saved.id)).meta, extraNote: 'concurrent edit' } });
  response.resolve(new Response(null, { status: 202 }));
  expect(await status(first)).toBe('queued');
  const current = await read(saved.id);
  expect(skipStatusRequest(current)).toMatchObject({ phase: 'queued', observedAt: start + 1000 });
  expect(current).toMatchObject({ online: false, lastStatusSource: 'skip:platform', meta: { extraNote: 'concurrent edit' } });
});

it('preserves the previous intent after a definitive refusal and holds a lost response for review without automatic retry', async () => {
  const { saved } = await seed('fixture-unconfirmed', false);
  await getRepo().updateStore(saved.id, { pausedUntil: '2000-01-01T00:00:00.000Z' });
  const fetcher = vi.fn().mockImplementationOnce(async () => new Response(null, { status: 202 }))
    .mockImplementationOnce(async () => new Response(null, { status: 400 }))
    .mockRejectedValue(new DOMException('Timed out', 'TimeoutError'));
  vi.stubGlobal('fetch', fetcher);
  expect(await status(action(saved.id, true))).toBe('queued');
  expect(await status(action(saved.id, false))).toBe('error');
  expect(skipStatusRequest(await read(saved.id))).toMatchObject({ online: true, phase: 'queued' });
  expect(await status(action(saved.id, false))).toBe('error');
  expect(await status(action(saved.id, false))).toBe('blocked');
  expect(skipStatusRequest(await read(saved.id))).toMatchObject({ online: false, phase: 'review' });
  expect((await read(saved.id)).online).toBe(false);
  expect(await reopenExpiredPauses()).not.toContainEqual(expect.objectContaining({ storeId: saved.id }));
  const jobs = await getRepo().listJobs(100);
  const own = jobs.filter((j) => j.request?.storeId === saved.id && j.kind === 'store_toggle' && j.status === 'error');
  expect(own.length).toBeGreaterThan(0);
  expect(own.every((j) => !retryableJob(j, 0))).toBe(true);

  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('does not report a 5xx transport result as an action known to be unsent', async () => {
  const { saved } = await seed('fixture-ambiguous-activity', true);
  await getRepo().updateStore(saved.id, { brandName: 'Indeterminate delivery fixture' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
  expect(await status(action(saved.id, false))).toBe('error');
  expect(skipStatusRequest(await read(saved.id))?.phase).toBe('review');
  const activity = await getRepo().listActivity({ limit: 100 });
  expect(activity.find((entry) => entry.storeId === saved.id)?.summary).toContain('Skip store status request not confirmed');
  expect(activity.some((entry) => entry.detail?.notSent === true && entry.summary.includes('Indeterminate delivery fixture'))).toBe(false);
});

it('does not let an earlier automatic response overwrite a newer manual instruction', async () => {
  const { saved } = await seed('fixture-old-auto', false);
  const entered = deferred<void>(), autoResponse = deferred<Response>();
  const fetcher = vi.fn().mockImplementationOnce(() => { entered.resolve(); return autoResponse.promise; })
    .mockImplementation(async () => new Response(null, { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  const auto = setStoresOnline([saved.id], true);
  await entered.promise;
  expect(await status(action(saved.id, false))).toBe('queued');
  autoResponse.resolve(new Response(null, { status: 202 }));
  await auto;
  const current = await read(saved.id);
  expect(current.online).toBe(false);
  expect(skipStatusRequest(current)).toMatchObject({ online: false, phase: 'queued' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('leaves a remapped store untouched after JET accepts the old request', async () => {
  const { saved } = await seed('fixture-remap', true);
  const entered = deferred<void>(), jet = deferred<Response>();
  vi.stubGlobal('fetch', vi.fn(() => { entered.resolve(); return jet.promise; }));
  const original = action(saved.id, false);
  await entered.promise;
  await getRepo().updateStore(saved.id, { locationCode: 'ANOTHER_TEST_KITCHEN', meta: { extraNote: 'fresh' } });
  jet.resolve(new Response(null, { status: 202 }));
  expect(await status(original)).toBe('queued');
  const current = await read(saved.id);
  expect(current).toMatchObject({ online: true, locationCode: 'ANOTHER_TEST_KITCHEN', meta: { extraNote: 'fresh' } });
  expect(skipStatusRequest(current)).toBeUndefined();
});

it('distinguishes accepted, confirmed, and mixed outcomes in both locale arguments', () => {
  const rows = [{ channel: 'skip', result: { status: 'queued', message: 'Queued' } }];
  const french = (fr: string) => fr;
  const english = (_fr: string, en: string) => en;
  expect(storeStatusFeedback(french, rows, 0, false)).toMatchObject({ kind: 'warn', title: 'Pause demandée' });
  expect(storeStatusFeedback(english, rows, 0, true)).toMatchObject({ kind: 'warn', title: 'Reopening requested' });
  const confirmed = { channel: 'uber_eats', result: { status: 'done', message: 'Confirmed' } };
  const mixed = storeStatusFeedback(english, [...rows, confirmed], 1, false);
  expect(mixed).toMatchObject({ kind: 'warn', title: 'Store status request result' });
  expect(mixed.detail).toContain('1 confirmed · 1 waiting for confirmation · 1 refused or not sent');
  expect(storeStatusFeedback(english, [confirmed], 0, false).kind).toBe('success');
});
