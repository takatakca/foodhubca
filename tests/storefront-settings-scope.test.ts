import { describe, expect, it } from 'vitest';
import { storefrontBrandsForActor, storefrontScopeError } from '../lib/foodhub/storefront/access';
import type { AuthUser } from '../lib/foodhub/auth';
import type { StorefrontInput, StorefrontSettings } from '../lib/foodhub/storefront/settings';

const brand = (locationCode: string) => ({
  enabled: false,
  slug: locationCode.toLowerCase(),
  locationCode,
  payOnline: true,
  payAtPickup: true,
  pickupMaxTotal: 150,
});

const before: StorefrontSettings = {
  enabled: false,
  brands: {
    Alpha: brand('A'),
    Beta: brand('B'),
  },
};

const actor = (locations: string[]): AuthUser => ({
  username: 'manager',
  name: 'Manager',
  source: 'dashboard',
  role: 'manager',
  locations,
});

describe('storefront settings kitchen scope', () => {
  it('shows only brands in a scoped actor kitchen', () => {
    expect(storefrontBrandsForActor(before, actor(['A'])).map(([name]) => name)).toEqual(['Alpha']);
    expect(storefrontBrandsForActor(before, actor([])).map(([name]) => name).sort()).toEqual(['Alpha', 'Beta']);
  });

  it('forbids a scoped actor from changing the global master switch', () => {
    const next: StorefrontInput = { enabled: true, brands: { Alpha: brand('A') } };
    expect(storefrontScopeError(actor(['A']), before, next)).toMatch(/all-location administrator/);
  });

  it('forbids editing an out-of-scope brand even by moving it into the actor kitchen', () => {
    const moved: StorefrontInput = { enabled: false, brands: { Beta: { ...brand('A'), slug: 'beta' } } };
    expect(storefrontScopeError(actor(['A']), before, moved)).toMatch(/outside your kitchen scope/);
  });

  it('allows an in-scope brand edit and allows all-location actors globally', () => {
    const scoped: StorefrontInput = { enabled: false, brands: { Alpha: { ...brand('A'), slug: 'alpha-new' } } };
    expect(storefrontScopeError(actor(['A']), before, scoped)).toBeNull();
    const global: StorefrontInput = { enabled: true, brands: { Beta: { ...brand('A'), slug: 'beta' } } };
    expect(storefrontScopeError(actor([]), before, global)).toBeNull();
  });
});
