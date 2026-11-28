import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as disconnectUber } from '../app/api/foodhub/uber-connect/disconnect/route';
import { getRepo } from '../lib/foodhub/repo';
import { runSync } from '../lib/foodhub/sync';

const origin = 'https://platform-status-poll.example.test';
const storeId = 'synthetic-uber-store';
const sessionId = 'a'.repeat(36);
const password = 'fixture-owner-for-poll';
const savedStatus = { state: 'online', source: 'dashboard', checkedAt: '2025-01-01T12:00:00.000Z' };
const pausedReply = () => Response.json({ status: 'PAUSED', paused_until: '2099-01-01T12:00:00.000Z' });
const failedReply = () => Response.json({ error: 'unavailable' }, { status: 503 });

function setDoorDashFixture() {
  vi.stubEnv('DOORDASH_BASE_URL', origin);
  vi.stubEnv('DOORDASH_ENV', 'production');
  vi.stubEnv('DOORDASH_PROVIDER_TYPE', 'fixture_marketplace');
  vi.stubEnv('DOORDASH_DEVELOPER_ID', 'fixture-app');
  vi.stubEnv('DOORDASH_KEY_ID', 'fixture-key');
  vi.stubEnv('DOORDASH_SIGNING_SECRET', Buffer.from('fixture-app-secret').toString('base64'));
}

async function mappedStore() {
  return getRepo().upsertStore({
    channel: 'uber_eats', channelStoreId: storeId, brandName: 'Fixture brand', locationCode: 'POLL_ORIGINAL_KITCHEN',
    cloverMerchantId: null, online: true, autoAccept: true, pausedUntil: null,
    meta: {
      provisioned: true, awaitingProvision: true, retained: 'initial', platformStatus: savedStatus,
      uberPos: { storeId, orderManager: 'foodhub', integrationEnabled: true },
    },
  });
}

function startPoll() {
  let issued!: () => void;
  let respond!: (response: Response) => void;
  const started = new Promise<void>((resolve) => { issued = resolve; });
  const response = new Promise<Response>((resolve) => { respond = resolve; });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const auth = new Headers(init?.headers).get('authorization');
    if (url.origin === origin && url.pathname === '/v1/eats/store/' + storeId + '/status' && method === 'GET') {
      expect(auth).toBe('Bearer fixture-app-token');
      issued();
      return response;
    }
    if (url.origin === origin && url.pathname === '/v1/eats/stores/' + storeId + '/pos_data' && method === 'DELETE') {
      expect(auth).toBe('Bearer fixture-merchant-token');
      return new Response(null, { status: 204 });
    }
    throw new Error('Unexpected synthetic provider call: ' + method + ' ' + url.pathname);
  });
  vi.stubGlobal('fetch', fetch);
  const result = runSync({ force: true, trigger: 'cron:test-poll-race' });
  const ready = Promise.race([
    started,
    result.then(() => { throw new Error('Scheduled sync did not start the status read'); }),
  ]);
  return { ready, release: respond, result, fetch };
}

beforeEach(async () => {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('FOODHUB_VIA_CLOVER', 'uber_eats');
  vi.stubEnv('FOODHUB_CLOVER_INVENTORY_SYNC', 'off');
  vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', undefined);
  vi.stubEnv('CLOVER_CLIENT_ID', undefined);
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('UBER_BASE_URL', origin);
  vi.stubEnv('UBER_CLIENT_ID', 'fixture-app');
  vi.stubEnv('UBER_CLIENT_SECRET', 'fixture-app-secret');
  vi.stubEnv('UBER_ACCESS_TOKEN', 'fixture-app-token');
  await getRepo().setKv('watch:settings', { enabled: false });
  await getRepo().setKv('uber-connect:' + sessionId, {
    createdAt: Date.now(), token: 'fixture-merchant-token',
    stores: [{ id: storeId, name: 'Synthetic Uber store' }],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('scheduled store status reads', () => {
  it.each([['successful', pausedReply], ['failed', failedReply]] as const)(
    'does not undo a completed Uber disconnect when a %s old poll returns', async (_result, reply) => {
      const repo = getRepo();
      const before = await mappedStore();
      const poll = startPoll();
      try {
        await poll.ready;
        const disconnected = await disconnectUber(new Request('http://hub.local/api/foodhub/uber-connect/disconnect', {
          method: 'POST',
          headers: {
            authorization: 'Basic ' + Buffer.from('owner:' + password).toString('base64'),
            'content-type': 'application/json',
          },
          body: JSON.stringify({ id: sessionId, storeId }),
        }), undefined);
        expect(disconnected.status, await disconnected.clone().text()).toBe(200);
        expect(await disconnected.json()).not.toHaveProperty('mappingConflict', true);
        const disconnectedStore = await repo.getStore(before.id);
        expect(disconnectedStore?.meta).toMatchObject({ provisioned: false, uberDisconnectedAt: expect.any(String) });
        expect(disconnectedStore?.meta).not.toHaveProperty('uberPos');

        poll.release(reply());
        const result = await poll.result;
        expect(result.ran).toBe(true);
        expect(await repo.getStore(before.id)).toEqual(disconnectedStore);
        expect(result.report?.stores.find((row) => row.storeId === before.id)).toMatchObject({ polled: true, ok: false, changed: false });
        expect(poll.fetch).toHaveBeenCalledTimes(2);
      } finally {
        poll.release(failedReply());
        await poll.result;
      }
    },
  );

  it.each(['move', 'delete'] as const)('discards the old response after a binding %s', async (change) => {
    const repo = getRepo();
    const before = await mappedStore();
    const poll = startPoll();
    try {
      await poll.ready;
      if (change === 'move') {
        await repo.updateStore(before.id, { locationCode: 'POLL_NEW_KITCHEN', cloverMerchantId: 'POLLNEWCLOVER' });
      } else {
        await repo.deleteStore(before.id);
      }
      const changedStore = await repo.getStore(before.id);

      poll.release(pausedReply());
      const result = await poll.result;
      expect(await repo.getStore(before.id)).toEqual(changedStore);
      expect(result.report?.stores.find((row) => row.storeId === before.id)).toMatchObject({ polled: true, ok: false, changed: false });
      if (changedStore) expect(result.report?.stores.find((row) => row.storeId === before.id)?.locationCode).toBe(changedStore.locationCode);
      expect(await repo.listActivity({ limit: 20 })).not.toContainEqual(expect.objectContaining({ action: 'platform_paused' }));
      expect(poll.fetch).toHaveBeenCalledTimes(1);
    } finally {
      poll.release(failedReply());
      await poll.result;
    }
  });

  it('merges a valid status with unrelated metadata saved while the provider responds', async () => {
    const repo = getRepo();
    const before = await mappedStore();
    const poll = startPoll();
    try {
      await poll.ready;
      await repo.updateStore(before.id, { meta: { ...before.meta, retained: 'newer', concurrent: true } });
      poll.release(pausedReply());
      const result = await poll.result;
      expect(await repo.getStore(before.id)).toMatchObject({
        online: false, pausedUntil: '2099-01-01T12:00:00.000Z',
        meta: { retained: 'newer', concurrent: true, platformStatus: { state: 'paused', source: 'sync' } },
      });
      expect(result.report?.stores.find((row) => row.storeId === before.id)).toMatchObject({ polled: true, ok: true, state: 'paused', changed: true });
      expect(poll.fetch).toHaveBeenCalledTimes(1);
    } finally {
      poll.release(failedReply());
      await poll.result;
    }
  });

  it('does not overwrite availability changed in the same millisecond immediately before the write', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date());
    const repo = getRepo();
    const before = await mappedStore();
    const poll = startPoll();
    const update = repo.updateStore.bind(repo);
    const newerPause = { online: false, pausedUntil: '2098-01-01T12:00:00.000Z', lastStatusSource: 'foodhub' };
    const raced = vi.spyOn(repo, 'updateStore').mockImplementationOnce(async (id, patch, expected) => {
      expect(id).toBe(before.id);
      const current = await update(id, newerPause);
      expect(current).toMatchObject({ updatedAt: before.updatedAt, meta: before.meta });
      return update(id, patch, expected);
    });
    try {
      await poll.ready;
      poll.release(pausedReply());
      const result = await poll.result;
      expect(await repo.getStore(before.id)).toEqual({ ...before, ...newerPause });
      expect(result.report?.stores.find((row) => row.storeId === before.id)).toMatchObject({ polled: true, ok: false, changed: false });
      expect(await repo.listActivity({ limit: 20 })).not.toContainEqual(expect.objectContaining({ action: 'platform_paused' }));
      expect(raced).toHaveBeenCalled();
      expect(poll.fetch).toHaveBeenCalledTimes(1);
    } finally {
      poll.release(failedReply());
      await poll.result;
      vi.useRealTimers();
    }
  });

  it('continues saving a fresh status for a stable DoorDash mapping', async () => {
    setDoorDashFixture();
    const repo = getRepo();
    const before = await repo.upsertStore({
      channel: 'doordash', channelStoreId: 'synthetic-doordash-store', brandName: 'Fixture brand', locationCode: 'POLL_ORIGINAL_KITCHEN',
      online: false, autoAccept: false, pausedUntil: null,
      meta: { retained: 'door dash metadata', platformStatus: { ...savedStatus, state: 'paused' } },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      expect(String(input)).toBe(origin + '/api/v1/stores/' + before.channelStoreId + '/store_details');
      expect(init?.method ?? 'GET').toBe('GET');
      return Response.json({ is_active: true });
    });
    vi.stubGlobal('fetch', fetch);
    const result = await runSync({ force: true, trigger: 'cron:test-poll-race' });
    expect(await repo.getStore(before.id)).toMatchObject({
      online: true, pausedUntil: null, lastStatusSource: 'doordash:platform',
      meta: { retained: 'door dash metadata', platformStatus: { state: 'online', source: 'sync' } },
    });
    expect(result.report?.stores.find((row) => row.storeId === before.id)).toMatchObject({ polled: true, ok: true, state: 'online', changed: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('never contacts a locked DoorDash mapping', async () => {
    setDoorDashFixture();
    const repo = getRepo();
    const before = await repo.upsertStore({
      channel: 'doordash', channelStoreId: 'synthetic-locked-store', brandName: 'Fixture brand', locationCode: 'POLL_ORIGINAL_KITCHEN',
      online: true, autoAccept: false, pausedUntil: null, meta: { menuLocked: true, platformStatus: savedStatus },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const result = await runSync({ force: true, trigger: 'cron:test-poll-race' });
    expect(fetch).not.toHaveBeenCalled();
    expect(await repo.getStore(before.id)).toEqual(before);
    expect(result.report?.stores[0]).toMatchObject({ polled: false, ok: false, state: 'online', changed: false, error: expect.stringMatching(/protected/) });
  });

  it('leaves the row untouched when DoorDash becomes locked during a read', async () => {
    setDoorDashFixture();
    const repo = getRepo();
    const before = await repo.upsertStore({
      channel: 'doordash', channelStoreId: 'synthetic-locking-store', brandName: 'Fixture brand', locationCode: 'POLL_ORIGINAL_KITCHEN',
      online: true, autoAccept: false, pausedUntil: null, meta: { platformStatus: savedStatus },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      await repo.updateStore(before.id, { meta: { ...before.meta, menuLocked: true } });
      return Response.json({ is_active: false });
    });
    vi.stubGlobal('fetch', fetch);
    const result = await runSync({ force: true, trigger: 'cron:test-poll-race' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await repo.getStore(before.id)).toMatchObject({ online: true, meta: { menuLocked: true, platformStatus: savedStatus } });
    expect(result.report?.stores[0]).toMatchObject({ polled: true, ok: false, changed: false });
    expect(await repo.listActivity({ limit: 20 })).not.toContainEqual(expect.objectContaining({ action: 'platform_deactivated' }));
  });
});
