import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { LEGAL_PATHS } from '../lib/foodhub/legal';
import { buildPublicMenu } from '../lib/foodhub/storefront/catalog';
import { at, BRAND, everyDay, fixtureMenu, LOC, SLUG } from './helpers/storefront-fixture';

// Render the actual ordering controls against the menu fixture. Every browser request is intercepted,
// including checkout, so this exercise needs no running Food Hub instance, payment provider or database.
const chrome = [process.env.CHROME_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', chromium.executablePath()].find((p) => p && existsSync(p));
const root = path.resolve(import.meta.dirname, '..');
const orderingPath = `/commander/${SLUG}`;
const pageUrl = `https://fixture.test${orderingPath}?lang=es&src=qr&table=7`;

async function bundleOrderingPage() {
  const { menu } = buildPublicMenu({
    slug: SLUG, brandName: BRAND, brandActive: true, menu: fixtureMenu(), stores: [], location: null, now: at(13),
    cfg: { enabled: true, slug: SLUG, locationCode: LOC, payOnline: true, payAtPickup: true, pickupMaxTotal: 150 },
    hours: { locations: { [LOC]: everyDay('11:00', '23:00') }, brands: {}, holidays: [] },
  });
  const result = await build({
    root, configFile: false, logLevel: 'error', publicDir: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'process.env.FOODHUB_TIMEZONE': JSON.stringify('America/Toronto') },
    environments: { client: { keepProcessEnv: false } },
    oxc: { jsx: { development: false } },
    resolve: { alias: { '@': root } },
    plugins: [{
      name: 'storefront-browser-fixture', enforce: 'pre',
      resolveId(id) {
        if (id === path.resolve(root, 'fixture-page')) return '\0fixture-page';
        if (id === 'next/navigation') return '\0next/navigation';
      },
      load(id) {
        if (id === '\0next/navigation') return `
          export const usePathname = () => location.pathname;
          export const useSearchParams = () => new URLSearchParams(location.search);`;
        if (id === '\0fixture-page') return `
          import { createElement as h, Fragment } from 'react';
          import { createRoot } from 'react-dom/client';
          import OrderClient from '@/app/commander/[slug]/order-client';
          import { StorefrontLanguages } from '@/app/commander/languages';
          const lang = new URLSearchParams(location.search).get('lang');
          createRoot(document.querySelector('main')).render(h(Fragment, null,
            h(StorefrontLanguages, {lang}), h(OrderClient, {menu: ${JSON.stringify(menu)}, lang, src: 'table-7', privacyPath: ${JSON.stringify(LEGAL_PATHS.privacy)}})));`;
      },
    }],
    build: { write: false, lib: { entry: 'fixture-page', formats: ['iife'], name: 'StorefrontFixture' } },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output) || output.output[0].type !== 'chunk') throw Error('Missing storefront browser fixture');
  return output.output[0].code;
}

it.skipIf(!chrome && process.env.REQUIRE_RELAY_CHROMIUM !== '1')('keeps the Spanish cart, source and payment choice through checkout', async () => {
  const script = await bundleOrderingPage();
  const browser = await chromium.launch({ executablePath: chrome });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error('Storefront fixture page error', error));
    const trackingPath = orderingPath + '/suivi/fixture-token';
    const attempts: { body: unknown; language: string }[] = [];
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== 'https://fixture.test') return route.abort();
      if (url.pathname === orderingPath) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main></main><script src="/fixture.js"></script>' });
      if (url.pathname === '/legal/privacy') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<main><section id="es" lang="es">Política de privacidad</section></main>' });
      if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
      if (url.pathname === '/api/storefront/checkout' && request.method() === 'POST') {
        attempts.push({ body: request.postDataJSON(), language: request.headers()['accept-language'] });
        if (attempts.length === 1) return route.fulfill({ status: 503, json: { ok: false, error: 'Reintente' } });
        if (attempts.length === 2) return route.fulfill({ status: 503, json: { ok: false, fallback: 'pay_at_pickup' } });
        return route.fulfill({ json: { ok: true, track: 'fixture-token', trackUrl: trackingPath, number: 'TEST-1' } });
      }
      if (url.pathname === trackingPath) return route.fulfill({ contentType: 'text/html', body: '<main>Seguimiento</main>' });
      return route.fulfill({ status: 404, body: '' });
    });
    page.setDefaultTimeout(8000);
    await page.goto(pageUrl);
    const languages = page.getByRole('navigation', { name: 'Idioma' });
    expect(await languages.getByRole('link', { name: 'Español' }).getAttribute('aria-current')).toBe('true');
    await page.getByRole('button', { name: /Juice/ }).click();
    await page.getByLabel('Instrucciones para la cocina').fill('Sin hielo');
    await page.getByRole('button', { name: /^Añadir ·/ }).click();

    await languages.getByRole('link', { name: 'English' }).click();
    await page.getByRole('button', { name: /View cart · 1/ }).waitFor();
    const english = new URL(page.url());
    expect(english.pathname).toBe(orderingPath);
    expect(Object.fromEntries(english.searchParams)).toEqual({ lang: 'en', src: 'qr', table: '7' });
    await page.getByRole('button', { name: /View cart · 1/ }).click();
    const englishCart = page.getByRole('dialog', { name: 'Cart' });
    expect(await englishCart.getByRole('link', { name: /Privacy policy/i }).getAttribute('href')).toBe('/legal/privacy#en');
    await englishCart.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('navigation', { name: 'Language' }).getByRole('link', { name: 'Español' }).click();
    await page.getByRole('button', { name: /Ver el carrito · 1/ }).click();
    const spanish = new URL(page.url());
    expect(spanish.pathname).toBe(orderingPath);
    expect(Object.fromEntries(spanish.searchParams)).toEqual({ lang: 'es', src: 'qr', table: '7' });
    const cart = page.getByRole('dialog', { name: 'Carrito' });
    await cart.getByText('Sin hielo', { exact: false }).waitFor();
    await cart.getByText('Impuestos (GST + QST)').waitFor();
    await cart.getByLabel('Nombre y apellido').fill('Cliente de prueba');
    await cart.getByLabel('Teléfono').fill('5145550100');
    await cart.getByLabel('Correo electrónico (opcional)').fill('cliente@example.test');
    const policy = cart.getByRole('link', { name: 'Política de privacidad (se abre en otra pestaña)', exact: true });
    expect(await policy.getAttribute('href')).toBe('/legal/privacy#es');
    const nameField = cart.getByLabel('Nombre y apellido');
    await nameField.focus();
    await page.keyboard.press('Shift+Tab');
    expect(await policy.evaluate((link) => link === document.activeElement)).toBe(true);
    const [policyTab] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('Enter')]);
    await policyTab.waitForURL('https://fixture.test/legal/privacy#es');
    expect(await policyTab.locator('#es:target').innerText()).toBe('Política de privacidad');
    await policyTab.close();
    expect(await nameField.inputValue()).toBe('Cliente de prueba');
    expect(await cart.getByLabel('Teléfono').inputValue()).toBe('5145550100');
    expect(await cart.getByLabel('Correo electrónico (opcional)').inputValue()).toBe('cliente@example.test');
    expect(attempts).toHaveLength(0);
    const persisted = await page.evaluate(() => JSON.stringify(localStorage));
    expect(persisted).toContain('i-juice');
    for (const value of ['Cliente de prueba', '5145550100', 'cliente@example.test']) expect(persisted).not.toContain(value);
    expect(await cart.getByRole('radio', { name: /Pagar ahora en línea/ }).isChecked()).toBe(true);
    await cart.getByRole('button', { name: 'Continuar al pago' }).click();
    await cart.getByRole('alert').filter({ hasText: 'Reintente' }).waitFor();
    await cart.getByRole('button', { name: 'Continuar al pago' }).click();
    await cart.getByRole('alert').waitFor();
    await cart.getByRole('button', { name: 'Hacer el pedido y pagar en el mostrador' }).click();
    await page.waitForURL((url) => url.pathname === trackingPath);
    const trackingUrl = new URL(page.url());
    expect(trackingUrl.searchParams.get('lang')).toBe('es');
    expect(trackingUrl.searchParams.get('src')).toBe('table-7');
    const expected = {
      slug: SLUG, src: 'table-7', lang: 'es', website: '',
      expectedTotalCents: 345, // 300 cents plus 15 GST and 30 QST, on every attempt.
      customer: { name: 'Cliente de prueba', phone: '5145550100', email: 'cliente@example.test' },
      lines: [{ ref: 'i-juice', qty: 1, notes: 'Sin hielo', options: [] }],
    };
    const requestId = expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(attempts).toEqual(['online', 'online', 'pickup'].map((pay) => ({ body: { ...expected, pay, requestId }, language: 'es' })));
    const ids = attempts.map(({ body }) => (body as { requestId: string }).requestId);
    expect(ids[1]).toBe(ids[0]); // Ambiguous online attempt, same cart.
    expect(ids[2]).not.toBe(ids[1]); // An explicit change of payment method is a new submission.
  } finally {
    await browser.close();
  }
}, 40_000);
