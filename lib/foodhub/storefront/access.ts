import { inScope, type AuthUser } from '../auth';
import type { StorefrontInput, StorefrontSettings } from './settings';

export function storefrontBrandsForActor<T extends StorefrontSettings>(settings: T, actor: AuthUser) {
  return Object.entries(settings.brands).filter(([, brand]) => inScope(actor, brand.locationCode));
}

export function storefrontScopeError(actor: AuthUser, before: StorefrontSettings, next: StorefrontInput): string | null {
  if (!actor.locations.length) return null;
  if (next.enabled !== before.enabled) return 'Only an all-location administrator can change the storefront master switch.';
  for (const [name, brand] of Object.entries(next.brands)) {
    const prior = before.brands[name];
    if (!prior || !inScope(actor, prior.locationCode) || !inScope(actor, brand.locationCode)) {
      return `${name}: this ordering page is outside your kitchen scope.`;
    }
  }
  return null;
}
