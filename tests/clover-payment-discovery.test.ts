import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRepo } from '../lib/foodhub/repo';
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
