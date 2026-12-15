// Owner-authorized platform sign-in inside ONE assigned relay screen (Matt, 2026-12-14).
// Credentials arrive only as secret environment variables on the relay host. This module never logs,
// returns, or persists them. It acts only on the assigned provider's own HTTPS login page and hard-stops
// on any MFA / verification-code step.
import { allowedUrl, matchScreenPage, packageForUrl } from './commands.mjs';
import { PORTAL_ENTRY } from './portals.mjs';

export const LOGIN_ENV = Object.freeze({
  doordash: ['FOODHUB_DOORDASH_USERNAME', 'FOODHUB_DOORDASH_PASSWORD'],
  ubereats: ['FOODHUB_UBER_USERNAME', 'FOODHUB_UBER_PASSWORD'],
  uber: ['FOODHUB_UBER_USERNAME', 'FOODHUB_UBER_PASSWORD'],
  skip: ['FOODHUB_SKIP_USERNAME', 'FOODHUB_SKIP_PASSWORD'],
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

/** True only for the assigned provider's own login page. */
export function isAssignedLoginPage(platform, startUrl, pageUrl) {
  const p = loginPlatform(platform);
  if (!PORTAL_ENTRY[p] || !allowedUrl(pageUrl)) return false;
  if (packageForUrl(pageUrl) !== packageForUrl(PORTAL_ENTRY[p])) return false;
  return matchScreenPage(startUrl || PORTAL_ENTRY[p], pageUrl)?.state === 'login';
}

const MFA_RE = /(verification code|one[- ]time code|security code|authenticator|two[- ]factor|2fa|enter (the )?code|code de vérification|code de securite|code de sécurité)/i;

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

/**
 * Fill and submit the assigned provider login form.
 * Returns a secret-free status: filled | already-ok | mfa | no-credentials | not-login-page | no-form | failed.
 */
export async function loginFill(page, { platform, startUrl, env = process.env } = {}) {
  const p = loginPlatform(platform);
  if (!page || page.isClosed()) return { status: 'failed', reason: 'page-closed' };
  if (!isAssignedLoginPage(p, startUrl, page.url())) return { status: 'not-login-page' };
  if (await pageNeedsMfa(page)) return { status: 'mfa' };
  const creds = loginCredentials(p, env);
  if (!creds) return { status: 'no-credentials' };

  const userField = await firstVisible(page, [
    'input[type="email"]', 'input[autocomplete="username"]', 'input[name*="email" i]',
    'input[name*="user" i]', 'input[id*="email" i]', 'input[id*="user" i]',
  ]);
  let passField = await firstVisible(page, ['input[type="password"]', 'input[autocomplete="current-password"]']);
  if (!userField && !passField) return { status: 'no-form' };

  try {
    if (userField) {
      const current = await userField.inputValue().catch(() => '');
      if (current.trim().toLowerCase() !== creds.username.toLowerCase()) await userField.fill(creds.username);
    }
    if (!passField) {
      const next = await firstVisible(page, [
        'button:has-text("Continue")', 'button:has-text("Continuer")', 'button[type="submit"]',
      ]);
      if (next) await next.click({ timeout: 5000 });
      await page.waitForTimeout(1500);
      if (await pageNeedsMfa(page)) return { status: 'mfa' };
      passField = await firstVisible(page, ['input[type="password"]', 'input[autocomplete="current-password"]']);
    }
    if (!passField) return { status: 'no-form' };
    await passField.fill(creds.password);
    const submit = await firstVisible(page, [
      'button:has-text("Log In")', 'button:has-text("Log in")', 'button:has-text("Sign in")',
      'button:has-text("Se connecter")', 'button:has-text("Continue")', 'button[type="submit"]',
    ]);
    if (submit) await submit.click({ timeout: 5000 });
    else await passField.press('Enter');
    await page.waitForTimeout(4000);
    if (await pageNeedsMfa(page)) return { status: 'mfa' };
    return { status: isAssignedLoginPage(p, startUrl, page.url()) ? 'filled-still-login' : 'filled' };
  } catch {
    return { status: 'failed' };
  } finally {
    creds.password = '';
  }
}
