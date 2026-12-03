// Platform orders that reach Clover through Clover's OWN integrations (Clover ↔ DoorDash, Clover ↔ Uber Eats…).
//
// When a delivery platform is linked to Clover directly (Clover → Online ordering → Partners), the platform's
// orders are created in Clover by that integration — Food Hub never receives them by webhook. Food Hub reads them
// from Clover so they still show up in the Command Center, the order history, analytics, payout checks and
// reports, and so they are never counted as in-store sales.
//
// These orders are READ-ONLY in Food Hub ("via Clover"): Clover's integration already accepted, printed and paid
// them, so Food Hub never accepts, rejects, cancels, re-sends to Clover or records a payment for them. The kitchen
// can still move them to Ready / Completed on its own screen (local only — nothing is sent anywhere).
//
// How an order is recognised: its order type, a payment tender, its title or its note names the platform
// ("DoorDash", "Uber Eats", "SkipTheDishes", "Too Good To Go"). Orders Food Hub created itself (known Clover order
// ids) are always skipped, and an order is read only once it is 2 minutes old so Food Hub's own new orders have
// time to be saved first. Turn it off with FOODHUB_CLOVER_PLATFORM_ORDERS=off.
import { logActivity } from '../activity';
import { CHANNEL_LABELS, CHANNEL_MARKETPLACE, fromCents, nowIso } from '../config';
import { scanCloverNativeWindow } from './clover-native-window';
import { isCloverOperatorTestOrder } from './clover-test-markers';
import { cloverFetch } from './clover-http';
import { getRepo } from '../repo';
import { screenEntryStoreRef } from '../screen-entry-id';
import type { ChannelKey, NormalizedOrder, OrderLine, StoredOrder } from '../types';
import { cloverBaseUrl, cloverToken } from './clover';
import { isPlatformTender, platformFromLabel } from './platform-labels';
import { cloverOrderTitle, normName, normalizeCloverOrderTitle } from './clover-order';
import { recordLastOrder } from '../order-retry';
import { mevOnOrderChange } from '../mev/hooks';

const SINCE_KEY = (mid: string) => `clover_platform_orders_since:${mid}`;
const MIN_AGE_MS = 2 * 60_000;
const FIRST_LOOKBACK_MS = 24 * 3600_000;
const PAYMENT_SINCE_KEY = (mid: string) => `clover_platform_payments_since:${mid}`;

export function cloverPlatformOrdersEnabled() {
  return process.env.FOODHUB_CLOVER_PLATFORM_ORDERS !== 'off';
}

export { isPlatformTender, platformFromLabel };

async function cloverGet(mid: string, token: string, path: string, qs: Record<string, string> | URLSearchParams = {}): Promise<any> {
  const q = new URLSearchParams(qs);
  const res = await cloverFetch(`${cloverBaseUrl()}/v3/merchants/${encodeURIComponent(mid)}/${path}${q.toString() ? `?${q}` : ''}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Clover ${path} HTTP ${res.status}`);
  return res.json();
}

type Labels = ReadonlyMap<string, string> | null;

function usableLabel(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function referencedLabel(ref: { id?: string; label?: unknown } | undefined, labels: Labels) {
  return usableLabel(ref?.label) ?? labels?.get(ref?.id ?? '');
}

async function labelMap(mid: string, token: string, path: 'order_types' | 'tenders'): Promise<Labels> {
  const labels = new Map<string, string>();
  for (let offset = 0; offset < 2000; offset += 200) {
    const json = await cloverGet(mid, token, path, { limit: '200', offset: String(offset) }).catch(() => null);
    const rows = json?.elements;
    if (!Array.isArray(rows) || rows.length > 200) return null;
    for (const ref of rows) {
      if (typeof ref?.id !== 'string' || !ref.id || labels.has(ref.id)) return null;
      labels.set(ref.id, usableLabel(ref.label) ?? usableLabel(ref.labelKey) ?? '');
    }
    if (rows.length < 200) return labels;
  }
  return null;
}

function unreadableLabel(ref: any, labels: Labels) {
  return ref?.id && !referencedLabel(ref, labels);
}

/** Platform of a Clover order: order type first, then payment tenders, then title and note. */
export function detectPlatform(order: any, orderTypes: Labels, tenders: Labels): ChannelKey | null {
  const typeLabel = referencedLabel(order?.orderType, orderTypes);
  const payments: any[] = order?.payments?.elements ?? [];
  const tenderLabels = payments.map((p) => referencedLabel(p?.tender, tenders));
  for (const label of [typeLabel, ...tenderLabels]) {
    const ch = platformFromLabel(label);
    if (ch) return ch;
  }
  for (const text of [order?.title, order?.note]) {
    const ch = platformFromLabel(text, true);
    if (ch) return ch;
  }
  return null;
}

// Clover truncates nested payments after 100. The order-scoped collection has its own pagination.
async function readFullOrderPayments(mid: string, token: string, orderId: string, expanded: any[], now: number) {
  const limit = 1000;
  const orderPath = '/v3/merchants/' + encodeURIComponent(mid) + '/orders/' + encodeURIComponent(orderId);
  const payments = new Map<string, any>();
  let anchor: string | undefined;
  for (;;) {
    const response = await cloverGet(mid, token, 'orders/' + encodeURIComponent(orderId) + '/payments', {
      expand: 'order,tender', filter: 'createdTime<=' + now, limit: String(limit),
      offset: String(Math.max(0, payments.size - 1)),
    });
    const rows = response?.elements;
    if (!Array.isArray(rows) || rows.length > limit || (anchor && rows[0]?.id !== anchor)) {
      throw new Error('Incomplete Clover order payments page');
    }
    for (const row of anchor ? rows.slice(1) : rows) {
      if (typeof row?.id !== 'string' || !row.id || row.order?.id !== orderId || payments.has(row.id)
        || (row.order.href && !new URL(row.order.href, cloverBaseUrl()).pathname.endsWith(orderPath))) {
        throw new Error('Inconsistent Clover order payments page');
      }
      payments.set(row.id, row);
    }
    if (rows.length < limit) break;
    anchor = rows[rows.length - 1].id;
  }
  if (expanded.some(row => !payments.has(row?.id))) throw new Error('Expanded Clover payment disappeared during the read');
  return [...payments.values()];
}

function linesOf(order: any): OrderLine[] {
  const items: any[] = order?.lineItems?.elements ?? [];
  return items.filter((li) => !li?.refunded).map((li) => {
    const mods: any[] = li?.modifications?.elements ?? [];
    const modifiers = mods.map((m) => ({ externalId: m?.modifier?.id ? String(m.modifier.id) : undefined, name: String(m?.name ?? 'Option'), quantity: 1, unitPrice: fromCents(Number(m?.amount) || 0) }));
    // Clover quantities: one line item per unit; unitQty (thousandths) only for items sold by weight/quantity.
    const quantity = li?.unitQty ? Math.max(1, Math.round(Number(li.unitQty) / 1000)) : 1;
    const unitPrice = fromCents(Number(li?.price) || 0);
    const modTotal = modifiers.reduce((s, m) => s + m.unitPrice, 0);
    return {
      externalId: li?.id ? String(li.id) : undefined,
      posItemRef: li?.item?.id ? String(li.item.id) : undefined,
      name: String(li?.name ?? 'Item'),
      quantity,
      unitPrice,
      total: Math.round((unitPrice + modTotal) * quantity * 100) / 100,
      notes: li?.note ? String(li.note) : undefined,
      modifiers,
    };
  });
}

export interface CloverPlatformImport { merchantId: string; imported: number; skipped: number; posOrderIds: string[]; error?: string }

function nativeReceiptFor(order: StoredOrder, id: string, mid: string): boolean {
  const raw = order.raw as { cloverOrderId?: string; cloverMerchantId?: string } | null;
  if (order.viaPos !== 'clover' || order.posOrderId !== id || order.externalOrderId !== `clover-${id}` || raw?.cloverOrderId !== id) return false;
  // A legacy mapped store may have moved. Use only origins saved with the original receipt.
  const merchants = [raw.cloverMerchantId, order.timeline?.posMerchantId];
  if (order.channelStoreId?.startsWith('clover:')) merchants.push(order.channelStoreId.slice('clover:'.length));
  const saved = merchants.filter((value) => value != null);
  return saved.length > 0 && saved.every((value) => value === mid);
}

async function recordNativeReceipt(order: StoredOrder, id: string, isNew: boolean, brandNote = order.brandName ? '' : ' Brand not known.') {
  const repo = getRepo();
  // Older versions wrote events with random IDs. Keep those intact when restoring the last-order signal.
  const recorded = !isNew && (await repo.listEvents(order.id)).some((event) => event.type === 'via_clover' && event.detail?.cloverOrderId === id);
  if (!recorded) {
    const raw = order.raw as { cloverImportedAt?: string } | null;
    const importedAt = raw?.cloverImportedAt ?? (order.timeline?.seenBy === 'Clover' ? order.timeline.seenAt : undefined);
    const at = importedAt && Number.isFinite(Date.parse(importedAt)) ? importedAt : undefined;
    await repo.addEvent(order.id, 'via_clover', {
      message: `Received in Clover through Clover's own ${CHANNEL_LABELS[order.channel]} integration — Food Hub only follows it (nothing is sent to ${CHANNEL_LABELS[order.channel]} or Clover).${brandNote}`,
      cloverOrderId: id, cloverCreatedAt: order.placedAt, ...(at ? { cloverImportedAt: at } : { originalImportTimeUnknown: true }),
    }, { id: order.id, at });
  }
  await recordLastOrder(order.channel, order.placedAt);
  if (order.timeline?.cloverReceiptPendingFor) await repo.finishNativeReceipt(order);
}

/**
 * Reads the Clover orders created since the last run, keeps the ones a delivery platform created through Clover's
 * own integration, and records them in Food Hub (read-only, "via Clover"). Returns their Clover order ids so the
 * in-store sales never count them.
 */
export async function importCloverPlatformOrders(mid: string, opts: { now?: number; knownPosOrderIds?: Set<string> } = {}): Promise<CloverPlatformImport> {
  const out: CloverPlatformImport = { merchantId: mid, imported: 0, skipped: 0, posOrderIds: [] };
  if (!cloverPlatformOrdersEnabled()) return out;
  const token = await cloverToken(mid);
  if (!token) return { ...out, error: `No Clover API token for merchant ${mid}` };
  const repo = getRepo();
  const now = opts.now ?? Date.now();
  const until = now - MIN_AGE_MS;
  const since = (await repo.getKv<number>(SINCE_KEY(mid))) ?? now - FIRST_LOOKBACK_MS;

  // Match our full scoped screen title when the Clover ID was lost. Older orders still use platform and visible code.
  const recent = await repo.listOrders({ since: new Date(since - 3 * 24 * 3600_000).toISOString(), limit: 5000 });
  const known = opts.knownPosOrderIds ?? new Set(recent.map((o) => o.posOrderId).filter(Boolean) as string[]);
  const ownScreenTitles = new Set<string>();
  const ownOrderCodes = new Set<string>();
  for (const order of recent) {
    if (order.viaPos) continue;
    if (order.viaHub === 'screen' && screenEntryStoreRef(order.externalOrderId)) {
      ownScreenTitles.add(normalizeCloverOrderTitle(cloverOrderTitle(order)));
    } else {
      ownOrderCodes.add(`${order.channel}|${(order.displayId || order.externalOrderId.slice(0, 8)).toLowerCase()}`);
    }
  }
  try {
    const errors: string[] = [];
    // The old reader can advance either provider cursor during a rollback. Finish receipts from the same
    // atomic order row even when the provider no longer returns the sale in the current window.
    const pending = await repo.listOrders({ pendingCloverReceiptFor: mid, limit: 100 });
    for (const order of pending) {
      const raw = order.raw as { cloverMerchantId?: string; cloverCreatedTime?: number } | null;
      if (!order.posOrderId || raw?.cloverMerchantId !== mid || !nativeReceiptFor(order, order.posOrderId, mid) || raw.cloverCreatedTime !== Date.parse(order.placedAt)) {
        errors.push('A pending native Clover receipt has an inconsistent stored identity');
        continue;
      }
      try { await recordNativeReceipt(order, order.posOrderId, false); }
      catch (err) { errors.push(err instanceof Error ? err.message : String(err)); }
    }
    const [orderTypes, tenders] = await Promise.all([labelMap(mid, token, 'order_types'), labelMap(mid, token, 'tenders')]);
    const stores = await repo.listStores();
    const def = process.env.CLOVER_MERCHANT_ID;
    const storesHere = stores.filter((s) => (s.cloverMerchantId || def) === mid);
    // One Clover merchant can serve several kitchens and many brands: a location is only assumed when it is the only one.
    const onlyLocation = (list: typeof storesHere) => { const locs = [...new Set(list.map((s) => s.locationCode))]; return locs.length === 1 ? locs[0] : undefined; };
    const fallbackLocation = onlyLocation(storesHere);

    const readOrders = async (path: string, query: URLSearchParams) => {
      query.set('expand', 'lineItems,lineItems.modifications,payments,orderType,customers');
      try { return await cloverGet(mid, token, path, query); }
      catch (err) {
        if (!(err instanceof Error) || !err.message.endsWith(' HTTP 400')) throw err;
        query.set('expand', 'lineItems,payments,orderType');
        return cloverGet(mid, token, path, query);
      }
    };
    const completePayments = async (co: any) => {
      if (co.payments?.elements?.length !== 100) return co;
      const elements = await readFullOrderPayments(mid, token, co.id, co.payments.elements, now);
      return { ...co, payments: { elements } };
    };
    const importOrder = async (co: any, fromPayment?: ChannelKey, stored?: StoredOrder) => {
      const id = co.id;
      if (isCloverOperatorTestOrder(co)) return;
      if (!stored && known.has(id)) {
        const matches = await repo.listOrders({ posOrderId: id, limit: 2 });
        if (matches.length !== 1 || !nativeReceiptFor(matches[0], id, mid)) return;
        stored = matches[0];
      }
      const created = co.createdTime;
      if (!Number.isSafeInteger(created) || created <= 0) throw new Error('Invalid Clover order creation time');
      if (created > until) throw new Error('Clover order is still within the intake delay');
      // A visible platform tender can still be followed by taxes or tips outside the expansion.
      // The payment path already completed the list when it verified the link to this order.
      if (!fromPayment) {
        co = await completePayments(co);
        if (isCloverOperatorTestOrder(co)) return;
      }
      const payments: any[] = (co.payments?.elements ?? []).filter((p: any) => !p.voided && (!p.result || p.result === 'SUCCESS'));
      const channel = detectPlatform({ ...co, payments: { elements: payments } }, orderTypes, tenders) ?? fromPayment;
      if (fromPayment && channel !== fromPayment) throw new Error('Clover order and payment identify different platforms');
      if (!channel) {
        if (unreadableLabel(co.orderType, orderTypes) || payments.some((p: any) => unreadableLabel(p?.tender, tenders))) {
          throw new Error('Clover order classification requires an unavailable label catalog');
        }
        return;
      }
      if (stored) {
        if (stored.channel === channel && Date.parse(stored.placedAt) === created) {
          await recordNativeReceipt(stored, id, false);
        }
        return;
      }
      const titleId = String(co?.title ?? '').replace(/^[^#]*#\s*/, '').trim().toLowerCase();
      if (ownScreenTitles.has(normalizeCloverOrderTitle(co?.title)) || (titleId && ownOrderCodes.has(`${channel}|${titleId}`))) return;
      // The brand: the only store of that platform on this merchant, or the brand named in the Clover title / note.
      // Several candidates and no name → brand left unknown rather than guessed (never filed under the wrong brand).
      const candidates = storesHere.filter((s) => s.channel === channel);
      const text = normName(`${co?.title ?? ''} ${co?.note ?? ''}`);
      const named = candidates.filter((s) => normName(s.brandName) && text.includes(normName(s.brandName)));
      const store = candidates.length === 1 ? candidates[0] : named.length === 1 ? named[0] : undefined;
      const location = store?.locationCode ?? onlyLocation(named.length ? named : candidates) ?? fallbackLocation;
      const sum = (f: string) => fromCents(payments.reduce((s, p) => s + (Number(p?.[f]) || 0), 0));
      const lines = linesOf(co);
      const subtotal = Math.round(lines.reduce((s, l) => s + l.total, 0) * 100) / 100;
      const customer = co?.customers?.elements?.[0];
      const label = referencedLabel(co?.orderType, orderTypes) ?? '';
      const seenAt = nowIso();
      const n: NormalizedOrder & { locationCode?: string; createdAt?: string } = {
        channel,
        marketplace: CHANNEL_MARKETPLACE[channel],
        externalOrderId: `clover-${id}`,
        displayId: String(co?.title || id).replace(/^\s*(door\s*dash|uber\s*eats|skip\s*the\s*dishes|too\s*good\s*to\s*go)\s*#?\s*/i, '').slice(0, 40) || id.slice(0, 8),
        channelStoreId: store?.channelStoreId ?? `clover:${mid}`,
        brandName: store?.brandName,
        customerName: customer ? [customer.firstName, customer.lastName].filter(Boolean).join(' ') || undefined : undefined,
        fulfillment: /pick\s*up|emporter|takeout/i.test(label) ? 'pickup' : 'delivery',
        placedAt: new Date(created || now).toISOString(),
        currency: String(co?.currency || 'CAD'),
        subtotal,
        tax: sum('taxAmount'),
        deliveryFee: 0,
        tip: sum('tipAmount'),
        discount: 0,
        total: co?.total != null ? fromCents(Number(co.total)) : subtotal,
        notes: co?.note ? String(co.note).slice(0, 500) : undefined,
        lines,
        raw: { cloverOrderId: id, cloverMerchantId: mid, cloverCreatedTime: created, cloverImportedAt: seenAt, title: co?.title ?? null, orderType: label || null, state: co?.state ?? null, cloverOperatorTest: false },
        viaPos: 'clover',
        locationCode: location,
        createdAt: new Date(created || now).toISOString(),
      };
      const fresh = now - created < 90 * 60_000;
      const { order, isNew } = await repo.insertOrderIfNew(n, {
        status: fresh ? 'accepted' : 'completed', posOrderId: id,
        timeline: { cloverReceiptPendingFor: mid, acceptedAt: n.placedAt, acceptedBy: 'clover', seenAt, seenBy: 'Clover', ...(fresh ? {} : { completedAt: seenAt }) },
      });
      known.add(id);
      if (!isNew) out.skipped++;
      if (!nativeReceiptFor(order, id, mid) || Date.parse(order.placedAt) !== created) return;
      out.posOrderIds.push(id);
      const brandNote = store ? '' : ` Brand not known: ${candidates.length} ${CHANNEL_LABELS[channel]} stores use this Clover and the order does not name one.`;
      await recordNativeReceipt(order, id, isNew, isNew ? brandNote : undefined);
      if (!isNew) return;
      // Only for a kitchen whose invoices go through Takatak MEV (sevOfRecord qcmev); the Clover MEV app otherwise.
      await mevOnOrderChange(order);
      out.imported++;
    };
    try {
      await scanCloverNativeWindow({ key: SINCE_KEY(mid), field: 'createdTime', start: since, end: until,
        read: (q) => readOrders('orders', q), visit: (row) => importOrder(row) });
    } catch (err) { errors.push(err instanceof Error ? err.message : String(err)); }

    // A payment can acquire a platform tender after the original order was scanned. The order's own
    // modifiedTime need not change. Read the payment feed independently of Orders permission/progress.
    try {
      await scanCloverNativeWindow({ key: PAYMENT_SINCE_KEY(mid), field: 'modifiedTime',
        start: Math.min(since, now - FIRST_LOOKBACK_MS), end: now,
        read: (q) => { q.set('expand', 'order,tender'); return cloverGet(mid, token, 'payments', q); },
        visit: async (payment) => {
          if (payment.voided || payment.result !== 'SUCCESS') return;
          const label = referencedLabel(payment.tender, tenders);
          if (!label) throw new Error('Successful Clover payment is missing its tender label');
          const channel = platformFromLabel(label);
          if (!channel) return;
          const id = payment.order?.id;
          if (typeof id !== 'string' || !id) throw new Error('Platform payment is missing its Clover order');
          // An old direct order is outside the recent orders cache but its Clover ID still belongs to Food Hub.
          const existing = await repo.listOrders({ posOrderId: id, limit: 2 });
          const stored = existing[0];
          if ((known.has(id) || stored) && (existing.length !== 1 || stored.channel !== channel || !nativeReceiptFor(stored, id, mid))) return;
          let detail = await readOrders('orders/' + encodeURIComponent(id), new URLSearchParams());
          if (detail?.id !== id || !Array.isArray(detail.payments?.elements)) throw new Error('Incomplete Clover order for platform payment');
          if (detail.deletedTime || /^(voided|cancelled|canceled|refunded)$/i.test(String(detail.state)) || detail.paymentState === 'REFUNDED') return;
          if (isCloverOperatorTestOrder(detail)) return;
          detail = await completePayments(detail);
          const linked = detail.payments.elements.find((p: any) => p?.id === payment.id);
          if (!linked) throw new Error('Clover order does not yet show the platform payment');
          if (linked.voided || (linked.result && linked.result !== 'SUCCESS')) return;
          if ((linked.tender?.id && payment.tender?.id && linked.tender.id !== payment.tender.id)
            || (linked.tender?.label && platformFromLabel(linked.tender.label) !== channel)) throw new Error('Clover payment tender changed during the read');
          await importOrder(detail, channel, stored);
        } });
    } catch (err) { errors.push(err instanceof Error ? err.message : String(err)); }
    if (errors.length) out.error = errors.join(' / ');
    if (out.imported) {
      await logActivity({ actor: 'Clover', source: 'platform', kind: 'order', action: 'clover_platform_orders', status: 'info',
        summary: `${out.imported} delivery order(s) received through Clover's own platform integration (merchant ${mid}) added to Food Hub — read-only.` });
    }
    return out;
  } catch (error) {
    return { ...out, error: error instanceof Error ? error.message : String(error) };
  }
}
