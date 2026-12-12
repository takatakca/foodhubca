'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { sfLocale, sfText, type SfLang } from '@/lib/foodhub/storefront/i18n';
import { STOREFRONT_LANG_NAMES } from '@/lib/foodhub/storefront/language';

export function StorefrontLanguages({ lang }: { lang: SfLang }) {
  const path = usePathname();
  const search = useSearchParams();
  return (
    <nav data-storefront-language-selector aria-label={sfText(lang).languageLabel} className="mx-auto flex max-w-3xl flex-wrap justify-end gap-x-4 px-4 text-sm">
      {(Object.keys(STOREFRONT_LANG_NAMES) as SfLang[]).map((choice) => {
        const query = new URLSearchParams(search.toString());
        query.set('lang', choice);
        return <a key={choice} lang={sfLocale(choice)} hrefLang={sfLocale(choice)} href={`${path}?${query}`}
          aria-current={choice === lang ? 'true' : undefined} className={`inline-flex min-h-11 items-center ${choice === lang ? 'font-bold' : 'underline'}`}>
          {STOREFRONT_LANG_NAMES[choice]}
        </a>;
      })}
    </nav>
  );
}
