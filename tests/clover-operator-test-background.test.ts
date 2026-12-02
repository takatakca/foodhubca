import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloverOrderNote, cloverOrderTitle } from '@/lib/foodhub/pos/clover-order';
import { testOrder } from '@/lib/foodhub/pos/clover-test-order';
import { getRepo } from '@/lib/foodhub/repo';
import { autoCompleteOldOrders } from '@/lib/foodhub/sync';
import { listIncidents, runWatch } from '@/lib/foodhub/watch/engine';

const minute = 60_000;
const now = Date.parse('2026-11-30T17:00:00.000Z');

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_AUTO_COMPLETE_MIN', '90');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected provider request'); }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function seed(key: string, ageMinutes: number, status: 'new' | 'accepted', isTest: boolean) {
  const repo = getRepo();
  const sample = testOrder(new Date(now - ageMinutes * minute));
  const receipt = 'fixture-' + key;
  const { order } = await repo.insertOrderIfNew({
    ...sample,
    externalOrderId: 'clover-' + receipt,
    locationCode: 'FIXTURE_KITCHEN',
    viaPos: 'clover',
    // A real import can have the same short code and type. The exact test note supplies the second independent marker.
    notes: cloverOrderNote({ ...sample, notes: isTest ? sample.notes : 'Customer requested sauce' }, 2),
    raw: { title: cloverOrderTitle(sample), cloverOrderId: receipt, orderType: 'Uber Eats' },
  });
  await repo.updateOrder(order.id, { status, posOrderId: receipt });
  return order.id;
}

describe('historical Clover tests in background order handling', () => {
  it('keeps exact test rows out of Watchtower waiting and unseen alerts', async () => {
    const pendingTest = await seed('pending-test', 4, 'new', true);
    const pendingReal = await seed('pending-real', 4, 'new', false);
    const unseenTest = await seed('unseen-test', 15, 'accepted', true);
    const unseenReal = await seed('unseen-real', 15, 'accepted', false);

    expect((await runWatch({ force: true, now })).ran).toBe(true);
    const incidents = await listIncidents({ status: ['open'] });
    const triggeredBy = incidents.map((incident) => incident.orderId);
    expect(triggeredBy).not.toContain(pendingTest);
    expect(triggeredBy).not.toContain(unseenTest);
    expect(incidents).toContainEqual(expect.objectContaining({ kind: 'order_unaccepted', orderId: pendingReal }));
    expect(incidents).toContainEqual(expect.objectContaining({ kind: 'order_unseen', orderId: unseenReal }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not auto-complete or add events to an exact test while completing a genuine similar receipt', async () => {
    const test = await seed('stale-test', 120, 'accepted', true);
    const real = await seed('stale-real', 120, 'accepted', false);
    const repo = getRepo();

    expect(await autoCompleteOldOrders(now)).toBe(1);
    expect(await repo.getOrder(test)).toMatchObject({ status: 'accepted' });
    expect(await repo.listEvents(test)).toEqual([]);
    expect(await repo.getOrder(real)).toMatchObject({ status: 'completed' });
    expect(await repo.listEvents(real)).toContainEqual(expect.objectContaining({ type: 'auto_completed' }));
    expect(fetch).not.toHaveBeenCalled();
  });
});
