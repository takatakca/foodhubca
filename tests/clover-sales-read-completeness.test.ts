import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloverSalesSince } from '../lib/foodhub/pos/clover';

const ORIGIN = 'https://clover-sales-fixture.invalid';
const MERCHANT = 'fixture-sales-merchant';
const SINCE = Date.parse('2026-12-13T05:00:00.000Z');
const payment = { id: 'fixture-payment', amount: 2500, taxAmount: 300, tipAmount: 100, result: 'SUCCESS' };
const refund = { amount: 500, payment: { id: payment.id } };

describe('Clover sales require complete payment and refund reads', () => {
  beforeEach(() => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
    vi.stubEnv('CLOVER_BASE_URL', ORIGIN);
    vi.stubEnv('CLOVER_MERCHANT_ID', MERCHANT);
    vi.stubEnv('CLOVER_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('CLOVER_MERCHANT_TOKENS', '{}');
    vi.stubGlobal('__foodhubMem', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function mockReads(reply: (resource: string, offset: number) => Response | Promise<Response>) {
    const requests: Array<{ resource: string; offset: number }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      expect(url.origin).toBe(ORIGIN);
      expect(init?.method ?? 'GET').toBe('GET');
      expect(url.pathname).toMatch(/^\/v3\/merchants\/fixture-sales-merchant\/(payments|refunds)$/);
      const resource = url.pathname.split('/').at(-1)!;
      const offset = Number(url.searchParams.get('offset'));
      requests.push({ resource, offset });
      return reply(resource, offset);
    }));
    return requests;
  }

  it.each([401, 403, 404, 503])('does not certify net sales after refund HTTP %i', async (status) => {
    const requests = mockReads((resource) => resource === 'payments'
      ? Response.json({ elements: [payment] })
      : Response.json({ error: 'synthetic provider refusal' }, { status }));
    expect(await cloverSalesSince(MERCHANT, SINCE)).toMatchObject({ ok: false, error: `Clover refunds HTTP ${status}` });
    expect(requests).toEqual([{ resource: 'payments', offset: 0 }, { resource: 'refunds', offset: 0 }]);
  });

  it.each(['payments', 'refunds'])('does not certify an invalid %s envelope', async (badResource) => {
    mockReads((resource) => resource === badResource
      ? Response.json({ elements: null })
      : Response.json({ elements: resource === 'payments' ? [payment] : [] }));
    expect(await cloverSalesSince(MERCHANT, SINCE)).toMatchObject({ ok: false, error: `Clover ${badResource} response incomplete` });
  });

  it('does not replace a later failed refund page with an empty or partial refund list', async () => {
    const requests = mockReads((resource, offset) => resource === 'payments'
      ? Response.json({ elements: [payment] })
      : offset === 0
        ? Response.json({ elements: Array.from({ length: 1000 }, () => refund) })
        : Response.json({}, { status: 403 }));
    expect(await cloverSalesSince(MERCHANT, SINCE)).toMatchObject({ ok: false, error: 'Clover refunds HTTP 403' });
    expect(requests).toEqual([{ resource: 'payments', offset: 0 }, { resource: 'refunds', offset: 0 }, { resource: 'refunds', offset: 1000 }]);
  });

  it('does not certify a full final page at the existing pagination budget', async () => {
    const requests = mockReads((resource) => Response.json({ elements: resource === 'payments'
      ? [payment]
      : Array.from({ length: 1000 }, () => refund) }));
    expect(await cloverSalesSince(MERCHANT, SINCE)).toMatchObject({ ok: false, error: 'Clover refunds pagination incomplete' });
    expect(requests.filter((r) => r.resource === 'refunds')).toHaveLength(20);
  });

  it('distinguishes a verified empty refund list from an outage and restores totals only after a fresh successful read', async () => {
    let refundStatus = 403;
    let refundRows: typeof refund[] = [];
    mockReads((resource) => resource === 'payments'
      ? Response.json({ elements: [payment] })
      : Response.json({ elements: refundRows }, { status: refundStatus }));
    expect((await cloverSalesSince(MERCHANT, SINCE)).ok).toBe(false);
    refundStatus = 200;
    expect(await cloverSalesSince(MERCHANT, SINCE)).toMatchObject({ ok: true, gross: 25, refunds: 0, net: 25, payments: 1 });
    refundRows = [refund];
    expect(await cloverSalesSince(MERCHANT, SINCE)).toMatchObject({ ok: true, gross: 25, refunds: 5, net: 20, payments: 1 });
  });
});
