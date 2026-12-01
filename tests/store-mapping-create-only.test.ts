import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as createStore } from '../app/api/foodhub/stores/create/route';
import { POST as upsertStore } from '../app/api/foodhub/stores/route';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo } from '../lib/foodhub/repo';
import type { ChannelKey } from '../lib/foodhub/types';

const kitchen = 'TEST_A';
const otherKitchen = 'TEST_B';
const ownerPassword = 'synthetic-mapping-owner';
const managerPassword = 'synthetic-mapping-manager';

function mapping(channel: ChannelKey = 'skip', locationCode = kitchen) {
  return { channel, channelStoreId: 'synthetic-store', brandName: 'Demo', locationCode,
    autoAccept: true, online: true, meta: {} };
}

function save(body: Record<string, unknown>, username = 'owner', legacy = false) {
  const password = username === 'owner' ? ownerPassword : managerPassword;
  const route = legacy ? upsertStore : createStore;
  const path = legacy ? '/api/foodhub/stores' : '/api/foodhub/stores/create';
  return route(new Request('http://hub.local' + path, {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64'),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  }), undefined);
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', ownerPassword);
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  await getRepo().setKv('catalog', {
    brands: [{ name: 'Demo', active: true }],
    locations: [kitchen, otherKitchen].map(code => ({ code, name: code, address: '', active: true })),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('creating a store mapping from the new-mapping form', () => {
  it('creates the chosen platform and kitchen even when another platform uses the same ID', async () => {
    const other = await getRepo().upsertStore(mapping('doordash', otherKitchen));
    const response = await save({ ...mapping(), doNotTouch: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ store: {
      channel: 'skip', locationCode: kitchen, meta: { doNotTouch: true },
    } });
    expect(await getRepo().getStore(other.id)).toEqual(other);
    expect((await getRepo().listActivity()).map(e => e.action)).toEqual(['store_mapped']);
  });

  it.each(['uber_eats', 'doordash', 'skip', 'tgtg'] as const)('keeps the existing %s store, protections and Clover routing on a duplicate', async (channel) => {
    const existing = await getRepo().upsertStore({
      ...mapping(channel), online: false, cloverMerchantId: 'TESTMERCH0001',
      meta: { doNotTouch: true, menuLocked: true, menuLockedReason: 'private demo note' },
    });
    const response = await save({ ...mapping(channel, otherKitchen),
      doNotTouch: false, menuLocked: false, cloverMerchantId: 'TESTMERCH0002', autoAccept: false });
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual(['error', 'ok']);
    expect(body.error).toContain('already has a mapping');
    for (const value of [existing.channelStoreId, existing.id, kitchen, existing.cloverMerchantId, 'private demo note']) {
      expect(body.error).not.toContain(value);
    }
    expect(await getRepo().listStores()).toEqual([existing]);
    expect(await getRepo().listActivity()).toEqual([]);
  });

  it('retains exactly one kitchen assignment when two creations race', async () => {
    const locations = [kitchen, otherKitchen];
    const responses = await Promise.all(locations.map(location => save({ ...mapping('skip', location) })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const winner = locations[responses.findIndex(r => r.status === 200)];
    expect(await getRepo().listStores()).toMatchObject([{ locationCode: winner }]);
    expect((await getRepo().listActivity()).map(e => e.action)).toEqual(['store_mapped']);
  });

  it('preserves the location boundary when the existing mapping is claimed during a save', async () => {
    const repo = getRepo();
    await repo.saveUser({ username: 'manager', name: 'Demo Operator', role: 'manager', locations: [kitchen],
      passwordHash: hashPassword(managerPassword), active: true });
    const originalInsert = repo.insertStoreIfAbsent.bind(repo);
    vi.spyOn(repo, 'insertStoreIfAbsent').mockImplementationOnce(async entry => {
      await originalInsert(mapping('skip', otherKitchen));
      return originalInsert(entry);
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await save({ ...mapping() }, 'manager');
      expect(response.status).toBe(403);
      const message = await response.text();
      expect(message).not.toContain(otherKitchen);
      expect(message).not.toContain('synthetic-store');
    }
    expect(await repo.listStores()).toMatchObject([{ locationCode: otherKitchen }]);
    expect(await repo.listActivity()).toEqual([]);
  });

  it('retains normal catalog and standing menu-lock checks for a new mapping', async () => {
    vi.stubEnv('FOODHUB_MENU_LOCKED_STORES', 'skip:synthetic-store');
    expect((await save({ ...mapping(), menuLocked: false })).status).toBe(409);
    expect((await save({ ...mapping(), locationCode: 'NOT_IN_CATALOG' })).status).toBe(400);
    expect((await save({ ...mapping(), channelStoreId: '   ' })).status).toBe(400);
    expect(await getRepo().listStores()).toEqual([]);
    expect(await getRepo().listActivity()).toEqual([]);
  });

  it('rejects an explicit row ID for a creation and preserves legacy saves by platform store ID', async () => {
    const original = await getRepo().upsertStore(mapping());
    expect((await save({ ...mapping(), id: original.id, autoAccept: false })).status).toBe(400);
    expect(await getRepo().getStore(original.id)).toEqual(original);
    expect((await save({ ...mapping(), autoAccept: false }, 'owner', true)).status).toBe(200);
    expect(await getRepo().getStore(original.id)).toMatchObject({ autoAccept: false });
  });

  it('uses ignore-duplicates on the database platform identity and returns null when no row was inserted', async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
    vi.stubEnv('SUPABASE_URL', 'https://synthetic-database.invalid');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-key-for-test');
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getRepo().insertStoreIfAbsent(mapping())).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, request] = fetchMock.mock.calls[0];
    expect(request?.method).toBe('POST');
    expect(new URL(String(url)).searchParams.get('on_conflict')).toBe('channel,channel_store_id');
    expect(new Headers(request?.headers).get('prefer')).toContain('resolution=ignore-duplicates');
  });
});
