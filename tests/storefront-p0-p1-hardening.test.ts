import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDirectOrder, runDirectAction } from '../lib/foodhub/delivery/orders';
import { merchantFor, storefrontMerchantFor } from '../lib/foodhub/delivery/clover-direct';
import { getDirectOrder, nextOrderNumber } from '../lib/foodhub/delivery/store';
import { getRepo } from '../lib/foodhub/repo';

const actor = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
const line = { name: 'Synthetic item', quantity: 1, unitPrice: 10, total: 10, modifiers: [] };

beforeEach(async () => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  process.env.FOODHUB_POS_INJECTION = 'off';
  (globalThis as any).__foodhubMem = undefined;
  await getRepo().setKv('catalog', {
    brands: [{ name: 'Synthetic', active: true }],
    locations: [{ code: 'NDG', name: 'Synthetic kitchen', address: '', active: true }],
  });
});

describe('direct-order atomic sequence', () => {
  it('reserves 200 concurrent visible numbers without a duplicate', async () => {
    const numbers = await Promise.all(Array.from({ length: 200 }, () => nextOrderNumber('manual')));
    expect(new Set(numbers).size).toBe(numbers.length);
    const values = numbers.map((n) => Number(n.slice(2))).sort((a, b) => a - b);
    expect(values[0]).toBe(1001);
    expect(values.at(-1)).toBe(1200);
    expect(values).toEqual(Array.from({ length: 200 }, (_, i) => 1001 + i));
  });
});

describe('direct-order state compare-and-swap', () => {
  it('does not let concurrent ready/cancel requests overwrite each other from one stale state', async () => {
    for (let i = 0; i < 20; i += 1) {
      const o = await createDirectOrder({
        source: 'manual',
        brandName: 'Synthetic',
        locationCode: 'NDG',
        customer: { name: 'Client' },
        fulfillment: 'pickup',
        lines: [line],
        payment: 'pay_at_pickup',
      }, actor);
      const settled = await Promise.allSettled([
        runDirectAction(o.id, 'ready', actor),
        runDirectAction(o.id, 'cancel', actor),
      ]);
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(settled.filter((r) => r.status === 'rejected')).toHaveLength(1);
      const after = (await getDirectOrder(o.id))!;
      expect(['ready', 'cancelled']).toContain(after.status);
      const terminalEvents = after.events.filter((e) => e.type === 'ready' || e.type === 'cancelled');
      expect(terminalEvents).toHaveLength(1);
      expect(terminalEvents[0].type).toBe(after.status);
    }
  });
});

describe('public storefront Clover merchant routing', () => {
  it('never borrows another brand merchant at the same kitchen', async () => {
    const repo = getRepo();
    vi.spyOn(repo, 'listStores').mockResolvedValue([
      {
        id: 'store-other',
        channel: 'uber_eats',
        channelStoreId: 'other',
        brandName: 'Other Brand',
        locationCode: 'NDG',
        cloverMerchantId: 'MID-OTHER',
        online: true,
        autoAccept: false,
        doNotTouch: false,
        meta: {},
        updatedAt: new Date().toISOString(),
      },
    ] as any);
    expect(await merchantFor('Pi Pita', 'NDG')).toBe('MID-OTHER');
    expect(await storefrontMerchantFor('Pi Pita', 'NDG')).toBeNull();
  });

  it('fails closed when the same brand+kitchen has two distinct Clover merchant ids', async () => {
    const repo = getRepo();
    vi.spyOn(repo, 'listStores').mockResolvedValue([
      {
        id: 'store-pita-a', channel: 'doordash', channelStoreId: 'pita-a', brandName: 'Pi Pita',
        locationCode: 'NDG', cloverMerchantId: 'MID-PITA-A', online: true, autoAccept: false, doNotTouch: false, meta: {}, updatedAt: new Date().toISOString(),
      },
      {
        id: 'store-pita-b', channel: 'uber_eats', channelStoreId: 'pita-b', brandName: 'Pi Pita',
        locationCode: 'NDG', cloverMerchantId: 'MID-PITA-B', online: true, autoAccept: false, doNotTouch: false, meta: {}, updatedAt: new Date().toISOString(),
      },
    ] as any);
    expect(await storefrontMerchantFor('Pi Pita', 'NDG')).toBeNull();
  });

  it('uses the exact brand merchant when one is mapped', async () => {
    const repo = getRepo();
    vi.spyOn(repo, 'listStores').mockResolvedValue([
      {
        id: 'store-other',
        channel: 'uber_eats',
        channelStoreId: 'other',
        brandName: 'Other Brand',
        locationCode: 'NDG',
        cloverMerchantId: 'MID-OTHER',
        online: true,
        autoAccept: false,
        doNotTouch: false,
        meta: {},
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'store-pita',
        channel: 'doordash',
        channelStoreId: 'pita',
        brandName: 'Pi Pita',
        locationCode: 'NDG',
        cloverMerchantId: 'MID-PITA',
        online: true,
        autoAccept: false,
        doNotTouch: false,
        meta: {},
        updatedAt: new Date().toISOString(),
      },
    ] as any);
    expect(await storefrontMerchantFor('Pi Pita', 'NDG')).toBe('MID-PITA');
  });
});
