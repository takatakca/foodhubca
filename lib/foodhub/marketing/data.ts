// Loads the marketable audience: customers of OUR direct channel only. Delivery-platform orders (Uber Eats, DoorDash,
// Skip, TGTG) are never read here: those customers belong to the platform. Read-only; nothing is sent.
import { COUNTED_DIRECT, normalizePhone } from '../customer-insights';
import { DIRECT_ORDERS } from '../delivery/store';
import type { DirectOrder } from '../delivery/types';
import { getRepo } from '../repo';
import { listCustomers } from '../customers/store';
import type { CountedOrder, MarketableCustomer } from './lifecycle';

export async function loadMarketableCustomers(opts: { sinceDays?: number; now?: number } = {}): Promise<{ customers: MarketableCustomer[]; ordersByCustomer: Map<string, CountedOrder[]>; unmatchedOrders: number }> {
  const now = opts.now ?? Date.now();
  const since = new Date(now - (opts.sinceDays ?? 400) * 86400_000).toISOString();
  const [accounts, docs] = await Promise.all([listCustomers(), getRepo().listDocs<Partial<DirectOrder>>(DIRECT_ORDERS, { since, limit: 100_000 })]);
  const byId = new Map(accounts.map((c) => [c.id, c]));
  const byPhone = new Map<string, string>();
  for (const c of accounts) { const p = normalizePhone(c.phone); if (p) byPhone.set(p, c.id); }

  const ordersByCustomer = new Map<string, CountedOrder[]>();
  let unmatchedOrders = 0;
  for (const d of docs) {
    const o = d.data;
    if (!o || !COUNTED_DIRECT(o as Pick<DirectOrder, 'status'>)) continue;
    const at = Date.parse(o.placedAt ?? d.at ?? '');
    if (!Number.isFinite(at)) continue;
    const cid = (o.customer?.id && byId.has(o.customer.id) ? o.customer.id : null) ?? byPhone.get(normalizePhone(o.customer?.phone) ?? '') ?? null;
    if (!cid) { unmatchedOrders++; continue; } // a guest order has no account, hence no recorded consent
    const total = Number(o.total);
    (ordersByCustomer.get(cid) ?? ordersByCustomer.set(cid, []).get(cid)!).push({ at, total: Number.isFinite(total) ? total : 0 });
  }
  const customers: MarketableCustomer[] = accounts.map((c) => ({
    id: c.id, ...(c.phone ? { phone: c.phone } : {}), ...(c.email ? { email: c.email } : {}), lang: c.lang,
    marketingConsent: c.marketingConsent === true, orders: ordersByCustomer.get(c.id) ?? [],
  }));
  return { customers, ordersByCustomer, unmatchedOrders };
}
