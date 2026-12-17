// Public directory feed (GET /api/public/directory) for ON2GO.ca / QMAPS: public facts only, Po Poulet NDG never linked,
// Clover first, hours from Food Hub when set, CORS allow-list, and the snapshot export used by ON2GO until the feed is deployed.
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  allowedOrigin, buildPublicDirectory, buildPublicDirectoryFromLiveReads, cloverFromEnv, DIRECTORY_SEED, FORBIDDEN_STORE_IDS, isOpenLate, itemsByCloverId,
  rankTrending, readPublicDirectoryWithin, resetPublicDirectoryCache, storefrontUrl, storeUrl, uuidToBase64Url,
} from '../lib/foodhub/public-directory';
import { anyPageLive, liveOrderingPages, livePublicPages } from '../lib/foodhub/storefront/settings';
import { allDayWeek, normalizeWeek } from '../lib/foodhub/hours';
import type { HoursConfig, MasterMenu, WeeklyHours } from '../lib/foodhub/types';

const week = (open: string, close: string): WeeklyHours =>
  normalizeWeek(Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, [{ open, close }]])) as unknown as WeeklyHours);
// Thursday 2026-10-08 22:00 in Montréal (EDT, UTC-4) = 02:00 UTC on Friday.
const THU_10PM = Date.parse('2026-10-09T02:00:00Z');
const THU_NOON = Date.parse('2026-10-08T16:00:00Z');

afterEach(() => {
  delete process.env.FOODHUB_PUBLIC_CLOVER_ORDER_URL;
  delete process.env.FOODHUB_PUBLIC_CLOVER_KITCHENS;
  resetPublicDirectoryCache();
});

describe('seed', () => {
  it('keeps Pizza Inntime listed without advertising the cake shop as a live pizza website', () => {
    // Recheck the destination before re-enabling it. Website status does not disable the order channels.
    const directory = buildPublicDirectory(DIRECTORY_SEED);
    const pizza = directory.brands.find((brand) => brand.id === 'pizza-inntime');
    expect(pizza?.website).toEqual({ url: 'https://inntime.ca/', live: false });
    expect(pizza?.locations.length).toBeGreaterThan(0);
    expect(pizza?.dishes.length).toBeGreaterThan(0);
    expect(directory.brands.find((brand) => brand.id === 'ppp-pizzeria')?.website.live).toBe(true);
  });

  it('17 real brands in the two kitchens, 10–12 highlight dishes each, every dish known', () => {
    expect(DIRECTORY_SEED.brands).toHaveLength(17);
    expect(DIRECTORY_SEED.kitchens.map((k) => k.id)).toEqual(['ndg', 'saint-leonard']);
    for (const b of DIRECTORY_SEED.brands) {
      expect(b.dishes.length, b.id).toBeGreaterThanOrEqual(10);
      expect(b.dishes.length, b.id).toBeLessThanOrEqual(12);
      for (const d of b.dishes) expect(DIRECTORY_SEED.dishes[d], `${b.id} ${d}`).toBeTruthy();
      expect(b.description.fr.length).toBeGreaterThan(40);
      expect(b.description.en.length).toBeGreaterThan(40);
    }
    expect(new Set(DIRECTORY_SEED.brands.map((b) => b.id)).size).toBe(17);
  });

  it('never links Po Poulet NDG, never says ghost / virtual kitchen', () => {
    const raw = fs.readFileSync(path.resolve(__dirname, '../data/public/directory-seed.json'), 'utf8');
    for (const id of FORBIDDEN_STORE_IDS) expect(raw).not.toContain(id);
    expect(raw).not.toMatch(/ghost|virtual kitchen|cuisine fant[oô]me|cuisine virtuelle|delivery-only/i);
    // Open late until about 3 AM, never "24 h" (owner's rule).
    expect(raw).not.toMatch(/24\s*\/\s*7|\b24\s*h\b|24 heures|24 hours/i);
    const popoulet = DIRECTORY_SEED.brands.find((b) => b.id === 'po-poulet')!;
    expect(popoulet.kitchens.map((k) => k.kitchen)).toEqual(['saint-leonard']);
  });

  it('holds no private data (no email, no phone number, no merchant id, no token)', () => {
    const raw = fs.readFileSync(path.resolve(__dirname, '../data/public/directory-seed.json'), 'utf8');
    expect(raw).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    expect(raw).not.toMatch(/\b\d{3}[ .-]\d{3}[ .-]\d{4}\b/);
    expect(raw).not.toMatch(/YJ4W50YPJQSQ1|RNVTBYMCKXEJ1|token|secret|password/i);
  });
});

describe('buildPublicDirectory', () => {
  it('defaults pure/snapshot builds to seed provenance', () => {
    const seed = buildPublicDirectory(DIRECTORY_SEED);
    expect(seed.source).toBe('seed');
    expect(seed.dataCoverage).toEqual({ hours: 'seed', menu: 'seed' });
  });
  it('kitchen hours, open now and open late (NDG 16:30–03:15 is late, Saint-Léonard 9–23 is not)', () => {
    const at10pm = buildPublicDirectory(DIRECTORY_SEED, { now: THU_10PM });
    const ndg = at10pm.kitchens.find((k) => k.id === 'ndg')!;
    const stl = at10pm.kitchens.find((k) => k.id === 'saint-leonard')!;
    expect(ndg.openLate).toBe(true);
    expect(stl.openLate).toBe(false);
    expect(ndg.openNow).toBe(true);
    expect(stl.openNow).toBe(true);
    const atNoon = buildPublicDirectory(DIRECTORY_SEED, { now: THU_NOON });
    expect(atNoon.kitchens.find((k) => k.id === 'ndg')!.openNow).toBe(false);
    expect(atNoon.kitchens.find((k) => k.id === 'saint-leonard')!.openNow).toBe(true);
    expect(ndg.address).toEqual({ street: '6280 Av Somerled', city: 'Montréal', region: 'QC', postalCode: 'H3X 2B6', country: 'CA' });
    expect(stl.address.street).toBe('5839 Rue Jean-Talon E');
    expect(stl.address.postalCode).toBe('H1S 1M4');
    expect(ndg.brands.length + stl.brands.length).toBeGreaterThan(20);
  });

  it('isOpenLate needs 4 late nights', () => {
    expect(isOpenLate(week('16:30', '03:15'))).toBe(true);
    expect(isOpenLate(week('09:00', '23:00'))).toBe(false);
    expect(isOpenLate(allDayWeek())).toBe(true);
    const twoNights = normalizeWeek({ friday: [{ open: '18:00', close: '02:00' }], saturday: [{ open: '18:00', close: '02:00' }] } as unknown as WeeklyHours);
    expect(isOpenLate(twoNights)).toBe(false);
  });

  it('Food Hub hours win over the seed (brand override, then location), holidays close the kitchen', () => {
    const hours: HoursConfig = { locations: { SAINT_LEONARD: week('11:00', '02:00') }, brands: { 'Pi Pita': week('12:00', '13:00') }, holidays: [] };
    const d = buildPublicDirectory(DIRECTORY_SEED, { now: THU_10PM, hours });
    expect(d.kitchens.find((k) => k.id === 'saint-leonard')!.openLate).toBe(true);
    const pipita = d.brands.find((b) => b.id === 'pi-pita')!;
    expect(pipita.locations.every((l) => !l.openNow)).toBe(true);
    const closed: HoursConfig = { locations: {}, brands: {}, holidays: [{ id: 'h', date: '2026-10-08', name: 'Fermé', locationCodes: ['SAINT_LEONARD'], closed: true }] };
    expect(buildPublicDirectory(DIRECTORY_SEED, { now: THU_10PM, hours: closed }).kitchens.find((k) => k.id === 'saint-leonard')!.openNow).toBe(false);
  });

  it('order links: real platform pages, live first, Clover first when configured (NDG by default)', () => {
    const d = buildPublicDirectory(DIRECTORY_SEED, { now: THU_10PM, clover: cloverFromEnv({ FOODHUB_PUBLIC_CLOVER_ORDER_URL: 'https://www.clover.com/online-ordering/on2go-test' }) });
    const ooeuf = d.brands.find((b) => b.id === 'ooeuf')!;
    const ndg = ooeuf.locations.find((l) => l.kitchen === 'ndg')!;
    expect(ndg.order[0]).toMatchObject({ platform: 'clover', live: true, url: { fr: 'https://www.clover.com/online-ordering/on2go-test' } });
    expect(ndg.order[1].platform).toBe('ubereats');
    expect(ndg.order[1].url.fr).toMatch(/^https:\/\/www\.ubereats\.com\/ca-fr\/store\/[^/]+\/[A-Za-z0-9_-]{22}$/);
    expect(ndg.order[1].url.en).toMatch(/^https:\/\/www\.ubereats\.com\/ca\/store\//);
    expect(ooeuf.locations.find((l) => l.kitchen === 'saint-leonard')!.order.some((o) => o.platform === 'clover')).toBe(false);
    for (const b of d.brands) for (const l of b.locations) {
      for (const o of l.order) {
        expect(o.url.fr).toMatch(/^https:\/\/(www\.)?(ubereats|doordash|clover|skipthedishes)\.com\//);
        for (const id of FORBIDDEN_STORE_IDS) expect(o.url.fr + o.url.en).not.toContain(id);
      }
      const live = l.order.map((o) => o.live);
      expect(live).toEqual([...live].sort((x, y) => Number(y) - Number(x)));
    }
    expect(cloverFromEnv({ FOODHUB_PUBLIC_CLOVER_ORDER_URL: 'https://evil.example/online-ordering/x' })).toBeNull();
  });

  it('our own ordering pages come first, only for the brands switched on, in the kitchen each page serves', () => {
    const ppp = DIRECTORY_SEED.brands.find((b) => b.id === 'ppp-pizzeria')!;
    const ndgCode = DIRECTORY_SEED.kitchens.find((k) => k.id === 'ndg')!.foodhubLocationCodes[0];
    const stlCode = DIRECTORY_SEED.kitchens.find((k) => k.id === 'saint-leonard')!.foodhubLocationCodes[0];
    const cfg = { payOnline: true, payAtPickup: true, pickupMaxTotal: 150 };
    const settings = {
      enabled: true,
      brands: {
        [ppp.foodhubBrandNames[0]]: { ...cfg, enabled: true, slug: 'ppp-pizzeria', locationCode: ndgCode },
        'Pi Pita': { ...cfg, enabled: false, slug: 'pi-pita', locationCode: ndgCode },
        'Not In The Directory': { ...cfg, enabled: true, slug: 'nope', locationCode: stlCode },
      },
    };
    expect(livePublicPages(settings)).toEqual([{ brandId: 'ppp-pizzeria', slug: 'ppp-pizzeria', kitchen: 'ndg' }]);
    expect(livePublicPages({ ...settings, enabled: false })).toEqual([]);
    // The console opens its direct-orders board as soon as one page is live (app/(console)/layout.tsx).
    expect(anyPageLive(settings)).toBe(true);
    // The public index lists every live page by brand name, a brand unknown to the ON2GO directory included.
    expect(liveOrderingPages(settings).map((p) => p.slug)).toContain('ppp-pizzeria');
    expect(liveOrderingPages(settings).every((p) => settings.brands[p.brandName]?.enabled)).toBe(true);
    expect(liveOrderingPages({ ...settings, enabled: false })).toEqual([]);
    expect(anyPageLive({ ...settings, enabled: false })).toBe(false);
    expect(anyPageLive({ enabled: true, brands: { 'Pi Pita': settings.brands['Pi Pita'] } })).toBe(false);

    const d = buildPublicDirectory(DIRECTORY_SEED, {
      now: THU_10PM,
      clover: cloverFromEnv({ FOODHUB_PUBLIC_CLOVER_ORDER_URL: 'https://www.clover.com/online-ordering/on2go-test' }),
      storefront: { base: 'https://foodhub.on2go.ca/', pages: livePublicPages(settings) },
    });
    expect(d.orderPriority[0]).toBe('on2go');
    const brand = d.brands.find((b) => b.id === 'ppp-pizzeria')!;
    const ndg = brand.locations.find((l) => l.kitchen === 'ndg')!;
    expect(ndg.order[0]).toEqual({ platform: 'on2go', label: 'ON2GO', live: true, url: { fr: 'https://foodhub.on2go.ca/commander/ppp-pizzeria', en: 'https://foodhub.on2go.ca/commander/ppp-pizzeria?lang=en' } });
    expect(ndg.order[1].platform).toBe('clover');
    expect(brand.locations.find((l) => l.kitchen === 'saint-leonard')!.order.some((o) => o.platform === 'on2go')).toBe(false);
    expect(d.brands.find((b) => b.id === 'pi-pita')!.locations.every((l) => !l.order.some((o) => o.platform === 'on2go'))).toBe(true);
    // A base that is not a real https host (or a bad slug) never reaches the feed.
    const bad = buildPublicDirectory(DIRECTORY_SEED, { now: THU_10PM, storefront: { base: 'javascript:alert(1)//', pages: [{ brandId: 'ppp-pizzeria', slug: 'ppp-pizzeria', kitchen: 'ndg' }] } });
    expect(bad.brands.find((b) => b.id === 'ppp-pizzeria')!.locations[0].order.some((o) => o.platform === 'on2go')).toBe(false);
    expect(storefrontUrl('http://localhost:4800', 'pi-pita', 'en')).toBe('http://localhost:4800/commander/pi-pita?lang=en');
  });

  it('Uber uuid → base64url and DoorDash store pages', () => {
    expect(uuidToBase64Url('627d09f0-8fb4-57f2-8ec1-6a71984ad267')).toBe('Yn0J8I-0V_KOwWpxmErSZw');
    expect(storeUrl({ platform: 'doordash', storeId: '34525477', live: true }, 'fr')).toBe('https://www.doordash.com/fr-CA/store/34525477/');
  });

  it('dishes: live Food Hub name / price / photo when the item is in the master menu (matched by Clover id)', () => {
    const menu = { brandName: 'PPP Pizzeria', categories: [], modifierGroups: [], updatedAt: '', items: [
      { ref: 'x', name: 'All dressed pizza', nameFr: 'Pizza toute garnie', price: 12.5, imageUrl: '/media/abc.webp', categoryRef: 'c', available: false, posItemRef: 'FYJ5QXV8R7VT2', modifierGroupRefs: [] },
    ] } as MasterMenu;
    const d = buildPublicDirectory(DIRECTORY_SEED, { menuItems: itemsByCloverId([menu]), mediaBase: 'https://foodhub.on2go.ca/' });
    const dish = d.brands.find((b) => b.id === 'ppp-pizzeria')!.dishes.find((x) => x.id === 'FYJ5QXV8R7VT2')!;
    expect(dish).toMatchObject({ price: 12.5, photo: 'https://foodhub.on2go.ca/media/abc.webp', available: false, currency: 'CAD' });
    expect(dish.name.fr).toBe('Pizza toute garnie');
    const seedOnly = buildPublicDirectory(DIRECTORY_SEED).brands.find((b) => b.id === 'ppp-pizzeria')!.dishes[0];
    expect(seedOnly.photo).toBeNull();
    expect(seedOnly.price).toBeGreaterThan(0);
  });

  it('output carries no private field', () => {
    const json = JSON.stringify(buildPublicDirectory(DIRECTORY_SEED, { trending: ['ooeuf', 'nope'] }));
    expect(json).not.toMatch(/foodhubLocationCodes|foodhubBrandNames|posItemRef|merchant|customer|subtotal|token/i);
    expect(JSON.parse(json).trending).toEqual(['ooeuf']);
  });
});

describe('live read assembly', () => {
  const hours: HoursConfig = { locations: {}, brands: {}, holidays: [] };
  const menu: MasterMenu = { brandName: 'PPP Pizzeria', categories: [], modifierGroups: [], updatedAt: '', items: [] };
  const build = (reads: { hours: HoursConfig | null; menus: MasterMenu[] | null; orders: never[] | null; pages: never[] | null }) =>
    buildPublicDirectoryFromLiveReads(reads, { now: THU_10PM, clover: null, phone: null }, 'https://foodhub.on2go.ca');

  it('maps seed-only, hours-only, menu-only and both-live reads to independent coverage', () => {
    const seedOnly = build({ hours: null, menus: null, orders: [], pages: [] });
    expect(seedOnly.source).toBe('seed');
    expect(seedOnly.dataCoverage).toEqual({ hours: 'seed', menu: 'seed' });

    const hoursOnly = build({ hours, menus: null, orders: [], pages: [] });
    expect(hoursOnly.source).toBe('live');
    expect(hoursOnly.dataCoverage).toEqual({ hours: 'live', menu: 'seed' });

    const menuOnly = build({ hours: null, menus: [menu], orders: [], pages: [] });
    expect(menuOnly.source).toBe('live');
    expect(menuOnly.dataCoverage).toEqual({ hours: 'seed', menu: 'live' });

    const both = build({ hours, menus: [menu], orders: [], pages: [] });
    expect(both.source).toBe('live');
    expect(both.dataCoverage).toEqual({ hours: 'live', menu: 'live' });
  });

  it('distinguishes an empty successful menu read from an unavailable menu read', () => {
    const unavailable = build({ hours: null, menus: null, orders: [], pages: [] });
    const empty = build({ hours: null, menus: [], orders: [], pages: [] });
    expect(unavailable.dataCoverage.menu).toBe('seed');
    expect(empty.dataCoverage.menu).toBe('live');
    // Legacy aggregate source remains seed when a successful menu query returns no rows.
    expect(empty.source).toBe('seed');
  });

  it('preserves partial live coverage when one optional read fails', async () => {
    const [failedHours, successfulMenus] = await Promise.all([
      readPublicDirectoryWithin(Promise.reject(new Error('hours unavailable')), 10),
      readPublicDirectoryWithin(Promise.resolve([menu]), 10),
    ]);
    const result = build({ hours: failedHours, menus: successfulMenus, orders: [], pages: [] });
    expect(result.source).toBe('live');
    expect(result.dataCoverage).toEqual({ hours: 'seed', menu: 'live' });
  });
});

describe('trending', () => {
  it('ranks brands by order count (rank only), skips cancelled orders and brands under the minimum', () => {
    const o = (brandName: string, status = 'completed') => ({ brandName, status }) as never;
    const ranked = rankTrending([o('OOeuf'), o('OOeuf'), o('OOeuf'), o('Pi Pita'), o('Pi Pita'), o('Pi Pita'), o('Pi Pita'), o('Taco Mexican'), o('PPP Pizzeria', 'cancelled')]);
    expect(ranked).toEqual(['pi-pita', 'ooeuf']);
  });
});

describe('optional live database reads', () => {
  it('uses fast results and falls back to null on rejection', async () => {
    expect(await readPublicDirectoryWithin(Promise.resolve('live'), 10)).toBe('live');
    expect(await readPublicDirectoryWithin(Promise.reject(new Error('database offline')), 10)).toBeNull();
  });

  it('returns the seed fallback promptly when a database read stalls', async () => {
    vi.useFakeTimers();
    try {
      let finish!: (value: string) => void;
      const stalled = new Promise<string>((resolve) => { finish = resolve; });
      const result = readPublicDirectoryWithin(stalled, 2500);
      await vi.advanceTimersByTimeAsync(2499);
      let done = false;
      void result.then(() => { done = true; });
      await Promise.resolve();
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toBeNull();
      finish('late database result');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CORS and the route', () => {
  it('allows on2go.ca, qmaps.ca and localhost only', () => {
    expect(allowedOrigin('https://on2go.ca', '')).toBe('https://on2go.ca');
    expect(allowedOrigin('https://www.qmaps.ca', '')).toBe('https://www.qmaps.ca');
    expect(allowedOrigin('http://localhost:3000', '')).toBe('http://localhost:3000');
    expect(allowedOrigin('https://evil.example', '')).toBeNull();
    expect(allowedOrigin('https://on2go.ca.evil.example', '')).toBeNull();
    expect(allowedOrigin('https://partner.example', 'https://partner.example/')).toBe('https://partner.example');
  });

  it('GET answers without sign-in, with cache and CORS headers; OPTIONS answers 204', async () => {
    const { proxy } = await import('../proxy');
    process.env.SESSION_SECRET = 's'.repeat(64);
    process.env.DASHBOARD_PASSWORD = 'p'.repeat(16);
    expect((await proxy(new NextRequest('http://hub.local/api/public/directory'))).headers.get('x-middleware-next')).toBe('1');
    expect((await proxy(new NextRequest('http://hub.local/api/public/internal'))).status).toBe(401);
    expect((await proxy(new NextRequest('http://hub.local/api/public/directory-private'))).status).toBe(401);
    // The on2go.ca « Join » form (PR #87) is the other reviewed public route: exact path only.
    expect((await proxy(new NextRequest('http://hub.local/api/public/restaurant-leads', { method: 'POST' }))).headers.get('x-middleware-next')).toBe('1');
    expect((await proxy(new NextRequest('http://hub.local/api/public/restaurant-leads', { method: 'OPTIONS' }))).headers.get('x-middleware-next')).toBe('1');
    expect((await proxy(new NextRequest('http://hub.local/api/public/restaurant-leads/export'))).status).toBe(401);
    expect((await proxy(new NextRequest('http://hub.local/api/public/foodhub-signup', { method: 'POST' }))).headers.get('x-middleware-next')).toBe('1');
    expect((await proxy(new NextRequest('http://hub.local/api/public/foodhub-signup/export'))).status).toBe(401);
    const { GET, OPTIONS } = await import('../app/api/public/directory/route');
    const res = await GET(new Request('http://hub.local/api/public/directory', { headers: { origin: 'https://on2go.ca' } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://on2go.ca');
    expect(res.headers.get('cache-control')).toMatch(/max-age=300/);
    const body = await res.json();
    expect(body.version).toBe(1);
    expect(body.brands).toHaveLength(17);
    const other = await GET(new Request('http://hub.local/api/public/directory', { headers: { origin: 'https://evil.example' } }));
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    expect((await OPTIONS(new Request('http://hub.local/api/public/directory', { method: 'OPTIONS', headers: { origin: 'https://qmaps.ca' } }))).status).toBe(204);
  });
});

// Snapshot for ON2GO.ca until the feed is deployed (same function as the route, seed values only):
//   PUBLIC_DIRECTORY_SNAPSHOT=../on2goca/data/directory.json npx vitest run tests/public-directory.test.ts
describe.runIf(Boolean(process.env.PUBLIC_DIRECTORY_SNAPSHOT))('snapshot export', () => {
  it('writes the feed', () => {
    const out = path.resolve(process.cwd(), process.env.PUBLIC_DIRECTORY_SNAPSHOT!);
    const feed = buildPublicDirectory(DIRECTORY_SEED, { clover: cloverFromEnv(), phone: process.env.FOODHUB_PUBLIC_PHONE || null });
    fs.writeFileSync(out, JSON.stringify(feed, null, 2) + '\n');
    expect(fs.existsSync(out)).toBe(true);
  });
});

describe('Pita Libanais public locations', () => {
  const pita = (now: number, hours?: HoursConfig) =>
    buildPublicDirectory(DIRECTORY_SEED, { now, hours }).brands.find((b) => b.id === 'pita-libanais')!.locations;

  it('publishes 11–23 at both counters with the correct Montréal boundaries', () => {
    const locations = pita(THU_NOON);
    expect(locations.map((l) => l.kitchen).sort()).toEqual(['ndg', 'saint-leonard']);
    for (const l of locations) {
      expect(l.hours).toEqual(week('11:00', '23:00'));
      expect(l.openLate).toBe(false);
    }
    // Food Hub keeps the closing minute inclusive for every public schedule.
    const hour = 3600000;
    for (const [now, open] of [[THU_NOON - hour - 1, false], [THU_NOON - hour, true], [THU_10PM + hour - 1, true], [THU_10PM + hour + 60_000, false]] as const) {
      expect(pita(now).map((l) => l.openNow)).toEqual([open, open]);
    }
  });

  it('respects branch holidays and explicit brand settings without changing Pi Pita or the kitchen', () => {
    const hours: HoursConfig = {
      locations: { SAINT_LEONARD: week('09:00', '21:00') }, brands: {},
      holidays: [{ id: 'stl', date: '2026-10-08', name: 'Fermé', locationCodes: ['SAINT_LEONARD'], closed: true }],
    };
    const locs = pita(THU_10PM, hours);
    expect(locs.find((l) => l.kitchen === 'ndg')!.openNow).toBe(true);
    expect(locs.find((l) => l.kitchen === 'saint-leonard')!).toMatchObject({ openNow: false, hours: week('11:00', '23:00') });
    const d = buildPublicDirectory(DIRECTORY_SEED, { now: THU_NOON, hours });
    expect(d.kitchens.find((l) => l.id === 'saint-leonard')!.hours).toEqual(hours.locations.SAINT_LEONARD);
    expect(d.brands.find((b) => b.id === 'pi-pita')!.locations.find((l) => l.kitchen === 'saint-leonard')!.hours).toEqual(hours.locations.SAINT_LEONARD);
    const special = week('15:00', '20:00');
    expect(pita(THU_NOON, { ...hours, brands: { 'Pita Libanais': special } }).map((l) => l.hours)).toEqual([special, special]);
  });

  it('ignores the shared Clover destination but keeps a specifically enabled ordering page', () => {
    const d = buildPublicDirectory(DIRECTORY_SEED, {
      now: THU_NOON,
      clover: { url: 'https://www.clover.com/online-ordering/shared', kitchens: ['ndg', 'saint-leonard'] },
      storefront: { base: 'https://foodhub.on2go.ca', pages: [{ brandId: 'pita-libanais', kitchen: 'ndg', slug: 'pita-libanais' }] },
    });
    const locs = d.brands.find((b) => b.id === 'pita-libanais')!.locations;
    expect(locs.flatMap((l) => l.order).some((o) => o.platform === 'clover')).toBe(false);
    expect(locs.find((l) => l.kitchen === 'ndg')!.order[0].platform).toBe('on2go');
    expect(d.brands.find((b) => b.id === 'pi-pita')!.locations[0].order[0].platform).toBe('clover');
  });
});
