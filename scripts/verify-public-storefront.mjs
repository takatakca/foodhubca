// Complement to verify-live: read-only preflight for an explicitly approved public storefront.
// No navigation, checkout, sign-in, provider request or proof of rendered UX/menu accuracy/fulfilment; HTML is parsed in a CSP-locked offline Chromium document.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const origin = 'https://foodhub.on2go.ca';
const validSha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/i.test(s);
const validSlug = (s) => typeof s === 'string' && /^[a-z0-9-]{2,40}$/.test(s);
const usage = 'node scripts/verify-public-storefront.mjs --sha FULL_SHA (--slug APPROVED_SLUG --brand APPROVED_BRAND | --all-live true)';

export function parseStorefrontOptions(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!['--sha', '--slug', '--brand', '--all-live'].includes(key) || !argv[i + 1] || Object.hasOwn(out, key.slice(2).replace('-live', 'Live'))) throw new Error(usage);
    const name = key.slice(2).replace('-live', 'Live');
    out[name] = argv[i + 1];
  }
  return out;
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const MAX_PRICE_CENTS = 10_000_000;

function validCadPrice(value) {
  const match = typeof value === 'string' ? /^(0|[1-9]\d{0,5})\.(\d{2})$/.exec(value) : null;
  if (!match) return false;
  const cents = Number(match[1]) * 100 + Number(match[2]);
  return Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_PRICE_CENTS;
}

/**
 * Parse untrusted response bodies with Chromium's scripting-enabled WHATWG HTML parser in a
 * CSP-locked active document. This gives <noscript> the same text semantics as a normal FoodHub
 * browser while inline/external scripts and all referenced resources remain blocked. The browser
 * context is also offline and every network request is aborted.
 */
export async function createPublicHtmlParser() {
  const candidates = [
    process.env.FOODHUB_HTML_PARSER_CHROMIUM,
    process.env.CHROME_BIN,
    process.env.PW_CHROMIUM,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter((value) => typeof value === 'string' && value.length > 0);
  const executablePath = candidates.find((candidate) => existsSync(candidate));
  const launchOptions = { headless: true, args: ['--no-sandbox', '--disable-background-networking'] };
  if (executablePath) launchOptions.executablePath = executablePath;

  let browser;
  try {
    browser = await chromium.launch(launchOptions);
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('**/*', (route) => route.abort());
    const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'none\'; img-src \'none\'; media-src \'none\'; font-src \'none\'; connect-src \'none\'; frame-src \'none\'; object-src \'none\';">';
    const parse = async (html, path) => {
      try {
        // Use the active document parser so noscript follows the scripting-enabled
        // browser state. The CSP blocks inline/external scripts before the source is parsed.
        await page.setContent('<!doctype html>' + csp + html, { waitUntil: 'domcontentloaded' });
        return await page.evaluate(() => {
          const htmlNamespace = 'http://www.w3.org/1999/xhtml';
          const anchors = Array.from(document.querySelectorAll('a[href]'))
            .filter((node) => node.namespaceURI === htmlNamespace && !node.closest('noscript'))
            .map((node) => node.getAttribute('href') || '');
          const jsonLd = Array.from(document.querySelectorAll('script[type]'))
            .filter((node) => node.namespaceURI === htmlNamespace
              && !node.closest('noscript')
              && (node.getAttribute('type') || '').trim().toLowerCase() === 'application/ld+json')
            .map((node) => node.textContent || '');
          return { anchors, jsonLd };
        });
      } catch {
        throw new Error(path + ': HTML parse failed');
      }
    };
    return {
      parse,
      close: async () => {
        await context.close().catch(() => undefined);
        await browser.close();
      },
    };
  } catch (error) {
    if (browser) await browser.close().catch(() => undefined);
    const detail = error instanceof Error ? error.message.split('\n')[0] : 'unknown error';
    throw new Error('Chromium is required for the isolated HTML5 preflight parser: ' + detail);
  }
}

async function restaurantData(html, path, parseHtml) {
  const restaurants = [];
  for (const body of (await parseHtml(html, path)).jsonLd) {
    let data;
    try { data = JSON.parse(body); } catch { throw new Error(`${path}: invalid JSON-LD`); }
    if (data?.['@type'] === 'Restaurant') restaurants.push(data);
  }
  check(restaurants.length === 1, `${path}: expected exactly one Restaurant JSON-LD block`);
  return restaurants[0];
}

function storefrontSlugs(anchors, lang) {
  // storefrontHref pins the index language. The default French canonical path also has a bare form.
  const slugs = new Set();
  for (const href of anchors) {
    if (typeof href !== 'string') continue;
    const match = /^\/commander\/([a-z0-9-]{2,40})(?:\?lang=(fr|en))?$/.exec(href);
    if (!match) continue;
    if ((match[2] ?? 'fr') !== (lang === 'en-CA' ? 'en' : 'fr')) continue;
    slugs.add(match[1]);
  }
  return [...slugs].sort();
}

async function verifyMenuPage({ slug, lang, request, parseHtml }) {
  const suffix = lang === 'en-CA' ? '?lang=en' : '';
  const menuPath = `/commander/${slug}${suffix}`;
  const menu = await (await request(menuPath, 'text/html')).text();
  const data = await restaurantData(menu, menuPath, parseHtml);
  check(typeof data.name === 'string' && data.name.trim().length > 0 && data.name.length <= 120, `${menuPath}: restaurant name missing`);
  check(data.url === `${origin}${menuPath}`, `${menuPath}: restaurant URL mismatch`);
  check(data.hasMenu?.inLanguage === lang, `${menuPath}: structured menu language mismatch`);
  const sections = data.hasMenu?.hasMenuSection;
  check(Array.isArray(sections) && sections.length > 0, `${menuPath}: no structured menu sections`);
  const items = sections.flatMap((section) => Array.isArray(section?.hasMenuItem) ? section.hasMenuItem : []);
  check(items.length > 0 && items.every((item) => {
    const price = item?.offers?.price;
    return typeof item?.name === 'string' && item.name.trim().length > 0
      && item.offers?.priceCurrency === 'CAD' && validCadPrice(price);
  }), `${menuPath}: empty or invalid structured menu items`);
  return { brand: data.name.trim(), sections: sections.length, items: items.length };
}

export async function verifyLivePublicStorefronts({ sha, fetchImpl = fetch, parseHtmlImpl } = {}) {
  check(validSha(sha), 'A full 40-character expected SHA is required');
  const parser = parseHtmlImpl ? null : await createPublicHtmlParser();
  const parseHtml = parseHtmlImpl ?? parser.parse;
  try {
    const request = async (path, type) => {
      let response;
      try {
        response = await fetchImpl(new URL(path, origin), { method: 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      } catch { throw new Error(`${path}: GET unreachable`); }
      check(response.status === 200, `${path}: HTTP ${response.status}, expected 200`);
      const mediaType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
      check(mediaType === type, `${path}: unexpected content type`);
      return response;
    };
    const release = async () => {
      const res = await request('/api/release', 'application/json');
      let r;
      try { r = await res.json(); } catch { throw new Error('/api/release: invalid JSON'); }
      check(r?.app === 'foodhub' && r.ok === true && validSha(r.sha) && r.sha.toLowerCase() === sha.toLowerCase(), '/api/release: exact FoodHub SHA not proved');
    };

    await release();
    const indexes = {};
    for (const lang of ['fr-CA', 'en-CA']) {
      const suffix = lang === 'en-CA' ? '?lang=en' : '';
      const indexPath = `/commander${suffix}`;
      const html = await (await request(indexPath, 'text/html')).text();
      indexes[lang] = storefrontSlugs((await parseHtml(html, indexPath)).anchors, lang);
    }
    check(indexes['fr-CA'].length > 0, '/commander: no live ordering pages published');
    check(JSON.stringify(indexes['fr-CA']) === JSON.stringify(indexes['en-CA']), '/commander: FR/EN live storefront lists differ');

    const storefronts = [];
    for (const slug of indexes['fr-CA']) {
      const fr = await verifyMenuPage({ slug, lang: 'fr-CA', request, parseHtml });
      const en = await verifyMenuPage({ slug, lang: 'en-CA', request, parseHtml });
      check(fr.brand === en.brand, `/commander/${slug}: FR/EN restaurant identity mismatch`);
      storefronts.push({ slug, brand: fr.brand, fr: { sections: fr.sections, items: fr.items }, en: { sections: en.sections, items: en.items } });
    }
    await release();
    return {
      sha: sha.toLowerCase(),
      storefronts,
      scope: 'GET-only discovery and structural HTML/JSON-LD preflight of every storefront currently published by /commander; parsed with CSP-locked offline Chromium HTML5 parser; NOT rendered browser, cart, account, payment, fulfilment or price-accuracy certification',
    };
  } finally {
    if (parser) await parser.close();
  }
}

export async function verifyPublicStorefront({ sha, slug, brand, fetchImpl = fetch, parseHtmlImpl } = {}) {
  check(validSha(sha), 'A full 40-character expected SHA is required');
  check(validSlug(slug), 'An approved storefront slug is required');
  check(typeof brand === 'string' && brand.trim().length > 0 && brand.length <= 120, 'An approved exact brand name is required');
  const parser = parseHtmlImpl ? null : await createPublicHtmlParser();
  const parseHtml = parseHtmlImpl ?? parser.parse;
  try {
  const request = async (path, type) => {
    let response;
    try {
      response = await fetchImpl(new URL(path, origin), { method: 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    } catch { throw new Error(`${path}: GET unreachable`); }
    check(response.status === 200, `${path}: HTTP ${response.status}, expected 200`);
    const mediaType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    check(mediaType === type, `${path}: unexpected content type`);
    return response;
  };
  const release = async () => {
    const res = await request('/api/release', 'application/json');
    let r;
    try { r = await res.json(); } catch { throw new Error('/api/release: invalid JSON'); }
    check(r?.app === 'foodhub' && r.ok === true && validSha(r.sha) && r.sha.toLowerCase() === sha.toLowerCase(), '/api/release: exact FoodHub SHA not proved');
  };
  await release();
  const results = [];
  for (const lang of ['fr-CA', 'en-CA']) {
    const suffix = lang === 'en-CA' ? '?lang=en' : '';
    const menuPath = `/commander/${slug}${suffix}`;
    const indexPath = `/commander${suffix}`;
    const index = await (await request(indexPath, 'text/html')).text();
    // Only a real DOM-like anchor in active HTML counts; comments, templates, textareas and attribute strings do not.
    const anchors = (await parseHtml(index, indexPath)).anchors;
    check(storefrontSlugs(anchors, lang).includes(slug), `${indexPath}: approved storefront link missing`);
    const menu = await (await request(menuPath, 'text/html')).text();
    const data = await restaurantData(menu, menuPath, parseHtml);
    check(data.name === brand && data.url === `${origin}${menuPath}`, `${menuPath}: approved restaurant identity not proved`);
    check(data.hasMenu?.inLanguage === lang, `${menuPath}: structured menu language mismatch`);
    const sections = data.hasMenu?.hasMenuSection;
    check(Array.isArray(sections) && sections.length > 0, `${menuPath}: no structured menu sections`);
    const items = sections.flatMap((section) => Array.isArray(section?.hasMenuItem) ? section.hasMenuItem : []);
    check(items.length > 0 && items.every((item) => {
      const price = item?.offers?.price;
      return typeof item?.name === 'string' && item.name.trim().length > 0
        && item.offers?.priceCurrency === 'CAD' && validCadPrice(price);
    }), `${menuPath}: empty or invalid structured menu items`);
    results.push({ lang, sections: sections.length, items: items.length });
  }
  await release();
  return { sha: sha.toLowerCase(), results, scope: 'GET-only structural HTML/JSON-LD preflight parsed with CSP-locked offline Chromium HTML5 parser; NOT rendered browser certification, cart, accounts, price accuracy, availability or order certification' };
  } finally {
    if (parser) await parser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseStorefrontOptions(process.argv.slice(2));
    const report = options.allLive === 'true'
      ? await verifyLivePublicStorefronts({ sha: options.sha })
      : await verifyPublicStorefront(options);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error('FAIL public storefront preflight: ' + (error instanceof Error ? error.message : 'unknown error'));
    process.exitCode = 1;
  }
}
