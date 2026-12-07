import { describe, expect, it } from 'vitest';
import { browserLang, isLang, locale, translator } from '../lib/i18n';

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
