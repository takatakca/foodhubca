import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/foodhub/incidents/route';
import { GET as pulse } from '../app/api/foodhub/pulse/route';
import { buildPulse } from '../lib/foodhub/pulse';
import { hashPassword, sessionCookieFor } from '../lib/foodhub/auth';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import { getRepo } from '../lib/foodhub/repo';
import { INCIDENTS } from '../lib/foodhub/watch/engine';
import type { Incident } from '../lib/foodhub/watch/types';

// Do not start the production background work scheduled by the pulse route.
vi.mock('next/server', async importOriginal => ({ ...await importOriginal<typeof import('next/server')>(), after: vi.fn() }));

const NOW = Date.parse('2026-12-02T14:00:00Z');
const DAY = 86_400_000;
const PASSWORD = 'fixture-deeplink-password';
const owner = { authorization: `Basic ${Buffer.from(`owner:${PASSWORD}`).toString('base64')}` };
const incidentA = '00000000-0000-4000-8000-000000000001';
const incidentB = '00000000-0000-4000-8000-000000000002';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubEnv('SESSION_SECRET', 'fixture-incident-deeplink');
  vi.stubGlobal('__foodhubMem', undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function doc(id: string, locationCode: string, age = 0, status: Incident['status'] = 'open') {
  const at = new Date(NOW - age).toISOString();
  const data: Incident = {
    id, key: `device_offline:${id}`, kind: 'device_offline', severity: 'critical', status,
    title: 'Tablette de test', titleEn: 'Test tablet', locationCode,
    openedAt: at, updatedAt: at, lastSeenAt: at, level: 1, steps: [], count: 1,
  };
  return { id, key: data.key, at, data };
}

async function read(query: string, headers: HeadersInit = owner) {
  const response = await GET(new Request(`https://foodhub.example.test/api/foodhub/incidents?${query}`, { headers }), undefined);
  expect(response.status).toBe(200);
  return (await response.json()).incidents as Incident[];
}

function outage(id: string, location: string, status: Incident['status'] = 'open', age = 4 * DAY) {
  const record = doc(id, location, age, status);
  record.data.kind = 'screen_down';
  record.key = record.data.key = 'screen_down:' + id;
  record.data.deviceId = id;
  return record;
}

it('keeps all six ongoing outages visible beyond three days without expanding fixed history', async () => {
  const screens = ['s01', 's02', 's09', 's10', 's15', 's16'].map(id => outage(id, 'NORTH'));
  screens[1].data.status = 'acknowledged';
  screens[2].data.kind = 'screen_waiting';
  screens[2].key = screens[2].data.key = 'screen_waiting:s09';
  screens[5] = outage('s16', 'NORTH', 'open', 3 * DAY);
  const stale = doc('old-order', 'NORTH', 5 * DAY);
  stale.data.kind = 'order_unseen';
  await getRepo().putDocs(INCIDENTS, [...screens, stale, outage('fixed', 'NORTH', 'resolved'),
    outage('other', 'SOUTH'), outage('muted', 'NORTH', 'snoozed'), outage('recent', 'NORTH', 'resolved', DAY)]);
  const query = 'days=3&locations=NORTH&activeScreens=1';
  const ids = (await read(query)).map(i => i.id).sort();
  expect(ids).toEqual(['muted', 'recent', 's01', 's02', 's09', 's10', 's15', 's16']);
  expect((await read(query + '&status=open')).map(i => i.id).sort()).toEqual(['s01', 's09', 's10', 's15', 's16']);
  expect((await read(query + '&status=resolved')).map(i => i.id)).toEqual(['recent']);
  expect(await read('days=3&id=s01')).toEqual([]);
  expect((await read('days=30&id=s01')).map(i => i.id)).toEqual(['s01']);
  expect((await buildPulse({ locationCodes: ['NORTH'] })).incidents).toMatchObject({ open: 6, critical: 6 });
  expect((await buildPulse({ locationCodes: ['SOUTH'] })).incidents).toMatchObject({ open: 1, critical: 1 });
});

it('does not let 500 more recent records bury an open screen or duplicate a recent one', async () => {
  const fixed = Array.from({ length: 500 }, (_, n) => doc('fixed-' + n, 'NORTH', DAY, 'resolved'));
  await getRepo().putDocs(INCIDENTS, [...fixed, outage('waiting', 'NORTH', 'open', 2 * DAY),
    outage('recent', 'NORTH', 'open', 0), outage('outside', 'SOUTH', 'open', 2 * DAY)]);
  const alerts = await read('days=3&locations=NORTH&activeScreens=1');
  expect(alerts.filter(i => i.status === 'open').map(i => i.id)).toEqual(['recent', 'waiting']);
  expect((await buildPulse({ locationCodes: ['NORTH'] })).incidents).toMatchObject({ open: 2, critical: 2 });
});

it('loads the linked resolved alert beyond the newest 500 while keeping status and date filters', async () => {
  const target = doc(incidentA, 'NORTH', 4 * DAY, 'resolved');
  const recents = Array.from({ length: 500 }, (_, n) => doc(`recent-${n}`, 'SOUTH'));
  await getRepo().putDocs(INCIDENTS, [target, ...recents]);

  const listing = await read('days=30');
  expect(listing).toHaveLength(500);
  expect(listing.some((i) => i.id === incidentA)).toBe(false);
  expect(await read(`days=30&status=resolved&id=${incidentA}`)).toEqual([target.data]);
  expect(await read(`days=3&id=${incidentA}`)).toEqual([]);
  expect(await read(`days=30&status=open&id=${incidentA}`)).toEqual([]);
});

it('opens links from a staff account or a paired tablet only in their kitchens', async () => {
  const north = doc(incidentA, 'NORTH');
  const south = doc(incidentB, 'SOUTH');
  const repo = getRepo();
  await repo.putDocs(INCIDENTS, [north, south]);
  const manager = await repo.saveUser({
    username: 'north-manager', name: 'North', role: 'manager', locations: ['NORTH'], active: true, passwordHash: hashPassword(PASSWORD),
  });
  const header = { authorization: `Basic ${Buffer.from(`${manager.username}:${PASSWORD}`).toString('base64')}` };
  expect(await read(`id=${incidentA}`, header)).toEqual([north.data]);
  expect(await read(`id=${incidentB}`, header)).toEqual([]);
  expect(await read(`id=${incidentA}&locations=SOUTH`, header)).toEqual([]);

  const { device } = await enrollDevice({ name: 'North tablet', locationCode: 'NORTH' }, { username: 'owner', name: 'Owner', source: 'dashboard' });
  const regional = await repo.saveUser({ ...manager, username: 'regional-manager', locations: ['NORTH', 'SOUTH'] });
  const cookie = (await sessionCookieFor(regional, 'pin', device.id)).split(';')[0];
  expect(await read(`id=${incidentA}`, { cookie })).toEqual([north.data]);
  expect(await read(`id=${incidentB}`, { cookie })).toEqual([]);
  await repo.putDocs(INCIDENTS, [outage('north-screen', 'NORTH'), outage('south-screen', 'SOUTH')]);
  const query = 'days=3&activeScreens=1';
  for (const headers of [header, { cookie }]) {
    expect((await read(query, headers)).map(i => i.id).sort()).toEqual([incidentA, 'north-screen']);
    expect(await read(query + '&locations=SOUTH', headers)).toEqual([]);
    const response = await pulse(new Request('https://foodhub.example.test/api/foodhub/pulse', { headers }), undefined);
    expect(response.status).toBe(200);
    const { incidents } = await response.json();
    expect(incidents.open).toBe(2);
    expect(incidents.top.map((i: Incident) => i.id).sort()).toEqual([incidentA, 'north-screen']);
  }
});
