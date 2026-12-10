// SkipTheDishes direct adapter — JET Connect (Just Eat Takeaway's POS integration API,
// formerly Flyt). Spec: https://uk.api.just-eat.io/docs/openapi.yaml  ("JET Connect" tags).
//
//  Inbound (JET → Food Hub), URLs you give your Skip / JET Connect contact:
//    Orders            POST /api/foodhub/webhooks/skip/orders      (signed: X-JET-Connect-Hash)
//    Cancellations     POST /api/foodhub/webhooks/skip/cancel
//    Temp offline      POST /api/foodhub/webhooks/skip/offline
//    Menu status       POST /api/foodhub/webhooks/skip/menu-status (callback_url on menu pushes)
//    Driver / failed   POST /api/foodhub/webhooks/skip/driver · …/skip/failed
//    Final picked      POST /api/foodhub/webhooks/skip/final         (order after out-of-stock changes)
//    Modification      POST /api/foodhub/webhooks/skip/modification  (success / failure of a modification)
//    Order times       POST /api/foodhub/webhooks/skip/order-time
//    Onboarding        POST /api/foodhub/webhooks/skip/onboarding    (signed: X-Webhook-Signature)
//  Outbound (Food Hub → JET), header X-Flyt-Api-Key:
//    POST /order/{id}/sent-to-pos-success | sent-to-pos-failed   (within 5 min of a 202)
//    POST /menus · POST /item-availability · PUT /restaurants/{ref}/online|offline
//    Everything else (modification GET / validation, service times, partner onboarding): skip-api.ts.
//  Delivery-as-a-Service (Skip couriers for our own orders): delivery/skip-daas.ts.
//  Coverage of the whole published specification: docs/SKIP_API_COVERAGE.md.
import crypto from 'node:crypto';
import { callApi, publicBaseUrl, result, safeEqual, stripSlash } from '../config';
import { toSkipMenu } from '../menu/translate';
import type { ChannelAdapter, NormalizedOrder, OrderLine, StoredOrder } from '../types';
import { blockedResult, buildReadiness } from './common';
import { localTimestamp } from '../time';
import { neverSent } from '../env-utils';

const KEY = 'skip' as const;

function base() { return stripSlash(process.env.SKIP_JET_BASE_URL || 'https://api.flytplatform.com'); }

function headers() {
  // x-jet-application is the optional "descriptor of client or internal application" every JET Connect operation accepts.
  return { 'X-Flyt-Api-Key': process.env.SKIP_JET_API_KEY || '', 'Content-Type': 'application/json', 'x-jet-application': 'takatak-foodhub' };
}

export function skipReadiness() { return readiness(); }

function readiness() {
  return buildReadiness(KEY, ['SKIP_JET_API_KEY', 'SKIP_WEBHOOK_HMAC_SECRET'], {
    note: 'Direct via JET Connect. Your Skip partnership manager issues the X-Flyt-Api-Key and links your restaurants to your store ids.',
    noteFr: 'Direct par JET Connect. Votre responsable de partenariat Skip fournit la clé X-Flyt-Api-Key et relie vos restaurants à vos identifiants de magasin.',
    extraWebhooks: [
      { label: 'Cancel order notification', path: '/api/foodhub/webhooks/skip/cancel' },
      { label: 'Restaurant temporarily offline notification', path: '/api/foodhub/webhooks/skip/offline' },
      { label: 'Menu status callback (automatic)', path: '/api/foodhub/webhooks/skip/menu-status' },
      { label: 'Driver status notification', path: '/api/foodhub/webhooks/skip/driver' },
      { label: 'Failed order for backup flow', path: '/api/foodhub/webhooks/skip/failed' },
      { label: 'Final picked order (only if your brand manager enables it)', path: '/api/foodhub/webhooks/skip/final' },
      { label: 'Order modification result callback', path: '/api/foodhub/webhooks/skip/modification' },
      { label: 'Order time updated notification', path: '/api/foodhub/webhooks/skip/order-time' },
      { label: 'Partner onboarding notification', path: '/api/foodhub/webhooks/skip/onboarding' },
    ],
    handoff: [
      { label: 'Webhook HMAC secret (X-JET-Connect-Hash)', envKey: 'SKIP_WEBHOOK_HMAC_SECRET' },
      { label: 'API key for notifications (Authorization header)', envKey: 'SKIP_WEBHOOK_API_KEY' },
      { label: 'Onboarding notification HMAC secret (X-Webhook-Signature)', envKey: 'SKIP_ONBOARDING_HMAC_SECRET' },
    ],
  });
}

/** One authenticated JET Connect call. Never throws; blocked (not faked) while the key or the live switch is missing. */
function send(method: string, path: string, body?: unknown, okStatus: 'done' | 'queued' = 'done') {
  const r = readiness();
  if (!r.canSend) return Promise.resolve(blockedResult(KEY, r));
  return callApi(KEY, `${base()}${path}`, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body) }, okStatus);
}
export { send as skipSend };

/** The manual status endpoints acknowledge a request with 202. No response body is needed to observe that receipt. */
export async function requestSkipStatus(store: Parameters<ChannelAdapter['setStoreOnline']>[0], online: boolean, untilMs: number | undefined, sendDeadline: number) {
  const config = readiness();
  if (!config.canSend) return blockedResult(KEY, config);
  const remaining = sendDeadline - Date.now();
  if (remaining <= 0) return result(KEY, 'blocked', 'The Skip request expired before it was sent.');
  try {
    const response = await fetch(`${base()}/restaurants/${encodeURIComponent(store.channelStoreId)}/${online ? 'online' : 'offline'}`, {
      method: 'PUT', headers: headers(), signal: AbortSignal.timeout(remaining),
      body: online ? undefined : JSON.stringify(untilMs ? { onlineAt: localTimestamp(untilMs) } : {}),
    });
    void response.body?.cancel().catch(() => undefined);
    return response.status === 202
      ? result(KEY, 'queued', 'Skip accepted the request for processing.', { httpStatus: response.status })
      : result(KEY, 'error', `Skip returned HTTP ${response.status} for the store status request.`, { httpStatus: response.status });
  } catch (error) {
    return neverSent(error)
      ? result(KEY, 'blocked', 'The Skip request could not be sent.')
      : result(KEY, 'error', 'No conclusive response from Skip. Check its current store status before trying again.');
  }
}

/** X-JET-Connect-Hash: "HMAC-SHA256 t=<ms>,signature=<base64 HMAC-SHA256(secret, raw body)>". */
export function verifyJetHash(header: string | null, rawBody: string, secret: string | undefined): boolean {
  if (!header || !secret) return false;
  const match = header.match(/signature=([^,\s]+)/);
  if (!match) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');
  return safeEqual(expected, match[1]);
}

function verify(h: Headers, rawBody: string): boolean {
  if (verifyJetHash(h.get('x-jet-connect-hash'), rawBody, process.env.SKIP_WEBHOOK_HMAC_SECRET)) return true;
  // JET also sends the API key you registered with them in the Authorization header (used on notifications).
  const key = process.env.SKIP_WEBHOOK_API_KEY;
  const auth = (h.get('authorization') || '').replace(/^(Bearer|Basic|Token)\s+/i, '').trim();
  return Boolean(key) && safeEqual(auth, key);
}

/**
 * JET "sent-to-pos-failed" needs { errorCode, errorMessage } (happenedAt, transmissionId optional). The code is one of
 * UNKNOWN INACTIVE INCORRECT_SETUP IN_USE TIMEOUT NOT_SUPPORTED MENU_ERROR MALFORMED_REQUEST AUTH_FAILED STORE_CLOSED TENDER_ERROR.
 */
export function skipFailureCode(reason: string): string {
  const r = reason.toLowerCase();
  if (/stock|rupture|menu|plu|item|86/.test(r)) return 'MENU_ERROR';
  if (/clos|ferm/.test(r)) return 'STORE_CLOSED';
  if (/time.?out|timed out|too slow|délai/.test(r)) return 'TIMEOUT';
  if (/busy|occup|in use/.test(r)) return 'IN_USE';
  if (/clover|\bpos\b|register|caisse|offline|inactive|did not receive/.test(r)) return 'INACTIVE';
  return 'UNKNOWN';
}

export function skipFailureBody(order: StoredOrder, reason: string, at = new Date()): Record<string, string> {
  return { happenedAt: at.toISOString(), errorCode: skipFailureCode(reason), errorMessage: (reason || 'Rejected by the restaurant').slice(0, 200), ...transmission(order) };
}

function transmission(order: StoredOrder): Record<string, string> {
  const raw = order.raw as Record<string, unknown> | undefined;
  return raw?.transmission_id ? { transmissionId: String(raw.transmission_id) } : {};
}

export { localTimestamp };

/**
 * JET Connect "Indicate out of stock and substituted items in an order":
 * POST /orders/{orderId}/modification  { modifications: [{ removedItems: [{ plu, missingQuantity }] }] }
 */
export function reportSkipMissingItems(order: StoredOrder, items: Array<{ plu: string; missingQuantity: number }>) {
  return send('POST', `/orders/${encodeURIComponent(order.externalOrderId)}/modification`, { modifications: [{ removedItems: items }] });
}

/** JET "Failed Order For Backup Flow": the order failed JET validation and went to the Skip tablet. */
export function parseSkipFailedOrder(body: any): (NormalizedOrder & { failure: string }) | null {
  const o = body?.order;
  if (!o?.orderId) return null;
  const items: any[] = Array.isArray(o.items) ? o.items : [];
  const lines: OrderLine[] = items.map((it) => {
    const qty = Number(it.quantity ?? 1) || 1;
    const unit = Number(it.price ?? 0) / 100;
    return {
      externalId: it.plu ? String(it.plu) : undefined,
      name: String(it.name ?? 'Item'),
      quantity: qty,
      unitPrice: unit,
      total: Math.round(unit * qty * 100) / 100,
      notes: it.notes || undefined,
      modifiers: (Array.isArray(it.children) ? it.children : []).map((c: any) => ({ externalId: c.plu ? String(c.plu) : undefined, name: String(c.name ?? ''), quantity: Number(c.quantity ?? 1) || 1, unitPrice: Number(c.price ?? 0) / 100 })),
    };
  });
  const itemsSum = lines.reduce((s, l) => s + l.total + l.modifiers.reduce((m, x) => m + x.unitPrice * x.quantity, 0), 0);
  const rawTotal = Number(o.totalPrice ?? 0);
  // totalPrice is documented as a number; choose dollars or cents by whichever matches the items.
  const total = Math.abs(rawTotal - itemsSum) <= Math.abs(rawTotal / 100 - itemsSum) ? rawTotal : rawTotal / 100;
  const due = Date.parse(o.fulfilment?.customerDueDate ?? '');
  return {
    channel: KEY,
    marketplace: 'skip',
    externalOrderId: String(o.orderId),
    displayId: o.friendlyOrderReference ? String(o.friendlyOrderReference) : undefined,
    channelStoreId: String(o.restaurant?.id ?? ''),
    customerName: o.customer?.name ? String(o.customer.name).split(' ')[0] : undefined,
    fulfillment: /collection|pickup/i.test(String(o.fulfilment?.type ?? o.fulfilment?.method ?? '')) ? 'pickup' : 'delivery',
    placedAt: o.placedDate || new Date().toISOString(),
    readyBy: Number.isFinite(due) ? new Date(due).toISOString() : undefined,
    currency: o.currency || 'CAD',
    subtotal: Math.round(itemsSum * 100) / 100,
    tax: 0,
    deliveryFee: 0,
    tip: 0,
    discount: 0,
    total: Math.round(total * 100) / 100,
    notes: o.customerNotes ? String(typeof o.customerNotes === 'string' ? o.customerNotes : JSON.stringify(o.customerNotes)) : undefined,
    lines,
    raw: body,
    failure: [body.validationError, body.unknownReference ? `unknown item reference ${body.unknownReference}` : ''].filter(Boolean).join(' — ') || 'JET could not validate the order',
  };
}

export const skipAdapter: ChannelAdapter = {
  key: KEY,
  label: 'SkipTheDishes',
  readiness,
  verifyWebhook: verify,
  // JET Connect has no accept/reject: an order is "injected" (success) or "failed to inject",
  // in which case Skip's backup flow sends it to the Skip tablet.
  acceptOrder: (order) => send('POST', `/order/${encodeURIComponent(order.externalOrderId)}/sent-to-pos-success`, transmission(order)),
  async denyOrder(order, reason) {
    const res = await send('POST', `/order/${encodeURIComponent(order.externalOrderId)}/sent-to-pos-failed`, skipFailureBody(order, reason));
    if (res.ok && res.httpStatus === 202) return { ...res, status: 'queued', message: 'Skip queued the fallback request. Check the order on the Skip tablet.' };
    return res.ok ? { ...res, message: 'Skip acknowledged the tablet fallback request. Check the order on the Skip tablet.' } : res;
  },
  async markReady() {
    return result(KEY, 'skipped', 'Skip has no "order ready" call in JET Connect; couriers follow the collect time.');
  },
  async cancelOrder() {
    return result(KEY, 'blocked', 'JET Connect has no merchant cancel call — cancel it on the Skip tablet or with Skip restaurant support.');
  },
  publishMenu: (store, menu, ctx) => send('POST', '/menus', toSkipMenu(menu, [store.channelStoreId], `${publicBaseUrl()}/api/foodhub/webhooks/skip/menu-status`, new Set(), ctx), 'queued'),
  // Items and modifiers share the same PLU-based availability call.
  setItemAvailability: (store, itemRefs, available, untilMs) => itemRefs.length === 0
    ? Promise.resolve(result(KEY, 'skipped', 'No items to update.'))
    : send('POST', '/item-availability', {
      event: available ? 'AVAILABLE' : 'UNAVAILABLE',
      itemReferences: itemRefs,
      restaurant: store.channelStoreId,
      happenedAt: new Date().toISOString(),
      ...(!available && untilMs ? { nextAvailableAt: new Date(untilMs).toISOString() } : {}),
    }, 'queued'),
  setStoreOnline: (store, online, untilMs) => online
    ? send('PUT', `/restaurants/${encodeURIComponent(store.channelStoreId)}/online`, undefined, 'queued')
    : send('PUT', `/restaurants/${encodeURIComponent(store.channelStoreId)}/offline`, untilMs ? { onlineAt: localTimestamp(untilMs) } : {}, 'queued'),
};

const cents = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) / 100 : Number(n) ? Number(n) / 100 : 0);
const masked = (s: unknown) => (typeof s === 'string' && s && !/^\*+$/.test(s) ? s : undefined);
/** Restaurant-funded discount / voucher on a JET order (payment.discount, discounts[] or vouchers[]), in dollars; 0 when absent. */
function skipDiscount(o: any, pay: any): number {
  const one = (v: any) => (v && typeof v === 'object' ? cents(v.amount ?? v.value ?? v.inc_tax ?? 0) : cents(v ?? 0));
  const direct = one(pay?.discount) || one(o?.discount) || one(o?.voucher);
  if (direct) return Math.abs(direct);
  const list: any[] = [...(Array.isArray(pay?.discounts) ? pay.discounts : []), ...(Array.isArray(o?.discounts) ? o.discounts : []), ...(Array.isArray(o?.vouchers) ? o.vouchers : [])];
  return Math.round(list.reduce((s, d) => s + Math.abs(one(d)), 0) * 100) / 100;
}

/** One `payment.adjustments[]` entry by its documented name (deliveryFee, serviceCharge, bagfee, smallOrderFee, driverTip, discount, other), in dollars (tax included). */
export function skipAdjustment(pay: any, name: string): number {
  const list: any[] = Array.isArray(pay?.adjustments) ? pay.adjustments : [];
  const cent = list.filter((a) => String(a?.name ?? '').toLowerCase() === name.toLowerCase()).reduce((sum, a) => sum + (Number(a?.price?.inc_tax) || 0), 0);
  return Math.round(Math.abs(cent)) / 100;
}

export function parseSkipOrder(o: any): NormalizedOrder | null {
  if (!o?.id || !Array.isArray(o.items)) return null;
  const lines: OrderLine[] = o.items.map((it: any) => {
    const qty = Number(it.quantity || 1);
    const children: any[] = Array.isArray(it.children) ? it.children : Array.isArray(it.items) ? it.items : [];
    const modifiers = children.map((c) => ({
      externalId: c.plu || c.reference || undefined,
      name: String(c.name ?? ''),
      quantity: Number(c.quantity || 1),
      unitPrice: cents(c.price ?? (typeof c.unitPrice === 'number' ? c.unitPrice * 100 : 0)),
    }));
    const unit = cents(it.price ?? (typeof it.unitPrice === 'number' ? it.unitPrice * 100 : 0));
    const modsTotal = modifiers.reduce((s, m) => s + m.unitPrice * m.quantity, 0);
    // Grocery / retail fields of the order item: the customer's substitution choice and the picked weight of a weighed item.
    const extra = [
      it.substitution?.preference === 'bestmatch' ? 'Substitute with the best match if unavailable' : '',
      Number.isFinite(Number(it.netQuantity)) && Number(it.netQuantity) > 0 ? `Weight ${Number(it.netQuantity)} g` : '',
    ].filter(Boolean);
    return {
      externalId: it.plu || it.reference || undefined,
      name: String(it.name ?? 'Item'),
      quantity: qty,
      unitPrice: unit,
      total: Math.round((unit + modsTotal) * qty * 100) / 100,
      notes: [it.notes, ...extra].filter(Boolean).join(' · ') || undefined,
      modifiers,
    };
  });
  const type = String(o.type || '');
  const pay = o.payment ?? {};
  const cart = pay.items_in_cart ?? {};
  const final = pay.final ?? cart;
  // JET sends unix seconds (legacy Flyt samples), unix ms, or ISO-8601 text; anything unreadable is left out, never thrown.
  const unix = (v: unknown) => {
    if (v == null || v === '') return undefined;
    const n = Number(v);
    const ms = Number.isFinite(n) ? n * (String(v).length > 11 ? 1 : 1000) : Date.parse(String(v));
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined;
  };
  return {
    channel: KEY,
    marketplace: 'skip',
    externalOrderId: String(o.id),
    displayId: o.third_party_order_reference ? String(o.third_party_order_reference) : undefined,
    channelStoreId: String(o.posLocationId ?? ''),
    customerName: masked(o.delivery?.first_name) || masked(o.collector?.first_name),
    fulfillment: /collection|pickup/i.test(type) ? 'pickup' : /dine/i.test(type) ? 'dine_in' : 'delivery',
    placedAt: unix(o.created_at) || new Date().toISOString(),
    // collect_at = collection / driver pick-up; deliver_at = when a restaurant-delivered order is due.
    readyBy: unix(o.collect_at) || unix(o.deliver_at),
    currency: process.env.FOODHUB_CURRENCY || 'CAD',
    subtotal: cents((cart.inc_tax ?? 0) - (cart.tax ?? 0)),
    tax: cents(final.tax ?? 0),
    // The documented `payment.adjustments` carry the customer's fees, tip and discount. `total` on the order is only the
    // "pre-adjustment subtotal of the items", so the amount the customer paid is `payment.final.inc_tax`.
    deliveryFee: skipAdjustment(pay, 'deliveryFee'),
    tip: skipAdjustment(pay, 'driverTip'),
    discount: skipDiscount(o, pay) || skipAdjustment(pay, 'discount'),
    total: cents(final.inc_tax ?? o.total ?? 0),
    notes: [o.kitchen_notes, o.delivery_notes, o.collection_notes, /merchant/i.test(type) ? 'Delivery by the restaurant' : ''].filter(Boolean).join(' · ') || undefined,
    lines,
    raw: o,
  };
}
