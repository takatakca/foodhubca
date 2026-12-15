import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { isAssignedLoginPage, loginCredentials } from '../deploy/screens/agent/login-fill.mjs';
// @ts-expect-error plain ESM module without types
import { buildCompose, envTemplate, validateScreens } from '../deploy/screens/generate-lib.mjs';

describe('login-fill guards', () => {
  it('only the assigned provider login page', () => {
    expect(isAssignedLoginPage('doordash', 'https://merchant-portal.doordash.com/', 'https://identity.doordash.com/auth')).toBe(true);
    expect(isAssignedLoginPage('doordash', 'https://merchant-portal.doordash.com/', 'https://auth.uber.com/v2/')).toBe(false);
    expect(isAssignedLoginPage('ubereats', 'https://merchants.ubereats.com/orders', 'https://merchants.ubereats.com/orders')).toBe(false);
    expect(isAssignedLoginPage('skip', 'https://restaurants.skipthedishes.com/', 'https://restaurants.skipthedishes.com/sign-in')).toBe(true);
  });
  it('reads only the assigned secret env names', () => {
    const env = { FOODHUB_DOORDASH_USERNAME: 'owner@example.ca', FOODHUB_DOORDASH_PASSWORD: 'x' };
    expect(loginCredentials('doordash', env)?.username).toBe('owner@example.ca');
    expect(loginCredentials('skip', env)).toBeNull();
  });
  it('compose passes only that platform secret names to its agent', () => {
    const v = validateScreens([{ id: 's01', platform: 'doordash', name: 'DoorDash 1', mode: 'web' }]);
    const env = buildCompose(v.screens).services['s01-agent'].environment;
    expect(env.FOODHUB_DOORDASH_PASSWORD).toContain('FOODHUB_DOORDASH_PASSWORD');
    expect(env.FOODHUB_UBER_PASSWORD).toBeUndefined();
    expect(envTemplate(v.screens)).toContain('FOODHUB_SKIP_PASSWORD=');
  });
});
