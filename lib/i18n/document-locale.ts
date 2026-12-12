import { headers } from 'next/headers';
import { PUBLIC_LANG_HEADER } from '../foodhub/public-site';
import { locale, type Lang } from './index';

/** A public ordering page can support a language independently of the merchant console. */
export async function documentLocale(consoleLang: Lang): Promise<string> {
  const pageLang = (await headers()).get(PUBLIC_LANG_HEADER);
  return pageLang === 'es' ? 'es' : locale(consoleLang);
}
