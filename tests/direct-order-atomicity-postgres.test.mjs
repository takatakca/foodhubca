import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { startRestProxy } from '../scripts/e2e/postgrest.mjs';
import { getRepo } from '../lib/foodhub/repo';
import { createDirectOrder, runDirectAction } from '../lib/foodhub/delivery/orders';
import { getDirectOrder, nextOrderNumber } from '../lib/foodhub/delivery/store';

afterEach(() => {
  vi.unstubAllEnvs();
});

it.skipIf(process.env.FOODHUB_DIRECT_ORDER_POSTGRES_E2E !== '1')(
  'uses real PostgreSQL CAS for direct-order numbers and incompatible state transitions',
  async () => {
    const target = new URL(process.env.FOODHUB_CRASH_POSTGREST_URL || '');
    expect(target.hostname).toBe('127.0.0.1');
    const serviceKey = process.env.FOODHUB_CRASH_SERVICE_KEY || '';
    expect(serviceKey).toBeTruthy();

    const proxy = await startRestProxy({ target: target.href, port: 0 });
    try {
      vi.stubEnv('SUPABASE_URL', proxy.url);
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', serviceKey);
      vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');
      vi.stubEnv('FOODHUB_POS_INJECTION', 'off');

      const repo = getRepo();
      expect(repo.mode).toBe('supabase');
      await repo.releaseKv('direct_order_seq').catch(() => undefined);
      await repo.setKv('catalog', {
        brands: [{ name: 'Synthetic Postgres', active: true }],
        locations: [{ code: 'NDG', name: 'Synthetic kitchen', address: '', active: true }],
      });

      const numbers = await Promise.all(Array.from({ length: 80 }, () => nextOrderNumber('manual')));
      expect(new Set(numbers).size).toBe(numbers.length);
      expect(numbers.map((n) => Number(n.slice(2))).sort((a, b) => a - b))
        .toEqual(Array.from({ length: 80 }, (_, i) => 1001 + i));

      const ref = `pg-cas-${randomUUID()}`;
      const order = await createDirectOrder({
        source: 'manual',
        sourceRef: ref,
        brandName: 'Synthetic Postgres',
        locationCode: 'NDG',
        customer: { name: 'Synthetic' },
        fulfillment: 'pickup',
        lines: [{ name: 'Item', quantity: 1, unitPrice: 10, total: 10, modifiers: [] }],
        payment: 'pay_at_pickup',
      }, { username: 'owner', name: 'Owner', source: 'dashboard' });

      const settled = await Promise.allSettled([
        runDirectAction(order.id, 'ready', { username: 'a', name: 'A', source: 'dashboard' }),
        runDirectAction(order.id, 'cancel', { username: 'b', name: 'B', source: 'dashboard' }),
      ]);
      expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(settled.filter((r) => r.status === 'rejected')).toHaveLength(1);
      const final = await getDirectOrder(order.id);
      expect(final).not.toBeNull();
      expect(['ready', 'cancelled']).toContain(final.status);
      const terminal = final.events.filter((e) => e.type === 'ready' || e.type === 'cancelled');
      expect(terminal).toHaveLength(1);
    } finally {
      await getRepo().releaseKv('direct_order_seq').catch(() => undefined);
      await proxy.close();
    }
  },
);
