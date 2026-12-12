import { sfText, type SfLang } from '@/lib/foodhub/storefront/i18n';

export function StorefrontPrivacyLink({ lang, privacyPath, newTab = false }: { lang: SfLang; privacyPath: string; newTab?: boolean }) {
  const t = sfText(lang);
  // The published policy has a stable English anchor. The canonical URL works for every version.
  const href = lang === 'en' ? privacyPath + '#en' : privacyPath;
  return (
    <a href={href} referrerPolicy="no-referrer" target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener noreferrer' : undefined}
      className="inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-2">
      {t.privacyPolicy}
      {newTab && <><span aria-hidden="true">↗</span><span className="sr-only"> ({t.opensNewTab})</span></>}
    </a>
  );
}
