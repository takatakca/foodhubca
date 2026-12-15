// Built-in brand logos (docs/BRAND_KIT.md "Built-in logos"): the restaurant's own logo files, shipped with Food Hub in
// public/brand-logos/. A brand with no logo saved in Settings → Business → Brands → Look shows its built-in logo; a logo
// the owner saves there always wins. Pure module (no Node imports): the console's brand editor reads it too.
//
// Rules for this list: the key is the brand's exact name (data/actual/brands.json, or the name typed in Business →
// Brands), the file is the owner's own official logo file, exactly as he keeps it in Drive (never made or redrawn by us), and somebody looked at the file
// before adding the line. Add a logo with `node scripts/add-brand-logo.mjs <source image> <slug>`.
export const BUILT_IN_BRAND_LOGOS: Readonly<Record<string, string>> = {
  'Cafe Bolon': 'cafe-bolon',
  'Crèmerie Bin Molle Bin Dure': 'bmbd-cremerie',
  'Nutrition Shake': 'nutrition-shake',
  'OCRÊPE': 'ocrepe',
  'OOeuf': 'ooeuf',
  'PPP Pizzeria': 'ppp-pizzeria',
  'Pi Pita': 'pi-pita',
  'Place Afrique': 'place-afrique',
  'Poulet Poulet': 'poulet-poulet',
  'Taco Mexican': 'taco-mexican',
};

/** The only form a built-in logo path takes. */
export const BUILT_IN_LOGO_RE = /^\/brand-logos\/[a-z0-9]+(?:-[a-z0-9]+)*\.png$/;

/** The built-in logo of a brand (`/brand-logos/<slug>.png`), or null. Exact brand name only: never a guess. */
export function builtInLogo(name: unknown): string | null {
  if (typeof name !== 'string' || !Object.hasOwn(BUILT_IN_BRAND_LOGOS, name)) return null;
  const path = `/brand-logos/${BUILT_IN_BRAND_LOGOS[name]}.png`;
  return BUILT_IN_LOGO_RE.test(path) ? path : null;
}
