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

function tagEnd(html, start, path) {
  let quote = null;
  for (let i = start + 1; i < html.length; i++) {
    const ch = html[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  throw new Error(`${path}: malformed HTML`);
}

function tagAttributes(tagText, path) {
  const nameMatch = /^[A-Za-z][A-Za-z0-9:-]*/.exec(tagText);
  if (!nameMatch) throw new Error(`${path}: malformed start tag`);
  const attrs = new Map();
  let i = nameMatch[0].length;
  while (i < tagText.length) {
    while (i < tagText.length && /\s/.test(tagText[i])) i++;
    if (i >= tagText.length || tagText[i] === '/') break;
    const nameStart = i;
    while (i < tagText.length && !/[\s=\/]/.test(tagText[i])) i++;
    if (i === nameStart) throw new Error(`${path}: malformed attribute`);
    const name = tagText.slice(nameStart, i).toLowerCase();
    while (i < tagText.length && /\s/.test(tagText[i])) i++;
    let value = '';
    if (tagText[i] === '=') {
      i++;
      while (i < tagText.length && /\s/.test(tagText[i])) i++;
      if (i >= tagText.length) throw new Error(`${path}: missing attribute value`);
      const quote = tagText[i] === '"' || tagText[i] === "'" ? tagText[i++] : null;
      const valueStart = i;
      if (quote) {
        while (i < tagText.length && tagText[i] !== quote) i++;
        if (i >= tagText.length) throw new Error(`${path}: unclosed attribute quote`);
        value = tagText.slice(valueStart, i);
        i++;
      } else {
        while (i < tagText.length && !/[\s"'=<>\`]/.test(tagText[i])) i++;
        if (i === valueStart) throw new Error(`${path}: missing attribute value`);
        value = tagText.slice(valueStart, i);
      }
    }
    if (!attrs.has(name)) attrs.set(name, value);
  }
  return attrs;
}

function closeRawElement(html, tag, from, path) {
  const lower = html.toLowerCase();
  const needle = `</${tag}`;
  let cursor = from;
  while (cursor < html.length) {
    const start = lower.indexOf(needle, cursor);
    if (start < 0) break;
    const boundary = lower[start + needle.length];
    if (boundary === undefined || /[\s/>]/.test(boundary)) {
      return { start, end: tagEnd(html, start, path) + 1 };
    }
    cursor = start + needle.length;
  }
  throw new Error(`${path}: unclosed <${tag}>`);
}

function publicHtmlFacts(html, path) {
  const anchors = [];
  const jsonLd = [];
  let i = 0;
  let templateDepth = 0;
  const rawText = new Set(['style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
  while (i < html.length) {
    const start = html.indexOf('<', i);
    if (start < 0) break;
    if (html.startsWith('<!--', start)) {
      const end = html.indexOf('-->', start + 4);
      if (end < 0) throw new Error(`${path}: unclosed HTML comment`);
      i = end + 3;
      continue;
    }
    const end = tagEnd(html, start, path);
    // HTML does not permit whitespace between '<' (or '</') and the tag name.
    // Do not trim here: treating '< a ...>' or '</ template>' as tags creates false evidence.
    const tagText = html.slice(start + 1, end);
    const match = /^\/?([A-Za-z][A-Za-z0-9:-]*)/.exec(tagText);
    if (!match) { i = end + 1; continue; }
    const tag = match[1].toLowerCase();
    const closing = /^\//.test(tagText);
    if (closing) {
      if (tag === 'template' && templateDepth > 0) templateDepth--;
      i = end + 1;
      continue;
    }
    if (tag === 'template') {
      templateDepth++;
      i = end + 1;
      continue;
    }
    const attrs = tagAttributes(tagText, path);
    // <plaintext> switches the HTML tokenizer to plaintext for the rest of the document.
    // Nothing after it can provide an active anchor or JSON-LD script.
    if (tag === 'plaintext') break;
    if (tag === 'script') {
      const close = closeRawElement(html, tag, end + 1, path);
      if (templateDepth === 0 && (attrs.get('type') || '').trim().toLowerCase() === 'application/ld+json') {
        jsonLd.push(html.slice(end + 1, close.start));
      }
      i = close.end;
      continue;
    }
    if (rawText.has(tag)) {
      i = closeRawElement(html, tag, end + 1, path).end;
      continue;
    }
    if (tag === 'a' && templateDepth === 0 && attrs.has('href')) {
      anchors.push(attrs.get('href'));
    }
    i = end + 1;
  }
  return { anchors, jsonLd };
}

function restaurantData(html, path) {
  const restaurants = [];
  for (const body of publicHtmlFacts(html, path).jsonLd) {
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
    const anchors = publicHtmlFacts(index, indexPath).anchors;
    check(anchors.includes(menuPath), `${indexPath}: approved storefront link missing`);
    const menu = await (await request(menuPath, 'text/html')).text();
    const data = restaurantData(menu, menuPath);
    check(data.name === brand && data.url === `${origin}/commander/${slug}`, `${menuPath}: approved restaurant identity not proved`);
    check(data.hasMenu?.inLanguage === lang, `${menuPath}: structured menu language mismatch`);
    const sections = data.hasMenu?.hasMenuSection;
    check(Array.isArray(sections) && sections.length > 0, `${menuPath}: no structured menu sections`);
    const items = sections.flatMap((section) => Array.isArray(section?.hasMenuItem) ? section.hasMenuItem : []);
    check(items.length > 0 && items.every((item) => {
      const price = item?.offers?.price;
      const amount = typeof price === 'string' && /^\d+\.\d{2}$/.test(price) ? Number(price) : Number.NaN;
      return typeof item?.name === 'string' && item.name.trim() && item.offers?.priceCurrency === 'CAD' && Number.isFinite(amount) && amount > 0;
    }), `${menuPath}: empty or invalid structured menu items`);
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
