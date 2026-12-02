import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as skip from '../lib/foodhub/adapters/skip';
import { reopenExpiredPauses, resumeGuardPause, setStoresOnline } from '../lib/foodhub/ops';
import { getRepo } from '../lib/foodhub/repo';
import { GUARD_ACTOR, GUARD_REASON } from '../lib/foodhub/store-availability/common';
import { guardPauseStamp } from '../lib/foodhub/store-availability/guard-reopen';
import { skipStatusRequest } from '../lib/foodhub/store-availability/skip-status-request';
import type { ChannelStore } from '../lib/foodhub/types';

const minute = 60_000;
const now = Date.now();
const operator = { name: 'Fixture manager', username: 'fixture', source: 'dashboard' as const };

async function listing(location: string, paused: boolean) {
  const repo = getRepo();
  const s = await repo.upsertStore({ channel: 'skip', channelStoreId: 'fixture-' + location, brandName: 'Fixture brand',
    locationCode: location, online: true, autoAccept: false, meta: {} });
  if (!paused) return s;
  // An existing listing whose last confirmed guard pause predates a new manual JET request.
  const checkedAt = new Date(now - 10 * minute).toISOString();
  const until = new Date(now + 20 * minute).toISOString();
  return (await repo.updateStore(s.id, { online: false, pausedUntil: until, lastStatusSource: 'foodhub', meta: {
    tabletGuardPause: guardPauseStamp(s, checkedAt, until),
    platformStatus: { source: 'dashboard', state: 'paused', detail: GUARD_REASON, checkedAt, until },
  } }))!;
}

async function manualPause(s: ChannelStore) {
  const rows = await setStoresOnline([s.id], false, { untilMs: now + 45 * minute, actor: operator,
    manual: { locations: [s.locationCode], minutes: 45 } });
  expect(rows[0].result.status).toBe('queued');
}

const pauseByGuard = (s: ChannelStore) => setStoresOnline([s.id], false, { reason: GUARD_REASON,
  untilMs: now + 30 * minute, actor: GUARD_ACTOR, guardEpisode: 'outage', guardTargets: [s], guardNow: now });

beforeEach(() => {
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  vi.stubEnv('FOODHUB_VIA_CLOVER', '');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request'); }));
  vi.spyOn(skip, 'requestSkipStatus').mockResolvedValue({ channel: 'skip', status: 'queued', ok: true, httpStatus: 202, message: 'Fixture JET accepted the request' });
  vi.spyOn(skip.skipAdapter, 'setStoreOnline').mockResolvedValue({ channel: 'skip', status: 'queued', ok: true, httpStatus: 202, message: 'Fixture JET accepted the request' });
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('manual Skip requests and the tablet guard', () => {
  it.each(['initial pause', 'extension', 'early reopening', 'timed reopening'] as const)(
    'honors the manual request saved after selection during %s and keeps the other kitchen independent', async (action) => {
      const north = await listing('NORTH', action !== 'initial pause');
      const south = await listing('SOUTH', true);
      // The operator acts on North after the scan has selected it but before dispatch.
      const repo = getRepo();
      const claim = repo.claimKv.bind(repo);
      vi.spyOn(repo, 'claimKv').mockImplementationOnce(async (key, value) => {
        const reserved = await claim(key, value);
        await manualPause(north);
        return reserved;
      });
      if (action === 'initial pause' || action === 'extension') await pauseByGuard(north);
      else if (action === 'early reopening') await resumeGuardPause(north, now);
      else await reopenExpiredPauses(now + 21 * minute);

      const updated = (await repo.getStore(north.id))!;
      expect(updated.online).toBe(north.online);
      expect(skipStatusRequest(updated)).toMatchObject({ online: false, phase: 'queued' });
      if (action !== 'timed reopening') await resumeGuardPause(south, now);
      expect(vi.mocked(skip.skipAdapter.setStoreOnline).mock.calls.map(([store]) => store.id)).toEqual([south.id]);
      expect(skip.requestSkipStatus).toHaveBeenCalledTimes(1);
    });

  it('preserves a pending manual pause when an earlier guarded reopen finishes', async () => {
    const north = await listing('NORTH', true);
    vi.mocked(skip.skipAdapter.setStoreOnline).mockImplementationOnce(async () => {
      await manualPause(north);
      return { channel: 'skip', status: 'done', ok: true, message: 'Fixture confirmed previous reopening' };
    });
    const done = await resumeGuardPause(north, now);
    const current = (await getRepo().getStore(north.id))!;
    expect(done.outcome).toBe('released');
    expect(current.online).toBe(false);
    expect(skipStatusRequest(current)).toMatchObject({ phase: 'queued', online: false });
    expect(skip.skipAdapter.setStoreOnline).toHaveBeenCalledTimes(1);
  });

  it.each([{ httpStatus: 403, calls: 2 }, { httpStatus: 401, calls: 1 }, { httpStatus: 503, calls: 1 }])(
    'retries only a documented Skip status refusal after HTTP $httpStatus', async ({ httpStatus, calls }) => {
      const north = await listing('NORTH', true);
      vi.mocked(skip.skipAdapter.setStoreOnline).mockResolvedValue({ channel: 'skip', ok: false, status: 'error', httpStatus, message: 'Fixture provider response' });
      await resumeGuardPause(north, now);
      await resumeGuardPause(north, now + 6 * minute);
      expect(skip.skipAdapter.setStoreOnline).toHaveBeenCalledTimes(calls);
      expect((await getRepo().getStore(north.id))?.online).toBe(false);
    });
});
