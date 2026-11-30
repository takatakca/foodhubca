import { MerchantSignup, merchantSignupMetadata } from '@/components/public-hub/merchant-signup';

export const dynamic = 'force-dynamic';

export function generateMetadata() {
  return merchantSignupMetadata('en');
}

export default function Page() {
  return <MerchantSignup lang="en" />;
}
