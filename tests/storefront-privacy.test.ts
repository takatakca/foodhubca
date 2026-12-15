import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import CommanderLayout from '../app/commander/layout';
import { LEGAL_PATHS } from '../lib/foodhub/legal';
import { storefrontRequestLang } from '../lib/foodhub/storefront/request-language';

vi.mock('../lib/foodhub/storefront/request-language', () => ({ storefrontRequestLang: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/commander',
  useSearchParams: () => new URLSearchParams(),
}));

describe('public ordering layout', () => {
  it.each([
    ['fr', 'Politique de confidentialité', LEGAL_PATHS.privacy],
    ['en', 'Privacy policy', LEGAL_PATHS.privacy + '#en'],
    ['es', 'Política de privacidad', LEGAL_PATHS.privacy + '#es'],
  ] as const)('shows the %s policy link before the page content', async (lang, label, href) => {
    vi.mocked(storefrontRequestLang).mockResolvedValue(lang);
    const html = renderToStaticMarkup(await CommanderLayout({ children: createElement('main', null, 'Storefront content') }));
    const beforeContent = html.split('<main>')[0];
    expect(beforeContent).toContain(`href="${href}"`);
    expect(beforeContent).toMatch(new RegExp(`<a href="${href}"[^>]*>${label}</a>`));
  });
});
