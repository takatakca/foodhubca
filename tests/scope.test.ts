// The console's scope (every restaurant → a kitchen → a brand): kept in the address, filters every screen, never
// narrows the live alarms to a brand, and never touches the Po Poulet NDG DoorDash lock.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  alarmLocations, ALL_RESTAURANTS, brandHue, brandInitials, brandOpenState, brandRows, buildScopeCatalog, cellPresentation, channelCounts, channelName, channelsOf, countStores, filterByScope, inScope,
  inScopeLoose, isAllRestaurants, isEverything, parseScope, readRemembered, resolveScope, sameScope, scopeBrands, scopeChannels, scopeHref, scopeLocations, scopedAlerts, storesOfLocation,
  validScope, withScopeQuery,
  type CellPresentation, type StorePoint,
} from '../lib/foodhub/scope';
import { allowedActions, runOrderAction } from '../lib/foodhub/pipeline';
import { storedExclusion } from '../lib/foodhub/mev/map';
import { CLOVER_OPERATOR_TEST_NOTE } from '../lib/foodhub/pos/clover-test-markers';
import { averagePrepMinutes, buildCommandCenter, buildMatrix, requiredChannels } from '../lib/foodhub/command';
import { ownerSeedStores } from '../lib/foodhub/owner-seed';
import { BUILT_IN_MENU_LOCKS, isMenuLocked, menuLockOf } from '../lib/foodhub/menu/lock';
import type { ChannelStore, StoredOrder } from '../lib/foodhub/types';

const catalog = buildScopeCatalog(
  ['NDG_MAIN', 'SAINT_LEONARD', 'HOCHELAGA'],
  [
    { brandName: 'Po Poulet', locationCode: 'NDG_MAIN' },
    { brandName: 'Pi Pita', locationCode: 'NDG_MAIN' },
    { brandName: 'Po Poulet', locationCode: 'SAINT_LEONARD' },
    { brandName: 'Nutrition Shake', locationCode: 'SAINT_LEONARD' },
    { brandName: 'Pi Pita', locationCode: 'NDG_MAIN' }, // twice: listed once
    { brandName: 'Not A Brand', locationCode: 'NDG_MAIN' }, // not in the catalog: ignored
    { brandName: 'Po Poulet', locationCode: 'VERDUN' }, // a kitchen the person cannot see: ignored
  ],
  ['Po Poulet', 'Pi Pita', 'Nutrition Shake', 'OOeuf'],
);

describe('scope ↔ address', () => {
  it('reads ?kitchen= and ?brand= (with or without "?", trimmed)', () => {
    expect(parseScope('?kitchen=NDG_MAIN&brand=Po%20Poulet')).toEqual({ kitchen: 'NDG_MAIN', brand: 'Po Poulet' });
    expect(parseScope('kitchen=NDG_MAIN')).toEqual({ kitchen: 'NDG_MAIN', brand: null });
    expect(parseScope(new URLSearchParams('brand=+Pi+Pita+'))).toEqual({ kitchen: null, brand: 'Pi Pita' });
    expect(parseScope('')).toEqual(ALL_RESTAURANTS);
    expect(parseScope('?range=7d&kitchen=')).toEqual(ALL_RESTAURANTS);
  });

  it('writes the scope back, keeping the other parameters, and round-trips', () => {
    const s = { kitchen: 'NDG_MAIN', brand: 'Po Poulet' };
    const q = withScopeQuery('?range=7d&open=abc', s);
    expect(q).toBe('?range=7d&open=abc&kitchen=NDG_MAIN&brand=Po+Poulet');
    expect(parseScope(q)).toEqual(s);
    expect(withScopeQuery(q, ALL_RESTAURANTS)).toBe('?range=7d&open=abc');
    expect(withScopeQuery('', ALL_RESTAURANTS)).toBe('');
    expect(withScopeQuery('?kitchen=HOCHELAGA&brand=X', { kitchen: 'NDG_MAIN', brand: null })).toBe('?kitchen=NDG_MAIN');
  });

  it('links inside the console keep the scope; outside links and hashes are left alone', () => {
    const s = { kitchen: 'NDG_MAIN', brand: null };
    expect(scopeHref('/orders', s)).toBe('/orders?kitchen=NDG_MAIN');
    expect(scopeHref('/orders?open=42#top', s)).toBe('/orders?open=42&kitchen=NDG_MAIN#top');
    expect(scopeHref('/stores?kitchen=OLD', ALL_RESTAURANTS)).toBe('/stores');
    expect(scopeHref('https://example.com/x', s)).toBe('https://example.com/x');
    expect(scopeHref('//evil.example/x', s)).toBe('//evil.example/x');
  });

  it('drops a kitchen the person cannot see and a brand not sold in the picked kitchen', () => {
    expect(parseScope('?kitchen=VERDUN', catalog)).toEqual(ALL_RESTAURANTS);
    expect(parseScope('?kitchen=SAINT_LEONARD&brand=Pi%20Pita', catalog)).toEqual({ kitchen: 'SAINT_LEONARD', brand: null });
    expect(parseScope('?brand=Nope', catalog)).toEqual(ALL_RESTAURANTS);
    expect(parseScope('?brand=OOeuf', catalog)).toEqual({ kitchen: null, brand: 'OOeuf' }); // a brand everywhere
    expect(validScope({ kitchen: 'NDG_MAIN', brand: 'Pi Pita' }, catalog)).toEqual({ kitchen: 'NDG_MAIN', brand: 'Pi Pita' });
  });

  it('lists each kitchen’s brands once, alphabetically, only known brands and visible kitchens', () => {
    expect(catalog.brandsByKitchen).toEqual({ NDG_MAIN: ['Pi Pita', 'Po Poulet'], SAINT_LEONARD: ['Nutrition Shake', 'Po Poulet'], HOCHELAGA: [] });
    expect(catalog.kitchens).not.toContain('VERDUN');
  });
});

describe('which scope a screen uses', () => {
  const ndg = { kitchen: 'NDG_MAIN', brand: null };
  it('a link carrying a scope wins (shared link, Back button)', () => {
    expect(resolveScope({ url: { kitchen: 'SAINT_LEONARD', brand: 'Po Poulet' }, current: ndg, catalog })).toEqual({ scope: { kitchen: 'SAINT_LEONARD', brand: 'Po Poulet' }, writeUrl: false });
  });
  it('a page opened without a scope keeps the one on screen and writes it into the address', () => {
    expect(resolveScope({ url: ALL_RESTAURANTS, current: ndg, catalog })).toEqual({ scope: ndg, writeUrl: true });
  });
  it('the first screen gets the scope remembered on the device', () => {
    expect(resolveScope({ url: ALL_RESTAURANTS, remembered: { kitchen: 'NDG_MAIN', brand: 'Po Poulet' }, catalog }).scope).toEqual({ kitchen: 'NDG_MAIN', brand: 'Po Poulet' });
    expect(resolveScope({ url: ALL_RESTAURANTS, catalog })).toEqual({ scope: ALL_RESTAURANTS, writeUrl: false });
  });
  it('a bad address is cleaned', () => {
    expect(resolveScope({ url: { kitchen: 'VERDUN', brand: null }, catalog })).toEqual({ scope: ALL_RESTAURANTS, writeUrl: true });
  });
  it('a kitchen tablet never leaves its kitchen', () => {
    expect(resolveScope({ url: { kitchen: 'SAINT_LEONARD', brand: null }, deviceKitchen: 'NDG_MAIN', catalog }).scope).toEqual(ndg);
    expect(resolveScope({ url: { kitchen: 'NDG_MAIN', brand: 'Pi Pita' }, deviceKitchen: 'NDG_MAIN', catalog }).scope).toEqual({ kitchen: 'NDG_MAIN', brand: 'Pi Pita' });
  });
  it('the old saved list of locations still works (one = that kitchen, several = every restaurant)', () => {
    expect(readRemembered('["NDG_MAIN"]')).toEqual(ndg);
    expect(readRemembered('["NDG_MAIN","HOCHELAGA"]')).toEqual(ALL_RESTAURANTS);
    expect(readRemembered('{"kitchen":"NDG_MAIN","brand":"Po Poulet"}')).toEqual({ kitchen: 'NDG_MAIN', brand: 'Po Poulet' });
    expect(readRemembered('not json')).toBeNull();
    expect(readRemembered(null)).toBeNull();
  });
  it('compares scopes', () => {
    expect(sameScope({ kitchen: 'A', brand: null }, { kitchen: 'A', brand: null })).toBe(true);
    expect(sameScope({ kitchen: 'A', brand: 'X' }, { kitchen: 'A', brand: null })).toBe(false);
  });
});

describe('filters by kitchen and brand', () => {
  const rows = [
    { id: 1, locationCode: 'NDG_MAIN', brandName: 'Po Poulet' },
    { id: 2, locationCode: 'NDG_MAIN', brandName: 'Pi Pita' },
    { id: 3, locationCode: 'SAINT_LEONARD', brandName: 'Po Poulet' },
    { id: 4, locationCode: null, brandName: null },
  ];
  it('every restaurant = everything; a kitchen = its rows; a brand = that brand in every kitchen; both = one line', () => {
    expect(filterByScope(rows, ALL_RESTAURANTS).map((r) => r.id)).toEqual([1, 2, 3, 4]);
    expect(filterByScope(rows, { kitchen: 'NDG_MAIN', brand: null }).map((r) => r.id)).toEqual([1, 2]);
    expect(filterByScope(rows, { kitchen: null, brand: 'Po Poulet' }).map((r) => r.id)).toEqual([1, 3]);
    expect(filterByScope(rows, { kitchen: 'NDG_MAIN', brand: 'Po Poulet' }).map((r) => r.id)).toEqual([1]);
    expect(inScope({ locationCode: null }, { kitchen: 'NDG_MAIN', brand: null })).toBe(false);
  });
  it('API parameters: locations= the kitchen, brands= the brand', () => {
    expect(scopeLocations({ kitchen: 'NDG_MAIN', brand: 'Po Poulet' })).toEqual(['NDG_MAIN']);
    expect(scopeBrands({ kitchen: 'NDG_MAIN', brand: 'Po Poulet' })).toEqual(['Po Poulet']);
    expect(scopeLocations(ALL_RESTAURANTS)).toEqual([]);
    expect(scopeBrands(ALL_RESTAURANTS)).toEqual([]);
  });
  it('the live alarms follow the kitchen, never a brand (a Pi Pita order still rings while looking at Po Poulet)', () => {
    expect(alarmLocations({ kitchen: 'NDG_MAIN', brand: 'Po Poulet' })).toEqual(['NDG_MAIN']);
    expect(alarmLocations({ kitchen: null, brand: 'Po Poulet' })).toEqual([]);
    expect(alarmLocations({ kitchen: 'SAINT_LEONARD', brand: null }, 'NDG_MAIN')).toEqual(['NDG_MAIN']);
  });
});

function reportedCell(state: Extract<CellPresentation, { kind: 'reported' }>['state']) {
  return { state, presentation: { kind: 'reported' as const, state, report: { source: 'sync' as const, at: '2026-11-05T12:30:00Z' } } };
}

describe('brand list', () => {
  const cell = (state: Extract<CellPresentation, { kind: 'reported' }>['state'] | 'missing') => state === 'missing' ? { state } : reportedCell(state);
  const matrix = [
    { brandName: 'Po Poulet', locationCode: 'NDG_MAIN', cells: { uber_eats: cell('online'), doordash: cell('deactivated'), skip: cell('paused'), tgtg: cell('missing') } },
    { brandName: 'Pi Pita', locationCode: 'NDG_MAIN', cells: { uber_eats: cell('paused'), doordash: cell('missing'), skip: cell('missing'), tgtg: cell('missing') } },
    { brandName: 'Po Poulet', locationCode: 'SAINT_LEONARD', cells: { uber_eats: cell('closed'), doordash: cell('missing'), skip: cell('missing'), tgtg: cell('missing') } },
  ];
  it('one word per brand: open if any platform takes orders, then paused, closed, deactivated, not connected', () => {
    expect(brandOpenState([cell('online'), cell('deactivated')])).toBe('open');
    expect(brandOpenState([cell('paused'), cell('missing')])).toBe('paused');
    expect(brandOpenState([cell('closed')])).toBe('closed');
    expect(brandOpenState([cell('deactivated'), cell('missing')])).toBe('deactivated');
    expect(brandOpenState([cell('missing')])).toBe('not_connected');
  });
  it('rows of the scope with today’s numbers, kitchens in order, brands alphabetical', () => {
    const stats = [{ brandName: 'Po Poulet', locationCode: 'NDG_MAIN', orders: 3, sales: 61.5, open: 1 }];
    const all = brandRows(matrix, stats, ALL_RESTAURANTS, ['SAINT_LEONARD', 'NDG_MAIN']);
    // Kitchens in the given order; inside a kitchen, open brands first.
    expect(all.map((r) => `${r.locationCode}:${r.brandName}:${r.state}`)).toEqual(['SAINT_LEONARD:Po Poulet:closed', 'NDG_MAIN:Po Poulet:open', 'NDG_MAIN:Pi Pita:paused']);
    const ndg = brandRows(matrix, stats, { kitchen: 'NDG_MAIN', brand: null });
    expect(ndg.find((r) => r.brandName === 'Po Poulet')).toMatchObject({ orders: 3, sales: 61.5, open: 1, cells: { uber_eats: { kind: 'reported', state: 'online' }, doordash: { kind: 'reported', state: 'deactivated' } } });
    expect(ndg.find((r) => r.brandName === 'Pi Pita')).toMatchObject({ orders: 0, sales: 0 });
    expect(brandRows(matrix, stats, { kitchen: 'NDG_MAIN', brand: 'Po Poulet' })).toHaveLength(1);
  });
  it('separates archived, missing and unverified platform cells instead of inferring closure or availability', () => {
    const archive = { state: 'online', source: 'screenshot' as const };
    expect(brandOpenState([archive, { state: 'missing' }])).toBe('archived');
    expect(brandOpenState([{ state: 'unknown' }, { state: 'not_synced' }])).toBe('unverified');
    expect(brandOpenState([{ state: 'online', source: 'live' }, cell('closed')])).toBe('unverified');
    const rows = brandRows([{ brandName: 'Archive', locationCode: 'NDG_MAIN', cells: { doordash: archive } }], [],
      { kitchen: 'NDG_MAIN', brand: null, channel: 'doordash' });
    expect(rows).toMatchObject([{ state: 'archived', cells: { doordash: { kind: 'archive' } } }]);
    expect(cellPresentation({ state: 'closed' })).toEqual({ kind: 'unverified' });
  });
  it('a brand keeps its mark everywhere', () => {
    expect(brandInitials('Po Poulet')).toBe('Po');
    expect(brandInitials('Pi Pita')).toBe('Pi');
    expect(brandInitials('PPP Pizzeria')).toBe('PPP');
    expect(brandInitials('Poulet Poulet')).toBe('PP');
    expect(brandInitials('Cafe Bolon')).toBe('CB');
    expect(brandInitials('Crèmerie Bin Molle Bin Dure')).toBe('CD');
    expect(brandInitials('Mythos 2 Go')).toBe('MG');
    expect(brandInitials('OOeuf')).toBe('OO');
    expect(brandHue('Po Poulet')).toBe(brandHue('Po Poulet'));
    expect(brandHue('Po Poulet')).toBeGreaterThanOrEqual(0);
    expect(brandHue('Po Poulet')).toBeLessThan(10);
  });
});

// The sample orders and their prep timelines belong to the same Montréal business day.
const dashboardNoon = Date.parse('2026-12-02T12:00:00-05:00');

describe('the dashboard for a scope', () => {
  const mem = () => (globalThis as unknown as { __foodhubMem?: { orders: Map<string, StoredOrder> } }).__foodhubMem;
  const now = dashboardNoon;
  const order = (id: string, brandName: string, locationCode: string, total: number, timeline: StoredOrder['timeline'] = {}): StoredOrder => ({
    id, channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: id, displayId: id, channelStoreId: 's', fulfillment: 'delivery',
    placedAt: new Date(now).toISOString(), currency: 'CAD', subtotal: total, tax: 0, total, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {},
    status: 'completed', timeline, createdAt: new Date(now - 60_000).toISOString(), updatedAt: new Date(now).toISOString(), brandName, locationCode,
  } as StoredOrder);

  beforeEach(async () => {
    process.env.FOODHUB_FORCE_MEMORY = 'true';
    const { getRepo } = await import('../lib/foodhub/repo');
    await getRepo().listOrders({ limit: 1 }); // make sure the memory store exists
    const m = mem();
    if (!m) throw new Error('memory repo missing');
    for (const k of [...m.orders.keys()]) if (k.startsWith('scope-')) m.orders.delete(k);
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    m.orders.set('scope-1', order('scope-1', 'Po Poulet', 'NDG_MAIN', 20, { acceptedAt: at(30), readyAt: at(18) }));
    m.orders.set('scope-2', order('scope-2', 'Pi Pita', 'NDG_MAIN', 10, { acceptedAt: at(30), readyAt: at(22) }));
    m.orders.set('scope-3', order('scope-3', 'Po Poulet', 'SAINT_LEONARD', 5));
  });

  it('keeps a historical Clover operator test out of the kitchen queue, sales and fiscal planning', async () => {
    const imported: StoredOrder = {
      ...order('scope-clover-test', 'Fixture', 'NDG_MAIN', 19.5),
      viaPos: 'clover', posOrderId: 'POS123', externalOrderId: 'clover-POS123',
      raw: { title: 'Uber Eats #TEST-4ABC' }, displayId: 'TEST-4ABC',
      notes: CLOVER_OPERATOR_TEST_NOTE, status: 'accepted',
    };
    const genuine: StoredOrder = { ...imported, id: 'scope-real', posOrderId: 'POS456', externalOrderId: 'clover-POS456', notes: 'Leave utensils', total: 10 };
    mem()!.orders.set(imported.id, imported);
    mem()!.orders.set(genuine.id, genuine);

    const dashboard = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'], brandNames: ['Fixture'] });
    expect(dashboard.queue.map((row) => row.id)).toEqual([genuine.id]);
    expect(dashboard.byBrand).toEqual([{ brandName: 'Fixture', orders: 1, sales: 10 }]);
    expect(allowedActions(imported)).toEqual([]);
    expect(allowedActions(genuine)).toContain('ready');
    expect(storedExclusion(imported)).toBe('operator_test');
    expect(storedExclusion(genuine)).toBeNull();
    for (const action of ['ready', 'ack', 'delay', 'print'] as const) {
      expect((await runOrderAction(imported.id, action)).result.ok).toBe(false);
    }
    expect(mem()!.orders.get(imported.id)).toEqual(imported);
  });

  it('a brand scope counts only that brand’s orders, and leaves Clover in-store sales out', async () => {
    const cc = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'], brandNames: ['Po Poulet'] });
    const mine = (list: Array<{ brandName: string }>) => list.filter((b) => b.brandName === 'Po Poulet' || b.brandName === 'Pi Pita');
    expect(cc.brandScoped).toBe(true);
    expect(mine(cc.byBrand).map((b) => b.brandName)).toEqual(['Po Poulet']);
    expect(cc.byBrandLocation.filter((b) => b.brandName === 'Pi Pita')).toEqual([]);
    expect(cc.byBrandLocation.find((b) => b.brandName === 'Po Poulet' && b.locationCode === 'NDG_MAIN')).toMatchObject({ orders: 1, sales: 20 });
    expect(cc.kpis.inStore).toBe(0);
    expect(cc.matrix.every((r) => r.brandName === 'Po Poulet' && r.locationCode === 'NDG_MAIN')).toBe(true);
  });

  it('a kitchen scope keeps every brand of the kitchen and no other kitchen', async () => {
    const cc = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'] });
    expect(cc.brandScoped).toBe(false);
    const ours = cc.byBrandLocation.filter((b) => ['Po Poulet', 'Pi Pita'].includes(b.brandName));
    expect(ours.every((b) => b.locationCode === 'NDG_MAIN')).toBe(true);
    expect(ours.map((b) => b.brandName).sort()).toEqual(['Pi Pita', 'Po Poulet']);
  });

  it('average prep time = accepted → ready, in minutes', () => {
    const at = (min: number) => new Date(now - min * 60_000).toISOString();
    expect(averagePrepMinutes([order('a', 'X', 'Y', 1, { acceptedAt: at(30), readyAt: at(18) }), order('b', 'X', 'Y', 1, { acceptedAt: at(30), readyAt: at(22) })])).toBe(10);
    expect(averagePrepMinutes([order('c', 'X', 'Y', 1)])).toBeNull();
  });
});

describe('Po Poulet NDG lock is untouched by the scope', () => {
  it('DoorDash 27982486 stays locked whatever the console shows', () => {
    expect(BUILT_IN_MENU_LOCKS.some((l) => l.channel === 'doordash' && l.id === '27982486')).toBe(true);
    const store = { channel: 'doordash' as const, channelStoreId: 'dd-popoulet-ndg', meta: { platformStoreId: '27982486' } };
    for (const s of [ALL_RESTAURANTS, { kitchen: 'NDG_MAIN', brand: 'Po Poulet' }, { kitchen: 'NDG_MAIN', brand: null }]) {
      // Picking a scope only changes what is shown: the lock is read from the store alone.
      expect(alarmLocations(s)).toEqual(scopeLocations(s));
      expect(isMenuLocked(store)).toBe(true);
      expect(menuLockOf(store).source).toBe('built_in');
    }
  });
});

// ---------- the platform axis (task 40): succursale → marque → plateforme ----------

const LOCS = ['LOC_1', 'LOC_2', 'LOC_3'];
const BRANDS5 = ['Marque A', 'Marque B', 'Marque C', 'Marque D', 'Marque E'];
const PLATFORMS3 = ['uber_eats', 'doordash', 'skip'];
/** 3 locations × 5 brands × 3 platforms = 45 stores, plus one Too Good To Go store for Marque A in LOC_1. */
const STORES: StorePoint[] = [
  ...LOCS.flatMap((locationCode) => BRANDS5.flatMap((brandName) => PLATFORMS3.map((channel) => ({ brandName, locationCode, channel })))),
  { brandName: 'Marque A', locationCode: 'LOC_1', channel: 'tgtg' },
];
const big = {
  ...buildScopeCatalog(LOCS, STORES, BRANDS5),
  channels: channelsOf(STORES),
  stores: STORES,
};

describe('platform scope (?channel=)', () => {
  it('reads, writes and round-trips the platform; other parameters stay', () => {
    expect(parseScope('?kitchen=LOC_1&channel=doordash')).toEqual({ kitchen: 'LOC_1', brand: null, channel: 'doordash' });
    const s = { kitchen: 'LOC_1', brand: 'Marque A', channel: 'uber_eats' };
    const q = withScopeQuery('?view=history', s);
    expect(q).toBe('?view=history&kitchen=LOC_1&brand=Marque+A&channel=uber_eats');
    expect(parseScope(q)).toEqual(s);
    expect(withScopeQuery(q, { kitchen: 'LOC_1', brand: 'Marque A' })).toBe('?view=history&kitchen=LOC_1&brand=Marque+A');
    expect(scopeHref('/orders', { kitchen: null, brand: null, channel: 'skip' })).toBe('/orders?channel=skip');
    // No platform = the key is not written at all (existing scopes keep their two keys).
    expect(Object.keys(parseScope('?kitchen=LOC_1'))).toEqual(['kitchen', 'brand']);
  });

  it('drops an unknown platform, one the person has no store on, and one with 0 stores for the picked location or brand', () => {
    expect(parseScope('?channel=pigeon')).toEqual(ALL_RESTAURANTS);
    expect(parseScope('?channel=pigeon', big)).toEqual(ALL_RESTAURANTS);
    expect(validScope({ kitchen: null, brand: null, channel: 'doordash' }, { ...big, channels: ['uber_eats'] })).toEqual(ALL_RESTAURANTS);
    // Too Good To Go exists only for Marque A in LOC_1.
    expect(validScope({ kitchen: 'LOC_1', brand: 'Marque A', channel: 'tgtg' }, big)).toEqual({ kitchen: 'LOC_1', brand: 'Marque A', channel: 'tgtg' });
    expect(validScope({ kitchen: 'LOC_2', brand: null, channel: 'tgtg' }, big)).toEqual({ kitchen: 'LOC_2', brand: null });
    expect(validScope({ kitchen: 'LOC_1', brand: 'Marque B', channel: 'tgtg' }, big)).toEqual({ kitchen: 'LOC_1', brand: 'Marque B' });
  });

  it('a link with only ?channel= wins; "all restaurants" ignores the platform, "everything" does not', () => {
    const r = resolveScope({ url: { kitchen: null, brand: null, channel: 'doordash' }, current: { kitchen: 'LOC_1', brand: null }, catalog: big });
    expect(r).toEqual({ scope: { kitchen: null, brand: null, channel: 'doordash' }, writeUrl: false });
    expect(isAllRestaurants({ kitchen: null, brand: null, channel: 'doordash' })).toBe(true);
    expect(isEverything({ kitchen: null, brand: null, channel: 'doordash' })).toBe(false);
    expect(isEverything(ALL_RESTAURANTS)).toBe(true);
    expect(sameScope({ kitchen: 'LOC_1', brand: null, channel: 'skip' }, { kitchen: 'LOC_1', brand: null })).toBe(false);
    expect(sameScope({ kitchen: 'LOC_1', brand: null, channel: undefined }, { kitchen: 'LOC_1', brand: null })).toBe(true);
  });

  it('a remembered scope from before the platform axis still reads (every platform); a newer one keeps its platform', () => {
    expect(readRemembered('{"kitchen":"LOC_1","brand":"Marque A"}')).toEqual({ kitchen: 'LOC_1', brand: 'Marque A' });
    expect(readRemembered('{"kitchen":"LOC_1","brand":null,"channel":"skip"}')).toEqual({ kitchen: 'LOC_1', brand: null, channel: 'skip' });
  });

  it('a kitchen tablet always clears the platform and stays on its location', () => {
    expect(resolveScope({ url: { kitchen: 'LOC_1', brand: null, channel: 'doordash' }, deviceKitchen: 'LOC_1', catalog: big }).scope).toEqual({ kitchen: 'LOC_1', brand: null });
    expect(resolveScope({ url: ALL_RESTAURANTS, remembered: { kitchen: 'LOC_2', brand: 'Marque B', channel: 'skip' }, deviceKitchen: 'LOC_1', catalog: big }).scope).toEqual({ kitchen: 'LOC_1', brand: null });
  });

  it('bulk pause under a platform scope sends only that platform’s store ids', () => {
    const stores = [
      { id: 'ua', brandName: 'Marque A', locationCode: 'LOC_1', channel: 'uber_eats' },
      { id: 'da', brandName: 'Marque A', locationCode: 'LOC_1', channel: 'doordash' },
      { id: 'sa', brandName: 'Marque A', locationCode: 'LOC_1', channel: 'skip' },
      { id: 'db', brandName: 'Marque B', locationCode: 'LOC_1', channel: 'doordash' },
      { id: 'd2', brandName: 'Marque A', locationCode: 'LOC_2', channel: 'doordash' },
    ];
    const ids = (scope: Parameters<typeof storesOfLocation>[2]) => storesOfLocation(stores, 'LOC_1', scope).map((s) => s.id);
    expect(ids({ kitchen: null, brand: null, channel: 'doordash' })).toEqual(['da', 'db']);
    expect(ids({ kitchen: 'LOC_1', brand: 'Marque A', channel: 'doordash' })).toEqual(['da']);
    // No platform picked: every platform of the location, as before.
    expect(ids({ kitchen: null, brand: null })).toEqual(['ua', 'da', 'sa', 'db']);
    expect(ids({ kitchen: null, brand: 'Marque A' })).toEqual(['ua', 'da', 'sa']);
  });

  it('a remembered location plus ?i= for another location still shows that alert, first', () => {
    const alerts = [
      { id: 'a1', locationCode: 'LOC_1', brandName: null, channel: null },
      { id: 'a2', locationCode: 'LOC_1', brandName: 'Marque A', channel: 'doordash' },
      { id: 'w', locationCode: null, brandName: null, channel: null },
    ];
    const linked = { id: 'b1', locationCode: 'LOC_2', brandName: 'Marque B', channel: 'skip' };
    const remembered = { kitchen: 'LOC_1', brand: 'Marque A', channel: 'doordash' };
    expect(scopedAlerts(alerts, remembered, linked).map((a) => a.id)).toEqual(['b1', 'a1', 'a2', 'w']);
    expect(scopedAlerts(alerts, remembered).map((a) => a.id)).toEqual(['a1', 'a2', 'w']);
    // Listed once even when it is in the scope too.
    expect(scopedAlerts([...alerts, linked], { kitchen: null, brand: null }, linked).map((a) => a.id)).toEqual(['b1', 'a1', 'a2', 'w']);
  });

  it('the live alarms ignore brand and platform', () => {
    expect(alarmLocations({ kitchen: 'LOC_1', brand: 'Marque A', channel: 'uber_eats' })).toEqual(['LOC_1']);
    expect(alarmLocations({ kitchen: null, brand: 'Marque A', channel: 'uber_eats' })).toEqual([]);
    expect(alarmLocations({ kitchen: 'LOC_2', brand: null, channel: 'skip' }, 'LOC_1')).toEqual(['LOC_1']);
    expect(scopeChannels({ kitchen: null, brand: null, channel: 'doordash' })).toEqual(['doordash']);
    expect(scopeChannels(ALL_RESTAURANTS)).toEqual([]);
  });

  it('inScope drops rows of another platform; rows without a platform pass', () => {
    const s = { kitchen: 'LOC_1', brand: null, channel: 'doordash' };
    expect(inScope({ locationCode: 'LOC_1', brandName: 'Marque A', channel: 'doordash' }, s)).toBe(true);
    expect(inScope({ locationCode: 'LOC_1', brandName: 'Marque A', channel: 'uber_eats' }, s)).toBe(false);
    expect(inScope({ locationCode: 'LOC_1', brandName: 'Marque A' }, s)).toBe(true); // a matrix line
    expect(inScope({ locationCode: 'LOC_2', brandName: 'Marque A', channel: 'doordash' }, s)).toBe(false);
  });

  it('inScopeLoose keeps an alert that covers a whole location under a brand + platform scope', () => {
    const s = { kitchen: 'LOC_1', brand: 'Marque A', channel: 'uber_eats' };
    expect(inScopeLoose({ locationCode: 'LOC_1', brandName: null, channel: null }, s)).toBe(true); // tablet offline
    expect(inScopeLoose({ locationCode: null }, s)).toBe(true); // platform-wide problem
    expect(inScopeLoose({ locationCode: 'LOC_1', brandName: 'Marque A', channel: 'uber_eats' }, s)).toBe(true);
    expect(inScopeLoose({ locationCode: 'LOC_1', brandName: 'Marque B', channel: 'uber_eats' }, s)).toBe(false);
    expect(inScopeLoose({ locationCode: 'LOC_1', brandName: 'Marque A', channel: 'doordash' }, s)).toBe(false);
    expect(inScopeLoose({ locationCode: 'LOC_2', brandName: null }, s)).toBe(false);
  });

  it('counts stores: 3 locations × 5 brands × 3 platforms = 45, DoorDash 15', () => {
    expect(countStores(big, ALL_RESTAURANTS)).toBe(46); // + 1 Too Good To Go
    expect(countStores(big, { kitchen: null, brand: null, channel: 'doordash' })).toBe(15);
    expect(countStores(big, { kitchen: 'LOC_1', brand: null })).toBe(16);
    expect(countStores(big, { kitchen: 'LOC_2', brand: 'Marque C' })).toBe(3);
    expect(channelCounts(big, { kitchen: null, brand: null })).toEqual([
      { channel: 'uber_eats', count: 15 }, { channel: 'doordash', count: 15 }, { channel: 'skip', count: 15 }, { channel: 'tgtg', count: 1 },
    ]);
    expect(channelCounts(big, { kitchen: 'LOC_2', brand: null }).find((c) => c.channel === 'tgtg')).toEqual({ channel: 'tgtg', count: 0 });
    expect(channelsOf(STORES)).toEqual(['uber_eats', 'doordash', 'skip', 'tgtg']);
    expect(channelName('skip')).toBe('Skip');
  });

  it('brand rows with a platform keep that one cell and drop brands that are not on it', () => {
    const cell = (state: 'online' | 'paused' | 'missing') => state === 'missing' ? { state } : reportedCell(state);
    const matrix = [
      { brandName: 'Marque A', locationCode: 'LOC_1', cells: { uber_eats: cell('online'), doordash: cell('paused'), skip: cell('missing'), tgtg: cell('missing') } },
      { brandName: 'Marque B', locationCode: 'LOC_1', cells: { uber_eats: cell('online'), doordash: cell('missing'), skip: cell('missing'), tgtg: cell('missing') } },
    ];
    const rows = brandRows(matrix, [], { kitchen: 'LOC_1', brand: null, channel: 'doordash' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ brandName: 'Marque A', state: 'paused', cells: { doordash: { kind: 'reported', state: 'paused' } } });
    expect(Object.keys(rows[0].cells)).toEqual(['doordash']);
    // Without a platform: every cell, state from all of them.
    expect(brandRows(matrix, [], { kitchen: 'LOC_1', brand: null }).find((r) => r.brandName === 'Marque A')).toMatchObject({ state: 'open' });
  });
});

describe('the dashboard for a platform scope', () => {
  const mem = () => (globalThis as unknown as { __foodhubMem?: { orders: Map<string, StoredOrder>; stores: Map<string, ChannelStore> } }).__foodhubMem;
  const now = dashboardNoon;
  const order = (id: string, channel: StoredOrder['channel'], brandName: string, total: number): StoredOrder => ({
    id, channel, marketplace: channel, externalOrderId: id, displayId: id, channelStoreId: 's', fulfillment: 'delivery',
    placedAt: new Date(now).toISOString(), currency: 'CAD', subtotal: total, tax: 0, total, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {},
    status: 'completed', timeline: {}, createdAt: new Date(now - 60_000).toISOString(), updatedAt: new Date(now).toISOString(), brandName, locationCode: 'NDG_MAIN',
  } as StoredOrder);
  const store = (id: string, channel: ChannelStore['channel'], brandName: string, state: string): ChannelStore => ({
    id, channel, channelStoreId: id, brandName, locationCode: 'NDG_MAIN', autoAccept: true, online: true, meta: { platformStatus: { state, checkedAt: new Date(now).toISOString(), source: 'sync' } },
  });

  beforeEach(async () => {
    process.env.FOODHUB_FORCE_MEMORY = 'true';
    delete process.env.FOODHUB_TENANT_ID;
    const { getRepo } = await import('../lib/foodhub/repo');
    await getRepo().listOrders({ limit: 1 });
    const m = mem();
    if (!m) throw new Error('memory repo missing');
    for (const k of [...m.orders.keys()]) if (k.startsWith('ch-')) m.orders.delete(k);
    for (const k of [...m.stores.keys()]) if (k.startsWith('ch-')) m.stores.delete(k);
    m.orders.set('ch-1', order('ch-1', 'uber_eats', 'Marque A', 20));
    m.orders.set('ch-2', order('ch-2', 'doordash', 'Marque A', 10));
    m.orders.set('ch-3', order('ch-3', 'doordash', 'Marque B', 5));
    m.stores.set('ch-ua', store('ch-ua', 'uber_eats', 'Marque A', 'online'));
    m.stores.set('ch-da', store('ch-da', 'doordash', 'Marque A', 'online'));
    m.stores.set('ch-db', store('ch-db', 'doordash', 'Marque B', 'deactivated'));
  });

  it('counts only Uber orders, leaves in-store sales out, keeps only lines with an Uber store, alerts for Uber only', async () => {
    const cc = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'], channelKeys: ['uber_eats'] });
    expect(cc.channelScoped).toBe(true);
    const ours = (list: Array<{ brandName: string }>) => list.filter((b) => b.brandName.startsWith('Marque '));
    expect(ours(cc.byBrandLocation)).toEqual([{ brandName: 'Marque A', locationCode: 'NDG_MAIN', orders: 1, sales: 20, open: 0 }]);
    expect(cc.recent.every((o) => o.channel === 'uber_eats')).toBe(true);
    expect(cc.kpis.inStore).toBe(0);
    expect(cc.kpis.storesMapped).toBe(cc.channels.find((c) => c.channel === 'uber_eats')!.storesMapped);
    expect(ours(cc.matrix).map((r) => r.brandName)).toEqual(['Marque A']);
    // The line keeps its other platforms' cells (built from every platform first).
    expect(cc.matrix.find((r) => r.brandName === 'Marque A')!.cells.doordash.state).toBe('online');
    expect(cc.matrix.every((r) => r.cells.uber_eats.state !== 'missing')).toBe(true);
    expect(cc.alerts.some((a) => a.id === 'deact:ch-db')).toBe(false);
    expect(cc.alerts.some((a) => a.id === 'missing:doordash' || a.id === 'missing:skip')).toBe(false);
    // Marque B has no Uber Eats store: with Uber Eats picked, that is the "not connected" alert that matters.
    const onlyB = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'], brandNames: ['Marque B'], channelKeys: ['uber_eats'] });
    expect(onlyB.alerts.find((a) => a.id === 'missing:uber_eats')?.title).toBe('Uber Eats not connected for 1 brand/location');
    const onlyA = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'], brandNames: ['Marque A'], channelKeys: ['uber_eats'] });
    expect(onlyA.alerts.some((a) => a.id === 'missing:uber_eats')).toBe(false);
    // Without the platform scope, the DoorDash problem is there.
    const all = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'] });
    expect(all.alerts.some((a) => a.id === 'deact:ch-db')).toBe(true);
  });

  it('without a platform the dashboard is exactly what it was (no channelScoped key)', async () => {
    const a = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'] });
    const b = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'], channelKeys: [] });
    expect('channelScoped' in a).toBe(false);
    expect(b).toEqual(a);
  });

  it('another merchant’s instance never shows the owner’s DoorDash list', async () => {
    expect(ownerSeedStores({ FOODHUB_TENANT_ID: 'client-x' } as unknown as NodeJS.ProcessEnv)).toEqual([]);
    expect(ownerSeedStores({} as unknown as NodeJS.ProcessEnv).length).toBeGreaterThan(0);
    // A mistyped id is not the owner either (it fails closed, with a console warning, never a crash).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(ownerSeedStores({ FOODHUB_TENANT_ID: 'Client X' } as unknown as NodeJS.ProcessEnv)).toEqual([]);
      expect(requiredChannels([{ channel: 'uber_eats' }], { FOODHUB_TENANT_ID: 'Client X' } as unknown as NodeJS.ProcessEnv)).toEqual(['uber_eats']);
    } finally {
      warn.mockRestore();
    }
    process.env.FOODHUB_TENANT_ID = 'client-x';
    try {
      const rows = buildMatrix([]);
      expect(rows).toEqual([]);
      const cc = await buildCommandCenter({ now, locationCodes: ['NDG_MAIN'] });
      expect(cc.matrix.every((r) => r.cells.doordash.source !== 'screenshot')).toBe(true);
      expect(cc.matrix.map((r) => r.brandName).sort()).toEqual(['Marque A', 'Marque B']);
      // Only the platforms this merchant uses are required: Skip (no store) is never "missing".
      expect(requiredChannels([{ channel: 'uber_eats' }, { channel: 'doordash' }])).toEqual(['uber_eats', 'doordash']);
      expect(cc.alerts.some((a) => a.id === 'missing:skip')).toBe(false);
    } finally {
      delete process.env.FOODHUB_TENANT_ID;
    }
    expect(requiredChannels([])).toEqual(['uber_eats', 'doordash', 'skip']);
  });

  it('the owner’s DoorDash list covers the 19 businesses of the group; "Operations suspended" shows as paused', () => {
    const seed = ownerSeedStores({} as unknown as NodeJS.ProcessEnv);
    // Read in the DoorDash portal on 2026-11-05: 19 businesses (5 were missing before: 24 stores).
    expect(new Set(seed.map((s) => (s as unknown as { external_business_id: string }).external_business_id)).size).toBe(19);
    const cell = (brand: string, loc: string) => buildMatrix([]).find((r) => r.brandName === brand && r.locationCode === loc)?.cells.doordash;
    // Pita Libanais at 6280 Somerled: one store "Operations suspended", the others inactive → the best is paused.
    expect(cell('Pita Libanais', 'NDG_MAIN')).toMatchObject({ state: 'paused', source: 'screenshot', stores: 3 });
    // Po Poulet 24/7 at 5839 Jean-Talon: active, closed now.
    expect(cell('Po Poulet', 'SAINT_LEONARD')).toMatchObject({ state: 'closed', source: 'screenshot' });
    expect(cell('Dejeuner & Dinner', 'HOCHELAGA')).toMatchObject({ state: 'deactivated', stores: 3 });
  });
});
