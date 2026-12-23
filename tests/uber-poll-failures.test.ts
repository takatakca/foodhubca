import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchUberStoreStatus, forgetUberTokenMemory, invalidateUberToken, isUberScopeRefusal, listUberCreatedOrders, uberAccessToken } from '../lib/foodhub/adapters/uber-eats';
import { recoverMissedUberOrders } from '../lib/foodhub/adapters/uber-events';
import { getRepo } from '../lib/foodhub/repo';
import { listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

const provider = vi.fn<typeof fetch>();
const token = () => Response.json({ access_token: 'test-only' });
const refused = () => Response.json({ error: 'invalid_scope', error_description: 'private-provider-detail' }, { status: 400 });
const store = { channel: 'uber_eats' as const, channelStoreId: 'poll-store', brandName: 'Po Poulet', locationCode: 'NDG_MAIN',
  autoAccept: false, online: true, meta: { uberPos: { orderManager: 'foodhub' } } };

beforeEach(() => {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubGlobal('fetch', provider.mockReset().mockImplementation(async () => { throw new Error('Unexpected request'); }));
  for (const [key, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_RETRY_TIMER: 'off', FOODHUB_MEV: 'off', FOODHUB_VIA_CLOVER: undefined,
    LIVE_CONNECTORS_GLOBAL_ENABLED: 'false', UBER_CLIENT_ID: 'test-app', UBER_CLIENT_SECRET: 'test-secret',
    UBER_ACCESS_TOKEN: undefined, UBER_AUTH_URL: 'https://auth.example.test/token', UBER_BASE_URL: 'https://api.example.test',
    UBER_OAUTH_SCOPE: 'eats.order eats.store eats.store.status.write', CLOVER_MERCHANT_ID: undefined, CLOVER_ACCESS_TOKEN: undefined,
    CLOVER_MERCHANT_TOKENS: undefined, ALERT_WEBHOOK_URL: undefined,
  })) vi.stubEnv(key, value);
  forgetUberTokenMemory();
});

afterEach(() => { forgetUberTokenMemory(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('Uber missed-order polling failures', () => {
  it('classifies a poll scope refusal without copying provider details, then retries the same scope', async () => {
    provider.mockResolvedValueOnce(refused()).mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({ orders: [] }));
    const error = await listUberCreatedOrders('a').catch(e => e);
    expect(isUberScopeRefusal(error)).toBe(true);
    expect(String(error)).toMatch(/invalid_scope/);
    expect(String(error)).not.toContain('private-provider-detail');
    // Inside the refusal window the refused scope is not requested again.
    const again = await listUberCreatedOrders('a').catch(e => e);
    expect(isUberScopeRefusal(again)).toBe(true);
    expect(provider).toHaveBeenCalledTimes(1);
    // Once the memory is reset (window over), the same scope is retried and recovers.
    await invalidateUberToken('poll');
    expect(await listUberCreatedOrders('a')).toEqual([]);
    expect(provider.mock.calls.slice(0, 2).map(([, init]) => new URLSearchParams(String(init?.body)).get('scope')))
      .toEqual(['eats.store.orders.read', 'eats.store.orders.read']);
  });

  it.each([429, 503])('does not remember an HTTP %i on the poll token as a scope refusal', async status => {
    provider.mockResolvedValueOnce(Response.json({}, { status })).mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({ orders: [] }));
    await expect(listUberCreatedOrders('a')).rejects.toThrow();
    expect(await listUberCreatedOrders('a')).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(3);
  });

  for (const kind of ['poll', 'store-inspection'] as const) {
    for (const cold of [false, true]) {
      it(`holds ${kind} for 239s and clears the stored refusal at 240s (${cold ? 'cold' : 'warm'})`, async () => {
        const start = Date.now();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
        const key = `uber:token:${kind}:refusal`;
        const expectRefusal = async () => {
          if (kind === 'poll') {
            expect(isUberScopeRefusal(await listUberCreatedOrders('a').catch(e => e))).toBe(true);
          } else {
            expect(await fetchUberStoreStatus('a')).toMatchObject({ ok: false, oauthScopeRefused: true });
          }
        };
        try {
          provider.mockResolvedValueOnce(refused());
          await expectRefusal();
          expect(await getRepo().getKv(key)).toMatchObject({ at: start });
          clock.mockReturnValue(start + 239_000);
          if (cold) forgetUberTokenMemory();
          await expectRefusal();
          expect(provider).toHaveBeenCalledTimes(1);
          clock.mockReturnValue(start + 240_000);
          if (cold) forgetUberTokenMemory();
          provider.mockResolvedValueOnce(token()).mockResolvedValueOnce(
            Response.json(kind === 'poll' ? { orders: [] } : { status: 'ONLINE' }));
          if (kind === 'poll') {
            expect(await listUberCreatedOrders('a')).toEqual([]);
          } else {
            expect(await fetchUberStoreStatus('a')).toMatchObject({ ok: true, state: 'online' });
          }
          expect(provider).toHaveBeenCalledTimes(3);
          expect(await getRepo().getKv(key)).toBeNull();
        } finally {
          clock.mockRestore();
        }
      });
    }
  }

  it('remembers the refusal in the store, and a granted token clears it', async () => {
    provider.mockResolvedValueOnce(refused());
    await listUberCreatedOrders('a').catch(e => e);
    expect(await getRepo().getKv('uber:token:poll:refusal')).toMatchObject({ message: expect.stringMatching(/invalid_scope/) });
    await invalidateUberToken('poll');
    expect(await getRepo().getKv('uber:token:poll:refusal')).toBeNull();
    provider.mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({ orders: [] }));
    expect(await listUberCreatedOrders('a')).toEqual([]);
    expect(await getRepo().getKv('uber:token:poll:refusal')).toBeNull();
  });

  it.each([429, 503])('stops scope probing on HTTP %i and does not cache an unproven denial', async status => {
    provider.mockResolvedValueOnce(refused()).mockResolvedValueOnce(Response.json({}, { status })).mockResolvedValue(token());
    await expect(uberAccessToken()).rejects.toThrow('HTTP ' + status);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(await uberAccessToken()).toBe('test-only');
  });

  it('does not relabel a provider error envelope as an empty poll or successful store status', async () => {
    provider.mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({ error: 'busy' }))
      .mockResolvedValueOnce(token()).mockResolvedValueOnce(Response.json({ error: 'busy' }));
    await expect(listUberCreatedOrders('a')).rejects.toThrow(/created-orders/);
    expect(await fetchUberStoreStatus('a')).toMatchObject({ ok: false, state: 'unknown' });
  });

  it('continues past a failed detail fetch and does not count an unparseable order as recovered', async () => {
    vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
    await getRepo().upsertStore(store);
    const seen: string[] = [];
    provider.mockImplementation(async url => {
      const path = new URL(String(url)).pathname;
      if (path === '/token') return token();
      if (path.endsWith('/created-orders')) return Response.json({ orders: ['a', 'b'].map(id => ({ id, placed_at: new Date(Date.now() - 120000).toISOString() })) });
      seen.push(path);
      return path.endsWith('/a') ? Response.json({}, { status: 503 }) : Response.json({});
    });
    const result = await recoverMissedUberOrders();
    expect(seen).toContain('/v2/eats/order/b');
    expect(result).toMatchObject({ recovered: 0, error: expect.any(String) });
    expect(await getRepo().findOrder('uber_eats', 'b')).toBeNull();
  });

  it('keeps the poll authorization incident open despite successful store reads until polling recovers', async () => {
    const repo = getRepo();
    const saved = await repo.upsertStore(store);
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false },
      { username: 'owner', name: 'Owner', source: 'dashboard' });
    const start = Date.now();
    const check = async (delta: number, error?: string) => {
      await repo.setKv('sync:last', { at: new Date(start + delta).toISOString(), stores: [{ storeId: saved.id, channel: 'uber_eats', polled: true, ok: true }],
        uberMissed: { recovered: 0, error } });
      await runWatch({ force: true, now: start + delta + 100 });
      return (await listIncidents({ status: ['open'] })).filter(i => i.kind === 'platform_auth_failed' && i.channel === 'uber_eats');
    };
    expect(await check(0, 'Uber order-list token refused: HTTP 400 (invalid_scope)')).toHaveLength(1);
    expect(await check(1000, 'Uber created-orders HTTP 503')).toHaveLength(1);
    expect(await check(2000)).toHaveLength(0);
  });
});
