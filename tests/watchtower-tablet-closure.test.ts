import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as deviceHeartbeat } from '../app/api/foodhub/devices/heartbeat/route';
import type { Actor } from '../lib/foodhub/activity';
import { saveLocation } from '../lib/foodhub/catalog';
import { emptyWeek, saveHours } from '../lib/foodhub/hours';
import { DEVICES, enrollDevice, getDevice, revokeDevice, updateDevice } from '../lib/foodhub/identity/devices';
import { listOutbox } from '../lib/foodhub/notify';
import { getRepo } from '../lib/foodhub/repo';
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

function failKvRead(key: string) {
  const repo = getRepo();
  const read = repo.getKv.bind(repo);
  return vi.spyOn(repo, 'getKv').mockImplementation(async (requested) => {
    if (requested === key) throw new Error('Synthetic configuration read failure');
    return read(requested);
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
  it('carries a historical enrollment and its accepted call across a four-day closure and a legacy document rewrite', async () => {
    const { device, cookie } = await enrollDevice({ name: 'Historical enrollment', locationCode: KITCHEN }, OWNER);
    const enrollment = { ...device, lastSeenAt: device.enrolledAt };
    const row = { id: device.id, key: KITCHEN, at: device.enrolledAt, data: enrollment };
    await getRepo().putDocs(DEVICES, [row]);
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID }, { status: 201 }));
    vi.setSystemTime(OPEN_AT);
    await runWatch({ force: true });
    vi.setSystemTime(OPEN_AT + 60_000);
    await runWatch({ force: true });
    const [old] = (await listIncidents()).filter((i) => i.deviceId === device.id);
    expect(old.steps.some((step) => step.kind === 'call' && step.ok)).toBe(true);
    // An older server described the enrollment timestamp as its last signal.
    await getRepo().putDocs('incidents', [{ id: old.id, key: old.key, at: old.openedAt, data: {
      ...old, title: 'Ancienne alerte', detailEn: 'No signal for 10 min',
    } }]);
    vi.setSystemTime(CLOSED_AT);
    await getRepo().putDocs(DEVICES, [{ ...row, data: { ...enrollment, name: 'Updated by older server' } }]);
    await runWatch({ force: true });
    expect.soft(await getIncident(old.id)).toMatchObject({ status: 'open', level: 1, steps: old.steps });
    vi.setSystemTime(OPEN_AT + 4 * 86400_000);
    await saveHours({ locations: { [KITCHEN]: { ...emptyWeek(), wednesday: [{ open: '00:00', close: '03:00' }] } }, brands: {}, holidays: [] });
    await runWatch({ force: true });
    await runWatch({ force: true });
    expect.soft(await getIncident(old.id)).toMatchObject({ status: 'open', detailEn: 'Never connected' });
    expect.soft((await listOutbox()).filter((entry) => entry.channel === 'call')).toMatchObject([
      { purpose: 'alert_kitchen', incidentId: old.id, ref: CALL_SID },
    ]);
    expect((await sendHeartbeat(cookie)).status).toBe(200);
    await runWatch({ force: true });
    expect(await getIncident(old.id)).toMatchObject({ status: 'resolved' });
    expect((await getIncident(old.id))?.steps.at(-1)?.deviceOfflineResolution).toBe('heartbeat-restored');
  });

  it('leaves the stored incident untouched when the device read throws', async () => {
    const { incident } = await openOfflineAlert();
    const repo = getRepo();
    const original = repo.listDocs.bind(repo);
    const unreadable = vi.spyOn(repo, 'listDocs').mockImplementation((collection, filter) => {
      if (collection === DEVICES) return Promise.reject(new Error('Temporary device read failure'));
      return original(collection, filter);
    });
    vi.setSystemTime(CLOSED_AT);
    try {
      await expect(runWatch({ force: true })).rejects.toThrow('Temporary device read failure');
      expect(await getIncident(incident.id)).toEqual(incident);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally { unreadable.mockRestore(); }
  });

  it('holds an outstanding tablet alert through an unreadable catalog and watchdog settings', async () => {
    const { incident } = await openOfflineAlert();
    vi.setSystemTime(OPEN_AT + 60_000);
    const failure = failKvRead('catalog');
    expect(await runWatch({ force: true })).toMatchObject({ catalogUnavailable: true, resolved: 0, escalated: 0 });
    expect(await getIncident(incident.id)).toEqual(incident);
    failure.mockRestore();
    failKvRead('watch:settings');
    await expect(runWatch({ force: true })).rejects.toThrow('Synthetic configuration read failure');
    expect(await getIncident(incident.id)).toEqual(incident);
    expect(fetchMock).not.toHaveBeenCalled();
  });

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
    expect(await getDevice(device.id)).toMatchObject({ lastSeenAt: at, soundOn: true, visible: true });

    await runWatch({ force: true });
    const closed = await getIncident(incident.id);
    expect(closed).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(closed?.steps.at(-1)).toMatchObject({ kind: 'resolved', deviceOfflineResolution: 'heartbeat-restored' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps one attributed call when the catalog fails during dispatch (shared destination: %s)', async (shared) => {
    if (shared) await saveWatchSettings({ screenAlertPhone: FALLBACK_PHONE }, OWNER);
    const { incident } = await openOfflineAlert();
    const repo = getRepo();
    const read = repo.getKv.bind(repo);
    let firstCatalog = true;
    const failure = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
      if (key === 'catalog') {
        if (!firstCatalog) throw new Error('Phone lookup unavailable during dispatch');
        firstCatalog = false;
      }
      return read(key);
    });
    fetchMock.mockImplementation(async (_, init) => {
      expect(new URLSearchParams(String(init?.body)).get('To')).toBe(shared ? FALLBACK_PHONE : '+15145550103');
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    vi.setSystemTime(OPEN_AT + 60_000);
    expect(await runWatch({ force: true })).toMatchObject({ catalogUnavailable: true });
    expect(fetchMock).toHaveBeenCalledTimes(shared ? 1 : 0);
    failure.mockRestore();
    vi.setSystemTime(OPEN_AT + 65_000);
    await runWatch({ force: true });
    await runWatch({ force: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await listOutbox()).toMatchObject([{
      incidentId: incident.id, channel: 'call', purpose: shared ? 'alert_shared_screen' : 'alert_kitchen', ref: CALL_SID,
    }]);
  });

  it('accepts a same-millisecond heartbeat as recovery when the next tick is already late', async () => {
    await saveWatchSettings({ quietFrom: '00:00', quietTo: '00:00' }, OWNER);
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID }, { status: 201 }));
    const { cookie, device, incident } = await openOfflineAlert();
    expect((await sendHeartbeat(cookie)).status).toBe(200);
    expect((await getDevice(device.id))?.lastSeenAt).toBe(incident.lastSeenAt);
    vi.setSystemTime(OPEN_AT + 95_000);
    expect(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 1 });
    expect((await getIncident(incident.id))?.steps.at(-1)?.deviceOfflineResolution).toBe('heartbeat-restored');
    expect(await runWatch({ force: true })).toMatchObject({ opened: 1, resolved: 0 });
    vi.setSystemTime(OPEN_AT + 155_000);
    await runWatch({ force: true });
    await runWatch({ force: true });
    const records = (await listIncidents()).filter((i) => i.deviceId === device.id);
    expect(records).toHaveLength(2);
    expect(records.find((i) => i.id === incident.id)?.status).toBe('resolved');
    const next = records.find((i) => i.id !== incident.id);
    expect(next?.status).toBe('open');
    expect(await listOutbox()).toMatchObject([{ ref: CALL_SID, incidentId: next?.id, purpose: 'alert_kitchen' }]);
    expect(await getRepo().getKv('watch:first-screen-call:' + next?.id)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('observes recovery past the first 500 registrations', async () => {
    const { device, cookie, incident } = await openOfflineAlert();
    const at = new Date(OPEN_AT).toISOString();
    await getRepo().putDocs(DEVICES, Array.from({ length: 500 }, (_, index) => {
      const id = `retired-fixture-${index}`;
      return { id, at, key: KITCHEN, data: { ...device, id, enrolledAt: at, revoked: true } };
    }));
    vi.setSystemTime(OPEN_AT + 60_000);
    expect((await sendHeartbeat(cookie)).status).toBe(200);
    expect(await runWatch({ force: true })).toMatchObject({ opened: 0, resolved: 1 });
    expect((await getIncident(incident.id))?.steps.at(-1)?.deviceOfflineResolution).toBe('heartbeat-restored');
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

    const failure = failKvRead('hours');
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
    failKvRead('hours');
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
    failKvRead('hours');

    expect(await runWatch({ force: true })).toMatchObject({ hoursUnavailable: true, resolved: 1, escalated: 0 });
    const closed = await getIncident(incident.id);
    expect(closed).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    const evidence = { deviceOfflineResolution: source === 'heartbeat' ? 'heartbeat-restored' : 'inactive-kitchen' };
    expect(closed?.steps.at(-1)).toMatchObject({ kind: 'resolved', ...evidence });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
