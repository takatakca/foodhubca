import { startSmtpSink } from './e2e/smtp-sink.mjs';
// Automated accessibility check (docs/ACCESSIBILITY.md) — MASTER PLAN Phase 3 "Lighthouse accessibility >= 95".
//
// Starts the BUILT app the way scripts/foodhub-e2e.mjs does (`next start`, memory mode, every platform pointed at a
// local stand-in, owner password), signs in as the owner, then opens the key pages with Playwright + axe-core at phone
// (375×812) and desktop (1280×800) size. Rules: WCAG 2.0 / 2.1 / 2.2, levels A and AA.
//   - any serious or critical violation → exit 1 (each one printed with the elements it was found on);
//   - moderate and minor ones are printed, they do not fail the run.
// Both public pricing pages also check that the header cannot hide Tab or Shift+Tab focus.
// Then reduced motion, asked for both ways (the system's prefers-reduced-motion: reduce, and the console's own
// "Moins d'animations" setting with system motion left normal), each at phone and desktop size: no CSS animation may
// still be running on those pages, except the new-order alert's ring (keyframes `ring` on data-motion="alarm",
// components/live/incoming.tsx), which must keep ringing at desktop size. Any other animation on the alert fails.
// FOODHUB_A11Y_PAGES=alert,kitchen checks only the page states whose name holds one of those words (quicker while fixing).
// FOODHUB_A11Y_PAGES='sign-in code' isolates the bilingual email and SMS sign-in browser checks.
//
// Needs a build first (`npm run build` or `npx next build --webpack`) and Chromium: `npx playwright install --only-shell chromium`.
// FOODHUB_A11Y_CHROMIUM_EXECUTABLE may select an already installed Chromium when the browser download is unavailable.
// Ports: FOODHUB_A11Y_MOCK_PORT / FOODHUB_A11Y_APP_PORT (default 4797 / 4798; else FOODHUB_E2E_MOCK_PORT / _APP_PORT).
// Nothing leaves the machine: the platforms, Clover, texts and e-mails all answer from the local stand-in below.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { checkTabletStatus } from './check-tablet-status.mjs';
import { verifyScreensWallStatus } from './e2e/screens-wall-a11y.mjs';
import { verifyStorefrontQuote } from './e2e/storefront-quote.mjs';

const MOCK_PORT = Number(process.env.FOODHUB_A11Y_MOCK_PORT || process.env.FOODHUB_E2E_MOCK_PORT) || 4797;
const APP_PORT = Number(process.env.FOODHUB_A11Y_APP_PORT || process.env.FOODHUB_E2E_APP_PORT) || 4798;
const APP = `http://127.0.0.1:${APP_PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const PASSWORD = 'a11y-dashboard-pass';
const SCREENS_TOKEN = 'a11y-synthetic-relay-token';
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
/** Optional: also list axe's best-practice findings (landmarks, heading order…) as notes; they never fail the run. */
const BEST_PRACTICE = process.env.FOODHUB_A11Y_BEST_PRACTICE === '1';
/** Optional: only the page states whose name contains one of these words (comma-separated), e.g. "alert,kitchen". */
const ONLY = (process.env.FOODHUB_A11Y_PAGES || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
const picked = (pages) => (ONLY.length ? pages.filter((pg) => ONLY.some((w) => pg.name.toLowerCase().includes(w))) : pages);
/** Optional: a folder where a full-page screenshot of every scan is saved (to see what was checked). */
const SHOTS = process.env.FOODHUB_A11Y_SCREENSHOTS ? path.resolve(process.env.FOODHUB_A11Y_SCREENSHOTS) : null;
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const FAIL_IMPACTS = new Set(['serious', 'critical']);
const NARROW_PHONE = { name: 'narrow', width: 320, height: 812 };
const VIEWPORTS = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'desktop', width: 1280, height: 800 },
];
/** Made-up menu of the ordering page (no real ids). Brand taken from the seed catalog (data/actual/brands.json). */
const BRAND = 'Pi Pita';
const A11Y_MENU = {
  brandName: BRAND,
  categories: [
    { ref: 'a11y-mains', name: 'Mains', nameFr: 'Plats', sortOrder: 1 },
    { ref: 'a11y-drinks', name: 'Drinks', nameFr: 'Boissons', sortOrder: 2 },
  ],
  items: [
    { ref: 'a11y-pita', name: 'Chicken pita', nameFr: 'Pita au poulet', description: 'Grilled chicken, garlic sauce', descriptionFr: 'Poulet grillé, sauce à l’ail', price: 12.5, categoryRef: 'a11y-mains', available: true, allergens: ['wheat'], modifierGroupRefs: ['a11y-size', 'a11y-extra'] },
    { ref: 'a11y-plate', name: 'Shish plate', nameFr: 'Assiette shish', price: 10.06, categoryRef: 'a11y-mains', available: true, modifierGroupRefs: [] },
    { ref: 'a11y-juice', name: 'Juice', nameFr: 'Jus', price: 3, categoryRef: 'a11y-drinks', available: true, modifierGroupRefs: [] },
  ],
  modifierGroups: [
    { ref: 'a11y-size', name: 'Size', nameFr: 'Format', min: 1, max: 1, modifiers: [
      { ref: 'a11y-reg', name: 'Regular', nameFr: 'Régulier', price: 0, available: true },
      { ref: 'a11y-lg', name: 'Large', nameFr: 'Grand', price: 3, available: true },
    ] },
    { ref: 'a11y-extra', name: 'Extras', nameFr: 'Extras', min: 0, max: 2, modifiers: [
      { ref: 'a11y-cheese', name: 'Cheese', nameFr: 'Fromage', price: 1, available: true },
      { ref: 'a11y-garlic', name: 'Garlic sauce', nameFr: 'Sauce à l’ail', price: 0.5, available: true },
    ] },
  ],
};

// ---------------- local stand-in for every outside service (platforms, Clover, Twilio, SMTP…) ----------------
const outside = [];
const signInDeliveries = [];
const smtp = await startSmtpSink(m => { if(m.to.includes('signin-a11y@takatak.example')) signInDeliveries.push({channel:'email',text:m.subject}); });
const mock = http.createServer(async (req, res) => {
  const p = new URL(req.url, MOCK).pathname;
  const sms = req.method === 'POST' && p.endsWith('/Messages.json');
  let payload = '';
  for await (const chunk of req) {
    if (sms) payload += chunk;
  }
  if (sms) {
    const fields = new URLSearchParams(payload);
    if (fields.get('To') === '+15145550142') signInDeliveries.push({ channel: 'sms', text: fields.get('Body') });
  }
  outside.push(`${req.method} ${p}`);
  const body = p.startsWith('/clover/') ? { elements: [] } : p.startsWith('/twilio/') ? { sid: 'SM_a11y', status: 'queued' } : {};
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});

// ---------------- helpers ----------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); }
  return null;
}
const basic = `Basic ${Buffer.from(`owner:${PASSWORD}`).toString('base64')}`;
async function call(method, p, { body, auth = true, headers = {} } = {}) {
  const res = await fetch(`${APP}${p}`, { method, headers: { 'content-type': 'application/json', ...(auth ? { authorization: basic } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text };
}

// ---------------- start the app (same way as scripts/foodhub-e2e.mjs) ----------------
await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
const env = {
  ...process.env,
  NODE_ENV: 'production',
  PORT: String(APP_PORT),
  FOODHUB_FORCE_MEMORY: 'true',
  FOODHUB_PUBLIC_URL: `http://127.0.0.1:${APP_PORT}`, // http: the session cookie is not "Secure", so the browser keeps it on 127.0.0.1
  FOODHUB_TIMEZONE: 'America/Toronto',
  LIVE_CONNECTORS_GLOBAL_ENABLED: 'true',
  DASHBOARD_PASSWORD: PASSWORD,
  FOODHUB_SCREENS_AGENT_TOKEN: SCREENS_TOKEN,
  FOODHUB_SCREENS_VIEW_HOSTS: '', // the simulated relay uses HTTP loopback
  CRON_SECRET: 'cron-a11y',
  UBER_BASE_URL: `${MOCK}/uber`, UBER_AUTH_URL: `${MOCK}/uber/oauth/v2/token`, UBER_CLIENT_ID: 'uber-id', UBER_CLIENT_SECRET: 'uber-client-secret-a11y', UBER_WEBHOOK_SIGNING_KEY: 'uber-signing-key-a11y',
  DOORDASH_BASE_URL: `${MOCK}/dd`, DOORDASH_DEVELOPER_ID: 'dd-dev-a11y', DOORDASH_KEY_ID: 'dd-key-a11y', DOORDASH_SIGNING_SECRET: Buffer.from('doordash-signing-secret-a11y-32b!').toString('base64'), DOORDASH_PROVIDER_TYPE: 'takatak_a11y', DOORDASH_WEBHOOK_SECRET: 'dd-hook-a11y',
  SKIP_JET_BASE_URL: `${MOCK}/skip`, SKIP_JET_API_KEY: 'jet-api-key-a11y', SKIP_WEBHOOK_HMAC_SECRET: 'skip-hmac-a11y', SKIP_WEBHOOK_API_KEY: 'skip-notify-a11y',
  CLOVER_BASE_URL: `${MOCK}/clover`, CLOVER_MERCHANT_ID: 'MAINMERCHANT', CLOVER_ACCESS_TOKEN: 'clover-token-a11y',
  FOODHUB_MEDIA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'fh-a11y-media-')),
  REPORT_EMAIL_FROM: 'TAKATAK Reports <reports@takatak.example>', ...smtp.env,
  AUTH_EMAIL_FROM: 'TAKATAK <connexion@takatak.example>',
  TWILIO_ACCOUNT_SID: 'AC_a11y', TWILIO_AUTH_TOKEN: 'tw-a11y', TWILIO_FROM: '+15140000000', TWILIO_BASE_URL: `${MOCK}/twilio`,
  ALERT_WEBHOOK_URL: `${MOCK}/chat`,
  FOODHUB_WATCH_INTERVAL_S: '0', // no background Watchtower: the pages are scanned in a steady state
};
// Same clean slate as the e2e: nothing from the developer's own .env may change what the pages show.
for (const k of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'UBER_ACCESS_TOKEN', 'TGTG_SPEC_CONFIRMED', 'SESSION_SECRET', 'FOODHUB_CLOVER_AUTOPRINT', 'CLOVER_PRINT_DEVICE_ID', 'FOODHUB_SYNC_MIN_INTERVAL_S', 'FOODHUB_CLOVER_RECORD_PAYMENT', 'FOODHUB_CLOVER_ORDER_TYPES', 'FOODHUB_CLOVER_INVENTORY_SYNC', 'FOODHUB_CLOVER_DELETE_CANCELLED', 'FOODHUB_SCHEDULED_AFTER_MIN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'FOODHUB_INSECURE_SHOW_CODES', 'TWILIO_MESSAGING_SERVICE_SID', 'FOODHUB_OWNER_EMAIL', 'FOODHUB_OWNER_PHONE', 'FOODHUB_FEATURE_DELIVERY', 'FOODHUB_FEATURE_RETAIL', 'FOODHUB_FEATURE_ALCOHOL', 'FOODHUB_FEATURE_PHONE', 'UBER_DIRECT_CUSTOMER_ID', 'UBER_DIRECT_CLIENT_ID', 'UBER_DIRECT_CLIENT_SECRET', 'FOODHUB_CLOVER_WEBSITE_ORDERS', 'FOODHUB_CLOVER_WEBSITE_ORDER_TYPES', 'FOODHUB_CLOVER_WEBSITE_POLL_S', 'FOODHUB_CLOVER_WEBSITE_CLOSE_MIN', 'FOODHUB_PUBLIC_HOME', 'FOODHUB_APP_MARKET_URL', 'FOODHUB_APP_MARKET_STATUS', 'FOODHUB_PUBLIC_LIVE_PLATFORMS', 'FOODHUB_PUBLIC_SAME_AS', 'NEXT_PUBLIC_CLOVER_APPS_LIVE', 'FOODHUB_FEATURE_MEV', 'FOODHUB_MEV', 'FOODHUB_MEV_TRIGGER', 'FOODHUB_MEV_CLOVER_NOTE', 'FOODHUB_MEV_SEND_RECEIPT', 'FOODHUB_MEV_USER', 'FOODHUB_MEV_TIMEOUT_MS', 'FOODHUB_TENANT_ID', 'FOODHUB_FEATURE_STOREFRONT', 'FOODHUB_TRUST_PROXY', 'VERCEL_URL']) delete env[k];

if (!fs.existsSync(path.join('.next', 'BUILD_ID'))) {
  console.error('No build found: run `npm run build` (or `npx next build --webpack`) first.');
  smtp.close(); mock.close();
  process.exit(1);
}
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(APP_PORT), '-H', '127.0.0.1'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let appLog = '';
app.stdout.on('data', (d) => { appLog += d; });
app.stderr.on('data', (d) => { appLog += d; });
const up = await waitFor(async () => { try { return (await fetch(`${APP}/api/foodhub/channels`)).status > 0; } catch { return false; } }, 30000);
if (!up) { console.error('App did not start.\n', appLog); app.kill('SIGTERM'); smtp.close(); mock.close(); process.exit(1); }

let browser;
let exitCode = 0;
const problems = [];
try {
  // ---------------- seed: an ordering page that is open, and one new order in the kitchen ----------------
  console.log('Seed');
  const menu = await call('PUT', '/api/foodhub/menu', { body: { menu: A11Y_MENU } });
  if (menu.json?.ok !== true) throw new Error(`menu not saved: ${menu.status} ${menu.text.slice(0, 200)}`);
  const allDay = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, [{ open: '00:00', close: '23:59' }]]));
  const hours = await call('PUT', '/api/foodhub/hours', { body: { hours: { locations: { NDG_MAIN: allDay, NDG_6284: allDay, HOCHELAGA: allDay, SAINT_LEONARD: allDay }, brands: {}, holidays: [] } } });
  if (hours.status !== 200) throw new Error(`hours not saved: ${hours.status} ${hours.text.slice(0, 200)}`);
  const sf = await call('GET', '/api/foodhub/storefront/settings');
  const brand = sf.json?.brands?.find((b) => b.name === BRAND);
  if (!brand) throw new Error(`storefront settings: ${BRAND} missing (${sf.status})`);
  const register = await call('POST', '/api/foodhub/stores', { body: {
    channel: 'tgtg', channelStoreId: 'a11y-pickup', brandName: BRAND,
    locationCode: brand.locationCode, cloverMerchantId: 'MAINMERCHANT',
  } });
  if (register.json?.store?.cloverMerchantId !== 'MAINMERCHANT') throw new Error('Missing mock pickup register');
  const save = await call('PUT', '/api/foodhub/storefront/settings', { body: { enabled: true, brands: { [BRAND]: { enabled: true, slug: brand.slug, locationCode: brand.locationCode, payOnline: false, payAtPickup: true, pickupMaxTotal: brand.pickupMaxTotal } } } });
  if (save.status !== 200) throw new Error(`storefront not switched on: ${save.status} ${save.text.slice(0, 200)}`);
  const slug = brand.slug;
  const order = await call('POST', '/api/storefront/checkout', { auth: false, headers: { origin: APP }, body: { slug, lang: 'fr', pay: 'pickup', customer: { name: 'Test Accessibilité', phone: '+15145550100' }, lines: [{ ref: 'a11y-pita', qty: 1, options: [{ group: 'a11y-size', ref: 'a11y-reg' }] }] } });
  if (!order.json?.ok) throw new Error(`Mock pickup checkout failed (HTTP ${order.status})`);
  console.log(`  ordering page /commander/${slug} open; test order ${order.json?.ok ? `#${order.json.number} placed` : `not placed (${order.status} ${order.text.slice(0, 120)})`}`);

  const PAGES = [
    { name: 'Sign-in', path: '/login', who: 'anon' },
    { name: 'Tablet app (/tablette)', path: '/tablette', who: 'anon' },
    { name: `Ordering page (/commander/${slug})`, path: `/commander/${slug}`, who: 'anon' },
    { name: 'Welcome dialog (first sign-in)', path: '/', who: 'first', dialog: true },
    { name: 'Console overview', path: '/', who: 'owner' },
    { name: 'Orders board', path: '/orders', who: 'owner' },
    { name: 'Kitchen (dark theme)', path: '/kitchen', who: 'owner', kitchen: true },
    { name: 'New store mapping', path: '/stores/mapping', who: 'owner', dialog: true, prepare: openNewStore },
    { name: 'Go-live', path: '/settings/go-live', who: 'owner' },
    { name: 'Platform screens', path: '/stores/screens', who: 'owner', checkReflow: true, readyText: 'Aucun écran' },
    { name: 'Settings → Autopilot', path: '/settings/autopilot', who: 'owner' },
  ];
  // Public acquisition/legal pages are deliberately separate from the console motion sweep: they get axe at
  // desktop, phone and 320 px reflow, without multiplying the existing reduced-motion state matrix.
  const PUBLIC_PAGES = [
    { name: 'Public Hub landing · FR', path: '/hub', who: 'anon', checkReflow: true },
    { name: 'Public Hub landing · EN', path: '/en/hub', who: 'anon', checkReflow: true },
    { name: 'Public Hub pricing · FR', path: '/hub/tarifs', who: 'anon', checkReflow: true },
    { name: 'Public Hub pricing · EN', path: '/en/hub/pricing', who: 'anon', checkReflow: true },
    { name: 'Public merchant signup · FR', path: '/hub/inscription', who: 'anon', checkReflow: true },
    { name: 'Public merchant signup · EN', path: '/en/hub/signup', who: 'anon', checkReflow: true },
    { name: 'Public merchant signup · ES', path: '/es/hub/registro', who: 'anon', checkReflow: true },
    { name: 'Public legal · privacy', path: '/legal/privacy', who: 'anon', checkReflow: true },
    { name: 'Public legal · terms', path: '/legal/terms', who: 'anon', checkReflow: true },
    { name: 'Public legal · support', path: '/legal/support', who: 'anon', checkReflow: true },
  ];

  browser = await chromium.launch({ executablePath: process.env.FOODHUB_A11Y_CHROMIUM_EXECUTABLE || undefined });
  if (picked([{ name: 'Ordering page' }]).length) await verifyStorefrontQuote(browser, APP, slug);
  if (picked([{ name: 'Sign-in code' }]).length) {
    const user = await call('POST', '/api/foodhub/users', { body: {
      name: 'Sign-in fixture', role: 'manager', locations: ['HOCHELAGA'], email: 'signin-a11y@takatak.example', phone: '+15145550142',
    } });
    assert.equal(user.status, 200, 'create scoped sign-in fixture');

    const signInLabels = {
      fr: ['Courriel ou cellulaire', 'Recevoir mon code', 'Entrez le code', 'Chiffre'],
      en: ['Email or cell number', 'Send me a code', 'Enter the code', 'Digit'],
      es: ['Correo electrónico o celular', 'Recibir mi código', 'Introduce el código', 'Dígito'],
    };
    for (const [lang, [contactLabel, submitLabel, codeTitle, digitLabel]] of Object.entries(signInLabels)) {
      for (const channel of ['email', 'sms']) {
        const label = `Sign-in code · ${lang.toUpperCase()} · ${channel}`;
        const ctx = await browser.newContext({ locale: 'fr-CA', viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
        await ctx.route('**/*', (r) => new URL(r.request().url()).origin === APP ? r.continue() : r.abort());
        try {
          const page = await ctx.newPage();
          await page.goto(`${APP}/login?next=/orders`);
          // The login header and global switcher both expose "Langue"; choose the login control.
          if (lang !== 'fr') await page.getByTestId('login-language').selectOption(lang);
          const before = signInDeliveries.length;
          await page.getByRole('textbox', { name: contactLabel }).fill(channel === 'email' ? 'signin-a11y@takatak.example' : '+15145550142');
          await page.getByRole('button', { name: submitLabel }).click();
          await page.getByRole('heading', { name: codeTitle, exact: true }).waitFor();
          const fields = page.locator('input[inputmode="numeric"]');
          assert.equal(await fields.count(), 6, `${label}: expected six digit fields`);
          const names = await Promise.all(Array.from({ length: 6 }, (_, i) => page.getByRole('textbox', { name: `${digitLabel} ${i + 1}`, exact: true }).count()));
          if (names.some((count) => count !== 1)) problems.push(`${label}: digit fields do not have the six localized accessible names`);
          const delivery = signInDeliveries[before];
          const code = /\b\d{6}\b/.exec(delivery?.text ?? '')?.[0];
          assert.ok(delivery?.channel === channel && code, `${label}: the local ${channel} sink did not receive a code`);
          if (lang === 'es') assert.match(delivery.text, /tu código/i, label);
          const wrong = code === '000000' ? '111111' : '000000';
          const denied = page.waitForResponse((r) => r.url() === `${APP}/api/foodhub/auth/verify`);
          await fields.first().fill(wrong);
          assert.equal((await denied).status(), 401, `${label}: wrong code must fail`);
          await page.waitForFunction(() => {
            const first = document.querySelector('input[autocomplete="one-time-code"]');
            return first && first.value === '' && document.activeElement === first;
          });
          if (lang === 'es') await page.getByText('El código es incorrecto o ha caducado.', { exact: true }).waitFor();
          await fields.first().fill(code);
          await page.waitForURL(`${APP}/orders`);
          const me = await ctx.request.get(`${APP}/api/foodhub/auth/me`);
          assert.equal(me.status(), 200, `${label}: expected an authenticated session`);
          assert.equal((await me.json()).user.role, 'manager', `${label}: expected the fixture account`);
          console.log(`  ${names.every((count) => count === 1) ? 'PASS' : 'FAIL'}  ${label} (wrong-code recovery and sign-in passed)`);
        } finally {
          await ctx.close();
        }
      }
    }
  }
  /**
   * A browser context: 'anon', or signed in as the owner (recovery sign-in → HttpOnly session cookie). 'owner' has
   * already met TakTak (the everyday console); 'first' is the owner's very first sign-in, with the welcome dialog open.
   */
  async function newContext(who, opts, { reduceMotion = false } = {}) {
    const ctx = await browser.newContext({ locale: 'fr-CA', timezoneId: 'America/Toronto', ...opts });
    if (who !== 'anon') {
      const r = await ctx.request.post(`${APP}/api/foodhub/auth/login`, { data: { username: 'owner', password: PASSWORD } });
      if (!r.ok()) throw new Error(`owner sign-in failed: ${r.status()}`);
    }
    // components/help/help-provider.tsx keeps "welcome seen" per person in localStorage.
    if (who === 'owner') await ctx.addInitScript(() => { try { localStorage.setItem('takatak.help.v1:owner', JSON.stringify({ welcomed: true, seen: [], toursDone: [] })); } catch { /* private mode */ } });
    // The console's own "Moins d'animations" switch (help drawer): lib/ui/display.tsx keeps it in localStorage and the
    // boot script turns it into html[data-motion="reduce"] before the page paints.
    if (reduceMotion) await ctx.addInitScript(() => { try { localStorage.setItem('takatak.display.v1', JSON.stringify({ reduceMotion: true })); } catch { /* private mode */ } });
    return ctx;
  }
  if (picked([{ name: 'Connection loss guidance' }]).length) {
    for (const lang of ['fr', 'en']) {
      const ctx = await newContext('owner', { locale: `${lang}-CA`, serviceWorkers: 'block' });
      let resumePulse;
      try {
        await ctx.addCookies([{ name: 'fh_lang', value: lang, url: APP }]);
        const page = await ctx.newPage();
        await page.clock.install();
        const firstPulse = page.waitForResponse((r) => r.url().includes('/api/foodhub/pulse') && r.ok());
        await page.goto(APP);
        await firstPulse;
        const held = new Promise((resolve) => { resumePulse = resolve; });
        await page.route('**/api/foodhub/pulse*', async (route) => { await held; await route.continue(); }, { times: 1 });
        const stale = page.getByText(lang === 'fr' ? /Les données de Food Hub ne se mettent plus à jour/ : /Food Hub data has stopped refreshing/);
        const offline = page.getByText(lang === 'fr' ? /Connexion à Food Hub interrompue/ : /Connection to Food Hub lost/);
        const guidance = lang === 'fr' ? 'Vérifiez les commandes sur la tablette du partenaire ou dans Clover' : 'Check for orders on the partner tablet or in Clover';
        await page.clock.fastForward(60_000);
        await stale.filter({ hasText: guidance }).waitFor({ timeout: 5000 });
        const recovered = page.waitForResponse((r) => r.url().includes('/api/foodhub/pulse') && r.ok());
        resumePulse();
        await recovered;
        await stale.waitFor({ state: 'hidden' });
        await ctx.setOffline(true);
        await offline.filter({ hasText: guidance }).waitFor({ timeout: 5000 });
        await ctx.setOffline(false);
        await offline.waitFor({ state: 'hidden' });
        console.log(`  PASS  Connection loss guidance · ${lang.toUpperCase()} (stale reads, offline and recovery)`);
      } finally {
        resumePulse?.();
        await ctx.close();
      }
    }
  }
  /** One context per kind of visitor, made on first use. */
  function contexts(opts, extra) {
    const made = {};
    return {
      for: async (who) => (made[who] ??= await newContext(who, opts, extra)),
      close: async () => { for (const c of Object.values(made)) await c.close(); },
    };
  }
  // Exercise the manual path without submitting a store or touching a platform.
  async function openNewStore(page) {
    await page.getByRole('button', { name: /Ajouter un magasin|Add a store/i }).first().click();
    const dialog = page.getByRole('dialog', { name: /Brancher un magasin|Connect a store/i });
    const platform = dialog.getByRole('combobox', { name: /^Plateforme|^Platform/i });
    const brand = dialog.getByRole('combobox', { name: /Marque|Brand/i });
    const kitchen = dialog.getByRole('combobox', { name: /Cuisine|Kitchen/i });
    const save = dialog.getByRole('button', { name: /Enregistrer|Save/i });
    await dialog.getByRole('textbox', { name: /Identifiant du magasin|Store id/i }).fill('fixture-store');
    if (await platform.inputValue() || await brand.inputValue() || await kitchen.inputValue() || await save.isEnabled()) {
      throw new Error('A new store received a destination before the operator chose it');
    }
    await platform.selectOption('doordash');
    await brand.selectOption({ index: 1 });
    if (await save.isEnabled()) throw new Error('A new store can be saved without a kitchen');
    await kitchen.selectOption({ index: 1 });
    if (!(await save.isEnabled())) throw new Error('The explicit brand and kitchen did not enable Save');
    const disclosure = dialog.locator('details').filter({ hasText: /protections du menu|menu protections/i });
    const summary = disclosure.locator('summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const numberField = disclosure.getByRole('textbox', { name: /Numéro du magasin|Platform store number/i });
    if (!(await numberField.evaluate(el => el === document.activeElement))) {
      throw new Error('Keyboard navigation skipped the store protections');
    }
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
  }
  /** Open a page and wait until it has settled: data loaded, entrance animations over (no half-faded text for contrast). */
  async function open(ctx, pg) {
    const page = await ctx.newPage();
    const res = await page.goto(`${APP}${pg.path}`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    if (pg.prepare) await pg.prepare(page);
    if (pg.readyText) await page.getByText(pg.readyText, { exact: true }).waitFor();
    await page.evaluate(() => Promise.race([
      Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))),
      new Promise((r) => setTimeout(r, 3000)),
    ]));
    await page.waitForTimeout(250);
    const landed = new URL(page.url()).pathname;
    if (!res || res.status() >= 400) problems.push(`${pg.name}: HTTP ${res?.status()}`);
    else if (landed !== pg.path) problems.push(`${pg.name}: landed on ${landed} instead of ${pg.path}`);
    if (pg.kitchen && !(await page.evaluate(() => document.documentElement.classList.contains('theme-kitchen')))) problems.push(`${pg.name}: the kitchen theme is not applied`);
    if (pg.dialog && !(await page.locator('[role="dialog"], [role="alertdialog"]').first().isVisible().catch(() => false))) problems.push(`${pg.name}: no dialog open`);
    return page;
  }
  /** CSS / script animations still running (transitions excluded), and whether each one is the new-order alert. */
  const runningAnimations = (page) => page.evaluate(() => document.getAnimations()
    .filter((a) => a.playState === 'running' && !(typeof CSSTransition !== 'undefined' && a instanceof CSSTransition))
    .map((a) => {
      const el = a.effect?.target;
      const node = el instanceof Element ? el : null;
      const desc = node ? `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}${typeof node.className === 'string' && node.className ? `.${node.className.trim().split(/\s+/).slice(0, 4).join('.')}` : ''}` : '(no element)';
      // Only the alarm element itself (its ringing frame), never what sits inside it.
      return { name: a.animationName || a.id || 'animation', desc, alarm: node?.getAttribute('data-motion') === 'alarm' };
    }));

  // ---------------- axe-core scans ----------------
  const results = []; // { page, viewport, counts, failing }
  async function scanAll(pages) {
  for (const vp of [...VIEWPORTS, NARROW_PHONE]) {
    const atThisSize = vp === NARROW_PHONE ? pages.filter((pg) => pg.checkReflow) : pages;
    if (!atThisSize.length) continue;
    const ctx = contexts({ viewport: { width: vp.width, height: vp.height } });
    for (const pg of atThisSize) {
      const page = await open(await ctx.for(pg.who), pg);
      if (pg.checkReflow) {
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        if (scrollWidth > clientWidth) problems.push(`${pg.name} at ${vp.width}px: page scrolls horizontally (${scrollWidth}px wide)`);
      }
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${vp.name}-${pg.who}${pg.path.replace(/[^a-z0-9]+/gi, '_')}.png`), fullPage: true });
      const moving = (await runningAnimations(page)).length; // context for the reduced-motion pass below
      const scan = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
      for (const v of scan.violations) counts[v.impact ?? 'minor'] += 1;
      const failing = scan.violations.filter((v) => FAIL_IMPACTS.has(v.impact));
      const shown = scan.violations.filter((v) => v.impact === 'moderate');
      console.log(`\n${pg.name} · ${vp.name} ${vp.width}×${vp.height} — critical ${counts.critical} · serious ${counts.serious} · moderate ${counts.moderate} · minor ${counts.minor}${moving ? ` (${moving} animation${moving > 1 ? 's' : ''} running with normal motion)` : ''}`);
      for (const v of [...failing, ...shown]) {
        console.log(`  ${FAIL_IMPACTS.has(v.impact) ? 'FAIL' : 'note'}  [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} element${v.nodes.length > 1 ? 's' : ''}) ${v.helpUrl}`);
        for (const n of v.nodes.slice(0, 6)) {
          const why = (n.failureSummary || '').split('\n').slice(1, 2).join(' ').trim();
          console.log(`        ${n.target.join(' ')}${why ? ` — ${why}` : ''}`);
        }
        if (v.nodes.length > 6) console.log(`        … and ${v.nodes.length - 6} more`);
      }
      if (BEST_PRACTICE) {
        const bp = await new AxeBuilder({ page }).withTags(['best-practice']).analyze();
        for (const v of bp.violations) console.log(`  note  [best practice · ${v.impact}] ${v.id}: ${v.help} (${v.nodes.length}) — ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      }
      results.push({ page: pg.name, viewport: vp.name, counts, failing: failing.length });
      await page.close();
    }
    await ctx.close();
  }
  }
  // Sweep one native focus cycle in both directions. The DOM defines the traversal bound, not a fixed list of stops.
  async function checkPricingKeyboard() {
    const pages = [
      { name: 'Public pricing keyboard (FR)', path: '/hub/tarifs', locale: 'fr-CA', width: 640 },
      { name: 'Public pricing keyboard (EN)', path: '/en/hub/pricing', locale: 'en-CA', width: 768 },
    ];
    const selector = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';
    for (const pg of picked(pages)) {
      const label = `${pg.name} · ${pg.width}×740`;
      const ctx = await newContext('anon', { locale: pg.locale, viewport: { width: pg.width, height: 740 }, reducedMotion: 'reduce' });
      try {
        const page = await open(ctx, pg);
        const limit = await page.locator(selector).count() + 2; // allow the focus stop outside the document and the first repeat
        const failures = [];
        const checked = [];
        for (const key of ['Tab', 'Shift+Tab']) {
          const visited = new Set();
          let contentStops = 0;
          for (let i = 0; i < limit; i++) {
            await page.keyboard.press(key);
            const stop = await page.evaluate((targets) => {
              const focus = document.activeElement;
              const index = [...document.querySelectorAll(targets)].indexOf(focus);
              if (index < 0) return null;
              if (!focus.closest('main, footer')) return { index };
              const box = focus.getBoundingClientRect();
              const header = document.querySelector('header');
              const mask = header?.getBoundingClientRect();
              const left = Math.max(0, box.left);
              const top = Math.max(0, box.top);
              const right = Math.min(innerWidth, box.right);
              const bottom = Math.min(innerHeight, box.bottom);
              const covered = mask && right > left && bottom > top &&
                mask.left <= left && mask.top <= top && mask.right >= right && mask.bottom >= bottom &&
                [0.2, 0.5, 0.8].every((f) => header.contains(document.elementFromPoint(left + (right - left) * f, top + (bottom - top) * f)));
              const description = covered ? `${focus.tagName.toLowerCase()} "${focus.innerText.trim().slice(0, 90)}" (y=${Math.round(box.top)}–${Math.round(box.bottom)}, header bottom=${Math.round(mask.bottom)})` : '';
              return { index, content: true, description };
            }, selector);
            if (!stop) continue;
            if (visited.has(stop.index)) break;
            visited.add(stop.index);
            if (stop.content) contentStops++;
            if (stop.description) failures.push(`${key}: header completely covers focus on ${stop.description}`);
          }
          if (!contentStops) failures.push(`${key}: no keyboard focus reached the pricing content`);
          checked.push(`${key} ${contentStops}`);
        }
        problems.push(...failures.map((failure) => `${label} · ${failure}`));
        console.log(`  ${failures.length ? 'FAIL' : 'PASS'}  ${label} · content stops ${checked.join(', ')}`);
      } finally {
        await ctx.close();
      }
    }
  }
  async function checkFullscreenScreenDialog() {
    const wall = { name: 'Tablet wall fullscreen dialog', path: '/stores/screens', who: 'owner' };
    if (!picked([wall]).length) return;
    const ctx = await newContext('owner', { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    let screenId;
    try {
      const viewUrl = 'https://wall-fixture.example.invalid/screen';
      await ctx.route(viewUrl, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Test relay</title>' }));
      const screen = await call('POST', '/api/foodhub/screens', { body: {
        name: 'Écran de démonstration', platform: 'doordash', locationCode: brand.locationCode, viewUrl,
      } });
      screenId = screen.json?.screen?.id;
      if (!screenId) throw new Error(`Test screen not created (HTTP ${screen.status})`);

      const page = await open(ctx, wall);
      await page.getByRole('button', { name: 'Plein écran', exact: true }).click();
      await page.waitForFunction(() => document.fullscreenElement !== null);
      const tile = page.getByRole('region', { name: 'DoorDash — Écran de démonstration' });
      const edit = tile.getByRole('button', { name: 'Modifier', exact: true });
      await edit.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      if (!await dialog.evaluate(panel => document.fullscreenElement?.contains(panel))) {
        throw new Error('The screen dialog is outside the active fullscreen wall');
      }
      await dialog.getByRole('button', { name: 'Fermer / Close', exact: true }).click({ timeout: 5000 });
      await dialog.waitFor({ state: 'detached' });
      if (!await edit.evaluate(button => button === document.activeElement)) throw new Error('Focus did not return to the screen action');
      console.log('  PASS  Tablet wall: dialog reachable by pointer in fullscreen; focus restored on close');
    } finally {
      await ctx.close();
      // The screen wall check that follows counts exactly its own 16 screens.
      if (screenId) await call('DELETE', `/api/foodhub/screens/${encodeURIComponent(screenId)}`);
    }
  }

  // ---------------- reduced motion ----------------
  // Less motion can be asked for two ways: the system setting (prefers-reduced-motion: reduce) and the console's own
  // "Moins d'animations" switch (html[data-motion="reduce"], system motion left normal). Each one is checked at phone and
  // desktop size. Nothing may still animate, except the new-order alarm's ring: keyframes `ring` on the data-motion="alarm"
  // element, which must keep ringing on the alert pages at desktop size (the ring is `sm:animate-ring`, so phones never
  // show it, with or without reduced motion): an alarm is not decoration (app/globals.css, the one exception to the
  // reduced-motion rule). Any other animation on the alarm element (its entrance `rise`, say) fails like any other.
  // The plain pages are checked before the test order exists, so no alert covers them.
  const MOTION_MODES = [
    { name: 'system reduce', opts: { reducedMotion: 'reduce' }, reduceMotion: false },
    { name: 'console reduce', opts: { reducedMotion: 'no-preference' }, reduceMotion: true },
  ];
  const RING_MIN_WIDTH = 640; // Tailwind's `sm` breakpoint (40rem): where sm:animate-ring applies
  const motion = [];
  const motionLines = []; // printed together once both passes are done
  async function motionPass(pages, alertPages) {
    for (const mode of MOTION_MODES) {
      for (const vp of VIEWPORTS) {
        const ctx = contexts({ viewport: { width: vp.width, height: vp.height }, ...mode.opts }, { reduceMotion: mode.reduceMotion });
        const ringExpected = alertPages && vp.width >= RING_MIN_WIDTH;
        for (const pg of pages) {
          const page = await open(await ctx.for(pg.who), pg);
          await page.waitForTimeout(500);
          const label = `${pg.name} · ${mode.name} · ${vp.name} ${vp.width}×${vp.height}`;
          if (mode.reduceMotion && (await page.evaluate(() => document.documentElement.getAttribute('data-motion'))) !== 'reduce') {
            problems.push(`${label}: the console's "reduce motion" setting was not applied (no html[data-motion="reduce"])`);
          }
          const running = await runningAnimations(page);
          const isRing = (a) => a.alarm && a.name === 'ring';
          const bad = running.filter((a) => !isRing(a));
          const ringing = running.length - bad.length;
          const silenced = ringExpected && ringing === 0;
          motion.push({ page: pg.name, mode: mode.name, viewport: vp.name, bad: bad.length + (silenced ? 1 : 0), ringing });
          motionLines.push(`  ${bad.length || silenced ? 'FAIL' : 'PASS'}  ${label}${ringing ? ' (new-order alert still ringing: expected)' : ''}${silenced ? ' — the new-order alert stopped ringing' : ''}`);
          for (const a of bad.slice(0, 8)) motionLines.push(`        ${a.name} on ${a.desc}${a.alarm ? ' (the new-order alert itself: only its ring may run)' : ''}`);
          await page.close();
        }
        await ctx.close();
      }
    }
  }

  if (picked([{ name: 'Uber kitchen mapping' }]).length) {
    const ctx = await newContext('owner', { viewport: { width: 390, height: 844 } }, { reduceMotion: true });
    try {
      await ctx.addCookies([{ name: 'fh_lang', value: 'fr', url: APP }]);
      // The recorded kitchen and the saved mapping disagree. An unreadable current address must
      // never turn that difference into a suggested move or enable the bulk link button.
      const stored = { id: 'demo-saved', brandName: BRAND, locationCode: 'NDG_MAIN', channel: 'uber_eats', channelStoreId: 'demo-archive', online: true, autoAccept: false, meta: {} };
      const record = { channel: 'uber_eats', name: 'Cuisine témoin', storeId: 'demo-archive', recordedLocation: 'SAINT_LEONARD', expectedLocation: 'SAINT_LEONARD', suggestedLocation: 'SAINT_LEONARD', suggestedBrand: BRAND, address: null, confirmedByPlatform: false, locationMismatch: false, historicalLocationMismatch: true, mapped: stored };
      const unresolved = { ...record, name: 'Adresse à vérifier', storeId: 'demo-new', address: '12 rue de Démonstration', expectedLocation: null, suggestedLocation: null, historicalLocationMismatch: false, mapped: null };
      let version = 1;
      await ctx.route('**/api/foodhub/stores', (route) => route.fulfill({ json: { stores: [stored] } }));
      await ctx.route('**/api/foodhub/stores/known', (route) => route.fulfill({ json: { evidenceVersion: version, stores: [record, unresolved] } }));
      const page = await ctx.newPage();
      await page.goto(APP + '/stores/mapping');
      const review = page.getByRole('button', { name: 'Vérifier la liaison', exact: true });
      await review.waitFor();
      if (await page.getByRole('button', { name: 'Déplacer', exact: true }).count()) throw new Error('Historical kitchen was presented as a confirmed move');
      const unlinked = page.getByRole('row').filter({ hasText: 'demo-new' });
      if (await unlinked.getByRole('combobox').last().inputValue() !== '' || !await unlinked.getByRole('button', { name: 'Relier', exact: true }).isDisabled() || !await page.getByRole('button', { name: 'Tout relier', exact: true }).isDisabled()) throw new Error('Unmatched Uber address can preselect or link a kitchen');
      await review.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      if (await dialog.getByRole('combobox', {name: 'Cuisine', exact: true}).inputValue() !== stored.locationCode) throw new Error('Review opened on the historical kitchen');
      await page.keyboard.press('Escape');
      version = 0;
      await page.reload();
      await page.getByText('Les adresses Uber sont indisponibles. Actualisez la page pour reprendre la vérification.').waitFor();
      if (await review.count()) throw new Error('The previous address API can still offer a kitchen move');
      console.log('  PASS  Uber kitchen mapping: history, unmatched address, keyboard review and older API');
    } finally {
      await ctx.close();
    }
  }

  if (picked([{ name: 'Uber kitchen mapping' }]).length) {
    for (const lang of ['fr', 'en']) {
      const ctx = await newContext('owner', { viewport: lang === 'fr' ? { width: 390, height: 844 } : { width: 1440, height: 900 } }, { reduceMotion: true });
      try {
        await ctx.addCookies([{ name: 'fh_lang', value: lang, url: APP }]);
        const rows = [
          { id: 'demo-verified', name: 'Synthetic matched store', address: '6284 Avenue Somerled, Montréal, QC, H3X 2B6, CA', suggestedBrand: BRAND, suggestedLocation: 'NDG_6284', suggestedClover: 'TESTMERCH0002', confirmedByPlatform: true },
          { id: 'demo-unmatched', name: 'Synthetic unmatched store', address: '6284 Avenue Somerled, Montréal, ON, H3X 2B6, CA', suggestedBrand: BRAND, confirmedByPlatform: false },
          { id: 'demo-missing', name: 'Synthetic missing address', suggestedBrand: BRAND, confirmedByPlatform: false },
        ];
        let version = 1;
        let active = true;
        let releaseLate;
        let sawLate = false;
        const late = new Promise((resolve) => { releaseLate = resolve; });
        await ctx.route('**/api/foodhub/stores', (route) => route.fulfill({ json: { stores: [] } }));
        await ctx.route('**/api/foodhub/stores/known', (route) => route.fulfill({ json: { evidenceVersion: 1, stores: [] } }));
        await ctx.route('**/api/foodhub/stores/discover', (route) => route.fulfill({ json: { evidenceVersion: version, stores: rows } }));
        await ctx.route('**/api/foodhub/uber-connect/session?*', async (route) => {
          const id = new URL(route.request().url()).searchParams.get('id');
          if (id === 'b'.repeat(36)) { sawLate = true; await late; }
          if (id === 'c'.repeat(36)) return route.fulfill({ status: 503, json: { error: 'Synthetic session unavailable' } });
          return route.fulfill({ json: { evidenceVersion: version, stores: rows, active, error: null, cloverMerchants: [{ id: 'TESTMERCH0002', name: 'Synthetic register', isDefault: false }] } });
        });
        const page = await ctx.newPage();
        await page.goto(APP + '/stores/mapping?uber_connect=' + 'a'.repeat(36));
        const matched = page.getByRole('row').filter({ hasText: rows[0].name });
        await matched.getByRole('checkbox').waitFor();
        if (!await matched.getByRole('checkbox').isChecked() || await matched.getByRole('combobox').nth(1).inputValue() !== 'NDG_6284' || await matched.getByRole('combobox').nth(2).inputValue() !== 'TESTMERCH0002') throw new Error('A matched current Uber address did not suggest its kitchen and register');
        for (const item of rows.slice(1)) {
          const row = page.getByRole('row').filter({ hasText: item.name });
          if (await row.getByRole('checkbox').isChecked() || await row.getByRole('combobox').nth(1).inputValue() !== '' || await row.getByRole('combobox').nth(2).inputValue() !== '') throw new Error('Unmatched Uber evidence preselected a kitchen, Clover or activation');
        }
        await page.getByText(rows[1].address, { exact: false }).waitFor();
        version = 0;
        await page.reload();
        await matched.getByRole('checkbox').waitFor();
        if (await matched.getByRole('checkbox').isChecked() || await matched.getByRole('combobox').nth(1).inputValue() !== '' || await matched.getByRole('combobox').nth(2).inputValue() !== '') throw new Error('An older Uber session API retained automatic activation suggestions');
        version = 1;
        active = false;
        await page.reload();
        await matched.getByRole('checkbox').waitFor();
        if (!await page.getByRole('button', { name: lang === 'fr' ? 'Activer et relier' : 'Activate & link', exact: true }).isDisabled()) throw new Error('An inactive Uber session can still activate its selected stores');
        active = true;
        await page.reload();
        await matched.getByRole('checkbox').waitFor();
        await page.evaluate((id) => window.history.pushState(null, '', '?uber_connect=' + id), 'b'.repeat(36));
        if (!await waitFor(() => sawLate)) throw new Error('The replacement Uber session did not start loading');
        await matched.getByRole('checkbox').waitFor({ state: 'hidden' });
        await page.evaluate((id) => window.history.pushState(null, '', '?uber_connect=' + id), 'c'.repeat(36));
        await page.getByText('Synthetic session unavailable', { exact: true }).waitFor();
        const oldResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.get('id') === 'b'.repeat(36));
        releaseLate();
        await oldResponse;
        await page.waitForTimeout(100);
        if (await matched.count()) throw new Error('A late Uber session response replaced the failed current session');
        await page.goto(APP + '/stores/mapping');
        await page.evaluate(({ brand }) => {
          localStorage.setItem('takatak.draft.v1:owner:form:store-link:uber-demo-unmatched', JSON.stringify({ v: 1, at: new Date().toISOString(), value: { explicitDestination: true, channel: 'uber_eats', channelStoreId: 'demo-unmatched', brandName: brand, locationCode: 'NDG_MAIN', cloverMerchantId: 'TESTMERCH0002', autoAccept: false, doNotTouch: false } }));
        }, { brand: BRAND });
        await page.getByRole('button', { name: lang === 'fr' ? 'Découvrir les magasins Uber' : 'Discover Uber stores', exact: true }).click();
        await page.getByText(rows[1].address, { exact: false }).waitFor();
        await page.getByRole('button', { name: lang === 'fr' ? 'Utiliser' : 'Use', exact: true }).nth(1).click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        if (await dialog.getByRole('combobox', { name: lang === 'fr' ? 'Cuisine' : 'Kitchen', exact: true }).inputValue() !== '') throw new Error('Discovery defaulted an unmatched Uber store to the first kitchen');
        if (await dialog.getByRole('textbox', { name: lang === 'fr' ? /^Marchand Clover/ : /^Clover merchant/ }).inputValue() !== '') throw new Error('An old discovery draft restored its Clover destination');
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: lang === 'fr' ? 'Utiliser' : 'Use', exact: true }).first().click();
        await dialog.waitFor();
        if (await dialog.getByRole('combobox', { name: lang === 'fr' ? 'Cuisine' : 'Kitchen', exact: true }).inputValue() !== 'NDG_6284') throw new Error('Discovery lost the verified kitchen suggestion');
        console.log('  PASS  Uber discovery and connection: complete address, explicit kitchen choice, older API (' + lang + ')');
      } finally { await ctx.close(); }
    }
  }

  if (picked([{ name: 'Kitchen tablet status' }]).length) {
    for (const lang of ['fr', 'en']) {
      const ctx = await newContext('owner', { viewport: lang === 'fr' ? VIEWPORTS[0] : VIEWPORTS[1] });
      try {
        await ctx.addCookies([{ name: 'fh_lang', value: lang, url: APP }]);
        const page = await ctx.newPage();
        await checkTabletStatus(page, { url: APP + '/settings/devices', locationCode: brand.locationCode, lang, canManage: true });
        console.log('  PASS  Kitchen tablets: failed read, late response and recovery (' + lang + ')');
      } finally { await ctx.close(); }
    }
  }

  await scanAll(picked([...PAGES, ...PUBLIC_PAGES]));
  await motionPass(picked(PAGES), false);
  await checkPricingKeyboard();
  await checkFullscreenScreenDialog();
  if (picked([{ name: 'Platform screens wall' }]).length) {
    await verifyScreensWallStatus({ call, newContext, appUrl: APP, relayUrl: MOCK, token: SCREENS_TOKEN });
  }
  if (picked([{ name: 'TGTG ticket after blocked popup' }]).length) {
    const ctx = await newContext('owner', { viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    try {
      const { checkTgtgTicketUi } = await import('./e2e/tgtg-ticket-ui.mjs');
      await checkTgtgTicketUi(ctx, APP);
      console.log('  PASS  TGTG ticket after blocked popup (keyboard and one simulated handover)');
    } finally {
      await ctx.close();
    }
  }

  // ---------------- a new platform order: the alert pops up over the console ----------------
  // A made-up DoorDash store of the test brand (never a real store id), then one order on it. Clover is the local
  // stand-in, so the order stays "new": the pop-up with Accept / Refuse and its ringing frame (the new-order alert).
  const ddStore = await call('POST', '/api/foodhub/stores', { body: { channel: 'doordash', channelStoreId: 'a11y-dd-store', brandName: BRAND, locationCode: brand.locationCode } });
  const ddOrder = await call('POST', '/api/foodhub/webhooks/doordash', { auth: false, headers: { authorization: 'dd-hook-a11y' }, body: { id: 'a11y-dd-order-1', store: { merchant_supplied_id: 'a11y-dd-store' }, consumer: { first_name: 'Test', last_name: 'A.' }, subtotal: 1250, tax: 187, categories: [{ name: 'Plats', items: [{ name: 'Pita au poulet', quantity: 1, price: 1250, merchant_supplied_id: 'a11y-pita', extras: [] }] }] } });
  const alertUp = ddStore.json?.store && ddOrder.status < 300 && await waitFor(async () => ((await call('GET', '/api/foodhub/orders?limit=50')).json?.orders ?? []).some((o) => o.externalOrderId === 'a11y-dd-order-1'), 10000);
  console.log(`
New DoorDash order on a test store: ${alertUp ? 'received' : `NOT received (store ${ddStore.status}, webhook ${ddOrder.status} ${ddOrder.text.slice(0, 120)})`}`);
  if (!alertUp) problems.push('the test platform order did not arrive: the new-order alert was not checked');
  const ALERT_PAGES = [
    { name: 'New-order alert · kitchen', path: '/kitchen', who: 'owner', kitchen: true, dialog: true },
    { name: 'New-order alert · orders board', path: '/orders', who: 'owner', dialog: true },
  ];
  if (alertUp) {
    await scanAll(picked(ALERT_PAGES));
    await motionPass(picked(ALERT_PAGES), true);
  }

  console.log('\nReduced motion (system prefers-reduced-motion and the console\'s own setting, phone and desktop): no running CSS animation except the new-order alert\'s ring, which keeps ringing at desktop size');
  for (const l of motionLines) console.log(l);

  // ---------------- summary ----------------
  console.log('\nSummary (violations = axe rules broken on the page; WCAG 2.0 / 2.1 / 2.2 A/AA)');
  console.log('  page                                     | viewport | critical | serious | moderate | minor');
  for (const r of results) console.log(`  ${r.page.padEnd(40).slice(0, 40)} | ${r.viewport.padEnd(8)} | ${String(r.counts.critical).padStart(8)} | ${String(r.counts.serious).padStart(7)} | ${String(r.counts.moderate).padStart(8)} | ${String(r.counts.minor).padStart(5)}`);
  const failingScans = results.filter((r) => r.failing > 0);
  const motionFails = motion.filter((m) => m.bad > 0);
  for (const p of problems) console.log(`  FAIL  ${p}`);
  if (failingScans.length || motionFails.length || problems.length) {
    exitCode = 1;
    console.log(`\nAccessibility check FAILED: ${failingScans.length} page scan(s) with serious/critical violations, ${motionFails.length} reduced-motion check(s) failing, ${problems.length} page problem(s).`);
  } else {
    console.log(`\nAccessibility check passed: ${results.length} scans (${new Set(results.map((result) => result.page)).size} distinct page states), 0 serious/critical violations; reduced motion respected on ${motion.length} page checks (${MOTION_MODES.length} settings × ${VIEWPORTS.length} sizes).`);
  }
  console.log(`(${outside.length} calls answered by the local stand-in; nothing left the machine.)`);
} catch (e) {
  exitCode = 1;
  console.error(`\nAccessibility check could not run: ${e instanceof Error ? e.stack || e.message : String(e)}`);
  console.error(`\n--- app log ---\n${appLog.slice(-4000)}`);
} finally {
  await browser?.close().catch(() => {});
  app.kill('SIGTERM');
  smtp.close(); mock.close();
}
process.exit(exitCode);
