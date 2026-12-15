import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MerchantSignupForm } from '../components/public-hub/merchant-signup-form';
import { MerchantSignup, merchantSignupMetadata } from '../components/public-hub/merchant-signup';
import { HUB_NAME, OG_IMAGE } from '../lib/foodhub/public-hub';
import { LEAD_LIMITS, LEAD_PROVINCES } from '../lib/foodhub/restaurant-leads';

describe('merchant signup before hydration', () => {
  it.each([
    { lang: 'fr' as const, guidance: 'Activez JavaScript', support: 'Joindre l’assistance' },
    { lang: 'en' as const, guidance: 'Enable JavaScript', support: 'Contact support' },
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
  ['fr', 'Inscrivez votre restaurant | TAKATAK Food Hub'],
  ['en', 'Sign up your restaurant | TAKATAK Food Hub'],
] as const)('uses the canonical Food Hub brand and complete social metadata in %s', (lang, title) => {
  const metadata = merchantSignupMetadata(lang);
  expect(metadata.title).toEqual({ absolute: title });
  expect(metadata.openGraph).toMatchObject({
    title,
    siteName: HUB_NAME,
    images: [{ url: expect.stringContaining(OG_IMAGE[lang]), width: 1200, height: 630, alt: expect.stringContaining(HUB_NAME) }],
  });
  expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', title, images: [expect.stringContaining(OG_IMAGE[lang])] });
});

it.each(['fr', 'en'] as const)('targets the %s section from signup, including the no-script fallback', (lang) => {
  const html = renderToStaticMarkup(createElement(MerchantSignup, { lang }));
  const suffix = lang === 'en' ? '#en' : '';
  for (const path of ['privacy', 'support']) {
    const links = (html.match(/href="\/legal\/[^"]+"/g) ?? []).filter((href) => href.includes('/' + path));
    expect(links).toEqual(Array(2).fill('href="/legal/' + path + suffix + '"'));
  }
});
