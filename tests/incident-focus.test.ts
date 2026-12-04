import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../app/api/foodhub/incidents/route';
import { hashPassword, sessionCookieFor } from '../lib/foodhub/auth';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import { getRepo } from '../lib/foodhub/repo';
import { INCIDENTS } from '../lib/foodhub/watch/engine';
import type { Incident } from '../lib/foodhub/watch/types';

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
});
