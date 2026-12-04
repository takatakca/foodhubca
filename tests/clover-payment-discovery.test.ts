import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRepo } from '../lib/foodhub/repo';
import { lastOrderTimes } from '../lib/foodhub/order-retry';
import { importCloverPlatformOrders } from '../lib/foodhub/pos/clover-platform-orders';
import { CLOVER_OPERATOR_TEST_NOTE } from '../lib/foodhub/pos/clover-test-markers';

const minute = 60_000;
const now = Date.UTC(2026, 9, 15, 12);
const merchant = 'FIXTURE_REGISTER_A';
const paymentKey = 'clover_platform_payments_since:' + merchant;
const createdKey = 'clover_platform_orders_since:' + merchant;
const original = globalThis.fetch;
const cash = { id: 'cash', label: 'Cash' };
const uber = { id: 'uber', label: 'Uber Eats' };
const makePayment = (id: string, tender = uber) => ({
  id, createdTime: now + minute, modifiedTime: now + minute, order: { id: 'old-order' }, tender, result: 'SUCCESS', amount: 1900, voided: false,
});
const makeOrder = (id: string, createdTime: number) => ({
  id, createdTime, modifiedTime: createdTime, title: 'Register order', note: '', total: 1900, currency: 'CAD',
  lineItems: { elements: [{ id: 'line', name: 'Dinner', price: 1900 }] },
  payments: { elements: [] as ReturnType<typeof makePayment>[] },
});
let orders: ReturnType<typeof makeOrder>[];
let payments: ReturnType<typeof makePayment>[];
let calls: { path: string; method: string; offset: number }[];
let fail: ((path: string) => Response | undefined) | undefined;

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('CLOVER_BASE_URL', 'https://clover.example');
  vi.stubEnv('CLOVER_MERCHANT_ID', merchant);
  vi.stubEnv('CLOVER_ACCESS_TOKEN', 'fixture');
  vi.stubEnv('FOODHUB_CLOVER_PLATFORM_ORDERS', 'on');
  (globalThis as any).__foodhubMem = undefined;
  orders = [makeOrder('old-order', now - 10 * minute)];
  payments = [];
  calls = [];
  fail = undefined;
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = new URL(String(input));
    const prefix = '/v3/merchants/' + merchant + '/';
    expect(url.pathname.startsWith(prefix)).toBe(true);
    const path = url.pathname.slice(prefix.length);
    const q = url.searchParams;
    const offset = Number(q.get('offset') ?? 0);
    calls.push({ path, offset, method: init?.method ?? 'GET' });
    const response = fail?.(path);
    if (response) return response;
    if (path === 'order_types') return Response.json({ elements: [] });
    if (path === 'tenders') return Response.json({ elements: [uber, cash] });
    if (path.startsWith('orders/')) {
      const [, id, resource] = path.split('/');
      const detail = orders.find(o => o.id === id);
      if (!detail) return new Response(null, { status: 404 });
      if (resource === 'payments') {
        expect(q.get('expand')).toBe('order,tender');
        const filter = q.get('filter');
        expect(filter).toMatch(/^createdTime<=\d+$/);
        const rows = detail.payments.elements.filter(p => p.createdTime <= Number(filter?.slice(13)));
        return Response.json({ elements: rows.slice(offset, offset + Number(q.get('limit'))) });
      }
      return Response.json({ ...detail, payments: { elements: detail.payments.elements.slice(0, 100) } });
    }
    const field = path === 'orders' ? 'createdTime' : 'modifiedTime';
    const records = path === 'orders' ? orders : path === 'payments' ? payments : null;
    if (!records) throw Error('Unexpected Clover request ' + path);
    expect(q.get('orderBy')).toBe(field + ' ASC');
    const [lower, upper] = q.getAll('filter');
    expect(lower.startsWith(field + '>=')).toBe(true);
    expect(upper.startsWith(field + '<')).toBe(true);
    const start = Number(lower.slice(field.length + 2));
    const end = Number(upper.slice(field.length + 1));
    const rows = records.filter((row: any) => row[field] >= start && row[field] < end)
      .sort((a: any, b: any) => a[field] - b[field]);
    const page = rows.slice(offset, offset + Number(q.get('limit')));
    return Response.json({ elements: path === 'orders'
      ? page.map(row => ({ ...row, payments: { elements: (row as ReturnType<typeof makeOrder>).payments.elements.slice(0, 100) } }))
      : page });
  });
});
afterEach(() => { globalThis.fetch = original; vi.unstubAllEnvs(); });
const read = (at: number) => importCloverPlatformOrders(merchant, { now: at });
const pay = () => {
  const p = makePayment('payment-1');
  payments.push(p);
  orders[0].payments.elements.push(p);
  return p;
};

describe('Clover native orders paid after the creation scan', () => {
  it('follows the changed payment when the parent timestamp stays still and creates one read-only order', async () => {
    expect(await read(now)).toMatchObject({ imported: 0 });
    pay();
    const next = await read(now + 2 * minute);
    expect(next.error).toBeUndefined();
    expect(next.posOrderIds).toEqual(['old-order']);
    expect(await getRepo().findOrder('uber_eats', 'clover-old-order')).toMatchObject({
      status: 'accepted', viaPos: 'clover', posOrderId: 'old-order', placedAt: new Date(orders[0].createdTime).toISOString(),
    });
    expect((await read(now + 3 * minute)).imported).toBe(0);
    expect(await getRepo().listOrders()).toHaveLength(1);
    expect(calls.every(call => call.method === 'GET')).toBe(true);
  });

  describe.each(['creation', 'late payment'] as const)('recovering receipt evidence through %s', (feed) => {
    async function offerReceipt() {
      // Exercise one cursor alone. The other feed must not repair the interrupted write in the same run.
      if (feed === 'late payment') await read(now);
      pay();
      if (feed === 'creation') payments = [];
    }

    it.each([false, true])('recovers after an event write loses its reply (persisted: %s)', async (persisted) => {
      await offerReceipt();
      const repo = getRepo();
      const originalAddEvent = repo.addEvent.bind(repo);
      const failed = vi.spyOn(repo, 'addEvent').mockImplementationOnce(async (...args) => {
        if (persisted) await originalAddEvent(...args);
        throw new Error('Receipt event reply unavailable');
      });
      try {
        const first = await read(now + 2 * minute);
        expect(first.error).toContain('Receipt event reply unavailable');
        expect(first.posOrderIds).toEqual(['old-order']);
      } finally {
        failed.mockRestore();
      }
      const saved = (await repo.findOrder('uber_eats', 'clover-old-order'))!;
      expect(saved).toMatchObject({ viaPos: 'clover', posOrderId: 'old-order' });
      expect((await repo.listEvents(saved.id)).filter(e => e.type === 'via_clover')).toHaveLength(persisted ? 1 : 0);
      expect((await lastOrderTimes()).uber_eats).toBeUndefined();
      const ready = await repo.patchOrder(saved.id, { readyAt: new Date(now).toISOString() }, { status: 'ready' });
      expect(ready?.status).toBe('ready');

      expect(await read(now + 4 * minute)).toMatchObject({ imported: 0 });
      expect(await read(now + 5 * minute)).toMatchObject({ imported: 0 });
      const finished = (await repo.getOrder(saved.id))!;
      const expectedTimeline = { ...ready!.timeline };
      expect(expectedTimeline.cloverReceiptPendingFor).toBe(merchant);
      delete expectedTimeline.cloverReceiptPendingFor;
      expect(finished).toEqual({ ...ready, updatedAt: finished.updatedAt, timeline: expectedTimeline });
      expect((await repo.listEvents(saved.id)).find(e => e.type === 'via_clover')).toMatchObject({
        at: saved.timeline!.seenAt, detail: { cloverCreatedAt: saved.placedAt, cloverImportedAt: saved.timeline!.seenAt },
      });
      expect(await repo.listOrders()).toHaveLength(1);
      expect((await repo.listEvents(saved.id)).filter(e => e.type === 'via_clover')).toEqual([
        expect.objectContaining({ detail: expect.objectContaining({ cloverOrderId: 'old-order' }) }),
      ]);
      expect((await lastOrderTimes()).uber_eats).toBe(saved.placedAt);
      expect(calls.every(call => call.method === 'GET')).toBe(true);
    });

    it('recovers a pending native receipt after rollback skips both cursors and Clover no longer returns the sale', async () => {
      const repo = getRepo();
      const placedAt = new Date(orders[0].createdTime).toISOString();
      const importedAt = new Date(now + 2 * minute).toISOString();
      const readyAt = new Date(now + 6 * minute).toISOString();
      await offerReceipt();
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(importedAt);
        const interrupted = vi.spyOn(repo, 'addEvent').mockRejectedValueOnce(new Error('Stopped after native insert'));
        try {
          expect((await read(now + 2 * minute)).error).toContain('Stopped after native insert');
        } finally { interrupted.mockRestore(); }
        const saved = (await repo.findOrder('uber_eats', 'clover-old-order'))!;
        expect(saved).toMatchObject({ placedAt, raw: { cloverImportedAt: importedAt }, timeline: { cloverReceiptPendingFor: merchant } });
        expect(await repo.listEvents(saved.id)).toEqual([]);
        expect((await lastOrderTimes()).uber_eats).toBeUndefined();

        // The old reader advanced both watermarks. No provider row or detail remains to trigger recovery.
        await repo.setKv(createdKey, now + 5 * minute);
        await repo.setKv(paymentKey, now + 5 * minute);
        orders = [];
        payments = [];
        calls = [];
        vi.setSystemTime(readyAt);
        const finish = repo.finishNativeReceipt.bind(repo);
        const kitchen = vi.spyOn(repo, 'finishNativeReceipt').mockImplementationOnce(async (snapshot) => {
          await repo.patchOrder(saved.id, { readyAt, seenAt: readyAt, seenBy: 'Fixture kitchen' }, { status: 'ready' });
          await finish(snapshot);
        });
        try {
          const restored = await read(now + 7 * minute);
          expect(restored.error).toBeUndefined();
          expect(restored.imported).toBe(0);
          expect(kitchen).toHaveBeenCalledOnce();
        } finally { kitchen.mockRestore(); }

        const again = await read(now + 9 * minute);
        expect(again.error).toBeUndefined();
        expect(again.imported).toBe(0);
        const [order] = await repo.listOrders();
        expect(await repo.listOrders()).toHaveLength(1);
        expect(order).toMatchObject({ id: saved.id, status: 'ready', placedAt, timeline: { readyAt, seenAt: readyAt, seenBy: 'Fixture kitchen' } });
        expect(order.timeline?.cloverReceiptPendingFor).toBeUndefined();
        expect(await repo.listEvents(order.id)).toEqual([expect.objectContaining({
          type: 'via_clover', at: importedAt,
          detail: expect.objectContaining({ cloverOrderId: 'old-order', cloverCreatedAt: placedAt, cloverImportedAt: importedAt }),
        })]);
        expect((await lastOrderTimes()).uber_eats).toBe(placedAt);
        expect(calls.some(call => call.path.startsWith('orders/'))).toBe(false);
        expect(calls.every(call => call.method === 'GET')).toBe(true);
      } finally { vi.useRealTimers(); }
    });

    it('holds the window when only the last-order write fails, then restores the signal without another event', async () => {
      const repo = getRepo();
      const otherChannel = new Date(now + minute).toISOString();
      await repo.setKv('orders:last_at', { doordash: otherChannel });
      await offerReceipt();
      const replace = repo.replaceKv.bind(repo);
      const failed = vi.spyOn(repo, 'replaceKv').mockImplementation(async (key, previous, value) => {
        if (key === 'orders:last_at') throw new Error('Last-order storage unavailable');
        return replace(key, previous, value);
      });
      try {
        expect((await read(now + 2 * minute)).error).toContain('Last-order storage unavailable');
      } finally {
        failed.mockRestore();
      }
      const order = (await repo.findOrder('uber_eats', 'clover-old-order'))!;
      const events = await repo.listEvents(order.id);
      expect(events.filter(e => e.type === 'via_clover')).toHaveLength(1);
      expect(await lastOrderTimes()).toEqual({ doordash: otherChannel });
      expect((await read(now + 4 * minute)).error).toBeUndefined();
      expect(await repo.listEvents(order.id)).toEqual(events);
      expect(await lastOrderTimes()).toEqual({ doordash: otherChannel, uber_eats: order.placedAt });
    });

    it.each([
      { origin: 'merchant-scoped historical store', store: `clover:${merchant}`, shouldRecover: true },
      { origin: 'merchant in the saved receipt', store: 'mapped-store', savedMerchant: merchant, shouldRecover: true },
      { origin: 'merchant in the saved timeline', store: 'mapped-store', timelineMerchant: merchant, shouldRecover: true },
      { origin: 'a store mapping without receipt evidence', store: 'mapped-store', shouldRecover: false },
      { origin: 'the neighboring Clover merchant', store: 'clover:FIXTURE_REGISTER_B', shouldRecover: false },
      { origin: 'foreign receipt on a local-looking store', store: `clover:${merchant}`, savedMerchant: 'FIXTURE_REGISTER_B', shouldRecover: false },
      { origin: 'disagreement between the receipt and its saved timeline', store: 'mapped-store', savedMerchant: merchant, timelineMerchant: 'FIXTURE_REGISTER_B', shouldRecover: false },
      { origin: 'an earlier order at this register', store: `clover:${merchant}`, earlier: true, shouldRecover: false },
      { origin: 'a different receipt in the stored raw data', store: `clover:${merchant}`, rawId: 'different', shouldRecover: false },
    ])('checks $origin before restoring the event or last order time', async ({ store, savedMerchant, timelineMerchant, earlier, rawId, shouldRecover }) => {
      await offerReceipt();
      const repo = getRepo();
      // A present-day mapping alone cannot identify which merchant supplied an old receipt.
      await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'mapped-store', cloverMerchantId: merchant,
        brandName: 'Fixture', locationCode: 'HERE', autoAccept: false, online: true, meta: {} });
      const placedAt = new Date(orders[0].createdTime - (earlier ? minute : 0)).toISOString();
      const { order } = await repo.insertOrderIfNew({
        channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: 'clover-old-order', channelStoreId: store,
        placedAt, createdAt: placedAt, viaPos: 'clover', fulfillment: 'delivery', currency: 'CAD',
        subtotal: 19, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 19, lines: [],
        raw: { cloverOrderId: rawId ?? 'old-order', ...(savedMerchant && { cloverMerchantId: savedMerchant }) },
      }, { status: 'ready', posOrderId: 'old-order', timeline: { readyAt: placedAt, ...(timelineMerchant && { posMerchantId: timelineMerchant }) } });
      expect((await read(now + 3 * minute)).imported).toBe(0);
      expect(await repo.getOrder(order.id)).toEqual(order);
      expect(await repo.listOrders()).toHaveLength(1);
      expect((await repo.listEvents(order.id)).filter(e => e.type === 'via_clover')).toHaveLength(shouldRecover ? 1 : 0);
      expect((await lastOrderTimes()).uber_eats).toBe(shouldRecover ? placedAt : undefined);
      expect(calls.every(call => call.method === 'GET')).toBe(true);
    });
  });

  it('backfills recent payments on upgrade even if the pre-upgrade creation cursor has passed their order', async () => {
    await getRepo().setKv(createdKey, now);
    pay().modifiedTime = now - 3 * minute;
    expect((await read(now + minute)).posOrderIds).toEqual(['old-order']);
    expect(await getRepo().getKv(createdKey)).toBe(now);
    expect(await getRepo().getKv(paymentKey)).toBe(now + minute);
  });

  it('does not let missing Payments permission interrupt creation intake and can retry Payments after permission returns', async () => {
    fail = path => path === 'payments' ? new Response(null, { status: 403 }) : undefined;
    orders.push({ ...makeOrder('known-platform', now - 5 * minute), title: 'DoorDash #test' });
    expect(await read(now)).toMatchObject({ imported: 1, error: expect.stringContaining('403') });
    expect(await getRepo().getKv(paymentKey)).toBeNull();
    pay();
    fail = undefined;
    expect((await read(now + 2 * minute)).imported).toBe(0); // finish the frozen pre-payment window
    expect((await read(now + 3 * minute)).posOrderIds).toEqual(['old-order']);
  });

  it.each(['malformed list', 'tender unavailable', 'mismatched order', 'payment absent', 'conflicting tender'])('holds a partial payment page and recovers from %s', async fault => {
    await read(now);
    const payment = pay();
    if (fault === 'tender unavailable') payment.tender = { ...uber, label: '' };
    const detail = { ...orders[0] };
    if (fault === 'mismatched order') detail.id = 'wrong';
    if (fault === 'payment absent') detail.payments = { elements: [] };
    if (fault === 'conflicting tender') detail.payments = { elements: [{ ...payment, tender: cash }] };
    fail = path => {
      if (fault === 'malformed list' && path === 'payments') return Response.json({});
      if (fault === 'tender unavailable' && path === 'tenders') return new Response(null, { status: 403 });
      if (path === 'orders/old-order') return Response.json(detail);
    };
    expect((await read(now + 3 * minute)).error).toBeTruthy();
    expect(await getRepo().getKv(paymentKey)).toBe(now);
    expect(await getRepo().listOrders()).toHaveLength(0);
    fail = undefined;
    payment.tender = uber;
    expect((await read(now + 4 * minute)).posOrderIds).toEqual(['old-order']);
    expect((await read(now + 5 * minute)).imported).toBe(0);
  });

  it.each(['missing tender', 'blank tender'])('retries a %s in an otherwise readable catalog', async fault => {
    await read(now);
    const payment = pay();
    payment.tender = { id: uber.id, label: '' };
    fail = path => path === 'tenders' ? Response.json({
      elements: fault === 'missing tender' ? [cash] : [cash, { id: uber.id, label: ' ' }],
    }) : undefined;
    expect((await read(now + 2 * minute)).error).toBeTruthy();
    expect(await getRepo().getKv(paymentKey)).toBe(now);
    fail = undefined;
    expect((await read(now + 4 * minute)).posOrderIds).toEqual(['old-order']);
    expect((await read(now + 5 * minute)).imported).toBe(0);
  });

  it('retries an order type missing from a successful catalog response', async () => {
    Object.assign(orders[0], { orderType: { id: 'platform-type', label: ' ' } });
    expect((await read(now)).error).toBeTruthy();
    expect(await getRepo().getKv(createdKey)).toBeNull();
    fail = path => path === 'order_types' ? Response.json({ elements: [{ id: 'platform-type', label: 'Uber Eats' }] }) : undefined;
    expect((await read(now + minute)).posOrderIds).toEqual(['old-order']);
    expect((await read(now + 2 * minute)).imported).toBe(0);
  });

  it.each(['allowed', '403', '404', 'foreign order', 'foreign merchant', 'unlisted payment', 'conflicting tender'])(
    'reads a payment beyond the first 100 on the same order (%s)', async fault => {
      await read(now);
      const late = pay();
      const prefix = Array.from({ length: 1000 }, (_, i) => ({
        ...makePayment('cash-' + i, cash), tipAmount: 1, taxAmount: 2,
      }));
      orders[0].payments.elements.unshift(...prefix);
      const scoped = 'orders/old-order/payments';
      if (fault === '403' || fault === '404') fail = path => path === scoped ? new Response(null, { status: Number(fault) }) : undefined;
      if (fault === 'foreign order') orders[0].payments.elements[1000] = { ...late, order: { id: 'other-order' } };
      if (fault === 'foreign merchant') {
        const foreignOrder = { id: 'old-order', href: 'https://clover.example/v3/merchants/OTHER_REGISTER/orders/old-order' };
        orders[0].payments.elements[1000] = { ...late, order: foreignOrder };
      }
      if (fault === 'unlisted payment') orders[0].payments.elements[1000] = { ...late, id: 'unrelated' };
      if (fault === 'conflicting tender') orders[0].payments.elements[1000] = { ...late, tender: cash };
      const result = await read(now + 2 * minute);
      if (fault !== 'allowed') {
        expect(result.error).toBeTruthy();
        expect(await getRepo().getKv(paymentKey)).toBe(now);
        expect(await getRepo().listOrders()).toHaveLength(0);
        fail = undefined;
        orders[0].payments.elements[1000] = late;
        expect((await read(now + 3 * minute)).imported).toBe(1);
      } else {
        expect(result.posOrderIds).toEqual(['old-order']);
      }
      expect(await getRepo().listOrders()).toMatchObject([{ channel: 'uber_eats', tip: 10, tax: 20 }]);
      expect(calls.filter(c => c.path === scoped).map(c => c.offset)).toContain(999);
      expect((await read(now + 4 * minute)).imported).toBe(0);
      expect(calls.every(c => c.method === 'GET')).toBe(true);
    },
  );

  it.each(['creation with platform in first 100', 'creation with platform outside first 100', 'payment in first 100'])(
    'uses all payment amounts for %s', async source => {
      if (source === 'payment in first 100') await read(now);
      const platform = makePayment('platform');
      platform.createdTime = now - 3 * minute;
      platform.modifiedTime = now + minute;
      const cashPayments = Array.from({ length: 104 }, (_, index) => ({
        ...makePayment('cash-' + index, cash), createdTime: now - 4 * minute, tipAmount: 2, taxAmount: 3,
      }));
      const seen = orders[0].payments.elements;
      if (source === 'creation with platform outside first 100') seen.push(...cashPayments, platform);
      else seen.push(platform, ...cashPayments);
      if (source === 'payment in first 100') payments.push(platform);
      expect((await read(now + 2 * minute)).posOrderIds).toEqual(['old-order']);
      expect(await getRepo().listOrders()).toMatchObject([{ channel: 'uber_eats', tip: 2.08, tax: 3.12 }]);
      expect(calls.some(c => c.path === 'orders/old-order/payments')).toBe(true);
      expect((await read(now + 4 * minute)).imported).toBe(0);
    },
  );

  it('retains the creation window when a successful response has no list, but continues reading late tenders', async () => {
    await getRepo().setKv(createdKey, now - 60 * minute);
    pay().modifiedTime = now - minute;
    fail = path => path === 'orders' ? Response.json({}) : undefined;
    const next = await read(now);
    expect(next).toMatchObject({ imported: 1, error: expect.stringContaining('Incomplete') });
    expect(await getRepo().getKv(createdKey)).toBe(now - 60 * minute);
    fail = undefined;
    expect((await read(now + minute)).imported).toBe(0);
    expect(await getRepo().getKv(createdKey)).toBe(now - 2 * minute);
  });

  it.each(['failed', 'voided', 'cash', 'operator test'])('does not mirror a %s payment', async variant => {
    await read(now);
    const p = pay();
    if (variant === 'voided') p.voided = true;
    if (variant === 'failed') p.result = 'FAIL';
    if (variant === 'cash') p.tender = cash;
    if (variant === 'operator test') Object.assign(orders[0], { title: 'Uber Eats #TEST-A1B2', note: CLOVER_OPERATOR_TEST_NOTE });
    expect((await read(now + 2 * minute)).imported).toBe(0);
    expect(await getRepo().listOrders()).toHaveLength(0);
  });

  it('keeps a late payment on an older Food Hub order that already owns the register receipt', async () => {
    await read(now);
    pay();
    const stored = await getRepo().insertOrderIfNew({
      channel: 'doordash', marketplace: 'doordash', externalOrderId: 'already-entered', displayId: 'DIRECT',
      channelStoreId: 'fixture', placedAt: new Date(now - 10 * 86400000).toISOString(), createdAt: new Date(now - 10 * 86400000).toISOString(),
      fulfillment: 'delivery', currency: 'CAD', subtotal: 19, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 19, lines: [], raw: {},
    }, { status: 'completed', posOrderId: 'old-order' });
    expect(stored.isNew).toBe(true);
    expect((await read(now + 2 * minute)).imported).toBe(0);
    expect(await getRepo().listOrders()).toHaveLength(1);
    expect(calls.some(c => c.path === 'orders/old-order')).toBe(false);
  });

  it('continues a full payment window at its previous page on the next run', async () => {
    await read(now);
    for (let n = 0; n < 1000; n++) payments.push(makePayment('cash-' + n, cash));
    pay();
    expect((await read(now + 2 * minute)).imported).toBe(0);
    expect(await getRepo().getKv(paymentKey)).toBe(now);
    expect((await read(now + 3 * minute)).posOrderIds).toEqual(['old-order']);
    expect(await getRepo().getKv(paymentKey)).toBe(now + 2 * minute);
  });

  it.each(['earlier', 'later'])('recovers the first payment when the %s worker reserves its window first', async winner => {
    const floor = now - 86400000;
    const edge = pay();
    edge.modifiedTime = floor + 1000;
    orders[0].createdTime = floor - minute;
    fail = path => path === 'orders/old-order' ? new Response(null, { status: 404 }) : undefined;

    const repo = getRepo();
    const getKv = repo.getKv.bind(repo);
    const claimKv = repo.claimKv.bind(repo);
    const windowKey = paymentKey + ':window';
    let arrivals = 0;
    let releaseBoth!: () => void;
    let releaseOther!: () => void;
    const bothMissing = new Promise<void>(resolve => { releaseBoth = resolve; });
    const chosen = new Promise<void>(resolve => { releaseOther = resolve; });
    const getSpy = vi.spyOn(repo, 'getKv').mockImplementation(async <T>(key: string) => {
      const value = await getKv<T>(key);
      if (key === windowKey && !value && arrivals < 2) {
        if (++arrivals === 2) releaseBoth();
        await bothMissing;
      }
      return value;
    });
    const claimSpy = vi.spyOn(repo, 'claimKv').mockImplementation(async (key, value) => {
      if (key !== windowKey) return claimKv(key, value);
      const isChosen = ((value as { since: number }).since === floor) === (winner === 'earlier');
      if (!isChosen) await chosen;
      const claimed = await claimKv(key, value);
      if (isChosen) releaseOther();
      return claimed;
    });
    try {
      const runs = await Promise.all([read(now), read(now + minute)]);
      expect(runs.some(r => r.error?.includes('404'))).toBe(true);
      expect(await repo.listOrders()).toHaveLength(0);
      if (winner === 'earlier') {
        expect(await getKv(paymentKey)).toBeNull();
      } else {
        expect(await repo.listDocs('clover_native_initial_gaps', { keys: [paymentKey] }))
          .toEqual([expect.objectContaining({ data: { since: floor, until: floor + minute } })]);
      }
    } finally { getSpy.mockRestore(); claimSpy.mockRestore(); }
    fail = undefined;
    expect((await read(now + 6 * minute)).posOrderIds).toEqual(['old-order']);
    expect((await read(now + 8 * minute)).imported).toBe(0);
    expect(await repo.listOrders()).toHaveLength(1);
    expect(await repo.listDocs('clover_native_initial_gaps', { keys: [paymentKey] })).toEqual([]);
  });

  it('imports a single receipt when two payment readers overlap', async () => {
    await read(now);
    pay();
    const runs = await Promise.all([read(now + 2 * minute), read(now + 3 * minute)]);
    expect(runs.map(r => r.imported).sort()).toEqual([0, 1]);
    expect(await getRepo().listOrders()).toHaveLength(1);
    expect(calls.every(call => call.method === 'GET')).toBe(true);
  });
});
