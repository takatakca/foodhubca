import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as clover from '../lib/foodhub/pos/clover';
import * as platform from '../lib/foodhub/pos/clover-platform-orders';
import * as website from '../lib/foodhub/pos/clover-website-orders';
import { getRepo } from '../lib/foodhub/repo';
import { lastSyncAt, runSync } from '../lib/foodhub/sync';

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
