import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelAdapter, ChannelKey, ChannelStore, DayKey, WeeklyHours } from '../lib/foodhub/types';

const provider = vi.hoisted(() => ({ setOnline: vi.fn() }));
vi.mock('../lib/foodhub/adapters', async (original) => {
  const real = await original<typeof import('../lib/foodhub/adapters')>();
  return {
    ...real,
    getAdapter: (key: ChannelKey): ChannelAdapter => ({
      ...real.ADAPTERS[key],
      setStoreOnline: async (store: ChannelStore, online: boolean) => {
        provider.setOnline(store.id, online);
        return { channel: key, ok: true, status: 'done', message: 'Simulated provider response' };
      },
    }),
  };
});

import { GET as list } from '../app/api/foodhub/devices/route';
import { POST as signal } from '../app/api/foodhub/devices/heartbeat/route';
import { PATCH as edit } from '../app/api/foodhub/devices/[id]/route';
import { hashPassword } from '../lib/foodhub/auth';
import { saveHours } from '../lib/foodhub/hours';
import { DEVICES, deviceStatus, enrollDevice, getDevice, revokeDevice, type Device } from '../lib/foodhub/identity/devices';
import { buildPulse } from '../lib/foodhub/pulse';
import { getRepo } from '../lib/foodhub/repo';
import { availabilityBoard } from '../lib/foodhub/store-availability/board';
import { DEFAULT_GUARD, getGuardState, saveGuardConfig, tickDowntimeGuard } from '../lib/foodhub/store-availability/downtime-guard';
import { listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';
import { DEFAULT_RULES, INCIDENT_KINDS } from '../lib/foodhub/watch/types';

const location = 'NDG_MAIN';
const differentKitchen = 'SAINT_LEONARD';
const started = Date.parse('2026-11-30T22:00:00.000Z');
const password = 'tablet-test-owner';
const actor = { username: 'owner', name: 'Fixture owner', source: 'dashboard' as const };
const basic = { authorization: 'Basic ' + Buffer.from(`owner:${password}`).toString('base64') };
const days: DayKey[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const hours = Object.fromEntries(days.map((day) => [day, [{ open: '14:00', close: '23:00' }]])) as WeeklyHours;
const iso = (offset = 0) => new Date(started + offset).toISOString();

async function fixtureDevice(fields: Partial<Device> = {}) {
  const device: Device = {
    id: 'historical-tablet', name: 'Historical fixture', locationCode: location, enrolledBy: actor.name,
    enrolledAt: iso(), lastSeenAt: iso(1), ...fields,
  };
  await getRepo().putDocs(DEVICES, [{ id: device.id, key: device.locationCode, at: device.enrolledAt, data: device }]);
  return device;
}

function heartbeatRequest(cookie: string) {
  return new Request('http://127.0.0.1/api/foodhub/devices/heartbeat', {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie.split(';')[0] },
    body: JSON.stringify({ visible: true, soundOn: true }),
  });
}

async function signedHeartbeat(cookie: string) {
  return signal(heartbeatRequest(cookie));
}

async function editTablet(id: string, input: { name?: string; locationCode?: string }) {
  return edit(new Request('http://127.0.0.1/api/foodhub/devices/' + id, {
    method: 'PATCH', headers: { ...basic, 'content-type': 'application/json' },
    body: JSON.stringify(input),
  }), { params: Promise.resolve({ id }) });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(started);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SESSION_SECRET', 'synthetic-session-token-not-used-outside-tests');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('FOODHUB_TIMEZONE', 'America/Toronto');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('No external calls in heartbeat tests'); }));
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  provider.setOnline.mockClear();
  await saveHours({ locations: { [location]: hours, [differentKitchen]: hours }, brands: {}, holidays: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('observed tablet heartbeat', () => {
  it('does not show either a fresh enrollment or an old one-millisecond enrollment timestamp as online', async () => {
    const fresh = await enrollDevice({ name: 'Fresh fixture', locationCode: location }, actor);
    const legacy = await fixtureDevice();
    expect(deviceStatus(fresh.device, started + 1000)).toBe('never');
    expect(deviceStatus(legacy, started + 1000)).toBe('never');
    const result = await list(new Request('http://127.0.0.1/api/foodhub/devices', { headers: basic }), {});
    expect(result.status).toBe(200);
    expect((await result.json()).devices).toMatchObject([
      { id: fresh.device.id, status: 'never', lastSeenAt: null },
      { id: legacy.id, status: 'never', lastSeenAt: null },
    ]);
    const pulse = await buildPulse({ locationCodes: [location], now: started + 1000 });
    expect(pulse.devices.list).toMatchObject([
      { status: 'never', lastSeenAt: null }, { status: 'never', lastSeenAt: null },
    ]);
    const board = await availabilityBoard({ locationCodes: [location] }, started + 1000);
    expect(board.kitchens[0].devices).toMatchObject({ online: 0, total: 2, lastSeenAt: null });
  });

  it('lists the active tablet for its kitchen behind 500 newer registrations', async () => {
    const { device, cookie } = await enrollDevice({ name: 'Service tablet', locationCode: location }, actor);
    await signedHeartbeat(cookie);
    const recent = iso(10_000);
    await getRepo().putDocs(DEVICES, Array.from({ length: 500 }, (_, index) => {
      const id = `other-registration-${index}`;
      const locationCode = index % 2 === 0 ? location : differentKitchen;
      const revoked = locationCode === location;
      return { id, key: locationCode, at: recent, data: { ...device, id, locationCode, enrolledAt: recent, revoked } };
    }));
    vi.setSystemTime(started + 15_000);
    const username = 'service-fixture';
    await getRepo().saveUser({ username, name: 'Service', role: 'operator', active: true, locations: [location], passwordHash: hashPassword(password) });
    const headers = { authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64'), cookie: cookie.split(';')[0] };
    const result = await list(new Request('http://127.0.0.1/api/foodhub/devices', { headers }), {});
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ thisDevice: device.id, devices: [{ id: device.id, locationCode: location, status: 'online' }] });
  });

  it('keeps old signed telemetry with null-valued fields and rejects future or revoked readings', async () => {
    const seen = await fixtureDevice({ lastSeenAt: iso(), soundOn: null, visible: null });
    expect(deviceStatus(seen, started)).toBe('online');
    expect(deviceStatus(seen, started + 91_000)).toBe('offline');
    expect(deviceStatus({ ...seen, lastSeenAt: iso(2000) }, started)).toBe('never');
    expect(deviceStatus({ ...seen, revoked: true }, started)).toBe('revoked');
  });

  it('keeps a running guard episode past a new enrollment and resumes only after the signed tablet signal', async () => {
    await fixtureDevice({ enrolledAt: iso(-86400000), lastSeenAt: iso(-600000), soundOn: null, visible: null });
    await saveGuardConfig(location, { ...DEFAULT_GUARD, enabled: true, channels: ['uber_eats'] }, actor);
    const target = await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'tablet-guard-synthetic', brandName: 'Fixture', locationCode: location, autoAccept: false, online: true, pausedUntil: null, meta: {} });
    expect(await tickDowntimeGuard(started)).toMatchObject({ paused: [target.id] });
    provider.setOnline.mockClear();
    vi.setSystemTime(started + 1000);
    const fresh = await enrollDevice({ name: 'Replacement fixture', locationCode: location }, actor);
    expect(await tickDowntimeGuard(started + 1000)).toMatchObject({ resumed: [] });
    expect((await getGuardState())[location]?.storeIds).toContain(target.id);
    expect(provider.setOnline).not.toHaveBeenCalled();
    vi.setSystemTime(started + 2000);
    expect((await signedHeartbeat(fresh.cookie)).status).toBe(200);
    expect(await tickDowntimeGuard(started + 2000)).toMatchObject({ resumed: [target.id] });
    expect(provider.setOnline).toHaveBeenCalledExactlyOnceWith(target.id, true);
    expect((await getGuardState())[location]).toBeUndefined();
  });

  it('preserves Watchtower enrollment grace, original incident attribution and recovery after a real signal', async () => {
    const rules = Object.fromEntries(INCIDENT_KINDS.map((kind) => [kind, { ...DEFAULT_RULES[kind], enabled: kind === 'device_offline', escalate: false }])) as typeof DEFAULT_RULES;
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, rules }, actor);
    const fresh = await enrollDevice({ name: 'Watch fixture', locationCode: location }, actor);
    await runWatch({ force: true, now: started + 90_000 });
    expect(await listIncidents()).toEqual([]);
    await runWatch({ force: true, now: started + 91_000 });
    await runWatch({ force: true, now: started + 122_000 });
    const open = await listIncidents();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      kind: 'device_offline', severity: 'warning', deviceId: fresh.device.id, locationCode: location,
      detailEn: 'Never connected',
    });
    vi.setSystemTime(started + 123_000);
    expect((await signedHeartbeat(fresh.cookie)).status).toBe(200);
    expect(deviceStatus((await getDevice(fresh.device.id))!)).toBe('online');
    await runWatch({ force: true, now: started + 124_000 });
    expect(await listIncidents()).toMatchObject([{ id: open[0].id, status: 'resolved' }]);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('requires a fresh signal after moving a tablet to another kitchen, and protects that kitchen’s pause', async () => {
    await fixtureDevice({
      locationCode: differentKitchen, enrolledAt: iso(-86_400_000), lastSeenAt: iso(-600_000), soundOn: null, visible: null,
    });
    await saveGuardConfig(differentKitchen, { ...DEFAULT_GUARD, enabled: true, channels: ['uber_eats'] }, actor);
    const target = await getRepo().upsertStore({
      channel: 'uber_eats', channelStoreId: 'guard-other-kitchen-fixture', brandName: 'Fixture', locationCode: differentKitchen,
      autoAccept: false, online: true, pausedUntil: null, meta: {},
    });
    expect(await tickDowntimeGuard(started)).toMatchObject({ paused: [target.id] });
    provider.setOnline.mockClear();
    const source = await enrollDevice({ name: 'Moving fixture', locationCode: location }, actor);
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);
    expect((await editTablet(source.device.id, { name: 'Renamed fixture' })).status).toBe(200);
    expect(deviceStatus((await getDevice(source.device.id))!)).toBe('online');

    const moved = await editTablet(source.device.id, { locationCode: differentKitchen });
    expect(moved.status).toBe(200);
    expect((await moved.json()).device).toMatchObject({ locationCode: differentKitchen, status: 'never', lastSeenAt: null });
    expect(await getDevice(source.device.id)).toMatchObject({ lastSeenAt: null, assignment: { previousHeartbeatAt: iso() } });
    expect(await tickDowntimeGuard(started)).toMatchObject({ resumed: [] });
    expect((await getGuardState())[differentKitchen]?.storeIds).toContain(target.id);
    expect(provider.setOnline).not.toHaveBeenCalled();

    expect((await signedHeartbeat(source.cookie)).status).toBe(200);
    expect(await tickDowntimeGuard(started)).toMatchObject({ resumed: [target.id] });
    expect(provider.setOnline).toHaveBeenCalledExactlyOnceWith(target.id, true);
  });

  it('moves an ongoing outage to the new kitchen without presenting a previous signal as recovery', async () => {
    const rules = Object.fromEntries(INCIDENT_KINDS.map((kind) => [kind, { ...DEFAULT_RULES[kind], enabled: kind === 'device_offline', escalate: false }])) as typeof DEFAULT_RULES;
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, rules }, actor);
    const source = await enrollDevice({ name: 'Offline relocation fixture', locationCode: location }, actor);
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);
    vi.setSystemTime(started + 360_000);
    expect(await runWatch({ force: true })).toMatchObject({ opened: 1, resolved: 0 });

    const moved = await editTablet(source.device.id, { locationCode: differentKitchen });
    expect((await moved.json()).device).toMatchObject({ locationCode: differentKitchen, status: 'never', lastSeenAt: null });
    expect(await runWatch({ force: true })).toMatchObject({ opened: 1, resolved: 1 });
    expect(await listIncidents()).toEqual(expect.arrayContaining([
      expect.objectContaining({ locationCode: location, deviceId: source.device.id, status: 'resolved' }),
      expect.objectContaining({ locationCode: differentKitchen, deviceId: source.device.id, status: 'open', severity: 'critical' }),
    ]));

    vi.setSystemTime(started + 361_000);
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);
    expect(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 1 });
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('does not apply an in-progress signal across a same-millisecond kitchen round trip', async () => {
    const source = await enrollDevice({ name: 'Round-trip fixture', locationCode: location }, actor);
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);

    let bodyStarted!: () => void;
    const reading = new Promise<void>((resolve) => { bodyStarted = resolve; });
    let resumeBody!: () => void;
    const paused = new Promise<void>((resolve) => { resumeBody = resolve; });
    const req = heartbeatRequest(source.cookie);
    const body = req.body!;
    const reader = body.getReader();
    const originalRead = reader.read.bind(reader);
    vi.spyOn(body, 'getReader').mockReturnValueOnce(reader);
    vi.spyOn(reader, 'read').mockImplementationOnce(async () => {
      bodyStarted();
      await paused;
      return originalRead();
    });
    const stale = signal(req);
    try {
      await reading;
      expect((await editTablet(source.device.id, { locationCode: differentKitchen })).status).toBe(200);
      expect((await editTablet(source.device.id, { locationCode: location })).status).toBe(200);
    } finally {
      resumeBody();
    }

    expect((await stale).status).toBe(409);
    expect(deviceStatus((await getDevice(source.device.id))!)).toBe('never');
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);
    expect(deviceStatus((await getDevice(source.device.id))!)).toBe('online');
  });

  it('does not let a late write restore an old kitchen assignment', async () => {
    const source = await enrollDevice({ name: 'Concurrent fixture', locationCode: location }, actor);
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);

    const repo = getRepo();
    const replace = repo.replaceDocIfUnchanged.bind(repo);
    let writeEntered!: () => void;
    const entered = new Promise<void>((resolve) => { writeEntered = resolve; });
    let resumeWrite!: () => void;
    const paused = new Promise<void>((resolve) => { resumeWrite = resolve; });
    const pauseReplacement = vi.spyOn(repo, 'replaceDocIfUnchanged').mockImplementationOnce(async (collection, doc, expected) => {
      writeEntered();
      await paused;
      return replace(collection, doc, expected);
    });
    const stale = signedHeartbeat(source.cookie);
    try {
      await entered;
      expect((await editTablet(source.device.id, { locationCode: differentKitchen })).status).toBe(200);
    } finally {
      resumeWrite();
      pauseReplacement.mockRestore();
    }

    expect((await stale).status).toBe(409);
    expect(await getDevice(source.device.id)).toMatchObject({ locationCode: differentKitchen, lastSeenAt: null });
    expect((await signedHeartbeat(source.cookie)).status).toBe(200);
    expect(deviceStatus((await getDevice(source.device.id))!)).toBe('online');
  });

  it('preserves the configured guard grace for a newly enrolled tablet and refuses revoked telemetry', async () => {
    await saveGuardConfig(location, { ...DEFAULT_GUARD, enabled: true, channels: ['uber_eats'] }, actor);
    const fresh = await enrollDevice({ name: 'Fresh fixture', locationCode: location }, actor);
    const target = await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: 'guard-grace-fixture', brandName: 'Fixture', locationCode: location, autoAccept: false, online: true, pausedUntil: null, meta: {} });
    expect(await tickDowntimeGuard(started + 91_000)).toMatchObject({ paused: [] });
    expect(provider.setOnline).not.toHaveBeenCalled();
    expect((await buildPulse({ locationCodes: [location], now: started + 91_000 })).devices).toMatchObject({
      total: 1, offline: 0, awaitingSignal: 1,
    });
    expect(await tickDowntimeGuard(started + 301_000)).toMatchObject({ paused: [target.id] });
    expect(provider.setOnline).toHaveBeenCalledExactlyOnceWith(target.id, false);
    expect(await revokeDevice(fresh.device.id, actor)).toBe(true);
    expect((await signedHeartbeat(fresh.cookie)).status).toBe(403);
  });
});
