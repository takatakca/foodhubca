import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/foodhub/watch/test/route';
import type { Actor } from '../lib/foodhub/activity';
import { hashPassword, sessionCookieFor } from '../lib/foodhub/auth';
import { seedCatalog } from '../lib/foodhub/catalog';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import * as notifications from '../lib/foodhub/notify';
import { getRepo } from '../lib/foodhub/repo';
import { getWatchSettings, listIncidents, saveWatchSettings } from '../lib/foodhub/watch/engine';

const URL = 'https://hub.example.test/api/foodhub/watch/test';
const PASSWORD = 'shared-call-preview-test-password';
const SHARED = '+15145550124';
const PROFILE = '+15145550125';
const OWNER: Actor = { username: 'owner', name: 'Test owner', source: 'dashboard' };
const fetchMock = vi.fn<typeof fetch>();

function basic(username: string) {
  return { authorization: `Basic ${Buffer.from(`${username}:${PASSWORD}`).toString('base64')}` };
}

async function preview(headers: HeadersInit = basic('owner')) {
  const response = await GET(new Request(`${URL}?to=${encodeURIComponent(PROFILE)}`, { headers }), undefined);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  return response;
}

async function fourKitchens(phones: (string | null)[] = [SHARED, '(514) 555-0124', null, null]) {
  const kitchens = [
    { code: 'A1', name: 'Kitchen A' }, { code: 'B2', name: 'Kitchen B' },
    { code: 'C3', name: 'Kitchen C' }, { code: 'D4', name: 'Kitchen D' },
  ];
  await getRepo().setKv('catalog', { locations: [
    ...seedCatalog().locations.map(({ code }) => ({ code, active: false })),
    ...kitchens.map((kitchen, i) => ({ ...kitchen, phone: phones[i], active: true })),
    { code: 'E5', name: 'Retired', active: false, phone: PROFILE },
  ] });
  return kitchens;
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubEnv('SESSION_SECRET', 'synthetic-session-secret-for-shared-phone-preview');
  vi.stubEnv('TWILIO_ACCOUNT_SID', `AC${'1'.repeat(32)}`);
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'synthetic-shared-phone-preview-token');
  vi.stubEnv('TWILIO_FROM', '+15145550126');
  vi.stubEnv('TWILIO_BASE_URL', 'https://twilio.example.test');
  vi.stubGlobal('__foodhubMem', undefined);
  fetchMock.mockReset();
  fetchMock.mockRejectedValue(new Error('External traffic was not expected in the preview test'));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Shared screen call preview', () => {
  it('uses the saved shared number for both checks and leaves Watchtower records untouched', async () => {
    await saveWatchSettings({ screenAlertPhone: '514 555-0124' }, OWNER);
    const calls = vi.spyOn(notifications, 'placeCall');
    const before = await getWatchSettings();
    const activity = await getRepo().listActivity();
    const response = await preview();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true, callConfigured: true, checks: [
        { kind: 'screen_down', state: 'simulated', destination: '+1••••••0124' },
        { kind: 'screen_waiting', state: 'simulated', destination: '+1••••••0124' },
      ],
    });
    expect(calls).toHaveBeenCalledTimes(2);
    for (const call of calls.mock.results) {
      await expect(call.value).resolves.toMatchObject({ channel: 'call', ok: true, ref: 'simulated' });
    }
    expect(await getWatchSettings()).toEqual(before);
    expect(await getRepo().listActivity()).toEqual(activity);
    expect(await getRepo().getKv('watch:last')).toBeNull();
    expect(await notifications.listOutbox()).toEqual([]);
    expect(await listIncidents()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows missing shared configuration instead of choosing a phone from the request', async () => {
    const response = await preview();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true, callConfigured: true, checks: [
        { kind: 'screen_down', state: 'missing-number', destination: null },
        { kind: 'screen_waiting', state: 'missing-number', destination: null },
      ],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the rule enablement and escalation independently, then respects the global switch', async () => {
    const rules = (await getWatchSettings()).rules;
    rules.screen_down = { enabled: false, escalate: true };
    rules.screen_waiting = { enabled: true, escalate: false };
    await saveWatchSettings({ screenAlertPhone: SHARED, rules }, OWNER);
    expect(await (await preview()).json()).toMatchObject({ checks: [
      { kind: 'screen_down', state: 'rule-off', destination: null },
      { kind: 'screen_waiting', state: 'rule-off', destination: null },
    ] });
    await saveWatchSettings({ enabled: false }, OWNER);
    expect(await (await preview()).json()).toMatchObject({ checks: [
      { kind: 'screen_down', state: 'watch-off', destination: null },
      { kind: 'screen_waiting', state: 'watch-off', destination: null },
    ] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('simulates the saved destination while reporting missing Twilio configuration separately', async () => {
    await saveWatchSettings({ screenAlertPhone: SHARED }, OWNER);
    vi.stubEnv('TWILIO_AUTH_TOKEN', undefined);
    expect(await (await preview()).json()).toMatchObject({ callConfigured: false, checks: [
      { kind: 'screen_down', state: 'simulated', destination: '+1••••••0124' },
      { kind: 'screen_waiting', state: 'simulated', destination: '+1••••••0124' },
    ] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires an account-wide owner session apart from any enrolled tablet session', async () => {
    const passwordHash = hashPassword(PASSWORD);
    const globalOwner = await getRepo().saveUser({ username: 'test-owner', name: 'Test owner', active: true, role: 'owner', locations: [], passwordHash });
    await getRepo().saveUser({ username: 'scoped-owner', name: 'Scoped owner', active: true, role: 'owner', locations: ['TEST'], passwordHash });
    await getRepo().saveUser({ username: 'manager', name: 'Test manager', active: true, role: 'manager', locations: [], passwordHash });
    const { device } = await enrollDevice({ name: 'Test tablet', locationCode: 'TEST' }, OWNER);
    const cookie = (await sessionCookieFor(globalOwner, 'pin', device.id)).split(';')[0];
    expect((await preview({})).status).toBe(401);
    expect((await preview(basic('manager'))).status).toBe(403);
    expect((await preview(basic('scoped-owner'))).status).toBe(403);
    expect((await preview({ cookie })).status).toBe(403);
    expect((await preview(basic('test-owner'))).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('compares effective destinations across four active kitchens without sending a call or disclosing numbers', async () => {
    const kitchens = await fourKitchens();
    const result = await (await preview()).json();
    expect(result.coverage).toEqual({
      watchEnabled: true, rules: { device_offline: true, screen_down: true, screen_waiting: true },
      kitchens: kitchens.map((kitchen, i) => ({ ...kitchen, route: i < 2 ? 'kitchen' : 'missing' })),
      distinctDestinations: 1,
    });
    await saveWatchSettings({ screenAlertPhone: PROFILE }, OWNER);
    const shared = await (await preview()).json();
    expect(shared.coverage).toEqual({
      ...result.coverage, kitchens: kitchens.map((kitchen) => ({ ...kitchen, route: 'shared' })),
    });
    for (const body of [result, shared]) {
      for (const value of [SHARED, PROFILE, '(514) 555-0124', 'Retired']) {
        expect(JSON.stringify(body)).not.toContain(value);
      }
      expect(JSON.stringify(body.coverage)).not.toContain('••');
    }
    expect(await notifications.listOutbox()).toEqual([]);
    expect(await listIncidents()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses full normalized numbers to distinguish kitchens and reports invalid legacy numbers', async () => {
    const kitchens = await fourKitchens([SHARED, '+14165550124', 'legacy-invalid', null]);
    const rules = (await getWatchSettings()).rules;
    rules.device_offline = { enabled: false, escalate: true };
    rules.screen_waiting = { enabled: true, escalate: false };
    await saveWatchSettings({ rules, enabled: false }, OWNER);
    vi.stubEnv('TWILIO_AUTH_TOKEN', undefined);
    const result = await (await preview()).json();
    expect(result.callConfigured).toBe(false);
    expect(result.coverage).toEqual({
      watchEnabled: false, rules: { device_offline: false, screen_down: true, screen_waiting: false },
      kitchens: kitchens.map((kitchen, i) => ({ ...kitchen, route: ['kitchen', 'kitchen', 'invalid', 'missing'][i] })),
      distinctDestinations: 2,
    });
    expect(await notifications.listOutbox()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports an empty active catalog separately from an unreadable catalog', async () => {
    await getRepo().setKv('catalog', { locations: seedCatalog().locations.map(({ code }) => ({ code, active: false })) });
    expect((await (await preview()).json()).coverage).toMatchObject({ kitchens: [], distinctDestinations: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['catalog', 'watch:settings'])('shows unknown coverage when %s fails while preserving available facts', async (failedKey) => {
    const kitchens = await fourKitchens();
    await saveWatchSettings({ screenAlertPhone: SHARED }, OWNER);
    const repo = getRepo();
    const read = repo.getKv.bind(repo);
    const lookup = vi.spyOn(repo, 'getKv').mockImplementation(async (key) => {
      if (key === failedKey) throw new Error('Synthetic read failure');
      return read(key);
    });
    try {
      const result = await (await preview()).json();
      expect(result.coverage.distinctDestinations).toBeNull();
      if (failedKey === 'catalog') {
        expect(result.coverage).toMatchObject({ kitchens: null, watchEnabled: true, rules: { device_offline: true } });
        expect(result.checks).toHaveLength(2);
      } else {
        expect(result.coverage).toMatchObject({
          watchEnabled: null, rules: null, kitchens: kitchens.map((kitchen) => ({ ...kitchen, route: 'unknown' })),
        });
        expect(result.checks).toEqual([]);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
  });

  it('keeps the existing POST call test on the signed-in profile phone', async () => {
    await getRepo().saveUser({ username: 'test-owner', name: 'Test owner', role: 'owner', locations: [], active: true, phone: PROFILE, passwordHash: hashPassword(PASSWORD) });
    await saveWatchSettings({ screenAlertPhone: SHARED }, OWNER);
    expect(await (await preview(basic('test-owner'))).json()).toMatchObject({ checks: [
      { destination: '+1••••••0124' }, { destination: '+1••••••0124' },
    ] });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(Response.json({ sid: `CA${'a'.repeat(32)}` }, { status: 201 }));
    const response = await POST(new Request(URL, { method: 'POST', headers: basic('test-owner'), body: JSON.stringify({ channel: 'call' }) }), undefined);
    expect(await response.json()).toMatchObject({ ok: true, result: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [providerUrl, init] = fetchMock.mock.calls[0];
    expect(providerUrl).toBe(`https://twilio.example.test/2010-04-01/Accounts/AC${'1'.repeat(32)}/Calls.json`);
    expect(new URLSearchParams(String(init?.body)).get('To')).toBe(PROFILE);
  });
});
