import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MerchantSignupForm } from '../components/public-hub/merchant-signup-form';
import { MerchantSignup, merchantSignupMetadata } from '../components/public-hub/merchant-signup';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '../lib/foodhub/public-merchant-signup';
import SpanishSignupPage from '../app/es/hub/registro/page';
import { LEAD_LIMITS, LEAD_PROVINCES } from '../lib/foodhub/restaurant-leads';

describe('merchant signup before hydration', () => {
  it.each([
    { lang: 'fr' as const, guidance: 'Activez JavaScript', support: 'Joindre l’assistance' },
    { lang: 'en' as const, guidance: 'Enable JavaScript', support: 'Contact support' },
    { lang: 'es' as const, guidance: 'Activa JavaScript', support: 'Contactar con asistencia (en francés)' },
  ])('keeps $lang fields inert and links to support without JavaScript', ({ lang, guidance, support }) => {
    const html = renderToStaticMarkup(createElement(MerchantSignupForm, {
      lang, backPath: '/hub', privacyPath: '/legal/privacy', supportPath: '/legal/support',
      limits: LEAD_LIMITS, provinces: LEAD_PROVINCES,
    }));

    // POST stays explicit so there is no default GET that can put field values in the address bar.
    const form = html.match(/<form\b[^>]*>/)?.[0];
    expect(form).toContain('method="post"');
    expect(form).not.toContain('action=');
    expect(html.match(/<fieldset\b[^>]*\bdisabled=""/g)).toHaveLength(3);
    expect(html).toMatch(/<input(?=[^>]*\bname="company")(?=[^>]*\bdisabled="")[^>]*>/);
    expect(html).toMatch(/<button(?=[^>]*\btype="submit")(?=[^>]*\bdisabled="")[^>]*>/);
    expect(html.match(/<noscript>[\s\S]*?<\/noscript>/)?.[0]).toContain(guidance);
    expect(html).toContain(`<a href="/legal/support">${support}</a>`);
  });
});

it.each([
  ['fr', 'Inscrivez votre restaurant | ON2GO Hub'],
  ['en', 'Sign up your restaurant | ON2GO Hub'],
  ['es', 'Registra tu restaurante | ON2GO Hub'],
] as const)('names the public site in the %s tab title', (lang, title) => {
  const metadata = merchantSignupMetadata(lang);
  expect(metadata.title).toEqual({ absolute: title });
  expect(metadata.openGraph).toMatchObject({ title, siteName: 'ON2GO Hub' });
  expect(metadata.alternates?.canonical).toEqual(expect.stringContaining(PUBLIC_MERCHANT_SIGNUP_PATHS[lang]));
  expect(metadata.alternates?.languages).toMatchObject({ es: expect.stringContaining('/es/hub/registro') });
});

it.each(['fr', 'en', 'es'] as const)('targets the %s section from signup, including the no-script fallback', (lang) => {
  const html = renderToStaticMarkup(createElement(MerchantSignup, { lang }));
  for (const path of ['privacy', 'support']) {
    const suffix = lang === 'es' && path === 'privacy' ? '#es' : lang === 'en' ? '#en' : '';
    const links = (html.match(/href="\/legal\/[^"]+"/g) ?? []).filter((href) => href.includes('/' + path));
    expect(links).toEqual(Array(2).fill('href="/legal/' + path + suffix + '"'));
  }
});

it('serves the Spanish form and regular links to both alternative languages', () => {
  const html = renderToStaticMarkup(createElement(SpanishSignupPage));
  expect(html).toContain('lang="es"');
  for (const text of ['Registra tu restaurante', 'Datos del restaurante', 'Columbia Británica', 'Enviar mi solicitud']) {
    expect(html).toContain(text);
  }
  for (const lang of ['fr', 'en'] as const) expect(html).toContain(`href="${PUBLIC_MERCHANT_SIGNUP_PATHS[lang]}"`);
});
