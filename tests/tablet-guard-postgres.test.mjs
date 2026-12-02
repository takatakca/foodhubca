import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { startRestProxy } from '../scripts/e2e/postgrest.mjs';
import { createServiceClient } from '../lib/supabase/server';
import { getRepo } from '../lib/foodhub/repo';
import { saveHours } from '../lib/foodhub/hours';
import { getGuardState, GUARD_KEY, GUARD_STATE_KEY, saveGuardConfig, tickDowntimeGuard } from '../lib/foodhub/store-availability/downtime-guard';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// The native CI job provides a fresh database. Ordinary tests still run the larger in-memory guard suite.
it.skipIf(process.env.FOODHUB_GUARD_POSTGRES_E2E !== '1')('reopens a persisted guard pause and retries only the store that refused', async () => {
  const target = new URL(process.env.FOODHUB_CRASH_POSTGREST_URL);
  expect(target.hostname).toBe('127.0.0.1');
  expect(process.env.FOODHUB_CRASH_SERVICE_KEY).toBeTruthy();
  const proxy = await startRestProxy({ target: target.href, port: 0 });
  try {
    vi.stubEnv('SUPABASE_URL', proxy.url);
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', process.env.FOODHUB_CRASH_SERVICE_KEY);
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
    vi.stubEnv('FOODHUB_TIMEZONE', 'UTC');

    // Only the real PostgREST proxy and the simulated DoorDash status response are reachable.
    const platform = 'http://127.0.0.1:9';
    vi.stubEnv('DOORDASH_BASE_URL', platform);
    for (const key of ['DOORDASH_DEVELOPER_ID', 'DOORDASH_KEY_ID', 'DOORDASH_PROVIDER_TYPE', 'DOORDASH_WEBHOOK_SECRET']) vi.stubEnv(key, 'fixture');
    vi.stubEnv('DOORDASH_SIGNING_SECRET', Buffer.from('fixture-signer').toString('base64url'));
    vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
    vi.stubEnv('DOORDASH_ENV', 'production');
    const nativeFetch = globalThis.fetch;
    const requests = [];
    let refuse = true;
    const kitchen = 'GUARD_FIXTURE_' + randomUUID();
    const keys = ['first', 'second'].map((suffix) => kitchen + '-' + suffix);
    vi.stubGlobal('fetch', async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin === proxy.url) return nativeFetch(input, init);
      expect(url.origin).toBe(platform);
      expect(init.method).toBe('PUT');
      const store = keys.find((key) => url.pathname === '/api/v1/stores/' + key + '/status');
      expect(store).toBeDefined();
      const online = JSON.parse(init.body).is_active;
      requests.push({ store, online });
      return Response.json({}, { status: online && store === keys[1] && refuse ? 400 : 200 });
    });

    const repo = getRepo();
    const db = createServiceClient();
    expect(repo.mode).toBe('supabase');
    const singletonKeys = ['hours', GUARD_KEY, GUARD_STATE_KEY];
    for (const key of singletonKeys) expect(await repo.getKv(key)).toBeNull();
    const opened = Date.parse('2026-10-16T18:00:00Z');
    const iso = (stamp) => new Date(stamp).toISOString();
    const tablet = async (seenAt, heartbeat = true) => repo.putDocs('devices', [{
      id: kitchen, key: kitchen, at: iso(seenAt),
      data: { id: kitchen, name: 'Fixture tablet', locationCode: kitchen, enrolledAt: iso(opened - 86_400_000), lastSeenAt: iso(seenAt),
        ...(heartbeat ? { soundOn: true, visible: true } : {}) },
    }]);
    const stores = [];
    // Call through to the real insert. Remember the exact reservation keys to clean up after the scenario.
    const reservations = vi.spyOn(repo, 'claimKv');
    try {
      const week = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((day) => [day, [{ open: '10:00', close: '23:00' }]]));
      await saveHours({ locations: { [kitchen]: week }, brands: {}, holidays: [] });
      await saveGuardConfig(kitchen, { enabled: true, graceMin: 5, pauseMin: 30, channels: ['doordash'] }, { name: 'Fixture operator', source: 'dashboard' });
      for (const key of keys) stores.push(await repo.upsertStore({ channel: 'doordash', channelStoreId: key, brandName: 'Fixture brand', locationCode: kitchen, autoAccept: false, online: true, meta: {} }));
      await tablet(opened - 600_000, false);
      expect((await tickDowntimeGuard(opened)).paused.sort()).toEqual(stores.map((s) => s.id).sort());
      const persisted = await repo.getStore(stores[1].id);
      expect(Date.parse(persisted.pausedUntil)).toBe(Date.parse(persisted.meta.tabletGuardPause.until));

      // A rewritten legacy enrollment can have a recent timestamp before its first kitchen heartbeat.
      await tablet(opened + 30_000, false);
      expect((await tickDowntimeGuard(opened + 30_000)).resumed).toEqual([]);
      expect(requests.filter((request) => request.online)).toHaveLength(0);
      expect((await getGuardState())[kitchen].storeIds.sort()).toEqual(stores.map((store) => store.id).sort());

      const recover = async (minute) => {
        const now = opened + minute * 60_000;
        await tablet(now);
        return tickDowntimeGuard(now);
      };
      expect((await recover(1)).resumed).toEqual([stores[0].id]);
      expect((await getGuardState())[kitchen].resume.retryIds).toEqual([stores[1].id]);
      expect((await repo.getStore(stores[1].id)).online).toBe(false);
      refuse = false;
      expect((await recover(2)).resumed).toEqual([]);
      expect((await recover(6)).resumed).toEqual([stores[1].id]);
      expect((await getGuardState())[kitchen]).toBeUndefined();
      expect((await repo.getStore(stores[1].id)).online).toBe(true);
      expect(requests.filter((r) => r.online).map((r) => r.store).sort()).toEqual([keys[0], keys[1], keys[1]].sort());
    } finally {
      for (const { id } of stores) {
        await db.from('fh_jobs').delete().eq('request->>storeId', id).throwOnError();
        await repo.deleteStore(id);
      }
      await db.from('fh_activity').delete().eq('location_code', kitchen).throwOnError();
      await repo.deleteDocs('devices', [kitchen]);
      await db.from('fh_kv').delete().in('key', singletonKeys).throwOnError();
      const claimedKeys = reservations.mock.calls.map(([key]) => key);
      reservations.mockRestore();
      if (claimedKeys.length) await db.from('fh_kv').delete().in('key', claimedKeys).throwOnError();
    }
  } finally {
    await proxy.close();
  }
});
