import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as uber from '../lib/foodhub/adapters/uber-eats';
import { reopenExpiredPauses, resumeGuardPause, setStoresOnline } from '../lib/foodhub/ops';
import { getRepo } from '../lib/foodhub/repo';
import { GUARD_ACTOR, GUARD_REASON } from '../lib/foodhub/store-availability/common';
import { runSync } from '../lib/foodhub/sync';
import type { ChannelStore } from '../lib/foodhub/types';

const minute = 60_000;
let store: ChannelStore;
let until: number;

beforeEach(async () => {
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  vi.stubEnv('FOODHUB_VIA_CLOVER', '');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected guard test network request'); }));
  const repo = getRepo();
  await repo.setKv('watch:settings', { enabled: false });
  const listing = await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'test-tablet-guard',
    locationCode: 'TEST_KITCHEN', brandName: 'Test kitchen', autoAccept: false, online: true, meta: {} });
  vi.spyOn(uber.uberEatsAdapter, 'setStoreOnline').mockResolvedValue({ channel: 'uber_eats', ok: true, status: 'done', message: 'Fixture confirmed' });
  until = Date.now() + 30 * minute;
  const paused = await setStoresOnline([listing.id], false, { untilMs: until, reason: GUARD_REASON, actor: GUARD_ACTOR,
    guardTargets: [listing], guardEpisode: 'test-episode' });
  expect(paused[0].guardPause).toBeDefined();
  store = (await repo.getStore(listing.id))!;
  vi.mocked(uber.uberEatsAdapter.setStoreOnline).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('tablet guard ownership through a provider status sync', () => {
  it('defers reopening during a read failure, then reopens once after the provider confirms the same pause', async () => {
    const read = vi.spyOn(uber, 'fetchUberStoreStatus').mockResolvedValueOnce({ ok: false, state: 'unknown', error: 'Fixture status unavailable' });
    await runSync({ force: true });
    expect(await getRepo().getStore(store.id)).toMatchObject({ online: false, meta: {
      platformStatus: { source: 'dashboard', state: 'paused', detail: GUARD_REASON, error: 'Fixture status unavailable' },
    } });
    expect((await resumeGuardPause(store, Date.now())).outcome).toBe('deferred');
    expect(uber.uberEatsAdapter.setStoreOnline).not.toHaveBeenCalled();

    // Uber sends whole seconds and may return only the generic pause reason.
    read.mockResolvedValueOnce({ ok: true, state: 'paused', detail: 'PAUSED', until: new Date(Math.floor(until / 1000) * 1000).toISOString() });
    await runSync({ force: true });
    expect((await resumeGuardPause(store, Date.now())).outcome).toBe('resumed');
    expect(uber.uberEatsAdapter.setStoreOnline).toHaveBeenCalledTimes(1);
  });

  it.each(['another reason', 'another deadline'] as const)('retains a provider pause with %s past the previous expiry', async (change) => {
    const deadline = new Date(change === 'another deadline' ? until + minute : until).toISOString();
    const reason = change === 'another reason' ? 'STORE_BUSY' : 'PAUSED';
    vi.spyOn(uber, 'fetchUberStoreStatus').mockResolvedValueOnce({ ok: true, state: 'paused', detail: reason, until: deadline });
    await runSync({ force: true });
    expect(await getRepo().getStore(store.id)).toMatchObject({ online: false, pausedUntil: null, meta: {
      tabletGuardPause: null, platformStatus: { source: 'sync', state: 'paused', detail: reason, until: deadline },
    } });
    await resumeGuardPause(store, Date.now());
    await reopenExpiredPauses(until + 2 * minute);
    expect(uber.uberEatsAdapter.setStoreOnline).not.toHaveBeenCalled();
  });

  it('keeps a new manual pause written while a status read was in flight', async () => {
    const newDeadline = until + 20 * minute;
    vi.spyOn(uber, 'fetchUberStoreStatus').mockImplementationOnce(async () => {
      await setStoresOnline([store.id], false, { untilMs: newDeadline, reason: 'Fixture operator pause', actor: {
        username: 'test', name: 'Test operator', source: 'dashboard',
      } });
      return { ok: true, state: 'online' };
    });
    await runSync({ force: true });
    expect(await getRepo().getStore(store.id)).toMatchObject({ online: false, pausedUntil: new Date(newDeadline).toISOString(),
      meta: { platformStatus: { state: 'paused', detail: 'Fixture operator pause', source: 'dashboard' } } });
  });
});
