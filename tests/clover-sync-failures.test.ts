import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clover from '../lib/foodhub/pos/clover';
import * as settlement from '../lib/foodhub/clover-settle';
import * as platform from '../lib/foodhub/pos/clover-platform-orders';
import * as website from '../lib/foodhub/pos/clover-website-orders';
import { claimSync } from '../lib/foodhub/sync-claim';
import { getRepo } from '../lib/foodhub/repo';
import { autoCompleteOldOrders, lastSyncAt, runSync } from '../lib/foodhub/sync';

const merchants = ['REGISTERONE', 'REGISTERTWO'];
const sales = (merchantId: string) => ({ merchantId, ok: true, gross: 12, tips: 0, tax: 0, refunds: 0, net: 12, payments: 1 });
const sync = () => runSync({ force: true, trigger: 'clover-isolation-test' });

describe('Clover merchant isolation and sync ownership', () => {
  beforeEach(async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
    vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
    vi.stubGlobal('__foodhubMem', undefined);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network disabled')));
    await getRepo().setKv('watch:settings', { enabled: false });
    vi.spyOn(clover, 'allCloverMerchants').mockResolvedValue(merchants);
    vi.spyOn(clover, 'knownCloverMerchants').mockReturnValue(merchants);
    vi.spyOn(clover, 'cloverSalesSince').mockImplementation(async mid => sales(mid));
    vi.spyOn(platform, 'importCloverPlatformOrders').mockImplementation(async mid => ({ merchantId: mid, imported: 0, skipped: 0, posOrderIds: [] }));
    vi.spyOn(website, 'importCloverWebsiteOrders').mockImplementation(async mid => ({ merchantId: mid, imported: 0, updated: 0, closed: 0 }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('keeps overdue undelivered Clover orders open without sweeping cancelled or unrelated orders', async () => {
    vi.stubEnv('FOODHUB_AUTO_COMPLETE_MIN', '90');
    const repo = getRepo();
    const now = Date.now();
    const createdAt = new Date(now - 120 * 60_000).toISOString();
    const seed = async (externalOrderId: string, status: 'accepted' | 'ready' | 'dispatched' | 'cancelled', error?: string) => {
      const { order } = await repo.insertOrderIfNew({
        channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId, channelStoreId: 's', fulfillment: 'delivery',
        placedAt: createdAt, createdAt, currency: 'CAD', subtotal: 1, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 1, lines: [], raw: {},
      });
      await repo.updateOrder(order.id, { status, posError: error });
      return order.id;
    };
    const unresolved = await Promise.all((['accepted', 'ready', 'dispatched', 'cancelled'] as const)
      .map(status => seed(status, status, 'Clover unavailable')));
    const local = await seed('no-pos', 'accepted');
    expect(await autoCompleteOldOrders(now)).toBe(1);
    expect((await repo.getOrder(local))?.status).toBe('completed');
    for (const id of unresolved) {
      const order = await repo.getOrder(id);
      expect(order?.status).toBe(order?.externalOrderId);
      expect(await repo.listEvents(id)).toEqual([]);
    }
  });

  it.each([
    { label: 'was cancelled', change: { status: 'cancelled' as const } },
    { label: 'became ready', change: { status: 'ready' as const } },
    { label: 'failed dispatch', change: { posError: 'Register unavailable' } },
    { label: 'was rescheduled', change: { timeline: { fireAt: '2099-01-01T00:00:00Z' } } },
    { label: 'lost its optimistic write', change: null },
  ])('skips an order that $label between the scan and the guarded write', async ({ change }) => {
    vi.stubEnv('FOODHUB_AUTO_COMPLETE_MIN', '90');
    const repo = getRepo();
    const now = Date.now();
    const createdAt = new Date(now - 120 * 60_000).toISOString();
    const { order } = await repo.insertOrderIfNew({
      channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: 'racing', channelStoreId: 's', fulfillment: 'delivery',
      placedAt: createdAt, createdAt, currency: 'CAD', subtotal: 1, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 1, lines: [], raw: {},
    });
    await repo.updateOrder(order.id, { status: 'accepted' });
    const settle = vi.spyOn(settlement, 'settleInClover').mockResolvedValue(null);
    const patch = repo.patchOrder.bind(repo);
    vi.spyOn(repo, 'patchOrder').mockImplementationOnce(async (id, timeline, extra, guard) => {
      if (!change) return null;
      await repo.updateOrder(id, change);
      return patch(id, timeline, extra, guard);
    });
    expect(await autoCompleteOldOrders(now)).toBe(0);
    expect(settle).not.toHaveBeenCalled();
    expect(await repo.getOrder(order.id)).toMatchObject(change ?? { status: 'accepted' });
    expect((await repo.getOrder(order.id))?.status).not.toBe('completed');
    expect(await repo.listEvents(order.id)).toEqual([]);
  });

  it('requires a receipt for automatic capture while preserving manual screen entry', async () => {
    vi.stubEnv('FOODHUB_AUTO_COMPLETE_MIN', '90');
    const now = Date.now();
    const createdAt = new Date(now - 120 * 60_000).toISOString();
    const repo = getRepo();
    const settle = vi.spyOn(settlement, 'settleInClover').mockResolvedValue(null);
    const seed = async (source: string, posOrderId?: string) => {
      const { order } = await repo.insertOrderIfNew({
        channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: source + (posOrderId ?? 'missing'), channelStoreId: 's', fulfillment: 'delivery',
        placedAt: createdAt, createdAt, currency: 'CAD', subtotal: 1, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 1,
        lines: [], viaHub: 'screen', raw: { source },
      });
      await repo.updateOrder(order.id, { status: 'accepted', posOrderId });
      return order.id;
    };
    const captured = await seed('screen_capture');
    const blank = await seed('screen_capture', ' ');
    const confirmed = await seed('screen_capture', 'confirmed');
    const manual = await seed('manual');
    expect(await autoCompleteOldOrders(now)).toBe(2);
    for (const id of [captured, blank]) {
      expect((await repo.getOrder(id))?.status).toBe('accepted');
      expect(await repo.listEvents(id)).toEqual([]);
    }
    expect((await repo.getOrder(confirmed))?.status).toBe('completed');
    expect((await repo.getOrder(manual))?.status).toBe('completed');
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it('keeps the successful merchant and reports the rejected sales read without leaking exception text', async () => {
    vi.mocked(clover.cloverSalesSince).mockRejectedValueOnce(new Error('sensitive provider text'));
    const { report } = await sync();
    expect(report?.clover).toMatchObject([{ merchantId: merchants[0], ok: false }, { merchantId: merchants[1], ok: true, net: 12 }]);
    expect(JSON.stringify(report)).not.toContain('sensitive provider text');
    expect(await lastSyncAt()).toMatchObject({ cloverDown: 1 });
  });

  it('counts a merchant once for two failed order imports even when its sales read succeeds, then recovers', async () => {
    vi.mocked(platform.importCloverPlatformOrders).mockRejectedValueOnce(new Error('orders unavailable'));
    vi.mocked(website.importCloverWebsiteOrders).mockRejectedValueOnce(new Error('website unavailable'));
    const { report } = await sync();
    expect(report?.clover[0]).toMatchObject({ ok: true, platformOrdersError: expect.any(String), websiteOrdersError: expect.any(String) });
    expect(await lastSyncAt()).toMatchObject({ cloverDown: 1 });
    expect(report?.platformErrors?.clover).toBeTruthy();
    await sync();
    expect(await lastSyncAt()).toMatchObject({ cloverDown: 0 });
  });

  it('does not certify a partial registry read as a healthy sync', async () => {
    vi.mocked(clover.allCloverMerchants).mockRejectedValue(new Error('unavailable'));
    const { report } = await sync();
    expect(report?.platformErrors?.clover).toBeTruthy();
    expect((await lastSyncAt())?.cloverDown).toBeGreaterThan(0);
  });

  it('counts missing merchants and failed imports in a legacy full report', async () => {
    await getRepo().setKv('sync:last', { at: new Date().toISOString(), cloverExpectedMerchantIds: merchants,
      clover: [{ ...sales(merchants[0]), websiteOrdersError: 'unreadable' }] });
    expect(await lastSyncAt()).toMatchObject({ cloverDown: 2 });
  });

  it('starts no imports after another worker takes over during merchant discovery', async () => {
    const repo = getRepo();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let successor: Awaited<ReturnType<typeof claimSync>> = null;
      vi.mocked(clover.allCloverMerchants).mockImplementationOnce(async () => {
        vi.setSystemTime(Date.now() + 90_001);
        successor = await claimSync(repo);
        return merchants;
      });
      await expect(sync()).rejects.toThrow(/ownership/i);
      expect(successor).not.toBeNull();
      expect(await repo.getKv('sync:lock')).toEqual(successor);
      expect(platform.importCloverPlatformOrders).not.toHaveBeenCalled();
      expect(website.importCloverWebsiteOrders).not.toHaveBeenCalled();
      expect(clover.cloverSalesSince).not.toHaveBeenCalled();
      expect(await repo.getKv('sync:last')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let a displaced worker publish over the successor report', async () => {
    const repo = getRepo();
    const replacement = { id: 'new-worker', at: new Date().toISOString() };
    vi.mocked(clover.cloverSalesSince).mockImplementationOnce(async mid => {
      await repo.setKv('sync:lock', replacement);
      await repo.setKv('sync:last', { trigger: 'successor' });
      return sales(mid);
    });
    await expect(sync()).rejects.toThrow(/ownership/i);
    expect(await repo.getKv('sync:last')).toEqual({ trigger: 'successor' });
    expect(await repo.getKv('sync:lock')).toEqual(replacement);
  });
});
