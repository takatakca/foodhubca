import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveLocation } from '../lib/foodhub/catalog';
import { listOutbox } from '../lib/foodhub/notify';
import { getRepo } from '../lib/foodhub/repo';
import { getIncident, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

const START = Date.parse('2026-11-28T17:00:00Z');
const LOCATION = 'TEST_CATALOG';
const KITCHEN_PHONE = '+15145550103';
const MANAGER_PHONE = '+15145550104';
const SHARED_SCREEN_PHONE = '+15145550105';
const provider = vi.fn<typeof fetch>();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  for (const [key, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_TIMEZONE: 'America/Toronto',
    TWILIO_ACCOUNT_SID: 'fixture-account', TWILIO_AUTH_TOKEN: 'fixture-token',
    TWILIO_FROM: '+15145550102', TWILIO_BASE_URL: 'http://127.0.0.1:1',
  })) vi.stubEnv(key, value);
  vi.stubGlobal('__foodhubMem', undefined);
  provider.mockReset().mockImplementation(async (url) => {
    const call = String(url).endsWith('/Calls.json');
    return Response.json({ sid: (call ? 'CA' : 'SM') + 'a'.repeat(32), status: 'queued' }, { status: 201 });
  });
  vi.stubGlobal('fetch', provider);
  await saveWatchSettings({
    smsAfterMin: 1, callAfterMin: 60, ownerAfterMin: 90,
    screenAlertPhone: SHARED_SCREEN_PHONE, postToChat: false, aiExplain: false,
  }, { name: 'Fixture owner', username: 'owner', source: 'dashboard' });
  await getRepo().saveUser({
    username: 'fixture-manager', name: 'Fixture manager', role: 'manager', locations: [LOCATION],
    phone: MANAGER_PHONE, active: true, prefs: { onDuty: true, alertSms: true },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function openWaitingOrder(phone?: string) {
  await saveLocation({ code: LOCATION, name: 'Fixture kitchen', address: '', active: true, phone });
  const at = new Date(START - 4 * 60_000).toISOString();
  const { order } = await getRepo().insertOrderIfNew({
    channel: 'doordash', marketplace: 'doordash', externalOrderId: 'fixture-order', channelStoreId: 'fixture-store',
    locationCode: LOCATION, fulfillment: 'delivery', placedAt: at, createdAt: at, currency: 'CAD',
    subtotal: 10, tax: 0, total: 10, tip: 0, deliveryFee: 0, discount: 0, lines: [], raw: {},
  });
  await runWatch({ force: true });
  const incident = (await listIncidents()).find((i) => i.kind === 'order_unaccepted' && i.orderId === order.id);
  if (!incident) throw new Error('Missing waiting-order incident');
  return { order, incident };
}

function failCatalog(reads = Infinity) {
  const repo = getRepo();
  const read = repo.getKv.bind(repo);
  return vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
    if (key === 'catalog' && reads-- > 0) throw new Error('Fixture catalog unavailable');
    return read(key);
  });
}

function tick(minutes: number) {
  vi.setSystemTime(START + minutes * 60_000);
  return runWatch({ force: true });
}

async function expectMessages(incidentId: string, called: boolean) {
  const requests = provider.mock.calls.map(([url, options]) => ({
    path: new URL(String(url)).pathname.split('/').at(-1),
    method: options?.method,
    to: new URLSearchParams(String(options?.body)).get('To'),
  }));
  expect(requests.filter((r) => r.path === 'Messages.json')).toEqual([{ path: 'Messages.json', method: 'POST', to: MANAGER_PHONE }]);
  expect(requests.filter((r) => r.path === 'Calls.json')).toEqual(called ? [{ path: 'Calls.json', method: 'POST', to: KITCHEN_PHONE }] : []);
  const entries = await listOutbox();
  expect(entries.filter((e) => e.channel === 'sms')).toMatchObject([{ incidentId, purpose: 'alert', ok: true }]);
  expect(entries.filter((e) => e.channel === 'call')).toMatchObject(called ? [{ incidentId, purpose: 'alert_kitchen', ok: true }] : []);
}

describe('Waiting DoorDash order when the kitchen phone catalog is unavailable', () => {
  it('recovers one attributed call after the catalog returns and the reservation acknowledgement is lost', async () => {
    const { incident } = await openWaitingOrder(KITCHEN_PHONE);
    const catalogFailure = failCatalog();
    await tick(1);
    await expectMessages(incident.id, false);
    catalogFailure.mockRestore();

    const repo = getRepo();
    const callKey = `watch:first-kitchen-call:${incident.id}`;
    const claim = repo.claimKv.bind(repo);
    const interrupted = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const inserted = await claim(key, value);
      if (key === callKey && inserted) {
        interrupted.mockRestore();
        throw new Error('Fixture lost the reply after committing the reservation');
      }
      return inserted;
    });
    await tick(2);
    await expectMessages(incident.id, false);
    expect((await getIncident(incident.id))?.kitchenFirstCallPending).toBe(true);
    await tick(3);
    await tick(4);
    await expectMessages(incident.id, true);
    expect((await getIncident(incident.id))?.kitchenFirstCallPending).toBeUndefined();
  });

  it('calls the assigned kitchen during the first escalation if the second catalog read succeeds', async () => {
    const { incident } = await openWaitingOrder(KITCHEN_PHONE);
    failCatalog(1);
    await tick(1);
    await expectMessages(incident.id, true);
    await tick(2);
    await expectMessages(incident.id, true);
  });

  it('sends one manager SMS during the outage and one kitchen call when the catalog recovers', async () => {
    const { incident } = await openWaitingOrder(KITCHEN_PHONE);
    const failure = failCatalog();
    await tick(1);
    await tick(2);
    await expectMessages(incident.id, false);
    failure.mockRestore();
    await tick(3);
    await tick(4);
    await expectMessages(incident.id, true);
  });

  it('clears a pending call when the recovered catalog confirms this kitchen has no phone', async () => {
    const { incident } = await openWaitingOrder();
    const failure = failCatalog();
    await tick(1);
    failure.mockRestore();
    await tick(2);
    await saveLocation({ code: LOCATION, name: 'Fixture kitchen', address: '', active: true, phone: KITCHEN_PHONE });
    await tick(3);
    await expectMessages(incident.id, false);
  });

  it('does not make a delayed call after the kitchen has accepted and seen the order', async () => {
    const { order, incident } = await openWaitingOrder(KITCHEN_PHONE);
    const failure = failCatalog();
    await tick(1);
    const seenAt = new Date().toISOString();
    await getRepo().updateOrder(order.id, {
      status: 'accepted', timeline: { seenAt, readyTarget: new Date(START + 30 * 60_000).toISOString() },
    });
    await tick(2);
    expect((await getIncident(incident.id))?.status).toBe('resolved');
    failure.mockRestore();
    await tick(3);
    await expectMessages(incident.id, false);
  });
});
