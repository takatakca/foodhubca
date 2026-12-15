import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { isAssignedLoginPage, isGoogleSignInPage, loginCredentials, loginRoute } from '../deploy/screens/agent/login-fill.mjs';
// @ts-expect-error plain ESM module without types
import { buildCompose, envTemplate, validateScreens } from '../deploy/screens/generate-lib.mjs';

describe('login-fill guards', () => {
  it('only the assigned provider login page', () => {
    expect(isAssignedLoginPage('doordash', 'https://merchant-portal.doordash.com/', 'https://identity.doordash.com/auth')).toBe(true);
    expect(isAssignedLoginPage('doordash', 'https://merchant-portal.doordash.com/', 'https://auth.uber.com/v2/')).toBe(false);
    expect(isAssignedLoginPage('ubereats', 'https://merchants.ubereats.com/orders', 'https://merchants.ubereats.com/orders')).toBe(false);
    expect(isAssignedLoginPage('skip', 'https://restaurants.skipthedishes.com/', 'https://restaurants.skipthedishes.com/sign-in')).toBe(true);
    // Skip's signed-out redirect lands on the singular sign-in host at its root (s15/s16 blank, 2026-12-15).
    expect(isAssignedLoginPage('skip', 'https://restaurants.skipthedishes.com/', 'https://restaurant.skipthedishes.com/')).toBe(true);
    expect(isAssignedLoginPage('skip', 'https://restaurants.skipthedishes.com/', 'https://restaurant.skipthedishes.com/restaurant/abc/home')).toBe(false);
    expect(isAssignedLoginPage('doordash', 'https://merchant-portal.doordash.com/', 'https://accounts.google.com/signin')).toBe(false);
  });
  it('google route predicate and route selection', () => {
    expect(isGoogleSignInPage('https://accounts.google.com/o/oauth2/v2/auth?x=1')).toBe(true);
    expect(isGoogleSignInPage('https://accounts.google.com.evil.example/')).toBe(false);
    expect(isGoogleSignInPage('http://accounts.google.com/')).toBe(false);
    expect(loginRoute('doordash', {})).toBe('auto');
    expect(loginRoute('uber', { FOODHUB_UBER_LOGIN_ROUTE: 'google' })).toBe('google');
    expect(loginRoute('skip', { FOODHUB_SKIP_LOGIN_ROUTE: 'provider' })).toBe('provider');
    expect(loginRoute('skip', { FOODHUB_SKIP_LOGIN_ROUTE: 'nonsense' })).toBe('auto');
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
    expect(env.FOODHUB_DOORDASH_LOGIN_ROUTE).toContain('FOODHUB_DOORDASH_LOGIN_ROUTE');
    expect(envTemplate(v.screens)).toContain('FOODHUB_SKIP_PASSWORD=');
  });
});
