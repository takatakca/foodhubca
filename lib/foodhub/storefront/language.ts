// The ordering pages have a separate language preference from the merchant console.
import type { SfLang } from './i18n';

export const STOREFRONT_LANG_COOKIE = 'sf_lang';
export const STOREFRONT_LANG_NAMES = { fr: 'Français', en: 'English', es: 'Español' } as const;

export function supportedStorefrontLang(raw: string | null | undefined): SfLang | undefined {
  const primary = raw?.trim().toLowerCase().split('-')[0];
  return primary === 'fr' || primary === 'en' || primary === 'es' ? primary : undefined;
}

export function preferredStorefrontLang(query: string | null, saved?: string, browser?: string | null): SfLang {
  const selected = supportedStorefrontLang(query) ?? supportedStorefrontLang(saved);
  if (selected) return selected;
  let best: SfLang = 'fr';
  let weight = 0;
  for (const entry of (browser ?? '').split(',')) {
    const [tag, ...parameters] = entry.trim().split(';');
    const lang = supportedStorefrontLang(tag);
    const quality = parameters.map((p) => p.trim()).find((p) => /^q=/i.test(p));
    const q = quality ? Number(quality.slice(2)) : 1;
    if (lang && q > weight && q <= 1) { best = lang; weight = q; }
  }
  return best;
}

/** Language of an ordering page, including the directory and tracking links. */
export function storefrontPageLang(pathname: string, search: URLSearchParams, saved?: string, browser?: string | null) {
  if (pathname !== '/commander' && !pathname.startsWith('/commander/')) return null;
  return preferredStorefrontLang(search.get('lang'), saved, browser);
}

/** Carry the ordering language and attribution between directory, menu and tracking pages. */
export function storefrontHref(path: string, lang: SfLang, src?: string, table?: string): string {
  const params = new URLSearchParams();
  if (lang !== 'fr') params.set('lang', lang);
  if (src) params.set('src', src);
  if (src === 'qr' && table) params.set('table', table);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
