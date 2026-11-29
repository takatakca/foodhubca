import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nativeTabletGoLiveStep } from '../app/(console)/settings/go-live/steps';
import { DELETE as revokeTablet, PATCH as moveTablet } from '../app/api/foodhub/devices/[id]/route';
import { POST as reportHeartbeat } from '../app/api/foodhub/devices/heartbeat/route';
import { GET as listTablets } from '../app/api/foodhub/devices/route';
import type { Actor } from '../lib/foodhub/activity';
import { saveLocation } from '../lib/foodhub/catalog';
import { DEVICES, enrollDevice, getDevice, type Device } from '../lib/foodhub/identity/devices';
import { getRepo, type Doc } from '../lib/foodhub/repo';

const owner: Actor = { username: 'owner', name: 'Fixture owner', source: 'dashboard' };
const base = 'https://fixture.example.test/api/foodhub/devices';
const start = Date.parse('2026-11-26T18:00:00Z');
const password = 'fixture-native-heartbeat-race-password';
const authorization = `Basic ${Buffer.from(`owner:${password}`).toString('base64')}`;
const original = { code: 'FIXTURE_ORIGINAL', name: 'Fixture original', address: '', active: true };
const destination = { ...original, code: 'FIXTURE_DESTINATION', name: 'Fixture destination' };

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SESSION_SECRET', 'fixture-native-heartbeat-race-signing-secret');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected external request')));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
  await saveLocation(original);
  await saveLocation(destination);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it.each(['move', 'round trip', 'revoke'] as const)('preserves an authenticated owner %s even when an older signed native heartbeat is in flight', async (action) => {
  const { device, cookie } = await enrollDevice({ name: 'Fixture native tablet', locationCode: original.code }, owner);
  const report = (body: { visible?: boolean; soundOn: boolean }) => reportHeartbeat(new Request(`${base}/heartbeat`, {
    method: 'POST', headers: { cookie: cookie.split(';')[0], 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  expect((await report({ soundOn: true })).status).toBe(200);
  const originalPulse = { at: new Date(start).toISOString(), locationCode: original.code };
  vi.setSystemTime(start + 30_000);
  const heartbeatAt = new Date().toISOString();
  let enter!: () => void;
  let resume!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const paused = new Promise<void>((resolve) => { resume = resolve; });
  const repo = getRepo();
  const observeOrders = vi.spyOn(repo, 'listOrders');
  const pauseOlderWrite = async <T>(collection: string, doc: Doc<T> | undefined) => {
    const candidate = doc?.data as Device | undefined;
    if (collection === DEVICES && candidate?.id === device.id && candidate.lastSeenAt === heartbeatAt) {
      enter();
      await paused;
    }
  };
  const putDocs = repo.putDocs.bind(repo);
  vi.spyOn(repo, 'putDocs').mockImplementation(async <T>(collection: string, docs: Doc<T>[]) => {
    await pauseOlderWrite(collection, docs[0]);
    return putDocs(collection, docs);
  });
  const replace = repo.replaceDocIfRevision.bind(repo);
  vi.spyOn(repo, 'replaceDocIfRevision').mockImplementation(async <T extends { revision?: string }>(collection: string, doc: Doc<T>, expected?: string) => {
    await pauseOlderWrite(collection, doc);
    return replace(collection, doc, expected);
  });

  const heartbeat = report({ visible: true, soundOn: true });
  await entered;
  const nextLocation = action === 'round trip' ? original.code : destination.code;
  const target = action === 'revoke' ? { revoked: true } : { locationCode: nextLocation };
  try {
    const ctx = { params: Promise.resolve({ id: device.id }) };
    const move = (locationCode: string) => moveTablet(new Request(`${base}/${device.id}`, {
      method: 'PATCH', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ locationCode }),
    }), ctx);
    if (action === 'round trip') expect((await move(destination.code)).status).toBe(200);
    const response = action === 'revoke'
      ? await revokeTablet(new Request(`${base}/${device.id}`, { method: 'DELETE', headers: { authorization } }), ctx)
      : await move(nextLocation);
    expect(response.status).toBe(200);
    if (action !== 'revoke') expect((await response.json()).device).not.toHaveProperty('lastHeartbeat');
    expect(await getDevice(device.id)).toMatchObject({ ...target, lastHeartbeat: originalPulse });
  } finally {
    resume();
  }
  const heartbeatResponse = await heartbeat;
  const stored = await getDevice(device.id);
  expect(stored).toMatchObject(target);
  expect(stored?.lastSeenAt).toBe(device.lastSeenAt);
  expect(stored?.lastHeartbeat).toEqual(originalPulse);
  expect(heartbeatResponse.status).toBe(action === 'revoke' ? 403 : 409);
  expect(observeOrders).not.toHaveBeenCalled();
  if (action !== 'revoke') {
    const next = await report({ soundOn: true });
    expect(next.status).toBe(200);
    const response = await next.json();
    expect(response).toMatchObject({ device: { locationCode: nextLocation } });
    expect(response.device).not.toHaveProperty('lastHeartbeat');
    expect(await getDevice(device.id)).toMatchObject({
      lastSeenAt: heartbeatAt,
      lastHeartbeat: { at: heartbeatAt, locationCode: nextLocation },
    });
    expect(observeOrders).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ locationCodes: [nextLocation] }));
  }
});


it('updates an older unversioned tablet using its signed telemetry and keeps revisions private', async () => {
  const { device, cookie } = await enrollDevice({ name: 'Legacy tablet', locationCode: original.code }, owner);
  const repo = getRepo();
  await repo.putDocs(DEVICES, [{ id: device.id, key: device.locationCode, at: device.enrolledAt, data: device }]);
  vi.setSystemTime(start + 30_000);
  const response = await reportHeartbeat(new Request(`${base}/heartbeat`, {
    method: 'POST', headers: { cookie: cookie.split(';')[0], 'content-type': 'application/json' },
    body: JSON.stringify({ visible: true, soundOn: false, battery: 0.8 }),
  }));
  expect(response.status).toBe(200);
  const current = await getDevice(device.id);
  expect(current).toMatchObject({ locationCode: original.code, soundOn: false, visible: true, battery: 0.8 });
  expect(current).not.toHaveProperty('revision');
  expect((await response.json()).device).not.toHaveProperty('revision');
  expect((await repo.getDoc<Device & { revision?: string }>(DEVICES, device.id))?.data.revision).toEqual(expect.any(String));
});

it('requires a signed signal for the current assignment before confirming a tablet in Go-live', async () => {
  const { device, cookie } = await enrollDevice({ name: 'Fixture native tablet', locationCode: original.code }, owner);
  const list = async () => {
    const response = await listTablets(new Request(base, { headers: { authorization } }), undefined);
    expect(response.status).toBe(200);
    const { devices } = await response.json();
    expect(devices).toHaveLength(1);
    expect(devices[0]).not.toHaveProperty('assignmentRevision');
    return devices;
  };
  const move = async (locationCode: string) => {
    const response = await moveTablet(new Request(`${base}/${device.id}`, {
      method: 'PATCH', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify({ locationCode }),
    }), { params: Promise.resolve({ id: device.id }) });
    expect(response.status).toBe(200);
    expect((await response.json()).device).not.toHaveProperty('assignmentRevision');
  };
  const heartbeat = () => reportHeartbeat(new Request(`${base}/heartbeat`, {
    method: 'POST', headers: { cookie: cookie.split(';')[0], 'content-type': 'application/json' },
    body: JSON.stringify({ visible: true, soundOn: true }),
  }));
  const goLive = (locationCode: string, devices: Awaited<ReturnType<typeof list>>) => nativeTabletGoLiveStep(
    new Set([locationCode]), devices, (_fr, en) => en, (code) => code,
  ).state;

  const enrolled = await list();
  expect.soft(enrolled[0]).toMatchObject({ locationCode: original.code, status: 'online', confirmedScreenSignalAt: null });
  expect.soft(goLive(original.code, enrolled)).toBe('warn');

  vi.setSystemTime(start + 10_000);
  expect((await heartbeat()).status).toBe(200);
  const first = new Date().toISOString();
  const present = await list();
  expect.soft(present[0]).toMatchObject({ status: 'online', lastSeenAt: first, confirmedScreenSignalAt: first });
  expect.soft(goLive(original.code, present)).toBe('done');

  vi.setSystemTime(start + 20_000);
  await move(destination.code);
  const moved = await list();
  expect.soft(moved[0]).toMatchObject({ locationCode: destination.code, status: 'online', lastSeenAt: first, confirmedScreenSignalAt: null });
  expect.soft(goLive(destination.code, moved)).toBe('warn');
  await move(original.code);
  const returned = await list();
  expect.soft(returned[0]).toMatchObject({ locationCode: original.code, status: 'online', lastSeenAt: first, confirmedScreenSignalAt: null });
  expect.soft(goLive(original.code, returned)).toBe('warn');

  await move(destination.code);
  vi.setSystemTime(start + 30_000);
  expect((await heartbeat()).status).toBe(200);
  const destinationSignal = new Date().toISOString();
  const confirmed = await list();
  expect(confirmed[0]).toMatchObject({ locationCode: destination.code, status: 'online', lastSeenAt: destinationSignal, confirmedScreenSignalAt: destinationSignal });
  expect(goLive(destination.code, confirmed)).toBe('done');
});

it('retains the old observed time for a legacy tablet awaiting verified telemetry', async () => {
  const { device } = await enrollDevice({ name: 'Fixture legacy tablet', locationCode: original.code }, owner);
  const historical = new Date(start - 3_600_000).toISOString();
  await getRepo().putDocs(DEVICES, [{ id: device.id, key: original.code, at: device.enrolledAt, data: { ...device, lastSeenAt: historical } }]);
  const response = await listTablets(new Request(base, { headers: { authorization } }), undefined);
  expect(response.status).toBe(200);
  const { devices } = await response.json();
  expect(devices[0]).toMatchObject({ status: 'offline', lastSeenAt: historical, confirmedScreenSignalAt: null });
});
