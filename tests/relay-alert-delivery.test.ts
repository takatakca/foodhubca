import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as cronWatch } from '../app/api/foodhub/cron/watch/route';
import { POST as tabletHeartbeat } from '../app/api/foodhub/devices/heartbeat/route';
import { GET as callStatus } from '../app/api/foodhub/messages/call-status/route';
import { GET as messages } from '../app/api/foodhub/messages/route';
import { PATCH as patchScreen } from '../app/api/foodhub/screens/[id]/route';
import { POST as heartbeat } from '../app/api/foodhub/screens/heartbeat/route';
import type { Actor } from '../lib/foodhub/activity';
import { saveLocation } from '../lib/foodhub/catalog';
import { allDayWeek, saveHours } from '../lib/foodhub/hours';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import type { OutboxEntry } from '../lib/foodhub/notify';
import type { CallStatus } from '../lib/foodhub/notify/call-status';
import { getRepo } from '../lib/foodhub/repo';
import { SCREENS, addScreen, getScreen, updateScreen, type Heartbeat, type ScreenPlatform } from '../lib/foodhub/screens';
import { INCIDENTS, actOnIncident, getIncident, listIncidents, saveWatchSettings, type WatchReport } from '../lib/foodhub/watch/engine';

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

  async function openScreenIncident({ platform, kind, detectedAt }: typeof scenarios[number], kitchenPhone: string | null = null, storeIds?: string[]) {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true, phone: kitchenPhone });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: null, smsAfterMin: 1, unacceptedAfterSec: 60, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Test platform screen', platform, locationCode: KITCHEN, storeIds, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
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
    return { incident, tick };
  }

  it.each([offlineScreen, { platform: 'doordash' as const, kind: 'screen_waiting', detectedAt: 2 }])(
    'keeps $kind open without escalating when the relay inventory read fails', async (scenario) => {
      const { incident } = await openScreenIncident(scenario, KITCHEN_PHONE);
      const repo = getRepo();
      const original = repo.listDocs.bind(repo);
      const read = vi.spyOn(repo, 'listDocs').mockImplementation((collection, filter) => {
        if (collection === SCREENS) return Promise.reject(new Error('Relay inventory unavailable'));
        return original(collection, filter);
      });
      advanceTo(scenario.detectedAt + 1);
      try {
        expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
        expect(await getIncident(incident.id)).toEqual(incident);
        expect(fetchMock).not.toHaveBeenCalled();
      } finally { read.mockRestore(); }
      advanceTo(scenario.detectedAt + 2);
      await reportScreen(incident.deviceId!, scenario.platform, 0);
      expect(await runCron()).toMatchObject({ resolved: 1, escalated: 0 });
      expect(await getIncident(incident.id)).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    },
  );

  it('retains an offline screen across closing time and beyond the report window until it checks in', async () => {
    const { incident } = await openScreenIncident(offlineScreen, KITCHEN_PHONE);
    const closed = Object.fromEntries(Object.keys(allDayWeek()).map(day => [day, []])) as unknown as ReturnType<typeof allDayWeek>;
    await saveHours({ locations: { [KITCHEN]: closed }, brands: {}, holidays: [] });
    advanceTo(7);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    expect(await getIncident(incident.id)).toEqual(incident);
    advanceTo(4 * 1440);
    await reportScreen(incident.deviceId!, 'skip', 0);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 1, escalated: 0 });
    expect(await getIncident(incident.id)).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not clear a waiting alert on lost contact, an unknown Android count or a still positive count', async () => {
    const { incident } = await openScreenIncident({ platform: 'doordash', kind: 'screen_waiting', detectedAt: 2 });
    const id = incident.deviceId!;
    advanceTo(8);
    expect(await runCron()).toMatchObject({ opened: 1, resolved: 0 });
    advanceTo(9);
    expect((await relayRequest({ id, state: 'ok', mode: 'android', waiting: null })).status).toBe(200);
    expect(await runCron()).toMatchObject({ resolved: 1 }); // Only screen_down has recovered.
    expect(await getIncident(incident.id)).toMatchObject({ status: 'open' });
    advanceTo(10);
    await reportScreen(id, 'doordash', 1);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    advanceTo(11);
    await reportScreen(id, 'doordash', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    expect(await getIncident(incident.id)).toMatchObject({ status: 'resolved', resolvedBy: 'auto' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('reassigning a live Uber Eats screen', () => {
    const west = { code: 'TEST_WEST', name: 'Cuisine de relève' };

    async function activeKitchen() {
      const { incident } = await openScreenIncident({ platform: 'ubereats', kind: 'screen_waiting', detectedAt: 2 }, null, ['fixture-store-a']);
      await saveLocation({ ...west, active: true, address: '' });
      await saveHours({ locations: { [KITCHEN]: allDayWeek(), [west.code]: allDayWeek() }, brands: {}, holidays: [] });
      await saveWatchSettings({ screenAlertPhone: SHARED_PHONE, callAfterMin: 30 }, OWNER);
      let calls = 0;
      fetchMock.mockImplementation(async (url, init) => {
        expect(url).toBe(`${CALLS}.json`);
        expect(init?.method).toBe('POST');
        return Response.json({ sid: 'CA' + String(++calls).padStart(32, '0'), status: 'queued' }, { status: 201 });
      });
      return incident;
    }

    async function edit(id: string, change: Record<string, unknown>) {
      const req = new Request(ownerRequest(`screens/${id}`), { method: 'PATCH', body: JSON.stringify(change) });
      req.headers.set('content-type', 'application/json');
      const response = await patchScreen(req, { params: Promise.resolve({ id }) });
      expect(response.status).toBe(200);
      return (await response.json()).screen;
    }

    async function orders(id: string, minute: number, count: number) {
      advanceTo(minute);
      const response = await relayRequest({
        id, mode: 'web', state: 'ok',
        url: 'https://merchants.ubereats.com/orders', title: `(${count}) Orders`,
      });
      expect(response.status).toBe(200);
      expect((await response.json()).unknown).toEqual([]);
    }

    function checkCall(index: number, kitchen: string, screenName: string) {
      const call = new URLSearchParams(String(fetchMock.mock.calls[index][1]?.body));
      expect(call.get('To')).toBe(SHARED_PHONE);
      expect(call.get('Twiml')).toContain(kitchen);
      expect(call.get('Twiml')).toContain(screenName);
      expect(call.get('Twiml')).toContain('Uber Eats');
      return call.get('Twiml');
    }

    it('calls only the new kitchen after confirmation and an uninterrupted, newly observed wait', async () => {
      const old = await activeKitchen();
      const id = old.deviceId!;
      advanceTo(2.4);
      const transfer = await edit(id, { locationCode: west.code, storeIds: ['fixture-store-b'], name: 'Comptoir B' });
      // The old account has the same Uber Eats URL and keeps reporting new timestamps and a larger badge.
      for (const minute of [2.6, 3.7, 4.8]) {
        await orders(id, minute, 9);
        await runCron();
        expect(await listIncidents({ status: ['open'] })).toHaveLength(0);
        expect(fetchMock).not.toHaveBeenCalled();
      }
      expect(await getIncident(old.id)).toMatchObject({ status: 'resolved', locationCode: KITCHEN });
      advanceTo(5.2);
      const confirmed = await edit(id, { action: 'confirm_binding', bindingConfirmationId: transfer.bindingConfirmationId });
      expect(confirmed).toMatchObject({ lastSeenAt: null, titleCount: null, waitingSince: null });
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
      await orders(id, 5.3, 2);
      expect((await getScreen(id))?.waitingSince).toBe(new Date(START + 5.3 * 60_000).toISOString());
      await orders(id, 6.1, 2);
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
      await orders(id, 6.5, 2);
      expect(await runCron()).toMatchObject({ opened: 1, escalated: 0 });
      const [current] = await listIncidents({ status: ['open'] });
      expect(current).toMatchObject({ kind: 'screen_waiting', locationCode: west.code, deviceId: id });
      expect(current.id).not.toBe(old.id);
      expect(fetchMock).not.toHaveBeenCalled();
      for (const minute of [7.6, 8.1, 8.6]) {
        await orders(id, minute, 2);
        await runCron();
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(checkCall(0, west.name, 'Comptoir B')).not.toContain('Test kitchen');
      expect(await readOutbox()).toMatchObject([{ incidentId: current.id, purpose: 'alert_shared_screen', ok: true }]);
    });

    it('detects and calls for an offline screen at the confirmed kitchen when its first report never arrives', async () => {
      const old = await activeKitchen();
      const id = old.deviceId!;
      advanceTo(2.4);
      const transfer = await edit(id, { locationCode: west.code, name: 'Comptoir B' });
      await runCron();
      advanceTo(5);
      await edit(id, { action: 'confirm_binding', bindingConfirmationId: transfer.bindingConfirmationId });
      advanceTo(6);
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
      expect(await listIncidents({ status: ['open'] })).toHaveLength(0);
      expect(fetchMock).not.toHaveBeenCalled();
      advanceTo(7.1);
      expect(await runCron()).toMatchObject({ opened: 1, escalated: 0 });
      const [down] = await listIncidents({ status: ['open'] });
      expect(down).toMatchObject({ kind: 'screen_down', severity: 'warning', locationCode: west.code, deviceId: id });
      expect(fetchMock).not.toHaveBeenCalled();
      advanceTo(11);
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 1 });
      expect(await getIncident(down.id)).toMatchObject({ severity: 'critical', locationCode: west.code });
      expect(await getIncident(old.id)).toMatchObject({ status: 'resolved', locationCode: KITCHEN });
      for (const minute of [12.1, 13.2]) {
        advanceTo(minute);
        await runCron();
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(checkCall(0, west.name, 'Comptoir B')).not.toContain('Test kitchen');
      expect(await readOutbox()).toMatchObject([{ incidentId: down.id, purpose: 'alert_shared_screen', ok: true }]);
    });

    it('opens a distinct incident and call for another store at the same kitchen when the whole transfer falls between checks', async () => {
      const old = await activeKitchen();
      const id = old.deviceId!;
      await orders(id, 3.1, 2);
      await runCron();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      checkCall(0, 'Test kitchen', 'Test platform screen');
      advanceTo(3.2);
      const transfer = await edit(id, { storeIds: ['fixture-store-b'], name: 'Comptoir B' });
      await edit(id, { action: 'confirm_binding', bindingConfirmationId: transfer.bindingConfirmationId });
      await orders(id, 3.4, 4);
      await orders(id, 4.5, 4);
      expect(await runCron()).toMatchObject({ opened: 1, resolved: 1, escalated: 0 });
      expect(await getIncident(old.id)).toMatchObject({ status: 'resolved', locationCode: KITCHEN });
      const [current] = await listIncidents({ status: ['open'] });
      expect(current).toMatchObject({ kind: 'screen_waiting', locationCode: KITCHEN, deviceId: id });
      expect(current.id).not.toBe(old.id);
      for (const minute of [5.6, 6.2, 6.8]) {
        await orders(id, minute, 4);
        await runCron();
      }
      expect(fetchMock).toHaveBeenCalledTimes(2);
      checkCall(1, 'Test kitchen', 'Comptoir B');
      expect((await readOutbox()).map((message) => message.incidentId).sort()).toEqual([old.id, current.id].sort());
    });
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
    const call = new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body));
    expect(call.get('To')).toBe(SHARED_PHONE);
    if (scenario.kind === 'screen_waiting' && scenario.platform === 'doordash') {
      expect(incident.title).toContain('2 notifications Android sur DoorDash « Test platform screen »');
      expect(incident.titleEn).toContain('2 Android notifications on DoorDash “Test platform screen”');
      expect(incident.detailEn).toContain('Check the app for orders');
      expect(call.get('Twiml')).toContain('2 notifications Android sur DoorDash');
    }

    expect(await tick(3)).toMatchObject({ opened: 0, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
    const updated = await getIncident(incident.id);
    expect(updated?.level).toBe(1);
    expect(updated?.steps.filter((step) => step.kind === 'sms')).toEqual(waitingSteps);
  });

  it('refreshes old order-only guidance on the same Android incident before calling', async () => {
    const { incident, tick } = await openScreenIncident({ platform: 'doordash', kind: 'screen_waiting', detectedAt: 2 });
    const old = {
      ...incident, title: '2 commande(s) en attente sur DoorDash', titleEn: '2 order(s) waiting on DoorDash',
      explanation: 'Nobody has accepted the orders.', suggestions: ['Accepter la commande dans l’écran de la plateforme'],
    };
    await getRepo().putDocs(INCIDENTS, [{ id: old.id, key: old.key, at: old.openedAt, data: old }]);
    await tick(1);
    const updated = await getIncident(old.id);
    expect(updated?.titleEn).toContain('2 Android notifications');
    expect(updated?.explanation).toContain('persistent notifications');
    expect(updated?.suggestions).toContain('Si une commande attend, l’accepter dans la plateforme');
    expect(updated?.steps.filter((step) => step.kind === 'opened')).toHaveLength(1);
  });

  it('keeps a waiting incident during unreadable Android counts and only calls after newly observed waiting', async () => {
    const { incident } = await openScreenIncident({ platform: 'doordash', kind: 'screen_waiting', detectedAt: 2 });
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    async function poll(minute: number, waiting: number | null) {
      advanceTo(minute);
      expect((await relayRequest({ id: incident.deviceId!, state: 'ok', mode: 'android', waiting })).status).toBe(200);
      return runCron();
    }
    for (let minute = 3; minute <= 14; minute++) {
      expect(await poll(minute, null)).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    }
    expect(await getScreen(incident.deviceId!)).toMatchObject({ titleCount: null, waitingSince: null });
    expect(await poll(15, 2)).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    expect(await getScreen(incident.deviceId!)).toMatchObject({ waitingSince: new Date(START + 15 * 60_000).toISOString() });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await poll(16, 2)).toMatchObject({ opened: 0, escalated: 1 });
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen' }]);
    expect(await poll(17, 0)).toMatchObject({ resolved: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('suspends a web waiting incident while the foreground is uncertain and times the next confirmed count', async () => {
    const { incident } = await openScreenIncident({ platform: 'ubereats', kind: 'screen_waiting', detectedAt: 2 });
    const id = incident.deviceId!;
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    for (let minute = 3; minute <= 14; minute++) {
      advanceTo(minute);
      const beat = { id, state: 'ok' as const, title: '(12) Old tab', waiting: 12, foregroundUncertain: true };
      expect((await relayRequest(beat)).status).toBe(200);
      expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    }
    expect(await getScreen(id)).toMatchObject({ foregroundUncertain: true, titleCount: null, pageTitle: null, waitingSince: null });
    advanceTo(15);
    await reportScreen(id, 'ubereats', 2);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    expect(await getScreen(id)).toMatchObject({ foregroundUncertain: false, waitingSince: new Date(START + 15 * 60_000).toISOString() });
    expect(fetchMock).not.toHaveBeenCalled();
    advanceTo(16);
    await reportScreen(id, 'ubereats', 2);
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 1 });
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen' }]);
    advanceTo(17);
    await reportScreen(id, 'ubereats', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('holds the same kitchen incident on a management page and resumes one call on a verified order list', async () => {
    const { incident } = await openScreenIncident({ platform: 'ubereats', kind: 'screen_waiting', detectedAt: 2 });
    const id = incident.deviceId!;
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const orders = 'https://merchants-beta.ubereats.com/';
    async function poll(minute: number, fields: Partial<Heartbeat['screens'][number]>) {
      advanceTo(minute);
      expect((await relayRequest({ id, state: 'ok', ...fields })).status).toBe(200);
      return runCron();
    }
    // Older browser agents report the raw title. A page of past orders and unread inbox messages both have badges.
    for (const [index, title] of ['(6) Orders', '(15) Messages', ''].entries()) {
      expect(await poll(3 + index, { url: 'https://merchants.ubereats.com/manager/orders', title, waiting: 6 }))
        .toMatchObject({ opened: 0, escalated: 0, resolved: 0 });
      expect(await getScreen(id)).toMatchObject({ orderCountUncertain: true, titleCount: null, waitingSince: null });
    }
    // A current agent saw a history filter that it omitted from the URL before sending its report.
    expect(await poll(6, { url: orders, title: '(3) Orders', orderCountUncertain: true }))
      .toMatchObject({ opened: 0, escalated: 0, resolved: 0 });
    expect(await poll(7, { url: orders, title: '(2) Orders' })).toMatchObject({ opened: 0, escalated: 0, resolved: 0 });
    expect(await getScreen(id)).toMatchObject({ orderCountUncertain: false, waitingSince: new Date(START + 7 * 60_000).toISOString() });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await poll(8, { url: orders, title: '(2) Orders' })).toMatchObject({ opened: 0, escalated: 1 });
    expect(await poll(9, { url: orders, title: '(2) Orders' })).toMatchObject({ opened: 0, escalated: 0 });
    expect(await poll(10, { url: orders, title: 'Orders' })).toMatchObject({ resolved: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen' }]);
    expect(await getIncident(incident.id)).toMatchObject({ locationCode: KITCHEN });
  });

  it('keeps an enrolled Skip portal reachable without opening a waiting incident and still detects a lost heartbeat', async () => {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, unacceptedAfterSec: 60, postToChat: false }, OWNER);
    const screen = await addScreen({ platform: 'skip', locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s05/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    for (let minute = 0; minute <= 5; minute++) {
      advanceTo(minute);
      await relayRequest({ id: screen.id, state: 'ok', url: 'https://restaurants.skipthedishes.com/', title: '(8) Orders' });
      expect(await runCron()).toMatchObject({ opened: 0, escalated: 0 });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    advanceTo(11);
    expect(await runCron()).toMatchObject({ opened: 1 });
    expect(await listIncidents({ status: ['open'] })).toMatchObject([{ kind: 'screen_down', locationCode: KITCHEN }]);
  });

  it('preserves the login incident while the active web window is unknown and calls once on confirmed login', async () => {
    await saveLocation({ code: KITCHEN, name: 'Test kitchen', address: '', active: true });
    await saveHours({ locations: { [KITCHEN]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 1, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ platform: 'ubereats', locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    const id = screen.id;
    const unknown = { id, state: 'ok' as const, foregroundUncertain: true, title: '(4) Background tab' };
    await relayRequest(unknown);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    advanceTo(1);
    await relayRequest({ id, state: 'login', title: 'Sign in' });
    expect(await runCron()).toMatchObject({ opened: 1 });
    const [incident] = await listIncidents({ status: ['open'] });
    for (let minute = 2; minute <= 6; minute++) {
      advanceTo(minute);
      await relayRequest(unknown);
      expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 0 });
    }
    expect(await getIncident(incident.id)).toMatchObject({ status: 'open', level: 0, locationCode: KITCHEN });
    expect(fetchMock).not.toHaveBeenCalled();
    advanceTo(7);
    await relayRequest({ id, state: 'login', title: 'Sign in' });
    fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0, escalated: 1 });
    expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen' }]);
    advanceTo(8);
    await relayRequest(unknown);
    await runCron();
    advanceTo(11);
    expect(await runCron()).toMatchObject({ opened: 0, resolved: 0 });
    expect((await getIncident(incident.id))?.titleEn).toContain('offline');
    advanceTo(12);
    await reportScreen(id, 'ubereats', 0);
    expect(await runCron()).toMatchObject({ resolved: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
    const claim = vi.spyOn(getRepo(), 'claimKv').mockRejectedValueOnce(new Error('Temporary database failure'));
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

  it('retries once when the first call reservation was saved but its reply was lost before dispatch', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const key = `watch:first-screen-call:${incident.id}`;
    const claimKv = repo.claimKv.bind(repo);
    const claim = vi.spyOn(repo, 'claimKv').mockImplementationOnce(async (key, value) => {
      expect(await claimKv(key, value)).toBe(true);
      throw new Error('Database acknowledgement was lost');
    });
    try {
      expect(await tick(1)).toMatchObject({ escalated: 1 });
      expect(await getIncident(incident.id)).toMatchObject({ level: 1, screenFirstCallPending: true });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await repo.getKv(key)).toBeNull();

      fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
      expect(await tick(2)).toMatchObject({ escalated: 1 });
      await tick(3);

      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
      expect(new URLSearchParams(String(fetchMock.mock.calls[0][1]?.body)).get('To')).toBe(SHARED_PHONE);
      expect((await getIncident(incident.id))?.screenFirstCallPending).toBeUndefined();
      expect(await readOutbox()).toMatchObject([{ incidentId: incident.id, purpose: 'alert_shared_screen', ok: true, ref: CALL_SID }]);
    } finally {
      claim.mockRestore();
    }
  });

  it('recovers the first call for an offline tablet without repeating the waiting screen call from a different kitchen', async () => {
    const otherKitchen = 'FIXTURE_SECOND_KITCHEN';
    for (const code of [KITCHEN, otherKitchen]) {
      await saveLocation({ code, name: code, address: '', active: true, phone: KITCHEN_PHONE });
    }
    await saveHours({ locations: { [KITCHEN]: allDayWeek(), [otherKitchen]: allDayWeek() }, brands: {}, holidays: [] });
    await saveWatchSettings({ enabled: true, screenAlertPhone: SHARED_PHONE, smsAfterMin: 1, unacceptedAfterSec: 60, postToChat: false, aiExplain: false }, OWNER);
    const screen = await addScreen({ name: 'Waiting screen', platform: 'doordash', locationCode: KITCHEN, viewUrl: 'https://relay.example.test/s01/' }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    const { device, cookie } = await enrollDevice({ name: 'Offline tablet', locationCode: otherKitchen }, OWNER);
    const response = await tabletHeartbeat(new Request(`${BASE}/devices/heartbeat`, {
      method: 'POST', headers: { cookie: cookie.split(';')[0], 'content-type': 'application/json' },
      body: JSON.stringify({ visible: true, soundOn: true }),
    }));
    expect(response.status).toBe(200);
    await reportScreen(screen.id, 'doordash', 0);
    // Current relays must keep reporting: a five-minute gap resets the Android waiting observation.
    for (const minute of [1, 2, 3, 4, 5, 6]) {
      advanceTo(minute);
      await reportScreen(screen.id, 'doordash', 2);
    }
    await runCron();

    const incidents = await listIncidents({ status: ['open'] });
    const tablet = incidents.find((incident) => incident.deviceId === device.id && incident.kind === 'device_offline');
    const waiting = incidents.find((incident) => incident.kind === 'screen_waiting' && incident.locationCode === KITCHEN);
    if (!tablet || !waiting) throw new Error('Expected independent tablet and screen incidents');
    expect(tablet.locationCode).toBe(otherKitchen);
    const key = `watch:first-screen-call:${tablet.id}`;
    const repo = getRepo();
    const claim = repo.claimKv.bind(repo);
    let loseReply = true;
    const spy = vi.spyOn(repo, 'claimKv').mockImplementation(async (name, value) => {
      const stored = await claim(name, value);
      if (stored && name === key && loseReply) {
        loseReply = false;
        throw new Error('Lost the tablet reservation acknowledgement');
      }
      return stored;
    });
    const secondSid = `CA${'3'.repeat(32)}`;
    try {
      fetchMock.mockResolvedValueOnce(Response.json({ sid: CALL_SID, status: 'queued' }, { status: 201 }));
      fetchMock.mockResolvedValueOnce(Response.json({ sid: secondSid, status: 'queued' }, { status: 201 }));
      for (const minute of [7, 8, 9]) {
        advanceTo(minute);
        await reportScreen(screen.id, 'doordash', 2);
        await runCron();
        if (minute === 7) {
          expect(await repo.getKv(key)).toBeNull();
          expect(await readOutbox()).toMatchObject([{ incidentId: waiting.id, ref: CALL_SID }]);
        }
      }
      expect(fetchMock.mock.calls.map(([, init]) => new URLSearchParams(String(init?.body)).get('To'))).toEqual([SHARED_PHONE, SHARED_PHONE]);
      const receipts = await readOutbox();
      expect(receipts).toHaveLength(2);
      expect(receipts).toEqual(expect.arrayContaining([
        expect.objectContaining({ incidentId: waiting.id, purpose: 'alert_shared_screen', ref: CALL_SID }),
        expect.objectContaining({ incidentId: tablet.id, purpose: 'alert_shared_screen', ref: secondSid }),
      ]));
    } finally {
      spy.mockRestore();
    }
  });

  it.each([
    { at: new Date(START + 7 * 60_000).toISOString() },
    { at: new Date(START + 7 * 60_000).toISOString(), id: 'another-reservation' },
  ])('keeps an existing first call reservation after a lost database reply (%j)', async (reservation) => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const key = `watch:first-screen-call:${incident.id}`;
    await repo.setKv(key, reservation);
    const claim = vi.spyOn(repo, 'claimKv').mockRejectedValueOnce(new Error('Database acknowledgement was lost'));
    try {
      await tick(1);
      expect(await getIncident(incident.id)).toMatchObject({ screenFirstCallPending: true });
      expect(await repo.getKv(key)).toEqual(reservation);
      await tick(2);
      expect(await repo.getKv(key)).toEqual(reservation);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await readOutbox()).toEqual([]);
    } finally {
      claim.mockRestore();
    }
  });

  it('keeps the first call reserved when database cleanup also fails', async () => {
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);
    const repo = getRepo();
    const key = `watch:first-screen-call:${incident.id}`;
    const claimKv = repo.claimKv.bind(repo);
    const claim = vi.spyOn(repo, 'claimKv').mockImplementationOnce(async (key, value) => {
      expect(await claimKv(key, value)).toBe(true);
      throw new Error('Database acknowledgement was lost');
    });
    const release = vi.spyOn(repo, 'releaseKvIf').mockRejectedValueOnce(new Error('Database unavailable'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await tick(1);
      expect(await getIncident(incident.id)).toMatchObject({ screenFirstCallPending: true });
      expect(await repo.getKv(key)).toMatchObject({ id: expect.any(String) });
      expect(warn).toHaveBeenCalledWith('[Watchtower] Could not confirm cleanup of a first screen call reservation.');
      await tick(2);
      expect(await repo.getKv(key)).toMatchObject({ id: expect.any(String) });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await readOutbox()).toEqual([]);
    } finally {
      warn.mockRestore();
      release.mockRestore();
      claim.mockRestore();
    }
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
    const { incident, tick } = await openScreenIncident(offlineScreen);
    await tick(1);
    const pending = structuredClone(await getIncident(incident.id));
    if (!pending) throw new Error('Expected an open screen incident');
    expect(pending.screenFirstCallPending).toBe(true);
    await saveWatchSettings({ screenAlertPhone: SHARED_PHONE }, OWNER);

    fetchMock.mockResolvedValueOnce(Response.json({ status: 'queued' }, { status: 201 }));
    expect(await tick(2)).toMatchObject({ escalated: 1 });
    const entries = await readOutbox();
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry).toMatchObject({ channel: 'call', incidentId: incident.id, ok: false, uncertain: true });
    expect(entry.ref).toBeUndefined();
    expect((await getIncident(incident.id))?.steps).toContainEqual(expect.objectContaining({ kind: 'call', ok: false, uncertain: true }));
    const status = await callStatus(ownerRequest(`messages/call-status?id=${entry.id}`), undefined);
    expect(status.status).toBe(404);

    const key = `watch:first-screen-call:${incident.id}`;
    const reservation = await getRepo().getKv(key);
    expect(reservation).not.toBeNull();
    await getRepo().putDocs(INCIDENTS, [{ id: pending.id, key: pending.key, at: pending.openedAt, data: pending }]);
    await tick(3);
    await tick(4);
    expect(await getRepo().getKv(key)).toEqual(reservation);
    expect(await readOutbox()).toEqual(entries);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${CALLS}.json`, expect.objectContaining({ method: 'POST' }));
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
    const manager = { id: screen.id, state: 'ok' as const, title: 'Orders', url: 'https://merchants.ubereats.com/manager/orders' };
    expect((await relayRequest(manager)).status).toBe(200);
    expect(await runCron()).toMatchObject({ resolved: 0, escalated: 0 });
    advanceTo(5);
    const current = { ...manager, url: 'https://merchants.ubereats.com/orders' };
    expect((await relayRequest(current)).status).toBe(200);
    expect(await runCron()).toMatchObject({ resolved: 1, escalated: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
