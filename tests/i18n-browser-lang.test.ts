import { describe, expect, it } from 'vitest';
import { browserLang, isLang, locale, translator } from '../lib/i18n';

import { HUB_PAGE_KEYS, HUB_PATHS } from '../lib/foodhub/public-hub-content';
import { PUBLIC_MERCHANT_SIGNUP_PATHS } from '../lib/foodhub/public-merchant-signup';
import { languageDestination } from '../lib/foodhub/public-language-paths';
import { storefrontHref, storefrontPageLang } from '../lib/foodhub/storefront/language';

describe('browser language', () => {
  it('selects supported languages by weight', () => {
    expect(browserLang('de-DE,es-MX;q=0.9,en;q=0.5')).toBe('es');
    expect(browserLang('fr;q=0.2,en-CA;q=0.9')).toBe('en');
    expect(browserLang('es;q=0,fr;q=0.5')).toBe('fr');
    expect(browserLang(null)).toBe('fr');
  });
  it('supports Spanish and explicit French fallback', () => {
    expect(isLang('es')).toBe(true);
    expect(locale('es')).toBe('es');
    expect(translator('es')('Bonjour','Hello','Hola')).toBe('Hola');
    expect(translator('es')('Bonjour','Hello')).toBe('Bonjour');
  });
});

describe('navigation language', () => {
  it.each(['fr', 'en', 'es'] as const)('keeps an explicit %s on menu and tracking links without cookies', (lang) => {
    for (const path of ['/commander/pi-pita', '/commander/pi-pita/suivi/fixture']) {
      const url = new URL(storefrontHref(path, lang, 'qr', '7'), 'https://fixture.test');
      expect(storefrontPageLang(path, url.searchParams, undefined, lang === 'es' ? 'fr-CA' : 'es-MX')).toBe(lang);
      expect(Object.fromEntries(url.searchParams)).toEqual({ lang, src: 'qr', table: '7' });
    }
  });

  it('uses each translated hub path and identifies Spanish as signup only', () => {
    for (const key of HUB_PAGE_KEYS) {
      const pair = HUB_PATHS[key];
      expect(languageDestination(pair.fr, 'en')).toBe(pair.en);
      expect(languageDestination(pair.en + '/', 'fr')).toBe(pair.fr);
      expect(languageDestination(pair.en, 'es')).toBe(PUBLIC_MERCHANT_SIGNUP_PATHS.es);
    }
  });

  it('keeps signup on signup and does not move console or unrelated paths', () => {
    for (const path of Object.values(PUBLIC_MERCHANT_SIGNUP_PATHS)) {
      for (const lang of ['fr', 'en', 'es'] as const) expect(languageDestination(path, lang)).toBe(PUBLIC_MERCHANT_SIGNUP_PATHS[lang]);
    }
    for (const path of ['/login', '/settings', '/hub-extra', '/hub/unknown', '/commander']) {
      expect(languageDestination(path, 'en')).toBeNull();
    }
  });
});
