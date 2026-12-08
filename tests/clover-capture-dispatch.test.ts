// Independent transport regressions: every Clover attempt belongs to the same async capture context.
// All HTTP is mocked. A policy hold is not a lost receipt, and a received receipt must not be discarded.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectOrder } from '../lib/foodhub/pos/clover';
import { cloverFetch } from '../lib/foodhub/pos/clover-http';
import { printKitchenTicket } from '../lib/foodhub/pos/clover-order';
import { ScreenCaptureBindingHold, withCloverDispatchGuard } from '../lib/foodhub/pos/clover-dispatch';
import type { StoredOrder } from '../lib/foodhub/types';

const MID = 'CAPTURE_TEST_MERCHANT';
const BASE = 'https://clover.capture.test';
const CREATE = `${BASE}/v3/merchants/${MID}/atomic_order/orders`;
const PRINT = `${BASE}/v3/merchants/${MID}/print_event`;
const fetchMock = vi.fn<typeof fetch>();

function latch() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = () => done(); });
  return { promise, resolve };
}

function order(): StoredOrder {
  const at = '2026-12-08T00:00:00.000Z';
  return {
    id: 'capture-transport-fixture', channel: 'doordash', marketplace: 'doordash',
    externalOrderId: 'screen-0123456789abcdef01234567:CAP123', displayId: 'CAP123',
    channelStoreId: 'capture-test-store', brandName: 'Transport fixture', locationCode: 'TEST_KITCHEN',
    status: 'new', fulfillment: 'delivery', currency: 'CAD', placedAt: at, createdAt: at, updatedAt: at,
    subtotal: 10, tax: 1.5, deliveryFee: 0, tip: 0, discount: 0, total: 11.5,
    lines: [{ name: 'Fixture meal', quantity: 1, unitPrice: 10, total: 10, modifiers: [] }],
    viaHub: 'screen', raw: { source: 'screen_capture', code: 'CAP123' },
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(Response.json({ id: 'CLOVER_RECEIPT', total: 1150 }));
  vi.stubGlobal('fetch', fetchMock);
  for (const [name, value] of Object.entries({
    FOODHUB_FORCE_MEMORY: 'true', FOODHUB_RETRY_TIMER: 'off', FOODHUB_CLOVER_RETRY_MS: '0',
    FOODHUB_POS_INJECTION: 'on', CLOVER_BASE_URL: BASE, CLOVER_MERCHANT_ID: MID,
    CLOVER_ACCESS_TOKEN: 'capture-transport-test-token', CLOVER_MERCHANT_TOKENS: '{}',
    CLOVER_PRINT_DEVICES: '{}', CLOVER_PRINT_DEVICE_ID: '',
  })) vi.stubEnv(name, value);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('capture guard at the actual Clover attempt', () => {
  it('waits for the async guard before issuing any HTTP request', async () => {
    const entered = latch();
    const finishCheck = latch();
    const hold = new ScreenCaptureBindingHold();
    const request = withCloverDispatchGuard(async () => {
      entered.resolve();
      await finishCheck.promise;
      throw hold;
    }, () => cloverFetch(CREATE, { method: 'POST', body: '{}' }));
    const rejected = expect(request).rejects.toBe(hold);

    await entered.promise;
    expect(fetchMock).not.toHaveBeenCalled();
    finishCheck.resolve();
    await rejected;
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not emit a first attempt whose context is already held', async () => {
    const hold = new ScreenCaptureBindingHold();
    await expect(withCloverDispatchGuard(async () => { throw hold; },
      () => cloverFetch(CREATE, { method: 'POST', body: '{}' }))).rejects.toBe(hold);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps authorized 429 retries and checks the context for each attempt', async () => {
    const checked: Array<{ url: string; method: string }> = [];
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(Response.json({ id: 'RETRIED_RECEIPT' }));

    const response = await withCloverDispatchGuard(async (dispatch) => { checked.push(dispatch); },
      () => cloverFetch(CREATE, { method: 'POST', body: '{}' }));

    expect(await response.json()).toEqual({ id: 'RETRIED_RECEIPT' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(checked).toEqual(Array.from({ length: 3 }, () => ({ url: CREATE, method: 'POST' })));
  });

  it('stops a retry when the assignment changes after the first 429', async () => {
    let current = true;
    let checks = 0;
    const hold = new ScreenCaptureBindingHold();
    fetchMock.mockImplementationOnce(async () => {
      current = false;
      return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
    });

    await expect(withCloverDispatchGuard(async () => {
      checks++;
      if (!current) throw hold;
    }, () => cloverFetch(CREATE, { method: 'POST', body: '{}' }))).rejects.toBe(hold);

    expect(checks).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('independent async capture contexts', () => {
  it('lets a valid concurrent capture finish while another capture is held', async () => {
    const aEntered = latch();
    const aContinue = latch();
    const aHold = new ScreenCaptureBindingHold('Capture A was reassigned.');
    const seenA: string[] = [];
    const seenB: string[] = [];
    const aUrl = `${BASE}/v3/merchants/CAPTURE_A/atomic_order/orders`;
    const bUrl = `${BASE}/v3/merchants/CAPTURE_B/atomic_order/orders`;
    const requestA = withCloverDispatchGuard(async ({ url }) => {
      seenA.push(url);
      aEntered.resolve();
      await aContinue.promise;
      throw aHold;
    }, () => cloverFetch(aUrl, { method: 'POST' }));
    const rejectedA = expect(requestA).rejects.toBe(aHold);

    await aEntered.promise;
    const responseB = await withCloverDispatchGuard(async ({ url }) => { seenB.push(url); },
      () => cloverFetch(bUrl, { method: 'POST' }));
    expect(responseB.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(bUrl);

    aContinue.resolve();
    await rejectedA;
    expect(seenA).toEqual([aUrl]);
    expect(seenB).toEqual([bUrl]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('restores the parent guard after a nested context and leaves no guard outside it', async () => {
    const seen: string[] = [];
    const hold = new ScreenCaptureBindingHold();
    await withCloverDispatchGuard(async () => { seen.push('parent'); }, async () => {
      await cloverFetch(CREATE, { method: 'POST' });
      await expect(withCloverDispatchGuard(async () => { seen.push('child'); throw hold; },
        () => cloverFetch(PRINT, { method: 'POST' }))).rejects.toBe(hold);
      await cloverFetch(CREATE, { method: 'POST' });
    });
    await cloverFetch(PRINT, { method: 'POST' });

    expect(seen).toEqual(['parent', 'child', 'parent']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('Clover receipts and policy holds stay distinct', () => {
  it('propagates a pre-dispatch hold from injectOrder without inventing an uncertain creation', async () => {
    const hold = new ScreenCaptureBindingHold();
    await expect(withCloverDispatchGuard(async () => { throw hold; },
      () => injectOrder(order(), MID))).rejects.toBe(hold);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps a genuine lost network response uncertain', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Fixture response lost after dispatch'));
    const result = await withCloverDispatchGuard(async () => {}, () => injectOrder(order(), MID));

    expect(result).toMatchObject({ ok: false, uncertain: true });
    if (!result.ok) expect(result.error).toContain('Fixture response lost after dispatch');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('propagates a print hold instead of an ordinary printer failure (dedicated device: %s)', async (dedicated) => {
    if (dedicated) vi.stubEnv('CLOVER_PRINT_DEVICES', JSON.stringify({ [`${MID}|TEST_KITCHEN`]: 'FIXTURE_PRINTER' }));
    const hold = new ScreenCaptureBindingHold();
    await expect(withCloverDispatchGuard(async () => { throw hold; },
      () => printKitchenTicket('ORIGINAL_RECEIPT', MID, 'TEST_KITCHEN'))).rejects.toBe(hold);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retains a confirmed creation after reassignment and blocks the next mutation', async () => {
    let current = true;
    const hold = new ScreenCaptureBindingHold();
    fetchMock.mockImplementationOnce(async () => {
      // The POST reached its original merchant. The assignment changes before its successful response returns.
      current = false;
      return Response.json({ id: 'ORIGINAL_RECEIPT', total: 1150 });
    });

    const receipt = await withCloverDispatchGuard(async () => {
      if (!current) throw hold;
    }, async () => {
      const created = await injectOrder(order(), MID);
      expect(created).toMatchObject({ ok: true, posOrderId: 'ORIGINAL_RECEIPT', merchantId: MID });
      await expect(printKitchenTicket('ORIGINAL_RECEIPT', MID, 'TEST_KITCHEN')).rejects.toBe(hold);
      return created;
    });

    expect(receipt).toMatchObject({ ok: true, posOrderId: 'ORIGINAL_RECEIPT', merchantId: MID });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe(CREATE);
  });
});
