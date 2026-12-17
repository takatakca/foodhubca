import { storefrontRequestLang } from '@/lib/foodhub/storefront/request-language';
import { sfLocale, sfText } from '@/lib/foodhub/storefront/i18n';

// An ordering address that does not exist, or whose page is switched off (app/commander/[slug]/page.tsx → notFound()).
// Shown in the page's own language (proxy.ts fixes it from ?lang), inside the storefront shell: a customer never lands
// on the framework's bare English "404".
export default async function CommanderNotFound() {
  const lang = await storefrontRequestLang();
  const t = sfText(lang);
  return (
    <main className="mx-auto max-w-lg px-4 py-10" lang={sfLocale(lang)}>
      <div className="sf-card p-6">
        <h1 className="text-xl font-extrabold">{t.pageNotFound}</h1>
        <p className="sf-muted mt-2">{t.errors.notFound}</p>
      </div>
    </main>
  );
}
