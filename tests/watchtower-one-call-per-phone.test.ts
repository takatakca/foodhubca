// From 12 to 16 December 2026 six relay screens went down together every day, and each one rang the same kitchen phone:
// six calls within two seconds, of which a phone can answer one. In memory, the phone provider is intercepted here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveLocation } from '../lib/foodhub/catalog';
import { allDayWeek, saveHours } from '../lib/foodhub/hours';
import { listOutbox } from '../lib/foodhub/notify';
import { getRepo } from '../lib/foodhub/repo';
import { addScreen, recordHeartbeat } from '../lib/foodhub/screens';
import { actOnIncident, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

const START = Date.parse('2026-11-26T17:00:00Z');
const OWNER = { username: 'owner', name: 'Fixture owner', source: 'dashboard' as const };
const NDG = { code: 'FIXTURE_NDG', name: 'Cuisine A', phone: '+15145550111' };
const STL = { code: 'FIXTURE_STL', name: 'Cuisine B', phone: '+15145550112' };
const MANAGER = '+15145550113';
const VOICE = 'https://voice.test';
const PLATFORMS = ['ubereats', 'doordash', 'skip'] as const;

let calls: URLSearchParams[];
let refusals: number;
const to = () => calls.map((c) => c.get('To'));
const spoken = (n: number) => String(calls[n].get('Twiml'));
const at = (minute: number) => vi.setSystemTime(START + minute * 60_000);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(0);
  for (const [key, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_TIMEZONE: 'America/Toronto', FOODHUB_MEV: 'off', TGTG_IMAP_HOST: '',
    FOODHUB_SCREENS_VIEW_HOSTS: 'relay.example.test',
    TWILIO_ACCOUNT_SID: 'fixture-account', TWILIO_AUTH_TOKEN: 'fixture-token', TWILIO_FROM: '+15145550110', TWILIO_BASE_URL: VOICE,
  })) vi.stubEnv(key, value);
  vi.stubGlobal('__foodhubMem', undefined);
  calls = [];
  refusals = 0;
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith(VOICE)) throw new Error('Fixture refuses any other request');
    if (url.endsWith('/Messages.json')) return Response.json({ sid: 'SM' + 'b'.repeat(32), status: 'queued' }, { status: 201 });
    calls.push(new URLSearchParams(String(init.body)));
    if (refusals-- > 0) return Response.json({ message: 'refused' }, { status: 400 });
    return Response.json({ sid: 'CA' + String(calls.length).padStart(32, '0'), status: 'queued' }, { status: 201 });
  });
  for (const kitchen of [NDG, STL]) await saveLocation({ ...kitchen, address: '', active: true });
  await saveHours({ locations: { [NDG.code]: allDayWeek(), [STL.code]: allDayWeek() }, brands: {}, holidays: [] });
  await saveWatchSettings({ enabled: true, screenAlertPhone: null, smsAfterMin: 1, callAfterMin: 5, ownerAfterMin: 90, postToChat: false, aiExplain: false }, OWNER);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Screens that answered once at minute 0, then went silent together. */
async function screens(kitchen: { code: string }, count: number) {
  const ids: string[] = [];
  for (let n = 1; n <= count; n++) {
    const screen = await addScreen({ name: `Écran ${kitchen.code.slice(-3)} ${n}`, platform: PLATFORMS[n % 3], locationCode: kitchen.code, viewUrl: `https://relay.example.test/s${n}/` }, OWNER);
    if ('error' in screen) throw new Error(screen.error);
    ids.push(screen.id);
    await recordHeartbeat({ screens: [{ id: screen.id, state: 'ok', title: 'Orders' }] });
  }
  return ids;
}
const watch = (minute: number) => { at(minute); return runWatch({ trigger: 'cron', force: true }); };
const notes = async () => (await listIncidents()).flatMap((i) => i.steps.filter((x) => x.kind === 'note').map((x) => x.message));

describe('one call per phone in a Watchtower pass', () => {
  it('rings the kitchen once for six screens lost together, and says how many more there are', async () => {
    await screens(NDG, 6);
    expect(await watch(6)).toMatchObject({ opened: 6 });
    expect(await watch(7)).toMatchObject({ escalated: 6 });
    expect(to()).toEqual([NDG.phone]);
    expect(spoken(0)).toContain('5 autres alertes du même type sont ouvertes');
    // Every alert keeps its own trace, and none of them rings again on its own.
    const incidents = await listIncidents({ status: ['open'] });
    expect(incidents.map((i) => i.level)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(incidents.filter((i) => i.steps.some((x) => x.kind === 'call' && x.ok))).toHaveLength(1);
    expect((await notes()).filter((m) => m?.includes('Un seul appel pour plusieurs alertes'))).toHaveLength(5);
    expect((await listOutbox()).filter((m) => m.channel === 'call')).toHaveLength(1);
    await watch(8);
    await watch(9);
    expect(calls).toHaveLength(1);
  });

  it('says nothing more for a single alert', async () => {
    await screens(NDG, 1);
    await watch(6);
    await watch(7);
    expect(to()).toEqual([NDG.phone]);
    expect(spoken(0)).not.toMatch(/autre alerte|autres alertes/);
    expect(await notes()).toEqual([]);
  });

  it('rings each kitchen on its own phone and counts only its own screens', async () => {
    await screens(NDG, 3);
    await screens(STL, 2);
    await watch(6);
    await watch(7);
    expect(to().sort()).toEqual([NDG.phone, STL.phone]);
    const [ndg, stl] = [NDG, STL].map((k) => spoken(calls.findIndex((c) => c.get('To') === k.phone)));
    expect(ndg).toContain('2 autres alertes du même type sont ouvertes');
    expect(stl).toContain('1 autre alerte du même type est ouverte');
  });

  it('rings a phone shared by two kitchens once', async () => {
    await saveLocation({ ...STL, phone: NDG.phone, address: '', active: true });
    await screens(NDG, 3);
    await screens(STL, 3);
    await watch(6);
    await watch(7);
    expect(to()).toEqual([NDG.phone]);
    expect(spoken(0)).toContain('5 autres alertes');
  });

  it('tries the next alert when the provider refused the first call', async () => {
    refusals = 1;
    await screens(NDG, 4);
    await watch(6);
    await watch(7);
    expect(to()).toEqual([NDG.phone, NDG.phone]);
    expect((await notes()).filter((m) => m?.includes('Un seul appel'))).toHaveLength(2);
  });

  it('keeps a separate call for orders waiting on a screen', async () => {
    const [first] = await screens(NDG, 3);
    at(5);
    await recordHeartbeat({ screens: [{ id: first, state: 'ok', title: '(2) Orders' }] });
    await watch(6);
    at(7);
    await recordHeartbeat({ screens: [{ id: first, state: 'ok', title: '(2) Orders' }] });
    await watch(7);
    at(8.1);
    await recordHeartbeat({ screens: [{ id: first, state: 'ok', title: '(2) Orders' }] });
    await watch(8.1);
    const kinds = new Map((await listIncidents({ status: ['open'] })).map((i) => [i.id, i.kind]));
    const rung = (await listOutbox()).filter((m) => m.channel === 'call').map((m) => kinds.get(m.incidentId!));
    expect(rung.sort()).toEqual(['screen_down', 'screen_waiting']);
  });

  it('still rings once per order when two orders wait together', async () => {
    const placed = new Date(START - 4 * 60_000).toISOString();
    for (const n of [1, 2]) {
      await getRepo().insertOrderIfNew({
        channel: 'doordash', marketplace: 'doordash', externalOrderId: `fixture-order-${n}`, channelStoreId: 'fixture-store',
        locationCode: NDG.code, fulfillment: 'delivery', placedAt: placed, createdAt: placed, currency: 'CAD',
        subtotal: 10, tax: 0, total: 10, tip: 0, deliveryFee: 0, discount: 0, lines: [], raw: {},
      });
    }
    await watch(0);
    await watch(1);
    expect(to()).toEqual([NDG.phone, NDG.phone]);
    expect(spoken(0)).not.toMatch(/autre alerte|autres alertes/);
  });

  it('rings a manager once for the whole outage and leaves out the alert somebody took', async () => {
    await getRepo().saveUser({ username: 'fixture-manager', name: 'Fixture manager', role: 'manager', locations: [NDG.code], passwordHash: 'x', active: true, phone: MANAGER, lastLoginAt: null, prefs: { alertCall: true, alertSms: true } } as never);
    await screens(NDG, 6);
    await watch(6);
    await watch(7);
    const [taken] = await listIncidents({ status: ['open'] });
    await actOnIncident(taken.id, 'ack', OWNER);
    await watch(11.5);
    expect(to().filter((n) => n === MANAGER)).toHaveLength(1);
    expect(spoken(to().indexOf(MANAGER))).toContain('4 autres alertes du même type sont ouvertes');
  });
});
