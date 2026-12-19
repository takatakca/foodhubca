// Relay agent 1.9.0: a screen that is down gets back up by itself, and says why it is down.
//   - Skip's real sign-in page (its identity realm on api.skipthedishes.com) is a sign-in page, not a blank screen.
//   - With no tab on the assigned portal, only an EMPTY tab is taken over; a tab on another site is never replaced.
//   - A page that keeps failing is retried less and less often instead of every 40 s.
//   - Each browser container keeps one host name, so Chromium recognizes its own stale profile lock after a redeploy.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module without types
import { isEmptyTab, matchScreenPage, recoveryTab, recoveryWaitChecks } from '../deploy/screens/agent/commands.mjs';
// @ts-expect-error plain ESM module without types
import { buildCompose, screenHostname, validateScreens } from '../deploy/screens/generate-lib.mjs';
// @ts-expect-error plain ESM module without types
import { isAssignedLoginPage } from '../deploy/screens/agent/login-fill.mjs';

const SKIP_PORTAL = 'https://restaurants.skipthedishes.com/';
const SKIP_SIGN_IN = 'https://api.skipthedishes.com/auth/realms/SkipTheDishes/protocol/openid-connect/auth';

describe('Skip sign-in page', () => {
  it('recognizes the identity realm both portal hosts redirect a signed-out screen to', () => {
    expect(matchScreenPage(SKIP_PORTAL, `${SKIP_SIGN_IN}?client_id=restaurant-portal&response_type=code`)).toEqual({ state: 'login', priority: 1 });
    expect(matchScreenPage('https://restaurant.skipthedishes.com/', SKIP_SIGN_IN)).toEqual({ state: 'login', priority: 1 });
    expect(matchScreenPage(SKIP_PORTAL, 'https://api.skipthedishes.com/auth/realms/SkipTheDishes/login-actions/authenticate')).toEqual({ state: 'login', priority: 1 });
    expect(isAssignedLoginPage('skip', SKIP_PORTAL, SKIP_SIGN_IN)).toBe(true);
  });

  it('accepts nothing else on that host, no look-alike, and no other platform’s screen', () => {
    for (const url of [
      'https://api.skipthedishes.com/', 'https://api.skipthedishes.com/v1/orders', 'https://api.skipthedishes.com/auth/realms/Other/protocol/openid-connect/auth',
      'https://api.skipthedishes.com:8443/auth/realms/SkipTheDishes/x', 'http://api.skipthedishes.com/auth/realms/SkipTheDishes/x',
      'https://api.skipthedishes.com.evil.test/auth/realms/SkipTheDishes/x', 'https://evil.test/auth/realms/SkipTheDishes/x',
    ]) {
      expect(matchScreenPage(SKIP_PORTAL, url), url).toBeNull();
      expect(isAssignedLoginPage('skip', SKIP_PORTAL, url), url).toBe(false);
    }
    expect(matchScreenPage('https://merchants.ubereats.com/orders', SKIP_SIGN_IN)).toBeNull();
    expect(matchScreenPage('https://merchant-portal.doordash.com/', SKIP_SIGN_IN)).toBeNull();
    expect(isAssignedLoginPage('uber', 'https://merchants.ubereats.com/orders', SKIP_SIGN_IN)).toBe(false);
  });
});

describe('recovery without a followed tab', () => {
  it('knows an empty tab: blank, a browser error page, the new-tab page', () => {
    for (const url of ['', null, undefined, 'about:blank', 'chrome-error://chromewebdata/', 'chrome://newtab/', 'chrome://new-tab-page']) expect(isEmptyTab(url), String(url)).toBe(true);
    for (const url of ['https://merchants.ubereats.com/orders', 'https://accounts.google.com/', 'chrome://settings/', 'about:blankx', 'data:text/html,x']) expect(isEmptyTab(url), url).toBe(false);
  });

  it('opens a tab when the browser has none and takes over an empty one', () => {
    expect(recoveryTab([])).toEqual({ kind: 'open' });
    expect(recoveryTab(undefined)).toEqual({ kind: 'open' });
    expect(recoveryTab(['about:blank'])).toEqual({ kind: 'adopt', index: 0 });
    expect(recoveryTab(['chrome-error://chromewebdata/', 'chrome://newtab/'])).toEqual({ kind: 'adopt', index: 0 });
    // The browser's own pages are not a site: the empty tab next to them can be used, they are left as they are.
    expect(recoveryTab(['chrome://settings/', 'about:blank'])).toEqual({ kind: 'adopt', index: 1 });
  });

  it('never replaces or crowds a tab that is on another site, and names only its host', () => {
    expect(recoveryTab(['https://accounts.google.com/v3/signin/identifier?continue=secret#frag'])).toEqual({ kind: 'none', host: 'accounts.google.com' });
    expect(recoveryTab(['about:blank', 'https://unknown-identity.example.test/login?token=secret'])).toEqual({ kind: 'none', host: 'unknown-identity.example.test' });
    expect(JSON.stringify(recoveryTab(['https://x.example.test/a/b?c=secret']))).not.toMatch(/secret|\/a\/b/);
  });
});

describe('recovery pace', () => {
  it('waits 2 bad checks first, then doubles, and never more than 30', () => {
    expect([0, 1, 2, 3, 4, 5, 50].map((n) => recoveryWaitChecks(n))).toEqual([2, 4, 8, 16, 30, 30, 30]);
    for (const odd of [-1, NaN, undefined, null, Infinity]) expect(recoveryWaitChecks(odd as number)).toBe(2);
    // Two days of a page that never loads: under 300 reloads instead of the 4,320 a fixed 40 s pace allows.
    let checks = 0, reloads = 0;
    while (checks < 2 * 24 * 180) { checks += recoveryWaitChecks(reloads); reloads++; }
    expect(reloads).toBeLessThan(300);
  });
});

describe('browser container host name', () => {
  it('is fixed, unique per screen and a valid host name', () => {
    const { screens } = validateScreens([
      { id: 's01', platform: 'doordash', name: 'DoorDash 1' }, { id: 's09', platform: 'uber', name: 'Uber Eats 1' },
      { id: 'Front_Counter', platform: 'skip', name: 'Skip' },
    ]) as { screens: any[] };
    const services = buildCompose(screens).services;
    expect([services.s01.hostname, services.s09.hostname, services['front-counter'].hostname]).toEqual(['fh-s01', 'fh-s09', 'fh-front-counter']);
    expect(buildCompose(screens).services.s01.hostname).toBe('fh-s01');
    for (const name of ['s01-agent', 's09-agent', 'gateway']) expect(services[name].hostname).toBeUndefined(); // agents share the browser's network
    for (const odd of ['a_b', '--x--', 'UPPER', 'x'.repeat(90)]) expect(screenHostname(odd)).toMatch(/^fh-[a-z0-9]([a-z0-9-]{0,58}[a-z0-9])?$/);
  });
});
