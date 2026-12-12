import type { Metadata } from 'next';
import { sfLang } from '@/lib/foodhub/storefront/i18n';
import { getStorefrontSettings, liveOrderingPages } from '@/lib/foodhub/storefront/settings';

export const dynamic = 'force-dynamic';

// /commander with no restaurant in the address: the list of the ordering pages that are live right now (or a plain
// "none open" message). Public like every /commander page (proxy.ts); before this page existed the address fell through
// to the console's sign-in screen, which means nothing to a customer. Never indexed: each brand page is.
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const lang = sfLang(one((await searchParams).lang));
  return { title: lang === 'fr' ? 'Commander en ligne' : 'Order online', robots: { index: false, follow: true } };
}

export default async function CommanderIndex({ searchParams }: Props) {
  const lang = sfLang(one((await searchParams).lang));
  const pages = liveOrderingPages(await getStorefrontSettings());
  const fr = lang === 'fr';
  return (
    <main className="mx-auto max-w-lg px-4 py-10" lang={fr ? 'fr-CA' : 'en-CA'}>
      <h1 className="text-2xl font-extrabold">{fr ? 'Commander en ligne' : 'Order online'}</h1>
      {pages.length ? (
        <>
          <p className="sf-muted mt-2">{fr ? 'Choisissez un restaurant.' : 'Choose a restaurant.'}</p>
          <ul className="mt-5 flex flex-col gap-3">
            {pages.map((p) => (
              <li key={p.slug}><a className="sf-card flex min-h-14 items-center justify-between gap-3 px-5 py-4 font-bold no-underline" href={`/commander/${p.slug}${fr ? '' : '?lang=en'}`}><span>{p.brandName}</span><span aria-hidden="true">→</span></a></li>
            ))}
          </ul>
        </>
      ) : (
        <div className="sf-card mt-5 p-6"><p className="sf-muted">{fr ? 'Aucune page de commande en ligne n’est ouverte pour le moment.' : 'No online ordering page is open right now.'}</p></div>
      )}
      <p className="mt-6 text-sm"><a className="sf-muted underline" href={fr ? '/commander?lang=en' : '/commander'} hrefLang={fr ? 'en' : 'fr'}>{fr ? 'English' : 'Français'}</a></p>
    </main>
  );
}
