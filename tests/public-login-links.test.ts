import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LoginView } from '../app/login/login-view';
import { loginLinkError } from '../app/login/link-error';
import { I18nProvider } from '../lib/i18n/client';
import { LEGAL_PATHS } from '../lib/foodhub/legal';

describe('public login links', () => {
  it.each(['fr', 'en'] as const)('keeps the current language for help and privacy (%s)', (lang) => {
    const children = createElement(LoginView, {
      next: '/', error: null, firstRun: false, recovery: false, needsKey: false, legalLinks: LEGAL_PATHS,
    });
    const html = renderToStaticMarkup(createElement(I18nProvider, { lang } as ComponentProps<typeof I18nProvider>, children));
    const section = lang === 'en' ? '#en' : '';
    expect(html).toContain('href="/legal/support' + section + '"');
    expect(html).toContain('href="/legal/privacy' + section + '"');
  });

  it('handles repeated parameters without reflecting untrusted sign-in instructions', () => {
    expect(loginLinkError(undefined)).toBeNull();
    const invalid = 'Lien invalide. / Invalid link.';
    expect(loginLinkError(['a', 'b'])).toBe(invalid);
    expect(loginLinkError('Unexpected instructions')).toBe(invalid);
    for (const error of [invalid, 'Ce lien a expiré ou a déjà servi. / This link expired or was already used.', 'Accès désactivé. / Access removed.']) {
      expect(loginLinkError(error)).toBe(error);
    }
  });
});
