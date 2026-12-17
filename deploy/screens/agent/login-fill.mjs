// Owner-authorized platform sign-in inside ONE assigned relay screen (Matt, 2026-12-14).
// Credentials arrive only as secret environment variables on the relay host. This module never logs,
// returns, or persists them. It acts only on the assigned provider's own HTTPS login page — or, on the
// Google route, on accounts.google.com reached by clicking that page's own "Continue with Google"
// button during this same invocation — and hard-stops on any MFA / verification-code step.
//
// Route (FOODHUB_<PLATFORM>_LOGIN_ROUTE, optional, not a secret):
//   auto (default) — provider form first; if the provider rejects it and a Google button is present,
//                    fall back to the Google route with the same env credentials.
//   google         — Google button first (accounts whose password is the Google password).
//   provider       — provider form only, never Google.
// 2026-12-15 live evidence behind this: DoorDash Connecter was rejected on the provider form,
// Uber/Skip got no fill at all (Uber's button is "Next", Skip's sign-in host was unmatched).
import { allowedUrl, matchScreenPage, packageForUrl } from './commands.mjs';
import { PORTAL_ENTRY } from './portals.mjs';

export const LOGIN_ENV = Object.freeze({
  doordash: ['FOODHUB_DOORDASH_USERNAME', 'FOODHUB_DOORDASH_PASSWORD'],
  ubereats: ['FOODHUB_UBER_USERNAME', 'FOODHUB_UBER_PASSWORD'],
  uber: ['FOODHUB_UBER_USERNAME', 'FOODHUB_UBER_PASSWORD'],
  skip: ['FOODHUB_SKIP_USERNAME', 'FOODHUB_SKIP_PASSWORD'],
});

const ROUTE_ENV = Object.freeze({
  doordash: 'FOODHUB_DOORDASH_LOGIN_ROUTE',
  ubereats: 'FOODHUB_UBER_LOGIN_ROUTE',
  uber: 'FOODHUB_UBER_LOGIN_ROUTE',
  skip: 'FOODHUB_SKIP_LOGIN_ROUTE',
});

export function loginPlatform(platform) {
  return platform === 'uber' ? 'ubereats' : platform;
}

export function loginCredentials(platform, env = process.env) {
  const names = LOGIN_ENV[platform];
  if (!names) return null;
  const username = String(env[names[0]] ?? '').trim();
  const password = String(env[names[1]] ?? '');
  return username && password ? { username, password } : null;
}

export function loginRoute(platform, env = process.env) {
  const name = ROUTE_ENV[platform];
  const value = name ? String(env[name] ?? '').trim().toLowerCase() : '';
  return value === 'google' || value === 'provider' ? value : 'auto';
}

/** True only for the assigned provider's own login page. */
export function isAssignedLoginPage(platform, startUrl, pageUrl) {
  const p = loginPlatform(platform);
  if (!PORTAL_ENTRY[p] || !allowedUrl(pageUrl)) return false;
  if (packageForUrl(pageUrl) !== packageForUrl(PORTAL_ENTRY[p])) return false;
  return matchScreenPage(startUrl || PORTAL_ENTRY[p], pageUrl)?.state === 'login';
}

/** True only for Google's own sign-in host. Filling there additionally requires the Google-button
 *  click in this invocation (see googleFill) — this predicate alone never authorizes a fill. */
export function isGoogleSignInPage(pageUrl) {
  try {
    const u = new URL(String(pageUrl ?? ''));
    return u.protocol === 'https:' && u.hostname === 'accounts.google.com' && !u.username && !u.password;
  } catch { return false; }
}

const MFA_RE = /(verification code|one[- ]time code|security code|authenticator|two[- ]factor|2fa|enter (the )?code|code de vérification|code de securite|code de sécurité|verify it'?s you|2-step verification|tap yes|check your phone|confirmez que c'est vous|validation en 2 étapes)/i;

export async function pageNeedsMfa(page) {
  const text = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  if (MFA_RE.test(text)) return true;
  const otp = page.locator('input[autocomplete="one-time-code"], input[name*="otp" i], input[name*="code" i][type="text"], input[inputmode="numeric"]');
  return (await otp.count().catch(() => 0)) > 0 && !(await page.locator('input[type="password"]').count().catch(() => 0));
}

async function firstVisible(page, selectors) {
  for (const selector of selectors) {
    const loc = page.locator(selector).first();
    if (await loc.isVisible().catch(() => false)) return loc;
  }
  return null;
}

// Exact-text buttons only. Playwright's :has-text() is a substring match, so the old
// button:has-text("Continue") could click "Continue with Google" instead of the form's Continue,
// and button:has-text("Log in") could click "Log in with Google" — a rejected/no fill either way.
const exactButton = (label) => `button:text-is("${label}"), [role="button"]:text-is("${label}")`;
const NEXT_SELECTORS = [
  ...['Next', 'Continue', 'Continuer', 'Suivant'].map(exactButton),
  'button[type="submit"]:not(:has-text("Google"))',
];
const SUBMIT_SELECTORS = [
  ...['Log In', 'Log in', 'Sign in', 'Sign In', 'Se connecter', 'Connexion', 'Next', 'Continue', 'Continuer'].map(exactButton),
  'button[type="submit"]:not(:has-text("Google"))',
];
const GOOGLE_BUTTON_SELECTORS = [
  'button:has-text("Continue with Google")', 'button:has-text("Continuer avec Google")',
  'button:has-text("Sign in with Google")', 'button:has-text("Se connecter avec Google")',
  'button:has-text("Log in with Google")', '[role="button"]:has-text("Google")',
  'a:has-text("Continue with Google")', 'a:has-text("Continuer avec Google")',
];
const USER_SELECTORS = [
  'input[type="email"]', 'input[autocomplete="username"]', 'input[autocomplete="email"]',
  'input[name*="email" i]', 'input[name*="user" i]', 'input[id*="email" i]', 'input[id*="user" i]',
  // Uber's auth form: PHONE_NUMBER_or_EMAIL_ADDRESS, type text/tel, no "user" anywhere.
  'input[name*="phone" i]', 'input[id*="phone" i]', 'input[type="tel"]',
  'input[placeholder*="email" i]', 'input[placeholder*="courriel" i]',
];
const PASS_SELECTORS = ['input[type="password"]', 'input[autocomplete="current-password"]'];

async function fillProviderForm(page, creds) {
  const userField = await firstVisible(page, USER_SELECTORS);
  let passField = await firstVisible(page, PASS_SELECTORS);
  if (!userField && !passField) return 'no-form';
  if (userField) {
    const current = await userField.inputValue().catch(() => '');
    if (current.trim().toLowerCase() !== creds.username.toLowerCase()) await userField.fill(creds.username);
  }
  if (!passField) {
    const next = await firstVisible(page, NEXT_SELECTORS);
    if (next) await next.click({ timeout: 5000 });
    await page.waitForTimeout(1500);
    if (await pageNeedsMfa(page)) return 'mfa';
    passField = await firstVisible(page, PASS_SELECTORS);
  }
  if (!passField) return 'no-form';
  await passField.fill(creds.password);
  const submit = await firstVisible(page, SUBMIT_SELECTORS);
  if (submit) await submit.click({ timeout: 5000 });
  else await passField.press('Enter');
  await page.waitForTimeout(4000);
  if (await pageNeedsMfa(page)) return 'mfa';
  return 'submitted';
}

/**
 * Google route: click the provider page's own Google button, then fill only on
 * accounts.google.com (same tab or its popup). Returns submitted | mfa | no-google-button |
 * no-form | failed. Never fills a Google page that was already open before the click.
 */
async function googleFill(page, creds) {
  if (!creds.username.includes('@')) return 'no-google-button';
  const button = await firstVisible(page, GOOGLE_BUTTON_SELECTORS);
  if (!button) return 'no-google-button';
  const popupPromise = page.waitForEvent('popup', { timeout: 6000 }).catch(() => null);
  await button.click({ timeout: 5000 });
  const popup = await popupPromise;
  const target = popup ?? page;
  await target.waitForTimeout(2500);
  if (!isGoogleSignInPage(target.url())) return 'failed';
  if (await pageNeedsMfa(target)) return 'mfa';
  // Account chooser: pick the assigned account if listed, else "Use another account".
  let userField = await firstVisible(target, ['input[type="email"]', 'input[autocomplete="username"]']);
  if (!userField) {
    const account = target.locator(`[data-email="${creds.username}"]`).first();
    if (await account.isVisible().catch(() => false)) {
      await account.click({ timeout: 5000 });
      await target.waitForTimeout(2000);
    } else {
      const another = await firstVisible(target, [
        ...['Use another account', 'Utiliser un autre compte'].map(exactButton),
        '[role="link"]:has-text("another account")', '[role="link"]:has-text("autre compte")',
      ]);
      if (another) { await another.click({ timeout: 5000 }); await target.waitForTimeout(1500); }
      userField = await firstVisible(target, ['input[type="email"]', 'input[autocomplete="username"]']);
    }
  }
  if (userField) {
    const current = await userField.inputValue().catch(() => '');
    if (current.trim().toLowerCase() !== creds.username.toLowerCase()) await userField.fill(creds.username);
    const next = await firstVisible(target, NEXT_SELECTORS);
    if (next) await next.click({ timeout: 5000 });
    await target.waitForTimeout(2000);
    if (await pageNeedsMfa(target)) return 'mfa';
  }
  const passField = await firstVisible(target, PASS_SELECTORS);
  if (!passField) return (await pageNeedsMfa(target)) ? 'mfa' : 'no-form';
  await passField.fill(creds.password);
  const submit = await firstVisible(target, SUBMIT_SELECTORS);
  if (submit) await submit.click({ timeout: 5000 });
  else await passField.press('Enter');
  await target.waitForTimeout(4000);
  if (!target.isClosed() && isGoogleSignInPage(target.url()) && (await pageNeedsMfa(target))) return 'mfa';
  return 'submitted';
}

/**
 * Fill and submit the assigned provider login form (provider route, Google route, or auto).
 * Returns a secret-free status: filled | filled-google | filled-still-login | mfa |
 * no-credentials | not-login-page | no-form | failed.
 */
export async function loginFill(page, { platform, startUrl, env = process.env } = {}) {
  const p = loginPlatform(platform);
  if (!page || page.isClosed()) return { status: 'failed', reason: 'page-closed' };
  if (!isAssignedLoginPage(p, startUrl, page.url())) return { status: 'not-login-page' };
  if (await pageNeedsMfa(page)) return { status: 'mfa' };
  const creds = loginCredentials(p, env);
  if (!creds) return { status: 'no-credentials' };
  const route = loginRoute(p, env);
  try {
    if (route === 'google') {
      const g = await googleFill(page, creds);
      if (g === 'submitted') return { status: isAssignedLoginPage(p, startUrl, page.url()) ? 'filled-still-login' : 'filled-google' };
      if (g === 'mfa') return { status: 'mfa' };
      // No Google button on this page: fall through to the provider form rather than doing nothing.
      if (g !== 'no-google-button') return { status: g === 'no-form' ? 'no-form' : 'failed', route: 'google' };
    }
    const result = await fillProviderForm(page, creds);
    if (result === 'mfa') return { status: 'mfa' };
    if (result === 'submitted' && !isAssignedLoginPage(p, startUrl, page.url())) return { status: 'filled' };
    // Provider form rejected (still on the login page) or absent: try the Google route once.
    if (route === 'auto' && isAssignedLoginPage(p, startUrl, page.url()) && !(await pageNeedsMfa(page))) {
      const g = await googleFill(page, creds);
      if (g === 'submitted') return { status: isAssignedLoginPage(p, startUrl, page.url()) ? 'filled-still-login' : 'filled-google' };
      if (g === 'mfa') return { status: 'mfa' };
    }
    if (result === 'no-form') return { status: 'no-form' };
    return { status: 'filled-still-login' };
  } catch {
    return { status: 'failed' };
  } finally {
    creds.password = '';
  }
}
