import type { Lang } from '../i18n';
import { isMerchantSignupPath, PUBLIC_MERCHANT_SIGNUP_PATHS } from './public-merchant-signup';

export type HubPageKey = 'landing' | 'pricing' | 'uber' | 'doordash' | 'skip' | 'kitchen' | 'phone';

export const HUB_PAGE_KEYS: HubPageKey[] = ['landing', 'pricing', 'uber', 'doordash', 'skip', 'kitchen', 'phone'];

export const HUB_PATHS: Record<HubPageKey, Record<'fr' | 'en', string>> = {
  landing: { fr: '/hub', en: '/en/hub' },
  pricing: { fr: '/hub/tarifs', en: '/en/hub/pricing' },
  uber: { fr: '/hub/integrations/uber-eats-clover', en: '/en/hub/integrations/uber-eats-clover' },
  doordash: { fr: '/hub/integrations/doordash-clover', en: '/en/hub/integrations/doordash-clover' },
  skip: { fr: '/hub/integrations/skipthedishes-clover', en: '/en/hub/integrations/skipthedishes-clover' },
  kitchen: { fr: '/hub/ecran-de-cuisine-clover', en: '/en/hub/clover-kitchen-display' },
  phone: { fr: '/hub/telephone-ia-restaurant', en: '/en/hub/ai-phone-for-restaurants' },
};

// Only the signup form has a Spanish Hub route. Label that option explicitly on bilingual pages.
export function languageDestination(pathname: string, lang: Lang): string | null {
  const path = pathname.replace(/\/+$/, '');
  if (isMerchantSignupPath(path)) return PUBLIC_MERCHANT_SIGNUP_PATHS[lang];
  for (const pair of Object.values(HUB_PATHS)) {
    if (path === pair.fr || path === pair.en) return lang === 'es' ? PUBLIC_MERCHANT_SIGNUP_PATHS.es : pair[lang];
  }
  return null;
}
