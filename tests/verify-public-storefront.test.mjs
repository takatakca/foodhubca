import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { parseStorefrontOptions, verifyPublicStorefront } from '../scripts/verify-public-storefront.mjs';

const SHA = 'a'.repeat(40);
const params = { sha: SHA, slug: 'fixture', brand: 'Fixture Café' };
function fixture({ wrongRelease = 0, missingLink = false, wrongName = false, wrongLang = false, empty = false, badPrice = false, redirect = false, badType = false, invalidJson = false } = {}) {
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
    const type = { 'content-type': badType ? 'application/json' : 'text/html; charset=utf-8' };
    if (url.pathname === '/commander') return new Response(missingLink ? '<script>const fake = \'<a href="/commander/fixture">fixture</a>\'</script>' : `<a href="/commander/fixture${en ? '?lang=en' : ''}">Fixture</a>`, { headers: type });
    assert.equal(url.pathname, '/commander/fixture');
    if (redirect) return new Response(null, { status: 302, headers: { location: 'https://example.com/' } });
    const data = { '@type': 'Restaurant', name: wrongName ? 'Other' : params.brand, url: 'https://foodhub.on2go.ca/commander/fixture', hasMenu: { inLanguage: wrongLang ? 'es' : en ? 'en-CA' : 'fr-CA', hasMenuSection: empty ? [] : [{ hasMenuItem: [{ name: 'Item', offers: { price: badPrice ? '0.00' : '12.50', priceCurrency: 'CAD' } }] }] } };
    return new Response(`<script type="application/ld+json">${invalidJson ? '{' : JSON.stringify(data)}</script>`, { headers: type });
  } };
}

describe('Public storefront GET-only preflight (no network)', () => {
  it('pins release before and after both languages; exact ordered paths', async () => {
    const f = fixture(); const r = await verifyPublicStorefront({ ...params, ...f });
    assert.equal(r.results.length, 2);
    assert.equal(r.results[1].items, 1);
    assert.deepEqual(f.calls, ['/api/release','/commander','/commander/fixture','/commander?lang=en','/commander/fixture?lang=en','/api/release']);
    assert.match(r.scope, /NOT browser/);
  });
  it('refuses incomplete or unsafe input before any request', async () => {
    const f = fixture();
    for (const bad of [{ sha: 'abc' }, { slug: '../private' }, { brand: ' ' }]) await assert.rejects(verifyPublicStorefront({ ...params, ...f, ...bad }));
    assert.equal(f.calls.length, 0);
    assert.throws(() => parseStorefrontOptions(['--sha', SHA, '--url', 'https://other.test']));
    assert.throws(() => parseStorefrontOptions(['--sha', SHA, '--sha', SHA]));
  });
  for (const [label, options, message] of [
    ['wrong initial SHA', { wrongRelease: 1 }, /SHA not proved/],
    ['release changes during probe', { wrongRelease: 2 }, /SHA not proved/],
    ['index contains only a script fake link', { missingLink: true }, /link missing/],
    ['wrong restaurant', { wrongName: true }, /identity not proved/],
    ['wrong language', { wrongLang: true }, /language mismatch/],
    ['empty catalogue', { empty: true }, /no structured menu sections/],
    ['invalid zero price', { badPrice: true }, /invalid structured menu items/],
    ['external redirect', { redirect: true }, /HTTP 302/],
    ['wrong content type', { badType: true }, /unexpected content type/],
    ['malformed structured data', { invalidJson: true }, /invalid JSON-LD/],
  ]) it(`rejects ${label}`, async () => {
    const f = fixture(options);
    await assert.rejects(verifyPublicStorefront({ ...params, ...f }), message);
  });
});
