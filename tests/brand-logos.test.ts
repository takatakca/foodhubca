// Built-in brand logos (docs/BRAND_KIT.md "Built-in logos", lib/foodhub/brand-logos.ts): a brand with no saved logo
// shows the restaurant's own logo shipped in public/brand-logos/; a logo saved by the owner always wins; a brand with
// neither keeps its two letters.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { brandKitOf, brandKitsOf, kitFor, parseLogo } from '@/lib/foodhub/brand-kit';
import { BUILT_IN_BRAND_LOGOS, BUILT_IN_LOGO_RE, builtInLogo } from '@/lib/foodhub/brand-logos';
import { seedCatalog } from '@/lib/foodhub/catalog';
import { proxy } from '../proxy';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh() {}, push() {}, replace() {}, prefetch() {}, back() {} }),
  usePathname: () => '/orders',
  useSearchParams: () => new URLSearchParams(),
}));

const DIR = join(process.cwd(), 'public', 'brand-logos');
const MEDIA = '/media/0123456789abcdef01234567.png';
const HTTPS = 'https://cdn.example.com/brand/logo.png';

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
});

describe('the list and the files agree', () => {
  it('every built-in logo names a real brand of the catalog, exactly', () => {
    const names = new Set(seedCatalog().brands.map((b) => b.name));
    for (const name of Object.keys(BUILT_IN_BRAND_LOGOS)) expect(names.has(name), name).toBe(true);
  });

  it('every entry has its PNG file (512 px at most, under 200 KB), and every file has its entry', () => {
    const slugs = Object.values(BUILT_IN_BRAND_LOGOS);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const [name, slug] of Object.entries(BUILT_IN_BRAND_LOGOS)) {
      const file = join(DIR, `${slug}.png`);
      expect(existsSync(file), `${name} → ${slug}.png`).toBe(true);
      const bytes = readFileSync(file);
      expect(bytes.subarray(0, 8).toString('hex'), slug).toBe('89504e470d0a1a0a'); // PNG signature
      const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20); // IHDR
      expect(width, slug).toBeGreaterThan(0);
      expect(Math.max(width, height), slug).toBeLessThanOrEqual(512);
      expect(bytes.length, slug).toBeLessThan(200 * 1024);
    }
    expect(readdirSync(DIR).sort()).toEqual(slugs.map((s) => `${s}.png`).sort());
  });
});

describe('builtInLogo', () => {
  it('gives the path for the exact brand name only', () => {
    expect(builtInLogo('Pi Pita')).toBe('/brand-logos/pi-pita.png');
    expect(builtInLogo('OCRÊPE')).toBe('/brand-logos/ocrepe.png');
    expect(builtInLogo('Poulet Poulet')).toBe('/brand-logos/poulet-poulet.png');
    expect(builtInLogo('Crèmerie Bin Molle Bin Dure')).toBe('/brand-logos/bmbd-cremerie.png');
    for (const path of Object.keys(BUILT_IN_BRAND_LOGOS).map(builtInLogo)) expect(path).toMatch(BUILT_IN_LOGO_RE);
    for (const other of ['pi pita', 'Pi Pita ', 'Pita', 'Po Poulet', 'Poulet poulet', 'Bin molle & Bin Dure', '', 'constructor', '__proto__', 'toString', null, undefined, 7, {}]) {
      expect(builtInLogo(other), String(other)).toBeNull();
    }
  });

  it('is not something a person can save as a logo address (only https or the media library)', () => {
    expect(parseLogo('/brand-logos/pi-pita.png').ok).toBe(false);
  });
});

describe('the kit sent to the console', () => {
  it('a brand with no saved logo gets its built-in one', () => {
    expect(brandKitOf({ name: 'Pi Pita' })).toEqual({ logo: '/brand-logos/pi-pita.png' });
    expect(brandKitOf({ name: 'Pi Pita', logo: '' })).toEqual({ logo: '/brand-logos/pi-pita.png' });
    expect(brandKitOf({ name: 'Pi Pita', accent: '#1565D8' })).toEqual({ accent: '#1565d8', onAccent: '#ffffff', logo: '/brand-logos/pi-pita.png' });
  });

  it('the logo saved by the owner wins', () => {
    expect(brandKitOf({ name: 'Pi Pita', logo: MEDIA })).toEqual({ logo: MEDIA });
    expect(brandKitOf({ name: 'Pi Pita', logo: HTTPS })).toEqual({ logo: HTTPS });
  });

  it('a saved value that is not a valid logo falls back to the built-in one, never to the bad value', () => {
    expect(brandKitOf({ name: 'Pi Pita', logo: 'javascript:alert(1)' })).toEqual({ logo: '/brand-logos/pi-pita.png' });
  });

  it('a brand with neither keeps its look from before: no kit at all', () => {
    expect(brandKitOf({ name: 'Po Poulet' })).toBeNull();
    expect(brandKitOf({ name: 'Pizza Test' })).toBeNull();
    expect(brandKitOf({})).toBeNull();
    expect(brandKitOf({ logo: '' })).toBeNull();
  });

  it('the seed catalog (nothing saved) sends exactly the built-in logos', () => {
    const kits = brandKitsOf(seedCatalog().brands);
    expect(Object.keys(kits).sort()).toEqual(Object.keys(BUILT_IN_BRAND_LOGOS).sort());
    expect(kitFor(kits, 'OOeuf')).toEqual({ logo: '/brand-logos/ooeuf.png' });
    expect(kitFor(kits, 'Po Poulet')).toBeNull();
  });

  it('through the catalog: saving a logo replaces the built-in one, removing it brings the built-in one back', async () => {
    const { getCatalog, saveBrand } = await import('@/lib/foodhub/catalog');
    const kit = async () => kitFor(brandKitsOf((await getCatalog()).brands), 'Cafe Bolon');
    expect(await kit()).toEqual({ logo: '/brand-logos/cafe-bolon.png' });
    await saveBrand({ name: 'Cafe Bolon', active: true, logo: MEDIA });
    expect(await kit()).toEqual({ logo: MEDIA });
    await saveBrand({ name: 'Cafe Bolon', active: false }); // turning the brand off keeps the owner's logo
    expect(await kit()).toEqual({ logo: MEDIA });
    await saveBrand({ name: 'Cafe Bolon', active: true, logo: null });
    expect(await kit()).toEqual({ logo: '/brand-logos/cafe-bolon.png' });
  });
});

describe('on the page', () => {
  it('BrandMark shows the built-in logo on its white tile', async () => {
    const { BrandMark } = await import('@/components/ui/brand-mark');
    const html = renderToStaticMarkup(createElement(BrandMark, { name: 'PPP Pizzeria', kit: brandKitOf({ name: 'PPP Pizzeria' }) }));
    expect(html).toContain('src="/brand-logos/ppp-pizzeria.png"');
    expect(html).toContain('bg-white');
    expect(html).not.toContain('>PP<');
  });

  it('the logo files are served without a sign-in; nothing else opens with them', async () => {
    process.env.DASHBOARD_PASSWORD = 'Owner-pass-123';
    try {
      const open = await proxy(new NextRequest('http://hub.local/brand-logos/pi-pita.png'));
      expect(open.headers.get('x-middleware-next')).toBe('1');
      const closed = await proxy(new NextRequest('http://hub.local/brand-logosx/pi-pita.png'));
      expect(closed.headers.get('x-middleware-next')).toBeNull();
    } finally { delete process.env.DASHBOARD_PASSWORD; }
  });
});
