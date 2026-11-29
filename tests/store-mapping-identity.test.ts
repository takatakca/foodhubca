import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as removeMapping, POST as saveMapping } from '../app/api/foodhub/stores/route';
import { CHANNEL_KEYS } from '../lib/foodhub/adapters';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo } from '../lib/foodhub/repo';
import type { ChannelKey } from '../lib/foodhub/types';

const kitchen = 'TEST_KITCHEN_A';
const otherKitchen = 'TEST_KITCHEN_B';
const ownerPassword = 'store-mapping-owner-fixture';
const managerPassword = 'store-mapping-manager-fixture';
const brandName = 'Synthetic Store Mapping';

function mapping(channel: ChannelKey, channelStoreId: string, locationCode = kitchen) {
  return { channel, channelStoreId, brandName, locationCode, autoAccept: true, online: true, meta: {} };
}

function save(body: Record<string, unknown>, username = 'owner') {
  const password = username === 'owner' ? ownerPassword : managerPassword;
  return saveMapping(new Request('http://hub.local/api/foodhub/stores', {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64'),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  }), undefined);
}

function remove(id: string, username = 'owner') {
  const password = username === 'owner' ? ownerPassword : managerPassword;
  return removeMapping(new Request('http://hub.local/api/foodhub/stores?id=' + id, {
    method: 'DELETE',
    headers: { authorization: 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64') },
  }), undefined);
}

async function scopedManager() {
  await getRepo().saveUser({ username: 'manager', name: 'Synthetic Manager', role: 'manager', locations: [kitchen],
    passwordHash: hashPassword(managerPassword), active: true });
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', ownerPassword);
  (globalThis as unknown as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  await getRepo().setKv('catalog', {
    brands: [{ name: brandName, active: true }],
    locations: [kitchen, otherKitchen].map((code) => ({ code, name: code, address: '', active: true })),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('exact platform store identity in the mapping editor', () => {
  it.each(CHANNEL_KEYS)('refuses to give an existing %s identity to a different mapping', async (channel) => {
    const repo = getRepo();
    const original = await repo.upsertStore(mapping(channel, 'first-store-fixture'));
    const occupied = await repo.upsertStore(mapping(channel, 'second-store-fixture'));

    const response = await save({ ...mapping(channel, occupied.channelStoreId), id: original.id });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('already has a mapping') });
    expect(await repo.getStore(original.id)).toEqual(original);
    expect(await repo.getStore(occupied.id)).toEqual(occupied);
    expect(await repo.listActivity()).toHaveLength(0);
  });

  it('applies the kitchen boundary without returning the conflicting kitchen or mapping', async () => {
    await scopedManager();
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('doordash', 'first-store-fixture'));
    const occupied = await repo.upsertStore(mapping('doordash', 'second-store-fixture', otherKitchen));

    const response = await save({ ...mapping('doordash', occupied.channelStoreId), id: original.id }, 'manager');

    expect(response.status).toBe(403);
    const body = await response.text();
    expect(body).not.toContain(otherKitchen);
    expect(body).not.toContain(occupied.id);
    expect(await repo.getStore(original.id)).toEqual(original);
    expect(await repo.getStore(occupied.id)).toEqual(occupied);
  });

  it('can edit the same mapping or change to a free identity even when another platform uses that ID', async () => {
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('doordash', 'first-store-fixture'));
    const otherPlatform = await repo.upsertStore(mapping('skip', 'second-store-fixture'));

    const sameRow = await save({ ...mapping('doordash', original.channelStoreId), id: original.id, autoAccept: false });
    expect(sameRow.status).toBe(200);
    expect(await repo.getStore(original.id)).toMatchObject({ channelStoreId: original.channelStoreId, autoAccept: false });

    const freeId = await save({ ...mapping('doordash', otherPlatform.channelStoreId), id: original.id, autoAccept: false });
    expect(freeId.status).toBe(200);
    expect(await repo.findStore('doordash', otherPlatform.channelStoreId)).toMatchObject({ id: original.id, autoAccept: false });
    expect(await repo.getStore(otherPlatform.id)).toEqual(otherPlatform);
  });

  it('rejects a stale explicit row ID and keeps saves without an ID compatible', async () => {
    const repo = getRepo();
    const existing = await repo.upsertStore(mapping('skip', 'existing-store-fixture'));
    const staleId = '00000000-0000-4000-8000-000000000001';

    expect((await save({ ...mapping('skip', existing.channelStoreId), id: staleId, autoAccept: false })).status).toBe(409);
    expect((await save({ ...mapping('skip', 'new-store-fixture'), id: staleId })).status).toBe(409);
    expect(await repo.listStores()).toEqual([existing]);

    expect((await save({ ...mapping('skip', existing.channelStoreId), autoAccept: false })).status).toBe(200);
    expect(await repo.getStore(existing.id)).toMatchObject({ autoAccept: false });
    expect((await save(mapping('skip', 'new-store-fixture'))).status).toBe(200);
    expect(await repo.listStores()).toHaveLength(2);
  });

  it('preserves a mapping that claims the destination identity during an edit', async () => {
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('doordash', 'first-store-fixture'));
    const destination = mapping('doordash', 'second-store-fixture', otherKitchen);
    const update = repo.updateStore.bind(repo);
    vi.spyOn(repo, 'updateStore').mockImplementationOnce(async (id, patch, expected) => {
      await repo.insertStoreIfAbsent(destination);
      return update(id, patch, expected);
    });

    const response = await save({ ...mapping('doordash', destination.channelStoreId), id: original.id });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('already has a mapping') });
    expect(await repo.getStore(original.id)).toEqual(original);
    expect(await repo.findStore(destination.channel, destination.channelStoreId)).toMatchObject(destination);
    expect(await repo.listActivity()).toHaveLength(0);
  });

  it('preserves a new mapping made in another kitchen during a save', async () => {
    await scopedManager();
    const repo = getRepo();
    const destination = mapping('skip', 'new-store-fixture', otherKitchen);
    const insert = repo.insertStoreIfAbsent.bind(repo);
    vi.spyOn(repo, 'insertStoreIfAbsent').mockImplementationOnce(async (entry) => {
      await insert(destination);
      return insert(entry);
    });

    const response = await save(mapping('skip', destination.channelStoreId), 'manager');

    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(otherKitchen);
    expect(await repo.findStore(destination.channel, destination.channelStoreId)).toMatchObject(destination);
    expect(await repo.listStores()).toHaveLength(1);
    expect(await repo.listActivity()).toHaveLength(0);
  });

  it('handles a Postgres uniqueness conflict without exposing its details', async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
    vi.stubEnv('SUPABASE_URL', 'https://synthetic-postgrest.invalid');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key');
    const fetch = vi.fn(async () => Response.json({ code: '23505', message: 'unique constraint conflict' }, { status: 409 }));
    vi.stubGlobal('fetch', fetch);

    const repo = getRepo();
    expect(repo.mode).toBe('supabase');
    expect(await repo.updateStore('00000000-0000-4000-8000-000000000001', { channelStoreId: 'occupied' })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('concurrent store mapping removal', () => {
  it('keeps a mapping moved to another kitchen after the scoped manager reads it', async () => {
    await scopedManager();
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('doordash', 'move-store-fixture'));
    vi.spyOn(repo, 'getStore').mockImplementationOnce(async (id) => {
      await repo.updateStore(id, { locationCode: otherKitchen });
      return original;
    });

    const response = await remove(original.id, 'manager');

    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(otherKitchen);
    expect(await repo.getStore(original.id)).toMatchObject({ locationCode: otherKitchen });
    expect(await repo.listActivity()).toHaveLength(0);
  });

  it('keeps a mapping that gains a standing menu lock without a distinct updated time', async () => {
    vi.stubEnv('FOODHUB_MENU_LOCKED_STORES', 'doordash:protected-store-fixture');
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('doordash', 'protect-store-fixture'));
    vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(original.updatedAt!);
    const meta = { platformStoreId: 'protected-store-fixture' };
    vi.spyOn(repo, 'getStore').mockImplementationOnce(async (id) => {
      expect(await repo.updateStore(id, { meta })).toMatchObject({ updatedAt: original.updatedAt });
      return original;
    });

    const response = await remove(original.id);

    expect(response.status).toBe(409);
    expect(await response.text()).toContain('menu stays locked');
    expect(await repo.getStore(original.id)).toMatchObject({ meta });
    expect(await repo.listActivity()).toHaveLength(0);
  });

  it('keeps a concurrent change to the register in the same kitchen', async () => {
    const repo = getRepo();
    const original = await repo.upsertStore({ ...mapping('skip', 'register-store-fixture'), cloverMerchantId: 'old-register-fixture' });
    vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(original.updatedAt!);
    vi.spyOn(repo, 'getStore').mockImplementationOnce(async (id) => {
      await repo.updateStore(id, { cloverMerchantId: 'new-register-fixture' });
      return original;
    });

    const response = await remove(original.id);

    expect(response.status).toBe(409);
    expect(await response.text()).toContain('mapping changed');
    expect(await repo.getStore(original.id)).toMatchObject({ cloverMerchantId: 'new-register-fixture' });
    expect(await repo.listActivity()).toHaveLength(0);
  });

  it('removes an unchanged mapping once and leaves a repeated removal idempotent', async () => {
    await scopedManager();
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('doordash', 'remove-store-fixture'));

    expect((await remove(original.id, 'manager')).status).toBe(200);
    expect((await remove(original.id, 'manager')).status).toBe(200);
    expect(await repo.getStore(original.id)).toBeNull();
    expect(await repo.listActivity()).toEqual([expect.objectContaining({ action: 'store_unmapped', locationCode: kitchen })]);
  });

  it('does not log a second removal when the mapping disappears after its first read', async () => {
    const repo = getRepo();
    const original = await repo.upsertStore(mapping('skip', 'already-removed-fixture'));
    vi.spyOn(repo, 'getStore').mockImplementationOnce(async (id) => {
      await repo.deleteStore(id);
      return original;
    });

    expect((await remove(original.id)).status).toBe(200);
    expect(await repo.getStore(original.id)).toBeNull();
    expect(await repo.listActivity()).toHaveLength(0);
  });
});
