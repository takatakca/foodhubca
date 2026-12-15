import { MerchantSignup, merchantSignupMetadata } from '@/components/public-hub/merchant-signup';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return merchantSignupMetadata('es');
}

export default function Page() {
  return <MerchantSignup lang="es" />;
}
