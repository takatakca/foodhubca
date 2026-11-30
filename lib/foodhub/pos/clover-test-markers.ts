import type { StoredOrder } from '../types';

export const CLOVER_OPERATOR_TEST_NOTE = 'TEST ORDER — Food Hub check, not a real order / COMMANDE TEST — vérification Food Hub, pas une vraie commande';
export const CLOVER_OPERATOR_TEST_PAYMENT_PREFIX = 'foodhub-test-';
const TITLE_PREFIX = 'Uber Eats #';

type CloverTestMarkers = { title?: unknown; note?: unknown; payments?: { elements?: unknown } | null; cloverOperatorTest?: unknown };
type StoredCloverTestEvidence = Pick<StoredOrder, 'viaPos' | 'channel' | 'marketplace' | 'externalOrderId' | 'displayId' | 'notes' | 'cloverOperatorTest'> & { raw?: unknown };

function isGeneratedRef(value: unknown): value is string {
  return typeof value === 'string' && value.length === 9 && /^TEST-[0-9A-F]{4}$/.test(value);
}

function titleRef(title: unknown): string | null {
  if (typeof title !== 'string' || !title.startsWith(TITLE_PREFIX)) return null;
  const ref = title.slice(TITLE_PREFIX.length);
  return isGeneratedRef(ref) ? ref : null;
}

function hasTestNote(note: unknown): boolean {
  return typeof note === 'string' && note.split(' | ').includes(CLOVER_OPERATOR_TEST_NOTE);
}

export function isCloverOperatorTestPaymentRef(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(CLOVER_OPERATOR_TEST_PAYMENT_PREFIX)
    && isGeneratedRef(value.slice(CLOVER_OPERATOR_TEST_PAYMENT_PREFIX.length));
}

function testPaymentRefs(order: CloverTestMarkers | null | undefined): Set<string> {
  const refs = new Set<string>();
  const payments = order?.payments?.elements;
  if (Array.isArray(payments)) {
    for (const payment of payments) {
      const id = payment?.externalPaymentId;
      if (isCloverOperatorTestPaymentRef(id)) refs.add(id.slice(CLOVER_OPERATOR_TEST_PAYMENT_PREFIX.length));
    }
  }
  return refs;
}

function titleAbsent(title: unknown): boolean {
  return title == null || (typeof title === 'string' && !title.trim());
}

/** An independently corroborated test, even when Clover did not record payment or omitted the title. */
export function isCloverOperatorTestOrder(order: CloverTestMarkers | null | undefined): boolean {
  const ref = titleRef(order?.title);
  const testNote = hasTestNote(order?.note);
  const payments = testPaymentRefs(order);
  if (!ref) return titleAbsent(order?.title) && testNote && payments.size === 1;
  if (!payments.size) return testNote;
  return payments.size === 1 && payments.has(ref);
}

/** Historical mirrors can be recognized without exposing raw data to order-list clients. */
export function isStoredCloverOperatorTest(order: StoredCloverTestEvidence): boolean {
  if (order.viaPos !== 'clover' || order.channel !== 'uber_eats' || order.marketplace !== 'uber_eats') return false;
  if (!/^clover-[A-Za-z0-9_-]+$/.test(order.externalOrderId) || !isGeneratedRef(order.displayId)) return false;
  if (order.raw === undefined && typeof order.cloverOperatorTest === 'boolean') return order.cloverOperatorTest;
  const raw = order.raw as CloverTestMarkers | null | undefined;
  if (raw?.cloverOperatorTest === false) return false;
  if (!titleAbsent(raw?.title) && titleRef(raw?.title) !== order.displayId) return false;
  const testNote = hasTestNote(order.notes);
  const payments = testPaymentRefs(raw);
  if (!payments.size) return testNote;
  return payments.size === 1 && payments.has(order.displayId) && (!titleAbsent(raw?.title) || testNote);
}
