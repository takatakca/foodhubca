import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as cronReopen } from '../app/api/foodhub/cron/reopen/route';
import { reopenExpiredPauses, setStoresOnline } from '../lib/foodhub/ops';
import { setDoorDashSleep } from '../lib/foodhub/doordash/retry';
import { getRepo } from '../lib/foodhub/repo';
import type { ChannelKey, PlatformStatus } from '../lib/foodhub/types';

const origin = 'https://automatic-reopen.example.test';
const now = Date.parse('2026-11-28T20:30:00.000Z');
const minute = 60_000;
const dueAt = new Date(now - minute).toISOString();
const later = new Date(now + 60 * minute).toISOString();
const success = () => new Response(null, { status: 204 });
const refusal = () => Response.json({ message: 'Synthetic refusal' }, { status: 422 });

async function pausedStore(brandName: string, meta: Record<string, unknown> = {}, channel: ChannelKey = 'uber_eats') {
  const platformStatus: PlatformStatus = { state: 'paused', detail: 'Original timed pause', until: dueAt, checkedAt: dueAt, source: 'dashboard' };
  return getRepo().upsertStore({
    channel, channelStoreId: brandName, brandName, locationCode: 'FIXTURE_KITCHEN',
    online: false, pausedUntil: dueAt, lastStatusSource: 'foodhub', autoAccept: false,
    meta: { platformStatus, ...meta },
  });
}

function mockProvider(reply: (path: string) => Promise<Response> | Response) {
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(origin);
    const platform = url.pathname.startsWith('/v1/eats/store/') ? 'uber_eats' : 'doordash';
    expect(init?.method).toBe(platform === 'uber_eats' ? 'POST' : 'PUT');
    expect(JSON.parse(String(init?.body))).toMatchObject(platform === 'uber_eats' ? { status: 'ONLINE' } : { is_active: true });
    return reply(url.pathname);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function holdReply(which: string) {
  let reached!: () => void;
  let respond!: (response: Response) => void;
  const entered = new Promise<void>((resolve) => { reached = resolve; });
  const response = new Promise<Response>((resolve) => { respond = resolve; });
  const fetch = mockProvider((path) => {
    if (!path.includes('/' + which + '/')) return success();
    reached();
    return response;
  });
  const operation = reopenExpiredPauses(now);
  const ready = Promise.race([entered, operation.then(() => { throw new Error('Scheduled reopen did not reach the provider fixture'); })]);
  return { ready, respond, operation, fetch };
}

beforeEach(() => {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_VIA_CLOVER', '');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('UBER_BASE_URL', origin);
  vi.stubEnv('UBER_ACCESS_TOKEN', 'synthetic-uber-token');
  vi.stubEnv('UBER_CLIENT_ID', 'synthetic-app');
  vi.stubEnv('UBER_CLIENT_SECRET', 'synthetic-secret');
  vi.stubEnv('DOORDASH_BASE_URL', origin);
  vi.stubEnv('DOORDASH_ENV', 'production');
  vi.stubEnv('DOORDASH_DEVELOPER_ID', 'synthetic-app');
  vi.stubEnv('DOORDASH_KEY_ID', 'synthetic-key');
  vi.stubEnv('DOORDASH_SIGNING_SECRET', Buffer.from('synthetic-secret').toString('base64'));
});

afterEach(() => {
  vi.useRealTimers();
  setDoorDashSleep();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('automatic reopening of expired pauses', () => {
  it.each(['extended', 'remapped', 'protected'] as const)('checks the next store again after it became %s', async (change) => {
    const repo = getRepo();
    const first = await pausedStore('A-first');
    const second = await pausedStore('B-second', {}, 'doordash');
    const pending = holdReply(first.channelStoreId);

    try {
      await pending.ready;
      const newest = await repo.updateStore(second.id, change === 'extended'
        ? { pausedUntil: later }
        : change === 'remapped'
          ? { locationCode: 'FIXTURE_OTHER_KITCHEN', channelStoreId: 'new-provider' }
          : { meta: { ...second.meta, platformStoreId: '27982486' } });
      pending.respond(success());
      expect((await pending.operation).map((row) => row.storeId)).toEqual([first.id]);
      expect(pending.fetch).toHaveBeenCalledTimes(1);
      expect(await repo.getStore(second.id)).toEqual(newest);
      expect(await repo.getStore(first.id)).toMatchObject({ online: true, pausedUntil: null });
    } finally {
      pending.respond(refusal());
      await pending.operation;
    }
  });

  it('skips protected and do-not-touch stores automatically while preserving explicit toggles', async () => {
    const protectedStore = await pausedStore('A-protected-alias', { platformStoreId: '27982486' }, 'doordash');
    const untouched = await pausedStore('B-do-not-touch', { doNotTouch: true });
    const fetch = mockProvider(success);

    expect(await reopenExpiredPauses(now)).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(await getRepo().getStore(protectedStore.id)).toEqual(protectedStore);
    expect(await getRepo().getStore(untouched.id)).toEqual(untouched);

    expect((await setStoresOnline([untouched.id], true))[0]?.result).toMatchObject({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([['successful', success, true], ['failed', refusal, false]] as const)(
    'preserves a newer pause and records review after a %s response to the original request', async (_label, reply, accepted) => {
      const repo = getRepo();
      const store = await pausedStore('A-late');
      const pending = holdReply(store.channelStoreId);
      try {
        await pending.ready;
        const current = await repo.getStore(store.id);
        const fresh = await repo.updateStore(store.id, {
          pausedUntil: later,
          meta: { ...current?.meta, reopenAttempts: 4, reopenAttemptAt: new Date(now).toISOString(), retained: 'newer' },
        });
        pending.respond(reply());
        const rows = await pending.operation;
        expect(pending.fetch).toHaveBeenCalledTimes(1);
        expect(await repo.getStore(store.id)).toEqual(fresh);
        expect(rows[0]?.result).toMatchObject({ ok: false, message: expect.stringMatching(/review/i) });
        expect(await repo.listActivity({ limit: 20 })).toContainEqual(expect.objectContaining({
          action: 'reopen_review', locationCode: store.locationCode, detail: expect.objectContaining({ providerAccepted: accepted }),
        }));
      } finally {
        pending.respond(refusal());
        await pending.operation;
      }
    },
  );

  it('releases only the untouched claim if the pause changes before the adapter starts', async () => {
    const repo = getRepo();
    const store = await pausedStore('A-unsent-claim');
    const fetch = mockProvider(success);
    const claimKv = repo.claimKv.bind(repo);
    vi.spyOn(repo, 'claimKv').mockImplementationOnce(async (key, value) => {
      const claimed = await claimKv(key, value);
      await repo.updateStore(store.id, { pausedUntil: later });
      return claimed;
    });

    expect(await reopenExpiredPauses(now)).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(await repo.getStore(store.id)).toMatchObject({ online: false, pausedUntil: later });
    expect(await repo.getKv('store-reopen:' + store.id)).toBeNull();
  });

  it('will not mark or release a newer claim using an older reservation value', async () => {
    const repo = getRepo();
    const key = 'store-reopen:synthetic-claim-cas';
    const previous = { id: 'synthetic-old', at: now };
    const next = { id: 'synthetic-new', at: now + 1 };
    await repo.claimKv(key, previous);
    expect(await repo.releaseKvIf(key, previous)).toBe(true);
    await repo.claimKv(key, next);

    expect(await repo.updateKvIf(key, previous, { ...previous, reviewAt: now + 90_000 })).toBe(false);
    expect(await repo.releaseKvIf(key, previous)).toBe(false);
    expect(await repo.getKv(key)).toEqual(next);
  });

  it('reserves one provider request across overlapping runs and merges unrelated metadata', async () => {
    const repo = getRepo();
    const store = await pausedStore('A-overlap');
    const pending = holdReply(store.channelStoreId);
    let overlapping: ReturnType<typeof reopenExpiredPauses> | undefined;
    try {
      await pending.ready;
      const fresh = await repo.getStore(store.id);
      await repo.updateStore(store.id, { meta: { ...fresh?.meta, retained: 'newer' } });
      overlapping = reopenExpiredPauses(now);
      const sends = pending.fetch.mock.calls.length;
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(pending.fetch).toHaveBeenCalledTimes(sends);
      pending.respond(success());
      expect(await overlapping).toHaveLength(0);
      expect((await pending.operation)[0]?.result).toMatchObject({ ok: true });
      expect(await repo.getStore(store.id)).toMatchObject({ online: true, pausedUntil: null, meta: { retained: 'newer' } });
      expect(pending.fetch).toHaveBeenCalledTimes(1);
    } finally {
      pending.respond(refusal());
      await pending.operation;
      await overlapping;
    }
  });

  it('keeps its reservation when a writer replaces metadata from a stale store snapshot', async () => {
    const repo = getRepo();
    const store = await pausedStore('A-replaced-meta');
    const pending = holdReply(store.channelStoreId);
    let overlapping: ReturnType<typeof reopenExpiredPauses> | undefined;
    try {
      await pending.ready;
      await repo.updateStore(store.id, { meta: { ...store.meta, retained: 'written from the old snapshot' } });
      overlapping = reopenExpiredPauses(now);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(pending.fetch).toHaveBeenCalledTimes(1);
      pending.respond(success());
      expect(await overlapping).toHaveLength(0);
      expect((await pending.operation)[0]?.result.ok).toBe(true);
      expect(await repo.getStore(store.id)).toMatchObject({
        online: true, meta: { retained: 'written from the old snapshot' },
      });
      expect(await repo.getKv('store-reopen:' + store.id)).toBeNull();
    } finally {
      pending.respond(refusal());
      await pending.operation;
      await overlapping;
    }
  });

  it('does not take over an expired operation with a provider body still pending', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const repo = getRepo();
    const store = await pausedStore('A-slow-provider');
    let entered!: () => void;
    let reply!: () => void;
    const bodyStarted = new Promise<void>((resolve) => { entered = resolve; });
    const bodyFinished = new Promise<void>((resolve) => { reply = resolve; });
    const fetch = mockProvider(() => {
      if (fetch.mock.calls.length > 1) return success();
      return new Response(new ReadableStream({
        async pull(controller) {
          entered();
          await bodyFinished;
          controller.close();
        },
      }, { highWaterMark: 0 }), { status: 200 });
    });
    const first = reopenExpiredPauses(now);
    try {
      await Promise.race([bodyStarted, first.then(() => { throw new Error('Provider body read did not start'); })]);
      vi.setSystemTime(now + 2 * minute);
      expect(await reopenExpiredPauses(now + 2 * minute)).toHaveLength(0);
      expect(await reopenExpiredPauses(now + 3 * minute)).toHaveLength(0);
      expect(fetch).toHaveBeenCalledTimes(1);
      const reviews = (await repo.listActivity()).filter((entry) => entry.action === 'reopen_review');
      expect(reviews).toHaveLength(1);
      expect(reviews[0]?.detail).toMatchObject({ providerAccepted: null });
      reply();
      expect((await first)[0]?.result.ok).toBe(true);
      expect(await repo.getStore(store.id)).toMatchObject({ online: true });
      expect(await repo.getKv('store-reopen:' + store.id)).toBeNull();
    } finally {
      reply();
      await first;
    }
  });

  it('accepts a checkedAt-only change to the provider pause status', async () => {
    const repo = getRepo();
    const store = await pausedStore('A-later-check');
    const pending = holdReply(store.channelStoreId);
    try {
      await pending.ready;
      const current = await repo.getStore(store.id);
      const status = current?.meta.platformStatus as PlatformStatus;
      await repo.updateStore(store.id, {
        meta: { ...current?.meta, platformStatus: { ...status, checkedAt: new Date(now).toISOString() }, retained: 'newer' },
      });
      pending.respond(success());
      expect((await pending.operation)[0]?.result.ok).toBe(true);
      expect(await repo.getStore(store.id)).toMatchObject({ online: true, meta: { retained: 'newer' } });
      expect(pending.fetch).toHaveBeenCalledTimes(1);
    } finally {
      pending.respond(refusal());
      await pending.operation;
    }
  });

  it.each(['transport', 'HTTP 503'] as const)('holds an ambiguous %s response for review without retries', async (outcome) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const repo = getRepo();
    const store = await pausedStore('A-unknown');
    const fetch = mockProvider(() => {
      if (outcome === 'transport') throw new Error('Synthetic lost response');
      return Response.json({ message: 'Synthetic upstream unavailable' }, { status: 503 });
    });
    expect((await reopenExpiredPauses(now))[0]?.result).toMatchObject({ ok: false, message: expect.stringMatching(/review/i) });
    expect(await repo.getStore(store.id)).toEqual(store);
    vi.setSystemTime(now + 60 * minute);
    expect(await reopenExpiredPauses(now + 60 * minute)).toHaveLength(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    const reviews = (await repo.listActivity()).filter((entry) => entry.action === 'reopen_review');
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.detail).toMatchObject({ providerAccepted: null, httpStatus: outcome === 'HTTP 503' ? 503 : null });
    expect(await repo.getKv('store-reopen:' + store.id)).toMatchObject({ reviewAt: expect.any(Number) });
  });

  it('does not repeat an ambiguous DoorDash write inside the automatic operation', async () => {
    vi.stubEnv('DOORDASH_PROVIDER_TYPE', 'synthetic_marketplace');
    vi.stubEnv('DOORDASH_WEBHOOK_SECRET', 'synthetic-door-dash-webhook');
    setDoorDashSleep(async () => {});
    const store = await pausedStore('A-door-dash-unknown', {}, 'doordash');
    const fetch = mockProvider(() => Response.json({ message: 'Synthetic upstream unavailable' }, { status: 503 }));

    expect((await reopenExpiredPauses(now))[0]?.result).toMatchObject({ ok: false, httpStatus: 503 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await getRepo().getKv('store-reopen:' + store.id)).toMatchObject({
      review: { reason: 'provider_outcome_unknown', providerAccepted: null, httpStatus: 503 },
    });
    await setStoresOnline([store.id], true);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('retains the local pause and excludes an accepted but queued Skip request from the signed cron count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-reopen-token');
    vi.stubEnv('SKIP_JET_BASE_URL', origin);
    vi.stubEnv('SKIP_JET_API_KEY', 'synthetic-skip-api-key');
    vi.stubEnv('SKIP_WEBHOOK_HMAC_SECRET', 'synthetic-skip-hmac');
    const store = await pausedStore('A-skip-queued', {}, 'skip');
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      expect(String(input)).toBe(origin + '/restaurants/' + store.channelStoreId + '/online');
      expect(init?.method).toBe('PUT');
      return Response.json({}, { status: 202 });
    });
    vi.stubGlobal('fetch', fetch);

    const response = await cronReopen(new NextRequest('http://hub.local/api/foodhub/cron/reopen', {
      headers: { authorization: 'Bearer synthetic-cron-reopen-token' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, reopened: 0, results: [
      { storeId: store.id, result: { ok: true, status: 'queued' } },
    ] });
    expect(await getRepo().getStore(store.id)).toEqual(store);
    expect(await getRepo().getKv('store-reopen:' + store.id)).toMatchObject({
      review: { reason: 'provider_queued', providerAccepted: true, httpStatus: 202 },
    });
    expect(await reopenExpiredPauses(now + 90_000)).toHaveLength(0);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries ordinary provider failures after 5, 15, then 60 minutes', async () => {
    const repo = getRepo();
    const store = await pausedStore('A-backoff');
    const fetch = mockProvider(refusal);
    for (const [elapsed, calls] of [[0, 1], [4, 1], [5, 2], [19, 2], [20, 3], [79, 3], [80, 4]]) {
      await reopenExpiredPauses(now + elapsed * minute);
      expect(fetch).toHaveBeenCalledTimes(calls);
    }
    expect(await repo.getStore(store.id)).toMatchObject({ online: false, pausedUntil: dueAt, meta: { reopenAttempts: 4 } });
    const activity = await repo.listActivity({ limit: 30 });
    expect(activity.filter((entry) => entry.action === 'reopen_failed')).toHaveLength(1);
    expect(activity).toContainEqual(expect.objectContaining({
      action: 'resume', status: 'failed', summary: expect.stringContaining('Automatic reopen not applied'),
      detail: expect.objectContaining({ online: false, requestedOnline: true }),
    }));
  });

  it('uses conditional writes to preserve a same-millisecond deadline saved while recording the result', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const repo = getRepo();
    const store = await pausedStore('A-write-race');
    const pending = holdReply(store.channelStoreId);
    try {
      await pending.ready;
      const reserved = await repo.getStore(store.id);
      const update = repo.updateStore.bind(repo);
      vi.spyOn(repo, 'updateStore').mockImplementationOnce(async (id, patch, expected) => {
        const extended = await update(id, { pausedUntil: later });
        expect(extended?.updatedAt).toBe(reserved?.updatedAt);
        expect(extended?.meta).toEqual(reserved?.meta);
        return update(id, patch, expected);
      });
      pending.respond(success());
      expect((await pending.operation)[0]?.result).toMatchObject({ ok: false, message: expect.stringMatching(/review/i) });
      expect(await repo.getStore(store.id)).toEqual({ ...reserved, pausedUntil: later });
      expect(pending.fetch).toHaveBeenCalledTimes(1);
    } finally {
      pending.respond(refusal());
      await pending.operation;
    }
  });

  it('counts only saved successes on the signed cron while retaining failed attempt rows', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    vi.stubEnv('CRON_SECRET', 'synthetic-cron-reopen-token');
    const accepted = await pausedStore('A-confirmed');
    const rejected = await pausedStore('B-refused');
    const fetch = mockProvider((path) => path.includes('/' + accepted.channelStoreId + '/') ? success() : refusal());
    const response = await cronReopen(new NextRequest('http://hub.local/api/foodhub/cron/reopen', {
      headers: { authorization: 'Bearer synthetic-cron-reopen-token' },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, reopened: 1, results: [
      { storeId: accepted.id, result: { ok: true } },
      { storeId: rejected.id, result: { ok: false } },
    ] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
