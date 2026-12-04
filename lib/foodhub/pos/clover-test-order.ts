// "Send a test order to my Clover": on the welcome page for approved app merchants, and in Settings → Clover app for the
// owner, who may also test a register connected with an API token (CLOVER_ACCESS_TOKEN / CLOVER_MERCHANT_TOKENS) — the
// way the group's own register is connected while the App Market app is still a draft that Clover will not install.
// Shows a merchant — and a Clover App Market reviewer on a test merchant — exactly what Food Hub does with a delivery
// order, end to end, on their own register: the order is created in Clover with the platform's order type (OPEN), the
// kitchen ticket is sent to the Clover printer, then the order is paid with the platform's tender for exactly the
// total Clover computed, tax included (PAID). Each step reports what Clover really answered — nothing is shown as done
// unless Clover confirmed it.
// The order is clearly marked TEST, is never stored in Food Hub (no kitchen screen, no analytics, no payout check) and
// is never read back as a platform order (the generated test markers identify it). 3 test orders per hour per
// merchant at most.
import crypto from 'node:crypto';
import { logActivity } from '../activity';
import { getRepo } from '../repo';
import type { StoredOrder } from '../types';
import { cloverOrderTotalCents, cloverOrderTypeFor, cloverTenderFor, platformLabel, postCloverPayment } from './clover-books';
import { cloverTokenFor, injectOrder, printCloverOrder } from './clover';
import { connectedCloverMerchantIds } from './clover-oauth';
import { CLOVER_OPERATOR_TEST_NOTE, CLOVER_OPERATOR_TEST_PAYMENT_PREFIX } from './clover-test-markers';

const LIMIT = 3;
const WINDOW_MS = 60 * 60_000;
const KEY = (mid: string) => `clover-test-orders:${mid}`;
/** The last test order that went through every step (Settings → Clover app: "tested end to end"). */
const LAST_OK_KEY = 'clover-test-order:last-ok';
export interface LastTestOrder { merchantId: string; posOrderId: string; at: string }
const CHANNEL = 'uber_eats' as const;

/** detail is in French and English (Québec merchants see every screen in both); Clover's own error text is kept as is. */
export interface TestOrderStep { key: 'created' | 'printed' | 'paid'; ok: boolean; detail: { fr: string; en: string } }
const both = (x: string) => ({ fr: x, en: x });
export type TestOrderResult =
  | { ok: true; posOrderId: string; steps: TestOrderStep[] }
  | { ok: false; reason: 'not_approved' | 'limited' | 'clover_refused'; error: string; steps: TestOrderStep[] };

/** A small, obviously fake delivery order: two items, a modifier, a note — like a real platform order. */
export function testOrder(now = new Date()): StoredOrder {
  const ref = crypto.randomBytes(2).toString('hex').toUpperCase();
  const iso = now.toISOString();
  return {
    id: `test-${crypto.randomUUID()}`,
    status: 'new',
    channel: CHANNEL,
    marketplace: CHANNEL,
    externalOrderId: `TEST-${ref}`,
    displayId: `TEST-${ref}`,
    channelStoreId: 'test',
    customerName: 'Food Hub — TEST',
    fulfillment: 'delivery',
    placedAt: iso,
    currency: process.env.FOODHUB_CURRENCY || 'CAD',
    subtotal: 19.5,
    tax: 0,
    deliveryFee: 0,
    tip: 0,
    discount: 0,
    total: 19.5,
    notes: CLOVER_OPERATOR_TEST_NOTE,
    lines: [
      { name: 'TEST · Poutine', quantity: 1, unitPrice: 12.5, total: 14.5, notes: 'No onions / Sans oignons', modifiers: [{ name: 'Extra cheese / Extra fromage', quantity: 1, unitPrice: 2 }] },
      { name: 'TEST · Soft drink / Boisson', quantity: 2, unitPrice: 2.5, total: 5, modifiers: [] },
    ],
    raw: { test: true },
    createdAt: iso,
    updatedAt: iso,
  };
}

/** Takes one slot of the hourly allowance; false when the merchant already sent LIMIT test orders this hour. */
async function takeSlot(mid: string, nowMs: number): Promise<boolean> {
  const repo = getRepo();
  const recent = ((await repo.getKv<number[]>(KEY(mid)).catch(() => null)) ?? []).filter((t) => nowMs - t < WINDOW_MS);
  if (recent.length >= LIMIT) return false;
  await repo.setKv(KEY(mid), [...recent, nowMs]);
  return true;
}

/** Last fully successful test order, or null. */
export async function lastCloverTestOrder(): Promise<LastTestOrder | null> {
  return (await getRepo().getKv<LastTestOrder>(LAST_OK_KEY).catch(() => null)) ?? null;
}

/**
 * opts.tokenMerchant: the owner (signed in, admin) may also test a register reached with an API token from the environment.
 * The public welcome page never sets it: there, only merchants approved through the Clover app qualify.
 */
export async function sendCloverTestOrder(merchantId: string, nowMs = Date.now(), opts: { tokenMerchant?: boolean; actor?: string } = {}): Promise<TestOrderResult> {
  const steps: TestOrderStep[] = [];
  const approved = (await connectedCloverMerchantIds().catch(() => [] as string[])).includes(merchantId) || (Boolean(opts.tokenMerchant) && Boolean(cloverTokenFor(merchantId)));
  if (!approved) {
    return { ok: false, reason: 'not_approved', error: 'This Clover merchant is not approved yet: nothing is sent to its register.', steps };
  }
  if (!(await takeSlot(merchantId, nowMs))) {
    return { ok: false, reason: 'limited', error: `At most ${LIMIT} test orders per hour.`, steps };
  }
  const order = testOrder(new Date(nowMs));
  const orderTypeId = await cloverOrderTypeFor(merchantId, CHANNEL);
  const injected = await injectOrder(order, merchantId, { orderTypeId });
  if (!injected.ok) {
    steps.push({ key: 'created', ok: false, detail: { fr: `Clover a refusé la commande : ${injected.error}`, en: `Clover refused the order: ${injected.error}` } });
    await logActivity({ actor: opts.actor || 'Clover', source: opts.actor ? 'dashboard' : 'platform', kind: 'settings', action: 'clover_test_order', status: 'failed', summary: `Test order not created in Clover for merchant ${merchantId}: ${injected.error}` });
    return { ok: false, reason: 'clover_refused', error: injected.error, steps };
  }
  const posOrderId = injected.posOrderId;
  const label = platformLabel(CHANNEL);
  steps.push({ key: 'created', ok: true, detail: {
    fr: `${label} #${order.displayId} → Clover ${posOrderId}${orderTypeId ? ` (type de commande « ${label} »)` : ''}`,
    en: `${label} #${order.displayId} → Clover ${posOrderId}${orderTypeId ? ` (order type “${label}”)` : ''}`,
  } });

  const printed = await printCloverOrder(posOrderId, merchantId);
  steps.push({ key: 'printed', ok: printed.ok, detail: printed.ok ? { fr: 'Envoyé à l’imprimante de cuisine Clover', en: printed.message } : { fr: `Clover : ${printed.message}`, en: `Clover: ${printed.message}` } });

  // Pay exactly what Clover computed (its own tax rates apply), so the order closes as PAID.
  const tender = await cloverTenderFor(merchantId, CHANNEL);
  const total = await cloverOrderTotalCents(merchantId, posOrderId);
  if (!tender.id) steps.push({ key: 'paid', ok: false, detail: { fr: `Le mode de paiement « ${label} » n’a pas pu être trouvé ni créé dans Clover : ${tender.error}`, en: `The “${label}” tender could not be found or created in Clover: ${tender.error}` } });
  else if (!total) steps.push({ key: 'paid', ok: false, detail: { fr: 'Clover n’a pas renvoyé le total de la commande.', en: 'Clover did not return the order total.' } });
  else {
    const subtotalCents = Math.round(order.subtotal * 100);
    const paid = await postCloverPayment(merchantId, posOrderId, { amount: total, taxAmount: Math.max(0, total - subtotalCents), tenderId: tender.id, externalPaymentId: `${CLOVER_OPERATOR_TEST_PAYMENT_PREFIX}${order.displayId}` });
    const amount = (total / 100).toFixed(2);
    steps.push({ key: 'paid', ok: paid.ok, detail: paid.ok
      ? { fr: `${amount.replace('.', ',')} $ ${order.currency}, taxes de Clover comprises — mode « ${label} »`, en: `${amount} ${order.currency}, Clover’s taxes included — tender “${label}”` }
      : both(paid.error) });
  }
  const allOk = steps.every((s) => s.ok);
  if (allOk) await getRepo().setKv(LAST_OK_KEY, { merchantId, posOrderId, at: new Date(nowMs).toISOString() } satisfies LastTestOrder).catch(() => undefined);
  await logActivity({ actor: opts.actor || 'Clover', source: opts.actor ? 'dashboard' : 'platform', kind: 'settings', action: 'clover_test_order', status: allOk ? 'success' : 'failed',
    summary: `Test order ${order.displayId} sent to Clover merchant ${merchantId}: ${steps.map((s) => `${s.key} ${s.ok ? 'ok' : `failed (${s.detail.en})`}`).join(', ')}.` });
  return { ok: true, posOrderId, steps };
}
