import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as cronWatch } from '../app/api/foodhub/cron/watch/route';
import { POST as incidentAction } from '../app/api/foodhub/incidents/route';
import { PATCH as patchProfile } from '../app/api/foodhub/auth/me/route';
import { GET as callStatus } from '../app/api/foodhub/messages/call-status/route';
import { GET as messages } from '../app/api/foodhub/messages/route';
import { POST as heartbeat } from '../app/api/foodhub/screens/heartbeat/route';
import { POST as saveTeamMember } from '../app/api/foodhub/users/route';
import { GET as watchSettingsRead, PUT as watchSettingsWrite } from '../app/api/foodhub/watch/settings/route';
import type { Actor } from '../lib/foodhub/activity';
import { hashPassword, sessionCookieFor } from '../lib/foodhub/auth';
import { saveLocation } from '../lib/foodhub/catalog';
import { allDayWeek, emptyWeek, saveHours } from '../lib/foodhub/hours';
import { enrollDevice, heartbeat as tabletHeartbeat } from '../lib/foodhub/identity/devices';
import type { OutboxEntry } from '../lib/foodhub/notify';
import type { CallStatus } from '../lib/foodhub/notify/call-status';
import { getRepo, type Doc } from '../lib/foodhub/repo';
import { addScreen, getScreen, SCREENS, updateScreen, type Heartbeat, type ScreenPlatform } from '../lib/foodhub/screens';
import { INCIDENTS, actOnIncident, getIncident, listIncidents, runWatch, saveWatchSettings, type WatchReport } from '../lib/foodhub/watch/engine';
import { WATCH_BACKGROUND_COMPLETION_KEY, type Incident } from '../lib/foodhub/watch/types';

const BASE = 'https://hub.example.test/api/foodhub';
const RELAY_TOKEN = 'test-relay-token-for-alert-delivery';
const CRON_TOKEN = 'test-cron-token-for-alert-delivery';
const OWNER_PASSWORD = 'test-owner-alert-delivery-password';
const OWNER: Actor = { username: 'owner', name: 'Test owner', source: 'dashboard' };
const KITCHEN = 'NDG_6284';
const KITCHEN_PHONE = '+15145550123';
const SHARED_PHONE = '+15145550124';
const TWILIO_FROM = '+15145550125';
const TWILIO_ACCOUNT = `AC${'1'.repeat(32)}`;
const TWILIO_TOKEN = 'test-twilio-alert-delivery-token';
const TWILIO_BASE = 'https://twilio.example.test';
const CALLS = `${TWILIO_BASE}/2010-04-01/Accounts/${TWILIO_ACCOUNT}/Calls`;
const CALL_SID = `CA${'2'.repeat(32)}`;
const TWILIO_AUTH = `Basic ${Buffer.from(`${TWILIO_ACCOUNT}:${TWILIO_TOKEN}`).toString('base64')}`;
const START = Date.parse('2026-11-26T17:00:00Z');
const fetchMock = vi.fn<typeof fetch>();

function advanceTo(minute: number) {
  vi.setSystemTime(START + minute * 60_000);
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function relayRequest(screen: Heartbeat['screens'][number], token = RELAY_TOKEN) {
  return heartbeat(new Request(`${BASE}/screens/heartbeat`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ version: 'test-relay-v2', screens: [screen] }),
  }));
}

async function reportScreen(id: string, platform: ScreenPlatform, waiting: number) {
  const response = await relayRequest(platform === 'doordash'
    ? { id, state: 'ok', mode: 'android', waiting }
    : { id, state: 'ok', title: waiting ? `(${waiting}) Orders` : 'Orders' });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ ok: true, unknown: [], commands: [] });
}

function cronRequest(token = CRON_TOKEN) {
  return cronWatch(new NextRequest(`${BASE}/cron/watch`, { headers: { authorization: `Bearer ${token}` } }));
}

async function runCron(): Promise<WatchReport> {
  const response = await cronRequest();
  expect(response.status).toBe(200);
  const { report }: { report: WatchReport } = await response.json();
  expect(report).toMatchObject({ trigger: 'cron', ran: true });
  return report;
}

function ownerRequest(path: string) {
  return new Request(`${BASE}/${path}`, {
    headers: { authorization: `Basic ${Buffer.from(`owner:${OWNER_PASSWORD}`).toString('base64')}` },
  });
}

async function readOutbox(): Promise<OutboxEntry[]> {
  const response = await messages(ownerRequest('messages'), undefined);
  expect(response.status).toBe(200);
  return (await response.json()).messages;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  advanceTo(0);
  const env = {
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_TIMEZONE: 'America/Toronto', LIVE_CONNECTORS_GLOBAL_ENABLED: 'false',
    FOODHUB_CLOVER_WEBSITE_ORDERS: 'off', FOODHUB_MEV_CLOVER_REGISTER: 'off', TGTG_IMAP_HOST: '',
    FOODHUB_SCREENS_VIEW_HOSTS: 'relay.example.test', FOODHUB_SCREENS_AGENT_TOKEN: RELAY_TOKEN,
    CRON_SECRET: CRON_TOKEN, DASHBOARD_PASSWORD: OWNER_PASSWORD,
    TWILIO_ACCOUNT_SID: TWILIO_ACCOUNT, TWILIO_AUTH_TOKEN: TWILIO_TOKEN, TWILIO_FROM, TWILIO_BASE_URL: TWILIO_BASE,
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.stubGlobal('__foodhubMem', undefined);
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error('Unexpected external fetch in relay alert test'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Screen relay alerts without a console open', () => {
  const scenarios = (['doordash', 'ubereats', 'skip'] as const).flatMap((platform) => [
    { platform, kind: 'screen_waiting', detectedAt: 2 },
    { platform, kind: 'screen_down', detectedAt: 6 },
  ]);

  const offlineScreen = { platform: 'skip' as const, kind: 'screen_down', detectedAt: 6 };

  async function prepareZeroMinuteScreenCall() {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 0, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Test platform screen', platform: 'skip', locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    await reportScreen(screen.id, 'skip', 0);
    advanceTo(6);
    return screen.id;
  }

  it('leaves disabled Watchtower and its prior markers untouched when the settings read fails', async () => {
    await prepareZeroMinuteScreenCall();
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await saveWatchSettings({ enabled: false, screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const prior = { at: new Date(START).toISOString(), trigger: 'timer' };
    await repo.setKv('watch:last', prior);
    await repo.setKv(WATCH_BACKGROUND_COMPLETION_KEY, prior);

    const getKv = repo.getKv.bind(repo);
    const read = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
      if (key === 'watch:settings') throw new Error('Synthetic settings read failure');
      return getKv(key);
    });
    try {
      expect((await cronRequest()).status).toBe(500);
      advanceTo(8);
      await expect(runWatch({ trigger: 'timer' })).rejects.toThrow('Synthetic settings read failure');
    } finally {
      read.mockRestore();
    }
    expect(await getKv('watch:last')).toEqual(prior);
    expect(await getKv(WATCH_BACKGROUND_COMPLETION_KEY)).toEqual(prior);
    expect(await getKv('watch:settings')).toMatchObject({ enabled: false, screenAlertPhone: SHARED_PHONE });
    expect(await listIncidents()).toEqual([]);
    expect(await readOutbox()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns unavailable without displaying defaults or overwriting saved settings on read failure', async () => {
    await saveWatchSettings({ enabled: false, screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const getKv = repo.getKv.bind(repo);
    const persisted = await getKv('watch:settings');
    const read = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
      if (key === 'watch:settings') throw new Error('Synthetic settings read failure');
      return getKv(key);
    });
    const request = ownerRequest('watch/settings');
    try {
      for (const response of [await watchSettingsRead(request, undefined), await watchSettingsWrite(new Request(request, {
        method: 'PUT', body: JSON.stringify({ settings: { smsAfterMin: 4 } }),
      }), undefined)]) {
        expect(response.status).toBe(503);
        expect(await response.json()).not.toHaveProperty('settings');
      }
    } finally {
      read.mockRestore();
    }
    expect(await getKv('watch:settings')).toEqual(persisted);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('continues to use defaults when no settings have ever been saved', async () => {
    const repo = getRepo();
    expect(await repo.getKv('watch:settings')).toBeNull();
    const request = ownerRequest('watch/settings');
    const read = await watchSettingsRead(request, undefined);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({ settings: { enabled: true, smsAfterMin: 2, screenAlertPhone: null } });

    expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
    expect(await repo.getKv(WATCH_BACKGROUND_COMPLETION_KEY)).toMatchObject({ trigger: 'cron' });
    const saved = await watchSettingsWrite(new Request(request, {
      method: 'PUT', body: JSON.stringify({ settings: { smsAfterMin: 4 } }),
    }), undefined);
    expect(saved.status).toBe(200);
    expect(await repo.getKv('watch:settings')).toMatchObject({ enabled: true, smsAfterMin: 4, screenAlertPhone: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['clock moves past closing', 'saved hours change', 'saved hours become unreadable'] as const)(
    'keeps the first call receipt and defers further notifications when %s during the call',
    async (change) => {
      await prepareZeroMinuteScreenCall();
      const hours = { locations: { [KITCHEN]: { ...emptyWeek(), thursday: [{ open: '11:00', close: '12:07' }] } }, brands: {}, holidays: [] };
      await saveHours(hours);
      const repo = getRepo();
      await repo.saveUser({ username: 'manager', name: 'On-duty manager', role: 'manager', locations: [KITCHEN], active: true, phone: KITCHEN_PHONE });
      const getKv = repo.getKv.bind(repo);
      let hoursUnavailable = false;
      const read = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
        if (hoursUnavailable && key === 'hours') throw new Error('Synthetic unavailable opening hours');
        return getKv(key);
      });
      fetchMock.mockImplementationOnce(async () => {
        if (change === 'clock moves past closing') advanceTo(8);
        if (change === 'saved hours change') await saveHours({ ...hours, locations: { [KITCHEN]: emptyWeek() } });
        if (change === 'saved hours become unreadable') hoursUnavailable = true;
        return Response.json({ sid: CALL_SID }, { status: 201 });
      });
      try {
        expect(await runCron()).toMatchObject({ opened: 1 });
        expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
        const [incident] = await listIncidents({ status: ['open'] });
        expect(incident?.steps).toContainEqual(expect.objectContaining({ kind: 'call', ok: true }));
        expect(await readOutbox()).toEqual([expect.objectContaining({ incidentId: incident.id, channel: 'call', ref: CALL_SID })]);
        expect(await repo.getKv(`watch:first-screen-call:${incident.id}`)).toMatchObject({ destinationFingerprint: expect.any(String) });
        expect(await repo.getKv(`watch:screen-stage:${incident.id}:1`)).toBeNull();
      } finally {
        read.mockRestore();
      }
    },
  );

  it('does not redial a zero-minute screen call after interruption saving its incident', async () => {
    await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    const repo = getRepo();
    const replaceDoc = repo.replaceDocIfRevision.bind(repo);
    const save = vi.spyOn(repo, 'replaceDocIfRevision').mockImplementation(async (collection, doc, expected) => {
      if (collection === INCIDENTS && (doc.data as Incident).steps.some((step) => step.kind === 'call')) {
        throw new Error('Synthetic interruption persisting the incident after its call');
      }
      return replaceDoc(collection, doc, expected);
    });
    try {
      expect((await cronRequest()).status).toBe(500);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      save.mockRestore();
    }

    advanceTo(7);
    await runCron();
    const evidence = (await readOutbox()).filter((entry) => entry.channel === 'call');
    expect(evidence.map((entry) => entry.incidentId)).toEqual([evidence[0]?.incidentId]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await listIncidents({ status: ['open'] })).toHaveLength(1);
  });

  it('does not redial a zero-minute screen call during an overlapping Watchtower tick', async () => {
    await prepareZeroMinuteScreenCall();
    const whenFirstCallStarts = gate();
    const letFirstCallFinish = gate();
    fetchMock.mockImplementationOnce(async () => {
      whenFirstCallStarts.resolve();
      await letFirstCallFinish.promise;
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    }).mockResolvedValueOnce(Response.json({ sid: `CA${'3'.repeat(32)}`, status: 'queued' }, { status: 201 }));
    const firstTick = runWatch({ trigger: 'timer' });
    try {
      await whenFirstCallStarts.promise;
      expect(await runWatch({ trigger: 'manual', force: true, now: Date.now() + 59_000 })).toMatchObject({ ran: false });
      advanceTo(7);
      await runWatch({ trigger: 'manual', force: true });
    } finally {
      letFirstCallFinish.resolve();
      await firstTick;
    }

    const evidence = (await readOutbox()).filter((entry) => entry.channel === 'call');
    expect(evidence.map((entry) => entry.incidentId)).toEqual([evidence[0]?.incidentId]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await listIncidents({ status: ['open'] })).toHaveLength(1);
  });

  it.each(['shared line', 'kitchen fallback'] as const)('keeps the committed %s from ringing again on later role calls', async (scenario) => {
    await prepareZeroMinuteScreenCall();
    const fallback = scenario === 'kitchen fallback';
    const firstPhone = fallback ? KITCHEN_PHONE : SHARED_PHONE;
    const duplicate = fallback ? '514.555.0123' : '(514) 555-0124';
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    const supportPhone = '+15145550128';
    const repo = getRepo();
    if (fallback) await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await saveWatchSettings({ screenAlertPhone: fallback ? null : SHARED_PHONE, callAfterMin: 1, ownerAfterMin: 2, supportPhones: [firstPhone, supportPhone] }, OWNER);
    for (const [username, role, phone] of [
      ['manager-overlap', 'manager', duplicate], ['manager-new', 'manager', managerPhone],
      ['owner-overlap', 'owner', duplicate], ['owner-new', 'owner', ownerPhone],
    ] as const) {
      await repo.saveUser({ username, name: username, role, locations: [KITCHEN], phone, active: true, prefs: { alertSms: false } });
    }

    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (!path.endsWith('Calls.json')) return Response.json({ sid: 'SMsimulated' }, { status: 201 });
      calls.push(new URLSearchParams(String(init?.body)).get('To')!);
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident.level).toBe(1);
    expect(incident.screenFirstCallPending).toBeUndefined();
    expect(calls).toEqual([firstPhone]);

    // Later ticks must remember the dispatched line, even if the current configured line has since changed.
    await saveWatchSettings({ screenAlertPhone: managerPhone }, OWNER);
    advanceTo(7);
    await runCron();
    expect((await getIncident(incident.id))?.level).toBe(2);
    expect(calls).toEqual([firstPhone, managerPhone]);
    advanceTo(8);
    await runCron();
    expect((await getIncident(incident.id))?.level).toBe(3);
    expect(calls).toEqual([firstPhone, managerPhone, ownerPhone, supportPhone]);
    const voice = (await readOutbox()).filter(({ channel }) => channel === 'call');
    expect(voice.map(({ incidentId }) => incidentId)).toEqual(Array(4).fill(incident.id));
    expect(voice.filter(({ purpose }) => purpose === (fallback ? 'alert_kitchen' : 'alert_shared_screen'))).toHaveLength(1);
  });

  it.each([
    { result: 'a definite provider refusal', httpStatus: 400, legacy: false, allowLaterAttempt: true },
    { result: 'only a legacy reservation without a destination', httpStatus: 201, legacy: true, allowLaterAttempt: true },
    { result: 'an ambiguous provider refusal', httpStatus: 503, legacy: false, allowLaterAttempt: false },
  ])('only suppresses the repeat when a first destination may have been dialed after $result', async ({ httpStatus, legacy, allowLaterAttempt }) => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 10 }, OWNER);
    const repo = getRepo();
    await repo.saveUser({ username: 'first-number-manager', name: 'First number manager', role: 'manager',
      locations: [KITCHEN], phone: '(514) 555-0124', active: true, prefs: { alertSms: false } });
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      expect(new URL(String(input)).pathname).toMatch(/Calls\.json$/);
      calls.push(new URLSearchParams(String(init?.body)).get('To')!);
      const first = calls.length === 1;
      return first && httpStatus !== 201
        ? Response.json({ message: 'Synthetic provider result' }, { status: httpStatus })
        : Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident.level).toBe(1);
    if (legacy) {
      // A previous release recorded the first claim without either destination receipt.
      await repo.setKv(`watch:first-screen-call:${incident.id}`, { at: new Date().toISOString() });
      const fingerprint = createHash('sha256').update(SHARED_PHONE).digest('hex');
      await repo.releaseKv(`watch:screen-voice:${incident.id}:${fingerprint}`);
    }
    advanceTo(7);
    await runCron();
    expect((await getIncident(incident.id))?.level).toBe(2);
    expect(calls).toEqual(allowLaterAttempt ? [SHARED_PHONE, SHARED_PHONE] : [SHARED_PHONE]);
  });

  it('does not repeat a committed manager call when its number becomes the first line later', async () => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ screenAlertPhone: null, callAfterMin: 1, ownerAfterMin: 2 }, OWNER);
    const repo = getRepo();
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    for (const [username, role, phone] of [['manager-first', 'manager', managerPhone], ['owner-later', 'owner', ownerPhone]] as const) {
      await repo.saveUser({ username, name: username, role, locations: [KITCHEN], phone, active: true, prefs: { alertSms: false } });
    }
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      expect(new URL(String(input)).pathname).toMatch(/Calls\.json$/);
      calls.push(new URLSearchParams(String(init?.body)).get('To')!);
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident).toMatchObject({ level: 1, screenFirstCallPending: true });
    expect(calls).toEqual([]);
    advanceTo(7);
    await runCron();
    expect((await getIncident(incident.id))?.level).toBe(2);
    expect(calls).toEqual([managerPhone]);

    await saveWatchSettings({ screenAlertPhone: '(514) 555-0126' }, OWNER);
    advanceTo(8);
    await runCron();
    const later = await getIncident(incident.id);
    expect(later?.level).toBe(3);
    expect(later?.screenFirstCallPending).toBeUndefined();
    expect(calls).toEqual([managerPhone, ownerPhone]);
    const voice = (await readOutbox()).filter(({ channel }) => channel === 'call');
    expect(voice.every(({ incidentId }) => incidentId === incident.id)).toBe(true);
    expect(voice.map(({ purpose }) => purpose).sort()).toEqual(['alert', 'alert_owner']);
  });

  it.each([true, false].flatMap((samePass) => [
    { samePass, httpStatus: 201, retrySupport: false },
    { samePass, httpStatus: 503, retrySupport: false },
    { samePass, httpStatus: 400, retrySupport: true },
  ]))('checks whether support can call the manager’s number after HTTP $httpStatus (same pass: $samePass)', async ({ samePass, httpStatus, retrySupport }) => {
    await prepareZeroMinuteScreenCall();
    const managerPhone = '+15145550126';
    const otherSupportPhone = '+15145550127';
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 2, supportPhones: [managerPhone, otherSupportPhone] }, OWNER);
    const repo = getRepo();
    await repo.saveUser({ username: 'first-manager', name: 'Manager', role: 'manager', locations: [KITCHEN],
      phone: '514.555.0126', active: true, prefs: { alertSms: false } });
    await repo.saveUser({ username: 'second-manager', name: 'Second manager', role: 'manager', locations: [KITCHEN],
      phone: managerPhone, active: true, prefs: { alertSms: false } });
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      if (!new URL(String(input)).pathname.endsWith('/Calls.json')) return Response.json({ sid: 'SMsimulated' }, { status: 201 });
      const to = new URLSearchParams(String(init?.body)).get('To')!;
      const firstManagerAttempt = to === managerPhone && !calls.includes(to);
      calls.push(to);
      return firstManagerAttempt && httpStatus !== 201
        ? Response.json({ message: 'Synthetic provider result' }, { status: httpStatus })
        : Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident).toMatchObject({ level: 1, locationCode: KITCHEN });
    expect(calls).toEqual([SHARED_PHONE]);
    if (!samePass) {
      advanceTo(7);
      await runCron();
      expect((await getIncident(incident.id))?.level).toBe(2);
      expect(calls).toEqual([SHARED_PHONE, managerPhone]);
    }
    advanceTo(8);
    await runCron();
    expect((await getIncident(incident.id))?.level).toBe(3);
    const expectedCalls = [SHARED_PHONE, managerPhone, ...(retrySupport ? [managerPhone] : []), otherSupportPhone];
    expect(calls).toEqual(expectedCalls);
    const voice = (await readOutbox()).filter(({ channel }) => channel === 'call');
    expect(voice.map(({ incidentId }) => incidentId)).toEqual(expectedCalls.map(() => incident.id));
    const manager = voice.filter(({ purpose }) => purpose === 'alert');
    expect(manager).toHaveLength(1);
    expect(manager[0].ok).toBe(httpStatus === 201);
    expect(manager[0].uncertain).toBe(httpStatus === 503 ? true : undefined);
    const support = voice.filter(({ purpose }) => purpose === 'alert_support');
    expect(support.map(({ ok }) => ok)).toEqual(retrySupport ? [true, true] : [true]);

    advanceTo(9);
    await runCron();
    expect(calls).toEqual(expectedCalls);
  });

  it.each(['sms', 'call'] as const)('refreshes screen support %s recipients after the previous role sends', async (channel) => {
    await prepareZeroMinuteScreenCall();
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    const oldSupport = '+15145550128';
    const newSupport = '+15145550129';
    const retainedSupport = '+15145550130';
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 2, supportPhones: [oldSupport, retainedSupport] }, OWNER);
    const repo = getRepo();
    await repo.saveUser({ username: 'manager-support-refresh', name: 'Manager', phone: managerPhone,
      role: 'manager', locations: [KITCHEN], active: true });
    await repo.saveUser({ username: 'owner-support-refresh', name: 'Owner', phone: ownerPhone,
      role: 'owner', locations: [KITCHEN], active: true, prefs: { alertSms: false } });
    const previousSend = gate();
    const finishPreviousSend = gate();
    const sent: string[] = [];
    const earlierRecipient = channel === 'sms' ? managerPhone : ownerPhone;
    fetchMock.mockImplementation(async (input, init) => {
      const call = String(input) === `${CALLS}.json`;
      const to = new URLSearchParams(String(init?.body)).get('To')!;
      if ((call ? 'call' : 'sms') === channel) {
        sent.push(to);
        if (to === earlierRecipient) {
          previousSend.resolve();
          await finishPreviousSend.promise;
        }
      }
      return Response.json({ sid: call ? CALL_SID : `SM${'3'.repeat(32)}` }, { status: 201 });
    });
    if (channel === 'call') {
      await runCron();
      advanceTo(7);
      await runCron();
      expect(sent).toEqual([SHARED_PHONE, managerPhone]);
      sent.length = 0;
      advanceTo(8);
    }

    const pending = runCron();
    try {
      await Promise.race([previousSend.promise, pending.then(() => { throw new Error('Expected the preceding recipient to be in flight'); })]);
      expect(sent).toEqual([earlierRecipient]);
      await saveWatchSettings({ supportPhones: ['514.555.0129', retainedSupport] }, OWNER);
    } finally {
      finishPreviousSend.resolve();
      await pending;
    }

    expect(sent).toEqual([earlierRecipient, newSupport, retainedSupport]);
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident).toMatchObject({ level: channel === 'sms' ? 1 : 3, locationCode: KITCHEN });
    const supportReceipts = (await readOutbox()).filter((receipt) => receipt.channel === channel && receipt.purpose === 'alert_support');
    expect(supportReceipts).toEqual(Array.from({ length: 2 }, () => expect.objectContaining({ incidentId: incident.id, ok: true })));
  });

  it('releases a removed screen support voice reservation and still calls retained support', async () => {
    await prepareZeroMinuteScreenCall();
    const removedSupport = '+15145550128';
    const retainedSupport = '+15145550130';
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 2, supportPhones: [removedSupport, retainedSupport] }, OWNER);
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const call = String(input) === `${CALLS}.json`;
      if (call) calls.push(new URLSearchParams(String(init?.body)).get('To')!);
      return Response.json({ sid: call ? CALL_SID : `SM${'3'.repeat(32)}` }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    await runCron();
    expect(calls).toEqual([SHARED_PHONE]);

    const repo = getRepo();
    const removedKey = `watch:screen-voice:${incident.id}:${createHash('sha256').update(removedSupport).digest('hex')}`;
    const retainedKey = `watch:screen-voice:${incident.id}:${createHash('sha256').update(retainedSupport).digest('hex')}`;
    const claim = repo.claimKv.bind(repo);
    const claimed = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await claim(key, value);
      if (won && key === removedKey) await saveWatchSettings({ supportPhones: [retainedSupport] }, OWNER);
      return won;
    });
    try {
      advanceTo(8);
      await runCron();
      expect(claimed).toHaveBeenCalledWith(removedKey, expect.anything());
    } finally {
      claimed.mockRestore();
    }
    expect(calls).toEqual([SHARED_PHONE, retainedSupport]);
    expect(await repo.getKv(removedKey)).toBeNull();
    expect(await repo.getKv(retainedKey)).toMatchObject({ attempted: true });
    expect(await getIncident(incident.id)).toMatchObject({ level: 3, locationCode: KITCHEN });
  });

  it('skips a screen support SMS removed during an earlier support SMS', async () => {
    await prepareZeroMinuteScreenCall();
    const firstSupport = '+15145550128';
    const removedSupport = '+15145550129';
    const retainedSupport = '+15145550130';
    await saveWatchSettings({ supportPhones: [firstSupport, removedSupport, retainedSupport] }, OWNER);
    const messages: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === `${CALLS}.json`) return Response.json({ sid: CALL_SID }, { status: 201 });
      const to = new URLSearchParams(String(init?.body)).get('To')!;
      messages.push(to);
      if (to === firstSupport) await saveWatchSettings({ supportPhones: [firstSupport, retainedSupport] }, OWNER);
      return Response.json({ sid: `SM${'3'.repeat(32)}` }, { status: 201 });
    });

    await runCron();
    expect(messages).toEqual([firstSupport, retainedSupport]);
  });

  it.each([
    { change: 'the manager moves to another kitchen', role: 'manager', patch: { locations: ['SECOND_TEST_KITCHEN'] }, stillEligible: false },
    { change: 'the manager leaves the role', role: 'manager', patch: { role: 'operator' }, stillEligible: false },
    { change: 'the owner replaces their phone', role: 'owner', patch: { phone: '+15145550129' }, stillEligible: false },
    { change: 'the owner disables calls', role: 'owner', patch: { prefs: { alertCall: false } }, stillEligible: false },
    { change: 'the owner updates their language and keeps the same number', role: 'owner', patch: { phone: '(514) 555-0126', prefs: { lang: 'en' } }, stillEligible: true },
  ] as const)('rechecks the personal voice reservation when $change', async ({ role, patch, stillEligible }) => {
    await prepareZeroMinuteScreenCall();
    await saveLocation({ code: 'SECOND_TEST_KITCHEN', name: 'Second test kitchen', address: '', active: true });
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: role === 'owner' ? 2 : 30 }, OWNER);
    const repo = getRepo();
    const editedPhone = '+15145550126';
    const retainedPhone = '+15145550127';
    const managerPhone = '+15145550128';
    const user = { role, locations: [KITCHEN], active: true, prefs: { alertSms: false } };
    const edited = await repo.saveUser({ ...user, username: 'voice-a', name: 'Edited recipient', phone: editedPhone });
    await repo.saveUser({ ...user, username: 'voice-b', name: 'Retained recipient', phone: retainedPhone });
    if (role === 'owner') {
      await repo.saveUser({ ...user, username: 'voice-manager', name: 'Manager', role: 'manager', phone: managerPhone });
    }

    const calls: { to: string; speech: string; ref: string }[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      expect(String(input)).toBe(`${CALLS}.json`);
      const form = new URLSearchParams(String(init?.body));
      const ref = `CA${(calls.length + 1).toString(16).padStart(32, '0')}`;
      calls.push({ to: form.get('To')!, speech: form.get('Twiml')!, ref });
      return Response.json({ sid: ref }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    if (role === 'owner') {
      advanceTo(7);
      await runCron();
    }

    const cookie = (await sessionCookieFor(null, 'password')).split(';')[0];
    const voiceKey = (phone: string) => `watch:screen-voice:${incident.id}:${createHash('sha256').update(phone).digest('hex')}`;
    const release = vi.spyOn(repo, 'releaseKvIf');
    const claim = repo.claimKv.bind(repo);
    const claimed = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await claim(key, value);
      if (won && key === voiceKey(editedPhone)) {
        const result = await saveTeamMember(new Request(`${BASE}/users`, {
          method: 'POST', headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ username: edited.username, ...patch }),
        }), undefined);
        expect(result.status).toBe(200);
      }
      return won;
    });
    try {
      advanceTo(role === 'owner' ? 8 : 7);
      await runCron();
      expect(claimed).toHaveBeenCalledWith(voiceKey(editedPhone), expect.anything());
      if (!stillEligible) {
        const [, reservation] = claimed.mock.calls.find(([key]) => key === voiceKey(editedPhone))!;
        expect(release).toHaveBeenCalledExactlyOnceWith(voiceKey(editedPhone), reservation);
      }
    } finally {
      claimed.mockRestore();
      release.mockRestore();
    }

    const priorCalls = role === 'owner' ? [SHARED_PHONE, managerPhone] : [SHARED_PHONE];
    expect(calls.map(({ to }) => to)).toEqual([...priorCalls, ...(stillEligible ? [editedPhone] : []), retainedPhone]);
    if (stillEligible) {
      expect(calls.find(({ to }) => to === editedPhone)?.speech).toContain('language="en-US"');
      expect(await repo.getKv(voiceKey(editedPhone))).toMatchObject({ attempted: true });
    } else {
      expect(await repo.getKv(voiceKey(editedPhone))).toBeNull();
    }
    expect(await repo.getKv(voiceKey(retainedPhone))).toMatchObject({ attempted: true });
    expect(calls.at(-1)?.speech).toContain('Test kitchen');
    const receipts = (await readOutbox()).filter(({ channel }) => channel === 'call');
    expect(receipts).toHaveLength(calls.length);
    expect(receipts.every(({ incidentId }) => incidentId === incident.id)).toBe(true);
    expect(receipts).toContainEqual(expect.objectContaining({ ref: calls.at(-1)?.ref, purpose: role === 'owner' ? 'alert_owner' : 'alert' }));
    expect(await getIncident(incident.id)).toMatchObject({ level: role === 'owner' ? 3 : 2, locationCode: KITCHEN });
    const sent = calls.length;
    advanceTo(9);
    await runCron();
    expect(calls).toHaveLength(sent);
  });

  it('retries the manager stage when the post-reservation profile read fails before the first request', async () => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 30 }, OWNER);
    const repo = getRepo();
    const phone = '+15145550126';
    await repo.saveUser({ username: 'manager-voice-retry', name: 'Manager', role: 'manager',
      locations: [KITCHEN], phone, active: true, prefs: { alertSms: false } });
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      expect(String(input)).toBe(`${CALLS}.json`);
      calls.push(new URLSearchParams(String(init?.body)).get('To')!);
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    const voiceKey = `watch:screen-voice:${incident.id}:${createHash('sha256').update(phone).digest('hex')}`;
    const read = vi.spyOn(repo, 'getUser');
    const claim = repo.claimKv.bind(repo);
    const claimed = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await claim(key, value);
      if (won && key === voiceKey) read.mockRejectedValueOnce(new Error('Temporary profile read failure'));
      return won;
    });
    try {
      advanceTo(7);
      await runCron();
    } finally {
      claimed.mockRestore();
      read.mockRestore();
    }
    expect(calls).toEqual([SHARED_PHONE]);
    expect(await repo.getKv(voiceKey)).toBeNull();
    expect(await repo.getKv(`watch:screen-stage:${incident.id}:2`)).toBeNull();
    expect(await getIncident(incident.id)).toMatchObject({ level: 1, locationCode: KITCHEN });

    advanceTo(8);
    await runCron();
    expect(calls).toEqual([SHARED_PHONE, phone]);
    expect(await repo.getKv(voiceKey)).toMatchObject({ attempted: true });
    expect(await getIncident(incident.id)).toMatchObject({ level: 2, locationCode: KITCHEN });
  });

  it('defers the later voice stage until its committed first destination can be read', async () => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 10 }, OWNER);
    const repo = getRepo();
    const managerPhone = '+15145550126';
    await repo.saveUser({ username: 'distinct-manager', name: 'Manager', role: 'manager', locations: [KITCHEN],
      phone: managerPhone, active: true, prefs: { alertSms: false } });
    fetchMock.mockImplementation(async (input) => {
      expect(new URL(String(input)).pathname).toMatch(/Calls\.json$/);
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    const getKv = repo.getKv.bind(repo);
    const read = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
      if (key === `watch:first-screen-call:${incident.id}`) throw new Error('Synthetic ledger read failure');
      return getKv(key);
    });
    try {
      advanceTo(7);
      await runCron();
      expect((await getIncident(incident.id))?.level).toBe(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await repo.getKv(`watch:screen-stage:${incident.id}:2`)).toBeNull();
    } finally {
      read.mockRestore();
    }
    advanceTo(8);
    await runCron();
    expect((await getIncident(incident.id))?.level).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URLSearchParams(String(fetchMock.mock.calls[1][1]?.body)).get('To')).toBe(managerPhone);
  });

  it('retains the same configured line separately for independent screens at two kitchens', async () => {
    await prepareZeroMinuteScreenCall();
    const otherKitchen = 'QA_SECOND_WATCH_KITCHEN';
    advanceTo(0);
    await saveLocation({ code: otherKitchen, name: 'Second test kitchen', address: '', active: true });
    await saveHours({ locations: { [KITCHEN]: allDayWeek(), [otherKitchen]: allDayWeek() }, brands: {}, holidays: [] });
    const screen = await addScreen({ name: 'Second screen', platform: 'skip', locationCode: otherKitchen, viewUrl: 'https://relay.example.test/s02/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    await reportScreen(screen.id, 'skip', 0);
    advanceTo(6);
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      expect(new URL(String(input)).pathname).toMatch(/Calls\.json$/);
      calls.push(new URLSearchParams(String(init?.body)).get('To')!);
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const incidents = await listIncidents({ status: ['open'] });
    const voice = (await readOutbox()).filter(({ channel }) => channel === 'call');
    expect(incidents.map(({ locationCode }) => locationCode).sort()).toEqual([KITCHEN, otherKitchen].sort());
    expect(voice.map(({ incidentId }) => incidentId).sort()).toEqual(incidents.map(({ id }) => id).sort());
    expect(calls).toEqual([SHARED_PHONE, SHARED_PHONE]);
  });

  it('calls the owner who opted into urgent voice and opted out of SMS', async () => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 2 }, OWNER);
    const managerPhone = '+15145550126';
    const callOnlyPhone = '+15145550127';
    const smsOnlyPhone = '+15145550128';
    const offDutyPhone = '+15145550129';
    const otherKitchenPhone = '+15145550130';
    const repo = getRepo();
    await repo.saveUser({ username: 'manager', name: 'Manager', role: 'manager', locations: [KITCHEN], active: true, phone: managerPhone });
    await repo.saveUser({ username: 'voice-owner', name: 'Voice only owner', role: 'owner', locations: [KITCHEN], active: true,
      phone: callOnlyPhone, prefs: { onDuty: true, alertSms: false, alertCall: true } });
    await repo.saveUser({ username: 'sms-owner', name: 'SMS only owner', role: 'owner', locations: [KITCHEN], active: true,
      phone: smsOnlyPhone, prefs: { onDuty: true, alertSms: true, alertCall: false } });
    await repo.saveUser({ username: 'off-duty-owner', name: 'Off duty owner', role: 'owner', locations: [KITCHEN], active: true,
      phone: offDutyPhone, prefs: { onDuty: false, alertSms: true, alertCall: true } });
    await repo.saveUser({ username: 'other-kitchen-owner', name: 'Other kitchen owner', role: 'owner', locations: ['OTHER_KITCHEN'], active: true,
      phone: otherKitchenPhone, prefs: { onDuty: true, alertSms: true, alertCall: true } });
    const sent: { channel: 'call' | 'sms'; to: string | null }[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(TWILIO_BASE);
      expect(url.pathname).toMatch(/\/(Calls|Messages)\.json$/);
      const channel = url.pathname.endsWith('Calls.json') ? 'call' : 'sms';
      sent.push({ channel, to: new URLSearchParams(String(init?.body)).get('To') });
      return Response.json({ sid: channel === 'call' ? CALL_SID : 'SMsimulated' }, { status: 201 });
    });

    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    await runCron();
    expect(sent).toContainEqual({ channel: 'call', to: managerPhone });
    expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
    const mark = sent.length;
    advanceTo(8);
    await runCron();
    const ownerLevel = (await getIncident(incident.id))?.level;
    const ownerMessages = (await readOutbox()).filter((entry) => entry.incidentId === incident.id && entry.purpose === 'alert_owner');
    advanceTo(9);
    await runCron();
    const observed = { messages: sent.slice(mark).sort((a, b) => a.channel.localeCompare(b.channel)), ownerLevel,
      outbox: ownerMessages.map((entry) => entry.channel).sort() };
    expect(observed).toEqual({ messages: [{ channel: 'call', to: callOnlyPhone }, { channel: 'sms', to: smsOnlyPhone }], ownerLevel: 3,
      outbox: ['call', 'sms'] });
  });

  it.each([
    { scenario: 'a changed line matches the manager', nextLine: KITCHEN_PHONE, managerPhone: KITCHEN_PHONE, recipient: KITCHEN_PHONE },
    { scenario: 'the same destination has different formatting', nextLine: '514.555.0124', managerPhone: '(514) 555-0124', recipient: null },
    { scenario: 'a changed line leaves the original number with the manager', nextLine: KITCHEN_PHONE, managerPhone: SHARED_PHONE, recipient: null },
    { scenario: 'the first provider outcome was uncertain', nextLine: KITCHEN_PHONE, managerPhone: KITCHEN_PHONE, recipient: KITCHEN_PHONE, uncertain: true },
    { scenario: 'the historical claim has no destination', nextLine: KITCHEN_PHONE, managerPhone: KITCHEN_PHONE, recipient: KITCHEN_PHONE, legacy: true },
    { scenario: 'the claim receipt is briefly inaccessible', nextLine: KITCHEN_PHONE, managerPhone: KITCHEN_PHONE, recipient: KITCHEN_PHONE, readError: true },
  ])('uses the recorded first-call destination when $scenario', async ({ nextLine, managerPhone, recipient, uncertain, legacy, readError }) => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ screenAlertPhone: null, callAfterMin: 2, ownerAfterMin: 3 }, OWNER);
    const repo = getRepo();
    await repo.saveUser({ username: 'manager', name: 'On duty manager', role: 'manager', locations: [KITCHEN], phone: managerPhone, active: true, prefs: { alertSms: false } });
    const destinations: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(TWILIO_BASE);
      expect(url.pathname).toMatch(/Calls\.json$/);
      destinations.push(new URLSearchParams(String(init?.body)).get('To') ?? '');
      const sid = uncertain && destinations.length === 1 ? undefined : `CA${destinations.length.toString(16).padStart(32, '0')}`;
      return Response.json({ sid, status: 'queued' }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident).toMatchObject({ level: 1, screenFirstCallPending: true });

    advanceTo(7);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const replaceDoc = repo.replaceDocIfRevision.bind(repo);
    const save = vi.spyOn(repo, 'replaceDocIfRevision').mockImplementation(async (collection, doc, expected) => {
      if (collection === INCIDENTS && doc.id === incident.id && (doc.data as Incident).steps.some((entry) => entry.kind === 'call')) {
        throw new Error('Synthetic crash before saving the first-call outcome to the incident');
      }
      return replaceDoc(collection, doc, expected);
    });
    try {
      expect((await cronRequest()).status).toBe(500);
    } finally {
      save.mockRestore();
    }
    expect(destinations).toEqual([SHARED_PHONE]);
    expect(await getIncident(incident.id)).toMatchObject({ level: 1, screenFirstCallPending: true });
    const firstCallKey = `watch:first-screen-call:${incident.id}`;
    const receipt = await repo.getKv(firstCallKey);
    expect(receipt).toMatchObject({ destinationFingerprint: expect.stringMatching(/^[\da-f]{64}$/) });
    expect(JSON.stringify(receipt)).not.toContain(SHARED_PHONE);
    if (legacy) await repo.setKv(firstCallKey, { at: new Date().toISOString() });

    advanceTo(8);
    await saveWatchSettings({ screenAlertPhone: nextLine }, OWNER);
    if (readError) {
      const getKv = repo.getKv.bind(repo);
      const read = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
        if (key === firstCallKey) throw new Error('Synthetic first-call receipt lookup failure');
        return getKv(key);
      });
      try {
        await runCron();
        expect(destinations).toEqual([SHARED_PHONE]);
        expect(await getIncident(incident.id)).toMatchObject({ level: 1, screenFirstCallPending: true });
      } finally {
        read.mockRestore();
      }
      advanceTo(8.5);
    }
    await runCron();
    const outbox = (await readOutbox()).filter((entry) => entry.channel === 'call' && entry.incidentId === incident.id);
    const firstCalls = outbox.filter((entry) => entry.purpose === 'alert_shared_screen');
    expect(firstCalls).toHaveLength(1);
    expect(Boolean(firstCalls[0]?.uncertain)).toBe(Boolean(uncertain));
    expect(outbox.filter((entry) => entry.purpose === 'alert')).toHaveLength(recipient ? 1 : 0);
    expect(destinations).toEqual(recipient ? [SHARED_PHONE, recipient] : [SHARED_PHONE]);
    expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
  });

  it.each([
    { role: 'manager', threshold: 1, priorLevel: 1, phone: '+15145550126', purpose: 'alert' },
    { role: 'owner', threshold: 2, priorLevel: 2, phone: '+15145550127', purpose: 'alert_owner' },
  ] as const)('does not redial the $role when a second process reads the first process pre-call write', async ({ role, threshold, priorLevel, phone, purpose }) => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 2 }, OWNER);
    const repo = getRepo();
    const createdAt = new Date().toISOString();
    await repo.saveUser({ id: 'manager', username: 'manager', name: 'On duty manager', role: 'manager', locations: [KITCHEN], phone: '+15145550126', active: true, createdAt });
    await repo.saveUser({ id: 'owner2', username: 'owner2', name: 'On duty owner', role: 'owner', locations: [KITCHEN], phone: '+15145550127', active: true, createdAt });
    const firstDestinationStarts = gate();
    const letFirstDestinationFinish = gate();
    const calls: string[] = [];
    const sms: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const to = new URLSearchParams(String(init?.body)).get('To') ?? '';
      if (url.pathname.endsWith('Messages.json')) {
        sms.push(to);
        return Response.json({ sid: 'SMsimulated' }, { status: 201 });
      }
      if (url.origin !== TWILIO_BASE || !url.pathname.endsWith('Calls.json')) throw new Error('Unexpected external call');
      calls.push(to);
      if (to === phone && calls.filter((destination) => destination === phone).length === 1) {
        firstDestinationStarts.resolve();
        await letFirstDestinationFinish.promise;
      }
      const sid = `CA${calls.length.toString(16).padStart(32, '0')}`;
      return Response.json({ sid, status: 'queued' }, { status: 201 });
    });
    expect(await runWatch({ trigger: 'timer' })).toMatchObject({ opened: 1, escalated: 1 });
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident.level).toBe(1);
    if (threshold === 2) {
      advanceTo(7);
      expect(await runWatch({ trigger: 'timer' })).toMatchObject({ escalated: 1 });
    }
    advanceTo(6 + threshold);
    const firstTime = new Date().toISOString();
    const firstWorker = runWatch({ trigger: 'timer' });
    try {
      await firstDestinationStarts.promise;
      const persisted = await getIncident(incident.id);
      expect(persisted).toMatchObject({ updatedAt: firstTime, level: priorLevel });
      // A second server process has a different global guard but reads the same incident revisions and KV rows.
      const workerGlobal = globalThis as typeof globalThis & { __takatakWatchRunning?: number };
      workerGlobal.__takatakWatchRunning = 0;
      vi.setSystemTime(Date.now() + 1);
      expect(await runWatch({ trigger: 'manual', force: true })).toMatchObject({ ran: true });
    } finally {
      letFirstDestinationFinish.resolve();
      await firstWorker;
    }
    const evidence = (await readOutbox()).filter((entry) => entry.incidentId === incident.id && entry.channel === 'call' && entry.purpose === purpose);
    const history = (await getIncident(incident.id))?.steps.filter((entry) => entry.kind === 'call' && entry.to?.includes(phone.slice(-4)));
    const report = { role, callsToDestination: calls.filter((destination) => destination === phone).length, outboxCalls: evidence.length, historyCalls: history?.length, ownerMessages: sms.filter((destination) => destination === '+15145550127').length };
    expect(report).toMatchObject({ callsToDestination: 1, outboxCalls: 1, historyCalls: 1, ownerMessages: role === 'owner' ? 1 : 0 });
  });

  it.each(['open', 'acknowledged'] as const)('honors grouping and escalation order when the operator leaves the incident %s', async (status) => {
    await prepareZeroMinuteScreenCall();
    const phone = '+15145550126';
    const secondManagerPhone = '+15145550128';
    const support = '+15145550129';
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 1, supportPhones: [support] }, OWNER);
    const repo = getRepo();
    await repo.saveUser({ username: 'manager', name: 'On duty manager', role: 'manager', locations: [KITCHEN], phone, active: true });
    if (status === 'acknowledged') {
      await repo.saveUser({ username: 'manager-z', name: 'Second manager', role: 'manager', locations: [KITCHEN], phone: secondManagerPhone, active: true });
    }
    await repo.saveUser({ username: 'owner2', name: 'On duty owner', role: 'owner', locations: [KITCHEN], phone, active: true });

    const reachedManager = gate();
    const releaseManager = gate();
    const calls: string[] = [];
    const messages: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(TWILIO_BASE);
      const form = new URLSearchParams(String(init?.body));
      if (url.pathname.endsWith('Messages.json')) {
        messages.push(form.get('Body') ?? '');
        return Response.json({ sid: 'SMsimulated' }, { status: 201 });
      }
      expect(url.pathname).toMatch(/Calls\.json$/);
      const called = form.get('To') ?? '';
      calls.push(called);
      if (called === phone && calls.filter((destination) => destination === phone).length === 1) {
        reachedManager.resolve();
        await releaseManager.promise;
      }
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });

    expect(await runCron()).toMatchObject({ opened: 1, escalated: 1 });
    const [incident] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    const worker = runWatch({ trigger: 'timer' });
    try {
      await reachedManager.promise;
      const workerGlobal = globalThis as typeof globalThis & { __takatakWatchRunning?: number };
      workerGlobal.__takatakWatchRunning = 0;
      vi.setSystemTime(Date.now() + 1);
      expect(await runWatch({ trigger: 'manual', force: true })).toMatchObject({ ran: true, escalated: 0 });
      expect((await getIncident(incident.id))?.level).toBe(1);
      expect(calls).toEqual([SHARED_PHONE, phone]);
      expect(messages.filter((message) => message.includes('min sans réponse'))).toHaveLength(0);
      if (status === 'acknowledged') await actOnIncident(incident.id, 'ack', OWNER);
    } finally {
      releaseManager.resolve();
      await worker;
    }
    const expectedCalls = status === 'open' ? [SHARED_PHONE, phone, support] : [SHARED_PHONE, phone];
    expect(calls).toEqual(expectedCalls);
    expect(messages.filter((message) => message.includes('min sans réponse'))).toHaveLength(status === 'open' ? 1 : 0);
    advanceTo(8);
    await runCron();
    advanceTo(9);
    await runCron();
    expect(await getIncident(incident.id)).toMatchObject({ status, level: status === 'open' ? 3 : 1 });
    expect(calls).toEqual(expectedCalls);
    if (status === 'acknowledged') {
      expect(calls).not.toContain(secondManagerPhone);
      const history = (await getIncident(incident.id))?.steps.filter((step) => step.kind === 'call' && step.to?.includes(phone.slice(-4)));
      expect(history).toHaveLength(1);
      const outbox = (await readOutbox()).filter((entry) => entry.incidentId === incident.id && entry.channel === 'call');
      expect(outbox).toHaveLength(2);
    }
  });

  it.each(['database error', 'abandoned reservation'] as const)('defers later sends on %s and resumes without replaying a claim', async (reason) => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 1 }, OWNER);
    const repo = getRepo();
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    await repo.saveUser({ username: 'manager', name: 'On duty manager', role: 'manager', locations: [KITCHEN], phone: managerPhone, active: true });
    await repo.saveUser({ username: 'owner2', name: 'On duty owner', role: 'owner', locations: [KITCHEN], phone: ownerPhone, active: true });
    const calls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(TWILIO_BASE);
      if (url.pathname.endsWith('Messages.json')) return Response.json({ sid: 'SMsimulated' }, { status: 201 });
      expect(url.pathname).toMatch(/Calls\.json$/);
      calls.push(new URLSearchParams(String(init?.body)).get('To') ?? '');
      return Response.json({ sid: CALL_SID }, { status: 201 });
    });
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    const key = `watch:screen-stage:${incident.id}:2`;
    advanceTo(7);
    if (reason === 'abandoned reservation') expect(await repo.claimKv(key, { startedAt: Date.now() })).toBe(true);
    const claim = repo.claimKv.bind(repo);
    const ruled = vi.spyOn(repo, 'claimKv').mockImplementation(async (name, value) => {
      if (name === key && reason === 'database error') throw new Error('Synthetic database failure');
      return claim(name, value);
    });
    try {
      await runCron();
      expect((await getIncident(incident.id))?.level).toBe(1);
      expect(calls).toEqual([SHARED_PHONE]);
    } finally {
      ruled.mockRestore();
    }
    advanceTo(9);
    await runCron();
    if (reason === 'abandoned reservation') {
      const deferred = await getIncident(incident.id);
      expect(deferred?.level).toBe(2);
      expect(deferred?.steps).toContainEqual(expect.objectContaining({ kind: 'note', message: expect.stringContaining('Stage 3 already reserved') }));
      expect(calls).toEqual([SHARED_PHONE]);
      advanceTo(10);
      await runCron();
    }
    expect((await getIncident(incident.id))?.level).toBe(3);
    expect(calls).toEqual(reason === 'database error' ? [SHARED_PHONE, managerPhone, ownerPhone] : [SHARED_PHONE, ownerPhone]);
  });

  it('does not start a manager call when the operator acknowledged during the reservation response', async () => {
    await prepareZeroMinuteScreenCall();
    await saveWatchSettings({ callAfterMin: 1, ownerAfterMin: 2 }, OWNER);
    const repo = getRepo();
    const managerPhone = '+15145550126';
    await repo.saveUser({ id: 'manager', username: 'manager', name: 'On duty manager', role: 'manager', locations: [KITCHEN], phone: managerPhone, active: true, createdAt: new Date().toISOString() });
    const providerCalls: string[] = [];
    fetchMock.mockImplementation(async (input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('Calls.json')) providerCalls.push(new URLSearchParams(String(init?.body)).get('To') ?? '');
      return Response.json({ sid: pathname.endsWith('Calls.json') ? CALL_SID : 'SMsimulated', status: 'queued' }, { status: 201 });
    });
    await runWatch({ trigger: 'timer' });
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident.level).toBe(1);
    const originalClaim = repo.claimKv.bind(repo);
    const claim = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await originalClaim(key, value);
      if (won && key === `watch:screen-stage:${incident.id}:2`) {
        expect(await actOnIncident(incident.id, 'ack', OWNER)).toMatchObject({ status: 'acknowledged' });
      }
      return won;
    });
    try {
      advanceTo(7);
      await runWatch({ trigger: 'timer' });
    } finally {
      claim.mockRestore();
    }
    expect(await getIncident(incident.id)).toMatchObject({ status: 'acknowledged' });
    expect(providerCalls).not.toContain(managerPhone);
  });

  it.each(['recent', 'exact'] as const)('coordinates the zero-minute call when overlapping ticks both read no incident in the %s query', async (query) => {
    await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    const snapshotRead = gate();
    const releaseSnapshot = gate();
    const repo = getRepo();
    const originalListDocs = repo.listDocs.bind(repo);
    let firstIncidentRead = true;
    const listDocs = vi.spyOn(repo, 'listDocs').mockImplementation(async (collection, filter) => {
      const snapshot = await originalListDocs(collection, filter);
      const targetRead = query === 'exact' ? filter?.keys?.length : filter?.since;
      if (collection === INCIDENTS && firstIncidentRead && targetRead) {
        firstIncidentRead = false;
        snapshotRead.resolve();
        await releaseSnapshot.promise;
      }
      return snapshot;
    });
    const firstTick = runWatch({ trigger: 'timer' });
    try {
      await snapshotRead.promise;
      advanceTo(7);
      await runWatch({ trigger: 'manual', force: true });
    } finally {
      releaseSnapshot.resolve();
      await firstTick;
      listDocs.mockRestore();
    }

    const evidence = (await readOutbox()).filter((entry) => entry.channel === 'call');
    expect(evidence.map((entry) => entry.incidentId)).toEqual([evidence[0]?.incidentId]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await listIncidents({ status: ['open'] })).toHaveLength(1);
  });

  it('defers the zero-minute call when it cannot read the previous incident', async () => {
    await prepareZeroMinuteScreenCall();
    const repo = getRepo();
    const originalListDocs = repo.listDocs.bind(repo);
    const listDocs = vi.spyOn(repo, 'listDocs').mockImplementation(async (collection, filter) => {
      if (collection === INCIDENTS && filter?.keys?.length) throw new Error('Synthetic incident lookup failure');
      return originalListDocs(collection, filter);
    });
    try {
      expect((await cronRequest()).status).toBe(500);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      listDocs.mockRestore();
    }

    advanceTo(7);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('recovers the same incident after the zero-minute allocation response is lost', async () => {
    await prepareZeroMinuteScreenCall();
    const repo = getRepo();
    const originalInsert = repo.insertDocIfAbsent.bind(repo);
    const insert = vi.spyOn(repo, 'insertDocIfAbsent').mockImplementationOnce(async (collection, doc) => {
      await originalInsert(collection, doc);
      throw new Error('Synthetic lost incident allocation response');
    });
    try {
      expect((await cronRequest()).status).toBe(500);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      insert.mockRestore();
    }

    const [allocated] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 1 });
    expect((await readOutbox()).map((entry) => entry.incidentId)).toEqual([allocated.id]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { action: 'ack', status: 'acknowledged' }, { action: 'resolve', status: 'resolved' },
  ] as const)('preserves operator $action and one call-result step when the zero-minute call returns', async ({ action, status }) => {
    const screenId = await prepareZeroMinuteScreenCall();
    const enteredCall = gate();
    const releaseCall = gate();
    fetchMock.mockImplementationOnce(async () => {
      enteredCall.resolve();
      await releaseCall.promise;
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    });
    const running = runWatch({ trigger: 'timer' });
    let incidentId: string;
    try {
      await enteredCall.promise;
      const [active] = await listIncidents({ status: ['open'] });
      incidentId = active.id;
      advanceTo(6.5);
      expect(await actOnIncident(incidentId, action, OWNER)).toMatchObject({ status });
    } finally {
      releaseCall.resolve();
      await running;
    }

    const saved = await getIncident(incidentId);
    expect(saved).toMatchObject({
      status, locationCode: KITCHEN, level: 0, updatedAt: new Date(START + 6.5 * 60_000).toISOString(),
      ...(action === 'ack' ? { ackBy: OWNER.name } : { resolvedBy: OWNER.name }),
    });
    expect(saved?.steps.filter((step) => step.kind === 'call')).toMatchObject([{ kind: 'call', ok: true, message: 'Calling', dispatchId: expect.any(String) }]);
    expect((await readOutbox()).map((entry) => entry.incidentId)).toEqual([incidentId]);
    expect(await running).toMatchObject({ escalated: 1 });
    advanceTo(7);
    if (action === 'resolve') await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still saves another tablet alert when all attempts to append an earlier call result conflict', async () => {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 0, postToChat: false, aiExplain: false }, OWNER);
    const { device: offline } = await enrollDevice({ name: 'A offline tablet', locationCode: KITCHEN }, OWNER);
    const { device: muted } = await enrollDevice({ name: 'B muted tablet', locationCode: KITCHEN }, OWNER);
    advanceTo(6);
    await tabletHeartbeat(muted, { soundOn: false, visible: true });
    fetchMock.mockImplementationOnce(async () => {
      const [first] = await listIncidents({ status: ['open'] });
      expect(first.deviceId).toBe(offline.id);
      await actOnIncident(first.id, 'ack', OWNER);
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    }).mockResolvedValueOnce(Response.json({ sid: `CA${'3'.repeat(32)}`, status: 'queued' }, { status: 201 }));

    const repo = getRepo();
    const originalReplace = repo.replaceDocIfRevision.bind(repo);
    let conflicts = 0;
    const replace = vi.spyOn(repo, 'replaceDocIfRevision').mockImplementation(async (collection, doc, expected) => {
      const incident = doc.data as Incident;
      if (collection === INCIDENTS && incident.deviceId === offline.id && incident.steps.some((step) => step.kind === 'call')) {
        conflicts++;
        return false;
      }
      return originalReplace(collection, doc, expected);
    });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(await runWatch({ trigger: 'timer' })).toMatchObject({ opened: 2, escalated: 2 });
      expect(conflicts).toBe(3);
      expect(warning).toHaveBeenCalledExactlyOnceWith('[foodhub] Watchtower could not save a dispatch result after a concurrent incident update.');
    } finally {
      replace.mockRestore();
      warning.mockRestore();
    }
    const incidents = await listIncidents();
    expect(incidents.find((entry) => entry.deviceId === offline.id)).toMatchObject({ status: 'acknowledged' });
    expect(incidents.find((entry) => entry.deviceId === muted.id)).toMatchObject({
      kind: 'device_muted', level: 1, steps: expect.arrayContaining([expect.objectContaining({ kind: 'call', ok: true })]),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    advanceTo(7);
    await tabletHeartbeat(muted, { soundOn: false, visible: true });
    expect(await runCron()).toMatchObject({ escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('preserves the zero-minute call across a short recovery and re-arms it for a later outage', async () => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 1 });
    const [original] = await listIncidents({ status: ['open'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    advanceTo(13);
    expect(await runCron()).toMatchObject({ opened: 0 });
    expect(await listIncidents({ status: ['open'] })).toMatchObject([{ id: original.id }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    advanceTo(14);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    advanceTo(25);
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 1 });
    const [newIncident] = await listIncidents({ status: ['open'] });
    expect(newIncident.id).not.toBe(original.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('recovers a reserved zero-minute successor without reactivating its resolved predecessor', async () => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await runCron();
    const [first] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });

    advanceTo(18);
    const insert = vi.spyOn(getRepo(), 'insertDocIfAbsent').mockRejectedValueOnce(new Error('Synthetic successor insert failure'));
    try {
      expect((await cronRequest()).status).toBe(500);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await getIncident(first.id)).toMatchObject({ status: 'resolved', successorReserved: true });
      expect(await listIncidents({ status: ['open'] })).toEqual([]);
    } finally {
      insert.mockRestore();
    }

    advanceTo(19);
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 1 });
    expect(await getIncident(first.id)).toMatchObject({ status: 'resolved', successorReserved: true });
    const [next] = await listIncidents({ status: ['open'] });
    expect(next.id).not.toBe(first.id);
    expect((await readOutbox()).map((entry) => entry.incidentId)).toEqual([next.id, first.id]);
    const reopen = new Request(ownerRequest('incidents'), {
      method: 'POST', body: JSON.stringify({ id: first.id, action: 'reopen' }),
    });
    expect((await incidentAction(reopen, undefined)).status).toBe(409);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([{ action: 'reopen', status: 'open' }, { action: 'snooze', status: 'snoozed' }])(
    'can $action an abandoned successor after the detector clears', async ({ action, status }) => {
      const screenId = await prepareZeroMinuteScreenCall();
      fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
      await runCron();
      const [first] = await listIncidents({ status: ['open'] });
      advanceTo(7);
      await reportScreen(screenId, 'skip', 0);
      expect(await runCron()).toMatchObject({ resolved: 1 });

      advanceTo(18);
      const repo = getRepo();
      let delayedInsert: Doc<Incident> | undefined;
      const insert = vi.spyOn(repo, 'insertDocIfAbsent').mockImplementationOnce(async (_collection, doc) => {
        delayedInsert = doc as Doc<Incident>;
        throw new Error('Synthetic successor insert failure');
      });
      try {
        expect((await cronRequest()).status).toBe(500);
      } finally {
        insert.mockRestore();
      }
      if (!delayedInsert) throw new Error('Expected a reserved successor');
      advanceTo(19);
      await reportScreen(screenId, 'skip', 0);
      expect(await runCron()).toMatchObject({ detections: 0, opened: 0 });

      const request = new Request(ownerRequest('incidents'), { method: 'POST', body: JSON.stringify({ id: first.id, action }) });
      const response = await incidentAction(request, undefined);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ incident: { id: delayedInsert.id, status, level: 0 } });
      expect(await repo.insertDocIfAbsent(INCIDENTS, delayedInsert)).toBe(false);
      expect(await getIncident(first.id)).toMatchObject({ status: 'resolved', successorReserved: true });
      expect(await getIncident(delayedInsert.id)).toMatchObject({ status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['warning', 'critical'] as const)('keeps quiet hours when a reserved %s starts with a fresh warning', async (reservedSeverity) => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await runCron();
    const [first] = await listIncidents({ status: ['open'] });
    expect(first.severity).toBe('critical');
    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    await saveWatchSettings({ quietFrom: '11:00', quietTo: '15:00' }, OWNER);
    if (reservedSeverity === 'warning') { advanceTo(15); await reportScreen(screenId, 'skip', 0); }

    advanceTo(18);
    const insert = vi.spyOn(getRepo(), 'insertDocIfAbsent').mockRejectedValueOnce(new Error('Synthetic successor insert failure'));
    try {
      expect((await cronRequest()).status).toBe(500);
    } finally {
      insert.mockRestore();
    }
    expect(await getIncident(first.id)).toMatchObject({ successorDetection: { severity: reservedSeverity, locationCode: KITCHEN } });
    if (reservedSeverity === 'critical') await reportScreen(screenId, 'skip', 0);
    const reopen = new Request(ownerRequest('incidents'), { method: 'POST', body: JSON.stringify({ id: first.id, action: 'reopen' }) });
    const response = await incidentAction(reopen, undefined);
    expect(response.status).toBe(200);
    const { incident: successor } = await response.json();
    expect(successor).toMatchObject({ severity: reservedSeverity, awaitingFreshDetection: true });
    advanceTo(reservedSeverity === 'warning' ? 19 : 21);
    expect(await runCron()).toMatchObject({ updated: 1, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await getIncident(successor.id)).toMatchObject({ severity: 'warning', status: 'open', level: 0 });
    expect((await getIncident(successor.id))?.awaitingFreshDetection).toBeUndefined();
  });

  it('rejects a prior-kitchen operator reopening or snoozing a reserved successor at a different kitchen', async () => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await runCron();
    const [first] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });

    const destination = 'TEST_DESTINATION';
    await saveLocation({ code: destination, name: 'Synthetic destination', address: '', active: true });
    await saveHours({ locations: { [KITCHEN]: allDayWeek(), [destination]: allDayWeek() }, brands: {}, holidays: [] });
    const manager = 'original-kitchen-manager';
    const password = 'synthetic-prior-kitchen-password';
    await getRepo().saveUser({ username: manager, name: manager, role: 'manager', active: true, locations: [KITCHEN], passwordHash: hashPassword(password) });
    advanceTo(15);
    await updateScreen(screenId, { locationCode: destination }, OWNER);
    await reportScreen(screenId, 'skip', 0);
    advanceTo(18);
    const insert = vi.spyOn(getRepo(), 'insertDocIfAbsent').mockRejectedValueOnce(new Error('Synthetic successor insert failure'));
    try {
      expect((await cronRequest()).status).toBe(500);
    } finally {
      insert.mockRestore();
    }
    const historical = await getIncident(first.id);
    expect(historical).toMatchObject({ status: 'resolved', locationCode: KITCHEN, successorDetection: { locationCode: destination } });
    const [visible] = await listIncidents({ status: ['resolved'], locationCodes: [KITCHEN] });
    expect(visible.successorDetection).toBeUndefined();
    for (const action of ['reopen', 'snooze']) {
      const reopen = new Request(`${BASE}/incidents`, {
        method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${manager}:${password}`).toString('base64')}` },
        body: JSON.stringify({ id: first.id, action }),
      });
      expect((await incidentAction(reopen, undefined)).status).toBe(409);
    }
    expect(await getIncident(first.id)).toEqual(historical);
    expect(await listIncidents({ status: ['open', 'snoozed'] })).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('closes a recovered successor in its original kitchen if the next detection comes from a new kitchen', async () => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await runCron();
    const [first] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });

    advanceTo(18);
    const insert = vi.spyOn(getRepo(), 'insertDocIfAbsent').mockRejectedValueOnce(new Error('Synthetic successor insert failure'));
    try {
      expect((await cronRequest()).status).toBe(500);
    } finally {
      insert.mockRestore();
    }
    const restored = await actOnIncident(first.id, 'reopen', OWNER);
    if (!restored) throw new Error('Expected a recovered successor');
    expect(restored).toMatchObject({ locationCode: KITCHEN, awaitingFreshDetection: true });

    const destination = 'TEST_DESTINATION';
    await saveLocation({ code: destination, name: 'Synthetic destination', address: '', active: true });
    await saveHours({ locations: { [KITCHEN]: allDayWeek(), [destination]: allDayWeek() }, brands: {}, holidays: [] });
    advanceTo(19);
    await updateScreen(screenId, { locationCode: destination }, OWNER);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 1, escalated: 0 });
    expect(await getIncident(restored.id)).toMatchObject({ locationCode: KITCHEN, status: 'resolved', resolvedBy: 'Watchtower' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    advanceTo(20);
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 1 });
    const [current] = await listIncidents({ status: ['open'] });
    expect(current).toMatchObject({ locationCode: destination, deviceId: screenId });
    expect(current.id).not.toBe(restored.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('honors a manual reopen that wins the zero-minute successor reservation race', async () => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await runCron();
    const [first] = await listIncidents({ status: ['open'] });
    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });

    advanceTo(18);
    const repo = getRepo();
    const replaceDoc = repo.replaceDocIfRevision.bind(repo);
    let competingReopen = true;
    const save = vi.spyOn(repo, 'replaceDocIfRevision').mockImplementation(async (collection, doc, expected) => {
      if (competingReopen && collection === INCIDENTS && (doc.data as Incident).successorReserved) {
        competingReopen = false;
        expect(await actOnIncident(first.id, 'reopen', OWNER)).toMatchObject({ status: 'open' });
      }
      return replaceDoc(collection, doc, expected);
    });
    try {
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
    } finally {
      save.mockRestore();
    }
    expect(await listIncidents({ status: ['open'] })).toMatchObject([{ id: first.id }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still closes a screen incident opened outside the three-day history window', async () => {
    const screenId = await prepareZeroMinuteScreenCall();
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await runCron();
    const [incident] = await listIncidents({ status: ['open'] });
    const openedAt = new Date(START - 4 * 86_400_000).toISOString();
    await getRepo().putDocs(INCIDENTS, [{ id: incident.id, key: incident.key, at: openedAt, data: { ...incident, openedAt } }]);

    advanceTo(7);
    await reportScreen(screenId, 'skip', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    expect(await getIncident(incident.id)).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  async function openScreenIncident({ platform, kind, detectedAt }: typeof scenarios[number], kitchenPhone: string | null = null) {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: kitchenPhone });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: null, smsAfterMin: 1, unacceptedAfterSec: 60, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Test platform screen', platform, locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    const screenId = screen.id;

    const waiting = kind === 'screen_waiting';
    await reportScreen(screenId, platform, 0);
    if (waiting) {
      advanceTo(1);
      await reportScreen(screenId, platform, 2);
    }
    async function tick(offset: number) {
      advanceTo(detectedAt + offset);
      if (waiting) await reportScreen(screenId, platform, 2);
      return runCron();
    }
    expect(await tick(0)).toMatchObject({ opened: 1, escalated: 0 });
    const opened = await listIncidents({ status: ['open'] });
    expect(opened).toHaveLength(1);
    const [incident] = opened;
    expect(incident).toMatchObject({ kind, severity: 'critical', deviceId: screenId, level: 0 });
    return { incident, screenId, tick };
  }

  it.each([
    { kind: 'sms', action: 'ack', status: 'acknowledged', purpose: 'alert' },
    { kind: 'owner', action: 'resolve', status: 'resolved', purpose: 'alert_owner' },
    { kind: 'sms', action: 'note', status: 'open', purpose: 'alert' },
  ] as const)('preserves the $kind SMS result when an operator performs $action during dispatch', async ({ kind, action, status, purpose }) => {
    const { incident, screenId, tick } = await openScreenIncident(offlineScreen);
    const laterStage = kind === 'owner' ? 1 : 20;
    await saveWatchSettings({ smsAfterMin: 1, callAfterMin: laterStage, ownerAfterMin: laterStage }, OWNER);
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    const recipientPhone = kind === 'owner' ? ownerPhone : managerPhone;
    const sid = `SM${'4'.repeat(32)}`;
    const repo = getRepo();
    const deliveryPrefs = { alertCall: false };
    await repo.saveUser({ username: 'sms-manager', name: 'Manager', phone: managerPhone, role: 'manager', locations: [KITCHEN], active: true, prefs: deliveryPrefs });
    await repo.saveUser({ username: 'sms-owner', name: 'Owner', phone: ownerPhone, role: 'owner', locations: [KITCHEN], active: true, prefs: deliveryPrefs });
    const started = gate();
    const released = gate();
    fetchMock.mockImplementation(async (input, init) => {
      expect(String(input)).toBe(`${TWILIO_BASE}/2010-04-01/Accounts/${TWILIO_ACCOUNT}/Messages.json`);
      const to = new URLSearchParams(String(init?.body)).get('To');
      if (to !== recipientPhone) return Response.json({ sid: `SM${'3'.repeat(32)}` }, { status: 201 });
      started.resolve();
      await released.promise;
      return Response.json({ sid }, { status: 201 });
    });

    const pending = tick(1);
    const updatedAt = new Date(START + 7.5 * 60_000).toISOString();
    try {
      await Promise.race([started.promise, pending.then(() => { throw new Error('Expected the SMS to be in flight'); })]);
      advanceTo(7.5);
      expect(await actOnIncident(incident.id, action, OWNER, { note: 'Operator updated the incident' })).toMatchObject({ status });
    } finally {
      released.resolve();
      await pending;
    }

    expect((await readOutbox()).filter((entry) => entry.ref === sid)).toMatchObject([
      { channel: 'sms', purpose, ok: true, incidentId: incident.id },
    ]);
    const saved = await getIncident(incident.id);
    expect(saved).toMatchObject({ status, locationCode: KITCHEN, level: 0, updatedAt });
    const steps = saved?.steps.filter((step) => step.kind === kind);
    expect(steps).toMatchObject([{ kind, ok: true, message: 'Sent', dispatchId: expect.any(String) }]);
    expect(JSON.stringify(steps)).not.toContain(recipientPhone);
    expect(JSON.stringify(steps)).not.toContain(sid);
    const expectedRequests = kind === 'owner' ? 2 : 1;
    expect(fetchMock).toHaveBeenCalledTimes(expectedRequests);
    if (action === 'resolve') {
      advanceTo(8);
      await reportScreen(screenId, 'skip', 0);
    }
    await tick(2);
    expect(fetchMock).toHaveBeenCalledTimes(expectedRequests);
    expect((await getIncident(incident.id))?.steps.filter((step) => step.kind === kind)).toEqual(steps);
  });

  it.each([
    { reason: 'the owner signs out of voice alerts', supportPhone: null },
    { reason: 'the owner profile cannot be read', supportPhone: '+15145550128' },
  ])('preserves the SMS and later routes when $reason during the owner SMS', async ({ supportPhone }) => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ smsAfterMin: 1, callAfterMin: 1, ownerAfterMin: 1, screenAlertPhone: null, supportPhones: supportPhone ? [supportPhone] : [] }, OWNER);
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    const ownerSmsSid = `SM${'4'.repeat(32)}`;
    const repo = getRepo();
    await repo.saveUser({ username: 'manager-stage-three-control', name: 'Control manager', phone: managerPhone, role: 'manager', locations: [KITCHEN], active: true });
    const owner = await repo.saveUser({ username: 'owner-stage-three-personal', name: 'Personal owner', phone: ownerPhone, role: 'owner', locations: [KITCHEN], active: true });

    const ownerSmsStarted = gate();
    const ownerSmsReleased = gate();
    const requests: Array<{ channel: 'sms' | 'call'; to: string | null }> = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(TWILIO_BASE);
      const channel = url.pathname.endsWith('/Messages.json') ? 'sms' : 'call';
      if (channel === 'call') expect(String(input)).toBe(`${CALLS}.json`);
      const form = new URLSearchParams(String(init?.body));
      const to = form.get('To');
      requests.push({ channel, to });
      if (channel === 'sms' && to === ownerPhone) {
        expect(form.get('Body')).toContain('min sans réponse');
        ownerSmsStarted.resolve();
        await ownerSmsReleased.promise;
        return Response.json({ sid: ownerSmsSid }, { status: 201 });
      }
      return Response.json({ sid: channel === 'call' ? CALL_SID : `SM${'3'.repeat(32)}` }, { status: 201 });
    });

    const expected = [
      { channel: 'sms', to: managerPhone },
      ...(supportPhone ? [{ channel: 'sms', to: supportPhone }] : []),
      { channel: 'call', to: managerPhone },
      { channel: 'sms', to: ownerPhone },
    ];
    const readUser = supportPhone ? vi.spyOn(repo, 'getUser') : undefined;
    const pending = tick(1);
    try {
      await Promise.race([
        ownerSmsStarted.promise,
        pending.then(() => { throw new Error('Expected the personal owner SMS to be in flight'); }),
      ]);
      expect(requests).toEqual(expected);
      if (readUser) {
        readUser.mockRejectedValueOnce(new Error('Temporary user storage error'));
      } else {
        const cookie = (await sessionCookieFor(owner, 'password')).split(';')[0];
        const response = await patchProfile(new Request(`${BASE}/auth/me`, {
          method: 'PATCH',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ prefs: { alertCall: false } }),
        }));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ user: { prefs: { alertCall: false } } });
      }
    } finally {
      ownerSmsReleased.resolve();
      try { await pending; } finally { readUser?.mockRestore(); }
    }

    const receipts = (await readOutbox()).filter((entry) => entry.incidentId === incident.id);
    expect(receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'sms', purpose: 'alert_owner', ok: true, ref: ownerSmsSid }),
      expect.objectContaining({ channel: 'call', purpose: 'alert', ok: true, ref: CALL_SID }),
    ]));
    expect(await getIncident(incident.id)).toMatchObject({ level: 3 });
    await tick(2);
    expect(requests).toEqual(supportPhone ? [...expected, { channel: 'call', to: supportPhone }] : expected);
    if (supportPhone) expect(receipts).toContainEqual(expect.objectContaining({ channel: 'call', purpose: 'alert_support', ok: true, ref: CALL_SID }));
  });

  it('rechecks call-only owners before the owner stage after a prior manager call', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({
      smsAfterMin: 1, callAfterMin: 1, ownerAfterMin: 1, screenAlertPhone: null, supportPhones: [],
    }, OWNER);
    const managerPhone = '+15145550126';
    const formerOwnerPhone = '+15145550127';
    const currentOwnerPhone = '+15145550128';
    const repo = getRepo();
    const fixtureUser = { locations: [KITCHEN], active: true, prefs: { onDuty: true, alertSms: false, alertCall: true } };
    await repo.saveUser({ ...fixtureUser, username: 'manager-stage-three-voice', name: 'Control manager', phone: managerPhone, role: 'manager' });
    const formerOwner = await repo.saveUser({
      ...fixtureUser, username: 'owner-stage-three-a', name: 'First voice-only owner', phone: formerOwnerPhone, role: 'owner',
    });
    await repo.saveUser({ ...fixtureUser, username: 'owner-stage-three-b', name: 'Second voice-only owner', phone: currentOwnerPhone, role: 'owner' });

    const managerStarted = gate();
    const managerReleased = gate();
    const destinations: Array<string | null> = [];
    const ownerSid = `CA${'5'.repeat(32)}`;
    fetchMock.mockImplementation(async (input, init) => {
      expect(input).toBe(`${CALLS}.json`);
      const to = new URLSearchParams(String(init?.body)).get('To');
      destinations.push(to);
      if (to === managerPhone) {
        managerStarted.resolve();
        await managerReleased.promise;
      }
      return Response.json({ sid: to === managerPhone ? CALL_SID : ownerSid, status: 'queued' }, { status: 201 });
    });

    const pending = tick(1);
    try {
      await Promise.race([
        managerStarted.promise,
        pending.then(() => { throw new Error('Expected the manager call to be in flight'); }),
      ]);
      const cookie = (await sessionCookieFor(formerOwner, 'password')).split(';')[0];
      const response = await patchProfile(new Request(`${BASE}/auth/me`, {
        method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ prefs: { onDuty: false } }),
      }));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ user: { prefs: { onDuty: false, alertSms: false, alertCall: true } } });
    } finally {
      managerReleased.resolve();
      await pending;
    }

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(destinations).toEqual([managerPhone, currentOwnerPhone]);
    expect(await getIncident(incident.id)).toMatchObject({ level: 3 });
    expect(await repo.getKv(`watch:screen-stage:${incident.id}:3`)).toMatchObject({ settled: true });
    expect(await readOutbox()).toEqual(expect.arrayContaining([
      expect.objectContaining({ channel: 'call', incidentId: incident.id, purpose: 'alert', ok: true, ref: CALL_SID }),
      expect.objectContaining({ channel: 'call', incidentId: incident.id, purpose: 'alert_owner', ok: true, ref: ownerSid }),
    ]));
    await tick(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(['before reserving the destination', 'after reserving the destination'])(
    'retries the unstarted owner call stage when the profile is unavailable %s', async (when) => {
      const { incident, tick } = await openScreenIncident(offlineScreen);
      await saveWatchSettings({ callAfterMin: 2, ownerAfterMin: 3, supportPhones: [] }, OWNER);
      await tick(1);
      await tick(2);
      expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
      const repo = getRepo();
      const phone = '+15145550128';
      const owner = await repo.saveUser({ username: 'stage-three-voice-owner', name: 'Voice-only owner', role: 'owner',
        locations: [KITCHEN], active: true, phone, prefs: { onDuty: true, alertSms: false, alertCall: true } });
      const stageKey = `watch:screen-stage:${incident.id}:3`;
      const voiceKey = `watch:screen-voice:${incident.id}:${createHash('sha256').update(phone).digest('hex')}`;
      const targetRead = when.startsWith('before') ? 1 : 2;
      const getUser = repo.getUser.bind(repo);
      let reads = 0;
      const read = vi.spyOn(repo, 'getUser').mockImplementation(async (username) => {
        if (username === owner.username && ++reads === targetRead) throw new Error('Temporary profile read failure');
        return getUser(username);
      });
      fetchMock.mockResolvedValue(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
      try {
        await tick(3);
        expect(reads).toBe(targetRead);
        expect(fetchMock).not.toHaveBeenCalled();
        expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
        expect(await repo.getKv(stageKey)).toBeNull();
        expect(await repo.getKv(voiceKey)).toBeNull();
      } finally {
        read.mockRestore();
      }
      await tick(4);
      await tick(5);
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
      expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(phone);
      expect(await getIncident(incident.id)).toMatchObject({ level: 3, locationCode: KITCHEN });
      expect(await repo.getKv(stageKey)).toMatchObject({ settled: true });
      expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_owner', ok: true, ref: CALL_SID }]);
    },
  );

  it('keeps the owner stage settled when support is reached after an unreadable voice-only owner', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ callAfterMin: 2, ownerAfterMin: 3, supportPhones: [] }, OWNER);
    await tick(1);
    await tick(2);
    const repo = getRepo();
    const owner = await repo.saveUser({ username: 'unreadable-stage-three-owner', name: 'Voice-only owner', role: 'owner',
      locations: [KITCHEN], active: true, phone: '+15145550128', prefs: { onDuty: true, alertSms: false, alertCall: true } });
    await saveWatchSettings({ supportPhones: [KITCHEN_PHONE] }, OWNER);
    const getUser = repo.getUser.bind(repo);
    const read = vi.spyOn(repo, 'getUser').mockImplementation(async (username) => {
      if (username === owner.username) throw new Error('Temporary profile read failure');
      return getUser(username);
    });
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    try {
      await tick(3);
      expect(read).toHaveBeenCalledWith(owner.username);
    } finally {
      read.mockRestore();
    }
    await tick(4);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(KITCHEN_PHONE);
    expect(await getIncident(incident.id)).toMatchObject({ level: 3, locationCode: KITCHEN });
    expect(await repo.getKv(`watch:screen-stage:${incident.id}:3`)).toMatchObject({ settled: true });
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_support', ok: true, ref: CALL_SID }]);
  });

  async function prepareManagerVoice(secondRole: 'manager' | 'owner' = 'manager') {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ callAfterMin: 2, ownerAfterMin: 30 }, OWNER);
    const repo = getRepo();
    const firstPhone = '+15145550126';
    const secondPhone = '+15145550127';
    if (secondRole === 'manager') await repo.saveUser({ username: 'manager-a', name: 'First manager', phone: firstPhone, role: 'manager', locations: [KITCHEN], active: true, prefs: { alertSms: false } });
    const second = await repo.saveUser({ username: 'manager-b', name: 'Second recipient', phone: secondPhone, role: secondRole, locations: [KITCHEN], active: true, prefs: { alertSms: false } });
    await tick(1);
    return { incident, tick, firstPhone, second, secondPhone };
  }

  it.each([
    { stage: 1, delay: 'smsAfterMin', claimed: 'first call', purpose: 'alert_shared_screen' },
    { stage: 2, delay: 'callAfterMin', claimed: 'stage', purpose: 'alert' },
    { stage: 3, delay: 'ownerAfterMin', claimed: 'destination', purpose: 'alert_owner' },
  ] as const)('waits for the new stage $stage delay saved during its $claimed reservation', async ({ stage, delay, claimed, purpose }) => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE, callAfterMin: 2, ownerAfterMin: 3 }, OWNER);
    const repo = getRepo();
    const managerPhone = '+15145550126';
    const ownerPhone = '+15145550127';
    const contact = { locations: [KITCHEN], active: true, prefs: { alertSms: false, alertCall: true } };
    await repo.saveUser({ ...contact, username: 'deadline-manager', name: 'Manager', phone: managerPhone, role: 'manager' });
    await repo.saveUser({ ...contact, username: 'deadline-owner', name: 'Owner', phone: ownerPhone, role: 'owner' });
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    for (let minute = 1; minute < stage; minute++) await tick(minute);

    const destination = [SHARED_PHONE, managerPhone, ownerPhone][stage - 1];
    const stageKey = `watch:screen-stage:${incident.id}:${stage}`;
    const claimKey = claimed === 'first call' ? `watch:first-screen-call:${incident.id}`
      : claimed === 'destination' ? `watch:screen-voice:${incident.id}:${createHash('sha256').update(destination).digest('hex')}`
        : stageKey;
    const claim = repo.claimKv.bind(repo);
    let postponed = false;
    const spy = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await claim(key, value);
      if (won && key === claimKey && !postponed) {
        postponed = true;
        await saveWatchSettings({ [delay]: 9 }, OWNER);
      }
      return won;
    });
    try {
      await tick(stage);
      expect(postponed).toBe(true);
      expect.soft(fetchMock).toHaveBeenCalledTimes(stage - 1);
      expect.soft(await repo.getKv(stageKey)).toBeNull();
      expect.soft(await repo.getKv(claimKey)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: stage - 1, locationCode: KITCHEN });
    } finally {
      spy.mockRestore();
    }

    await tick(8);
    expect.soft(fetchMock).toHaveBeenCalledTimes(stage - 1);
    await tick(9);
    await tick(10);
    const callsToDestination = fetchMock.mock.calls.filter(([, init]) => new URLSearchParams(String(init?.body)).get('To') === destination);
    expect(callsToDestination).toHaveLength(1);
    const receipts = (await readOutbox()).filter((entry) => entry.incidentId === incident.id && entry.purpose === purpose);
    expect(receipts).toMatchObject([{ channel: 'call', ok: true, ref: CALL_SID }]);
  });

  it('releases a postponed manager stage even when there are no current recipients', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ callAfterMin: 2, ownerAfterMin: 30 }, OWNER);
    await tick(1);
    const repo = getRepo();
    const stageKey = `watch:screen-stage:${incident.id}:2`;
    const claim = repo.claimKv.bind(repo);
    const spy = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await claim(key, value);
      if (won && key === stageKey) await saveWatchSettings({ callAfterMin: 9 }, OWNER);
      return won;
    });
    try {
      await tick(2);
      expect.soft(await repo.getKv(stageKey)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: 1, locationCode: KITCHEN });
    } finally {
      spy.mockRestore();
    }

    const phone = '+15145550126';
    await repo.saveUser({ username: 'next-manager', name: 'Manager', phone, role: 'manager', locations: [KITCHEN], active: true, prefs: { alertSms: false } });
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await tick(8);
    expect(fetchMock).not.toHaveBeenCalled();
    await tick(9);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
  });

  it('waits for the postponed first call after a screen binding read delayed the dispatch', async () => {
    const { incident, screenId, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const claim = repo.claimKv.bind(repo);
    const read = repo.getDoc.bind(repo);
    let destinationClaimed = false;
    let postponed = false;
    const reserve = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const won = await claim(key, value);
      if (won && key.startsWith(`watch:screen-voice:${incident.id}:`)) destinationClaimed = true;
      return won;
    });
    const screenRead = vi.spyOn(repo, 'getDoc').mockImplementation(async (kind, id) => {
      if (destinationClaimed && kind === SCREENS && id === screenId && !postponed) {
        postponed = true;
        await saveWatchSettings({ smsAfterMin: 9 }, OWNER);
      }
      return read(kind, id);
    });
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    try {
      await tick(1);
      expect(postponed).toBe(true);
      expect.soft(fetchMock).not.toHaveBeenCalled();
      expect.soft(await repo.getKv(`watch:first-screen-call:${incident.id}`)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: 0 });
    } finally {
      screenRead.mockRestore();
      reserve.mockRestore();
    }

    await tick(8);
    expect.soft(fetchMock).not.toHaveBeenCalled();
    await tick(9);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
  });

  it('preserves a postponed manager stage when the last eligible profile disappears during the read', async () => {
    const { incident, second, tick } = await prepareManagerVoice('owner');
    const repo = getRepo();
    const read = repo.getUser.bind(repo);
    let postponed = false;
    const profile = vi.spyOn(repo, 'getUser').mockImplementation(async (username) => {
      if (username === second.username && !postponed) {
        postponed = true;
        await saveWatchSettings({ callAfterMin: 9 }, OWNER);
        await repo.saveUser({ ...second, active: false });
      }
      return read(username);
    });
    try {
      await tick(2);
      expect(postponed).toBe(true);
      expect.soft(await repo.getKv(`watch:screen-stage:${incident.id}:2`)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: 1 });
    } finally {
      profile.mockRestore();
    }

    await repo.saveUser({ ...second, active: true });
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await tick(8);
    expect(fetchMock).not.toHaveBeenCalled();
    await tick(9);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert', ok: true, ref: CALL_SID }]);
  });

  it('keeps a manager call receipt and stops the next call when Watchtower is switched off in flight', async () => {
    const { incident, tick, firstPhone } = await prepareManagerVoice();
    const stop = new Request(ownerRequest('watch/settings'), {
      method: 'PUT', body: JSON.stringify({ settings: { enabled: false } }),
    });
    fetchMock.mockImplementation(async (_input, init) => {
      const to = new URLSearchParams(String(init?.body)).get('To');
      if (to === firstPhone) expect((await watchSettingsWrite(stop, undefined)).status).toBe(200);
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    });

    await tick(2);
    expect.soft(fetchMock).toHaveBeenCalledTimes(1);
    expect.soft(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert', ok: true, ref: CALL_SID }]);
    expect(await getRepo().getKv(`watch:screen-stage:${incident.id}:2`)).toMatchObject({ settled: true });
    await saveWatchSettings({ enabled: true }, OWNER);
    await tick(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['disabled rule', 'unreadable settings'])('retries an unstarted manager stage after %s during reservation', async (reason) => {
    const { incident, tick, secondPhone } = await prepareManagerVoice('owner');
    const repo = getRepo();
    const stageKey = `watch:screen-stage:${incident.id}:2`;
    const claim = repo.claimKv.bind(repo);
    const read = repo.getKv.bind(repo);
    const prior = await saveWatchSettings({}, OWNER);
    let reserved = false;
    const reserve = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const claimed = await claim(key, value);
      if (key === stageKey && claimed) {
        reserved = true;
        if (reason === 'disabled rule') {
          await saveWatchSettings({ rules: { ...prior.rules, screen_down: { enabled: true, escalate: false } } }, OWNER);
        }
      }
      return claimed;
    });
    const settings = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
      if (reason === 'unreadable settings' && reserved && key === 'watch:settings') throw new Error('Temporary settings read failure');
      return read(key);
    });
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    try {
      await tick(2);
      expect(reserved).toBe(true);
      expect.soft(fetchMock).not.toHaveBeenCalled();
      expect.soft(await repo.getKv(stageKey)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: 1, locationCode: KITCHEN });
    } finally {
      settings.mockRestore();
      reserve.mockRestore();
    }
    await saveWatchSettings({ rules: prior.rules }, OWNER);
    await tick(3);
    await tick(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(secondPhone);
  });

  it.each([
    { reason: 'the next manager goes off duty', prefs: { onDuty: false } },
    { reason: 'the next manager disables calls', prefs: { alertCall: false } },
    { reason: 'the next manager cannot be read', prefs: null },
  ])('preserves the first call when $reason while it is in progress', async ({ prefs }) => {
    const { incident, tick, firstPhone, second } = await prepareManagerVoice();
    const firstStarted = gate();
    const firstReleased = gate();
    const calls: Array<string | null> = [];
    fetchMock.mockImplementation(async (input, init) => {
      expect(input).toBe(`${CALLS}.json`);
      const to = new URLSearchParams(String(init?.body)).get('To');
      calls.push(to);
      if (to === firstPhone) {
        firstStarted.resolve();
        await firstReleased.promise;
      }
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    });

    const readUser = prefs ? undefined : vi.spyOn(getRepo(), 'getUser');
    const pending = tick(2);
    try {
      await firstStarted.promise;
      if (prefs) {
        const cookie = (await sessionCookieFor(second, 'password')).split(';')[0];
        const response = await patchProfile(new Request(`${BASE}/auth/me`, {
          method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ prefs }),
        }));
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ user: { prefs } });
      } else {
        readUser?.mockRejectedValueOnce(new Error('Temporary user storage error'));
      }
    } finally {
      firstReleased.resolve();
      try { await pending; } finally { readUser?.mockRestore(); }
    }
    await tick(3);
    expect(calls).toEqual([firstPhone]);
    expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
    expect(await getRepo().getKv(`watch:screen-stage:${incident.id}:2`)).toMatchObject({ settled: true });
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert', ok: true, ref: CALL_SID }]);
  });

  it('defers an unreadable owner fallback before starting any manager-stage voice request', async () => {
    const { incident, tick, secondPhone } = await prepareManagerVoice('owner');
    fetchMock.mockResolvedValue(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    const readUser = vi.spyOn(getRepo(), 'getUser').mockRejectedValueOnce(new Error('Temporary user storage error'));
    try {
      await tick(2);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await getIncident(incident.id)).toMatchObject({ level: 1 });
      expect(await getRepo().getKv(`watch:screen-stage:${incident.id}:2`)).toBeNull();
    } finally {
      readUser.mockRestore();
    }
    await tick(3);
    await tick(4);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(secondPhone);
    expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
  });

  it('retries an unstarted manager stage after an invalid legacy number and a temporary next-recipient failure', async () => {
    const { incident, tick, second, secondPhone } = await prepareManagerVoice();
    const repo = getRepo();
    const first = await repo.getUser('manager-a');
    if (!first) throw new Error('Expected the first manager fixture');
    await repo.saveUser({ ...first, phone: 'invalid legacy number' });
    fetchMock.mockResolvedValue(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));

    const stageKey = `watch:screen-stage:${incident.id}:2`;
    const realRead = repo.getUser.bind(repo);
    const readUser = vi.spyOn(repo, 'getUser').mockImplementation(async (username) => {
      if (username === second.username) throw new Error('Temporary user storage error');
      return realRead(username);
    });
    try {
      await tick(2);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await getIncident(incident.id)).toMatchObject({ level: 1 });
      expect(await repo.getKv(stageKey)).toBeNull();
    } finally {
      readUser.mockRestore();
    }

    await tick(3);
    await tick(4);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(secondPhone);
    expect(await getIncident(incident.id)).toMatchObject({ level: 2 });
    expect(await repo.getKv(stageKey)).toMatchObject({ settled: true });
    expect((await readOutbox()).filter(({ ok }) => ok)).toMatchObject([{ incidentId: incident.id, purpose: 'alert', ref: CALL_SID }]);
  });

  it('does not settle another worker’s reservation after an unconfirmed release before sending', async () => {
    const { incident, tick } = await prepareManagerVoice('owner');
    const repo = getRepo();
    const stageKey = `watch:screen-stage:${incident.id}:2`;
    const replacement = { startedAt: START + 2 * 60_000 + 1 };
    const releaseKvIf = repo.releaseKvIf.bind(repo);
    const readUser = vi.spyOn(repo, 'getUser').mockRejectedValueOnce(new Error('Temporary user storage error'));
    const release = vi.spyOn(repo, 'releaseKvIf').mockImplementationOnce(async (key, expected) => {
      expect(key).toBe(stageKey);
      expect(await releaseKvIf(key, expected)).toBe(true);
      expect(await repo.claimKv(key, replacement)).toBe(true);
      throw new Error('Release returned an ambiguous result');
    });
    try {
      await tick(2);
      expect(release).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await getIncident(incident.id)).toMatchObject({ level: 1 });
      expect(await repo.getKv(stageKey)).toEqual(replacement);
    } finally {
      release.mockRestore();
      readUser.mockRestore();
    }
  });

  it.each(scenarios)('sends the first $platform $kind call once when a shared number is saved after the SMS stage', async (scenario) => {
    const { incident, tick } = await openScreenIncident(scenario);
    expect(await tick(1)).toMatchObject({ opened: 0, escalated: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readOutbox()).toEqual([]);
    const waitingSteps = (await getIncident(incident.id))?.steps.filter((step) => step.kind === 'sms');
    expect(waitingSteps).toHaveLength(1);

    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await tick(2)).toMatchObject({ opened: 0, escalated: 1 });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(SHARED_PHONE);

    expect(await tick(3)).toMatchObject({ opened: 0, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
    const updated = await getIncident(incident.id);
    expect(updated?.level).toBe(1);
    expect(updated?.steps.filter((step) => step.kind === 'sms')).toEqual(waitingSteps);
  });

  it.each(scenarios)('retries the first $platform $kind call after the shared destination changes inside the claim', async (scenario) => {
    const { incident, tick } = await openScreenIncident(scenario, KITCHEN_PHONE);
    const nextPhone = '+15145550126';
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const key = `watch:first-screen-call:${incident.id}`;
    const claim = repo.claimKv.bind(repo);
    let changed = false;
    const spy = vi.spyOn(repo, 'claimKv').mockImplementation(async (claimKey, value) => {
      const claimed = await claim(claimKey, value);
      if (claimKey === key && claimed && !changed) {
        changed = true;
        await saveWatchSettings({ screenAlertPhone: nextPhone }, OWNER);
      }
      return claimed;
    });
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    try {
      await tick(1);
      expect(changed).toBe(true);
      expect.soft(fetchMock).not.toHaveBeenCalled();
      expect.soft(await repo.getKv(key)).toBeNull();
      expect.soft(await repo.getKv(`watch:screen-stage:${incident.id}:1`)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: 0, locationCode: KITCHEN });
      await tick(2);
      await tick(3);
      expect.soft(fetchMock).toHaveBeenCalledTimes(1);
      expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(nextPhone);
      expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
    } finally {
      spy.mockRestore();
    }
  });

  it.each(['Watchtower', 'the alert rule'])('releases the unstarted first call when the owner disables %s during its reservation', async (disabled) => {
    const { incident, tick } = await openScreenIncident(offlineScreen, KITCHEN_PHONE);
    const settings = await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const key = `watch:first-screen-call:${incident.id}`;
    const claim = repo.claimKv.bind(repo);
    let changed = false;
    const spy = vi.spyOn(repo, 'claimKv').mockImplementation(async (claimKey, value) => {
      const claimed = await claim(claimKey, value);
      if (claimKey === key && claimed && !changed) {
        changed = true;
        if (disabled === 'Watchtower') await saveWatchSettings({ enabled: false }, OWNER);
        else await saveWatchSettings({ rules: { ...settings.rules, screen_down: { enabled: true, escalate: false } } }, OWNER);
      }
      return claimed;
    });
    fetchMock.mockImplementation(async () => Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    try {
      await tick(1);
      expect(changed).toBe(true);
      expect.soft(fetchMock).not.toHaveBeenCalled();
      expect.soft(await repo.getKv(key)).toBeNull();
      expect.soft(await getIncident(incident.id)).toMatchObject({ level: 0 });
      await saveWatchSettings({ enabled: true, rules: settings.rules }, OWNER);
      await tick(2);
      await tick(3);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
    } finally {
      spy.mockRestore();
    }
  });

  it('does not send a reserved first call when the incident is acknowledged during the final settings read', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen, KITCHEN_PHONE);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const key = `watch:first-screen-call:${incident.id}`;
    const claim = repo.claimKv.bind(repo);
    let claimedFirst = false;
    const reserve = vi.spyOn(repo, 'claimKv').mockImplementation(async (claimKey, value) => {
      const claimed = await claim(claimKey, value);
      if (claimKey === key && claimed) claimedFirst = true;
      return claimed;
    });
    const read = repo.getKv.bind(repo);
    let acknowledged = false;
    const settings = vi.spyOn(repo, 'getKv').mockImplementation(async (readKey) => {
      if (readKey === 'watch:settings' && claimedFirst && !acknowledged) {
        acknowledged = true;
        await actOnIncident(incident.id, 'ack', OWNER);
      }
      return read(readKey);
    });
    try {
      await tick(1);
      expect(acknowledged).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await repo.getKv(key)).toBeNull();
      expect(await getIncident(incident.id)).toMatchObject({ status: 'acknowledged' });
    } finally {
      settings.mockRestore();
      reserve.mockRestore();
    }
  });

  it('keeps the first call completed at the kitchen number when a shared number is saved later', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen, KITCHEN_PHONE);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await tick(1)).toMatchObject({ escalated: 1 });
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(KITCHEN_PHONE);

    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    expect(await tick(2)).toMatchObject({ opened: 0, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_kitchen', ok: true, ref: CALL_SID }]);
  });

  it.each([
    { scenario: offlineScreen, source: 'alert_shared_screen', phone: SHARED_PHONE },
    { scenario: { platform: 'doordash', kind: 'screen_waiting', detectedAt: 2 } as const, source: 'alert_kitchen', phone: KITCHEN_PHONE },
  ])('waits for a valid first-call destination after a legacy invalid fallback ($source)', async ({ scenario, source, phone }) => {
    const { incident, tick } = await openScreenIncident(scenario);
    const repo = getRepo();
    const location = { code: KITCHEN, name: 'Test kitchen', address: '', active: true };
    await repo.setKv('catalog', { locations: [{ ...location, phone: 'legacy extension entry' }] });

    await tick(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await repo.getKv(`watch:first-screen-call:${incident.id}`)).toBeNull();
    expect(await getIncident(incident.id)).toMatchObject({ level: 1, screenFirstCallPending: true });
    expect(await readOutbox()).toEqual([]);

    if (source === 'alert_shared_screen') await saveWatchSettings({ screenAlertPhone: phone }, OWNER);
    else await saveLocation({ ...location, phone });
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await tick(2);
    await tick(3);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(phone);
    expect((await getIncident(incident.id))?.screenFirstCallPending).toBeUndefined();
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: source, ok: true, ref: CALL_SID }]);
  });

  it('uses the owner’s newly saved shared number for the next screen without losing the first call receipt', async () => {
    const codes = ['FIXTURE_CALL_A', 'FIXTURE_CALL_B'];
    const screens: Array<{ id: string; locationCode: string }> = [];
    for (const [index, code] of codes.entries()) {
      await saveLocation({ code, name: code, address: '', active: true, phone: KITCHEN_PHONE });
      const screen = await addScreen({ name: `Fixture screen ${index + 1}`, platform: 'skip', locationCode: code,
        viewUrl: `https://relay.example.test/s0${index + 1}/` }, OWNER);
      if ('error' in screen) throw new Error(screen.error);
      screens.push({ id: screen.id, locationCode: code });
      await reportScreen(screen.id, 'skip', 0);
    }
    await saveHours({ locations: Object.fromEntries(codes.map((code) => [code, allDayWeek()])), brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 1, callAfterMin: 20, ownerAfterMin: 30, postToChat: false, aiExplain: false }, OWNER);
    advanceTo(6);
    expect(await runCron()).toMatchObject({ opened: 2, escalated: 0 });
    const incidents = (await listIncidents({ status: ['open'] })).filter(({ kind }) => kind === 'screen_down');
    for (const screen of screens) expect(incidents).toContainEqual(expect.objectContaining({ deviceId: screen.id, locationCode: screen.locationCode }));
    const nextPhone = '+15145550126';
    const laterSid = `CA${'3'.repeat(32)}`;
    fetchMock.mockImplementationOnce(async () => {
      const request = new Request(ownerRequest('watch/settings'), { method: 'PUT', body: JSON.stringify({ settings: { screenAlertPhone: '514 555-0126' } }) });
      const response = await watchSettingsWrite(request, undefined);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ settings: { screenAlertPhone: nextPhone } });
      return Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 });
    });
    fetchMock.mockResolvedValueOnce(Response.json({ sid: laterSid, status: 'queued' }, { status: 201 }));

    advanceTo(7);
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 2 });
    const calls = fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), form: new URLSearchParams(String(init?.body)) }));
    expect(calls.map(({ url, form }) => [url, form.get('To')])).toEqual([[`${CALLS}.json`, SHARED_PHONE], [`${CALLS}.json`, nextPhone]]);
    const receipts = await readOutbox();
    expect(receipts).toHaveLength(2);
    for (const [index, ref] of [CALL_SID, laterSid].entries()) {
      const receipt = receipts.find((entry) => entry.ref === ref);
      expect(receipt).toMatchObject({ purpose: 'alert_shared_screen', ok: true });
      const attributed = incidents.find(({ id }) => id === receipt?.incidentId);
      if (!attributed?.locationCode) throw new Error('Missing the receipt’s kitchen');
      expect(calls[index].form.get('Twiml')).toContain(attributed.locationCode);
    }
    advanceTo(8);
    expect(await runCron()).toMatchObject({ escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('leaves the first call unclaimed when the fresh settings read fails and retries on the next tick', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen, KITCHEN_PHONE);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const read = repo.getKv.bind(repo);
    let settingsReads = 0;
    const spy = vi.spyOn(repo, 'getKv').mockImplementation(async <T>(key: string) => {
      if (key === 'watch:settings' && ++settingsReads === 2) throw new Error('Fixture settings read unavailable');
      return read<T>(key);
    });
    try {
      expect(await tick(1)).toMatchObject({ escalated: 0 });
      expect(settingsReads).toBe(2);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await getRepo().getKv(`watch:first-screen-call:${incident.id}`)).toBeNull();
      expect(await getRepo().getKv(`watch:screen-stage:${incident.id}:1`)).toBeNull();
      expect(await getIncident(incident.id)).toMatchObject({ status: 'open', level: 0 });
    } finally {
      spy.mockRestore();
    }
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await tick(2)).toMatchObject({ escalated: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
  });

  it('does not redial when the first call was sent but the stored incident still shows it as pending', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    expect(await tick(1)).toMatchObject({ escalated: 1 });
    const pending = structuredClone(await getIncident(incident.id));
    if (!pending) throw new Error('Expected an open screen incident');
    expect(pending.screenFirstCallPending).toBe(true);

    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await tick(2)).toMatchObject({ escalated: 1 });

    // Simulate interruption after the call claim and outbox were saved, before the incident update was durable.
    await getRepo().putDocs(INCIDENTS, [{ id: pending.id, key: pending.key, at: pending.openedAt, data: pending }]);
    expect((await getIncident(incident.id))?.screenFirstCallPending).toBe(true);
    await tick(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await getIncident(incident.id))?.screenFirstCallPending).toBeUndefined();
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
  });

  it('keeps the first call pending until its database claim can be stored', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const original = repo.claimKv.bind(repo);
    let failFirstClaim = true;
    const claim = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      if (key === `watch:first-screen-call:${incident.id}` && failFirstClaim) {
        failFirstClaim = false;
        throw new Error('Temporary database failure');
      }
      return original(key, value);
    });
    try {
      expect(await tick(1)).toMatchObject({ escalated: 1 });
      expect(await getIncident(incident.id)).toMatchObject({ level: 1, screenFirstCallPending: true });
      expect(fetchMock).not.toHaveBeenCalled();

      fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
      expect(await tick(2)).toMatchObject({ escalated: 1 });
      expect((await getIncident(incident.id))?.screenFirstCallPending).toBeUndefined();
      expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
    } finally {
      claim.mockRestore();
    }
  });

  it('shows an existing first-call reservation without repeating a request or fabricating a receipt', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await tick(1);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    expect(await getRepo().claimKv(`watch:first-screen-call:${incident.id}`, { at: new Date().toISOString() })).toBe(true);

    await tick(2);
    await tick(3);
    const saved = await getIncident(incident.id);
    expect(saved?.steps.filter((step) => step.kind === 'note' && step.message?.includes('First call already reserved'))).toHaveLength(1);
    expect(saved?.screenFirstCallPending).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readOutbox()).toEqual([]);
  });

  it.each([
    { ...offlineScreen, phone: SHARED_PHONE, purpose: 'alert_shared_screen' },
    { platform: 'doordash' as const, kind: 'screen_waiting', detectedAt: 2, phone: KITCHEN_PHONE, purpose: 'alert_kitchen' },
  ])('requests the first $kind call after Twilio Voice becomes configured', async ({ phone, purpose, ...scenario }) => {
    const kitchenFallback = purpose === 'alert_kitchen';
    const { incident, tick } = await openScreenIncident(scenario, kitchenFallback ? phone : null);
    if (!kitchenFallback) await saveWatchSettings({ screenAlertPhone: phone }, OWNER);
    vi.stubEnv('TWILIO_FROM', undefined);

    expect(await tick(1)).toMatchObject({ escalated: 1 });
    await tick(2);
    expect(fetchMock).not.toHaveBeenCalled();
    const pending = structuredClone(await getIncident(incident.id));
    const claimWhileBlocked = await getRepo().getKv(`watch:first-screen-call:${incident.id}`);

    vi.stubEnv('TWILIO_FROM', TWILIO_FROM);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    await tick(3);
    await tick(4);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
    expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(phone);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose, ok: true, ref: CALL_SID }]);
    expect(pending).toMatchObject({ level: 1, screenFirstCallPending: true });
    expect(pending?.steps.filter((step) => step.kind === 'note' && step.message?.includes('Twilio Voice'))).toHaveLength(1);
    expect(claimWhileBlocked).toBeNull();
    expect((await getIncident(incident.id))?.screenFirstCallPending).toBeUndefined();
  });

  it('leaves an acknowledged screen incident quiet when a shared number is saved later', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    expect(await tick(1)).toMatchObject({ escalated: 1 });
    await actOnIncident(incident.id, 'ack', OWNER);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);

    expect(await tick(2)).toMatchObject({ opened: 0, escalated: 0 });
    expect(await getIncident(incident.id)).toMatchObject({ status: 'acknowledged' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await readOutbox()).toEqual([]);
  });

  it('keeps an unconfirmed provider response without retrying the same stage', async () => {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 1, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Test platform screen', platform: 'skip', locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    await reportScreen(screen.id, 'skip', 0);

    advanceTo(6);
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 0 });
    const [incident] = await listIncidents({ status: ['open'] });
    expect(incident).toMatchObject({ kind: 'screen_down' });

    advanceTo(7);
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ escalated: 1 });
    const entries = await readOutbox();
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({ channel: 'call', incidentId: incident.id, ok: false, uncertain: true });
    expect(entry.ref).toBeUndefined();
    expect((await getIncident(incident.id))?.steps).toContainEqual(expect.objectContaining({ kind: 'call', ok: false, uncertain: true }));
    const status = await callStatus(ownerRequest(`messages/call-status?id=${entry.id}`), undefined);
    expect(status.status).toBe(404);

    advanceTo(8);
    expect(await runCron()).toMatchObject({ escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(scenarios)('routes $platform $kind to the shared phone and reads its recorded call status', async ({ platform, kind, detectedAt }) => {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: '514 555-0124', smsAfterMin: 1, unacceptedAfterSec: 60, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Test platform screen', platform, locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);

    // The relay and scheduler use their own bearer tokens. No console or live pulse runs in this test.
    expect((await relayRequest({ id: screen.id, state: 'ok', waiting: 2 }, 'wrong')).status).toBe(401);
    await reportScreen(screen.id, platform, 0);
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
    expect(await listIncidents()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    const waiting = kind === 'screen_waiting';
    if (waiting) {
      advanceTo(1);
      await reportScreen(screen.id, platform, 2);
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
    }
    advanceTo(detectedAt);
    if (waiting) {
      await reportScreen(screen.id, platform, 2);
      expect(await getScreen(screen.id)).toMatchObject({ titleCount: 2, waitingSince: new Date(START + 60_000).toISOString() });
    }
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 0 });
    const opened = await listIncidents({ status: ['open'] });
    expect(opened).toHaveLength(1);
    const [incident] = opened;
    expect(incident).toMatchObject({ kind, severity: 'critical', locationCode: KITCHEN, deviceId: screen.id });
    expect(fetchMock).not.toHaveBeenCalled();

    advanceTo(detectedAt + 1);
    if (waiting) await reportScreen(screen.id, platform, 2);
    expect((await cronRequest('wrong')).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 1 });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({
      method: 'POST', headers: { Authorization: TWILIO_AUTH, 'Content-Type': 'application/x-www-form-urlencoded' },
    }));
    const form = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    expect(form.get('To')).toBe(SHARED_PHONE);
    expect(form.get('From')).toBe(TWILIO_FROM);
    expect(form.get('Twiml')).toContain('language="fr-CA"');

    const outbox = await readOutbox();
    expect(outbox).toHaveLength(1);
    const [call] = outbox;
    expect(call).toMatchObject({ channel: 'call', purpose: 'alert_shared_screen', ok: true, ref: CALL_SID, incidentId: incident.id, to: '+1••••••0124' });

    advanceTo(detectedAt + 2);
    if (waiting) await reportScreen(screen.id, platform, 2);
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const status: CallStatus = 'completed';
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status, to: SHARED_PHONE, from: TWILIO_FROM }));
    const response = await callStatus(ownerRequest(`messages/call-status?id=${call.id}`), undefined);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ ok: true, status });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(`${CALLS}/${CALL_SID}.json`, expect.objectContaining({
      method: 'GET', redirect: 'error', headers: { Authorization: TWILIO_AUTH },
    }));
    expect(await readOutbox()).toEqual(outbox);

    advanceTo(detectedAt + 3);
    await reportScreen(screen.id, platform, 0);
    expect(await runCron()).toMatchObject({ resolved: 1, escalated: 0 });
    expect(await getIncident(incident.id)).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('calls for an unavailable screen when a lost switch reply leaves the old provider open', async () => {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 1, unacceptedAfterSec: 60, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Test platform screen', platform: 'doordash', locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    const oldBeat = { id: screen.id, state: 'ok' as const, title: '(2) Orders', url: 'https://order.doordash.com/' };
    expect((await relayRequest(oldBeat)).status).toBe(200);
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });

    advanceTo(1);
    await updateScreen(screen.id, { platform: 'ubereats' }, OWNER);
    const lostReply = await relayRequest(oldBeat);
    expect(await lostReply.json()).toMatchObject({ commands: [{ id: screen.id, kind: 'open' }] });

    advanceTo(2);
    expect((await relayRequest(oldBeat)).status).toBe(200);
    expect(await runCron()).toMatchObject({ opened: 1, escalated: 0 });
    const incidents = await listIncidents({ status: ['open'] });
    expect(incidents).toHaveLength(1);
    expect(incidents[0]).toMatchObject({ kind: 'screen_down', deviceId: screen.id, locationCode: KITCHEN });

    advanceTo(3);
    expect((await relayRequest(oldBeat)).status).toBe(200);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 0, escalated: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = fetchMock.mock.calls[0];
    expect(request[0]).toBe(`${CALLS}.json`);
    expect(new URLSearchParams(String(request[1]?.body)).get('To')).toBe(SHARED_PHONE);
    expect(await readOutbox()).toMatchObject([{ purpose: 'alert_shared_screen', incidentId: incidents[0].id }]);

    advanceTo(4);
    const current = { id: screen.id, state: 'ok' as const, title: 'Orders', url: 'https://merchants.ubereats.com/manager/orders' };
    expect((await relayRequest(current)).status).toBe(200);
    expect(await runCron()).toMatchObject({ resolved: 1, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
