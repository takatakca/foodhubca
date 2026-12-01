import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as discover } from '../app/api/foodhub/stores/discover/route';
import { GET as readSession } from '../app/api/foodhub/uber-connect/session/route';
import { forgetUberTokenMemory } from '../lib/foodhub/adapters/uber-eats';
import { finishUberConnect, startUberConnect, uberConnectSession } from '../lib/foodhub/adapters/uber-provision';
import { hashPassword } from '../lib/foodhub/auth';
import { saveBrand, saveLocation } from '../lib/foodhub/catalog';
import { KNOWN_UBER_KITCHENS } from '../lib/foodhub/known-stores';
import { getRepo } from '../lib/foodhub/repo';

const PASSWORD = 'synthetic-address-review';
const ADDRESS = { address: '6284 Avenue Somerled', city: 'Montréal', state: 'Québec', postal_code: 'H3X 2B6', country_code: 'CA' };
type Store = { id: string; name: string; location?: Record<string, string> };
let providerStores: Store[];

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubEnv('SESSION_SECRET', undefined);
  vi.stubEnv('UBER_CLIENT_ID', 'synthetic-address-client');
  vi.stubEnv('UBER_CLIENT_SECRET', 'synthetic-address-secret');
  vi.stubEnv('UBER_ACCESS_TOKEN', undefined);
  vi.stubEnv('UBER_BASE_URL', 'https://uber.example.test');
  vi.stubEnv('UBER_AUTH_URL', 'https://uber.example.test/oauth/v2/token');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('CLOVER_MERCHANT_ID', 'UNRELATED0001');
  vi.stubGlobal('__foodhubMem', undefined);
  forgetUberTokenMemory();
  providerStores = [{ id: 'synthetic-uber-address', name: 'Pi pita (Hochelaga)', location: { ...ADDRESS } }];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url) === 'https://uber.example.test/oauth/v2/token') return Response.json({ access_token: 'synthetic-token' });
    if (new URL(String(url)).pathname === '/v1/eats/stores' && (!init?.method || init.method === 'GET')) return Response.json({ stores: providerStores });
    throw new Error('Unexpected provider request');
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  forgetUberTokenMemory();
});

async function connect() {
  const state = new URL(await startUberConnect()).searchParams.get('state')!;
  expect(await finishUberConnect(state, 'synthetic-code')).toMatchObject({ ok: true });
  return state;
}

async function mapping(storeId: string, locationCode: string, cloverMerchantId = 'TESTMERCH0002') {
  return getRepo().upsertStore({ channel: 'uber_eats', channelStoreId: storeId, brandName: 'Pi Pita', locationCode, cloverMerchantId, online: true, autoAccept: false, meta: {} });
}

function request(path: string, username = 'owner', body?: object) {
  return new Request('http://hub.example.test/api/foodhub/' + path, {
    method: body ? 'POST' : 'GET', headers: { authorization: 'Basic ' + Buffer.from(username + ':' + PASSWORD).toString('base64'), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe('Uber connection kitchen evidence', () => {
  it('preserves every address component and proposes Clover only for the matched current kitchen', async () => {
    await mapping('synthetic-existing-store', 'NDG_6284');
    const session = await uberConnectSession(await connect());
    expect(session?.stores[0]).toMatchObject({ address: '6284 Avenue Somerled, Montréal, QC, H3X 2B6, CA', suggestedBrand: 'Pi Pita', suggestedLocation: 'NDG_6284', suggestedClover: 'TESTMERCH0002', confirmedByPlatform: true });
  });

  it.each([
    ['another city', { ...ADDRESS, city: 'Laval' }],
    ['another province', { ...ADDRESS, state: 'Ontario' }],
    ['another postal code', { ...ADDRESS, postal_code: 'H1W 2E6' }],
    ['another country', { ...ADDRESS, country_code: 'US' }],
    ['another street', { ...ADDRESS, address: '6284 Rue Exemple' }],
    ['an unknown address with a familiar neighbourhood in the name', { ...ADDRESS, address: '100 Rue Exemple' }],
    ['an unspecified unit', { ...ADDRESS, address_2: 'Local 2' }],
    ['no address', undefined],
  ])('does not choose a kitchen or Clover from %s', async (_description, location) => {
    providerStores[0].location = location;
    await mapping('synthetic-existing-store', 'NDG_6284');
    await mapping('synthetic-other-store', 'HOCHELAGA', 'TESTMERCH0003');
    const store = (await uberConnectSession(await connect()))!.stores[0];
    expect(store.suggestedBrand).toBe('Pi Pita');
    expect(store.suggestedLocation).toBeUndefined();
    expect(store.suggestedClover).toBeUndefined();
    expect(store).toMatchObject({ confirmedByPlatform: false });
  });

  it('rechecks the active catalog when a session is read, including new kitchens and ambiguous addresses', async () => {
    const place = { code: 'TEST_CURRENT', name: 'Synthetic current kitchen', address: '42 Rue Exemple', city: 'Montréal', active: true };
    await saveLocation(place);
    await saveBrand({ name: 'Synthetic current brand', active: true });
    providerStores = [{ id: 'synthetic-new-kitchen', name: 'Synthetic current brand', location: { address: place.address, city: place.city } }];
    const id = await connect();
    expect((await uberConnectSession(id))?.stores[0]).toMatchObject({ suggestedLocation: place.code, suggestedBrand: 'Synthetic current brand', confirmedByPlatform: true });
    await saveLocation({ ...place, code: 'TEST_DUPLICATE' });
    expect((await uberConnectSession(id))?.stores[0].suggestedLocation).toBeUndefined();
    await saveLocation({ ...place, code: 'TEST_DUPLICATE', active: false });
    expect((await uberConnectSession(id))?.stores[0].suggestedLocation).toBe(place.code);
    await saveLocation({ ...place, active: false });
    expect((await uberConnectSession(id))?.stores[0].suggestedLocation).toBeUndefined();
  });

  it('does not reuse an old session suggestion after address components were discarded', async () => {
    const id = 'a'.repeat(36);
    await mapping('synthetic-existing-store', 'NDG_6284');
    await getRepo().setKv('uber-connect:' + id, { createdAt: Date.now(), token: 'synthetic-old-token', stores: [{ id: 'synthetic-legacy', name: 'Pi Pita', address: '6284 Avenue Somerled, Montréal', suggestedBrand: 'Pi Pita', suggestedLocation: 'NDG_6284', confirmedByPlatform: true }] });
    const store = (await uberConnectSession(id))!.stores[0];
    expect(store.suggestedLocation).toBeUndefined();
    expect(store.suggestedClover).toBeUndefined();
    expect(store).toMatchObject({ confirmedByPlatform: false });
  });

  it('does not replace a failed catalog read with seed kitchen suggestions', async () => {
    const id = await connect();
    const repo = getRepo();
    const read = repo.getKv.bind(repo);
    vi.spyOn(repo, 'getKv').mockImplementation((key) => key === 'catalog' ? Promise.reject(new Error('catalog unavailable')) : read(key));
    await expect(uberConnectSession(id)).rejects.toThrow('catalog unavailable');
  });
});

describe('Uber discovery and connection visibility', () => {
  it('keeps the complete discovery address and withholds conflicting evidence from a scoped manager', async () => {
    await mapping(providerStores[0].id, 'NDG_6284');
    await getRepo().saveUser({ username: 'scoped', name: 'Synthetic scoped manager', role: 'manager', locations: ['NDG_6284'], active: true, passwordHash: hashPassword(PASSWORD) });
    providerStores[0].location = { ...ADDRESS, state: 'Ontario' };
    const owner = await discover(request('stores/discover', 'owner', { channel: 'uber_eats' }), {});
    expect(await owner.json()).toMatchObject({ evidenceVersion: 1, stores: [{ address: '6284 Avenue Somerled, Montréal, ON, H3X 2B6, CA', confirmedByPlatform: false }] });
    const scoped = await discover(request('stores/discover', 'scoped', { channel: 'uber_eats' }), {});
    expect(await scoped.json()).toMatchObject({ stores: [] });
  });

  it('limits the connection stores and Clover choices to kitchens supported by all records', async () => {
    const historical = [...KNOWN_UBER_KITCHENS.keys()][0];
    providerStores.push({ id: 'synthetic-unmapped', name: 'Pi Pita', location: { ...ADDRESS } });
    providerStores.push({ id: historical, name: 'Pi Pita', location: { ...ADDRESS } });
    providerStores.push({ id: 'synthetic-contradiction', name: 'Pi Pita', location: { ...ADDRESS, state: 'ON' } });
    providerStores.push({ id: 'synthetic-other-kitchen', name: 'Pi Pita', location: { address: '6280 Avenue Somerled' } });
    await mapping(providerStores[0].id, 'NDG_6284');
    await mapping(historical, 'NDG_6284');
    await mapping('synthetic-contradiction', 'NDG_6284');
    await mapping('synthetic-other-kitchen', 'NDG_MAIN', 'TESTMERCH0003');
    await getRepo().saveUser({ username: 'scoped', name: 'Synthetic scoped manager', role: 'manager', locations: ['NDG_6284'], active: true, passwordHash: hashPassword(PASSWORD) });
    const id = await connect();
    const owner = await readSession(request('uber-connect/session?id=' + id), {});
    expect((await owner.json()).stores).toHaveLength(5);
    const scoped = await readSession(request('uber-connect/session?id=' + id, 'scoped'), {});
    const body = await scoped.json();
    expect(body.evidenceVersion).toBe(1);
    expect(body.stores.map((store: { id: string }) => store.id)).toEqual([providerStores[0].id]);
    expect(body.cloverMerchants.map((merchant: { id: string }) => merchant.id)).toEqual(['TESTMERCH0002']);
  });
});
