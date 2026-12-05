import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMatrix } from '../lib/foodhub/command';
import { countStores, inScope } from '../lib/foodhub/scope';
import type { ChannelStore } from '../lib/foodhub/types';
import { viewerCatalog, type Viewer } from '../lib/foodhub/viewer';

const fixtures = vi.hoisted(() => {
  const archive = (brand_name: string, location_code: string, n: number) => ({
    brand_name, location_code, store_name: `Archived ${n}`, activation_status: 'active', open_status: 'open',
  });
  const stores: ChannelStore[] = [];
  return {
    stores,
    archive: [archive('Sample', 'NORTH', 1), archive('Sample', 'NORTH', 2), archive('Sample', 'NORTH', 3),
      archive('Sample', 'SOUTH', 4), archive('Other', 'NORTH', 5)],
  };
});
vi.mock('../data/actual/platform-stores-doordash.json', () => ({ default: fixtures.archive }));
vi.mock('../lib/foodhub/repo', () => ({ getRepo: () => ({ listStores: async () => fixtures.stores }) }));
vi.mock('../lib/foodhub/catalog', () => ({ getCatalog: async () => ({
  brands: ['Sample', 'Other'].map((name) => ({ name, active: true })),
  locations: ['NORTH', 'SOUTH'].map((code) => ({ code, name: code, active: true })),
}) }));

const viewer: Viewer = { username: 'staff', name: 'Staff', role: 'manager', locations: ['NORTH'], permissions: [], builtin: false, hasPin: false, email: null, phone: null, device: null, lang: null };
const store = (id: string, brandName = 'Sample', locationCode = 'NORTH'): ChannelStore => ({
  id, channel: 'doordash', channelStoreId: id, locationCode, brandName, autoAccept: false, online: true, meta: {},
});
const scope = { brand: 'Sample', kitchen: 'NORTH', channel: 'doordash' };

afterEach(() => { fixtures.stores.length = 0; vi.unstubAllEnvs(); });

describe('DoorDash archive reconciliation', () => {
  it('keeps the three archive records visible beside the first actionable mapping, including its unverified status', () => {
    vi.stubEnv('FOODHUB_TENANT_ID', 'takatak');
    const saved = store('sample-mapping');
    const rows = buildMatrix([saved, store('other', 'Other'), store('south', 'Sample', 'SOUTH')]);
    const cell = (brand: string, kitchen: string) => rows.find((r) => r.brandName === brand && r.locationCode === kitchen)!.cells.doordash;
    expect(cell('Sample', 'NORTH')).toMatchObject({ historicalListings: 3, stores: 1, storeIds: [saved.id], source: 'live', presentation: { kind: 'unverified' } });
    expect(cell('Other', 'NORTH')).not.toHaveProperty('historicalListings');
    expect(cell('Sample', 'SOUTH')).not.toHaveProperty('historicalListings');
    const archive = buildMatrix([]).find((r) => r.brandName === 'Sample' && r.locationCode === 'NORTH')!.cells.doordash;
    expect(archive).toMatchObject({ stores: 3, storeIds: [], source: 'screenshot', presentation: { kind: 'archive' } });
  });

  it('counts the archives once per visible group while keeping the picker totals and organization scope', async () => {
    vi.stubEnv('FOODHUB_TENANT_ID', 'takatak');
    const before = await viewerCatalog(viewer);
    expect(countStores(before, scope)).toBe(3);
    fixtures.stores.push(store('sample-mapping'), store('south', 'Sample', 'SOUTH'));
    const inventory = await viewerCatalog(viewer);
    const scoped = inventory.stores.filter((p) => inScope(p, scope));
    expect(scoped).toHaveLength(1);
    expect(scoped[0]).toMatchObject({ historicalListings: 3 });
    expect(countStores(inventory, scope)).toBe(1);
    expect(countStores(inventory, { ...scope, brand: null })).toBe(2);
    fixtures.stores.push(store('second-mapping'));
    const two = await viewerCatalog(viewer);
    expect(countStores(two, scope)).toBe(2);
    expect(two.stores.filter((p) => inScope(p, scope) && p.historicalListings)).toEqual([expect.objectContaining({ historicalListings: 3 })]);
    const south = await viewerCatalog({ ...viewer, locations: ['SOUTH'] });
    expect(south.stores).toEqual([{ brandName: 'Sample', locationCode: 'SOUTH', channel: 'doordash' }]);
    vi.stubEnv('FOODHUB_TENANT_ID', 'sample-organization');
    expect((await viewerCatalog(viewer)).stores.some((p) => p.historicalListings)).toBe(false);
    expect(buildMatrix(fixtures.stores).some((r) => r.cells.doordash.historicalListings)).toBe(false);
  });
});
