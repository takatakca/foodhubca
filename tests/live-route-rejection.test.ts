import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { captureBindingSnapshot } from '../lib/foodhub/screen-capture-binding';
import { recordHeartbeat, SCREENS } from '../lib/foodhub/screens';
import { processIncomingOrder, sendToClover } from '../lib/foodhub/pipeline';
import { POST as activate } from '../app/api/foodhub/uber-connect/activate/route';
import { uberEatsAdapter } from '../lib/foodhub/adapters/uber-eats';
import * as provision from '../lib/foodhub/adapters/uber-provision';
import { POST } from '../app/api/foodhub/stores/route';
import { saveBrand, saveLocation } from '../lib/foodhub/catalog';
import { getRepo } from '../lib/foodhub/repo';
import { buildOptionAPayload } from '../scripts/build-foodhub-option-a-payload.mjs';

const register = 'YJ4W50YPJQSQ1';
const excluded = 'RNVTBYMCKXEJ1';
const packet = buildOptionAPayload({ ndg6284MerchantId: register });
const [first, second] = packet.mappings;
const other = packet.mappings[7];
const password = 'isolated-test-routing';
const write = (row: object) => POST(new Request('https://foodhub.example.test/api/foodhub/stores', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from('owner:' + password).toString('base64') },
  body: JSON.stringify(row),
}), {});

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('SESSION_SECRET', 'isolated-routing-session-test');
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  for (const name of new Set(packet.mappings.map(s => s.brandName))) await saveBrand({ name, active: true });
  for (const code of ['SAINT_LEONARD', 'NDG_MAIN', 'NDG_6284']) await saveLocation({ code, name: code, active: true, address: '' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it.each([
  ['separate Saint-Léonard kitchen', { locationCode: 'SAINT_LEONARD' }],
  ['separate NDG kitchen', { locationCode: 'NDG_MAIN' }],
  ['another catalog brand', { brandName: second.brandName }],
  ['missing register', { cloverMerchantId: null }],
  ['unapproved register', { cloverMerchantId: 'NDGTEST000001' }],
  ['dormant register', { cloverMerchantId: excluded }],
  ['lowercase dormant register', { cloverMerchantId: excluded.toLowerCase() }],
] as const)('rejects %s before writing an approved Uber mapping', async (_name, patch) => {
  expect((await write({ ...first, ...patch })).status).toBe(409);
  expect(await getRepo().findStore('uber_eats', first.channelStoreId)).toBeNull();
});

it('routes both provider groups to the single NDG register and retains sixteen distinct store IDs', async () => {
  expect(packet.mappings).toHaveLength(16);
  const repo = getRepo();
  for (const mapping of packet.mappings) expect((await write(mapping)).status).toBe(200);
  const stores = await repo.listStores('uber_eats');
  expect(stores).toHaveLength(16);
  expect(new Set(stores.map(s => s.channelStoreId)).size).toBe(16);
  expect(stores.filter(s => s.cloverMerchantId === excluded)).toHaveLength(0);
  expect(stores.filter(s => s.locationCode === 'NDG_6284' && s.cloverMerchantId === register && !s.autoAccept && !s.online)).toHaveLength(16);
  const screen = { name: 'Mock orders', platform: 'ubereats' as const, locationCode: 'NDG_6284', createdAt: new Date().toISOString(), createdBy: 'owner', viewUrl: 'https://screens.example.test/s09/' };
  for (const [id, rows] of [['s09', packet.mappings.slice(0, 7)], ['s10', packet.mappings.slice(7)]] as const) {
    const storeIds = rows.map(row => row.channelStoreId);
    const snapshot = await captureBindingSnapshot({ ...screen, id, storeIds });
    expect(snapshot.blocked).toBe(false);
    expect(snapshot.destinations.map(d => d.channelStoreId).sort()).toEqual([...storeIds].sort());
    expect(snapshot.destinations.every(d => d.merchantId === register && d.locationCode === 'NDG_6284')).toBe(true);
    expect((await captureBindingSnapshot({ ...screen, id, storeIds: [] })).blocked).toBe(true);
    expect((await captureBindingSnapshot({ ...screen, id, storeIds: [...storeIds, 'missing'] })).blocked).toBe(true);
  }
  expect((await write({ ...other, cloverMerchantId: excluded })).status).toBe(409);
  expect((await write({ ...second, cloverMerchantId: 'ANOTHER000001' })).status).toBe(409);
  expect((await repo.listStores('uber_eats')).every(row => row.cloverMerchantId === register)).toBe(true);
});

it.each([
  ['s01', 'doordash'], ['s02', 'doordash'], ['s09', 'ubereats'],
  ['s10', 'ubereats'], ['s15', 'skip'], ['s16', 'skip'],
] as const)('withholds %s capture on a legacy or unrelated kitchen during the single-counter rollout', async (id, platform) => {
  const repo = getRepo();
  const verified = await repo.upsertStore({ ...first, online: false, meta: {} });
  const channel = platform === 'ubereats' ? 'uber_eats' : platform;
  const screen = { id, platform, name: 'Fixture', createdAt: new Date().toISOString(), createdBy: 'owner',
    viewUrl: `https://screens.example.test/${id}/` };
  const approved = platform === 'ubereats' ? verified : await repo.upsertStore({
    channel, channelStoreId: 'assigned-store', brandName: first.brandName, locationCode: verified.locationCode,
    cloverMerchantId: register, online: false, autoAccept: false, meta: {},
  });
  const good = { ...screen, locationCode: approved.locationCode, storeIds: [approved.channelStoreId] };
  expect(await captureBindingSnapshot(good)).toMatchObject({ blocked: false, destinations: [{ merchantId: register }] });

  // A separate row with a valid-looking register must not re-enable the reader on the old kitchen.
  for (const locationCode of ['UNRELATED', 'NDG_MAIN', 'SAINT_LEONARD']) {
    const wrong = await repo.upsertStore({ channel, channelStoreId: 'legacy-store', locationCode,
      brandName: first.brandName, cloverMerchantId: 'WRONGTEST0001', online: false, autoAccept: false, meta: {} });
    const moved = { ...screen, locationCode, storeIds: [wrong.channelStoreId] };
    expect(await captureBindingSnapshot(moved)).toMatchObject({ blocked: true, stores: [], destinations: [] });
    await repo.putDocs(SCREENS, [{ id, key: locationCode, at: screen.createdAt, data: moved }]);
    const lookup = await recordHeartbeat({ screens: [], assignmentFor: id, proof: true });
    expect(lookup.assignment).toMatchObject({ bindingRevision: null, proof: { mapped: false } });
  }
  expect(fetch).not.toHaveBeenCalled();
});

it('preserves unrelated screens and isolated numbered fixtures until a live route appears', async () => {
  const repo = getRepo();
  const local = await repo.upsertStore({ channel: 'skip', channelStoreId: 'local-store', locationCode: 'UNRELATED',
    brandName: first.brandName, cloverMerchantId: 'LOCALTEST0001', online: false, autoAccept: false, meta: {} });
  const screen = { id: 's16', platform: 'skip' as const, name: 'Demo', locationCode: local.locationCode,
    storeIds: [local.channelStoreId], createdAt: new Date().toISOString(), createdBy: 'owner', viewUrl: 'https://screens.example.test/s16/' };
  expect((await captureBindingSnapshot(screen)).blocked).toBe(false);
  await repo.upsertStore({ ...first, online: false, meta: {} });
  expect(await captureBindingSnapshot(screen)).toMatchObject({ blocked: true, destinations: [] });
  expect((await captureBindingSnapshot({ ...screen, id: 's17' })).blocked).toBe(false);
});

it('stages new approved store rows offline and never defaults to automatic acceptance', async () => {
  const { autoAccept, ...input } = first;
  expect(autoAccept).toBe(false);
  expect((await write(input)).status).toBe(200);
  expect(await getRepo().findStore('uber_eats', first.channelStoreId)).toMatchObject({ online: false, autoAccept: false });
});

it('preserves concurrent register edits when repairing a misrouted store', async () => {
  const repo = getRepo();
  const previous = await repo.upsertStore({ ...first, locationCode: 'NDG_6284', cloverMerchantId: 'OLDTEST000001', online: false, meta: {} });
  const read = repo.findStore.bind(repo);
  vi.spyOn(repo, 'findStore').mockImplementationOnce(async (...args) => {
    const stale = await read(...args);
    await repo.updateStore(previous.id, { cloverMerchantId: 'NEWTEST000001' });
    return stale;
  });
  expect((await write(first)).status).toBe(409);
  expect((await read('uber_eats', first.channelStoreId))?.cloverMerchantId).toBe('NEWTEST000001');
});

const sample = () => ({
  channel: first.channel, marketplace: first.channel, channelStoreId: first.channelStoreId, externalOrderId: 'held-uber-order',
  fulfillment: 'delivery' as const, placedAt: new Date().toISOString(), currency: 'CAD' as const,
  subtotal: 10, deliveryFee: 0, tax: 0, tip: 0, discount: 0, total: 10, raw: {},
  lines: [{ name: 'Dish', quantity: 1, unitPrice: 10, total: 10, modifiers: [] }],
});

it.each(['direct', 'manual', 'unmapped'])('keeps %s intake visible without falling back to an unapproved register', async (mode) => {
  vi.stubEnv('FOODHUB_POS_INJECTION', 'off');
  if (mode !== 'unmapped') await getRepo().upsertStore({ ...first, locationCode: 'NDG_6284', cloverMerchantId: 'OLDTEST000001', online: true, meta: {} });
  const out = await processIncomingOrder({ ...sample(), ...(mode === 'manual' && { viaHub: 'screen' as const, raw: { source: 'screen_entry' } }) });
  expect(out.pos).toMatchObject({ ok: false, error: expect.stringContaining('approved Uber kitchen') });
  expect(await getRepo().getOrder(out.order.id)).toMatchObject({ status: 'new', posError: expect.stringContaining('Clover register') });
  expect(out.accept).toBeUndefined();
});

it('checks the approved route again when a register changes during dispatch setup', async () => {
  const repo = getRepo();
  const store = await repo.upsertStore({ ...first, online: true, meta: {} });
  const { order } = await repo.insertOrderIfNew({ ...sample(), locationCode: first.locationCode, brandName: first.brandName });
  await repo.updateStore(store.id, { cloverMerchantId: 'NEWTEST000001' });
  expect(await sendToClover(order, store)).toMatchObject({ ok: false, mappingChanged: true, error: expect.stringContaining('approved Uber kitchen') });
});

it.each(['doordash', 'skip'] as const)('requires assigned %s stores and the explicit shared register', async platform => {
  const repo = getRepo();
  const shop = await repo.upsertStore({ channel: platform, channelStoreId: 'demo-store', locationCode: 'NDG_6284', cloverMerchantId: register,
    brandName: first.brandName, online: false, autoAccept: false, meta: {} });
  const screen = { id: platform === 'skip' ? 's15' : 's01', platform, name: 'Demo', locationCode: shop.locationCode, createdAt: new Date().toISOString(), createdBy: 'owner', viewUrl: 'https://screens.example.test/s01/' };
  const check = (storeIds: string[]) => captureBindingSnapshot({ ...screen, storeIds });
  const assigned = [shop.channelStoreId];
  expect(await check([])).toMatchObject({ blocked: true, destinations: [] });
  expect(await check([...assigned, 'unknown'])).toMatchObject({ blocked: true });
  expect(await check(assigned)).toMatchObject({ blocked: false, destinations: [{ merchantId: shop.cloverMerchantId }] });
  await repo.updateStore(shop.id, { cloverMerchantId: null });
  expect(await check(assigned)).toMatchObject({ blocked: true });
  await repo.updateStore(shop.id, { cloverMerchantId: excluded });
  expect(await check(assigned)).toMatchObject({ blocked: true });
  await repo.updateStore(shop.id, { cloverMerchantId: register });
  await repo.upsertStore({ ...first, online: false, meta: {} });
  expect(await check(assigned)).toMatchObject({ blocked: false, destinations: [{ merchantId: register }] });
});

it.each(['missing', 'wrong kitchen', 'rekey', 'race', 'staged'] as const)('validates the shared destination before and after a mocked Uber activation for %s', async reason => {
  const repo = getRepo();
  const prior = reason === 'missing' ? null : await repo.upsertStore({ ...first, online: false, meta: {} });
  const ready = uberEatsAdapter.readiness();
  vi.spyOn(uberEatsAdapter, 'readiness').mockReturnValue({ ...ready, canSend: true });
  const send = vi.spyOn(provision, 'activateUberStores').mockImplementation(async () => {
    if (reason === 'race') await repo.updateStore(prior!.id, { cloverMerchantId: 'NEWTEST000001' });
    return [{ storeId: first.channelStoreId, result: { channel: 'uber_eats', status: 'done', ok: true, message: 'OK' }, enabled: null, pos: null, message: 'OK' }];
  });
  const pick = { storeId: first.channelStoreId, brandName: first.brandName, locationCode: reason === 'wrong kitchen' ? 'SAINT_LEONARD' : first.locationCode,
    cloverMerchantId: reason === 'rekey' ? excluded : first.cloverMerchantId };
  const res = await activate(new Request('https://foodhub.example.test/api/foodhub/uber-connect/activate', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from('owner:' + password).toString('base64') },
    body: JSON.stringify({ id: 'synthetic-session', stores: [pick] }),
  }), {});
  expect(res.status).toBe(reason === 'staged' ? 200 : 409);
  expect(send).toHaveBeenCalledTimes(reason === 'race' || reason === 'staged' ? 1 : 0);
  const saved = await repo.findStore('uber_eats', first.channelStoreId);
  if (reason === 'race') expect(saved?.cloverMerchantId).toBe('NEWTEST000001');
  else if (reason === 'staged') expect(saved).toMatchObject({ id: prior!.id, locationCode: 'NDG_6284', cloverMerchantId: register, autoAccept: false, online: false, meta: { awaitingProvision: true } });
  else expect(saved).toEqual(prior);
});

it.each(['doordash', 'skip', 'uber_eats'] as const)('blocks the dormant register for a new %s store before any assignment', async channel => {
  expect((await write({ ...first, channel, channelStoreId: 'new-provider', cloverMerchantId: excluded })).status).toBe(409);
  expect(await getRepo().listStores()).toHaveLength(0);
});
