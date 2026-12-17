import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { WebsiteOrderCard } from '@/components/live/website-orders';
import { ViewerProvider } from '@/components/shell/viewer';
import { ToastProvider } from '@/components/ui/toast';
import type { DirectOrder } from '@/lib/foodhub/delivery/types';
import type { Viewer } from '@/lib/foodhub/viewer';
import { I18nProvider } from '@/lib/i18n/client';
import type { Lang } from '@/lib/i18n';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }));

const order = {
  id: 'fixture', number: 'W-FIXTURE', source: 'clover_online', brandName: 'Fixture', locationCode: 'FIXTURE_KITCHEN',
  customer: {}, fulfillment: 'delivery', lines: [], subtotal: 10, tax: 0, deliveryFee: 0, tip: 0,
  total: 10, currency: 'CAD', status: 'in_kitchen', payment: 'unpaid', containsAlcohol: false,
  placedAt: '2026-11-25T12:00:00Z', createdAt: '2026-11-25T12:00:00Z', updatedAt: '2026-11-25T12:00:00Z', events: [],
} satisfies DirectOrder;

function render(lang: Exclude<Lang, 'es'>, changes: Partial<DirectOrder>) {
  const viewer = {
    username: 'fixture', name: 'Fixture', role: 'owner', locations: [], permissions: ['view', 'orders:act'],
    builtin: true, hasPin: false, email: null, phone: null, device: null, lang,
  } satisfies Viewer;
  const card = createElement(WebsiteOrderCard, { o: { ...order, ...changes }, big: true });
  const scopeProps: ComponentProps<typeof ViewerProvider> = { viewer, catalog: { locations: [], brands: [] }, children: card };
  const scope = createElement(ViewerProvider, scopeProps);
  return renderToStaticMarkup(createElement(I18nProvider, { lang } as ComponentProps<typeof I18nProvider>, createElement(ToastProvider, null, scope)));
}

describe('Clover Online kitchen card evidence', () => {
  it.each([
    ['fr', 'Importée de Clover', 'Payée selon Clover', 'Paiement non confirmé', 'Vérifier le paiement au comptoir', 'Impression signalée par Clover', 'Impression Clover non confirmée', 'Prête'],
    ['en', 'Imported from Clover', 'Paid according to Clover', 'Payment unconfirmed', 'Verify payment at pickup', 'Print reported by Clover', 'Clover print unconfirmed', 'Ready'],
  ] as const)('presents receipt, payment and print separately in %s', (lang, receipt, paid, unpaid, counter, printReported, printUnconfirmed, ready) => {
    const pending = render(lang, {});
    expect(pending).toContain(receipt);
    expect(pending).toContain(unpaid);
    expect(pending).toContain(printUnconfirmed);
    expect(pending).toContain(ready);
    expect(pending).not.toContain(paid);
    expect(pending).not.toContain(counter);
    expect(pending).not.toContain(printReported);
    expect(pending).not.toMatch(/accepté, encaissé et imprimé|accepted, charged and printed/);

    const justPaid = render(lang, { payment: 'paid' });
    expect(justPaid).toContain(paid);
    expect(justPaid).toContain(printUnconfirmed);
    expect(justPaid).not.toContain(unpaid);

    const justPrint = render(lang, { posPrintedAt: order.placedAt });
    expect(justPrint).toContain(printReported);
    expect(justPrint).toContain(unpaid);
    expect(justPrint).not.toContain(printUnconfirmed);
    expect(justPrint).not.toContain(paid);

    const pickup = render(lang, { fulfillment: 'pickup', payment: 'pay_at_pickup' });
    expect(pickup).toContain(counter);
    expect(pickup).not.toContain(paid);
  });
});
