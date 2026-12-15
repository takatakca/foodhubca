// Commands Food Hub hands a relay agent in its heartbeat answer (contract v2.1, docs/ORDER_SCREENS_RESCUE.md):
//   reload — reload the page (Android: bring the order app back to the front);
//   open   — go to `url`, a platform's merchant page (its sign-in page while signed out). Sent when the owner sets up a
//            screen, switches its channel or taps "Sign-in page". Only the platforms' own https sites are accepted (the
//            same list as Food Hub's allowedScreenUrl); anything else is refused and never opened.
// Pure, shared by agent.mjs (web) and android.mjs (Android), tested in tests/screens-relay-commands.test.ts.

import { currentPortalEntry, PORTAL_ENTRY } from './portals.mjs';

export const ALLOWED_HOSTS = Object.freeze(['doordash.com', 'ubereats.com', 'uber.com', 'skipthedishes.com']);

/** The platforms' Android order apps (same names as generate-lib.mjs PLATFORMS), by site. */
export const ORDER_APPS = Object.freeze({
  'doordash.com': 'com.dd.ddmerchant',
  'ubereats.com': 'com.uber.restaurants',
  'uber.com': 'com.uber.restaurants',
  'skipthedishes.com': 'ca.skipthedishes.dashboard',
});

function siteOf(raw) {
  try {
    const u = new URL(String(raw ?? ''));
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return ALLOWED_HOSTS.find((h) => u.hostname === h || u.hostname.endsWith(`.${h}`)) ?? null;
  } catch { return null; }
}

/** True when `url` is https on one of the platforms' own sites, with no user name or password. */
export const allowedUrl = (url) => siteOf(url) !== null;

/** The Android order app to launch for a platform address, or null. */
export const packageForUrl = (url) => { const s = siteOf(url); return s ? ORDER_APPS[s] : null; };

const MERCHANT_HOSTS = new Set(['order.doordash.com', 'merchant-portal.doordash.com', 'merchants.ubereats.com',
  'merchants-beta.ubereats.com', 'restaurant-dashboard.uber.com', 'restaurants.skipthedishes.com',
  // Skip's sign-in page is the singular host; the plural portal redirects signed-out screens there.
  // Without it s15/s16 reported blank forever and login-fill was refused (2026-12-15).
  'restaurant.skipthedishes.com']);
const LOGIN_HOSTS = ['auth.uber.com', 'identity.doordash.com'];
const LOGIN_PATH = /\/(login|signin|sign-in|log-in|auth)(\/|$)/i;

function webAddress(raw) {
  try {
    const url = new URL(raw);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

/** Only the authenticated hub's current provider/origin for this slot can change what the agent observes.
 * No path, query, or credential from this read-only response can become a navigation command.
 * undefined = unsupported or malformed response (legacy hub); null = no merchant target for this assignment. */
export function assignmentTarget(assignment, screenId, installedUrl, installedPlatform) {
  if (!assignment || assignment.id !== screenId) return undefined;
  const { platform, origin } = assignment;
  if (!Object.hasOwn(PORTAL_ENTRY, platform) && platform !== 'other') return undefined;
  const canonical = PORTAL_ENTRY[platform];
  const app = canonical && packageForUrl(canonical);
  if (origin !== null && (!allowedUrl(origin) || new URL(origin).origin !== origin || (app && packageForUrl(origin) !== app))) return undefined;
  const local = webAddress(installedUrl);
  const localApp = packageForUrl(installedUrl);
  const initialPlatform = installedPlatform === 'uber' ? 'ubereats' : installedPlatform;
  // Earlier kit versions omitted SCREEN_PLATFORM. Their customized, non-provider origins lack a verified binding.
  if (local && (local.origin === origin || (!localApp && initialPlatform === platform))) return installedUrl;
  if (origin && (!canonical || new URL(canonical).origin !== origin)) return origin;
  if (app && localApp === app) return installedUrl;
  return canonical ?? null;
}

/** A known official assignment also constrains an explicit open (e.g. a misconfigured server override). */
export function assignedOpenAllowed(assignment, url) {
  if (assignment === undefined) return true; // The explicit command still uses the older official-site allowlist.
  if (!assignment) return false;
  if (assignment.platform === 'other') return !!assignment.origin && webAddress(url)?.origin === assignment.origin;
  const expectedApp = packageForUrl(PORTAL_ENTRY[assignment.platform]);
  return !!expectedApp && expectedApp === packageForUrl(url);
}

/** Match the configured origin or a known merchant/sign-in redirect for the same provider. */
export function matchScreenPage(startUrl, pageUrl) {
  const start = webAddress(startUrl);
  const page = webAddress(pageUrl);
  if (!start || !page) return null;
  const identityHost = LOGIN_HOSTS.includes(page.hostname);
  // Skip's singular sign-in host serves the form at its root; a signed-in path there is not a login page.
  const skipSignIn = page.hostname === 'restaurant.skipthedishes.com' && /^\/(login|signin|sign-in)?\/?$/.test(page.pathname);
  const login = LOGIN_PATH.test(page.pathname) || identityHost || skipSignIn;
  const state = login ? 'login' : 'ok';
  if (start.origin === page.origin) return { state, priority: start.pathname === page.pathname ? 3 : 2 };
  const provider = packageForUrl(start);
  if (provider && provider === packageForUrl(page) && (identityHost || MERCHANT_HOSTS.has(page.hostname) || login || (page.hostname === 'www.doordash.com' && /^\/merchant\/login\/?$/.test(page.pathname)))) return { state, priority: 1 };
  return null;
}

/**
 * The commands meant for this screen, in order: { kind: 'reload' } | { kind: 'login-fill' } | { kind: 'open', url } |
 * { kind: 'refused', reason } (an open to anything but a platform site, or a kind this agent does not know).
 */
export function commandsFor(body, screenId) {
  const list = Array.isArray(body?.commands) ? body.commands : [];
  return list.filter((c) => c && c.id === screenId).map((c) => {
    if (c.kind === 'reload') return { kind: 'reload' };
    if (c.kind === 'login-fill') return { kind: 'login-fill' };
    if (c.kind === 'open') return allowedUrl(c.url) ? { kind: 'open', url: currentPortalEntry(null, String(c.url)) } : { kind: 'refused', reason: `open refused (not a platform address): ${String(c.url ?? '').slice(0, 80)}` };
    return { kind: 'refused', reason: `unknown command: ${String(c.kind ?? '').slice(0, 20)}` };
  });
}
