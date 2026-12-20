import { afterEach, expect, it, vi } from 'vitest';
import { getRepo } from '../lib/foodhub/repo';
import { listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each(['stalled', 'blank', 'overdue', 'manual'] as const)('handles %s screen delivery and clears on receipt without resending', async (scenario) => {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('ALERT_WEBHOOK_URL', undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline test')));
  await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false },
    { username: 'owner', name: 'Owner', source: 'dashboard' });
  const start = Date.now();
  const repo = getRepo();
  const { order } = await repo.insertOrderIfNew({
    channel: 'doordash', marketplace: 'doordash', externalOrderId: 'stalled-screen', viaHub: 'screen',
    channelStoreId: 'test-only', fulfillment: 'delivery', locationCode: 'TEST', placedAt: new Date(start).toISOString(),
    createdAt: new Date(start).toISOString(), currency: 'CAD', subtotal: 10, tax: 0, total: 10, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: { source: scenario === 'manual' ? 'screen_entry' : 'screen_capture' },
  });
  if (scenario === 'blank') await repo.updateOrder(order.id, { posOrderId: ' ' });
  if (scenario === 'overdue') await repo.patchOrder(order.id, { posRetry: { attempts: 1, nextAt: new Date(start + 5000).toISOString() } }, { posError: 'Check register' });
  const check = async (seconds: number) => {
    await runWatch({ force: true, now: start + seconds * 1000 });
    return (await listIncidents({ status: ['open'] })).filter(i => i.kind === 'pos_failed' && i.orderId === order.id);
  };
  if (scenario === 'manual') { expect(await check(100)).toHaveLength(0); return; }
  if (scenario !== 'overdue') expect(await check(30)).toHaveLength(0);
  expect(await check(100)).toMatchObject([{ severity: 'critical' }]);
  expect((await repo.getOrder(order.id))?.posOrderId?.trim()).toBeFalsy();
  await repo.updateOrder(order.id, { posOrderId: 'receipt' });
  expect(await check(120)).toHaveLength(0);
});
