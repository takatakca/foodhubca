export const PUBLIC_MERCHANT_SIGNUP_PATHS = {
  fr: '/hub/inscription',
  en: '/en/hub/signup',
  es: '/es/hub/registro',
} as const;

export function isMerchantSignupPath(pathname: string) {
  return Object.values(PUBLIC_MERCHANT_SIGNUP_PATHS).some(path => path === pathname);
}

export const FOOD_HUB_SIGNUP_SOURCE = 'foodhub.on2go.ca';
export const FOOD_HUB_SIGNUP_ENDPOINT = '/api/public/foodhub-signup';
