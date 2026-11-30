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
    expect(history).toContain('Imported');
    expect(history).not.toMatch(/>Preparing<\/span>/);
  });

  it.each([
    ['fr', 'Importée de Clover.', 'Référence d’import', 'Référence affichée', 'Demander un billet Clover', 'Demande d’impression envoyée', 'Marque à confirmer pour cet import Clover.', 'No plateforme', 'l’a déjà acceptée, imprimée et encaissée'],
    ['en', 'Imported from Clover.', 'Import reference', 'Display reference', 'Request a Clover ticket', 'Print request sent', 'Confirm the brand for this Clover import.', 'Platform id', 'already accepted, printed and recorded it'],
  ] as const)('presents the ordinary Clover import without claiming settlement or paper delivery in %s', (lang, banner, ref, displayed, ticket, printRequest, unmapped, platform, unverified) => {
    const order = { ...historical, channel: 'doordash', marketplace: 'doordash', brandName: undefined, channelStoreId: 'clover:fixture-register', notes: 'Customer requested extra sauce', timeline: { ...historical.timeline, seenBy: 'Clover' } } satisfies FullOrder;
    const events = [...legacyEvents, { orderId: order.id, at, type: 'printed', detail: { message: 'Clover reports the ticket printed' } }];
    const detail = render(lang, createElement(OrderDetail, { order, events, onChange() {} }));
    const card = render(lang, createElement(OrderCard, { o: order, onOpen() {} }));

    expect.soft(detail).toContain(banner);
    expect.soft(detail).toContain(ref);
    expect.soft(detail).toContain(displayed);
    expect.soft(detail).toContain(ticket);
    expect.soft(detail).toContain(printRequest);
    expect.soft(detail).toContain(unmapped);
    expect.soft(detail).toContain('fixture-receipt');
    expect.soft(detail).not.toContain(platform);
    expect.soft(detail).not.toContain(unverified);
    expect.soft(detail).not.toMatch(/vue par Clover|seen by Clover/);
    expect.soft(detail).not.toMatch(/Imprimée en cuisine|Printed in the kitchen/);
    expect.soft(detail).not.toContain('Clover reports the ticket printed');
    expect.soft(detail).not.toContain('Legacy marketplace import message');
    expect(detail).not.toContain('Clover test');
    expect(card).toContain('via Clover');
    expect(card).not.toContain('Clover test');
  });

  it('keeps the provider ID and action labels for a direct order with a Clover receipt', () => {
    const order = { ...historical, viaPos: undefined, externalOrderId: 'provider-fixture-order', notes: 'Customer requested extra sauce' };
    const events = [
      { orderId: order.id, at, type: 'printed', detail: { message: 'Clover reports the ticket printed' } },
      { orderId: order.id, at, type: 'tablet_printed', detail: { message: 'Tablet receipt recorded' } },
    ];
    const detail = render('en', createElement(OrderDetail, { order, events, onChange() {} }));
    expect(detail).toContain('Platform id');
    expect(detail).toContain('provider-fixture-order');
    expect(detail).toContain('fixture-receipt');
    expect(detail).toContain('Reprint (Clover)');
    expect(detail).toContain('Print request sent');
    expect(detail).toContain('Tablet receipt recorded');
    expect(detail).not.toContain('Clover reports the ticket printed');
    expect(detail).not.toContain('Imported from Clover.');
  });
});
