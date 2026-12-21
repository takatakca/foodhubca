// In-memory, zero-dollar orders. All HTTP is intercepted here, including failures after a request.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveLocation } from '../lib/foodhub/catalog';
import { listOutbox } from '../lib/foodhub/notify';
import { runOrderAction } from '../lib/foodhub/pipeline';
import { _resetOrderTypeCache, cloverOrderTitle } from '../lib/foodhub/pos/clover-order';
import { runCloverRetries } from '../lib/foodhub/recovery';
import { getRepo } from '../lib/foodhub/repo';
import { captureScreenOrders } from '../lib/foodhub/screen-capture';
import { addScreen, recordHeartbeat } from '../lib/foodhub/screens';
import { INCIDENTS, actOnIncident, getIncident, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

const START = Date.parse('2026-11-28T17:00:00Z');
const OWNER = { username: 'owner', name: 'Fixture owner', source: 'dashboard' as const };
const LOCATION = 'FIXTURE_KITCHEN';
const KITCHEN = '+15145550103';
const SHARED = '+15145550105';
const FROM = '+15145550102';
const MID = 'CAPTURETEST001';
const STORE = 'fixture-door';
const ORDER = { code: 'FIX0001', storeId: STORE, lines: [{ name: 'Fixture', quantity: 1, unitPrice: 0 }] };
const RECEIPT = { id: 'RECEIPT-1', total: 0 };
const VOICE = 'https://voice.test';
const CLOVER = 'https://clover.test';
let loseReceipt: boolean, loseVoiceReply: boolean;
let creates: number, lookups: number, unexpected: number;
let prints: unknown[], calls: URLSearchParams[];
let duringCall: (() => Promise<void>) | undefined;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(START);
  for (const [key, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_TIMEZONE: 'America/Toronto', FOODHUB_MEV: 'off',
    FOODHUB_SCREEN_CAPTURE_CHANNELS: 'doordash', FOODHUB_VIA_CLOVER: '', FOODHUB_POS_INJECTION: '',
    FOODHUB_RETRY_TIMER: 'off', FOODHUB_CLOVER_RETRY_S: '30,120', FOODHUB_CLOVER_RETRY_MS: '0',
    FOODHUB_CLOVER_RECORD_PAYMENT: 'off', FOODHUB_CLOVER_AUTOPRINT: 'on',
    CLOVER_BASE_URL: CLOVER, CLOVER_MERCHANT_ID: MID, CLOVER_ACCESS_TOKEN: 'fixture-token',
    CLOVER_MERCHANT_TOKENS: '', CLOVER_CLIENT_ID: '', CLOVER_ORDER_TYPES: '', FOODHUB_CLOVER_ORDER_TYPES: '',
    CLOVER_PRINT_DEVICES: JSON.stringify({ [`${MID}|${LOCATION}`]: 'kitchen-printer' }),
    TWILIO_ACCOUNT_SID: 'fixture-account', TWILIO_AUTH_TOKEN: 'fixture-token', TWILIO_FROM: FROM, TWILIO_BASE_URL: VOICE,
  })) vi.stubEnv(key, value);
  vi.stubGlobal('__foodhubMem', undefined);
  _resetOrderTypeCache();
  creates = lookups = unexpected = 0;
  prints = [];
  calls = [];
  duringCall = undefined;
  loseReceipt = loseVoiceReply = false;
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const { origin, pathname } = new URL(String(input));
    const post = init.method === 'POST';
    const get = (init.method ?? 'GET') === 'GET';
    if (origin === VOICE && post && pathname.endsWith('/Calls.json')) {
      calls.push(new URLSearchParams(String(init.body)));
      await duringCall?.();
      if (loseVoiceReply) throw new Error('Voice reply lost after dispatch');
      return Response.json({ sid: 'CA' + 'a'.repeat(32), status: 'queued' }, { status: 201 });
    }
    if (origin === CLOVER && pathname.startsWith(`/v3/merchants/${MID}/`)) {
      if (post && pathname.endsWith('/atomic_order/orders')) {
        creates++;
        if (loseReceipt) throw new Error('Clover reply lost after creation');
        return Response.json(RECEIPT);
      }
      if (post && pathname.endsWith('/print_event')) {
        prints.push(JSON.parse(String(init.body)));
        return Response.json({ id: 'PRINT-1', state: 'CREATED' });
      }
      if (get && pathname.endsWith('/orders') && creates) {
        lookups++;
        const [order] = await getRepo().listOrders();
        return Response.json({ elements: [{ ...RECEIPT, title: cloverOrderTitle(order), createdTime: START }] });
      }
      if (get && pathname.endsWith('/order_types')) return Response.json({ elements: [{ id: 'OT-DD', label: 'DoorDash' }] });
      if (get && pathname.endsWith('/orders/' + RECEIPT.id)) return Response.json(RECEIPT);
    }
    unexpected++;
    throw new Error('Fixture refuses any other request');
  });
  await saveWatchSettings({ unseenAfterSec: 30, smsAfterMin: 1, callAfterMin: 60, ownerAfterMin: 90,
    screenAlertPhone: SHARED, postToChat: false, aiExplain: false }, OWNER);
  await saveLocation({ code: LOCATION, name: 'Fixture kitchen', address: '', active: true, phone: KITCHEN });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  expect(unexpected).toBe(0);
});

async function capture() {
  await getRepo().upsertStore({ channel: 'doordash', channelStoreId: STORE, brandName: 'Fixture', locationCode: LOCATION,
    cloverMerchantId: MID, autoAccept: true, online: true, meta: {} });
  const screen = await addScreen({ name: 'Fixture', platform: 'doordash', locationCode: LOCATION, storeIds: [STORE],
    viewUrl: 'https://screens.example.test/s01/' }, OWNER);
  if ('error' in screen) throw new Error(screen.error);
  const { assignment } = await recordHeartbeat({ screens: [], assignmentFor: screen.id });
  const packet = { screenId: screen.id, bindingRevision: assignment?.bindingRevision, orders: [ORDER] };
  expect(await captureScreenOrders(packet)).toMatchObject({ ok: true, results: [{ status: 'entered', inClover: !loseReceipt }] });
  expect(await captureScreenOrders(packet)).toMatchObject({ ok: true, results: [{ status: 'duplicate' }] });
  vi.setSystemTime(START + 32_000);
  if (loseReceipt) {
    expect(prints).toHaveLength(0);
    expect(await runCloverRetries()).toMatchObject({ recovered: 1 });
    expect(lookups).toBe(1);
  }
  const orders = await getRepo().listOrders();
  expect(orders).toMatchObject([{ channel: 'doordash', displayId: ORDER.code, channelStoreId: STORE, locationCode: LOCATION,
    status: 'accepted', total: 0, posOrderId: RECEIPT.id, timeline: { posMerchantId: MID } }]);
  expect(creates).toBe(1);
  expect(prints).toEqual([{ orderRef: { id: RECEIPT.id }, deviceRef: { id: 'kitchen-printer' } }]);
  return orders[0].id;
}

function tick(minutes: number) {
  vi.setSystemTime(START + 32_000 + minutes * 60_000);
  return runWatch({ force: true });
}

async function assertOneCall(orderId: string) {
  const incidents = (await listIncidents()).filter(i => i.orderId === orderId);
  expect(incidents).toMatchObject([{ kind: 'order_unseen', channel: 'doordash', locationCode: LOCATION }]);
  expect(calls.map(c => c.get('To'))).toEqual([KITCHEN]);
  expect(calls[0].get('Twiml')).toContain('DoorDash #' + ORDER.code);
  expect((await listOutbox()).filter(e => e.channel === 'call')).toMatchObject([
    { incidentId: incidents[0].id, purpose: 'alert_kitchen', ok: true },
  ]);
  return incidents[0];
}

describe('First kitchen call for an unseen DoorDash screen order', () => {
  it.each([false, true])('keeps one kitchen ticket and call across replay (lost Clover reply: %s)', async lost => {
    loseReceipt = lost;
    const id = await capture();
    await tick(0);
    expect(calls).toHaveLength(0);
    await tick(1);
    await tick(2);
    const incident = await assertOneCall(id);
    await runOrderAction(id, 'ack', { actor: OWNER });
    await tick(3);
    expect((await getIncident(incident.id))?.status).toBe('resolved');
    expect(calls).toHaveLength(1);
  });

  it('waits for Voice configuration without consuming the first call', async () => {
    const id = await capture();
    await tick(0);
    vi.stubEnv('TWILIO_FROM', '');
    await tick(1);
    expect(calls).toHaveLength(0);
    vi.stubEnv('TWILIO_FROM', FROM);
    await tick(2);
    await tick(3);
    await assertOneCall(id);
  });

  it('does not call after the kitchen has seen the order while Voice was unavailable', async () => {
    const id = await capture();
    await tick(0);
    vi.stubEnv('TWILIO_FROM', '');
    await tick(1);
    await runOrderAction(id, 'ack', { actor: OWNER });
    vi.stubEnv('TWILIO_FROM', FROM);
    await tick(2);
    expect((await listIncidents()).filter(i => i.orderId === id)).toMatchObject([{ kind: 'order_unseen', status: 'resolved' }]);
    expect(calls).toHaveLength(0);
  });

  it('recovers when the reservation committed but its reply was lost before dispatch', async () => {
    const id = await capture();
    await tick(0);
    const repo = getRepo();
    const claim = repo.claimKv.bind(repo);
    const lost = vi.spyOn(repo, 'claimKv').mockImplementationOnce(async (key, value) => {
      await claim(key, value);
      throw new Error('Reservation acknowledgement lost');
    });
    await tick(1);
    expect(lost).toHaveBeenCalledWith(expect.stringContaining('watch:first-kitchen-call:'), expect.anything());
    expect(calls).toHaveLength(0);
    await tick(2);
    await tick(3);
    await assertOneCall(id);
  });

  it('does not redial when the voice provider may already have received the call', async () => {
    await capture();
    await tick(0);
    loseVoiceReply = true;
    await tick(1);
    loseVoiceReply = false;
    await tick(2);
    expect(calls.map(c => c.get('To'))).toEqual([KITCHEN]);
    expect((await listOutbox()).filter(e => e.channel === 'call')).toMatchObject([
      { purpose: 'alert_kitchen', ok: false, uncertain: true },
    ]);
  });

  it.each(['seen', 'moved'])('rechecks the order before calling when it was %s during the tick', async change => {
    const id = await capture();
    await tick(0);
    const repo = getRepo();
    const users = repo.listUsers.bind(repo);
    vi.spyOn(repo, 'listUsers').mockImplementationOnce(async () => {
      if (change === 'seen') await runOrderAction(id, 'ack', { actor: OWNER });
      else await repo.updateOrder(id, { locationCode: 'ANOTHER_KITCHEN' });
      return users();
    });
    await tick(1);
    expect(calls).toHaveLength(0);
  });

  it('defers only the order whose pre-call lookup failed and retries it on the next tick', async () => {
    const id = await capture();
    const repo = getRepo();
    const at = new Date(START - 1000).toISOString();
    await repo.insertOrderIfNew({
      channel: 'doordash', marketplace: 'doordash', externalOrderId: 'other-order', displayId: 'FIX0002', channelStoreId: STORE,
      locationCode: LOCATION, fulfillment: 'delivery', placedAt: at, createdAt: at, currency: 'CAD',
      subtotal: 0, tax: 0, total: 0, tip: 0, deliveryFee: 0, discount: 0, lines: [], raw: {},
    }, { status: 'accepted', posOrderId: 'RECEIPT-2' });
    await tick(0);
    const users = repo.listUsers.bind(repo);
    const read = repo.getOrder.bind(repo);
    // The detection snapshot is healthy. Only the final order read on this tick fails.
    vi.spyOn(repo, 'listUsers').mockImplementationOnce(async () => {
      vi.spyOn(repo, 'getOrder').mockImplementation(orderId => orderId === id
        ? Promise.reject(new Error('Fixture order read failed')) : read(orderId));
      return users();
    });
    await tick(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].get('Twiml')).toContain('DoorDash #FIX0002');
    vi.mocked(repo.getOrder).mockRestore();
    await tick(2);
    expect(calls).toHaveLength(2);
    expect(calls[1].get('Twiml')).toContain('DoorDash #' + ORDER.code);
    await tick(3);
    expect(calls.map(c => c.get('To'))).toEqual([KITCHEN, KITCHEN]);
  });

  it('retains an operator note added between the first incident save and its versioned read', async () => {
    await saveWatchSettings({ smsAfterMin: 0 }, OWNER);
    const id = await capture();
    const repo = getRepo();
    const snapshot = repo.getDocSnapshot.bind(repo);
    const replace = vi.spyOn(repo, 'replaceDocIfVersion');
    const note = 'Fixture operator checked the printer';
    let added = false;
    vi.spyOn(repo, 'getDocSnapshot').mockImplementation(async (collection, incidentId) => {
      if (!added && collection === INCIDENTS && (await getIncident(incidentId))?.orderId === id) {
        added = true;
        await actOnIncident(incidentId, 'note', OWNER, { note });
      }
      return snapshot(collection, incidentId);
    });
    await tick(0);
    const incident = await assertOneCall(id);
    expect(replace).toHaveBeenCalledWith(INCIDENTS, expect.objectContaining({ id: incident.id }), expect.any(String));
    expect(incident.steps.filter(s => s.kind === 'note')).toMatchObject([{ by: OWNER.name, message: note }]);
    expect(incident.steps.filter(s => s.kind === 'call')).toMatchObject([{ ok: true }]);
  });

  it('preserves an operator acknowledgement during an immediate call', async () => {
    await saveWatchSettings({ smsAfterMin: 0 }, OWNER);
    const id = await capture();
    duringCall = async () => {
      const incident = (await listIncidents()).find(i => i.orderId === id && i.kind === 'order_unseen');
      if (incident) await actOnIncident(incident.id, 'ack', OWNER);
    };
    await tick(0);
    await tick(1);
    const incident = await assertOneCall(id);
    expect(incident.status).toBe('acknowledged');
  });

  it.each(['first write', 'after dispatch'])('avoids duplicate immediate calls across an incident write failure (%s)', async failure => {
    await saveWatchSettings({ smsAfterMin: 0 }, OWNER);
    const id = await capture();
    const repo = getRepo();
    const put = repo.putDocs.bind(repo);
    const update = repo.replaceDocIfVersion.bind(repo);
    const writeFailure = new Error('Fixture incident write failed');
    const save = vi.spyOn(repo, 'putDocs').mockImplementation(async (collection, docs) => {
      if (collection === INCIDENTS && docs.some(d => d.key === 'order_unseen:' + id)
        && (failure === 'first write' || calls.length > 0)) throw writeFailure;
      return put(collection, docs);
    });
    const replace = vi.spyOn(repo, 'replaceDocIfVersion').mockImplementation(async (collection, doc, version) => {
      if (collection === INCIDENTS && doc.key === 'order_unseen:' + id && calls.length > 0) throw writeFailure;
      return update(collection, doc, version);
    });
    await expect(tick(0)).rejects.toThrow('Fixture incident write failed');
    expect(calls).toHaveLength(failure === 'first write' ? 0 : 1);
    save.mockRestore();
    replace.mockRestore();
    await tick(1);
    await tick(2);
    await assertOneCall(id);
  });
});
