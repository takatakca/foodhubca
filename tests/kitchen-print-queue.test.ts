import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/foodhub/kitchen/print-queue/route';
import { POST } from '../app/api/foodhub/kitchen/print-queue/[orderId]/printed/route';
import { sessionCookieFor } from '../lib/foodhub/auth';
import { addDirectEvent, getDirectOrder, saveDirectOrder } from '../lib/foodhub/delivery/store';
import type { DirectOrder } from '../lib/foodhub/delivery/types';
import { enrollDevice, revokeDevice } from '../lib/foodhub/identity/devices';
import { buildPrintQueue, claimKey, claimTabletPrint, directKitchenAt, kitchenPrintKey, parseSince, printReservationKey } from '../lib/foodhub/kitchen/print-queue';
import { applyExternalStatus } from '../lib/foodhub/pipeline';
import { getRepo } from '../lib/foodhub/repo';
import type { NormalizedOrder, StoredOrder } from '../lib/foodhub/types';

const BASE = 'http://localhost/api/foodhub/kitchen/print-queue';
const DEVICE = 'tablet-test-0001';
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

function fresh() {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  process.env.SESSION_SECRET = 'print-queue-test-secret-0123456789-abcdefghijkl';
  process.env.DASHBOARD_PASSWORD = 'print-queue-owner-password';
  (globalThis as any).__foodhubMem = undefined;
}

async function ownerCookie() {
  return (await sessionCookieFor(null, 'password')).split(';')[0];
}

async function addOrder(over: Partial<NormalizedOrder> & { locationCode?: string; createdAt?: string } = {}): Promise<StoredOrder> {
  const n: NormalizedOrder & { locationCode?: string; createdAt?: string } = {
    channel: 'doordash', marketplace: 'doordash', externalOrderId: `ext-${Math.random().toString(36).slice(2)}`, displayId: 'D42', channelStoreId: 'store-1',
    brandName: 'Burger Test', customerName: 'Alex Martin', fulfillment: 'delivery', placedAt: ago(1), currency: 'CAD',
    subtotal: 10, tax: 1.5, deliveryFee: 0, tip: 0, discount: 0, total: 11.5, lines: [{ name: 'Burger', quantity: 1, unitPrice: 10, total: 10, modifiers: [] }], raw: {},
    locationCode: 'NDG', createdAt: ago(1), ...over,
  };
  return (await getRepo().insertOrderIfNew(n)).order;
}

async function addDirect(over: Partial<DirectOrder> = {}): Promise<DirectOrder> {
  const at = ago(1);
  return saveDirectOrder({
    id: `d-${Math.random().toString(36).slice(2)}`, number: 'T-100', source: 'phone', brandName: 'Burger Test', locationCode: 'NDG', customer: { name: 'Sam Roy' },
    fulfillment: 'pickup', lines: [{ name: 'Frites', quantity: 2, unitPrice: 4, total: 8, modifiers: [] }], subtotal: 8, tax: 1.2, deliveryFee: 0, tip: 0, total: 9.2,
    currency: 'CAD', payment: 'paid', status: 'in_kitchen', containsAlcohol: false, placedAt: at, events: [], createdAt: at, updatedAt: at, ...over,
  } as DirectOrder);
}

const get = (qs: string, cookie?: string) => GET(new Request(`${BASE}${qs}`, { headers: cookie ? { cookie } : {} }));
const claim = (orderId: string, body: Record<string, unknown>, cookie?: string) =>
  POST(new Request(`${BASE}/${encodeURIComponent(orderId)}/printed`, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ orderId }) });

describe('kitchen print queue: who may call', () => {
  beforeEach(fresh);

  it('answers 401 without a session or an enrolled tablet', async () => {
    expect((await get('?location=NDG')).status).toBe(401);
    expect((await claim('x', { deviceId: DEVICE })).status).toBe(401);
    expect((await get('?location=NDG', 'takatak_session=forged.value')).status).toBe(401);
  });

  it('a signed-in owner must name the kitchen; a one-kitchen person does not', async () => {
    const cookie = await ownerCookie();
    const r = await get('', cookie);
    expect(r.status).toBe(400);
    expect((await r.json()).needLocation).toBe(true);
    const okRes = await get('?location=NDG', cookie);
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.location).toBe('NDG');
    expect(body.items).toEqual([]);

    await getRepo().saveUser({ username: 'cook', name: 'Cook', role: 'operator', locations: ['VERDUN'], active: true, passwordHash: null });
    const cook = (await sessionCookieFor((await getRepo().getUser('cook'))!, 'otp')).split(';')[0];
    expect((await (await get('', cook)).json()).location).toBe('VERDUN');
    expect((await get('?location=NDG', cook)).status).toBe(403);
  });

  it('an enrolled tablet (device cookie only, PIN screen) reads its own kitchen and no other', async () => {
    const { cookie } = await enrollDevice({ name: 'Tablette NDG', locationCode: 'NDG' }, { name: 'Owner', source: 'dashboard' } as any);
    const dev = cookie.split(';')[0];
    await addOrder();
    const r = await get(`?device=${DEVICE}`, dev);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.location).toBe('NDG');
    expect(body.items).toHaveLength(1);
    expect((await get('?location=VERDUN', dev)).status).toBe(403);
  });
});

describe('kitchen print queue: since cursor', () => {
  beforeEach(fresh);

  it('parses, defaults to 15 minutes back and clamps to 24 hours and now', () => {
    const now = Date.parse('2026-10-30T16:00:00Z');
    expect(parseSince(null, now)).toBe('2026-10-30T15:45:00.000Z');
    expect(parseSince('garbage', now)).toBe('2026-10-30T15:45:00.000Z');
    expect(parseSince('2026-10-30T15:59:00Z', now)).toBe('2026-10-30T15:59:00.000Z');
    expect(parseSince('2026-10-01T00:00:00Z', now)).toBe('2026-10-29T16:00:00.000Z');
    expect(parseSince('2027-01-01T00:00:00Z', now)).toBe('2026-10-30T16:00:00.000Z');
  });

  it('returns only orders that reached this kitchen since the cursor, with a ticket at the paper width', async () => {
    const old = await addOrder({ createdAt: ago(30), displayId: 'OLD' });
    const recent = await addOrder({ createdAt: ago(2), displayId: 'NEW' });
    await addOrder({ createdAt: ago(2), displayId: 'ELSEWHERE', locationCode: 'VERDUN' });
    const q = await buildPrintQueue({ location: 'NDG', since: ago(10), paper: '58' });
    expect(q.items.map((i) => i.orderId)).toEqual([recent.id]);
    expect(q.width).toBe(32);
    expect(q.items[0].ticket).toContain('@@HBC #NEW');
    for (const line of q.items[0].ticket.split('\n')) expect(line.replace(/^@@[A-Z]* /, '').length).toBeLessThanOrEqual(32);
    const wider = await buildPrintQueue({ location: 'NDG', since: ago(60), paper: '80', lang: 'en' });
    expect(wider.items.map((i) => i.orderId).sort()).toEqual([old.id, recent.id].sort());
    expect(wider.width).toBe(42);
    expect(wider.items[0].ticket).toContain('DELIVERY');
    // Default cursor: 15 minutes back.
    expect((await buildPrintQueue({ location: 'NDG' })).items.map((i) => i.orderId)).toEqual([recent.id]);
  });

  it('a scheduled order waits for its fire time, then counts from it', async () => {
    const sched = await addOrder({ createdAt: ago(120), displayId: 'SCHED' });
    await getRepo().patchOrder(sched.id, { fireAt: new Date(Date.now() + 3600_000).toISOString() });
    expect((await buildPrintQueue({ location: 'NDG', since: ago(180) })).items).toEqual([]);
    await getRepo().patchOrder(sched.id, { fireAt: ago(1), firedAt: ago(1) });
    expect((await buildPrintQueue({ location: 'NDG', since: ago(5) })).items.map((i) => i.orderId)).toEqual([sched.id]);
  });

  it('own orders: in the kitchen yes, held for payment no, paid later counts from its release', async () => {
    const phone = await addDirect({ number: 'T-1' });
    await addDirect({ number: 'T-2', status: 'awaiting_payment' });
    await addDirect({ number: 'WEB-9', source: 'clover_online' }); // Clover Online Ordering prints its own
    const released = await addDirect({ number: 'T-3', createdAt: ago(60), placedAt: ago(60), paylink: { releasedAt: ago(1) } as any });
    const q = await buildPrintQueue({ location: 'NDG', since: ago(10) });
    expect(q.items.map((i) => i.orderId).sort()).toEqual([phone.id, released.id].sort());
    expect(q.items.every((i) => i.source === 'direct' && i.kind === 'order')).toBe(true);
    expect(q.items.find((i) => i.orderId === phone.id)!.ticket).toContain('TÉLÉPHONE');
  });

  it('own order held for payment then switched to « pay at the counter »: counts from the switch, not its creation', async () => {
    // The order payAtCounter (delivery/paylink.ts) leaves behind: created 5 min ago, held, then converted now —
    // status 'new', paylink stopped, no releasedAt (that field means "paid").
    const held = await addDirect({ number: 'T-7', status: 'awaiting_payment', payment: 'pay_at_pickup', createdAt: ago(5), placedAt: ago(5), updatedAt: ago(5),
      events: [{ at: ago(5), type: 'awaiting_payment', message: 'Held' }], paylink: { token: 't', expiresAt: ago(-10) } as any });
    const since = new Date(Date.now() - 135_000).toISOString(); // the app's cursor: last server time − 120 s, one poll ago
    expect((await buildPrintQueue({ location: 'NDG', since })).items).toEqual([]);
    await addDirectEvent(held, 'pay_at_counter', 'The customer pays at the counter (payment link stopped)', 'Owner', {
      status: 'new', paylink: { ...held.paylink!, cancelledAt: new Date().toISOString(), cancelReason: 'pay at the counter' },
    });
    const q = await buildPrintQueue({ location: 'NDG', since });
    expect(q.items.map((i) => i.orderId)).toEqual([held.id]);
    expect(Date.parse(q.items[0].at)).toBeGreaterThan(Date.now() - 10_000);
    // Then sent to Clover (status in_kitchen): still the same kitchen time.
    expect(directKitchenAt({ ...(await getDirectOrder(held.id))!, status: 'in_kitchen' })).toBe(q.items[0].at);
  });

  it('a platform order imported from Clover\'s own integration counts from its import, not from Clover\'s creation time', async () => {
    const via = await addOrder({ createdAt: ago(4), placedAt: ago(4), displayId: 'VIA', viaPos: 'clover' });
    await getRepo().patchOrder(via.id, { acceptedAt: ago(4), acceptedBy: 'clover', seenAt: new Date().toISOString(), seenBy: 'Clover' }, { status: 'accepted' });
    const since = new Date(Date.now() - 135_000).toISOString();
    expect((await buildPrintQueue({ location: 'NDG', since })).items.map((i) => i.orderId)).toEqual([via.id]);
    // A normal platform order keeps its arrival time (seenAt there is when a person looked at it).
    const plain = await addOrder({ createdAt: ago(4), displayId: 'PLAIN' });
    await getRepo().patchOrder(plain.id, { seenAt: new Date().toISOString(), seenBy: 'Cook' }, { status: 'accepted' });
    expect((await buildPrintQueue({ location: 'NDG', since })).items.map((i) => i.orderId)).toEqual([via.id]);
  });
});

describe('kitchen print queue: timestamp offsets', () => {
  beforeEach(fresh);
  const options = { location: 'NDG', deviceId: DEVICE, since: '2026-12-03T09:00:00Z', now: Date.parse('2026-12-03T10:00:00Z') };
  const before = '2026-12-03T08:45:00Z';

  it('includes an arrival exactly at the cursor and sorts eligible orders across sources by instant', async () => {
    await addOrder({ createdAt: '2026-12-03T10:59:59+02:00' });
    await addDirect({ createdAt: '2026-12-03T09:59:59+01:00' });
    const boundary = await addOrder({ createdAt: '2026-12-03T10:00:00+01:00' });
    const next = await addDirect({ createdAt: '2026-12-03T11:05:00+02:00' });
    const last = await addOrder({ createdAt: '2026-12-03T04:15:00-05:00' });

    const { items } = await buildPrintQueue(options);
    expect(items.map(item => item.orderId)).toEqual([boundary.id, next.id, last.id]);
  });

  it('filters and interleaves platform and direct cancellations by the cancellation instant', async () => {
    const repo = getRepo();
    const platform = await addOrder({ createdAt: before });
    const oldPlatform = await addOrder({ createdAt: before });
    await repo.patchOrder(platform.id, { cancelledAt: '2026-12-03T04:20:00-05:00' }, { status: 'cancelled' });
    await repo.patchOrder(oldPlatform.id, { cancelledAt: '2026-12-03T10:59:59+02:00' }, { status: 'cancelled' });
    const directAt = (at: string) => addDirect({ createdAt: before, status: 'cancelled', events: [{ at, type: 'cancelled', message: 'Fixture' }] });
    const direct = await directAt('2026-12-03T11:10:00+02:00');
    const oldDirect = await directAt('2026-12-03T09:59:59+01:00');
    for (const order of [platform, oldPlatform]) await repo.claimKv(claimKey(DEVICE, 'order', 'platform', order.id), { at: before, deviceId: DEVICE });
    for (const order of [direct, oldDirect]) await repo.claimKv(claimKey(DEVICE, 'order', 'direct', order.id), { at: before, deviceId: DEVICE });

    const { items } = await buildPrintQueue(options);
    expect(items.map(item => item.id)).toEqual([`direct:${direct.id}:cancel`, `platform:${platform.id}:cancel`]);
  });

  it('uses the actual fire, Clover import and payment release instants across offsets', async () => {
    const repo = getRepo();
    const fired = await addOrder({ createdAt: before });
    await repo.patchOrder(fired.id, { firedAt: '2026-12-03T04:15:00-05:00' });
    const imported = await addOrder({ createdAt: before, viaPos: 'clover' });
    await repo.patchOrder(imported.id, { firedAt: '2026-12-03T09:01:00Z', seenAt: '2026-12-03T04:12:00-05:00' });
    const paid = await addDirect({ createdAt: before, paylink: {
      token: 'fixture', marker: 'fixture', merchantId: 'fixture', lang: 'en', createdAt: before,
      reminderMin: 5, sessions: [], expectedCents: 920,
      expiresAt: '2026-12-03T10:00:00Z', releasedAt: '2026-12-03T04:06:00-05:00',
    } });
    const { items } = await buildPrintQueue(options);
    expect(items.map(item => [item.orderId, new Date(item.at).toISOString()])).toEqual([
      [paid.id, '2026-12-03T09:06:00.000Z'],
      [imported.id, '2026-12-03T09:12:00.000Z'],
      [fired.id, '2026-12-03T09:15:00.000Z'],
    ]);
  });
});

describe('kitchen print queue: never twice, cancelled never printed', () => {
  beforeEach(fresh);

  it('claims once per device: the second claim and the queue both say already printed', async () => {
    const cookie = await ownerCookie();
    const o = await addOrder();
    const first = await (await claim(o.id, { deviceId: DEVICE, source: 'platform', location: 'NDG' }, cookie)).json();
    expect(first).toMatchObject({ ok: true, claimed: true, id: `platform:${o.id}:order` });
    const again = await (await claim(o.id, { deviceId: DEVICE, location: 'NDG' }, cookie)).json();
    expect(again).toMatchObject({ ok: true, claimed: false, reason: 'already_printed' });
    const q = await (await get(`?location=NDG&device=${DEVICE}`, cookie)).json();
    expect(q.items[0]).toMatchObject({ orderId: o.id, printed: true });
    // Another tablet has its own claim.
    expect(await claimTabletPrint({ orderId: o.id, deviceId: 'tablet-test-0002', location: 'NDG', by: 'test' })).toMatchObject({ claimed: true });
    // Two claims racing for one device: exactly one wins.
    const o2 = await addOrder();
    const race = await Promise.all([1, 2, 3].map(() => claimTabletPrint({ orderId: o2.id, deviceId: DEVICE, location: 'NDG', by: 'test' })));
    expect(race.filter((result) => result.claimed)).toHaveLength(1);
    expect(await claimTabletPrint({ orderId: o2.id, deviceId: DEVICE, location: 'NDG', by: 'test' })).toMatchObject({ claimed: false, reason: 'already_printed' });
    expect((await getRepo().listEvents(o.id)).some((e) => e.type === 'tablet_printed')).toBe(true);
  });

  it('a reinstalled app (new device id) is told what this kitchen already printed, and a lost claim answer reads printed: true', async () => {
    const orders = await Promise.all([1, 2, 3].map((n) => addOrder({ displayId: `R${n}` })));
    const d = await addDirect({ number: 'T-50' });
    for (const o of orders) expect(await claimTabletPrint({ orderId: o.id, deviceId: 'tab-oldinstall0001', location: 'NDG', by: 't' })).toMatchObject({ claimed: true });
    expect(await claimTabletPrint({ orderId: d.id, deviceId: 'tab-oldinstall0001', location: 'NDG', by: 't', source: 'direct' })).toMatchObject({ claimed: true });
    const unprinted = await addOrder({ displayId: 'GAP' }); // arrived while the app was being reinstalled

    // New install: fresh cursor (server default), new device id.
    const q = await buildPrintQueue({ location: 'NDG', since: null, deviceId: 'tab-newinstall0002' });
    const byId = new Map(q.items.map((i) => [i.orderId, i]));
    for (const o of [...orders, d]) expect(byId.get(o.id)).toMatchObject({ printed: false, printedElsewhere: true });
    expect(byId.get(unprinted.id)).toMatchObject({ printed: false, printedElsewhere: false });
    // The old device itself: printed, not "elsewhere".
    const old = await buildPrintQueue({ location: 'NDG', deviceId: 'tab-oldinstall0001' });
    expect(old.items.find((i) => i.orderId === orders[0].id)).toMatchObject({ printed: true, printedElsewhere: false });
    // No device id: nothing to say.
    expect((await buildPrintQueue({ location: 'NDG' })).items[0]).toMatchObject({ printed: null, printedElsewhere: null });

    // Lost answer: the claim went through but the app never heard it. The retry is refused, and the queue says
    // printed: true for this device — the app's cue to print it now (QueueLogic.plan RECOVER), never to drop it.
    expect(await claimTabletPrint({ orderId: unprinted.id, deviceId: 'tab-newinstall0002', location: 'NDG', by: 't' })).toMatchObject({ claimed: true });
    expect(await claimTabletPrint({ orderId: unprinted.id, deviceId: 'tab-newinstall0002', location: 'NDG', by: 't' })).toMatchObject({ claimed: false, reason: 'already_printed' });
    const after = await buildPrintQueue({ location: 'NDG', deviceId: 'tab-newinstall0002' });
    expect(after.items.find((i) => i.orderId === unprinted.id)).toMatchObject({ printed: true, printedElsewhere: false });
    // The kitchen-wide mark keeps the first tablet.
    expect(await getRepo().getKv(kitchenPrintKey('order', 'platform', unprinted.id))).toMatchObject({ deviceId: 'tab-newinstall0002' });
    expect(await getRepo().getKv(kitchenPrintKey('order', 'platform', orders[0].id))).toMatchObject({ deviceId: 'tab-oldinstall0001' });
  });

  it('refuses a bad device id, an unknown order and another kitchen\'s order', async () => {
    const cookie = await ownerCookie();
    const o = await addOrder({ locationCode: 'VERDUN' });
    expect((await claim(o.id, { deviceId: 'x' }, cookie)).status).toBe(400);
    expect((await claim('nope', { deviceId: DEVICE, location: 'NDG' }, cookie)).status).toBe(404);
    expect((await claim(o.id, { deviceId: DEVICE, location: 'NDG' }, cookie)).status).toBe(404);
  });

  it('a cancelled order is never printed; once printed, its cancellation gives one short ANNULÉE ticket', async () => {
    const early = await addOrder({ displayId: 'EARLY' });
    await getRepo().patchOrder(early.id, { cancelledAt: new Date().toISOString(), cancelledBy: 'customer' }, { status: 'cancelled' });
    let q = await buildPrintQueue({ location: 'NDG', deviceId: DEVICE });
    expect(q.items).toEqual([]);
    expect(await claimTabletPrint({ orderId: early.id, deviceId: DEVICE, location: 'NDG', by: 't' })).toMatchObject({ claimed: false, reason: 'cancelled' });

    const o = await addOrder({ displayId: 'LATE' });
    expect(await claimTabletPrint({ orderId: o.id, deviceId: DEVICE, location: 'NDG', by: 't' })).toMatchObject({ claimed: true });
    expect(await claimTabletPrint({ orderId: o.id, deviceId: DEVICE, location: 'NDG', by: 't', kind: 'cancel' })).toMatchObject({ claimed: false, reason: 'not_cancelled' });
    await getRepo().patchOrder(o.id, { cancelledAt: new Date().toISOString(), cancelledBy: 'platform', cancelReason: 'Client a annulé' }, { status: 'cancelled' });
    q = await buildPrintQueue({ location: 'NDG', deviceId: DEVICE });
    expect(q.items).toHaveLength(1);
    expect(q.items[0]).toMatchObject({ orderId: o.id, kind: 'cancel', id: `platform:${o.id}:cancel`, printed: false });
    expect(q.items[0].ticket).toContain('@@HBC ANNULÉE');
    expect(q.items[0].ticket).toContain('@@HBC #LATE');
    // No device id: nothing to say about cancellations (they depend on what this device printed).
    expect((await buildPrintQueue({ location: 'NDG' })).items).toEqual([]);
    // Another tablet never printed it: no cancel ticket there.
    expect((await buildPrintQueue({ location: 'NDG', deviceId: 'tablet-test-0009' })).items).toEqual([]);
    expect(await claimTabletPrint({ orderId: o.id, deviceId: 'tablet-test-0009', location: 'NDG', by: 't', kind: 'cancel' })).toMatchObject({ claimed: false, reason: 'not_printed_here' });

    expect(await claimTabletPrint({ orderId: o.id, deviceId: DEVICE, location: 'NDG', by: 't', kind: 'cancel' })).toMatchObject({ claimed: true });
    expect(await claimTabletPrint({ orderId: o.id, deviceId: DEVICE, location: 'NDG', by: 't', kind: 'cancel' })).toMatchObject({ claimed: false, reason: 'already_printed' });
    expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items).toEqual([]);
  });

  it.each(['platform', 'direct'] as const)('does not grant a %s ticket cancelled while this tablet reserves it', async (source) => {
    const repo = getRepo();
    const direct = source === 'direct' ? await addDirect() : undefined;
    const platform = source === 'platform' ? await addOrder() : undefined;
    const orderId = (direct ?? platform)!.id;
    const args = { orderId, deviceId: DEVICE, location: 'NDG', by: 'test', source };
    const deviceKey = claimKey(DEVICE, 'order', source, orderId);
    const pendingKey = printReservationKey(DEVICE, 'order', source, orderId);
    const kitchenKey = kitchenPrintKey('order', source, orderId);
    const originalClaim = repo.claimKv.bind(repo);
    let cancelledDuringReservation = false;
    const reservation = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      const saved = await originalClaim(key, value);
      if (saved && !cancelledDuringReservation && (key === pendingKey || key === deviceKey)) {
        cancelledDuringReservation = true;
        if (direct) await addDirectEvent(direct, 'cancelled', 'Order cancelled', 'test', { status: 'cancelled' });
        else if (platform) await applyExternalStatus(platform.channel, platform.externalOrderId, 'cancelled', { reason: 'Customer cancelled' });
      }
      return saved;
    });
    try {
      expect(await claimTabletPrint(args)).toMatchObject({ claimed: false, reason: 'cancelled' });
    } finally {
      reservation.mockRestore();
    }
    expect(cancelledDuringReservation).toBe(true);
    expect(await repo.getKv(deviceKey)).toBeNull();
    expect(await repo.getKv(pendingKey)).toBeNull();
    expect(await repo.getKv(kitchenKey)).toBeNull();
    if (platform) {
      const types = (await repo.listEvents(orderId)).map((event) => event.type);
      expect(types).toContain('platform_status');
      expect(types).not.toContain('tablet_printed');
      expect(types).not.toContain('tablet_cancel_printed');
    }
    expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items).toEqual([]);
    expect(await claimTabletPrint({ ...args, kind: 'cancel' })).toMatchObject({ claimed: false, reason: 'not_printed_here' });
  });

  it('leaves the same device free to retry if rereading the reserved order fails', async () => {
    const repo = getRepo();
    const order = await addOrder();
    const args = { orderId: order.id, deviceId: DEVICE, location: 'NDG', by: 'test', source: 'platform' as const };
    const deviceKey = claimKey(DEVICE, 'order', 'platform', order.id);
    const kitchenKey = kitchenPrintKey('order', 'platform', order.id);
    const getOrder = vi.spyOn(repo, 'getOrder')
      .mockResolvedValueOnce(order)
      .mockRejectedValueOnce(new Error('Temporary order read failure'));
    try {
      await expect(claimTabletPrint(args)).rejects.toThrow('Temporary order read failure');
    } finally {
      getOrder.mockRestore();
    }
    expect(await repo.getKv(deviceKey)).toBeNull();
    expect(await repo.getKv(kitchenKey)).toBeNull();
    expect((await repo.listEvents(order.id)).map((event) => event.type)).not.toContain('tablet_printed');

    expect(await claimTabletPrint(args)).toMatchObject({ claimed: true });
    expect(await repo.getKv(printReservationKey(DEVICE, 'order', 'platform', order.id))).toBeNull();
    expect(await claimTabletPrint(args)).toMatchObject({ claimed: false, reason: 'already_printed' });
    expect((await repo.listEvents(order.id)).filter((event) => event.type === 'tablet_printed')).toHaveLength(1);
  });

  it('excludes provisional claims from recovery and from cancellation tickets', async () => {
    const repo = getRepo();
    const active = await addOrder({ displayId: 'PENDING' });
    const cancelled = await addOrder({ displayId: 'CANCELLED-PENDING' });
    await repo.patchOrder(cancelled.id, { cancelledAt: ago(0) }, { status: 'cancelled' });
    for (const order of [active, cancelled]) {
      await repo.claimKv(printReservationKey(DEVICE, 'order', 'platform', order.id), {
        at: ago(0), nonce: order.id,
      });
    }

    const queue = await buildPrintQueue({ location: 'NDG', deviceId: DEVICE });
    expect(queue.items).toMatchObject([{ orderId: active.id, printed: false, printedElsewhere: false }]);
    expect(await claimTabletPrint({
      orderId: cancelled.id, deviceId: DEVICE, location: 'NDG', by: 'test', source: 'platform', kind: 'cancel',
    })).toMatchObject({ claimed: false, reason: 'not_printed_here' });
    expect(await repo.getKv(kitchenPrintKey('order', 'platform', cancelled.id))).toBeNull();
    expect(await repo.listEvents(cancelled.id)).toEqual([]);
  });

  it('resumes a provisional claim left by an interrupted request and publishes recovery only after confirmation', async () => {
    const repo = getRepo();
    const order = await addOrder({ displayId: 'INTERRUPTED' });
    const args = { orderId: order.id, deviceId: DEVICE, location: 'NDG', by: 'test', source: 'platform' as const };
    const deviceKey = claimKey(DEVICE, 'order', 'platform', order.id);
    const pendingKey = printReservationKey(DEVICE, 'order', 'platform', order.id);
    await repo.claimKv(pendingKey, { at: ago(2), nonce: order.id });

    expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items[0]).toMatchObject({ printed: false });
    expect(await repo.getKv(deviceKey)).toBeNull();
    expect(await claimTabletPrint(args)).toMatchObject({ claimed: true });
    expect(await repo.getKv(deviceKey)).toMatchObject({ deviceId: DEVICE });
    expect(await repo.getKv(pendingKey)).toBeNull();
    expect(await claimTabletPrint(args)).toMatchObject({ claimed: false, reason: 'already_printed' });
    expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items[0]).toMatchObject({ printed: true });
    expect((await repo.listEvents(order.id)).map((event) => event.type)).toEqual(['tablet_printed']);
  });

  it('keeps the kitchen receipt visible to a new installation when the confirmation response is lost', async () => {
    const repo = getRepo();
    const order = await addOrder({ displayId: 'CLAIM-RECOVERY' });
    const otherDevice = 'tablet-new-install';
    const args = { orderId: order.id, deviceId: DEVICE, location: 'NDG', by: 'test', source: 'platform' as const };
    const deviceKey = claimKey(DEVICE, 'order', 'platform', order.id);
    const kitchenKey = kitchenPrintKey('order', 'platform', order.id);
    const confirm = repo.confirmTabletPrint.bind(repo);
    const lostReply = vi.spyOn(repo, 'confirmTabletPrint').mockImplementationOnce(async (...rows) => {
      await confirm(...rows);
      throw new Error('simulated failure after storing both receipts');
    });
    try {
      await expect(claimTabletPrint(args)).rejects.toThrow('simulated failure after storing both receipts');
    } finally {
      lostReply.mockRestore();
    }

    expect(await repo.getKv(deviceKey)).toMatchObject({ deviceId: DEVICE });
    const firstKitchenReceipt = await repo.getKv(kitchenKey);
    expect(firstKitchenReceipt).toMatchObject({ deviceId: DEVICE });
    expect(await repo.listEvents(order.id)).toEqual([]);
    expect(await claimTabletPrint(args)).toMatchObject({ claimed: false, reason: 'already_printed' });
    const same = await buildPrintQueue({ location: args.location, deviceId: DEVICE });
    const freshInstall = await buildPrintQueue({ location: args.location, deviceId: otherDevice });
    expect(same.items[0]).toMatchObject({ orderId: order.id, printed: true });
    expect(freshInstall.items[0]).toMatchObject({ orderId: order.id, printed: false, printedElsewhere: true });

    // An existing second installation may claim its own copy. The kitchen retains its first receipt.
    expect(await claimTabletPrint({ ...args, deviceId: otherDevice })).toMatchObject({ claimed: true });
    expect(await repo.getKv(claimKey(otherDevice, 'order', 'platform', order.id))).toMatchObject({ deviceId: otherDevice });
    expect(await repo.getKv(kitchenKey)).toEqual(firstKitchenReceipt);
  });

  it('restores a missing kitchen marker from an earlier release when the original installation reads its confirmed ticket', async () => {
    const repo = getRepo();
    const order = await addOrder();
    const legacyReceipt = { at: ago(1), deviceId: DEVICE, by: 'test', nonce: 'old' };
    const kitchenKey = kitchenPrintKey('order', 'platform', order.id);
    await repo.claimKv(claimKey(DEVICE, 'order', 'platform', order.id), legacyReceipt);
    expect(await repo.getKv(kitchenKey)).toBeNull();

    expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items[0]).toMatchObject({ printed: true });
    expect(await repo.getKv(kitchenKey)).toMatchObject({ deviceId: DEVICE, at: legacyReceipt.at });
    const replacement = await buildPrintQueue({ location: 'NDG', deviceId: 'tablet-new-install' });
    expect(replacement.items[0]).toMatchObject({ orderId: order.id, printed: false, printedElsewhere: true });
    expect(await repo.listEvents(order.id)).toEqual([]);
    expect(await claimTabletPrint({ orderId: order.id, deviceId: DEVICE, location: 'NDG', by: 'test', source: 'platform' }))
      .toMatchObject({ claimed: false, reason: 'already_printed' });
    expect(await repo.getKv(printReservationKey(DEVICE, 'order', 'platform', order.id))).toBeNull();
  });

  it('leaves unresolved legacy receipts out of the kitchen history', async () => {
    const repo = getRepo();
    const receipts = [{ deviceId: DEVICE }, { deviceId: DEVICE, at: 'invalid-date' }, { deviceId: 'another-install', at: ago(1) }];
    const orders = await Promise.all(receipts.map(() => addOrder()));
    for (const [i, order] of orders.entries()) {
      await repo.claimKv(claimKey(DEVICE, 'order', 'platform', order.id), receipts[i]);
    }

    await buildPrintQueue({ location: 'NDG', deviceId: DEVICE });
    for (const order of orders) expect(await repo.getKv(kitchenPrintKey('order', 'platform', order.id))).toBeNull();
    const replacement = await buildPrintQueue({ location: 'NDG', deviceId: 'tablet-new-install' });
    expect(replacement.items).toHaveLength(orders.length);
    for (const item of replacement.items) expect(item.printedElsewhere).toBe(false);
  });

  it('returns a retryable response when another request may have confirmed the reservation', async () => {
    const repo = getRepo();
    const order = await addOrder();
    const confirm = repo.confirmTabletPrint.bind(repo);
    const confirmation = vi.spyOn(repo, 'confirmTabletPrint').mockImplementationOnce(async (...rows) => {
      await confirm(...rows);
      return false;
    });
    try {
      const response = await claim(order.id, { deviceId: DEVICE, source: 'platform', location: 'NDG' }, await ownerCookie());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ ok: false, claimed: false, reason: 'conflict' });
    } finally {
      confirmation.mockRestore();
    }
    expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items[0]).toMatchObject({ printed: true });
  });

  it('only one same-device request can confirm a held provisional claim', async () => {
    const repo = getRepo();
    const order = await addOrder({ displayId: 'OVERLAP' });
    const args = { orderId: order.id, deviceId: DEVICE, location: 'NDG', by: 'test', source: 'platform' as const };
    let entered!: () => void;
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const getOrder = vi.spyOn(repo, 'getOrder').mockResolvedValueOnce(order).mockImplementationOnce(async () => {
      entered();
      await held;
      return order;
    });
    const first = claimTabletPrint(args);
    try {
      const reachedReread = await Promise.race([waiting.then(() => true), first.then(() => false)]);
      expect(reachedReread).toBe(true);
      const pendingKey = printReservationKey(DEVICE, 'order', 'platform', order.id);
      expect(await repo.getKv(pendingKey)).toMatchObject({ nonce: expect.any(String) });
      expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items[0]).toMatchObject({ printed: false });
      expect(await claimTabletPrint(args)).toMatchObject({ claimed: true });
      release();
      expect(await first).toMatchObject({ claimed: false, reason: 'conflict' });
      expect(await repo.getKv(pendingKey)).toBeNull();
      expect((await buildPrintQueue({ location: 'NDG', deviceId: DEVICE })).items[0]).toMatchObject({ printed: true });
      expect((await repo.listEvents(order.id)).filter((event) => event.type === 'tablet_printed')).toHaveLength(1);
    } finally {
      release();
      await first.catch(() => undefined);
      getOrder.mockRestore();
    }
  });

  it('own orders: claimed once, and a cancelled own order is not printed', async () => {
    const d = await addDirect();
    expect(await claimTabletPrint({ orderId: d.id, deviceId: DEVICE, location: 'NDG', by: 't', source: 'direct' })).toMatchObject({ claimed: true, id: `direct:${d.id}:order` });
    expect(await claimTabletPrint({ orderId: d.id, deviceId: DEVICE, location: 'NDG', by: 't' })).toMatchObject({ claimed: false, reason: 'already_printed' });
    const c = await addDirect({ status: 'cancelled' });
    expect(await claimTabletPrint({ orderId: c.id, deviceId: DEVICE, location: 'NDG', by: 't' })).toMatchObject({ claimed: false, reason: 'cancelled' });
    const held = await addDirect({ status: 'awaiting_payment' });
    expect(await claimTabletPrint({ orderId: held.id, deviceId: DEVICE, location: 'NDG', by: 't' })).toMatchObject({ claimed: false, reason: 'not_for_kitchen' });
  });
});

describe('opt-in cancellation claim acknowledgement', () => {
  beforeEach(fresh);
  const attemptId = '37a849fb-2fe3-4b4a-bbc2-d0c82cf95927';
  const actor = { username: 'owner', name: 'Owner', source: 'dashboard' as const };
  const body = { deviceId: DEVICE, source: 'platform', kind: 'cancel', location: 'NDG', attemptId };

  it('replays an enrolled installation’s confirmed cancellation without re-exposing it on the queue or logging again', async () => {
    const o = await addOrder();
    const { cookie } = await enrollDevice({ name: 'Fixture tablet', locationCode: 'NDG' }, actor);
    const signed = cookie.split(';')[0];
    const other = (await enrollDevice({ name: 'Other fixture', locationCode: 'NDG' }, actor)).cookie.split(';')[0];
    expect((await claim(o.id, { ...body, kind: 'order', attemptId: undefined }, signed)).status).toBe(200);
    await getRepo().updateOrder(o.id, { status: 'cancelled' });
    const id = `platform:${o.id}:cancel`;
    expect((await (await get(`?device=${DEVICE}`, signed)).json()).items.map((item: { id: string }) => item.id)).toContain(id);
    expect(await (await claim(o.id, body, signed)).json()).toEqual({ ok: true, claimed: true, id });
    expect((await (await get(`?device=${DEVICE}`, signed)).json()).items).toEqual([]);
    expect(await (await claim(o.id, body, signed)).json()).toEqual({ ok: true, claimed: true, id, recovered: true });

    const refused = { ok: true, claimed: false, id, reason: 'already_printed' };
    expect(await (await claim(o.id, { ...body, attemptId: 'fbcabb07-9dbe-4cef-be1e-6460a0419865' }, signed)).json()).toEqual(refused);
    expect(await (await claim(o.id, { ...body, attemptId: undefined }, signed)).json()).toEqual(refused);
    expect(await (await claim(o.id, body, other)).json()).toEqual(refused);
    expect(await (await claim(o.id, body, `${await ownerCookie()}; ${other}`)).json()).toEqual(refused);
    expect(await (await claim(o.id, body, await ownerCookie())).json()).toEqual(refused);
    expect((await claim(o.id, { ...body, location: 'VERDUN' }, signed)).status).toBe(403);
    expect((await claim(o.id, { ...body, source: 'direct' }, signed)).status).toBe(404);
    const audit = (await getRepo().listEvents(o.id)).filter((e) => e.type === 'tablet_cancel_printed');
    expect(audit).toHaveLength(1);
    expect(audit[0].detail.message).toBe('Cancel ticket claimed by the kitchen tablet app');
  });

  it('continues allowing staff-only sessions, scopes a recovery to the originating staff account, and rechecks order state', async () => {
    const o = await addDirect();
    for (const username of ['cook1', 'cook2']) await getRepo().saveUser({ username, name: 'Cook', role: 'operator', locations: ['NDG'], active: true, passwordHash: null });
    const cook1 = (await sessionCookieFor((await getRepo().getUser('cook1'))!, 'otp')).split(';')[0];
    const cook2 = (await sessionCookieFor((await getRepo().getUser('cook2'))!, 'otp')).split(';')[0];
    const direct = { ...body, source: 'direct' };
    expect((await claim(o.id, { ...direct, kind: 'order', attemptId: undefined }, cook1)).status).toBe(200);
    await saveDirectOrder({ ...o, status: 'cancelled' });
    const id = `direct:${o.id}:cancel`;
    expect(await (await claim(o.id, direct, cook1)).json()).toEqual({ ok: true, claimed: true, id });
    expect(await (await claim(o.id, direct, cook2)).json()).toEqual({ ok: true, claimed: false, id, reason: 'already_printed' });
    expect(await (await claim(o.id, direct, cook1)).json()).toEqual({ ok: true, claimed: true, id, recovered: true });
    await saveDirectOrder({ ...o, status: 'in_kitchen' });
    expect(await (await claim(o.id, direct, cook1)).json()).toEqual({ ok: true, claimed: false, id, reason: 'not_cancelled' });
    await saveDirectOrder({ ...o, status: 'cancelled', locationCode: 'VERDUN' });
    expect((await claim(o.id, direct, cook1)).status).toBe(404);
  });

  it('uses only the final marker and bounds recovery without making old acknowledgements replayable', async () => {
    const o = await addOrder();
    const signed = await ownerCookie();
    const repo = getRepo();
    const id = `platform:${o.id}:cancel`;
    const key = claimKey(DEVICE, 'cancel', 'platform', o.id);
    const malformed = await claim(o.id, { ...body, attemptId: 'ordinary text' }, signed);
    expect(malformed.status).toBe(400);
    expect(await repo.getKv(key)).toBeNull();

    expect((await claim(o.id, { ...body, kind: 'order', attemptId: undefined }, signed)).status).toBe(200);
    await repo.updateOrder(o.id, { status: 'cancelled' });
    // #287 stores preliminary reservations under a different key. Even the same token there cannot replay an ACK.
    await repo.setKv(`tablet_print_pending:${DEVICE}:cancel:platform:${o.id}`, {
      at: ago(0), nonce: 'fixture-provisional', cancelAttempt: { id: attemptId, authority: 'staff:owner', location: 'NDG' },
    });
    expect(await (await claim(o.id, body, signed)).json()).toEqual({ ok: true, claimed: true, id });
    const saved = await repo.getKv<Record<string, unknown>>(key);
    expect(saved?.cancelAttempt).toEqual({ id: attemptId, authority: 'staff:owner', location: 'NDG' });
    await repo.setKv(key, { ...saved, at: ago(24 * 60 + 1) });
    const already = { ok: true, claimed: false, id, reason: 'already_printed' };
    expect(await (await claim(o.id, body, signed)).json()).toEqual(already);

    await repo.setKv(key, { at: ago(0), deviceId: DEVICE, by: 'Owner', nonce: 'legacy' });
    expect(await (await claim(o.id, body, signed)).json()).toEqual(already);
  });

  it('does not recover via staff login after the original enrollment was revoked', async () => {
    const o = await addOrder();
    const { cookie, device } = await enrollDevice({ name: 'Fixture tablet', locationCode: 'NDG' }, actor);
    const signed = cookie.split(';')[0];
    expect((await claim(o.id, { ...body, kind: 'order', attemptId: undefined }, signed)).status).toBe(200);
    await getRepo().updateOrder(o.id, { status: 'cancelled' });
    const id = `platform:${o.id}:cancel`;
    const stale = await enrollDevice({ name: 'Revoked fixture', locationCode: 'NDG' }, actor);
    await revokeDevice(stale.device.id, actor);
    expect((await claim(o.id, body, `${await ownerCookie()}; ${stale.cookie.split(';')[0]}`)).status).toBe(403);
    expect(await getRepo().getKv(claimKey(DEVICE, 'cancel', 'platform', o.id))).toBeNull();
    expect((await getRepo().listEvents(o.id)).filter((e) => e.type === 'tablet_cancel_printed')).toHaveLength(0);
    expect(await (await claim(o.id, body, signed)).json()).toEqual({ ok: true, claimed: true, id });
    await revokeDevice(device.id, actor);
    expect((await claim(o.id, body, signed)).status).toBe(401);
    expect((await claim(o.id, body, `${await ownerCookie()}; ${signed}`)).status).toBe(403);
    expect(await (await claim(o.id, body, await ownerCookie())).json()).toEqual({ ok: true, claimed: false, id, reason: 'already_printed' });
  });
});
