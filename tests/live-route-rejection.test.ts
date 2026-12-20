import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { captureBindingSnapshot } from '../lib/foodhub/screen-capture-binding';
import { processIncomingOrder, sendToClover } from '../lib/foodhub/pipeline';
import { POST as activate } from '../app/api/foodhub/uber-connect/activate/route';
import { uberEatsAdapter } from '../lib/foodhub/adapters/uber-eats';
import * as provision from '../lib/foodhub/adapters/uber-provision';
import { POST } from '../app/api/foodhub/stores/route';
import { saveBrand, saveLocation } from '../lib/foodhub/catalog';
import { getRepo } from '../lib/foodhub/repo';
import { buildOptionAPayload } from '../scripts/build-foodhub-option-a-payload.mjs';

const packet = buildOptionAPayload({ saintLeonardMerchantId: 'SAINTTEST0001', ndgMainMerchantId: 'NDGTEST000001' });
const [first, second] = packet.mappings;
const other = packet.mappings.find(s => s.locationCode === 'NDG_MAIN')!;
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
  for (const name of new Set([first.brandName, second.brandName, other.brandName])) await saveBrand({ name, active: true });
  for (const code of ['SAINT_LEONARD', 'NDG_MAIN', 'NDG_6284']) await saveLocation({ code, name: code, active: true, address: '' });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it.each([
  ['incorrect kitchen', { locationCode: 'NDG_6284' }],
  ['another catalog brand', { brandName: second.brandName }],
  ['missing register', { cloverMerchantId: null }],
  ['historical register', { cloverMerchantId: 'yj4w50ypjqsq1' }],
  ['dormant register', { cloverMerchantId: 'RNVTBYMCKXEJ1' }],
] as const)('rejects %s before writing an approved Uber mapping', async (_name, patch) => {
  expect((await write({ ...first, ...patch })).status).toBe(409);
  expect(await getRepo().findStore('uber_eats', first.channelStoreId)).toBeNull();
});

it('prevents splitting a kitchen or sharing its register across kitchens', async () => {
  expect((await write(first)).status).toBe(200);
  expect((await write({ ...other, cloverMerchantId: first.cloverMerchantId })).status).toBe(409);
  expect((await write({ ...second, cloverMerchantId: other.cloverMerchantId })).status).toBe(409);
  expect((await write(other)).status).toBe(200);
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

it.each(['direct', 'manual', 'unmapped'])('keeps %s intake visible without falling back to the old register', async (mode) => {
  vi.stubEnv('FOODHUB_POS_INJECTION', 'off');
  if (mode !== 'unmapped') await getRepo().upsertStore({ ...first, locationCode: 'NDG_6284', cloverMerchantId: 'OLDTEST000001', online: true, meta: {} });
  const out = await processIncomingOrder({ ...sample(), ...(mode === 'manual' && { viaHub: 'screen' as const, raw: { source: 'screen_entry' } }) });
  expect(out.pos).toMatchObject({ ok: false, error: expect.stringContaining('approved Uber kitchen') });
  expect(await getRepo().getOrder(out.order.id)).toMatchObject({ status: 'new', posError: expect.stringContaining('dedicated Clover register') });
  expect(out.accept).toBeUndefined();
});

it('checks the approved route again when a register changes during dispatch setup', async () => {
  const repo = getRepo();
  const store = await repo.upsertStore({ ...first, online: true, meta: {} });
  const { order } = await repo.insertOrderIfNew({ ...sample(), locationCode: first.locationCode, brandName: first.brandName });
  await repo.updateStore(store.id, { cloverMerchantId: 'NEWTEST000001' });
  expect(await sendToClover(order, store)).toMatchObject({ ok: false, mappingChanged: true, error: expect.stringContaining('approved Uber kitchen') });
});

it.each(['doordash', 'skip'] as const)('requires assigned %s stores and an explicit, exclusive kitchen register', async platform => {
  const repo = getRepo();
  const shop = await repo.upsertStore({ channel: platform, channelStoreId: 'demo-store', locationCode: 'NDG_MAIN', cloverMerchantId: 'NDGTEST000001',
    brandName: first.brandName, online: false, autoAccept: false, meta: {} });
  const screen = { id: 's01', platform, name: 'Demo', locationCode: shop.locationCode, createdAt: new Date().toISOString(), createdBy: 'owner', viewUrl: 'https://screens.example.test/s01/' };
  const check = (storeIds: string[]) => captureBindingSnapshot({ ...screen, storeIds });
  const assigned = [shop.channelStoreId];
  expect(await check([])).toMatchObject({ blocked: true, destinations: [] });
  expect(await check([...assigned, 'unknown'])).toMatchObject({ blocked: true });
  expect(await check(assigned)).toMatchObject({ blocked: false, destinations: [{ merchantId: shop.cloverMerchantId }] });
  await repo.updateStore(shop.id, { cloverMerchantId: null });
  expect(await check(assigned)).toMatchObject({ blocked: true });
  await repo.updateStore(shop.id, { cloverMerchantId: shop.cloverMerchantId });
  await repo.upsertStore({ ...first, cloverMerchantId: shop.cloverMerchantId, online: false, meta: {} });
  expect(await check(assigned)).toMatchObject({ blocked: true });
});

it.each(['missing', 'wrong kitchen', 'rekey', 'race'] as const)('blocks an unsafe Uber activation write for %s', async reason => {
  const repo = getRepo();
  const prior = reason === 'missing' ? null : await repo.upsertStore({ ...first, online: false, meta: {} });
  const ready = uberEatsAdapter.readiness();
  vi.spyOn(uberEatsAdapter, 'readiness').mockReturnValue({ ...ready, canSend: true });
  const send = vi.spyOn(provision, 'activateUberStores').mockImplementation(async () => {
    if (reason === 'race') await repo.updateStore(prior!.id, { cloverMerchantId: 'NEWTEST000001' });
    return [{ storeId: first.channelStoreId, result: { channel: 'uber_eats', status: 'done', ok: true, message: 'OK' }, enabled: null, pos: null, message: 'OK' }];
  });
  const pick = { storeId: first.channelStoreId, brandName: first.brandName, locationCode: reason === 'wrong kitchen' ? 'NDG_6284' : first.locationCode,
    cloverMerchantId: reason === 'rekey' ? 'NEWTEST000001' : first.cloverMerchantId };
  const res = await activate(new Request('https://foodhub.example.test/api/foodhub/uber-connect/activate', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from('owner:' + password).toString('base64') },
    body: JSON.stringify({ id: 'synthetic-session', stores: [pick] }),
  }), {});
  expect(res.status).toBe(409);
  expect(send).toHaveBeenCalledTimes(reason === 'race' ? 1 : 0);
  const saved = await repo.findStore('uber_eats', first.channelStoreId);
  if (reason === 'race') expect(saved?.cloverMerchantId).toBe('NEWTEST000001');
  else expect(saved).toEqual(prior);
});
