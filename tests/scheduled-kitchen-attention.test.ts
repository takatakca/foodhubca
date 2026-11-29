import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildPulse } from '../lib/foodhub/pulse';
import { getRepo } from '../lib/foodhub/repo';
import type { OrderStatus, OrderTimeline } from '../lib/foodhub/types';
import { listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

const now = Date.parse('2026-11-27T17:00:00Z');
const kitchen = 'FIXTURE_KITCHEN';
const otherKitchen = 'FIXTURE_OTHER_KITCHEN';
const min = 60_000;
const at = (relativeMs: number) => new Date(now + relativeMs).toISOString();
const fired = { scheduledFor: at(15 * min), fireAt: at(-2 * min), firedAt: at(-min) };

async function order(
  externalOrderId: string,
  options: { locationCode?: string; createdAt?: string; timeline?: OrderTimeline; status?: OrderStatus } = {},
) {
  const { order } = await getRepo().insertOrderIfNew({
    channel: 'uber_eats', marketplace: 'uber_eats', channelStoreId: `store-${options.locationCode ?? kitchen}`,
    externalOrderId, locationCode: options.locationCode ?? kitchen,
    createdAt: options.createdAt ?? at(-2 * 24 * 60 * min), placedAt: options.createdAt ?? at(-2 * 24 * 60 * min),
    fulfillment: 'pickup', currency: 'CAD', subtotal: 15, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 15,
    lines: [], raw: {}, timeline: options.timeline ?? fired,
  }, { status: options.status ?? 'accepted' });
  return order;
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
  await saveWatchSettings({ enabled: true, unseenAfterSec: 30 }, { username: 'owner', name: 'Fixture owner', source: 'dashboard' });
});

afterEach(() => vi.unstubAllEnvs());

it('queues released advance orders in the correct kitchen once, from their release time', async () => {
  const old = await order('old-advance');
  const current = await order('current-advance', { createdAt: at(-10 * min), timeline: { ...fired, firedAt: at(-30_000) } });
  const immediate = await order('immediate', { createdAt: at(-2 * min), timeline: {}, status: 'new' });
  const legacyDue = await order('legacy-due', { createdAt: at(-3 * min), timeline: { fireAt: at(-min) } });
  await order('foreign-kitchen', { locationCode: otherKitchen });
  await order('seen', { timeline: { ...fired, seenAt: at(-30_000) } });
  await order('held', { timeline: { ...fired, inactiveKitchenHold: true } });
  await order('waiting', { timeline: { ...fired, fireAt: at(2 * min), firedAt: undefined } });
  await order('old-unfired', { timeline: { ...fired, firedAt: undefined } });
  await order('future-release', { timeline: { ...fired, firedAt: at(min) } });
  await order('stale-release', { timeline: { ...fired, firedAt: at(-3 * 60 * min) } });
  await order('completed', { status: 'completed' });

  const pulse = await buildPulse({ locationCodes: [kitchen], now });
  expect(pulse.incoming.map((item) => item.id)).toEqual([legacyDue.id, immediate.id, old.id, current.id]);
  expect(pulse.incoming.find((item) => item.id === old.id)).toMatchObject({ createdAt: old.createdAt, kitchenAttentionAt: fired.firedAt });
  expect(pulse.orders).toMatchObject({ today: 3, sales: 45, open: 3, preparing: 2 });
});

it('opens one unseen alert after the release delay and resolves it after kitchen acknowledgement', async () => {
  const released = await order('watch-advance', { timeline: { ...fired, firedAt: at(0), readyTarget: at(-55 * min) } });
  await order('watch-seen', { timeline: { ...fired, seenAt: at(-30_000) } });
  await order('watch-held', { timeline: { ...fired, inactiveKitchenHold: true } });
  await order('watch-expired', { timeline: { ...fired, firedAt: at(-3 * 60 * min) } });
  await order('watch-unfired', { timeline: { ...fired, firedAt: undefined } });
  const alerts = async () => (await listIncidents()).filter((item) => item.kind === 'order_unseen');

  await runWatch({ force: true, now: now + 29_000 });
  expect(await alerts()).toEqual([]);
  await runWatch({ force: true, now: now + 30_000 });
  const [incident] = await alerts();
  expect(incident).toMatchObject({ orderId: released.id, locationCode: kitchen, status: 'open', severity: 'warning' });
  expect((await listIncidents()).filter((item) => item.orderId === released.id)).toHaveLength(1);

  await runWatch({ force: true, now: now + min });
  expect(await alerts()).toMatchObject([{ id: incident.id, status: 'open' }]);
  await getRepo().patchOrder(released.id, { seenAt: at(min) });
  await runWatch({ force: true, now: now + 2 * min });
  expect(await alerts()).toMatchObject([{ id: incident.id, status: 'resolved' }]);
});
