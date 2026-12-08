#!/usr/bin/env node
// Turns a brand's own logo file into the built-in logo Food Hub ships (docs/BRAND_KIT.md "Built-in logos").
//
//   node scripts/add-brand-logo.mjs <source image> <slug> [--trim] [--crop=left,top,width,height]
//
// Writes public/brand-logos/<slug>.png, at most 512 px on its longest side. Then add the line
// `'<exact brand name>': '<slug>'` to BUILT_IN_BRAND_LOGOS in lib/foodhub/brand-logos.ts (a test checks that every
// entry has its file, and every file its entry). Only ever the restaurant's real logo: never a generated or redrawn one.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const [source, slug, ...flags] = process.argv.slice(2);
if (!source || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug ?? '')) {
  console.error('Usage: node scripts/add-brand-logo.mjs <source image> <slug> [--trim] [--crop=left,top,width,height]\nThe slug is lower-case letters, digits and dashes (e.g. pi-pita).');
  process.exit(1);
}
const crop = flags.find((f) => f.startsWith('--crop='))?.slice(7).split(',').map(Number);
if (crop && (crop.length !== 4 || crop.some((n) => !Number.isInteger(n) || n < 0))) {
  console.error('--crop needs four whole numbers: left,top,width,height');
  process.exit(1);
}

let image = sharp(source);
if (crop) image = image.extract({ left: crop[0], top: crop[1], width: crop[2], height: crop[3] });
// Trim removes the empty border around the logo, so it fills its tile.
if (flags.includes('--trim')) image = sharp(await image.trim({ threshold: 12 }).toBuffer());
const png = await image.resize(512, 512, { fit: 'inside', withoutEnlargement: true }).png({ palette: true, quality: 85, compressionLevel: 9 }).toBuffer();

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'brand-logos');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, `${slug}.png`), png);
const meta = await sharp(png).metadata();
console.log(`public/brand-logos/${slug}.png  ${meta.width}×${meta.height}  ${Math.round(png.length / 1024)} KB`);
