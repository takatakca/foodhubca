import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
