import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as deviceHeartbeat } from '../app/api/foodhub/devices/heartbeat/route';
import type { Actor } from '../lib/foodhub/activity';
import { saveLocation } from '../lib/foodhub/catalog';
import { emptyWeek, saveHours } from '../lib/foodhub/hours';
import { DEVICES, enrollDevice, getDevice, revokeDevice, updateDevice } from '../lib/foodhub/identity/devices';
import { listOutbox } from '../lib/foodhub/notify';
import { getRepo, type DocFilter } from '../lib/foodhub/repo';
import { getIncident, getWatchSettings, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

const OWNER: Actor = { username: 'owner', name: 'Fixture owner', source: 'dashboard' };
const KITCHEN = 'TEST_OVERNIGHT';
const OPEN_AT = Date.parse('2026-11-28T07:58:00Z');
const CLOSED_AT = Date.parse('2026-11-28T08:01:00Z');
const REOPENED_AT = Date.parse('2026-11-28T08:30:00Z');
const FALLBACK_PHONE = '+15145550104';
const CALL_SID = `CA${'a'.repeat(32)}`;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(OPEN_AT - 10 * 60_000);
  for (const [key, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_TIMEZONE: 'America/Toronto',
    SESSION_SECRET: 'synthetic-watchtower-tablet-session-secret',
    TWILIO_ACCOUNT_SID: 'fixture-twilio-sid', TWILIO_AUTH_TOKEN: 'fixture-twilio-token',
    TWILIO_FROM: '+15145550102', TWILIO_BASE_URL: 'http://127.0.0.1:1',
  })) vi.stubEnv(key, value);
  vi.stubGlobal('__foodhubMem', undefined);
  fetchMock.mockReset().mockRejectedValue(new Error('Provider requests are disabled in this fixture'));
  vi.stubGlobal('fetch', fetchMock);
  await saveLocation({ code: KITCHEN, name: 'Kitchen fixture', address: '', active: true, phone: '+15145550103' });
  await saveHours({ locations: { [KITCHEN]: { ...emptyWeek(), saturday: [{ open: '00:00', close: '03:00' }] } }, brands: {}, holidays: [] });
  await saveWatchSettings({ smsAfterMin: 1, postToChat: false, aiExplain: false }, OWNER);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function openOfflineAlert(openAt = OPEN_AT) {
  const enrollment = await enrollDevice({ name: 'Native tablet fixture', locationCode: KITCHEN }, OWNER);
  vi.setSystemTime(openAt);
  await runWatch({ force: true });
  const incident = (await listIncidents()).find((record) => record.kind === 'device_offline');
  if (!incident) throw new Error('Fixture did not open a native tablet alert');
  expect(incident.status).toBe('open');
  return { ...enrollment, incident };
}

function failHoursRead() {
  const repo = getRepo();
  const read = repo.getKv.bind(repo);
  return vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
    if (key === 'hours') throw new Error('Synthetic opening-hours read failure');
    return read(key);
  });
}

function sendHeartbeat(cookie: string) {
  return deviceHeartbeat(new Request('http://hub.local/api/foodhub/devices/heartbeat', {
    method: 'POST',
    headers: { cookie: cookie.split(';')[0], 'content-type': 'application/json' },
    body: JSON.stringify({ visible: true, soundOn: true }),
  }));
}

async function setOvernightReopening(time = '03:30') {
  await saveHours({
    locations: { [KITCHEN]: { ...emptyWeek(), saturday: [{ open: '00:00', close: '03:00' }, { open: time, close: '05:00' }] } },
    brands: {}, holidays: [],
  });
}

describe('Native tablet automatic closure evidence', () => {
  it('retains the incident without calling after monitoring hours end for the same offline tablet', async () => {
    const { device, incident } = await openOfflineAlert();
    vi.setSystemTime(CLOSED_AT);
    expect.soft(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });

    expect.soft(await getIncident(incident.id)).toEqual(incident);
    expect((await getDevice(device.id))?.lastSeenAt).toBe(device.lastSeenAt);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the same accepted call attached when service resumes without a heartbeat', async () => {
    await setOvernightReopening();
    await saveWatchSettings({ callAfterMin: 60, ownerAfterMin: 90 }, OWNER);
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    const { device, incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 60_000);
    await runWatch({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(CLOSED_AT);
    expect.soft(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    vi.setSystemTime(REOPENED_AT);
    expect.soft(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    vi.setSystemTime(REOPENED_AT + 60_000);
    await runWatch({ force: true });

    expect.soft((await listIncidents()).filter(({ deviceId }) => deviceId === device.id)).toMatchObject([
      { id: incident.id, status: 'open', level: 1, locationCode: KITCHEN },
    ]);
    expect.soft(await listOutbox()).toMatchObject([{ channel: 'call', ok: true, ref: CALL_SID, incidentId: incident.id, purpose: 'alert_kitchen' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('resolves on a signed heartbeat while closed and treats a rapid loss as a new incident (observed immediately: %s)', async (immediate) => {
    await setOvernightReopening('03:06');
    await saveWatchSettings({ callAfterMin: 60, ownerAfterMin: 90 }, OWNER);
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    const { device, cookie, incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 60_000);
    await runWatch({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(CLOSED_AT);
    await runWatch({ force: true });
    vi.setSystemTime(CLOSED_AT + 60_000);
    expect((await sendHeartbeat(cookie)).status).toBe(200);
    const returnsAt = Date.parse('2026-11-28T08:06:00Z');
    if (!immediate) vi.setSystemTime(returnsAt);
    expect.soft(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 1, escalated: 0 });
    expect.soft((await getIncident(incident.id))?.steps.at(-1)).toMatchObject({ kind: 'resolved', deviceOfflineResolution: 'heartbeat-restored' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const nextTick = returnsAt + 20_000;
    vi.setSystemTime(nextTick);
    expect.soft(await runWatch({ force: true })).toMatchObject({ opened: 1, resolved: 0 });
    vi.setSystemTime(nextTick + 60_000);
    await runWatch({ force: true });
    const records = (await listIncidents()).filter(({ deviceId }) => deviceId === device.id);
    expect.soft(records).toMatchObject([
      { status: 'open', level: 1, locationCode: KITCHEN },
      { id: incident.id, status: 'resolved', locationCode: KITCHEN },
    ]);
    expect.soft(records[0]?.id).not.toBe(incident.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await listOutbox()).toMatchObject([
      { channel: 'call', ok: true, incidentId: records[0]?.id },
      { channel: 'call', ok: true, incidentId: incident.id },
    ]);
  });

  it.each(['inactive kitchen', 'disabled rule', 'reassignment', 'revocation'] as const)('closes without a call outside service after %s', async (change) => {
    const { device, incident } = await openOfflineAlert();
    vi.setSystemTime(CLOSED_AT);
    if (change === 'inactive kitchen') await saveLocation({ code: KITCHEN, name: 'Kitchen fixture', address: '', active: false });
    if (change === 'disabled rule') {
      const rules = (await getWatchSettings()).rules;
      await saveWatchSettings({ rules: { ...rules, device_offline: { ...rules.device_offline, enabled: false } } }, OWNER);
    }
    if (change === 'reassignment') await updateDevice(device.id, { locationCode: 'TEST_OTHER_KITCHEN' }, OWNER);
    if (change === 'revocation') await revokeDevice(device.id, OWNER);

    expect(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 1, escalated: 0 });
    expect(await getIncident(incident.id)).toMatchObject({ status: 'resolved', locationCode: KITCHEN });
    if (change === 'reassignment') {
      expect((await getIncident(incident.id))?.steps.at(-1)).toMatchObject({ kind: 'resolved', deviceOfflineResolution: 'reassigned' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('records recovery only when the same enrolled tablet has sent a fresh signed heartbeat', async () => {
    const { device, cookie, incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 65_000);
    const response = await sendHeartbeat(cookie);
    expect(response.status).toBe(200);
    const at = new Date().toISOString();
    expect(await getDevice(device.id)).toMatchObject({ lastSeenAt: at, lastHeartbeat: { at, locationCode: KITCHEN } });

    await runWatch({ force: true });
    const closed = await getIncident(incident.id);
    expect(closed).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(closed?.steps.at(-1)).toMatchObject({ kind: 'resolved', deviceOfflineResolution: 'heartbeat-restored' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves the overnight incident and its accepted fallback call across an hours read failure', async () => {
    const openAt = OPEN_AT - 30 * 60_000;
    vi.setSystemTime(openAt - 10 * 60_000);
    await saveWatchSettings({ screenAlertPhone: FALLBACK_PHONE, callAfterMin: 60, ownerAfterMin: 90 }, OWNER);
    fetchMock.mockImplementation(async (url, init) => {
      expect(String(url)).toMatch(/\/Calls\.json$/);
      expect(init?.method).toBe('POST');
      expect(new URLSearchParams(String(init?.body)).get('To')).toBe(FALLBACK_PHONE);
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    });
    const { device, incident } = await openOfflineAlert(openAt);
    vi.setSystemTime(openAt + 60_000);
    await runWatch({ force: true });
    const before = await getIncident(incident.id);
    expect(before).toMatchObject({ status: 'open', level: 1, locationCode: KITCHEN });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const failure = failHoursRead();
    vi.setSystemTime(openAt + 2 * 60_000);
    try {
      expect.soft(await runWatch({ force: true })).toMatchObject({ hoursUnavailable: true, opened: 0, resolved: 0, escalated: 0 });
      expect.soft(await getIncident(incident.id)).toEqual(before);
      expect.soft(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      failure.mockRestore();
    }

    // An outage longer than the same-incident reopen window must still retain its first call.
    vi.setSystemTime(openAt + 13 * 60_000);
    await runWatch({ force: true });
    vi.setSystemTime(openAt + 14 * 60_000);
    await runWatch({ force: true });
    expect.soft((await listIncidents()).filter(({ deviceId }) => deviceId === device.id)).toMatchObject([
      { id: incident.id, status: 'open', level: 1, locationCode: KITCHEN },
    ]);
    expect.soft(await listOutbox()).toMatchObject([{ channel: 'call', ok: true, ref: CALL_SID, incidentId: incident.id }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not open a new offline incident using default hours during a failed read', async () => {
    await enrollDevice({ name: 'Native tablet fixture', locationCode: KITCHEN }, OWNER);
    failHoursRead();
    vi.setSystemTime(Date.parse('2026-11-28T17:00:00Z'));
    expect(await runWatch({ force: true })).toMatchObject({ hoursUnavailable: true, opened: 0, escalated: 0 });
    expect((await listIncidents()).filter(({ kind }) => kind === 'device_offline')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['heartbeat', 'inactive kitchen'] as const)('allows independent closure evidence during an hours failure: %s', async (source) => {
    const { cookie, incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 65_000);
    if (source === 'heartbeat') expect((await sendHeartbeat(cookie)).status).toBe(200);
    else await saveLocation({ code: KITCHEN, name: 'Kitchen fixture', address: '', active: false });
    failHoursRead();

    expect(await runWatch({ force: true })).toMatchObject({ hoursUnavailable: true, resolved: 1, escalated: 0 });
    const closed = await getIncident(incident.id);
    expect(closed).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    const evidence = source === 'heartbeat' ? { deviceOfflineResolution: 'heartbeat-restored' } : { resolutionReason: 'inactive-kitchen' };
    expect(closed?.steps.at(-1)).toMatchObject({ kind: 'resolved', ...evidence });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not confirm recovery from a heartbeat recorded at another kitchen between two moves', async () => {
    const { device, cookie, incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 65_000);
    await updateDevice(device.id, { locationCode: 'TEST_OTHER_KITCHEN' }, OWNER);
    expect((await sendHeartbeat(cookie)).status).toBe(200);
    await updateDevice(device.id, { locationCode: KITCHEN }, OWNER);
    expect(await getDevice(device.id)).toMatchObject({ locationCode: KITCHEN, lastHeartbeat: { locationCode: 'TEST_OTHER_KITCHEN' } });

    await runWatch({ force: true });
    const closed = await getIncident(incident.id);
    expect(closed).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(closed?.steps.at(-1)).toMatchObject({ kind: 'resolved', deviceOfflineResolution: 'unconfirmed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([false, true])('uses the device collection time for a late observed heartbeat unless time was injected (%s)', async (injected) => {
    const { cookie, incident } = await openOfflineAlert();
    const start = OPEN_AT + 65_000;
    vi.setSystemTime(start);
    const repo = getRepo();
    const list = repo.listDocs.bind(repo);
    let heartbeatStatus: number | undefined;
    vi.spyOn(repo, 'listDocs').mockImplementation(async <T>(collection: string, filter?: DocFilter) => {
      if (collection === DEVICES) {
        vi.setSystemTime(start + 5_000);
        heartbeatStatus = (await sendHeartbeat(cookie)).status;
      }
      return list<T>(collection, filter);
    });

    await runWatch({ force: true, ...(injected ? { now: start } : {}) });
    expect(heartbeatStatus).toBe(200);
    const closed = await getIncident(incident.id);
    expect(closed).toMatchObject({ status: 'resolved', resolvedBy: 'auto', resolvedAt: new Date(start).toISOString() });
    expect(closed?.steps.at(-1)).toMatchObject({
      kind: 'resolved', deviceOfflineResolution: injected ? 'unconfirmed' : 'heartbeat-restored',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not confirm recovery from the last-seen timestamp of a legacy device record', async () => {
    const { device, incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 65_000);
    await getRepo().putDocs(DEVICES, [{
      id: device.id, key: device.locationCode, at: device.enrolledAt,
      data: { ...device, lastSeenAt: new Date().toISOString() },
    }]);

    await runWatch({ force: true });
    const closed = await getIncident(incident.id);
    expect(closed?.steps.at(-1)).toMatchObject({ kind: 'resolved', deviceOfflineResolution: 'unconfirmed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
