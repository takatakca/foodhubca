import { headers } from 'next/headers';
import { PUBLIC_LANG_HEADER } from '../public-site';
import { sfLang } from './i18n';

/** The proxy resolves an explicit choice, saved preference and browser language once for all storefront pages. */
export async function storefrontRequestLang() {
  return sfLang((await headers()).get(PUBLIC_LANG_HEADER));
}
