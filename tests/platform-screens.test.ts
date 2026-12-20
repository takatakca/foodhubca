// Platform screens: the relay host's Uber Eats / DoorDash order screens inside Food Hub (docs/PLATFORM_SCREENS.md).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import optionA from '../data/actual/option-a-live-apply-payload.template.json';
import { saveLocation } from '../lib/foodhub/catalog';
import * as notify from '../lib/foodhub/notify';
import { hashPassword } from '../lib/foodhub/auth';
import { GET as watchSettingsRoute } from '../app/api/foodhub/watch/settings/route';
import type { Actor } from '../lib/foodhub/activity';
import { DEVICES, type Device } from '../lib/foodhub/identity/devices';
import { getRepo } from '../lib/foodhub/repo';
import { allDayWeek, saveHours } from '../lib/foodhub/hours';
import {
  addScreen, agentAuthorized, allowedScreenUrl, checkViewUrl, cleanStoreIds, getScreen, listScreens, nextWaitingSince, orderPaths, protectedStoreIds,
  recordHeartbeat, removeScreen, requestOpen, requestReload, SCREENS, SCREEN_OFFLINE_AFTER_MS, screenStartUrl, screenStatus, setupScreens, titleCount, updateScreen,
  getSharedWall, saveSharedWall, viewHosts, type Heartbeat, type PlatformScreen,
} from '../lib/foodhub/screens';
import { getWatchSettings, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';
import { POST as heartbeatRoute } from '../app/api/foodhub/screens/heartbeat/route';

const ACTOR: Actor = { username: 'owner', name: 'Owner', source: 'dashboard' };
const TOKEN = 'a'.repeat(32);
const hbReq = (body: unknown, auth?: string) => new Request('http://hub.local/api/foodhub/screens/heartbeat', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body),
});
const signedBeat = (screen: Heartbeat['screens'][number]) => heartbeatRoute(hbReq({ screens: [screen] }, `Bearer ${TOKEN}`));
const emptySignal = { pageHost: null, pageTitle: null, titleCount: null, waitingSince: null, app: null };

async function newScreen(): Promise<PlatformScreen> {
  const s = await addScreen({ name: 'Uber St-Léonard', platform: 'ubereats', locationCode: 'SAINT_LEONARD', viewUrl: 'https://screens.example.ca/uber-1/' }, ACTOR);
  if ('error' in s) throw new Error(s.error);
  return s;
}

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  (globalThis as any).__foodhubMem = undefined;
  process.env.FOODHUB_SCREENS_AGENT_TOKEN = TOKEN;
});

describe('view address', () => {
  it('accepts https and refuses credentials, plain http and junk', () => {
    expect(checkViewUrl('https://screens.example.ca/uber-1/')).toEqual({ url: 'https://screens.example.ca/uber-1/' });
    expect(checkViewUrl('http://localhost:3101/')).toEqual({ url: 'http://localhost:3101/' });
    expect('error' in checkViewUrl('https://user:pass@screens.example.ca/')).toBe(true);
    expect('error' in checkViewUrl('https://user@screens.example.ca/')).toBe(true);
    expect('error' in checkViewUrl('http://screens.example.ca/')).toBe(true);
    expect('error' in checkViewUrl('javascript:alert(1)')).toBe(true);
    expect('error' in checkViewUrl('')).toBe(true);
    expect('error' in checkViewUrl('not a url')).toBe(true);
  });
});

describe('screens', () => {
  it('adds, edits, lists and removes; refuses an unknown platform or a bad address', async () => {
    const s = await newScreen();
    expect(s.platform).toBe('ubereats');
    expect(screenStatus(s)).toBe('never');
    expect(await addScreen({ platform: 'grubhub', locationCode: 'X', viewUrl: 'https://a.b/' }, ACTOR)).toHaveProperty('error');
    expect(await updateScreen(s.id, { viewUrl: 'https://u:p@a.b/' }, ACTOR)).toHaveProperty('error');
    const u = await updateScreen(s.id, { name: 'Uber 1', platform: 'doordash' }, ACTOR);
    expect(u && !('error' in u) && u.platform).toBe('doordash');
    expect((await listScreens()).map((x) => x.name)).toEqual(['Uber 1']);
    expect(await removeScreen(s.id, ACTOR)).toBe(true);
    expect(await listScreens()).toEqual([]);
  });

  it('status follows the heartbeat: online, sign-in needed, crashed, offline after 120 s', () => {
    const now = Date.parse('2026-10-28T18:00:00Z');
    const base = { id: 'x', name: 'x', platform: 'ubereats', locationCode: 'L', viewUrl: 'https://a.b/', createdBy: 'o', createdAt: '' } as PlatformScreen;
    const seen = new Date(now - 10_000).toISOString();
    expect(screenStatus({ ...base, lastSeenAt: seen, state: 'ok' }, now)).toBe('online');
    expect(screenStatus({ ...base, lastSeenAt: seen, state: 'login' }, now)).toBe('login_required');
    expect(screenStatus({ ...base, lastSeenAt: seen, state: 'crashed' }, now)).toBe('error');
    expect(screenStatus({ ...base, lastSeenAt: seen, state: 'blank' }, now)).toBe('error');
    expect(screenStatus({ ...base, lastSeenAt: new Date(now - SCREEN_OFFLINE_AFTER_MS - 1).toISOString(), state: 'ok' }, now)).toBe('offline');
  });

  it('reads the waiting count platforms put first in the page title', () => {
    expect(titleCount('(3) Orders')).toBe(3);
    expect(titleCount(' (12+) Uber Eats Orders')).toBe(12);
    expect(titleCount('Orders')).toBeNull();
    expect(titleCount(null)).toBeNull();
  });
});

describe('relay agent heartbeat', () => {
  it('needs the exact Bearer token, and is off while the token is unset or too short', async () => {
    const ok = new Request('http://h/', { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(agentAuthorized(ok)).toBe(true);
    expect(agentAuthorized(new Request('http://h/', { headers: { authorization: `Bearer ${TOKEN}x` } }))).toBe(false);
    expect(agentAuthorized(new Request('http://h/'))).toBe(false);
    process.env.FOODHUB_SCREENS_AGENT_TOKEN = 'short';
    expect(agentAuthorized(new Request('http://h/', { headers: { authorization: 'Bearer short' } }))).toBe(false);
    expect((await heartbeatRoute(hbReq({ screens: [] }, 'Bearer short'))).status).toBe(503);
    delete process.env.FOODHUB_SCREENS_AGENT_TOKEN;
    expect((await heartbeatRoute(hbReq({ screens: [] }, `Bearer ${TOKEN}`))).status).toBe(503);
  });

  it('route: 401 without the token, 400 on a bad body, saves state and title', async () => {
    const s = await newScreen();
    expect((await heartbeatRoute(hbReq({ screens: [{ id: s.id, state: 'ok' }] }))).status).toBe(401);
    expect((await heartbeatRoute(hbReq({ screens: [{ id: s.id, state: 'dancing' }] }, `Bearer ${TOKEN}`))).status).toBe(400);
    const res = await heartbeatRoute(hbReq({ version: 'agent-1.0.0', screens: [{ id: s.id, state: 'ok', title: '(2) Orders', url: 'https://merchants.ubereats.com/orders?x=1', autoReloads: 1 }, { id: 'nope', state: 'ok' }] }, `Bearer ${TOKEN}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.unknown).toEqual(['nope']);
    const saved = await getScreen(s.id);
    expect(saved).toMatchObject({ state: 'ok', pageTitle: '(2) Orders', pageHost: 'merchants.ubereats.com', titleCount: 2, autoReloads: 1, agentVersion: 'agent-1.0.0' });
    expect(screenStatus(saved!)).toBe('online');
  });

  it('hands a reload command to the agent exactly once', async () => {
    const s = await newScreen();
    await requestReload(s.id, ACTOR);
    expect((await getScreen(s.id))?.command?.kind).toBe('reload');
    const first = await recordHeartbeat({ screens: [{ id: s.id, state: 'ok' }] });
    expect(first.commands).toEqual([{ id: s.id, kind: 'reload' }]);
    const second = await recordHeartbeat({ screens: [{ id: s.id, state: 'ok' }] });
    expect(second.commands).toEqual([]);
  });

  it('a signed-out screen reports login_required', async () => {
    const s = await newScreen();
    await recordHeartbeat({ screens: [{ id: s.id, state: 'login', url: 'https://auth.uber.com/v2/', title: '(9) Messages', waiting: 9 }] });
    const screen = (await getScreen(s.id))!;
    expect(screenStatus(screen)).toBe('login_required');
    expect(screen).toMatchObject({ titleCount: null, waitingSince: null });
  });

  it('does not make the old merchant page ready after a platform switch if the open reply is lost', async () => {
    const s = await newScreen();
    const old = { id: s.id, state: 'ok' as const, url: 'https://merchants.ubereats.com/orders', title: '(2) Orders' };
    expect((await signedBeat(old)).status).toBe(200);
    const before = (await getScreen(s.id))!;
    expect(screenStatus(before)).toBe('online');
    expect(before).toMatchObject({ titleCount: 2, waitingSince: expect.any(String) });

    await updateScreen(s.id, { platform: 'skip' }, ACTOR);
    const changed = (await getScreen(s.id))!;
    expect(changed).toMatchObject({ ...emptySignal, platform: 'skip', lastSeenAt: before.lastSeenAt, state: 'blank' });
    expect(screenStatus(changed)).toBe('error');
    expect(screenStatus(changed, Date.parse(before.lastSeenAt!) + SCREEN_OFFLINE_AFTER_MS + 1)).toBe('offline');

    // Deliver the command to the HTTP response but leave the relay on the old vendor, as with a dropped reply.
    const lostReply = await signedBeat({ ...old, state: 'login', url: 'https://auth.uber.com/v2/' });
    expect(lostReply.status).toBe(200);
    expect(await lostReply.json()).toMatchObject({ commands: [{ id: s.id, kind: 'open', url: 'https://restaurants.skipthedishes.com/' }] });
    expect((await getScreen(s.id))?.state).toBe('blank');
    expect((await getRepo().listActivity()).some((entry) => entry.action === 'screen_signed_out')).toBe(false);

    const stale = await signedBeat(old);
    expect(stale.status).toBe(200);
    expect(await stale.json()).toMatchObject({ commands: [] });
    const stored = (await getRepo().getDoc<PlatformScreen>(SCREENS, s.id))!.data;
    expect(stored).toMatchObject({ ...emptySignal, platform: 'skip', lastSeenAt: expect.any(String), state: 'blank', command: null });
    expect(screenStatus(stored)).toBe('error');
    expect((await signedBeat({ ...old, title: 'Orders', waiting: 0 })).status).toBe(200);
    expect(await getScreen(s.id)).toMatchObject({ ...emptySignal, state: 'blank' });

    const matching = { id: s.id, url: 'https://restaurants.skipthedishes.com/' };
    expect((await signedBeat({ ...matching, state: 'login', title: 'Sign in' })).status).toBe(200);
    expect(screenStatus((await getScreen(s.id))!)).toBe('login_required');
    expect((await signedBeat({ ...matching, state: 'ok', title: 'Orders' })).status).toBe(200);
    const online = (await getScreen(s.id))!;
    expect(online).toMatchObject({ orderCountUncertain: true, pageHost: 'restaurants.skipthedishes.com', titleCount: null, waitingSince: null });
    expect(screenStatus(online)).toBe('online');
  });

  it('excludes a known wrong-provider foreground Android package and keeps a valid foreground app', async () => {
    const s = await newScreen();
    const android = { id: s.id, state: 'ok' as const, mode: 'android' as const, title: '(4) Orders', waiting: 4 };
    for (const app of ['com.dd.ddmerchant', 'ca.skipthedishes.dashboard']) {
      expect((await signedBeat({ ...android, app })).status).toBe(200);
      const stored = (await getScreen(s.id))!;
      expect(stored).toMatchObject({ ...emptySignal, mode: 'android', state: 'blank' });
      expect(screenStatus(stored)).toBe('error');
    }
    expect((await signedBeat({ ...android, app: 'com.uber.restaurants' })).status).toBe(200);
    expect(await getScreen(s.id)).toMatchObject({ mode: 'android', state: 'ok', app: 'com.uber.restaurants', titleCount: 4, waitingSince: expect.any(String) });
  });

  it('preserves older explicit counts and recognizes same-provider sign-in aliases', async () => {
    const s = await newScreen();
    for (const report of [
      { mode: 'web' as const },
      { mode: 'android' as const, app: 'com.example.legacy' },
    ]) {
      expect((await signedBeat({ id: s.id, state: 'ok', waiting: 2, ...report })).status).toBe(200);
      const stored = (await getScreen(s.id))!;
      expect(screenStatus(stored)).toBe('online');
      expect(stored.titleCount).toBe(2);
    }
    expect((await signedBeat({ id: s.id, state: 'ok', url: 'https://order.doordash.com.relay.example.test/orders', title: '(2) Orders', waiting: 2 })).status).toBe(200);
    expect(await getScreen(s.id)).toMatchObject({ orderCountUncertain: true, titleCount: null });
    expect((await signedBeat({ id: s.id, state: 'login', url: 'https://auth.uber.com/v2/' })).status).toBe(200);
    expect(screenStatus((await getScreen(s.id))!)).toBe('login_required');
  });

  it('waits for a fresh order view before using a pre-upgrade web badge', async () => {
    const s = await newScreen();
    const now = new Date();
    const lastSeenAt = now.toISOString();
    await getRepo().putDocs<PlatformScreen>(SCREENS, [{ id: s.id, data: {
      ...s, lastSeenAt, state: 'ok', pageHost: 'merchants.ubereats.com', pageTitle: '(9) Orders', titleCount: 9, waitingSince: lastSeenAt,
    } }]);
    for (const row of [await getScreen(s.id), ...(await listScreens())]) {
      expect(row).toMatchObject({ orderCountUncertain: true, titleCount: null, waitingSince: null, waitingReadInterrupted: true });
    }
    const next = new Date(now.getTime() + 10_000);
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok', url: 'https://merchants.ubereats.com/orders', title: '(2) Orders' }] }, next);
    expect(await getScreen(s.id)).toMatchObject({ orderCountUncertain: false, titleCount: 2, waitingSince: next.toISOString() });
  });

  it('does not expose mismatched evidence stored before this release', async () => {
    const s = await newScreen();
    const lastSeenAt = new Date().toISOString();
    await getRepo().putDocs<PlatformScreen>(SCREENS, [{ id: s.id, data: {
      ...s, lastSeenAt, state: 'ok', pageHost: 'order.doordash.com', pageTitle: '(1) Previous orders', titleCount: 1, waitingSince: lastSeenAt,
    } }]);
    for (const row of [await getScreen(s.id), ...(await listScreens())]) {
      expect(row).toMatchObject({ ...emptySignal, state: 'blank', lastSeenAt });
      expect(screenStatus(row!)).toBe('error');
    }
  });
});

describe('retrieving a relay screen assignment', () => {
  async function assignedScreen() {
    const row = optionA.mappings.find(route => route.locationCode === 'SAINT_LEONARD')!;
    await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: row.channelStoreId,
      brandName: row.brandName, locationCode: row.locationCode, cloverMerchantId: 'TESTMERCH0001',
      autoAccept: false, online: false, meta: {} });
    const screen = await addScreen({ name: 'Assigned slot', platform: 'ubereats', locationCode: row.locationCode,
      storeIds: [row.channelStoreId], viewUrl: 'https://screens.example.ca/uber-1/' }, ACTOR);
    if ('error' in screen) throw new Error(screen.error);
    return screen;
  }

  const lookup = (id: string) => heartbeatRoute(hbReq({ assignmentFor: id, screens: [] }, `Bearer ${TOKEN}`));
  afterEach(() => vi.unstubAllEnvs());

  it('keeps the portal visible and withholds capture for an unassigned Saint-Léonard screen', async () => {
    const s = await newScreen();
    await requestReload(s.id, ACTOR);
    const assignment = { id: s.id, platform: 'ubereats', origin: 'https://merchants.ubereats.com', bindingRevision: null };
    expect(await (await lookup(s.id)).json()).toMatchObject({ commands: [], assignment });
    expect(await recordHeartbeat({ assignmentFor: s.id, screens: [{ id: s.id, state: 'crashed' }] })).toEqual({
      assignment, commands: [{ id: s.id, kind: 'reload' }], unknown: [],
    });
    expect(screenStatus((await getScreen(s.id))!)).toBe('error');
  });

  it('authenticates a read-only lookup before any report and preserves the queued command', async () => {
    const s = await assignedScreen();
    await requestReload(s.id, ACTOR);
    const repo = getRepo();
    const before = structuredClone(await repo.getDoc(SCREENS, s.id));
    const activity = await repo.listActivity();
    expect((await heartbeatRoute(hbReq({ assignmentFor: s.id, screens: [] }))).status).toBe(401);
    expect((await lookup('x'.repeat(65))).status).toBe(400);
    expect(await (await lookup(s.id)).json()).toEqual({
      ok: true, serverTime: expect.any(String), commands: [], unknown: [],
      assignment: { id: s.id, platform: 'ubereats', origin: 'https://merchants.ubereats.com', bindingRevision: expect.any(String) },
    });
    expect(await (await lookup('missing')).json()).toMatchObject({ commands: [], unknown: [], assignment: null });
    expect(await repo.getDoc(SCREENS, s.id)).toEqual(before);
    expect(screenStatus((await getScreen(s.id))!)).toBe('never');
    expect(await repo.listActivity()).toEqual(activity);
    expect(await listIncidents()).toEqual([]);

    const report = { id: s.id, state: 'login' as const };
    const read = vi.spyOn(repo, 'getDoc');
    const snapshot = vi.spyOn(repo, 'getDocSnapshot');
    try {
      expect(await recordHeartbeat({ assignmentFor: s.id, screens: [report] })).toEqual({
        assignment: { id: s.id, platform: 'ubereats', origin: 'https://merchants.ubereats.com', bindingRevision: expect.any(String) },
        commands: [{ id: s.id, kind: 'reload' }], unknown: [],
      });
      expect(snapshot.mock.calls).toEqual([[SCREENS, s.id]]);
      expect(read.mock.calls.filter(([collection]) => collection === SCREENS)).toHaveLength(0);
    } finally {
      read.mockRestore();
      snapshot.mockRestore();
    }
    expect(await recordHeartbeat({ screens: [report] })).toEqual({ commands: [], unknown: [] });
  });

  it('restores the new assignment after the agent performed the switch and consumed its open command', async () => {
    const s = await newScreen();
    await updateScreen(s.id, { platform: 'doordash' }, ACTOR);
    const assignment = { id: s.id, platform: 'doordash', origin: 'https://merchant-portal.doordash.com' };
    const report = await heartbeatRoute(hbReq({
      assignmentFor: s.id, screens: [{ id: s.id, state: 'ok', url: 'https://merchants.ubereats.com/orders' }],
    }, `Bearer ${TOKEN}`));
    expect(await report.json()).toMatchObject({
      commands: [{ id: s.id, kind: 'open', url: 'https://merchant-portal.doordash.com/' }], assignment,
    });
    await signedBeat({ id: s.id, state: 'ok', url: 'https://merchant-portal.doordash.com/merchant/orders/active', title: '(2) Orders' });
    const current = structuredClone(await getScreen(s.id));
    expect(current).toMatchObject({ titleCount: 2, waitingSince: expect.any(String), command: null });
    expect(await (await lookup(s.id)).json()).toMatchObject({ assignment, commands: [], unknown: [] });
    expect(await getScreen(s.id)).toEqual(current);
  });

  it('returns only an allowed origin compatible with the assigned provider, including custom other screens', async () => {
    const s = await assignedScreen();
    const query = () => recordHeartbeat({ assignmentFor: s.id, screens: [] });
    vi.stubEnv('FOODHUB_SCREEN_START_UBEREATS', 'https://merchants-beta.ubereats.com/private/path?q=fixture#fragment');
    expect((await query()).assignment).toEqual({ id: s.id, platform: 'ubereats', origin: 'https://merchants-beta.ubereats.com', bindingRevision: expect.any(String) });
    for (const setting of [
      'https://vendor.example/private', 'https://merchant-portal.doordash.com/private',
      'https://fixture:fixture@merchants.ubereats.com/private',
    ]) {
      vi.stubEnv('FOODHUB_SCREEN_START_UBEREATS', setting);
      expect((await query()).assignment).toEqual({ id: s.id, platform: 'ubereats', origin: null, bindingRevision: expect.any(String) });
    }
    await updateScreen(s.id, { platform: 'other' }, ACTOR);
    vi.stubEnv('FOODHUB_SCREEN_START_OTHER', '');
    expect((await query()).assignment).toEqual({ id: s.id, platform: 'other', origin: null, bindingRevision: expect.any(String) });
    vi.stubEnv('FOODHUB_SCREEN_START_OTHER', 'https://partner.skipthedishes.com/orders?locale=fr');
    expect((await query()).assignment).toEqual({ id: s.id, platform: 'other', origin: 'https://partner.skipthedishes.com', bindingRevision: expect.any(String) });
  });
});

describe('heartbeat v2 (Android mode, waiting count) — docs/ORDER_SCREENS_RESCUE.md', () => {
  it('a v1 report is web mode; an Android report keeps the package in front and uses the waiting count', async () => {
    const s = await newScreen();
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok', title: 'Orders' }] });
    expect(await getScreen(s.id)).toMatchObject({ mode: 'web', app: null, titleCount: null, waitingSince: null });
    await recordHeartbeat({ version: 'android-1.0.0', screens: [{ id: s.id, state: 'ok', mode: 'android', app: 'com.example.orders', waiting: 2 }] });
    const a = await getScreen(s.id);
    expect(a).toMatchObject({ mode: 'android', app: 'com.example.orders', titleCount: 2, pageTitle: null, pageHost: null });
    expect(a?.waitingSince).toBeTruthy();
    // A web report never keeps a package, even if one is sent.
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok', mode: 'web', app: 'com.example.orders', title: '(1) Orders' }] });
    expect(await getScreen(s.id)).toMatchObject({ mode: 'web', app: null, titleCount: 1 });
  });

  it('the title count wins over the waiting field; bad v2 fields are refused by the route', async () => {
    const s = await newScreen();
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok', title: '(3) Orders', waiting: 9 }] });
    expect((await getScreen(s.id))?.titleCount).toBe(3);
    const bad = [{ mode: 'ios' }, { app: 'not a package; rm -rf' }, { waiting: -1 }, { waiting: 5000 }];
    for (const extra of bad) {
      expect((await heartbeatRoute(hbReq({ screens: [{ id: s.id, state: 'ok', ...extra }] }, `Bearer ${TOKEN}`))).status).toBe(400);
    }
  });

  it('waiting since: set when orders appear, kept while they stay or grow, restarted when one is answered, cleared at 0', () => {
    const t0 = new Date('2026-10-29T20:00:00Z');
    const t1 = new Date('2026-10-29T20:01:00Z');
    expect(nextWaitingSince({ titleCount: 0, waitingSince: null }, 0, t0)).toBeNull();
    expect(nextWaitingSince({ titleCount: null, waitingSince: null }, 1, t0)).toBe(t0.toISOString());
    expect(nextWaitingSince({ titleCount: 1, waitingSince: t0.toISOString() }, 1, t1)).toBe(t0.toISOString());
    expect(nextWaitingSince({ titleCount: 1, waitingSince: t0.toISOString() }, 2, t1)).toBe(t0.toISOString());
    expect(nextWaitingSince({ titleCount: 2, waitingSince: t0.toISOString() }, 1, t1)).toBe(t1.toISOString());
    expect(nextWaitingSince({ titleCount: 2, waitingSince: t0.toISOString() }, null, t1)).toBeNull();
  });
});

describe('stores shown by a screen', () => {
  it('parses ids, refuses junk, and flags Po Poulet NDG (DoorDash 27982486) as never-act', async () => {
    expect(cleanStoreIds('28040070, 33598081 28040070')).toEqual({ ids: ['28040070', '33598081'] });
    expect(cleanStoreIds(['27870472'])).toEqual({ ids: ['27870472'] });
    expect(cleanStoreIds('')).toEqual({ ids: [] });
    expect(cleanStoreIds('123 <script>')).toHaveProperty('error');
    expect(cleanStoreIds(Array.from({ length: 31 }, (_, i) => String(i)))).toHaveProperty('error');
    const s = await addScreen({ platform: 'doordash', locationCode: 'NDG_6284', viewUrl: 'https://screens.example.ca/dd-1/', storeIds: '28040070, 27982486' }, ACTOR);
    if ('error' in s) throw new Error(s.error);
    expect(s.storeIds).toEqual(['28040070', '27982486']);
    expect(protectedStoreIds(s)).toEqual(['27982486']);
    expect(await updateScreen(s.id, { storeIds: 'bad id!' }, ACTOR)).toHaveProperty('error');
    const u = await updateScreen(s.id, { storeIds: ['28040070'] }, ACTOR);
    expect(u && !('error' in u) && protectedStoreIds(u)).toEqual([]);
  });
});

describe('Watchtower: orders waiting on a screen (screen_waiting)', () => {
  // A location closed every day (an empty day = closed), so the test never depends on the time it runs at.
  const closedWeek = () => Object.fromEntries(Object.keys(allDayWeek()).map((d) => [d, []])) as unknown as ReturnType<typeof allDayWeek>;
  async function waitingFor(sec: number, opts: { closed?: boolean; count?: number } = {}) {
    (globalThis as any).__foodhubMem = undefined;
    await saveHours({ locations: { NDG_6284: opts.closed ? closedWeek() : allDayWeek() }, brands: {}, holidays: [] });
    const s = await addScreen({ name: 'DoorDash NDG', platform: 'doordash', locationCode: 'NDG_6284', viewUrl: 'https://screens.example.ca/dd-1/' }, ACTOR);
    if ('error' in s) throw new Error(s.error);
    const now = Date.now();
    const count = opts.count ?? 2;
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok', title: `(${count}) Orders` }] }, new Date(now - sec * 1000));
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok', title: `(${count}) Orders` }] }, new Date(now - 5_000));
    await runWatch({ force: true, now });
    return (await listIncidents({ status: ['open'] })).filter((i) => i.kind === 'screen_waiting');
  }

  it('orders unanswered past the "order waiting" delay during opening hours → critical incident', async () => {
    const found = await waitingFor(180);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'screen_waiting', severity: 'critical', locationCode: 'NDG_6284' });
    expect(found[0].titleEn).toMatch(/2 order\(s\) waiting on DoorDash “DoorDash NDG”/);
  });

  it('a short wait, no waiting order, or a closed location → no incident', async () => {
    expect(await waitingFor(20)).toHaveLength(0);
    expect(await waitingFor(600, { count: 0 })).toHaveLength(0);
    expect(await waitingFor(600, { closed: true })).toHaveLength(0);
  });
});

describe('Watchtower: calls a configured phone for screen and tablet incidents', () => {
  beforeEach(() => { vi.spyOn(notify, 'callConfigured').mockReturnValue(true); });
  afterEach(() => { vi.mocked(notify.callConfigured).mockRestore(); });

  const sharedPhone = '+15145550124';
  const cases = (['doordash', 'ubereats', 'skip'] as const).flatMap((platform) =>
    [false, true].flatMap((waiting) => [false, true].map((shared) => ({ platform, waiting, shared }))));
  it.each(cases)('calls once for $platform (waiting: $waiting, shared: $shared)', async ({ platform, waiting, shared }) => {
    const phone = '+15145550123';
    const placeCall = vi.spyOn(notify, 'placeCall').mockResolvedValue({ ok: true, channel: 'call', message: 'Test call' });
    try {
      const locationCode = 'NDG_6284';
      await saveLocation({ code: locationCode, name: 'Test kitchen', address: '', active: true, phone });
      if (shared) await saveWatchSettings({ screenAlertPhone: sharedPhone }, ACTOR);
      await saveHours({ locations: { [locationCode]: allDayWeek() }, brands: {}, holidays: [] });
      const screen = await addScreen({ name: 'Test platform screen', platform, locationCode, viewUrl: 'https://screens.example.ca/test/' }, ACTOR);
      if ('error' in screen) throw new Error(screen.error);
      const now = Date.parse('2026-11-26T17:00:00Z');
      const report = { screens: [{ id: screen.id, state: 'ok' as const, waiting: waiting ? 2 : 0 }] };
      await recordHeartbeat(report, new Date(now - 6 * 60_000));
      if (waiting) await recordHeartbeat(report, new Date(now));
      await runWatch({ force: true, now });
      expect(placeCall).not.toHaveBeenCalled();
      for (const minutes of [2, 3]) {
        const time = now + minutes * 60_000;
        if (waiting) await recordHeartbeat(report, new Date(time));
        await runWatch({ force: true, now: time });
      }
      expect(placeCall).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: shared ? sharedPhone : phone }), expect.objectContaining({ purpose: shared ? 'alert_shared_screen' : 'alert_kitchen' }));
    } finally {
      placeCall.mockRestore();
    }
  });

  it('calls the same destination for an offline kitchen tablet with no kitchen number', async () => {
    const placeCall = vi.spyOn(notify, 'placeCall').mockResolvedValue({ ok: true, channel: 'call', message: 'Test call' });
    try {
      const locationCode = 'NDG_6284';
      await saveLocation({ code: locationCode, name: 'Test kitchen', address: '', active: true });
      await saveHours({ locations: { [locationCode]: allDayWeek() }, brands: {}, holidays: [] });
      await saveWatchSettings({ screenAlertPhone: sharedPhone }, ACTOR);
      const now = Date.parse('2026-11-26T17:00:00Z');
      const lastSeenAt = new Date(now - 6 * 60_000).toISOString();
      const tablet: Device = { id: 'test-tablet', name: 'Test tablet', locationCode, enrolledBy: ACTOR.name, enrolledAt: lastSeenAt, lastSeenAt };
      await getRepo().putDocs<Device>(DEVICES, [{ id: tablet.id, key: locationCode, at: lastSeenAt, data: tablet }]);
      await runWatch({ force: true, now });
      await runWatch({ force: true, now: now + 2 * 60_000 });
      expect(placeCall).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: sharedPhone }), expect.objectContaining({ purpose: 'alert_shared_screen' }));
    } finally {
      placeCall.mockRestore();
    }
  });

  it('calls each phone once when several escalation steps become due together', async () => {
    const placeCall = vi.spyOn(notify, 'placeCall').mockResolvedValue({ ok: true, channel: 'call', message: 'Test call' });
    const sendSms = vi.spyOn(notify, 'sendSms').mockResolvedValue({ ok: true, channel: 'sms', message: 'Test text' });
    try {
      const locationCode = 'NDG_6284';
      const distinctPhone = '+15145550125';
      await saveHours({ locations: { [locationCode]: allDayWeek() }, brands: {}, holidays: [] });
      await saveWatchSettings({ screenAlertPhone: sharedPhone, supportPhones: [sharedPhone] }, ACTOR);
      await getRepo().saveUser({ username: 'same-phone-owner', name: 'Owner', role: 'owner', active: true, locations: [], phone: '514 555-0124' });
      await getRepo().saveUser({ username: 'second-phone-manager', name: 'Manager', role: 'manager', active: true, locations: [], phone: distinctPhone });
      const screen = await addScreen({ name: 'Test screen', platform: 'doordash', locationCode, viewUrl: 'https://screens.example.ca/test/' }, ACTOR);
      if ('error' in screen) throw new Error(screen.error);
      const now = Date.parse('2026-11-26T17:00:00Z');
      await recordHeartbeat({ screens: [{ id: screen.id, state: 'ok' }] }, new Date(now - 6 * 60_000));
      await runWatch({ force: true, now });
      await runWatch({ force: true, now: now + 10 * 60_000 });
      expect(placeCall.mock.calls.map(([call]) => call.to)).toEqual([sharedPhone, distinctPhone]);
      await runWatch({ force: true, now: now + 11 * 60_000 });
      expect(placeCall).toHaveBeenCalledTimes(2);
    } finally {
      placeCall.mockRestore();
      sendSms.mockRestore();
    }
  });

  it('normalizes the saved number and keeps it until explicitly cleared', async () => {
    expect((await getWatchSettings()).screenAlertPhone).toBeNull();
    await saveWatchSettings({ screenAlertPhone: '514 555-0124' }, ACTOR);
    await expect(saveWatchSettings({ screenAlertPhone: 'invalid' }, ACTOR)).rejects.toThrow('Enter a valid screen alert phone number');
    await saveWatchSettings({ enabled: false }, ACTOR);
    expect((await getWatchSettings()).screenAlertPhone).toBe(sharedPhone);
    await saveWatchSettings({ screenAlertPhone: null }, ACTOR);
    expect((await getWatchSettings()).screenAlertPhone).toBeNull();
  });

  it('returns the shared destination only to an admin', async () => {
    await saveWatchSettings({ screenAlertPhone: sharedPhone }, ACTOR);
    const password = 'local-alert-settings-test';
    const passwordHash = hashPassword(password);
    for (const role of ['owner', 'operator'] as const) {
      const username = `alert-test-${role}`;
      await getRepo().saveUser({ username, name: 'Alert settings test', role, locations: [], active: true, passwordHash });
      const req = new Request('http://hub.local/api/foodhub/watch/settings', {
        headers: { authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` },
      });
      const res = await watchSettingsRoute(req, {});
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.screenAlertPhoneConfigured).toBe(true);
      expect(body.settings.screenAlertPhone).toBe(role === 'owner' ? sharedPhone : null);
    }
    await saveWatchSettings({ screenAlertPhone: null }, ACTOR);
    const auth = `Basic ${Buffer.from(`alert-test-operator:${password}`).toString('base64')}`;
    const res = await watchSettingsRoute(new Request('http://hub.local/api/foodhub/watch/settings', { headers: { authorization: auth } }), {});
    expect(await res.json()).toMatchObject({ screenAlertPhoneConfigured: false, settings: { screenAlertPhone: null } });
  });
});

describe('screens wall: when the one device rings', () => {
  it('keeps web orders separate from Android notifications in both wall languages', async () => {
    const { ringDecision, wallCountLabel } = await import('../lib/ui/screens-ring');
    const { translator } = await import('../lib/i18n');
    const web = { id: 'w', name: 'Uber screen', status: 'online', titleCount: 1 };
    const android = { id: 'a', name: 'DoorDash screen', status: 'online', mode: 'android' as const, titleCount: 2 };
    const stale = { ...android, id: 'stale', status: 'offline', titleCount: 4 };
    const mixed = ringDecision([web, android, stale], {});
    expect(mixed).toMatchObject({ tone: 'order', waiting: 3, androidNotifications: 2, waitingOn: ['Uber screen', 'DoorDash screen'] });
    expect(wallCountLabel(mixed, translator('fr'))).toBe('1 commande en attente · 2 notifications Android');
    expect(wallCountLabel(mixed, translator('en'))).toBe('1 order waiting · 2 Android notifications');
    expect(wallCountLabel(ringDecision([android], {}), translator('fr'))).toBe('2 notifications Android');
    expect(wallCountLabel(ringDecision([web], {}), translator('en'))).toBe('1 order waiting');
  });

  it('rings "order" while orders wait on an online screen, "alert" when a screen drops, nothing otherwise', async () => {
    const { ringDecision } = await import('../lib/ui/screens-ring');
    const a = { id: 'a', name: 'Uber NDG', status: 'online', titleCount: 0 };
    const b = { id: 'b', name: 'DoorDash NDG', status: 'online', titleCount: 2 };
    let r = ringDecision([a, { ...b, titleCount: 0 }], {});
    expect(r).toMatchObject({ tone: null, waiting: 0, newlyDown: [] });
    r = ringDecision([a, b], r.memory);
    expect(r).toMatchObject({ tone: 'order', waiting: 2, waitingOn: ['DoorDash NDG'] });
    expect(ringDecision([{ ...a, status: 'binding_unverified', titleCount: 9 }], r.memory)).toMatchObject({
      tone: null, waiting: 0, newlyDown: [],
    });
    r = ringDecision([{ ...a, status: 'offline' }, b], r.memory);
    expect(r).toMatchObject({ tone: 'alert', newlyDown: ['Uber NDG'], waiting: 2 });
    // Still down at the next refresh: no new alert (the Watchtower keeps escalating), the waiting order still rings.
    r = ringDecision([{ ...a, status: 'offline' }, b], r.memory);
    expect(r).toMatchObject({ tone: 'order', newlyDown: [] });
    // A count on a screen that is not online is not trusted.
    expect(ringDecision([{ ...b, status: 'login_required' }], {}).waiting).toBe(0);
  });
});

describe('numbered screens and the open command (contract v2.1)', () => {
  it('start pages are the platforms\' own https sites; anything else is never sent', () => {
    expect(screenStartUrl('doordash', {})).toBe('https://merchant-portal.doordash.com/');
    expect(screenStartUrl('ubereats', {})).toBe('https://merchants.ubereats.com/orders');
    expect(screenStartUrl('skip', {})).toBe('https://restaurants.skipthedishes.com/');
    expect(screenStartUrl('other', {})).toBeNull();
    expect(screenStartUrl('skip', { FOODHUB_SCREEN_START_SKIP: 'https://partner.skipthedishes.com/orders' })).toBe('https://partner.skipthedishes.com/orders');
    expect(screenStartUrl('doordash', { FOODHUB_SCREEN_START_DOORDASH: 'https://evil.example/doordash.com' })).toBeNull();
    expect(allowedScreenUrl('https://merchant-portal.doordash.com/x')).toBe(true);
    expect(allowedScreenUrl('http://order.doordash.com/')).toBe(false);
    expect(allowedScreenUrl('https://doordash.com.evil.example/')).toBe(false);
    expect(allowedScreenUrl('https://user:pw@order.doordash.com/')).toBe(false);
  });

  it('sets up s01… with so many DoorDash, Uber Eats and Skip, each opening its sign-in page; a second run keeps them', async () => {
    const r = await setupScreens({ baseUrl: 'https://screens.example.ca', locationCode: 'NDG_6284', counts: { doordash: 8, ubereats: 6, skip: 4 } }, ACTOR);
    if ('error' in r) throw new Error(r.error);
    expect(r.created.map((x) => x.id)).toEqual(Array.from({ length: 18 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`));
    const s1 = await getScreen('s01');
    expect(s1).toMatchObject({ platform: 'doordash', name: 'DoorDash 1', viewUrl: 'https://screens.example.ca/s01/' });
    expect(s1?.command).toMatchObject({ kind: 'open', url: 'https://merchant-portal.doordash.com/' });
    expect(await getScreen('s09')).toMatchObject({ platform: 'ubereats', name: 'Uber Eats 1' });
    expect(await getScreen('s18')).toMatchObject({ platform: 'skip', name: 'SkipTheDishes 4', viewUrl: 'https://screens.example.ca/s18/' });
    // The agent with SCREEN_ID=s01 gets the open command once, with the URL.
    const hb = await recordHeartbeat({ screens: [{ id: 's01', state: 'blank' }] });
    expect(hb).toEqual({ commands: [{ id: 's01', kind: 'open', url: 'https://merchant-portal.doordash.com/' }], unknown: [] });
    expect((await recordHeartbeat({ screens: [{ id: 's01', state: 'login' }] })).commands).toEqual([]);
    const again = await setupScreens({ baseUrl: 'https://screens.example.ca/', locationCode: 'NDG_6284', counts: { doordash: 20 } }, ACTOR);
    if ('error' in again) throw new Error(again.error);
    expect(again.kept).toHaveLength(18);
    expect(again.created.map((x) => x.id)).toEqual(['s19', 's20']);
    expect(await setupScreens({ baseUrl: 'https://u:p@x.ca', locationCode: 'NDG_6284', counts: { doordash: 1 } }, ACTOR)).toHaveProperty('error');
    expect(await setupScreens({ baseUrl: 'https://x.ca', locationCode: 'NDG_6284', counts: {} }, ACTOR)).toHaveProperty('error');
    expect(await setupScreens({ baseUrl: 'https://x.ca', locationCode: 'NDG_6284', counts: { doordash: 100 } }, ACTOR)).toHaveProperty('error'); // past s99
  });

  it('switching a screen\'s channel opens the new platform\'s page; "Sign-in page" asks it again', async () => {
    const s = await newScreen();
    const u = await updateScreen(s.id, { platform: 'skip' }, ACTOR);
    expect(u && !('error' in u) && u.command).toMatchObject({ kind: 'open', url: 'https://restaurants.skipthedishes.com/' });
    await recordHeartbeat({ screens: [{ id: s.id, state: 'ok' }] });
    const o = await requestOpen(s.id, ACTOR);
    expect(o && !('error' in o) && o.command?.url).toBe('https://restaurants.skipthedishes.com/');
    const other = await updateScreen(s.id, { platform: 'other' }, ACTOR);
    expect(other && !('error' in other) && other.platform).toBe('other');
    expect(other).toMatchObject({ ...emptySignal, command: null });
    expect(await requestOpen(s.id, ACTOR)).toHaveProperty('error');
  });

  it('order paths say how each platform\'s orders reach Clover', async () => {
    const paths = await orderPaths();
    expect(paths.map((p) => p.platform)).toEqual(['doordash', 'ubereats', 'skip']);
    for (const p of paths) expect(['via_clover', 'direct', 'none']).toContain(p.mode);
  });
});

describe('screens wall layouts', () => {
  it('grid views, order, pages', async () => {
    const L = await import('../lib/ui/screens-layout');
    expect(L.GRID_VIEWS.map((v) => L.gridShape(v))).toEqual([
      { cols: 1, rows: 1 }, { cols: 2, rows: 1 }, { cols: 2, rows: 2 }, { cols: 4, rows: 2 }, { cols: 4, rows: 3 }, { cols: 4, rows: 4 },
      { cols: 5, rows: 4 }, { cols: 6, rows: 4 },
    ]);
    expect(L.pageOf(['a', 'b', 'c', 'd', 'e'], 'e', 4)).toBe(1);
    expect(L.pageOf(['a', 'b'], 'zz', 4)).toBe(0);
    const ids = Array.from({ length: 18 }, (_, i) => `s${String(i + 1).padStart(2, '0')}`);
    expect(L.orderIds(['a', 'b', 'c'], ['c', 'gone', 'a', 'c'])).toEqual(['c', 'a', 'b']);
    expect(L.moveId(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(L.moveId(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(L.moveId(['a', 'b'], 'a', 'zz')).toEqual(['a', 'b']);
    expect(L.pageCount(18, 16)).toBe(2);
    expect(L.pageSlice(ids, 16, 1)).toEqual(['s17', 's18']);
    expect(L.pageSlice(ids, 16, 9)).toEqual(['s17', 's18']); // past the end → last page
    expect(L.pageSlice(ids, 4, -3)).toEqual(['s01', 's02', 's03', 's04']);
  });

  it('custom board: even first layout, drag and resize stay inside 12 × 12, moved tile comes to the front', async () => {
    const L = await import('../lib/ui/screens-layout');
    const ids = Array.from({ length: 18 }, (_, i) => `s${i + 1}`);
    const board = L.defaultCustom(ids);
    expect(board).toHaveLength(18);
    for (const t of board) {
      expect(t.x + t.w).toBeLessThanOrEqual(12);
      expect(t.y + t.h).toBeLessThanOrEqual(12);
      expect(t.w).toBeGreaterThanOrEqual(2);
    }
    let tiles = L.changeTile(board, 's1', { dx: 50, dy: -50 });
    expect(tiles.at(-1)).toMatchObject({ id: 's1', x: 12 - board[0].w, y: 0 });
    tiles = L.changeTile(tiles, 's1', { dw: -10, dh: 100 });
    expect(tiles.at(-1)).toMatchObject({ w: 2, h: 12, y: 0 });
    tiles = L.removeTile(tiles, 's2');
    expect(tiles.some((t) => t.id === 's2')).toBe(false);
    tiles = L.addTile(tiles, 's2');
    expect(tiles.at(-1)).toEqual({ id: 's2', x: 4, y: 4, w: 4, h: 4 });
    expect(L.addTile(tiles, 's2')).toBe(tiles);
  });

  it('reads what the device saved, and falls back on anything odd', async () => {
    const L = await import('../lib/ui/screens-layout');
    expect(L.parseWall(null)).toEqual(L.DEFAULT_WALL);
    expect(L.parseWall('{oops')).toEqual(L.DEFAULT_WALL);
    expect(L.parseWall(JSON.stringify({ view: '99', page: -2, order: ['s01', 5], custom: [{ id: 's01', x: 20, y: 0, w: 1, h: 3 }, { id: 'bad' }] })))
      .toEqual({ view: '4', page: 0, order: ['s01'], tab: null, custom: [{ id: 's01', x: 10, y: 0, w: 2, h: 3 }] });
    expect(L.parseWall(JSON.stringify({ view: 'custom', tab: 's03' }))).toMatchObject({ view: 'custom', tab: 's03' });
  });
});

describe('wall layout shared with every device', () => {
  it('saves a cleaned layout with who shared it; nothing shared → null', async () => {
    expect(await getSharedWall()).toBeNull();
    const saved = await saveSharedWall({ view: 'custom', order: ['s02', 's01'], custom: [{ id: 's01', x: 30, y: 0, w: 4, h: 4 }], junk: true }, ACTOR);
    expect(saved).toEqual({ view: 'custom', page: 0, order: ['s02', 's01'], tab: null, custom: [{ id: 's01', x: 8, y: 0, w: 4, h: 4 }] });
    expect(await getSharedWall()).toMatchObject({ view: 'custom', order: ['s02', 's01'], savedBy: 'Owner' });
    expect(await saveSharedWall('not json', ACTOR)).toMatchObject({ view: '4', custom: [] });
  });
});

describe('relay host lock (FOODHUB_SCREENS_VIEW_HOSTS)', () => {
  it('once the relay host is named, a screen can only show it — never a look-alike sign-in page elsewhere', () => {
    const env = { FOODHUB_SCREENS_VIEW_HOSTS: 'ecrans.on2go.ca, https://screens2.on2go.ca/' };
    expect(viewHosts(env)).toEqual(['ecrans.on2go.ca', 'screens2.on2go.ca']);
    expect(checkViewUrl('https://ecrans.on2go.ca/s01/', env)).toEqual({ url: 'https://ecrans.on2go.ca/s01/' });
    expect(checkViewUrl('https://screens2.on2go.ca/s02/', env)).toEqual({ url: 'https://screens2.on2go.ca/s02/' });
    for (const bad of ['https://ecrans.on2go.ca.evil.example/s01/', 'https://doordash-login.example/', 'http://ecrans.on2go.ca/s01/', 'http://localhost:3101/']) {
      expect(checkViewUrl(bad, env)).toHaveProperty('error');
    }
    // Not set: any https address (and http on this machine), as before.
    expect(viewHosts({})).toEqual([]);
    expect(checkViewUrl('https://any.example/s01/', {})).toEqual({ url: 'https://any.example/s01/' });
  });

  it('Set up screens follows the lock too', async () => {
    process.env.FOODHUB_SCREENS_VIEW_HOSTS = 'ecrans.on2go.ca';
    try {
      expect(await setupScreens({ baseUrl: 'https://evil.example/', locationCode: 'NDG_6284', counts: { doordash: 1 } }, ACTOR)).toHaveProperty('error');
      const ok = await setupScreens({ baseUrl: 'https://ecrans.on2go.ca/', locationCode: 'NDG_6284', counts: { doordash: 1 } }, ACTOR);
      expect('error' in ok ? ok.error : ok.created[0].viewUrl).toBe('https://ecrans.on2go.ca/s01/');
    } finally { delete process.env.FOODHUB_SCREENS_VIEW_HOSTS; }
  });
});

describe('54 accounts: 18 DoorDash + 18 Uber Eats + 18 Skip, one screen and one sign-in each', () => {
  it('sets up s01–s54 in one go, names count per channel', async () => {
    const r = await setupScreens({ baseUrl: 'https://ecrans.on2go.ca/', locationCode: 'NDG_6284', counts: { doordash: 18, ubereats: 18, skip: 18 } }, ACTOR);
    if ('error' in r) throw new Error(r.error);
    expect(r.created).toHaveLength(54);
    expect(r.created.at(-1)).toMatchObject({ id: 's54', platform: 'skip', name: 'SkipTheDishes 18', viewUrl: 'https://ecrans.on2go.ca/s54/' });
    expect(await getScreen('s19')).toMatchObject({ platform: 'ubereats', name: 'Uber Eats 1' });
    expect(new Set((await listScreens()).map((x) => x.viewUrl)).size).toBe(54); // each screen its own browser, its own account
  });

  it('several relay hosts: start at a number, names keep counting, never past s99', async () => {
    const a = await setupScreens({ baseUrl: 'https://ecrans.on2go.ca/', locationCode: 'NDG_6284', counts: { doordash: 18 } }, ACTOR);
    const b = await setupScreens({ baseUrl: 'https://ecrans2.on2go.ca/', locationCode: 'NDG_6284', counts: { doordash: 2, ubereats: 18 }, start: 19 }, ACTOR);
    if ('error' in a || 'error' in b) throw new Error('setup failed');
    expect(b.created[0]).toMatchObject({ id: 's19', name: 'DoorDash 19', viewUrl: 'https://ecrans2.on2go.ca/s19/' });
    expect(b.created.at(-1)).toMatchObject({ id: 's38', platform: 'ubereats', name: 'Uber Eats 18' });
    expect(await setupScreens({ baseUrl: 'https://x.ca/', locationCode: 'NDG_6284', counts: { skip: 2 }, start: 99 }, ACTOR)).toHaveProperty('error');
    expect(await setupScreens({ baseUrl: 'https://x.ca/', locationCode: 'NDG_6284', counts: { skip: 1 }, start: 0 }, ACTOR)).toHaveProperty('error');
    expect(await setupScreens({ baseUrl: 'https://x.ca/', locationCode: 'NDG_6284', counts: { skip: 1 }, start: 'abc' }, ACTOR)).toHaveProperty('error');
  });

  it('one relay host can report all 54 screens in one heartbeat (never more than s99)', async () => {
    const { heartbeatSchema } = await import('../lib/foodhub/screens');
    const all = Array.from({ length: 54 }, (_, i) => ({ id: `s${String(i + 1).padStart(2, '0')}`, state: 'ok' }));
    expect(heartbeatSchema.safeParse({ screens: all }).success).toBe(true);
    expect(heartbeatSchema.safeParse({ screens: Array.from({ length: 100 }, () => all[0]) }).success).toBe(false);
  });

  it('the List view is a saved view like the others', async () => {
    const L = await import('../lib/ui/screens-layout');
    expect(L.parseWall(JSON.stringify({ view: 'list' })).view).toBe('list');
  });
});
