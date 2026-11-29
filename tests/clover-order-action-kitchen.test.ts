import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../app/api/foodhub/orders/[id]/route';
import { hashPassword } from '../lib/foodhub/auth';
import { doorDashRouteFingerprint } from '../lib/foodhub/doordash/route-binding';
import { testOrder } from '../lib/foodhub/pos/clover-test-order';
import { getRepo } from '../lib/foodhub/repo';
import { fireDueScheduled } from '../lib/foodhub/scheduling';

const CLOVER = 'https://clover.example.test';
const SAVED_KITCHEN = 'TEST_ORIGINAL';
const MOVED_KITCHEN = 'TEST_OTHER';
const PASSWORD = 'test-kitchen-manager-fixture';
const PRINTED_AT = '2026-11-26T10:00:00.000Z';
const fetchMock = vi.fn<typeof fetch>();

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('CLOVER_BASE_URL', CLOVER);
  vi.stubEnv('CLOVER_MERCHANT_ID', 'TESTMERCH0002');
  vi.stubEnv('CLOVER_ACCESS_TOKEN', 'test-clover-fixture');
  vi.stubEnv('FOODHUB_POS_INJECTION', undefined);
  vi.stubEnv('FOODHUB_CLOVER_ORDER_TYPES', 'off');
  vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'off');
  vi.stubGlobal('__foodhubMem', undefined);
  fetchMock.mockReset().mockImplementation(async (input) => {
    if (new URL(String(input)).origin !== CLOVER) throw new Error('Unexpected provider request');
    return Response.json({ id: 'clover-test-response', state: 'QUEUED' });
  });
  vi.stubGlobal('fetch', fetchMock);

  const passwordHash = hashPassword(PASSWORD);
  const repo = getRepo();
  await repo.saveUser({ username: 'original-manager', name: 'Test manager', role: 'manager', locations: [SAVED_KITCHEN], active: true, passwordHash });
  await repo.saveUser({ username: 'other-manager', name: 'Test manager', role: 'manager', locations: [MOVED_KITCHEN], active: true, passwordHash });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function request(id: string, action: string, username: string) {
  return POST(new Request(`https://hub.example.test/api/foodhub/orders/${id}`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${username}:${PASSWORD}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ action }),
  }), { params: Promise.resolve({ id }) });
}

async function orderWithMovedStore() {
  const repo = getRepo();
  const incoming = { ...testOrder(), channelStoreId: 'synthetic-kitchen-route', locationCode: SAVED_KITCHEN, brandName: 'Original test brand' };
  const { order } = await repo.insertOrderIfNew(incoming);
  await repo.upsertStore({
    channel: incoming.channel, channelStoreId: incoming.channelStoreId, brandName: 'Moved test brand', locationCode: MOVED_KITCHEN,
    cloverMerchantId: 'TESTMERCH0002', autoAccept: false, online: true, meta: {},
  });
  return order;
}

describe('Clover order actions after a store changes kitchens', () => {
  it.each(['retry_pos', 'print'] as const)('holds %s at the saved kitchen through the authenticated API', async (action) => {
    const repo = getRepo();
    const order = await orderWithMovedStore();
    await repo.updateOrder(order.id, { status: 'accepted', ...(action === 'print' ? { posOrderId: 'original-pos-ref', timeline: { printedAt: PRINTED_AT } } : {}) });

    expect((await request(order.id, action, 'other-manager')).status).toBe(404);
    const response = await request(order.id, action, 'original-manager');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      order: { locationCode: SAVED_KITCHEN, brandName: 'Original test brand' },
      result: { ok: false, message: expect.stringMatching(/different kitchen/i) },
    });
    const current = await repo.getOrder(order.id);
    if (action === 'print') {
      expect(current?.posOrderId).toBe('original-pos-ref');
      expect(current?.timeline?.printedAt).toBe(PRINTED_AT);
      expect(current?.timeline?.printError).toMatch(/different kitchen/i);
    } else {
      expect(current?.posOrderId).toBeUndefined();
      expect(current?.posError).toMatch(/different kitchen/i);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('releases a scheduled order in its saved kitchen with a print error and no provider request', async () => {
    vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'on');
    const repo = getRepo();
    const order = await orderWithMovedStore();
    const fireAt = '2026-11-26T12:00:00.000Z';
    await repo.updateOrder(order.id, { status: 'accepted', posOrderId: 'original-pos-ref', timeline: { fireAt } });

    expect(await fireDueScheduled(Date.parse('2026-11-26T12:01:00.000Z'))).toBe(1);
    expect(await fireDueScheduled(Date.parse('2026-11-26T12:02:00.000Z'))).toBe(0);
    expect(await repo.getOrder(order.id)).toMatchObject({
      status: 'accepted', locationCode: SAVED_KITCHEN, posOrderId: 'original-pos-ref',
      timeline: { firedAt: expect.any(String), printError: expect.stringMatching(/different kitchen/i) },
    });
    const events = await repo.listEvents(order.id);
    expect(events).toContainEqual(expect.objectContaining({ type: 'print_failed' }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'fired', detail: expect.objectContaining({ message: expect.stringContaining('original kitchen') }) }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const FIRE_AT = '2026-11-26T12:00:00.000Z';
const RUN_AT = Date.parse(FIRE_AT) + 60_000;
const ORIGINAL_REGISTER = 'TESTMERCH0002';
const OTHER_REGISTER = 'TESTMERCH0003';

async function linkedSchedule(channel: 'doordash' | 'uber_eats' = 'doordash', tagged = false) {
  const repo = getRepo();
  const incoming = { ...testOrder(), channel, marketplace: channel, channelStoreId: 'scheduled-fixture-store',
    locationCode: SAVED_KITCHEN, brandName: 'Original test brand' };
  const store = await repo.upsertStore({
    channel, channelStoreId: incoming.channelStoreId, brandName: incoming.brandName, locationCode: SAVED_KITCHEN,
    cloverMerchantId: null, autoAccept: true, online: true, meta: {},
  });
  const { order } = await repo.insertOrderIfNew(incoming);
  const timeline = {
    fireAt: FIRE_AT, posMerchantId: ORIGINAL_REGISTER,
    ...(tagged ? { doorDashIntakeRoute: doorDashRouteFingerprint(store, ORIGINAL_REGISTER) } : {}),
  };
  await repo.updateOrder(order.id, { status: 'accepted', posOrderId: 'scheduled-receipt', timeline });
  return { repo, order, store, timeline };
}

describe('scheduled direct DoorDash ticket ownership', () => {
  beforeEach(() => vi.stubEnv('FOODHUB_CLOVER_AUTOPRINT', 'on'));

  it.each(['register changed', 'store missing', 'receipt merchant missing', 'mapping row replaced', 'configured register changed'] as const)('releases once for review when %s', async (change) => {
    const tagged = change === 'mapping row replaced' || change === 'configured register changed';
    const { repo, order, store, timeline } = await linkedSchedule('doordash', tagged);
    if (change === 'register changed') await repo.updateStore(store.id, { cloverMerchantId: OTHER_REGISTER });
    if (change === 'store missing' || change === 'mapping row replaced') await repo.deleteStore(store.id);
    if (change === 'receipt merchant missing') await repo.patchOrder(order.id, { ...timeline, posMerchantId: undefined });
    if (change === 'mapping row replaced') await repo.upsertStore({ ...store, id: undefined });
    if (change === 'configured register changed') await repo.updateStore(store.id, { cloverMerchantId: ORIGINAL_REGISTER });

    expect(await fireDueScheduled(RUN_AT)).toBe(1);
    expect(await fireDueScheduled(RUN_AT)).toBe(0);
    const saved = await repo.getOrder(order.id);
    expect(saved).toMatchObject({
      locationCode: SAVED_KITCHEN, posOrderId: 'scheduled-receipt',
      timeline: { firedAt: expect.any(String), printError: expect.stringMatching(/original DoorDash kitchen or Clover register/) },
    });
    expect(saved?.timeline?.printedAt).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await repo.listEvents(order.id)).filter(({ type }) => type === 'fired')).toHaveLength(1);
  });

  it.each([false, true])('prints the original matching receipt once (tagged: %s)', async (tagged) => {
    const { order, repo } = await linkedSchedule('doordash', tagged);
    expect(await fireDueScheduled(RUN_AT)).toBe(1);
    expect(await fireDueScheduled(RUN_AT)).toBe(0);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/merchants/' + ORIGINAL_REGISTER + '/print_event'), expect.any(Object));
    expect((await repo.getOrder(order.id))?.timeline?.printedAt).toEqual(expect.any(String));
  });

  it('rechecks the store after loading the print credentials for a dedicated device', async () => {
    vi.stubEnv('CLOVER_PRINT_DEVICES', JSON.stringify({ [ORIGINAL_REGISTER + '|' + SAVED_KITCHEN]: 'fixture-device' }));
    const { repo, order, store } = await linkedSchedule('doordash', true);
    const findStore = repo.findStore.bind(repo);
    const lookup = vi.spyOn(repo, 'findStore').mockImplementation(async (channel, storeId) => {
      if (lookup.mock.calls.length === 2) await repo.updateStore(store.id, { cloverMerchantId: OTHER_REGISTER });
      return findStore(channel, storeId);
    });

    expect(await fireDueScheduled(RUN_AT)).toBe(1);
    expect(lookup).toHaveBeenCalledTimes(2);
    expect((await repo.getOrder(order.id))?.timeline?.printError).toMatch(/original DoorDash kitchen or Clover register/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retains the existing scheduled printing policy for another platform', async () => {
    const { repo, order, store } = await linkedSchedule('uber_eats');
    await repo.updateStore(store.id, { cloverMerchantId: OTHER_REGISTER });
    expect(await fireDueScheduled(RUN_AT)).toBe(1);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/merchants/' + ORIGINAL_REGISTER + '/print_event'), expect.any(Object));
    expect((await repo.getOrder(order.id))?.timeline?.printedAt).toEqual(expect.any(String));
  });
});
