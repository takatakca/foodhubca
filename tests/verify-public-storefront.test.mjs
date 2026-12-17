import { afterAll, beforeAll, describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { createPublicHtmlParser, parseStorefrontOptions, verifyLivePublicStorefronts, verifyPublicStorefront } from '../scripts/verify-public-storefront.mjs';

const chromiumAvailable = [
  process.env.FOODHUB_HTML_PARSER_CHROMIUM,
  process.env.CHROME_BIN,
  process.env.PW_CHROMIUM,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  chromium.executablePath(),
].filter((value) => typeof value === 'string' && value.length > 0).some((value) => existsSync(value));

let parseHtmlImpl;
let closeHtmlParser;

const SHA = 'a'.repeat(40);
const params = { sha: SHA, slug: 'fixture', brand: 'Fixture Café' };
function fixture({ wrongRelease = 0, wrongUrl = false, missingLink = false, linkContainer = '', linkVariant = '', jsonContainer = '', jsonVariant = '', wrongName = false, wrongLang = false, empty = false, badPrice = false, hugePrice = false, overLimitPrice = false, redirect = false, badType = false, nearHtmlType = false, invalidJson = false } = {}) {
  const calls = [];
  let releases = 0;
  return { calls, fetchImpl: async (url, opts) => {
    assert.equal(url.origin, 'https://foodhub.on2go.ca');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'manual');
    assert.equal(opts.cache, 'no-store');
    calls.push(url.pathname + url.search);
    if (url.pathname === '/api/release') return Response.json({ app: 'foodhub', ok: true, sha: ++releases === wrongRelease ? 'b'.repeat(40) : SHA });
    const en = url.searchParams.get('lang') === 'en';
    const type = { 'content-type': badType ? 'application/json' : nearHtmlType ? 'text/html-fake' : 'text/html; charset=utf-8' };
    if (url.pathname === '/commander') {
      const href = `/commander/fixture${en ? '?lang=en' : linkVariant === 'explicit-fr' ? '?lang=fr' : linkVariant === 'wrong-language' ? '?lang=es' : ''}`;
      const anchor = linkVariant === 'title-fake-href' ? `<a title='href="${href}"'>Fixture</a>`
        : linkVariant === 'href-character-reference' ? `<a href="${href.replaceAll('/', '&#47;')}">Fixture</a>`
        : linkVariant === 'leading-space-start-tag' ? `< a href="${href}">Fixture</a>`
        // '=' is forbidden inside an unquoted HTML attribute value, so only the FR path is a valid unquoted fixture.
        : linkVariant === 'unquoted-href' && !en ? `<a href=${href}>Fixture</a>`
        : linkVariant === 'quoted-fake-before-real' ? `<a title='href="/commander/not-approved"' href="${href}">Fixture</a>`
        : `<a href="${href}">Fixture</a>`;
      const wrapped = linkVariant === 'script-injected-anchor' ? `<script>document.write('<a href="${href}">Fixture</a>')</script>`
        : linkVariant === 'literal-less-than-before-anchor' ? `<div>2 < 3 ${anchor}</div>`
        : linkVariant === 'textarea-pseudo-self-close' ? `<textarea/>${anchor}</textarea>`
        : linkVariant === 'textarea-close-prefix' ? `<textarea>x</textareax>${anchor}</textarea>`
        : linkVariant === 'script-close-prefix' ? `<script>x</scriptx>${anchor}</script>`
        : linkVariant === 'noscript-anchor' ? `<noscript>${anchor}</noscript>`
        : linkVariant === 'template-fake-close-whitespace' ? `<template>x</ template>${anchor}</template>`
        : linkVariant === 'plaintext-rest' ? `<plaintext>${anchor}`
        : linkContainer === 'comment' ? `<!-- ${anchor} -->`
        : linkContainer === 'template' ? `<template>${anchor}</template>`
        : linkContainer === 'textarea' ? `<textarea>${anchor}</textarea>`
        : linkContainer === 'attribute' ? `<div data-content='${anchor.replaceAll("'", "&apos;")}'></div>`
        : anchor;
      return new Response(missingLink ? '<script>const fake = \'<a href="/commander/fixture">fixture</a>\'</script>' : wrapped, { headers: type });
    }
    assert.equal(url.pathname, '/commander/fixture');
    if (redirect) return new Response(null, { status: 302, headers: { location: 'https://example.com/' } });
    const data = { '@type': 'Restaurant', name: wrongName ? 'Other' : params.brand, url: `https://foodhub.on2go.ca/commander/fixture${en && !wrongUrl ? '?lang=en' : ''}`, hasMenu: { inLanguage: wrongLang ? 'es' : en ? 'en-CA' : 'fr-CA', hasMenuSection: empty ? [] : [{ hasMenuItem: [{ name: 'Item', offers: { price: badPrice ? '0.00' : hugePrice ? `${'9'.repeat(400)}.00` : overLimitPrice ? '100000.01' : '12.50', priceCurrency: 'CAD' } }] }] } };
    const body = invalidJson ? '{' : JSON.stringify(data);
    const structured = jsonVariant === 'quoted-data-note-type' ? `<script data-note='type="application/ld+json"'>${body}</script>`
      : jsonVariant === 'type-character-reference' ? `<script type="application/ld&#43;json">${body}</script>`
      : jsonContainer === 'data-type' ? `<script data-type="application/ld+json">${body}</script>`
      : `<script type="application/ld+json">${body}</script>`;
    const wrappedStructured = jsonContainer === 'comment' ? `<!-- ${structured} -->`
      : jsonContainer === 'template' ? `<template>${structured}</template>`
      : jsonContainer === 'noscript' ? `<noscript>${structured}</noscript>`
      : structured;
    return new Response(wrappedStructured, { headers: type });
  } };
}

describe.skipIf(!chromiumAvailable)('Public storefront GET-only preflight (no network)', () => {
  // Chromium startup can exceed Vitest's 10 s default on shared CI runners; keep assertions unchanged.
  beforeAll(async () => {
    const parser = await createPublicHtmlParser();
    parseHtmlImpl = parser.parse;
    closeHtmlParser = parser.close;
  }, 60_000);
  afterAll(async () => { await closeHtmlParser?.(); }, 30_000);

  it('pins release before and after both languages; exact ordered paths', async () => {
    const f = fixture(); const r = await verifyPublicStorefront({ ...params, ...f, parseHtmlImpl });
    assert.equal(r.results.length, 2);
    assert.equal(r.results[1].items, 1);
    assert.deepEqual(f.calls, ['/api/release','/commander','/commander/fixture','/commander?lang=en','/commander/fixture?lang=en','/api/release']);
    assert.match(r.scope, /NOT rendered browser/);
  });
  it('discovers the storefronts actually published in both languages and verifies every page', async () => {
    const f = fixture();
    const r = await verifyLivePublicStorefronts({ sha: SHA, ...f, parseHtmlImpl });
    assert.deepEqual(r.storefronts, [{
      slug: 'fixture',
      brand: 'Fixture Café',
      fr: { sections: 1, items: 1 },
      en: { sections: 1, items: 1 },
    }]);
    assert.deepEqual(f.calls, ['/api/release','/commander','/commander?lang=en','/commander/fixture','/commander/fixture?lang=en','/api/release']);
    assert.match(r.scope, /every storefront currently published/);
  });
  it('recognizes the French links generated by storefrontHref in both modes', async () => {
    const f = fixture({ linkVariant: 'explicit-fr' });
    const all = await verifyLivePublicStorefronts({ sha: SHA, ...f, parseHtmlImpl });
    assert.deepEqual(all.storefronts.map(s => s.slug), [params.slug]);
    const single = await verifyPublicStorefront({ ...params, ...fixture({ linkVariant: 'explicit-fr' }), parseHtmlImpl });
    assert.deepEqual(single.results.map(r => r.lang), ['fr-CA', 'en-CA']);
  });
  it('rejects an unrelated index language and an English menu with the French canonical URL', async () => {
    const foreign = { linkVariant: 'wrong-language' };
    await assert.rejects(verifyLivePublicStorefronts({ sha: SHA, ...fixture(foreign), parseHtmlImpl }), /no live ordering pages published/);
    await assert.rejects(verifyPublicStorefront({ ...params, ...fixture(foreign), parseHtmlImpl }), /approved storefront link missing/);
    await assert.rejects(verifyLivePublicStorefronts({ sha: SHA, ...fixture({ wrongUrl: true }), parseHtmlImpl }), /restaurant URL mismatch/);
    await assert.rejects(verifyPublicStorefront({ ...params, ...fixture({ wrongUrl: true }), parseHtmlImpl }), /identity not proved/);
  });
  it('refuses to certify direct ordering when /commander publishes no active storefront', async () => {
    const f = fixture({ missingLink: true });
    await assert.rejects(verifyLivePublicStorefronts({ sha: SHA, ...f, parseHtmlImpl }), /no live ordering pages published/);
    assert.deepEqual(f.calls, ['/api/release','/commander','/commander?lang=en']);
  });
  it('refuses inconsistent FR and EN storefront indexes before opening a menu page', async () => {
    const f = fixture();
    const original = f.fetchImpl;
    f.fetchImpl = async (url, opts) => {
      if (url.pathname === '/commander' && url.searchParams.get('lang') === 'en') {
        f.calls.push('/commander?lang=en');
        return new Response('<a href="/commander/other?lang=en">Other</a>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      return original(url, opts);
    };
    await assert.rejects(verifyLivePublicStorefronts({ sha: SHA, ...f, parseHtmlImpl }), /FR\/EN live storefront lists differ/);
    assert.deepEqual(f.calls, ['/api/release','/commander','/commander?lang=en']);
  });
  it('refuses incomplete or unsafe input before any request', async () => {
    const f = fixture();
    for (const bad of [{ sha: 'abc' }, { slug: '../private' }, { brand: ' ' }]) await assert.rejects(verifyPublicStorefront({ ...params, ...f, parseHtmlImpl, ...bad }));
    assert.equal(f.calls.length, 0);
    assert.deepEqual(parseStorefrontOptions(['--sha', SHA, '--all-live', 'true']), { sha: SHA, allLive: 'true' });
    assert.throws(() => parseStorefrontOptions(['--sha', SHA, '--url', 'https://other.test']));
    assert.throws(() => parseStorefrontOptions(['--sha', SHA, '--sha', SHA]));
  });
  for (const [label, options] of [
    ['comment-only anchor', { linkContainer: 'comment' }],
    ['template-only anchor', { linkContainer: 'template' }],
    ['textarea-only anchor', { linkContainer: 'textarea' }],
    ['attribute-only anchor', { linkContainer: 'attribute' }],
    ['noscript-only anchor', { linkVariant: 'noscript-anchor' }],
    ['script-generated anchor is blocked by CSP', { linkVariant: 'script-injected-anchor' }],
    ['comment-only JSON-LD', { jsonContainer: 'comment' }],
    ['template-only JSON-LD', { jsonContainer: 'template' }],
    ['noscript-only JSON-LD', { jsonContainer: 'noscript' }],
    ['data-type JSON-LD', { jsonContainer: 'data-type' }],
    ['near-miss HTML MIME', { nearHtmlType: true }],
    ['non-finite huge price', { hugePrice: true }],
  ]) it(`rejects inert or ambiguous evidence: ${label}`, async () => {
    await assert.rejects(verifyPublicStorefront({ ...params, ...fixture(options), parseHtmlImpl }));
  });
  for (const [label, options] of [
    ['href only inside quoted title attribute', { linkVariant: 'title-fake-href' }],
    ['textarea pseudo-self-close keeps following anchor inert', { linkVariant: 'textarea-pseudo-self-close' }],
    ['textarea closing-tag prefix keeps following anchor inert', { linkVariant: 'textarea-close-prefix' }],
    ['script closing-tag prefix keeps following anchor inert', { linkVariant: 'script-close-prefix' }],
    ['JSON-LD type only inside quoted data-note attribute', { jsonVariant: 'quoted-data-note-type' }],
    ['whitespace after < does not create an anchor', { linkVariant: 'leading-space-start-tag' }],
    ['whitespace after </ does not close template', { linkVariant: 'template-fake-close-whitespace' }],
    ['plaintext keeps following anchor inert', { linkVariant: 'plaintext-rest' }],
  ]) it(`rejects parser differential evidence: ${label}`, async () => {
    await assert.rejects(verifyPublicStorefront({ ...params, ...fixture(options), parseHtmlImpl }));
  });
  for (const [label, options] of [
    ['unquoted href', { linkVariant: 'unquoted-href' }],
    ['real href after unrelated quoted fake href', { linkVariant: 'quoted-fake-before-real' }],
    ['literal less-than text before active anchor', { linkVariant: 'literal-less-than-before-anchor' }],
    ['character references in href are decoded', { linkVariant: 'href-character-reference' }],
  ]) it(`accepts valid active anchor syntax: ${label}`, async () => {
    const r = await verifyPublicStorefront({ ...params, ...fixture(options), parseHtmlImpl });
    assert.equal(r.results.length, 2);
  });
  it('accepts a JSON-LD MIME type whose plus sign is a valid character reference', async () => {
    const r = await verifyPublicStorefront({ ...params, ...fixture({ jsonVariant: 'type-character-reference' }), parseHtmlImpl });
    assert.equal(r.results.length, 2);
  });
  for (const [label, options, message] of [
    ['wrong initial SHA', { wrongRelease: 1 }, /SHA not proved/],
    ['release changes during probe', { wrongRelease: 2 }, /SHA not proved/],
    ['index contains only a script fake link', { missingLink: true }, /link missing/],
    ['wrong restaurant', { wrongName: true }, /identity not proved/],
    ['wrong language', { wrongLang: true }, /language mismatch/],
    ['empty catalogue', { empty: true }, /no structured menu sections/],
    ['invalid zero price', { badPrice: true }, /invalid structured menu items/],
    ['price above the bounded CAD maximum', { overLimitPrice: true }, /invalid structured menu items/],
    ['external redirect', { redirect: true }, /HTTP 302/],
    ['wrong content type', { badType: true }, /unexpected content type/],
    ['malformed structured data', { invalidJson: true }, /invalid JSON-LD/],
  ]) it(`rejects ${label}`, async () => {
    const f = fixture(options);
    await assert.rejects(verifyPublicStorefront({ ...params, ...f, parseHtmlImpl }), message);
  });
});
