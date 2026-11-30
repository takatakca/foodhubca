import { createElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrdersView } from '@/app/(console)/orders/orders-view';
import { PulseProvider } from '@/components/live/pulse';
import { OrderCard } from '@/components/live/order-card';
import { OrderDetail, type FullOrder } from '@/components/live/order-drawer';
import { ViewerProvider } from '@/components/shell/viewer';
import { ToastProvider } from '@/components/ui/toast';
import { CLOVER_OPERATOR_TEST_NOTE } from '@/lib/foodhub/pos/clover-test-markers';
import type { OrderEvent } from '@/lib/foodhub/types';
import type { Viewer } from '@/lib/foodhub/viewer';
import { I18nProvider } from '@/lib/i18n/client';
import type { Lang } from '@/lib/i18n';
import { money } from '@/lib/ui/api';

const mocks = vi.hoisted(() => ({ historyOrders: [] as FullOrder[] }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {}, prefetch() {}, back() {} }),
  usePathname: () => '/orders',
  useSearchParams: () => new URLSearchParams('view=history'),
}));
vi.mock('@/lib/ui/use-finance-read', () => ({ useFinanceRead: () => ({ loaded: true, data: mocks.historyOrders }) }));

const at = '2026-10-16T12:00:00Z';
const viewer = {
  username: 'fixture', name: 'Fixture', role: 'owner', locations: [], permissions: ['view', 'orders:act'],
  builtin: true, hasPin: false, email: null, phone: null, device: null, lang: 'fr',
} satisfies Viewer;
const historical = {
  id: 'fixture-order', channel: 'uber_eats', marketplace: 'uber_eats', viaPos: 'clover',
  externalOrderId: 'clover-fixture-receipt', displayId: 'TEST-ABCD', channelStoreId: 'fixture-mapped-store',
  locationCode: 'FIXTURE_KITCHEN', brandName: 'Fixture brand', fulfillment: 'delivery',
  placedAt: at, createdAt: at, updatedAt: at, currency: 'CAD',
  subtotal: 19.5, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 19.5,
  notes: `LIVRAISON | Client: Food Hub — TEST | ${CLOVER_OPERATOR_TEST_NOTE} | ⚠ 3 articles hors inventaire Clover`,
  lines: [{ name: 'TEST · Poutine', quantity: 1, unitPrice: 12.5, total: 14.5, modifiers: [] }],
  posOrderId: 'fixture-receipt', status: 'accepted', raw: undefined, timeline: { acceptedAt: at, acceptedBy: 'clover', seenAt: at },
  actions: ['ready', 'print'],
} satisfies FullOrder;

const legacyEvents: OrderEvent[] = [{
  orderId: historical.id, at, type: 'via_clover',
  detail: { message: 'Legacy marketplace import message', cloverOrderId: historical.posOrderId },
}];

function render(lang: Lang, component: ReactNode) {
  const toast = createElement(ToastProvider, null, component);
  const pulse = createElement(PulseProvider, null, toast);
  const scope = createElement(ViewerProvider, { viewer, catalog: { locations: [], brands: [] } } as unknown as ComponentProps<typeof ViewerProvider>, pulse);
  return renderToStaticMarkup(createElement(I18nProvider, { lang } as ComponentProps<typeof I18nProvider>, scope));
}

describe('historical Clover operator test presentation', () => {
  it.each([
    ['fr', 'Essai Clover', 'Essai importé de Clover', 'Montant de l’essai', 'Référence d’import', 'Réimprimer (Clover)'],
    ['en', 'Clover test', 'Test imported from Clover', 'Test amount', 'Import reference', 'Reprint (Clover)'],
  ] as const)('labels the receipt and legacy event without advertising marketplace operations in %s', (lang, label, event, amount, ref, reprint) => {
    const detail = render(lang, createElement(OrderDetail, { order: historical, events: legacyEvents, onChange() {} }));
    const card = render(lang, createElement(OrderCard, { o: historical, onOpen() {} }));

    expect(detail).toContain(label);
    expect(detail).toContain(event);
    expect(detail).toContain(amount);
    expect(detail).toContain(ref);
    expect(detail).toContain('fixture-receipt');
    expect(detail).toContain(CLOVER_OPERATOR_TEST_NOTE);
    expect(detail).not.toContain('Legacy marketplace import message');
    expect(detail).not.toContain(reprint);
    expect(card).toContain(label);
    expect(card).toContain('TEST-ABCD');
    expect(card).not.toContain('via Clover');
  });

  it('lists the test on desktop and phone while excluding it from the history sales summary', () => {
    const real = { ...historical, id: 'real-order', displayId: 'REAL-ABCD', notes: 'Customer requested extra sauce', total: 42.75 };
    mocks.historyOrders = [historical, real];
    const history = render('en', createElement(OrdersView));
    const sales = history.match(/aria-live="polite">([\s\S]*?)<\/div>/)?.[1];
    expect(sales).toContain('1 order');
    expect(sales).toContain('1 Clover test');
    expect(sales).toContain(money(real.total, 'en-CA'));
    expect(sales).not.toContain(money(real.total + historical.total, 'en-CA'));
    expect(history.match(/#TEST-ABCD/g)).toHaveLength(2);
    expect(history.match(/#REAL-ABCD/g)).toHaveLength(2);
  });

  it('keeps existing marketplace and payment presentation for a Clover import with only a matching-looking reference', () => {
    const order = { ...historical, notes: 'Customer requested extra sauce' };
    const detail = render('en', createElement(OrderDetail, { order, events: legacyEvents, onChange() {} }));
    const card = render('en', createElement(OrderCard, { o: order, onOpen() {} }));

    expect(detail).toContain('Received through the platform’s own Clover integration.');
    expect(detail).toContain('Legacy marketplace import message');
    expect(detail).toContain('Customer total');
    expect(detail).toContain('Reprint (Clover)');
    expect(detail).not.toContain('Clover test');
    expect(card).toContain('via Clover');
    expect(card).not.toContain('Clover test');
  });
});
