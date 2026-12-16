// Lifecycle marketing: segments, campaign plan (welcome / win-back / VIP / seasonal), consent + frequency rules, revenue
// per campaign, and the audience loader (direct channel only). All data invented (555-01xx, example.com).
import { beforeEach, describe, expect, it } from 'vitest';
import { DIRECT_ORDERS } from '../lib/foodhub/delivery/store';
import { saveCustomer } from '../lib/foodhub/customers/store';
import type { MasterCustomer } from '../lib/foodhub/customers/types';
import { loadMarketableCustomers } from '../lib/foodhub/marketing/data';
import { DEFAULT_LIFECYCLE_CONFIG, campaignRevenue, localHour, nextSmsSlot, planLifecycle, segmentOf, segmentSummary, type MarketableCustomer, type SendRecord } from '../lib/foodhub/marketing/lifecycle';
import { getRepo } from '../lib/foodhub/repo';

const DAY = 86400_000;
const NOW = Date.parse('2026-12-05T17:00:00.000Z'); // 12:00 in Montréal: inside SMS hours
const ago = (days: number) => NOW - days * DAY;
const cfg = { ...DEFAULT_LIFECYCLE_CONFIG };

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  process.env.FOODHUB_TIMEZONE = 'America/Toronto';
  (globalThis as any).__foodhubMem = undefined;
});

const cust = (id: string, orderDaysAgo: number[], o: Partial<MarketableCustomer> = {}): MarketableCustomer => ({
  id, phone: '+15145550101', lang: 'fr', marketingConsent: true, orders: orderDaysAgo.map((d) => ({ at: ago(d), total: 30 })), ...o,
});

describe('segments', () => {
  it('classifies by order history', () => {
    expect(segmentOf(cust('a', []), NOW)).toBeNull();
    expect(segmentOf(cust('a', [2]), NOW)).toBe('new');
    expect(segmentOf(cust('a', [2, 20]), NOW)).toBe('active');
    expect(segmentOf(cust('a', [30, 60]), NOW)).toBe('at_risk');
    expect(segmentOf(cust('a', [60]), NOW)).toBe('lapsed');
    expect(segmentOf(cust('a', [200]), NOW)).toBe('lost');
    expect(segmentOf(cust('a', [1, 5, 9, 14, 20]), NOW)).toBe('vip'); // 5 orders
    expect(segmentOf({ orders: [{ at: ago(3), total: 160 }, { at: ago(40), total: 10 }] }, NOW)).toBe('vip'); // spend
  });
  it('ignores future-dated orders and counts every customer in the summary', () => {
    expect(segmentOf({ orders: [{ at: NOW + DAY, total: 20 }] }, NOW)).toBeNull();
    const s = segmentSummary([cust('a', []), cust('b', [2]), cust('c', [60])], NOW);
    expect(s).toMatchObject({ never_ordered: 1, new: 1, lapsed: 1 });
  });
});

describe('plan', () => {
  it('welcome: one fresh first order, e-mail preferred', () => {
    const { planned } = planLifecycle([cust('a', [1], { email: 'a@example.com' })], [], NOW);
    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ kind: 'welcome', campaignKey: 'welcome', channel: 'email', notBefore: new Date(NOW).toISOString() });
  });
  it('win-back for 45-120 days, nothing for a customer already lost', () => {
    const { planned } = planLifecycle([cust('lapsed', [60, 90]), cust('lost', [200])], [], NOW);
    expect(planned.map((p) => [p.customerId, p.kind])).toEqual([['lapsed', 'win_back']]);
  });
  it('VIP', () => {
    expect(planLifecycle([cust('v', [1, 5, 9, 14, 20, 30])], [], NOW).planned[0]).toMatchObject({ kind: 'vip', segment: 'vip' });
  });
  it('seasonal inside its window only, once per window id', () => {
    const season = { ...cfg, seasonal: [{ id: 'holiday-2026', from: '2026-12-01', to: '2026-12-24' }] };
    const c = cust('s', [10, 25]);
    expect(planLifecycle([c], [], NOW, season).planned[0]).toMatchObject({ kind: 'seasonal', campaignKey: 'seasonal:holiday-2026' });
    expect(planLifecycle([c], [], NOW, cfg).planned).toHaveLength(0); // no window configured
    const after = Date.parse('2027-01-10T17:00:00.000Z');
    expect(planLifecycle([{ ...cust('s', []), orders: [{ at: after - 10 * DAY, total: 30 }, { at: after - 25 * DAY, total: 30 }] }], [], after, season).planned).toHaveLength(0);
    const sent: SendRecord[] = [{ customerId: 's', kind: 'seasonal', campaignKey: 'seasonal:holiday-2026', at: ago(20) }];
    expect(planLifecycle([c], sent, NOW, season).skipped).toEqual([{ customerId: 's', reason: 'cooldown' }]);
  });
  it('priority: welcome beats VIP beats win-back; one message per customer', () => {
    const season = { ...cfg, seasonal: [{ id: 'w', from: '2026-12-01', to: '2026-12-24' }] };
    const { planned } = planLifecycle([cust('a', [1]), cust('b', [1, 5, 9, 14, 20])], [], NOW, season);
    expect(planned.map((p) => p.kind).sort()).toEqual(['vip', 'welcome']);
    expect(new Set(planned.map((p) => p.customerId)).size).toBe(planned.length);
  });
});

describe('consent and limits', () => {
  it('no consent is never planned, whatever the segment', () => {
    const { planned, skipped } = planLifecycle([cust('a', [1], { marketingConsent: false })], [], NOW);
    expect(planned).toHaveLength(0);
    expect(skipped).toEqual([{ customerId: 'a', reason: 'no_consent' }]);
  });
  it('an anonymised customer (no phone, no e-mail) has no contact', () => {
    const { skipped } = planLifecycle([cust('a', [1], { phone: undefined })], [], NOW);
    expect(skipped).toEqual([{ customerId: 'a', reason: 'no_contact' }]);
  });
  it('frequency cap: any message within 7 days blocks; 8 days ago does not', () => {
    const c = cust('a', [60]);
    const recent: SendRecord[] = [{ customerId: 'a', kind: 'vip', campaignKey: 'vip', at: ago(6) }];
    expect(planLifecycle([c], recent, NOW).skipped).toEqual([{ customerId: 'a', reason: 'frequency_cap' }]);
    expect(planLifecycle([c], [{ ...recent[0], at: ago(8) }], NOW).planned).toHaveLength(1);
  });
  it('cooldown: the same kind is not repeated inside its cooldown, welcome is once ever', () => {
    const c = cust('a', [60]);
    expect(planLifecycle([c], [{ customerId: 'a', kind: 'win_back', campaignKey: 'win_back', at: ago(30) }], NOW).skipped).toEqual([{ customerId: 'a', reason: 'cooldown' }]);
    expect(planLifecycle([c], [{ customerId: 'a', kind: 'win_back', campaignKey: 'win_back', at: ago(61) }], NOW).planned).toHaveLength(1);
    expect(planLifecycle([cust('w', [1])], [{ customerId: 'w', kind: 'welcome', campaignKey: 'welcome', at: ago(20) }], NOW).skipped).toEqual([{ customerId: 'w', reason: 'cooldown' }]);
  });
  it('SMS waits for the morning; e-mail does not', () => {
    const night = Date.parse('2026-12-06T04:00:00.000Z'); // 23:00 Montréal
    const sms = planLifecycle([cust('a', [1])], [], night).planned[0];
    expect(sms.channel).toBe('sms');
    expect(localHour(Date.parse(sms.notBefore))).toBe(9);
    expect(Date.parse(sms.notBefore)).toBeGreaterThan(night);
    const mail = planLifecycle([cust('a', [1], { email: 'a@example.com' })], [], night).planned[0];
    expect(mail.notBefore).toBe(new Date(night).toISOString());
    expect(nextSmsSlot(NOW, [9, 21])).toBe(NOW);
  });
});

describe('revenue per campaign', () => {
  it('credits an order to the latest send before it, within 7 days, once', () => {
    const sends: SendRecord[] = [
      { customerId: 'a', kind: 'win_back', campaignKey: 'win_back', at: ago(20) },
      { customerId: 'a', kind: 'vip', campaignKey: 'vip', at: ago(10) },
      { customerId: 'b', kind: 'win_back', campaignKey: 'win_back', at: ago(10) },
      { customerId: 'c', kind: 'win_back', campaignKey: 'win_back', at: ago(10) },
    ];
    const orders = new Map([
      ['a', [{ at: ago(8), total: 40 }, { at: ago(25), total: 99 }]], // 25d ago: before any send; 8d ago: vip (latest send)
      ['b', [{ at: ago(1), total: 50 }]], // 9 days after the send: outside the window
      ['c', [{ at: ago(9), total: 20 }]],
    ]);
    const rows = campaignRevenue(sends, orders);
    expect(rows.find((r) => r.campaignKey === 'vip')).toMatchObject({ sends: 1, orders: 1, revenue: 40, convertedCustomers: 1, conversionPct: 100 });
    expect(rows.find((r) => r.campaignKey === 'win_back')).toMatchObject({ sends: 3, orders: 1, revenue: 20, convertedCustomers: 1, conversionPct: 33.33, revenuePerSend: 6.67 });
  });
});

describe('audience loader', () => {
  const account = (id: string, o: Partial<MasterCustomer> = {}): MasterCustomer => ({
    id, phone: '+15145550111', tenants: ['pppmtl'], lang: 'fr', marketingConsent: true, createdAt: new Date(ago(100)).toISOString(), verifiedAt: new Date(ago(1)).toISOString(), tokenVersion: 1, addresses: [], favourites: [], ...o,
  });
  const orderDoc = (id: string, o: Record<string, unknown>) => getRepo().putDocs(DIRECT_ORDERS, [{ id, key: id, at: String(o.placedAt), data: { id, status: 'completed', total: 25, ...o } as any }]);

  it('joins direct orders to accounts by id or phone; guests and cancelled orders do not count; consent comes only from the account', async () => {
    await saveCustomer(account('cus_1'));
    await saveCustomer(account('cus_2', { phone: '+15145550122', marketingConsent: false }));
    await orderDoc('d1', { placedAt: new Date(ago(2)).toISOString(), customer: { id: 'cus_1' } });
    await orderDoc('d2', { placedAt: new Date(ago(40)).toISOString(), customer: { phone: '514-555-0111' } });
    await orderDoc('d3', { placedAt: new Date(ago(3)).toISOString(), customer: { phone: '+1 514 555 0122' } });
    await orderDoc('d4', { placedAt: new Date(ago(4)).toISOString(), customer: { phone: '5145559999' } }); // guest
    await orderDoc('d5', { placedAt: new Date(ago(5)).toISOString(), customer: { id: 'cus_1' }, status: 'cancelled' });
    await orderDoc('d6', { placedAt: new Date(ago(6)).toISOString(), customer: { id: 'cus_1' }, status: 'awaiting_payment' });
    const { customers, unmatchedOrders } = await loadMarketableCustomers({ now: NOW });
    expect(unmatchedOrders).toBe(1);
    expect(customers.find((c) => c.id === 'cus_1')!.orders).toHaveLength(2);
    expect(customers.find((c) => c.id === 'cus_2')).toMatchObject({ marketingConsent: false });
    const plan = planLifecycle(customers, [], NOW);
    expect(plan.planned.map((p) => p.customerId)).not.toContain('cus_2');
    expect(plan.skipped).toContainEqual({ customerId: 'cus_2', reason: 'no_consent' });
  });
});
