import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AlertsView } from '../app/(console)/alerts/alerts-view';
import { GET } from '../app/api/foodhub/incidents/route';
import { hashPassword } from '../lib/foodhub/auth';
import { buildPulse } from '../lib/foodhub/pulse';
import { getRepo } from '../lib/foodhub/repo';
import { INCIDENTS } from '../lib/foodhub/watch/engine';
import type { Incident } from '../lib/foodhub/watch/types';

const page = vi.hoisted(() => ({ query: '', incidents: [] as Incident[] }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(page.query) }));
vi.mock('@/components/live/scoped-incidents', () => ({ useScopedIncidents: () => ({ list: page.incidents, filtered: false, reload: vi.fn() }) }));
vi.mock('@/components/live/pulse', () => ({ usePulse: () => ({ setSite: vi.fn() }), refreshEverything: vi.fn(), useScopeHref: () => (href: string) => href }));
vi.mock('@/components/shell/scope-switcher', () => ({ useScopeLabel: () => ({ words: 'Synthetic kitchen' }) }));
vi.mock('@/components/shell/viewer', () => ({
  useViewer: () => ({ viewer: {}, can: () => false, allLocations: false, full: false, locName: () => 'Synthetic kitchen' }),
  shortLoc: (label: string) => label,
}));
vi.mock('@/components/ui/toast', () => ({ useToast: () => ({}) }));
vi.mock('@/lib/i18n/client', () => ({ useI18n: () => ({ t: (_fr: string, en: string) => en, lang: 'en', loc: 'en-CA' }), useProduct: () => ({ name: 'Food Hub' }) }));

const PASSWORD = 'synthetic-incident-proof-password';
const TARGET = '00000000-0000-4000-8000-000000000002';
const START = Date.parse('2026-11-26T22:00:00Z');
const DAY = 24 * 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubGlobal('__foodhubMem', undefined);
  page.query = '';
  page.incidents = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function doc(id: string, { age = 1, locationCode = 'TEST_A', status = 'open', kind = 'device_offline', title = 'Unrelated open alert' }: {
  age?: number; locationCode?: string; status?: Incident['status']; kind?: Incident['kind']; title?: string;
} = {}) {
  const at = new Date(START - age).toISOString();
  const data: Incident = {
    id, key: `${kind}:${id}`, kind, severity: 'critical', status,
    title, titleEn: title, locationCode, openedAt: at, updatedAt: at, lastSeenAt: at, level: 1, steps: [], count: 1,
  };
  return { id, key: data.key, at, data };
}

async function get(query: string, username: string | null = 'owner') {
  const headers = username ? { authorization: `Basic ${Buffer.from(`${username}:${PASSWORD}`).toString('base64')}` } : undefined;
  return GET(new Request(`https://foodhub.example.test/api/foodhub/incidents?${query}`, { headers }), undefined);
}

it('loads a permitted fixed incident by ID beyond the newest 500 without expanding the list', async () => {
  const repo = getRepo();
  const target = doc(TARGET, { age: 4 * DAY, status: 'resolved' });
  await repo.putDocs(INCIDENTS, [target, ...Array.from({ length: 500 }, (_, n) => doc(`newer-${n}`))]);

  const listing = await (await get('days=30')).json();
  expect(listing.incidents).toHaveLength(500);
  expect(listing.incidents).not.toContainEqual(expect.objectContaining({ id: TARGET }));
  const exact = await get(`days=30&id=${TARGET}`);
  expect(exact.status).toBe(200);
  expect(await exact.json()).toMatchObject({ incidents: [{ id: TARGET, status: 'resolved' }] });
});

it('preserves exact lookup authorization, location, status, age and private reservation data', async () => {
  const repo = getRepo();
  const target = doc(TARGET, { age: 4 * DAY, status: 'resolved' });
  const other = doc('00000000-0000-4000-8000-000000000003', { locationCode: 'TEST_B' });
  target.data.successorDetection = {
    locationCode: 'TEST_B', title: 'Private destination', titleEn: 'Private destination', severity: 'critical', lastSeenAt: target.at,
  };
  await repo.putDocs(INCIDENTS, [target, other]);
  await repo.saveUser({ username: 'manager', name: 'Synthetic manager', role: 'manager', locations: ['TEST_A'], active: true, passwordHash: hashPassword(PASSWORD) });

  expect((await get(`days=30&id=${TARGET}`, null)).status).toBe(401);
  const permitted = await (await get(`days=30&status=resolved&id=${TARGET}`, 'manager')).json();
  expect(permitted.incidents).toMatchObject([{ id: TARGET, status: 'resolved' }]);
  expect(permitted.incidents[0]).not.toHaveProperty('successorDetection');
  for (const query of [
    `days=30&id=${other.id}`, `days=30&id=${TARGET}&locations=TEST_B`, `days=30&status=open&id=${TARGET}`, `days=3&id=${TARGET}`,
  ]) {
    expect(await (await get(query, 'manager')).json()).toMatchObject({ incidents: [] });
  }
});

it('lists older active screen incidents in the permitted kitchen and keeps closed history bounded', async () => {
  const repo = getRepo();
  const age = 33 * DAY;
  const tablet = doc(TARGET, { age });
  const otherKitchen = doc('other-kitchen', { age, locationCode: 'TEST_B' });
  const snoozed = doc('snoozed-screen', { age, kind: 'screen_waiting', status: 'snoozed' });
  const recent = doc('recent-screen', { kind: 'screen_down' });
  const closed = doc('closed-screen', { age, status: 'resolved' });
  closed.data.resolvedAt = new Date(START - 32 * DAY).toISOString();
  const recentlyClosed = doc('recently-closed-screen', { age, status: 'resolved' });
  recentlyClosed.data.resolvedAt = new Date(START - DAY).toISOString();
  const otherKind = doc('old-clover', { age, kind: 'pos_failed' });
  const closedOtherKind = doc('old-closed-clover', { age, kind: 'pos_failed', status: 'resolved' });
  closedOtherKind.data.resolvedAt = recentlyClosed.data.resolvedAt;
  const foreign = Array.from({ length: 500 }, (_, n) => doc(`foreign-${n}`, { age: 32 * DAY, locationCode: 'TEST_B' }));
  await repo.putDocs(INCIDENTS, [tablet, otherKitchen, snoozed, recent, closed, recentlyClosed, otherKind, closedOtherKind, ...foreign]);
  await repo.saveUser({ username: 'manager', name: 'Synthetic manager', role: 'manager', locations: ['TEST_A'], active: true, passwordHash: hashPassword(PASSWORD) });

  const oldTabletLink = await (await get(`days=30&id=${tablet.id}`, 'manager')).json();
  expect.soft(oldTabletLink.incidents).toMatchObject([{ id: tablet.id, status: 'open' }]);
  expect.soft((await (await get('days=3', 'manager')).json()).incidents.map((incident: Incident) => incident.id).sort())
    .toEqual([recent.id, snoozed.id, tablet.id, recentlyClosed.id].sort());
  for (const query of ['days=3&status=resolved', `days=30&id=${recentlyClosed.id}`]) {
    expect.soft(await (await get(query, 'manager')).json()).toMatchObject({ incidents: [{ id: recentlyClosed.id, status: 'resolved' }] });
  }
  for (const query of [`days=30&id=${closed.id}`, `days=30&id=${otherKitchen.id}`, `days=30&status=resolved&id=${tablet.id}`]) {
    expect(await (await get(query, 'manager')).json()).toMatchObject({ incidents: [] });
  }
  expect((await get(`days=30&id=${tablet.id}`, null)).status).toBe(401);
});

it('counts an older active tablet in the scoped bell alongside recent alerts', async () => {
  const age = 33 * DAY;
  const old = doc(TARGET, { age, status: 'acknowledged' });
  const recent = doc('recent');
  await getRepo().putDocs(INCIDENTS, [old, recent,
    doc('foreign-kitchen', { age, locationCode: 'TEST_B' }),
    doc('old-closed', { age, status: 'resolved' }),
    doc('old-snoozed', { age, status: 'snoozed' }),
  ]);

  const { incidents } = await buildPulse({ locationCodes: ['TEST_A'], now: START });
  expect(incidents).toMatchObject({
    open: 2, critical: 2,
    top: [{ id: recent.id, status: 'open' }, { id: old.id, status: 'acknowledged' }],
  });
});

it('opens the closed tab and expands its timeline when arriving from the incident link', () => {
  const target = doc(TARGET, { status: 'resolved', title: 'Linked tablet returned online' }).data;
  target.steps = [{ at: target.openedAt, kind: 'resolved', message: 'Original kitchen timeline evidence' }];
  page.query = `i=${TARGET}`;
  page.incidents = [target, doc('open').data];

  const html = renderToStaticMarkup(createElement(AlertsView));
  expect(html).toMatch(/aria-selected="true"[^>]*>Closed \(3 days\)/);
  expect(html).toContain('Linked tablet returned online');
  expect(html).toContain('Original kitchen timeline evidence');
  expect(html).not.toContain('Unrelated open alert');
});

it.each(['reassigned', undefined] as const)('shows a neutral tablet reassignment in the badge and timeline (%s)', (resolution) => {
  const target = doc(TARGET, { status: 'resolved' }).data;
  target.resolvedAt = target.openedAt;
  target.resolvedBy = 'Watchtower';
  target.steps = [{
    at: target.resolvedAt, kind: 'resolved', by: 'Watchtower', deviceOfflineResolution: resolution,
    message: 'Appareil réaffecté à une autre cuisine. / Device reassigned to another kitchen.',
  }];
  page.query = `i=${TARGET}`;
  page.incidents = [target];

  const html = renderToStaticMarkup(createElement(AlertsView));
  expect(html.match(/>Tablet reassigned</g)).toHaveLength(2);
  expect(html).toContain('Device reassigned to another kitchen.');
  expect(html).not.toContain('fixed by Watchtower');
});
