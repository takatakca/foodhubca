import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as guardedDelete } from '../app/api/foodhub/stores/remove/route';
import { DELETE as legacyDelete, GET } from '../app/api/foodhub/stores/route';
import { getRepo } from '../lib/foodhub/repo';

const ctx = { params: Promise.resolve({}) };
const password = 'synthetic-store-manager-password';
const route = 'http://test.local/api/foodhub/stores';
const mapping = { channel: 'skip' as const, channelStoreId: 'fixture-skip-shop', brandName: 'Demo', locationCode: 'DEMO-A', cloverMerchantId: 'DEMOREGISTER1', autoAccept: false, online: true, meta: {} };

function request(method: string, path: string, etag?: string, name = 'owner') {
  const headers = new Headers({ authorization: 'Basic ' + Buffer.from(name + ':' + password).toString('base64') });
  if (etag !== undefined) headers.set('If-Match', etag);
  return new Request(route + path, { method, headers });
}
async function listedVersion(id: string) {
  const { stores } = await (await GET(request('GET', ''), ctx)).json();
  return stores.find((s: { id: string }) => s.id === id).removalVersion as string;
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY','true'); vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubGlobal('__foodhubMem', undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('removing the displayed store mapping', () => {
  it('keeps the revised destination when a removal was scheduled six seconds earlier', async () => {
    const repo = getRepo();
    const store = await repo.upsertStore(mapping);
    const version = await listedVersion(store.id);
    await repo.updateStore(store.id, { locationCode: 'DEMO-B' });
    const response = await legacyDelete(request('DELETE', '?id=' + store.id, `"${version}"`), ctx);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'mapping_changed' });
    expect(await repo.getStore(store.id)).toMatchObject({ locationCode: 'DEMO-B' });
    expect(await repo.listActivity()).toEqual([]);
  });
  it('requires a single strong version on the new route and keeps the record when the view is incomplete', async () => {
    const repo = getRepo();
    const store = await repo.upsertStore(mapping);
    const version = await listedVersion(store.id);
    expect(version).toMatch(/^[a-f0-9]{64}$/);
    for (const header of [undefined, '*', `W/"${version}"`, `"${version}", "${version}"`]) {
      expect((await guardedDelete(request('DELETE', '/remove?id=' + store.id, header), ctx)).status).toBe(400);
    }
    expect(await repo.getStore(store.id)).toEqual(store);
    expect(await repo.listActivity()).toEqual([]);
  });

  it.each([
    ['brand', { brandName: 'Updated brand' }],
    ['platform store', { channelStoreId: 'updated-store' }],
    ['Clover register', { cloverMerchantId: 'DEMOREGISTER2' }],
    ['menu settings', { meta: { menuLocked: true } }],
  ] as const)('leaves a revised %s intact when the owner confirms a stale view', async (_label, patch) => {
    const repo = getRepo();
    const store = await repo.upsertStore(mapping);
    const version = await listedVersion(store.id);
    const revised = await repo.updateStore(store.id, patch);
    expect(await listedVersion(store.id)).not.toBe(version);
    const response = await guardedDelete(request('DELETE', '/remove?id=' + store.id, `"${version}"`), ctx);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'mapping_changed' });
    expect(await repo.getStore(store.id)).toEqual(revised);
    expect(await repo.listActivity()).toEqual([]);
  });

  it('keeps a concurrently reassigned mapping for an older client without a displayed version', async () => {
    const repo = getRepo();
    const store = await repo.upsertStore(mapping);
    const remove = repo.deleteStoreIfUnchanged.bind(repo);
    vi.spyOn(repo, 'deleteStoreIfUnchanged').mockImplementationOnce(async snapshot => {
      await repo.updateStore(store.id, { locationCode: 'DEMO-B' });
      return remove(snapshot);
    });
    const response = await legacyDelete(request('DELETE', '?id=' + store.id), ctx);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'mapping_changed' });
    expect(await repo.getStore(store.id)).toMatchObject({ locationCode: 'DEMO-B' });
    expect(await repo.listActivity()).toEqual([]);
  });

  it('allows the owner’s requested removal across status polls and records it once after two concurrent requests', async () => {
    const repo = getRepo();
    const store = await repo.upsertStore(mapping);
    const version = await listedVersion(store.id);
    const sibling = await repo.upsertStore({ ...mapping, channel: 'doordash' });
    await repo.updateStore(store.id, { online: false, lastStatusSource: 'sync', pausedUntil: '2026-12-02T00:00:00Z' });
    expect(await listedVersion(store.id)).toBe(version);
    const remove = repo.deleteStoreIfUnchanged.bind(repo);
    vi.spyOn(repo, 'deleteStoreIfUnchanged').mockImplementationOnce(async snapshot => {
      await repo.updateStore(store.id, { online: true, lastStatusSource: 'webhook', pausedUntil: null });
      return remove(snapshot);
    });
    const send = () => guardedDelete(request('DELETE', '/remove?id=' + store.id, `"${version}"`), ctx);
    expect((await Promise.all([send(), send()])).map(r => r.status)).toEqual([200, 200]);
    expect((await send()).status).toBe(200);
    expect(await repo.getStore(store.id)).toBeNull();
    expect(await repo.getStore(sibling.id)).toEqual(sibling);
    expect(await repo.listActivity()).toEqual([expect.objectContaining({ action: 'store_unmapped', locationCode: 'DEMO-A' })]);
  });
});
