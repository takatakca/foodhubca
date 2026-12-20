// The 7 Uber store UUIDs the owner gave on 2026-10-04 are all at 5839 Rue Jean-Talon E (Saint-Léonard) in Uber's own
// records, though Uber names most of them "(Hochelaga)". Discovery retains this address history.
// The owner directs all sixteen deliveries to NDG_6284, even when the provider address differs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import rawUber from '../data/actual/platform-stores-uber.json';
import rawLocations from '../data/actual/locations.json';
import { POST } from '../app/api/foodhub/stores/route';
import { GET as listKnown } from '../app/api/foodhub/stores/known/route';
import { POST as discover } from '../app/api/foodhub/stores/discover/route';
import { POST as activate } from '../app/api/foodhub/uber-connect/activate/route';
import * as uber from '../lib/foodhub/adapters/uber-eats';
import { hashPassword } from '../lib/foodhub/auth';
import * as uberProvision from '../lib/foodhub/adapters/uber-provision';
import { KNOWN_UBER_KITCHENS, knownStores } from '../lib/foodhub/known-stores';
import { saveLocation } from '../lib/foodhub/catalog';
import { getRepo } from '../lib/foodhub/repo';

const SAINT_LEONARD_UUIDS = [
  'b6b36ca0-bc57-50d0-a184-1d28bf74771f', '627d09f0-8fb4-57f2-8ec1-6a71984ad267', 'd4e00c50-971f-5eb4-afa2-d48231f98a48',
  'c5585882-ab06-5a2f-bbc2-66fe5ec9179c', '8c0a69ee-1667-5aa7-a8e6-7fdb707095da', '8179598e-a40f-509e-8b03-59ce49d57d77',
  '7656b055-48d1-5f46-a6a7-2a0d23668c0b',
];
type Row = { store_id: string; uber_name?: string; name_on_uber: string; location_code?: string; address_on_uber: string };
const stores = rawUber.stores as Row[];
const ndg = rawUber.ndg_not_mapped.stores as Row[];

const saved: Record<string, string | undefined> = {};
const ENV: Record<string, string | undefined> = {
  FOODHUB_FORCE_MEMORY: 'true', DASHBOARD_PASSWORD: 'Owner-pass-123', SESSION_SECRET: undefined,
  UBER_CLIENT_ID: undefined, UBER_CLIENT_SECRET: undefined, UBER_ACCESS_TOKEN: undefined,
};
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  (globalThis as any).__foodhubMem = undefined;
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  vi.restoreAllMocks();
});

const ctx = { params: Promise.resolve({}) } as any;
const ownerPost = (path: string, body: Record<string, unknown>) => new Request(`http://hub.local/api/foodhub/${path}`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from('owner:Owner-pass-123').toString('base64')}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const save = (body: Record<string, unknown>) => POST(ownerPost('stores', body), ctx);

describe('the 7 known Uber stores have Saint-Léonard provider addresses', () => {
  it('data/actual records SAINT_LEONARD and 5839 Jean-Talon for exactly those 7 UUIDs', () => {
    expect(stores.map((s) => s.store_id).sort()).toEqual([...SAINT_LEONARD_UUIDS].sort());
    expect(stores.every((s) => s.location_code === 'SAINT_LEONARD' && /^5839 Rue Jean-Talon E\b.*H1S 1M4$/.test(s.address_on_uber))).toBe(true);
    expect((rawLocations as Array<{ code: string; address_line_1: string }>).find((l) => l.code === 'SAINT_LEONARD')?.address_line_1).toBe('5839 Rue Jean-Talon E');
    expect([...KNOWN_UBER_KITCHENS.values()]).toEqual(Array(7).fill('SAINT_LEONARD'));
  });

  it("Uber's own name and address pick Saint-Léonard: the civic number beats the \"(Hochelaga)\" in the name", () => {
    for (const s of stores) expect(uberProvision.suggestMapping(s.name_on_uber, s.address_on_uber).suggestedLocation, s.name_on_uber).toBe('SAINT_LEONARD');
    // Without an address, the name alone says Hochelaga — the reason the known kitchen is used instead of the name.
    expect(uberProvision.suggestMapping('Pi pita (Hochelaga)').suggestedLocation).toBe('HOCHELAGA');
  });

  it('the nine NDG provider IDs are distinct and recorded at 6280 Somerled, never Po Poulet', () => {
    expect(ndg.length).toBe(9);
    expect(ndg.some((s) => SAINT_LEONARD_UUIDS.includes(s.store_id))).toBe(false);
    expect(ndg.every((s) => /^6280 Somerled|^6280 Avenue Somerled/.test(s.address_on_uber) && (s.location_code === undefined || s.location_code === 'NDG_MAIN'))).toBe(true);
    expect([...stores, ...ndg].some((s) => /po\s*poulet|peau\s*poulet/i.test(`${s.name_on_uber} ${s.uber_name ?? ''}`))).toBe(false);
    expect(ndg.every((s) => !KNOWN_UBER_KITCHENS.has(s.store_id))).toBe(true);
  });
});

describe('Stores → Mapping: known Uber stores', () => {
  it('suggests Saint-Léonard for an unlinked store, even without the Uber keys', async () => {
    const list = await knownStores();
    expect(list).toHaveLength(7);
    expect(list.every((k) => !k.confirmedByPlatform && k.suggestedLocation === 'SAINT_LEONARD' && k.expectedLocation === 'SAINT_LEONARD' && !k.locationMismatch)).toBe(true);
  });

  it('keeps the recorded kitchen distinct from a kitchen suggested by a current Uber address', async () => {
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...uber.uberEatsAdapter.readiness(), configured: true });
    const details = vi.spyOn(uber, 'fetchUberStoreDetails');
    for (const result of [
      { ok: false, error: 'invalid_scope' }, { ok: true, name: 'Test brand' },
    ]) {
      details.mockResolvedValue(result);
      const list = await knownStores();
      expect(list[0]).toMatchObject({ confirmedByPlatform: false, expectedLocation: 'SAINT_LEONARD' });
    }
    details.mockResolvedValue({ ok: true, address: '100 Example Street' });
    expect((await knownStores())[0]).toMatchObject({ confirmedByPlatform: false, expectedLocation: null, suggestedLocation: null });
    details.mockResolvedValue({ ok: true, address: '6280 Avenue Somerled' });
    const list = await knownStores();
    expect(list[0]).toMatchObject({ confirmedByPlatform: true, expectedLocation: 'NDG_MAIN' });
  });

  it('retains provider geography while repairing a legacy row to the shared NDG register', async () => {
    const id = '627d09f0-8fb4-57f2-8ec1-6a71984ad267';
    const mapping = { channel: 'uber_eats', channelStoreId: id, brandName: 'PPP Pizzeria' };
    const first = await save({ ...mapping, locationCode: 'NDG_6284', cloverMerchantId: 'TESTMERCH0002', menuLocked: true, autoAccept: false });
    expect(first.status).toBe(409);
    expect(await getRepo().findStore('uber_eats', id)).toBeNull();
    // A pre-existing row must still be inspectable and repairable. New writes cannot create it.
    await getRepo().upsertStore({ ...mapping, channel: 'uber_eats', locationCode: 'NDG_6284', cloverMerchantId: 'TESTMERCH0002',
      autoAccept: false, online: true, meta: { menuLocked: true } });
    const wrong = (await knownStores()).find((k) => k.storeId === id)!;
    expect(wrong).toMatchObject({ expectedLocation: 'SAINT_LEONARD', confirmedByPlatform: false, historicalLocationMismatch: true, locationMismatch: false, mapped: { brandName: 'PPP Pizzeria', locationCode: 'NDG_6284' } });
    expect((await knownStores()).filter((k) => k.historicalLocationMismatch)).toHaveLength(1);

    const before = await getRepo().findStore('uber_eats', id);
    const move = { ...mapping, locationCode: 'SAINT_LEONARD' };
    const rowId = wrong.mapped!.id;
    for (const incomplete of [move, { ...move, id: rowId, cloverMerchantId: ' ' }, { ...move, id: '00000000-0000-4000-8000-000000000001' }]) {
      const refused = await save(incomplete);
      expect(refused.status).toBe(400);
      expect((await refused.json()).error).toMatch(/destination Clover merchant/);
    }
    expect((await save({ ...move, id: rowId, cloverMerchantId: '123456789' })).status).toBe(400);
    expect(await getRepo().findStore('uber_eats', id)).toEqual(before);

    expect((await save({ ...move, id: rowId, cloverMerchantId: 'TESTMERCH0003' })).status).toBe(409);
    const repair = { ...mapping, locationCode: 'NDG_6284' };
    for (const permit of [{ cloverMerchantId: ' YJ4W50YPJQSQ1 ' }, {}]) {
      expect((await save({ ...repair, id: rowId, ...permit })).status).toBe(200);
      const store = await getRepo().findStore('uber_eats', id);
      expect(store).toMatchObject({ id: rowId, locationCode: 'NDG_6284', brandName: 'PPP Pizzeria', cloverMerchantId: 'YJ4W50YPJQSQ1', autoAccept: false });
      expect(store?.meta?.menuLocked).toBe(true);
    }
    // Sharing the correct register cannot authorize a second destination or a register change.
    expect((await save({ ...move, id: rowId, cloverMerchantId: 'YJ4W50YPJQSQ1' })).status).toBe(409);
    expect((await save({ ...repair, id: rowId, cloverMerchantId: 'RNVTBYMCKXEJ1' })).status).toBe(409);
    expect(await getRepo().findStore('uber_eats', id)).toMatchObject({ id: rowId, locationCode: 'NDG_6284', cloverMerchantId: 'YJ4W50YPJQSQ1' });
  });

  it('validates every Uber activation pick before calling the provider or saving any mapping', async () => {
    const storeId = 'synthetic-moved-uber-store';
    const brandName = 'PPP Pizzeria';
    expect((await save({ channel: 'uber_eats', channelStoreId: storeId, brandName, locationCode: 'NDG_6284', cloverMerchantId: 'TESTMERCH0002', autoAccept: false, menuLocked: true })).status).toBe(200);
    const before = await getRepo().findStore('uber_eats', storeId);
    const readiness = uber.uberEatsAdapter.readiness();
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...readiness, canSend: true });
    const provider = vi.spyOn(uberProvision, 'activateUberStores').mockImplementation(async (_id, picks) => picks.map((pick) => ({
      storeId: pick.storeId, result: { channel: 'uber_eats', status: 'done', ok: true, message: 'OK' }, enabled: null, pos: null, message: 'OK',
    })));
    const destination = { storeId, brandName, locationCode: 'SAINT_LEONARD' };
    const fresh = { storeId: 'synthetic-new-uber-store', brandName, locationCode: 'NDG_6284' };
    const request = (pick: typeof destination & { cloverMerchantId?: string }) => activate(ownerPost('uber-connect/activate', { id: 'synthetic-session', stores: [fresh, pick] }), ctx);

    const refused = await request(destination);
    expect(refused.status).toBe(400);
    expect((await refused.json()).error).toMatch(/destination Clover merchant/);
    expect(provider).not.toHaveBeenCalled();
    expect(await getRepo().listStores('uber_eats')).toEqual([before]);

    expect((await request({ ...destination, cloverMerchantId: 'TESTMERCH0003' })).status).toBe(200);
    expect((await request(destination)).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(await getRepo().findStore('uber_eats', fresh.storeId)).toMatchObject({ locationCode: fresh.locationCode, cloverMerchantId: null });
    expect(await getRepo().findStore('uber_eats', storeId)).toMatchObject({ id: before!.id, locationCode: destination.locationCode, brandName, cloverMerchantId: 'TESTMERCH0003', autoAccept: false, meta: { menuLocked: true } });
  });
});

describe('scope of merchant inventory route results', () => {
  const managerPassword = 'Test-manager-123';

  async function manager(username: string, locations: string[]) {
    await getRepo().saveUser({
      username, name: 'Test manager', role: 'manager', locations, active: true,
      passwordHash: hashPassword(managerPassword),
    });
  }

  function inventoryRequest(endpoint: 'known' | 'discover', username = 'owner') {
    const password = username === 'owner' ? 'Owner-pass-123' : managerPassword;
    const headers = {
      authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
      'content-type': 'application/json',
    };
    return new Request(`http://hub.local/api/foodhub/stores/${endpoint}`, endpoint === 'known'
      ? { headers }
      : { headers, method: 'POST', body: JSON.stringify({ channel: 'uber_eats' }) });
  }

  async function linkStore(channelStoreId: string, locationCode: string) {
    // Seed historical conflicts below the guarded write API for these read-only visibility tests.
    await getRepo().upsertStore({ channel: 'uber_eats', channelStoreId, brandName: 'PPP Pizzeria', locationCode,
      cloverMerchantId: null, autoAccept: false, online: true, meta: {} });
  }

  it('reports interrupted provider discovery without listing stores or changing saved kitchen assignments', async () => {
    await linkStore('linked-store', 'SAINT_LEONARD');
    const before = await getRepo().listStores('uber_eats');
    const readiness = uber.uberEatsAdapter.readiness();
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...readiness, canSend: true });
    vi.spyOn(uber, 'discoverUberStores').mockRejectedValue(new uber.IncompleteUberStoreListError('Uber repeated a page.'));
    const response = await discover(inventoryRequest('discover'), ctx);
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({ ok: false, code: 'incomplete_uber_store_list' });
    expect(body).not.toHaveProperty('stores');
    expect(await getRepo().listStores('uber_eats')).toEqual(before);
  });

  it('retains all seven historical divergences for the owner when Uber refuses inspection', async () => {
    for (const storeId of KNOWN_UBER_KITCHENS.keys()) await linkStore(storeId, 'NDG_6284');
    const before = await getRepo().listStores('uber_eats');
    const readiness = uber.uberEatsAdapter.readiness();
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...readiness, configured: true });
    vi.spyOn(uber, 'fetchUberStoreDetails').mockResolvedValue({ ok: false, error: 'invalid_scope' });

    const response = await listKnown(inventoryRequest('known'), ctx);
    expect(response.status).toBe(200);
    const { stores, evidenceVersion } = await response.json();
    expect(evidenceVersion).toBe(1);
    expect(stores).toHaveLength(7);
    for (const store of stores) expect(store).toMatchObject({
      recordedLocation: 'SAINT_LEONARD', historicalLocationMismatch: true,
      expectedLocation: 'SAINT_LEONARD', confirmedByPlatform: false, locationMismatch: false, mapped: { locationCode: 'NDG_6284' },
    });
    expect(await getRepo().listStores('uber_eats')).toEqual(before);
  });

  it('keeps historical disagreement when a live address is unresolved or matches the saved kitchen', async () => {
    const [conflicting] = KNOWN_UBER_KITCHENS.keys();
    await linkStore(conflicting, 'NDG_6284');
    await manager('ndg-manager', ['NDG_6284']);
    const readiness = uber.uberEatsAdapter.readiness();
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...readiness, configured: true });
    const details = vi.spyOn(uber, 'fetchUberStoreDetails').mockResolvedValue({ ok: true, address: '100 Example Street' });
    const inspect = async () => {
      const response = await listKnown(inventoryRequest('known'), ctx);
      return (await response.json()).stores.find((store: { storeId: string }) => store.storeId === conflicting);
    };

    expect(await inspect()).toMatchObject({
      recordedLocation: 'SAINT_LEONARD', historicalLocationMismatch: true,
      expectedLocation: null, suggestedLocation: null, confirmedByPlatform: false, locationMismatch: false,
    });
    details.mockResolvedValue({ ok: true, address: '6284 Avenue Somerled, Montréal' });
    expect(await inspect()).toMatchObject({
      recordedLocation: 'SAINT_LEONARD', historicalLocationMismatch: true,
      expectedLocation: 'NDG_6284', suggestedLocation: 'NDG_6284', confirmedByPlatform: true, locationMismatch: false,
    });
    const scoped = await listKnown(inventoryRequest('known', 'ndg-manager'), ctx);
    expect(await scoped.json()).toMatchObject({ stores: [] });
  });

  it('withholds an unresolved provider address even when every recorded kitchen is in the manager’s scope', async () => {
    await manager('scoped-manager', ['SAINT_LEONARD', 'NDG_6284']);
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...uber.uberEatsAdapter.readiness(), configured: true });
    vi.spyOn(uber, 'fetchUberStoreDetails').mockResolvedValue({ ok: true, address: '42 Rue Hors Catalogue' });
    const scoped = await listKnown(inventoryRequest('known', 'scoped-manager'), ctx);
    expect(scoped.status).toBe(200);
    expect(await scoped.json()).toMatchObject({ stores: [] });
  });

  it('shows known stores only at the recorded kitchen and hides conflicting mappings from single-kitchen managers', async () => {
    const [conflicting] = KNOWN_UBER_KITCHENS.keys();
    await linkStore(conflicting, 'NDG_6284');
    await manager('saint-manager', ['SAINT_LEONARD']);
    await manager('ndg-manager', ['NDG_6284']);

    const owner = await listKnown(inventoryRequest('known'), ctx);
    expect(owner.status).toBe(200);
    expect((await owner.json()).stores).toHaveLength(7);
    const saint = await listKnown(inventoryRequest('known', 'saint-manager'), ctx);
    expect(saint.status).toBe(200);
    expect((await saint.json()).stores).toHaveLength(6);
    const ndg = await listKnown(inventoryRequest('known', 'ndg-manager'), ctx);
    expect(ndg.status).toBe(200);
    expect(await ndg.json()).toMatchObject({ stores: [] });
  });

  it('keeps discovery complete for unscoped users and withholds unknown and conflicting stores from a scoped manager', async () => {
    const [conflicting, recorded] = KNOWN_UBER_KITCHENS.keys();
    const ndgAddress = rawLocations.find((loc) => loc.code === 'NDG_6284')!.address_line_1;
    const stores = [
      { id: 'test-mapped-uber-store', name: 'Mapped store' },
      { id: 'test-unmapped-uber-store', name: 'Unmapped store' },
      { id: conflicting, name: 'Conflicting mapping' },
      { id: recorded, name: 'Recorded kitchen' },
      { id: 'test-moved-uber-store', name: 'Address conflicts with mapping', address: ndgAddress },
    ];
    const readiness = uber.uberEatsAdapter.readiness();
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...readiness, canSend: true });
    vi.spyOn(uber, 'discoverUberStores').mockResolvedValue(stores);
    await linkStore('test-mapped-uber-store', 'SAINT_LEONARD');
    await linkStore(conflicting, 'NDG_6284');
    await linkStore('test-moved-uber-store', 'SAINT_LEONARD');
    await manager('saint-manager', ['SAINT_LEONARD']);

    const owner = await discover(inventoryRequest('discover'), ctx);
    expect(owner.status).toBe(200);
    expect(await owner.json()).toMatchObject({ stores });
    const saint = await discover(inventoryRequest('discover', 'saint-manager'), ctx);
    expect(saint.status).toBe(200);
    expect(await saint.json()).toMatchObject({ stores: [stores[0], stores[3]] });
  });
});

describe('merchant address evidence', () => {
  it.each([
    ['6284 Avenue Somerled, Montréal', 'NDG_6284', true],
    ['6280 Somerled Ave', 'NDG_MAIN', true],
    ['6284 Av Somerled, Montréal QC H3X 2B6, Canada', 'NDG_6284', true],
    ['6284 Av Somerled, Montréal, ON, H3X 2B6', null, false],
    ['6284 Av Somerled, Montréal, US', null, false],
    ['6284 Av Somerled, Laval', null, false],
    ['6284 Av Somerled, Laval QC H3X 2B6', null, false],
    ['6284 Av Somerled, local 2, Montréal', null, false],
    ['6284 Av Somerled, Montréal, QC H1W 2E6', null, false],
    ['5837 Rue Jean-Talon Est, Montréal', 'SAINT_LEONARD', true],
    ['5839 rue Jean-Talon Est, Saint-Léonard', 'SAINT_LEONARD', true],
    ['6280 Rue Exemple, Montréal', null, false],
    ['6280 Avenue Somerled Ouest', null, false],
    ['Av. Somerled', null, false],
    ['Rue Jean-Talon Est', null, false],
    ['Saint-Léonard', null, false],
    ['', 'SAINT_LEONARD', false],
  ] as const)('resolves the kitchen from the returned street address %j', async (address, expectedLocation, confirmedByPlatform) => {
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...uber.uberEatsAdapter.readiness(), configured: true });
    vi.spyOn(uber, 'fetchUberStoreDetails').mockResolvedValue({ ok: true, name: 'Pi pita (Hochelaga)', address });
    const rows = await knownStores();
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      expect(row).toMatchObject({ expectedLocation, suggestedLocation: expectedLocation, confirmedByPlatform });
    }
  });

  it('does not substitute seed kitchens after a catalog read fails', async () => {
    vi.spyOn(getRepo(), 'getKv').mockRejectedValue(new Error('catalog temporarily unavailable'));
    await expect(knownStores()).rejects.toThrow('catalog temporarily unavailable');
  });

  it('requires a unique active kitchen, including for a historical fallback', async () => {
    const result = vi.spyOn(uber, 'fetchUberStoreDetails');
    vi.spyOn(uber.uberEatsAdapter, 'readiness').mockReturnValue({ ...uber.uberEatsAdapter.readiness(), configured: true });
    const place = { code: 'TEST_KITCHEN_A', name: 'Test kitchen', address: '42 Rue Exemple', active: true };
    result.mockResolvedValue({ ok: true, address: place.address });
    await saveLocation(place);
    expect((await knownStores())[0].suggestedLocation).toBe(place.code);
    await saveLocation({ ...place, code: 'TEST_KITCHEN_B' });
    expect((await knownStores())[0]).toMatchObject({ suggestedLocation: null, confirmedByPlatform: false });
    await saveLocation({ ...place, active: false });
    expect((await knownStores())[0].suggestedLocation).toBe('TEST_KITCHEN_B');
    result.mockResolvedValue({ ok: true, address: '   ' });
    await saveLocation({ code: 'SAINT_LEONARD', name: 'Test historical kitchen', address: '', active: false });
    expect((await knownStores())[0]).toMatchObject({ suggestedLocation: null, recordedLocation: 'SAINT_LEONARD', confirmedByPlatform: false });
  });
});
