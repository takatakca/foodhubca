import type { Metadata } from 'next';
import { cleanSrc } from '@/lib/foodhub/storefront/cart';
import { sfLocale, sfText } from '@/lib/foodhub/storefront/i18n';
import { storefrontHref } from '@/lib/foodhub/storefront/language';
import { storefrontRequestLang } from '@/lib/foodhub/storefront/request-language';
import { getStorefrontSettings, liveOrderingPages } from '@/lib/foodhub/storefront/settings';

export const dynamic = 'force-dynamic';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata(): Promise<Metadata> {
  return { title: sfText(await storefrontRequestLang()).orderOnline, robots: { index: false, follow: true } };
}

export default async function CommanderIndex({ searchParams }: Props) {
  const lang = await storefrontRequestLang();
  const t = sfText(lang);
  const sp = await searchParams;
  const src = cleanSrc(one(sp.src));
  const table = one(sp.table)?.match(/^\d{1,3}$/)?.[0];
  const pages = liveOrderingPages(await getStorefrontSettings());
  return (
    <main className="mx-auto max-w-lg px-4 py-10" lang={sfLocale(lang)}>
      <h1 className="text-2xl font-extrabold">{t.orderOnline}</h1>
      {pages.length ? (
        <>
          <p className="sf-muted mt-2">{t.chooseRestaurant}</p>
          <ul className="mt-5 flex flex-col gap-3">
            {pages.map((p) => (
              <li key={p.slug}><a className="sf-card flex min-h-14 items-center justify-between gap-3 px-5 py-4 font-bold no-underline" href={storefrontHref(`/commander/${p.slug}`, lang, src, table)}><span>{p.brandName}</span><span aria-hidden="true">→</span></a></li>
            ))}
          </ul>
        </>
      ) : (
        <div className="sf-card mt-5 p-6"><p className="sf-muted">{t.noRestaurants}</p></div>
      )}
    </main>
  );
}
