import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as cronReopen } from '../app/api/foodhub/cron/reopen/route';
import { reopenExpiredPauses, setStoresOnline } from '../lib/foodhub/ops';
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

  it('can reconsider an expired reservation if the original pause still applies', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const repo = getRepo();
    const store = await pausedStore('A-crash-recovery', { reopenLease: { id: 'synthetic-interrupted-run', until: now + minute } });
    const fetch = mockProvider(success);
    expect(await reopenExpiredPauses(now)).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();

    vi.setSystemTime(now + minute);
    expect((await reopenExpiredPauses(now + minute))[0]?.result).toMatchObject({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    const saved = await repo.getStore(store.id);
    expect(saved).toMatchObject({ online: true, pausedUntil: null });
    expect(saved?.meta).not.toHaveProperty('reopenLease');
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
    expect((await repo.listActivity({ limit: 30 })).filter((entry) => entry.action === 'reopen_failed')).toHaveLength(1);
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
