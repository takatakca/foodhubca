// Complement to verify-live: read-only preflight for an explicitly approved public storefront.
// No browser, checkout, sign-in, provider request or proof of menu accuracy/fulfilment.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const origin = 'https://foodhub.on2go.ca';
const validSha = (s) => typeof s === 'string' && /^[a-f0-9]{40}$/i.test(s);
const validSlug = (s) => typeof s === 'string' && /^[a-z0-9-]{2,40}$/.test(s);
const usage = 'node scripts/verify-public-storefront.mjs --sha FULL_SHA --slug APPROVED_SLUG --brand APPROVED_BRAND';

export function parseStorefrontOptions(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!['--sha', '--slug', '--brand'].includes(key) || !argv[i + 1] || Object.hasOwn(out, key.slice(2))) throw new Error(usage);
    out[key.slice(2)] = argv[i + 1];
  }
  return out;
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function restaurantData(html, path) {
  const matches = [...html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)];
  const restaurants = [];
  for (const [, body] of matches) {
    let data;
    try { data = JSON.parse(body); } catch { throw new Error(`${path}: invalid JSON-LD`); }
    if (data?.['@type'] === 'Restaurant') restaurants.push(data);
  }
  check(restaurants.length === 1, `${path}: expected exactly one Restaurant JSON-LD block`);
  return restaurants[0];
}

export async function verifyPublicStorefront({ sha, slug, brand, fetchImpl = fetch } = {}) {
  check(validSha(sha), 'A full 40-character expected SHA is required');
  check(validSlug(slug), 'An approved storefront slug is required');
  check(typeof brand === 'string' && brand.trim().length > 0 && brand.length <= 120, 'An approved exact brand name is required');
  const request = async (path, type) => {
    let response;
    try {
      response = await fetchImpl(new URL(path, origin), { method: 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(15000) });
    } catch { throw new Error(`${path}: GET unreachable`); }
    check(response.status === 200, `${path}: HTTP ${response.status}, expected 200`);
    check((response.headers.get('content-type') || '').toLowerCase().includes(type), `${path}: unexpected content type`);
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
    // Actual anchor in server HTML, not a JSON payload or arbitrary substring.
    const anchors = [...index.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '').matchAll(/<a\b[^>]*\shref=["']([^"']+)["'][^>]*>/gi)];
    check(anchors.some(([, href]) => href === menuPath), `${indexPath}: approved storefront link missing`);
    const menu = await (await request(menuPath, 'text/html')).text();
    const data = restaurantData(menu, menuPath);
    check(data.name === brand && data.url === `${origin}/commander/${slug}`, `${menuPath}: approved restaurant identity not proved`);
    check(data.hasMenu?.inLanguage === lang, `${menuPath}: structured menu language mismatch`);
    const sections = data.hasMenu?.hasMenuSection;
    check(Array.isArray(sections) && sections.length > 0, `${menuPath}: no structured menu sections`);
    const items = sections.flatMap((section) => Array.isArray(section?.hasMenuItem) ? section.hasMenuItem : []);
    check(items.length > 0 && items.every((item) => typeof item?.name === 'string' && item.name.trim() && item.offers?.priceCurrency === 'CAD' && typeof item.offers.price === 'string' && /^\d+\.\d{2}$/.test(item.offers.price) && Number(item.offers.price) > 0), `${menuPath}: empty or invalid structured menu items`);
    results.push({ lang, sections: sections.length, items: items.length });
  }
  await release();
  return { sha: sha.toLowerCase(), results, scope: 'GET-only HTML/JSON-LD preflight; NOT browser, cart, accounts, price accuracy, availability or order certification' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await verifyPublicStorefront(parseStorefrontOptions(process.argv.slice(2)));
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error('FAIL public storefront preflight: ' + (error instanceof Error ? error.message : 'unknown error'));
    process.exitCode = 1;
  }
}
