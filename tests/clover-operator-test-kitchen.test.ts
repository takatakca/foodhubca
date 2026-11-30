import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as heartbeat } from '../app/api/foodhub/devices/heartbeat/route';
import { POST as claimPrint } from '../app/api/foodhub/kitchen/print-queue/[orderId]/printed/route';
import { GET as listPrintQueue } from '../app/api/foodhub/kitchen/print-queue/route';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import { claimKey, kitchenPrintKey } from '../lib/foodhub/kitchen/print-queue';
import { cloverOrderNote, cloverOrderTitle } from '../lib/foodhub/pos/clover-order';
import { testOrder } from '../lib/foodhub/pos/clover-test-order';
import { getRepo } from '../lib/foodhub/repo';

const LOCATION = 'FIXTURE_KITCHEN';
const DEVICE = 'fixture-android-tablet';
const BASE = 'http://hub.local/api/foodhub';

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SESSION_SECRET', 'synthetic-kitchen-only-secret-0123456789');
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
});

afterEach(() => vi.unstubAllEnvs());

async function deviceCookie() {
  const { cookie } = await enrollDevice({ name: 'Fixture Tablet', locationCode: LOCATION }, {
    username: 'owner', name: 'Fixture Owner', source: 'dashboard',
  });
  return cookie.split(';')[0];
}

async function mirroredOrder(key: string, customerNote?: string, createdAt?: string) {
  const sample = testOrder(new Date(Date.now() - 2 * 60_000));
  const cloverId = `fixture-${key}`;
  const { order } = await getRepo().insertOrderIfNew({
    ...sample,
    createdAt,
    externalOrderId: `clover-${cloverId}`,
    locationCode: LOCATION,
    viaPos: 'clover',
    notes: cloverOrderNote({ ...sample, notes: customerNote ?? sample.notes }, 2),
    raw: { cloverOrderId: cloverId, title: cloverOrderTitle(sample), orderType: 'Uber Eats', state: 'open' },
  });
  return order;
}

function claim(id: string, cookie: string) {
  return claimPrint(new Request(`${BASE}/kitchen/print-queue/${id}/printed`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceId: DEVICE, source: 'platform' }),
  }), { params: Promise.resolve({ orderId: id }) });
}

describe('historical Clover test mirrors on enrolled kitchen tablets', () => {
  it('does not list the built-in test even when a recent import accepted it', async () => {
    const cookie = await deviceCookie();
    const simulated = await mirroredOrder('test');
    const real = await mirroredOrder('real', 'Customer requests the test sauce on the side');
    for (const order of [simulated, real]) {
      await getRepo().updateOrder(order.id, {
        status: 'accepted',
        timeline: { acceptedAt: order.placedAt, seenAt: new Date().toISOString(), seenBy: 'Clover' },
      });
    }

    const listed = await listPrintQueue(new Request(`${BASE}/kitchen/print-queue?device=${DEVICE}`, { headers: { cookie } }));
    expect(listed.status).toBe(200);
    const listing = await listed.json();
    expect(listing.items.map((item: { orderId: string }) => item.orderId)).toEqual([real.id]);
  });

  it('rejects a direct claim for the exact test before recording any print marks', async () => {
    const cookie = await deviceCookie();
    const simulated = await mirroredOrder('claim-test');
    const real = await mirroredOrder('claim-real', 'Customer asks to test the doorbell');
    const refused = await claim(simulated.id, cookie);
    expect(refused.status).toBe(404);
    expect(await refused.json()).toMatchObject({ claimed: false, reason: 'not_found' });
    expect(await getRepo().getKv(claimKey(DEVICE, 'order', 'platform', simulated.id))).toBeNull();
    expect(await getRepo().getKv(kitchenPrintKey('order', 'platform', simulated.id))).toBeNull();
    expect(await (await claim(real.id, cookie)).json()).toMatchObject({ claimed: true });
  });

  it('does not beep for an exact test mirror left new by an interrupted Clover import', async () => {
    const cookie = await deviceCookie();
    await mirroredOrder('interrupted-test');
    await mirroredOrder('real-waiting', 'Please test the doorbell before leaving');

    const response = await heartbeat(new Request(`${BASE}/devices/heartbeat`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ soundOn: true, visible: true }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ waiting: 1, cancelled: 0 });
  });

  it('keeps the older genuine order in the print queue and heartbeat past the raw result limits', async () => {
    const cookie = await deviceCookie();
    const now = Date.now();
    const real = await mirroredOrder('older-genuine', 'Please test the doorbell before leaving', new Date(now - 120_000).toISOString());
    const testCreatedAt = new Date(now - 60_000).toISOString();
    for (let index = 0; index < 500; index++) {
      await mirroredOrder(`recent-check-${index}`, undefined, testCreatedAt);
    }

    const listed = await listPrintQueue(new Request(`${BASE}/kitchen/print-queue?device=${DEVICE}`, { headers: { cookie } }));
    expect(listed.status).toBe(200);
    const listing = await listed.json();
    expect(listing.items.map((item: { orderId: string }) => item.orderId)).toEqual([real.id]);

    const response = await heartbeat(new Request(`${BASE}/devices/heartbeat`, {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ soundOn: true, visible: true }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ waiting: 1, cancelled: 0 });
  });
});
