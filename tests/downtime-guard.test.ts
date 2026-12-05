// Store availability center — "Garde tablette éteinte": off by default, acts only when every tablet of an open kitchen is
// off past the grace time, pauses only the chosen channels, never touches locked stores, resumes only its own pauses.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelAdapter, ChannelKey, ChannelResult, ChannelStore } from '../lib/foodhub/types';

const h = vi.hoisted(() => ({
  calls: [] as Array<{ id: string; online: boolean; untilMs?: number; reason?: string }>,
  status: 'done' as ChannelResult['status'],
  statusById: {} as Record<string, ChannelResult['status']>,
  reply: undefined as ((store: ChannelStore, online: boolean) => Promise<ChannelResult>) | undefined,
}));
vi.mock('../lib/foodhub/adapters', async (orig) => {
  const real = await orig<typeof import('../lib/foodhub/adapters')>();
  const fake = (channel: ChannelKey): ChannelAdapter => ({
    ...real.ADAPTERS[channel],
    setStoreOnline: async (store: ChannelStore, online: boolean, untilMs?: number, reason?: string) => {
      h.calls.push({ id: store.id, online, untilMs, reason });
      if (h.reply) return h.reply(store, online);
      const status = h.statusById[store.id] ?? h.status;
      return { channel, ok: status === 'done', status, message: status === 'blocked' ? 'Live connector off — not sent' : 'ok' };
    },
  });
  return { ...real, getAdapter: (key: string) => fake(key as ChannelKey) };
});

import { GUARD_REASON } from '../lib/foodhub/store-availability/common';
import { DEFAULT_GUARD, GUARD_KEY, GUARD_STATE_KEY, getGuardConfigs, getGuardState, saveGuardConfig, tickDowntimeGuard } from '../lib/foodhub/store-availability/downtime-guard';
import { statusHistory, toCsv } from '../lib/foodhub/store-availability/history';
import { saveHours } from '../lib/foodhub/hours';
import { reopenExpiredPauses, setStoresOnline } from '../lib/foodhub/ops';
import { getRepo } from '../lib/foodhub/repo';
import { localWallToUtcMs } from '../lib/foodhub/time';
import type { DayKey, PlatformStatus, WeeklyHours } from '../lib/foodhub/types';
import { FORBIDDEN_STORE_IDS } from '../lib/foodhub/public-directory';

/** The owner's never-touched DoorDash store, from the constant the code uses (never typed out here). */
const FORBIDDEN_ID = [...FORBIDDEN_STORE_IDS][0];

const TZ = 'America/Toronto';
const LOC = 'NDG_MAIN';
const OTHER_LOC = 'FIXTURE_OTHER_KITCHEN';
const DAYS: DayKey[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const week = (open: string, close: string): WeeklyHours => Object.fromEntries(DAYS.map((d) => [d, [{ open, close }]])) as unknown as WeeklyHours;
const OPEN = localWallToUtcMs(2026, 10, 16, 18, 0, TZ); // Friday 18:00
const CLOSED = localWallToUtcMs(2026, 10, 16, 10, 0, TZ);
const MIN = 60_000;
const PERSON = { username: 'mona', name: 'Mona', source: 'dashboard' as const };
const ids: Record<string, string> = {};

async function store(key: string, brandName: string, channel: ChannelKey, channelStoreId: string, meta: Record<string, unknown> = {}, locationCode = LOC) {
  const s = await getRepo().upsertStore({ channel, channelStoreId, brandName, locationCode, autoAccept: true, online: true, pausedUntil: null, meta });
  ids[key] = s.id;
}
async function tablet(lastSeenMs: number | null, id = 'd1', locationCode = LOC) {
  await getRepo().putDocs('devices', [{ id, key: locationCode, at: 'x', data: { id, name: id, locationCode, enrolledBy: 'x', enrolledAt: new Date(OPEN - 86400_000).toISOString(), lastSeenAt: lastSeenMs ? new Date(lastSeenMs).toISOString() : null, ...(lastSeenMs != null ? { soundOn: null, visible: null } : {}) } }]);
}
const get = async (key: string) => (await getRepo().getStore(ids[key]))!;
const detail = async (key: string) => ((await get(key)).meta.platformStatus as PlatformStatus | undefined)?.detail;
const on = (cfg: Partial<typeof DEFAULT_GUARD> = {}) => saveGuardConfig(LOC, { ...DEFAULT_GUARD, enabled: true, ...cfg }, PERSON);

async function backAt(now: number) {
  await tablet(now);
  return tickDowntimeGuard(now);
}

const confirmed = (store: ChannelStore): ChannelResult => ({ channel: store.channel, ok: true, status: 'done', message: 'Confirmed by fixture' });
const refused = (store: ChannelStore): ChannelResult => ({ channel: store.channel, ok: false, status: 'error', httpStatus: 400, message: 'Refused by fixture' });

function signal() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

function failKvRead(key: string) {
  const repo = getRepo();
  const read = repo.getKv.bind(repo);
  return vi.spyOn(repo, 'getKv').mockImplementation(async (requestedKey) => {
    if (requestedKey === key) throw new Error('Fixture storage read failed');
    return read(requestedKey);
  });
}

beforeEach(async () => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  process.env.FOODHUB_TIMEZONE = TZ;
  (globalThis as any).__foodhubMem = undefined;
  h.calls.length = 0;
  h.status = 'done';
  h.statusById = {};
  h.reply = undefined;
  await saveHours({ locations: { [LOC]: week('16:00', '03:00') }, brands: {}, holidays: [] });
  await store('alphaUber', 'Alpha', 'uber_eats', 'ue-1');
  await store('forbidden', 'Alpha', 'doordash', FORBIDDEN_ID);
  await store('forbiddenByNumber', 'Alpha', 'doordash', 'msid-1', { platformStoreId: FORBIDDEN_ID });
  await store('dnt', 'Alpha', 'skip', 'sk-1', { doNotTouch: true });
  await store('betaSkip', 'Beta', 'skip', 'sk-2');
  await store('betaTgtg', 'Beta', 'tgtg', 'tg-1');
  await store('relay', 'Beta', 'doordash', 'relay:abc');
});
afterEach(() => vi.restoreAllMocks());

describe('tablet-off guard', () => {
  it('is OFF by default: nothing happens', async () => {
    expect(await getGuardConfigs()).toEqual({});
    expect(await getGuardState()).toEqual({});
    await tablet(OPEN - 60 * MIN);
    const r = await tickDowntimeGuard(OPEN);
    expect(r.paused).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it('outside the opening hours, without tablets or without hours: nothing', async () => {
    await on();
    await tickDowntimeGuard(OPEN); // no tablet enrolled
    expect(h.calls).toEqual([]);
    await tablet(CLOSED - 60 * MIN);
    await tickDowntimeGuard(CLOSED);
    expect(h.calls).toEqual([]);
    await saveHours({ locations: {}, brands: {}, holidays: [] });
    await tickDowntimeGuard(OPEN);
    expect(h.calls).toEqual([]);
  });

  it('respects the grace time, pauses only the chosen channels, never a locked, forbidden or relay store', async () => {
    await on({ graceMin: 5, pauseMin: 30, channels: ['uber_eats', 'doordash', 'skip'] });
    await tablet(OPEN - 3 * MIN);
    await tickDowntimeGuard(OPEN);
    expect(h.calls).toEqual([]); // off for 3 min < 5
    await tablet(OPEN - 6 * MIN);
    const r = await tickDowntimeGuard(OPEN);
    expect(r.paused.sort()).toEqual([ids.alphaUber, ids.betaSkip].sort());
    expect(h.calls.map((c) => c.id).sort()).toEqual([ids.alphaUber, ids.betaSkip].sort());
    expect(h.calls.every((c) => !c.online && c.untilMs === OPEN + 30 * MIN && c.reason === GUARD_REASON)).toBe(true);
    for (const k of ['forbidden', 'forbiddenByNumber', 'dnt', 'relay', 'betaTgtg']) expect((await get(k)).online).toBe(true);
    expect(await detail('alphaUber')).toBe(GUARD_REASON);
    expect((await get('alphaUber')).pausedUntil).toBe(new Date(OPEN + 30 * MIN).toISOString());
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: expect.arrayContaining([ids.alphaUber, ids.betaSkip]) });
  });

  it('re-extends every pauseMin/2 while the tablets stay off', async () => {
    await on({ pauseMin: 30, channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    expect(h.calls.length).toBe(1);
    await tickDowntimeGuard(OPEN + 10 * MIN);
    expect(h.calls.length).toBe(1); // < 15 min
    const r = await tickDowntimeGuard(OPEN + 16 * MIN);
    expect(r.extended).toEqual([ids.alphaUber]);
    expect(h.calls[1]).toMatchObject({ id: ids.alphaUber, online: false, untilMs: OPEN + 46 * MIN });
  });

  it('when a tablet is back it resumes only what it paused; a person’s re-pause is kept', async () => {
    await on({ channels: ['uber_eats', 'skip'] });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    // Meanwhile a person pauses Beta's Skip store for their own reason: theirs now.
    await setStoresOnline([ids.betaSkip], false, { reason: 'Kitchen too busy', actor: PERSON });
    // A store the guard never paused, paused by a person: never resumed by the guard.
    await setStoresOnline([ids.betaTgtg], false, { reason: 'Closed', actor: PERSON });
    h.calls.length = 0;
    await tablet(OPEN + 5 * MIN);
    const r = await tickDowntimeGuard(OPEN + 5 * MIN + 1000);
    expect(r.resumed).toEqual([ids.alphaUber]);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, true]]);
    expect((await get('alphaUber')).online).toBe(true);
    expect((await get('betaSkip')).online).toBe(false);
    expect(await detail('betaSkip')).toBe('Kitchen too busy');
    expect((await get('betaTgtg')).online).toBe(false);
    expect((await getGuardState())[LOC]).toBeUndefined();
  });

  it('switching the guard off gives back what it paused', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    await saveGuardConfig(LOC, { ...DEFAULT_GUARD, enabled: false }, PERSON);
    h.calls.length = 0;
    const r = await tickDowntimeGuard(OPEN + MIN);
    expect(r.resumed).toEqual([ids.alphaUber]);
    expect(h.calls.map((call) => [call.id, call.online])).toEqual([[ids.alphaUber, true]]);
    expect((await getGuardState())[LOC]).toBeUndefined();
  });

  it('retries only the refused reopening at five then fifteen minutes and leaves the other kitchen and new locks alone', async () => {
    await saveHours({ locations: { [LOC]: week('16:00', '03:00'), [OTHER_LOC]: week('16:00', '03:00') }, brands: {}, holidays: [] });
    await store('secondKitchen', 'Other', 'skip', 'other-kitchen-skip', {}, OTHER_LOC);
    await store('newLock', 'Alpha', 'doordash', 'lock-after-pause');
    await on({ channels: ['uber_eats', 'skip', 'doordash'], pauseMin: 120 });
    await saveGuardConfig(OTHER_LOC, { enabled: true, channels: ['skip'], pauseMin: 120 }, PERSON);
    await tablet(OPEN - 10 * MIN);
    await tablet(OPEN - 10 * MIN, 'other-device', OTHER_LOC);
    const paused = await tickDowntimeGuard(OPEN);
    expect(paused.paused.sort()).toEqual([ids.alphaUber, ids.betaSkip, ids.newLock, ids.secondKitchen].sort());
    const locked = await get('newLock');
    await getRepo().updateStore(locked.id, { meta: { ...locked.meta, menuLocked: true } });
    h.calls.length = 0;
    h.reply = async (s) => s.id === ids.betaSkip ? refused(s) : confirmed(s);

    const first = OPEN + MIN;
    expect((await backAt(first)).resumed).toEqual([ids.alphaUber]);
    expect(h.calls.map((c) => c.id).sort()).toEqual([ids.alphaUber, ids.betaSkip].sort());
    expect((await get('betaSkip')).online).toBe(false);
    expect((await getGuardState())[LOC]).toBeDefined();
    h.calls.length = 0;
    await backAt(first + 5 * MIN - 1);
    expect(h.calls).toEqual([]);
    await backAt(first + 5 * MIN);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.betaSkip, true]]);
    h.calls.length = 0;
    h.reply = undefined;
    await backAt(first + 20 * MIN - 1);
    expect(h.calls).toEqual([]);
    expect((await backAt(first + 20 * MIN)).resumed).toEqual([ids.betaSkip]);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.betaSkip, true]]);
    expect((await getGuardState())[LOC]).toBeUndefined();
    expect((await get('secondKitchen')).online).toBe(false);
    expect((await get('newLock')).online).toBe(false);
  });

  it.each(['resume', 'same-reason pause'] as const)('leaves a manual %s alone after the first reopening was refused', async (change) => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    h.reply = async (s) => refused(s);
    expect((await backAt(OPEN + MIN)).resumed).toEqual([]);
    h.reply = undefined;
    await setStoresOnline([ids.alphaUber], change === 'resume', {
      reason: GUARD_REASON, untilMs: OPEN + 30 * MIN, actor: PERSON,
    });
    h.calls.length = 0;
    expect((await backAt(OPEN + 6 * MIN)).resumed).toEqual([]);
    expect(h.calls).toEqual([]);
    expect((await get('alphaUber')).online).toBe(change === 'resume');
  });

  it('recognizes a person’s replacement pause even with the same text and deadline before recovery', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    await setStoresOnline([ids.alphaUber], false, { actor: PERSON, reason: GUARD_REASON, untilMs: OPEN + 30 * MIN });
    h.calls.length = 0;
    expect((await backAt(OPEN + MIN)).resumed).toEqual([]);
    expect(h.calls).toEqual([]);
    expect((await get('alphaUber')).online).toBe(false);
  });

  it.each(['guard', 'expiry after guard tick'] as const)('recovers a pre-upgrade guard pause through the %s after one refusal', async (next) => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    const repo = getRepo();
    const listing = await get('alphaUber');
    const metadata = { ...listing.meta };
    delete metadata.tabletGuardPause;
    await repo.updateStore(listing.id, { meta: metadata });
    const state = structuredClone(await getGuardState());
    delete state[LOC].guardPauses;
    await repo.setKv(GUARD_STATE_KEY, state);
    h.calls.length = 0;
    h.reply = async (s) => refused(s);
    expect((await backAt(OPEN + MIN)).resumed).toEqual([]);
    expect(h.calls.map((c) => c.online)).toEqual([true]);
    h.reply = undefined;
    if (next === 'guard') {
      expect((await backAt(OPEN + 6 * MIN)).resumed).toEqual([ids.alphaUber]);
    } else {
      await backAt(OPEN + 30 * MIN);
      await reopenExpiredPauses(OPEN + 30 * MIN);
    }
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, true], [ids.alphaUber, true]]);
    expect((await get('alphaUber')).online).toBe(true);
  });

  it('pauses a successfully reopened store again after a new tablet outage without reopening the still-paused sibling', async () => {
    await on({ channels: ['uber_eats', 'skip'], graceMin: 5, pauseMin: 30 });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    h.reply = async (s) => s.id === ids.betaSkip ? refused(s) : confirmed(s);
    expect((await backAt(OPEN + MIN)).resumed).toEqual([ids.alphaUber]);
    h.reply = undefined;
    h.calls.length = 0;
    await tickDowntimeGuard(OPEN + 4 * MIN); // Device is offline, but three silent minutes are within its grace.
    expect(h.calls).toEqual([]);
    const relapse = await tickDowntimeGuard(OPEN + 7 * MIN);
    expect(relapse.paused).toEqual([ids.alphaUber]);
    expect(relapse.resumed).toEqual([]);
    expect(h.calls.filter((c) => c.online)).toEqual([]);
    expect((await get('alphaUber')).online).toBe(false);
    expect((await get('betaSkip')).online).toBe(false);
    expect((await backAt(OPEN + 8 * MIN)).resumed.sort()).toEqual([ids.alphaUber, ids.betaSkip].sort());
  });

  it.each(['queued', 'transport unknown', 'server error'] as const)('does not count or resubmit a reopening with an unconfirmed provider result (%s)', async (outcome) => {
    await on({ channels: ['uber_eats'], pauseMin: 15 });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    h.calls.length = 0;
    h.reply = async (s) => outcome === 'queued'
      ? { ...confirmed(s), status: 'queued', httpStatus: 202 }
      : { channel: s.channel, ok: false, status: 'error', message: 'Response unknown', ...(outcome === 'server error' ? { httpStatus: 503 } : {}) };

    expect((await backAt(OPEN + MIN)).resumed).toEqual([]);
    expect((await get('alphaUber')).online).toBe(false);
    expect(await detail('alphaUber')).toBe(GUARD_REASON);
    const history = await statusHistory({ locationCode: LOC });
    expect(history.filter((entry) => entry.event === 'guard_resume').map((entry) => entry.result))
      .toEqual([outcome === 'queued' ? 'pending' : 'unconfirmed']);
    h.reply = undefined;
    expect((await backAt(OPEN + 6 * MIN)).resumed).toEqual([]);
    await reopenExpiredPauses(OPEN + 16 * MIN);
    expect((await backAt(OPEN + 17 * MIN)).resumed).toEqual([]);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, true]]);
    expect((await get('alphaUber')).online).toBe(false);
  });

  it.each([
    { httpStatus: 400, retry: true }, { httpStatus: 403, retry: true },
    { httpStatus: 404, retry: true }, { httpStatus: 429, retry: true },
    { httpStatus: 401, retry: false }, { httpStatus: 405, retry: false },
    { httpStatus: 415, retry: false }, { httpStatus: 422, retry: false },
  ])('uses only documented Skip refusals for guard and timer retries (HTTP $httpStatus)', async ({ httpStatus, retry }) => {
    await on({ channels: ['skip'], pauseMin: 15 });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.betaSkip]);
    h.calls.length = 0;
    h.reply = async (s) => ({ ...refused(s), httpStatus });
    const first = OPEN + MIN;
    expect((await backAt(first)).resumed).toEqual([]);
    const history = (await statusHistory({ locationCode: LOC, channel: 'skip' })).filter((entry) => entry.event === 'guard_resume');
    await backAt(first + 5 * MIN - 1);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.betaSkip, true]]);
    await backAt(first + 5 * MIN);
    const callsAfterFiveMinutes = h.calls.length;
    // The initial pause has now expired and the second refusal's fifteen-minute wait has elapsed.
    h.reply = undefined;
    await reopenExpiredPauses(first + 20 * MIN);
    expect(callsAfterFiveMinutes).toBe(retry ? 2 : 1);
    expect(h.calls.map((c) => c.id)).toEqual(retry ? [ids.betaSkip, ids.betaSkip, ids.betaSkip] : [ids.betaSkip]);
    expect((await get('betaSkip')).online).toBe(retry);
    const expectedHistory = retry ? 'failed' : 'unconfirmed';
    expect(history.map((entry) => entry.result)).toEqual([expectedHistory]);
    expect(toCsv(history)).toContain(`,${expectedHistory},`);
  });

  it('sends one reopening when a returning tablet and the timed expiry overlap', async () => {
    await on({ channels: ['uber_eats'], pauseMin: 15 });
    await tablet(OPEN - 10 * MIN);
    await tickDowntimeGuard(OPEN);
    h.calls.length = 0;
    const at = OPEN + 15 * MIN;
    const sending = signal();
    const duplicate = signal();
    const response = signal();
    h.reply = async (s) => {
      if (h.calls.length === 1) sending.release(); else duplicate.release();
      await response.promise;
      return confirmed(s);
    };
    await tablet(at);
    const expiry = reopenExpiredPauses(at);
    await sending.promise;
    const guard = tickDowntimeGuard(at);
    try { await Promise.race([guard, duplicate.promise]); }
    finally { response.release(); }
    await Promise.all([expiry, guard]);

    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, true]]);
    expect((await get('alphaUber')).online).toBe(true);
    expect((await backAt(at + MIN)).resumed).toEqual([]);
    expect((await getGuardState())[LOC]).toBeUndefined();
  });

  it.each(['new manual pause', 'new kitchen'] as const)('preserves a %s made while the provider is answering the previous reopen', async (change) => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    h.calls.length = 0;
    const sending = signal();
    const response = signal();
    h.reply = async (s, online) => {
      if (online) { sending.release(); await response.promise; }
      return confirmed(s);
    };
    const recovery = backAt(OPEN + MIN);
    await sending.promise;
    try {
      if (change === 'new manual pause') {
        await setStoresOnline([ids.alphaUber], false, { reason: GUARD_REASON, untilMs: OPEN + 30 * MIN, actor: PERSON });
      } else {
        await getRepo().updateStore(ids.alphaUber, { locationCode: OTHER_LOC });
      }
    } finally { response.release(); }
    expect((await recovery).resumed).toEqual([]);
    expect((await statusHistory({ locationCode: LOC })).find((entry) => entry.event === 'guard_resume')?.result).toBe('superseded');
    expect(await get('alphaUber')).toMatchObject({ online: false, locationCode: change === 'new kitchen' ? OTHER_LOC : LOC });
    expect((await backAt(OPEN + 6 * MIN)).resumed).toEqual([]);
    expect(h.calls.filter((c) => c.online)).toHaveLength(1);
  });

  it('keeps its episode and leaves stores alone when guard rules cannot be read', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    const episode = structuredClone(await getGuardState());
    h.calls.length = 0;

    const read = failKvRead(GUARD_KEY);
    const skipped = await tickDowntimeGuard(OPEN + 16 * MIN);
    read.mockRestore();

    expect(skipped.resumed).toEqual([]);
    expect(h.calls).toEqual([]);
    expect(await getGuardState()).toEqual(episode);
    expect((await get('alphaUber')).online).toBe(false);
    expect((await tickDowntimeGuard(OPEN + 17 * MIN)).extended).toEqual([ids.alphaUber]);
  });

  it('keeps the episode and a manual reopening when guard state cannot be read', async () => {
    await on({ channels: ['uber_eats', 'skip'] });
    await tablet(OPEN - 10 * MIN);
    h.statusById[ids.betaSkip] = 'blocked';
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    await setStoresOnline([ids.alphaUber], true, { actor: PERSON });
    const episode = structuredClone(await getGuardState());
    h.calls.length = 0;

    const read = failKvRead(GUARD_STATE_KEY);
    const skipped = await tickDowntimeGuard(OPEN + 16 * MIN);
    read.mockRestore();

    expect(skipped.paused).toEqual([]);
    expect(h.calls).toEqual([]);
    expect(await getGuardState()).toEqual(episode);
    expect((await get('alphaUber')).online).toBe(true);
    await tickDowntimeGuard(OPEN + 17 * MIN);
    expect(h.calls.map((call) => call.id)).toEqual([ids.betaSkip]);
    expect((await get('alphaUber')).online).toBe(true);
  });

  it('does not forget manual reopenings after a pause expires while hours are unreadable', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    await setStoresOnline([ids.alphaUber], true, { actor: PERSON });
    const episode = structuredClone(await getGuardState());
    h.calls.length = 0;

    const read = failKvRead('hours');
    await tickDowntimeGuard(OPEN + 31 * MIN);
    read.mockRestore();

    expect(h.calls).toEqual([]);
    expect(await getGuardState()).toEqual(episode);
    expect((await tickDowntimeGuard(OPEN + 32 * MIN)).paused).toEqual([]);
    expect(h.calls).toEqual([]);
    expect((await get('alphaUber')).online).toBe(true);
  });

  it.each(['heartbeat', 'explicit disable'] as const)('resumes its own pauses after %s even while hours are unreadable', async (event) => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    if (event === 'heartbeat') await tablet(OPEN + MIN);
    else await saveGuardConfig(LOC, { ...DEFAULT_GUARD, enabled: false }, PERSON);
    h.calls.length = 0;

    const read = failKvRead('hours');
    const resumed = await tickDowntimeGuard(OPEN + MIN + 1000);
    read.mockRestore();

    expect(resumed.resumed).toEqual([ids.alphaUber]);
    expect(h.calls.map((call) => [call.id, call.online])).toEqual([[ids.alphaUber, true]]);
    expect((await getGuardState())[LOC]).toBeUndefined();
  });

  it('skips a malformed kitchen’s rule while processing a valid kitchen independently', async () => {
    await saveHours({ locations: { [LOC]: week('16:00', '03:00'), [OTHER_LOC]: week('16:00', '03:00') }, brands: {}, holidays: [] });
    await store('gammaUber', 'Gamma', 'uber_eats', 'fixture-ue-other', {}, OTHER_LOC);
    await on({ channels: ['uber_eats'] });
    await saveGuardConfig(OTHER_LOC, { enabled: true, channels: ['uber_eats'] }, PERSON);
    await tablet(OPEN - 10 * MIN);
    await tablet(OPEN - 10 * MIN, 'd2', OTHER_LOC);
    expect((await tickDowntimeGuard(OPEN)).paused.sort()).toEqual([ids.alphaUber, ids.gammaUber].sort());
    const episode = structuredClone((await getGuardState())[LOC]);
    const rules = await getGuardConfigs();
    await getRepo().setKv(GUARD_KEY, { ...rules, [LOC]: { ...rules[LOC], pauseMin: 0 } });
    h.calls.length = 0;

    const tick = await tickDowntimeGuard(OPEN + 16 * MIN);

    expect(tick.resumed).toEqual([]);
    expect(tick.extended).toEqual([ids.gammaUber]);
    expect(h.calls.map((call) => [call.id, call.online])).toEqual([[ids.gammaUber, false]]);
    expect((await getGuardState())[LOC]).toEqual(episode);
    expect((await get('alphaUber')).online).toBe(false);
  });

  it('does not overwrite another kitchen’s rules when the read before saving fails', async () => {
    const current = await on({ graceMin: 6, channels: ['uber_eats'] });
    const otherRules = await saveGuardConfig(OTHER_LOC, { enabled: true, pauseMin: 45, channels: ['skip'] }, PERSON);
    const changed = { ...current, pauseMin: 60 };

    const read = failKvRead(GUARD_KEY);
    await expect(saveGuardConfig(LOC, changed, PERSON)).rejects.toThrow();
    read.mockRestore();

    expect(await getGuardConfigs()).toEqual({ [LOC]: current, [OTHER_LOC]: otherRules });
    expect(await saveGuardConfig(LOC, changed, PERSON)).toEqual(changed);
    expect(await getGuardConfigs()).toEqual({ [LOC]: changed, [OTHER_LOC]: otherRules });
  });

  it('blocked results (live connector off) are not counted as paused and are logged as not sent', async () => {
    h.status = 'blocked';
    await on({ pauseMin: 30, channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    const r = await tickDowntimeGuard(OPEN);
    expect(r.paused).toEqual([]);
    expect(r.blocked).toBe(1);
    expect((await get('alphaUber')).online).toBe(true);
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: [], blocked: 1 });
    const log = await getRepo().listActivity({ kinds: ['device'] });
    expect(log.some((a) => a.action === 'guard_blocked' && a.detail?.notSent === true)).toBe(true);
    const history = await statusHistory({ locationCode: LOC });
    expect(history.find((x) => x.event === 'guard_pause')).toMatchObject({ result: 'blocked', by: 'Garde tablette' });
    // No retry on every tick; a retry after pauseMin/2.
    await tickDowntimeGuard(OPEN + 5 * MIN);
    expect(h.calls.length).toBe(1);
    h.status = 'done';
    const retry = await tickDowntimeGuard(OPEN + 16 * MIN);
    expect(retry.paused).toEqual([ids.alphaUber]);
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: [ids.alphaUber], blocked: 0 });
  });

  it('counts the grace time from the opening, not from a tablet switched off overnight', async () => {
    await on({ graceMin: 5, channels: ['uber_eats'] });
    const opening = localWallToUtcMs(2026, 10, 16, 16, 0, TZ); // Friday 16:00, the kitchen opens
    await tablet(localWallToUtcMs(2026, 10, 16, 3, 5, TZ)); // last seen at 03:05, after closing
    expect((await tickDowntimeGuard(opening)).paused).toEqual([]);
    expect((await tickDowntimeGuard(opening + 4 * MIN)).paused).toEqual([]);
    expect(h.calls).toEqual([]);
    const r = await tickDowntimeGuard(opening + 6 * MIN);
    expect(r.paused).toEqual([ids.alphaUber]);
  });

  it('a pause that failed on the platform (not blocked) is tried again after pauseMin/2', async () => {
    h.reply = async (s) => refused(s);
    await on({ pauseMin: 30, channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    const r = await tickDowntimeGuard(OPEN);
    expect(r.paused).toEqual([]);
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: [], failed: 1 });
    expect((await getRepo().listActivity({ kinds: ['device'] })).some((a) => a.action === 'guard_blocked')).toBe(true);
    await tickDowntimeGuard(OPEN + 5 * MIN);
    expect(h.calls.length).toBe(1);
    h.reply = undefined;
    const retry = await tickDowntimeGuard(OPEN + 16 * MIN);
    expect(retry.paused).toEqual([ids.alphaUber]);
    expect((await get('alphaUber')).online).toBe(false);
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: [ids.alphaUber], blocked: 0, failed: 0 });
  });

  it.each(['queued', 'server error'] as const)('does not submit an unconfirmed initial pause again (%s)', async (outcome) => {
    await on({ pauseMin: 30, channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    h.reply = async (s) => outcome === 'queued'
      ? { ...confirmed(s), status: 'queued', httpStatus: 202 }
      : { ...refused(s), httpStatus: 503, message: 'Response unknown' };
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([]);
    const history = await statusHistory({ locationCode: LOC });
    expect(history.filter((entry) => entry.event === 'guard_pause').map((entry) => entry.result))
      .toEqual([outcome === 'queued' ? 'pending' : 'unconfirmed']);
    h.reply = undefined;
    expect((await tickDowntimeGuard(OPEN + 16 * MIN)).paused).toEqual([]);
    expect((await backAt(OPEN + 17 * MIN)).resumed).toEqual([]);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, false]]);
  });

  it('sends a single initial pause when two guard workers start from the same open listing', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    const sending = signal();
    const duplicate = signal();
    const response = signal();
    h.reply = async (s) => {
      if (h.calls.length === 1) sending.release(); else duplicate.release();
      await response.promise;
      return confirmed(s);
    };
    const first = tickDowntimeGuard(OPEN);
    await sending.promise;
    const second = tickDowntimeGuard(OPEN);
    try { await Promise.race([second, duplicate.promise]); }
    finally { response.release(); }
    await Promise.all([first, second]);

    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, false]]);
    h.reply = undefined;
    expect((await backAt(OPEN + MIN)).resumed).toEqual([ids.alphaUber]);
    expect((await tickDowntimeGuard(OPEN + 7 * MIN)).paused).toEqual([ids.alphaUber]);
    expect(h.calls.map((c) => c.online)).toEqual([false, true, false]);
  });

  it('keeps a queued initial pause from being submitted again after the episode write fails', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    const repo = getRepo();
    const save = repo.setKv.bind(repo);
    const interrupted = vi.spyOn(repo, 'setKv').mockImplementation(async (key, value) => {
      if (key === GUARD_STATE_KEY) throw new Error('Interrupted episode write');
      return save(key, value);
    });
    h.reply = async (s) => ({ ...confirmed(s), status: 'queued', httpStatus: 202 });
    try { expect((await tickDowntimeGuard(OPEN)).paused).toEqual([]); }
    finally { interrupted.mockRestore(); }
    expect((await getGuardState())[LOC]).toBeUndefined();
    h.reply = undefined;
    expect((await tickDowntimeGuard(OPEN + MIN)).paused).toEqual([]);
    expect((await tickDowntimeGuard(OPEN + 16 * MIN)).paused).toEqual([]);
    expect(h.calls.map((c) => [c.id, c.online])).toEqual([[ids.alphaUber, false]]);
  });

  it('pauses only the brands open right now, not a closed brand of the same kitchen', async () => {
    await saveHours({ locations: { [LOC]: week('16:00', '03:00') }, brands: { Beta: week('11:00', '14:00') }, holidays: [] });
    await on({ channels: ['uber_eats', 'skip', 'tgtg'] });
    await tablet(OPEN - 10 * MIN);
    const r = await tickDowntimeGuard(OPEN);
    expect(r.paused).toEqual([ids.alphaUber]);
    expect(h.calls.map((c) => c.id)).toEqual([ids.alphaUber]);
    expect((await get('betaSkip')).online).toBe(true);
  });

  it('with nothing of its own (empty storeIds) it never re-extends or resumes the whole kitchen', async () => {
    await on({ channels: ['uber_eats'] });
    await tablet(OPEN - 10 * MIN);
    // Someone else paused Beta's Skip store with the guard's reason text; the guard paused nothing itself.
    await setStoresOnline([ids.betaSkip], false, { reason: GUARD_REASON, actor: PERSON });
    // The guard already tried Alpha's Uber store in this episode (a person resumed it since): not targeted again.
    await getRepo().setKv('downtime_guard_state_v1', { [LOC]: { storeIds: [], attemptedIds: [ids.alphaUber], pendingIds: [], pausedAt:new Date(OPEN).toISOString(), extendedAt: new Date(OPEN).toISOString(), untilMs: OPEN + 30 * MIN, blocked: 0 } });
    h.calls.length = 0;
    const r = await tickDowntimeGuard(OPEN + 16 * MIN);
    expect(r.extended).toEqual([]);
    expect(h.calls).toEqual([]);
    await tablet(OPEN + 17 * MIN);
    const back = await tickDowntimeGuard(OPEN + 17 * MIN + 1000);
    expect(back.resumed).toEqual([]);
    expect((await get('betaSkip')).online).toBe(false);
  });

  it('a store a person resumed stays online while another store of the kitchen keeps being blocked', async () => {
    await on({ pauseMin: 30, channels: ['uber_eats', 'skip'] });
    await tablet(OPEN - 10 * MIN);
    // Uber takes the pause, Skip is blocked (live switch off): a lasting condition.
    h.statusById[ids.betaSkip] = 'blocked';
    const first = await tickDowntimeGuard(OPEN);
    expect(first.paused).toEqual([ids.alphaUber]);
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: [ids.alphaUber], pendingIds: [ids.betaSkip] });
    // A person resumes Uber by hand.
    await setStoresOnline([ids.alphaUber], true, { actor: PERSON });
    expect((await get('alphaUber')).online).toBe(true);
    h.calls.length = 0;
    await tickDowntimeGuard(OPEN + 16 * MIN);
    await tickDowntimeGuard(OPEN + 32 * MIN);
    // Only Skip is tried again (once per pauseMin/2); Uber is never paused again in this episode.
    expect(h.calls.map((c) => c.id)).toEqual([ids.betaSkip, ids.betaSkip]);
    expect((await get('alphaUber')).online).toBe(true);
    expect(await detail('alphaUber')).not.toBe(GUARD_REASON);
    expect((await getGuardState())[LOC]).toMatchObject({ storeIds: [], pendingIds: [ids.betaSkip], blocked: 1 });
  });

  it('a brand that opens during an episode is paused once its own grace time is over', async () => {
    // Alpha open from 16:00 (kitchen hours), Beta only from 19:00.
    await saveHours({ locations: { [LOC]: week('16:00', '03:00') }, brands: { Beta: week('19:00', '23:00') }, holidays: [] });
    await on({ graceMin: 5, pauseMin: 30, channels: ['uber_eats', 'skip'] });
    await tablet(OPEN - 10 * MIN);
    expect((await tickDowntimeGuard(OPEN)).paused).toEqual([ids.alphaUber]);
    const beta = localWallToUtcMs(2026, 10, 16, 19, 0, TZ);
    expect((await tickDowntimeGuard(beta + 2 * MIN)).paused).toEqual([]); // Beta's grace time not over yet
    expect((await get('betaSkip')).online).toBe(true);
    const r = await tickDowntimeGuard(beta + 6 * MIN);
    expect(r.paused).toEqual([ids.betaSkip]);
    expect(await detail('betaSkip')).toBe(GUARD_REASON);
    expect((await getGuardState())[LOC].storeIds.sort()).toEqual([ids.alphaUber, ids.betaSkip].sort());
    // Back: both resumed (both are the guard's own pauses).
    await tablet(beta + 7 * MIN);
    expect((await tickDowntimeGuard(beta + 7 * MIN + 1000)).resumed.sort()).toEqual([ids.alphaUber, ids.betaSkip].sort());
  });

  it('never pauses a DoorDash store locked through FOODHUB_MENU_LOCKED_STORES or Stores → Mapping', async () => {
    const before = process.env.FOODHUB_MENU_LOCKED_STORES;
    process.env.FOODHUB_MENU_LOCKED_STORES = 'doordash:dd-env';
    try {
      await store('envLocked', 'Alpha', 'doordash', 'dd-env');
      await store('mapLocked', 'Alpha', 'doordash', 'dd-map', { menuLocked: true });
      await store('free', 'Alpha', 'doordash', 'dd-free');
      await on({ channels: ['doordash'] });
      await tablet(OPEN - 10 * MIN);
      const r = await tickDowntimeGuard(OPEN);
      expect(r.paused).toEqual([ids.free]);
      expect((await get('envLocked')).online).toBe(true);
      expect((await get('mapLocked')).online).toBe(true);
    } finally {
      if (before === undefined) delete process.env.FOODHUB_MENU_LOCKED_STORES; else process.env.FOODHUB_MENU_LOCKED_STORES = before;
    }
  });

  it('validates its settings', async () => {
    await expect(saveGuardConfig(LOC, { enabled: true, graceMin: 1 }, PERSON)).rejects.toThrow();
    await expect(saveGuardConfig(LOC, { enabled: true, pauseMin: 500 }, PERSON)).rejects.toThrow();
    await expect(saveGuardConfig(LOC, { enabled: true, channels: ['fax'] }, PERSON)).rejects.toThrow();
    expect(await saveGuardConfig(LOC, { enabled: true }, PERSON)).toEqual({ ...DEFAULT_GUARD, enabled: true });
  });
});
