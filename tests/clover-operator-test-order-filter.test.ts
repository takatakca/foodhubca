import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOVER_OPERATOR_TEST_NOTE } from '../lib/foodhub/pos/clover-test-markers';
import { getRepo } from '../lib/foodhub/repo';
import type { NormalizedOrder } from '../lib/foodhub/types';

type OrderRow = ReturnType<typeof orderRow>;

const fixture = vi.hoisted(() => ({ rows: [] as OrderRow[], pages: [] as URLSearchParams[] }));

vi.mock('../lib/supabase/server', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {
    hasSupabaseEnv: () => true,
    createServiceClient: () => createClient('https://supabase.example.test', 'fixture-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          const url = new URL(input instanceof Request ? input.url : input.toString());
          expect(url.pathname).toBe('/rest/v1/fh_orders');
          fixture.pages.push(url.searchParams);
          const offset = Number(url.searchParams.get('offset'));
          const limit = Number(url.searchParams.get('limit'));
          return Response.json(fixture.rows.slice(offset, offset + limit));
        },
      },
    }),
  };
});

function orderRow(id: string, ageSeconds: number, operatorTest = false) {
  const createdAt = new Date(Date.parse('2026-11-30T12:00:00Z') - ageSeconds * 1000).toISOString();
  const data: NormalizedOrder = {
    channel: 'uber_eats', marketplace: 'uber_eats', viaPos: 'clover', channelStoreId: 'fixture-store',
    externalOrderId: `clover-${id}`, displayId: 'TEST-123A', fulfillment: 'pickup', currency: 'CAD',
    placedAt: createdAt, subtotal: 12, total: 12, tax: 0, deliveryFee: 0, tip: 0, discount: 0, lines: [],
    notes: operatorTest ? CLOVER_OPERATOR_TEST_NOTE : 'Leave at the test kitchen sign.',
    raw: { title: 'Uber Eats #TEST-123A' },
  };
  return { id, status: 'accepted', location_code: 'FIXTURE', created_at: createdAt, updated_at: createdAt, data };
}

afterEach(() => {
  fixture.rows = [];
  fixture.pages = [];
  vi.unstubAllEnvs();
});

describe('Clover operator check exclusion in the Supabase order list', () => {
  it('keeps the default history and fills an opted-in single-result page after a newer check', async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
    fixture.rows = [orderRow('operator-check', 0, true), orderRow('real-newer', 1), orderRow('real-older', 2)];
    const repo = getRepo();
    expect(repo.mode).toBe('supabase');
    expect((await repo.listOrders({ limit: 1 })).map((order) => order.id)).toEqual(['operator-check']);
    expect((await repo.listOrders({ limit: 1, excludeCloverOperatorTests: true })).map((order) => order.id)).toEqual(['real-newer']);
    expect(fixture.pages.map((query) => [query.get('offset'), query.get('limit')])).toEqual([['0', '1'], ['0', '1'], ['1', '1']]);
  });

  it('keeps ordering and filters on each page and stops after the short tail', async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
    fixture.rows = [orderRow('operator-check', 0, true), ...Array.from({ length: 1000 }, (_, index) => orderRow(`real-${index + 1}`, index + 1))];
    const orders = await getRepo().listOrders({
      limit: 1001, excludeCloverOperatorTests: true, statuses: ['accepted'], locationCodes: ['FIXTURE'],
      since: '2026-11-30T00:00:00Z', until: '2026-12-01T00:00:00Z',
    });
    expect(orders.map((order) => order.id)).toEqual(Array.from({ length: 1000 }, (_, index) => `real-${index + 1}`));
    expect(fixture.pages.map((query) => [query.get('offset'), query.get('limit')])).toEqual([['0', '1000'], ['1000', '2']]);
    for (const query of fixture.pages) {
      expect(query.get('order')).toBe('created_at.desc,id.asc');
      expect(query.get('status')).toBe('in.(accepted)');
      expect(query.get('location_code')).toBe('in.(FIXTURE)');
      expect(query.getAll('created_at')).toEqual(['gte.2026-11-30T00:00:00Z', 'lt.2026-12-01T00:00:00Z']);
    }
  });
});
