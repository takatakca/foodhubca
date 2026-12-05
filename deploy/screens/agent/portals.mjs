// Official merchant entry points. Skip's Partner Portal is for account management. Its Live Orders app is separate.
export const PORTAL_ENTRY = Object.freeze({
  ubereats: 'https://merchants.ubereats.com/orders',
  doordash: 'https://merchant-portal.doordash.com/',
  skip: 'https://restaurants.skipthedishes.com/',
});

// Only the two exact old defaults change. An explicit port, query, fragment, custom path or another provider's
// setting is preserved. A relay receives just the URL; callers with a known provider also check that it matches.
export function currentPortalEntry(platform, raw) {
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)?$/i.exec(raw ?? '');
  if (!match) return raw;
  const host = match[1].toLowerCase();
  const path = match[2] ?? '/';
  if ((!platform || platform === 'doordash') && host === 'order.doordash.com' && path === '/') return PORTAL_ENTRY.doordash;
  if ((!platform || platform === 'ubereats' || platform === 'uber') && host === 'merchants.ubereats.com' && /^\/manager\/orders\/?$/.test(path)) return PORTAL_ENTRY.ubereats;
  return raw;
}

const ORDER_LABELS = new Set([
  'orders', 'order manager', 'live orders', 'active orders', 'incoming orders', 'new orders',
  'commandes', 'commandes en cours', 'commandes en direct', 'commandes en attente', 'nouvelles commandes',
]);
const SIGNATURES = new Set(['uber eats', 'uber eats orders', 'doordash', 'doordash merchant portal']);

// A badge on a portal home, on historical orders, or in the sign-in window can describe messages or promotions.
// Require both an order view and an order title before using the browser's familiar bracketed count.
export function isWebOrderView(raw, title) {
  const text = (title ?? '').replace(/^\s*\(\d{1,3}\+?\)\s*/, '').trim().toLowerCase();
  const parts = text.split(/\s*[|·–—-]\s*/);
  const label = parts[0].replace(/^(?:uber eats|doordash)\s+/, '');
  if (!ORDER_LABELS.has(label) || parts.length > 2 || (parts.length === 2 && !SIGNATURES.has(parts[1]))) return false;
  // v1 accepted explicit order titles without the optional page address. An observed URL always takes precedence.
  if (raw == null) return true;
  let page;
  try { page = new URL(raw); } catch { return false; }
  if (page.protocol !== 'https:' || page.username || page.password || page.port) return false;
  if (page.hash) return false;
  for (const [name, value] of page.searchParams) {
    if (/^(tab|view|status|filter|order_?status)$/i.test(name) && !/^(active|live|incoming|current|new|pending)$/i.test(value)) return false;
    if (/(?:history|past|completed|scheduled|cancell?ed|analytics|historique)/i.test(name + '=' + value)) return false;
  }
  const path = page.pathname.replace(/\/$/, '') || '/';
  switch (page.hostname) {
    case 'merchants.ubereats.com': return path === '/orders';
    case 'merchants-beta.ubereats.com':
    case 'restaurant-dashboard.uber.com': return path === '/' || path === '/orders';
    case 'merchant-portal.doordash.com':
      return path === '/merchant/orders/active' || (path === '/merchant/orders' && /(?:live orders|active orders|commandes en (?:cours|direct))/i.test(label));
    case 'order.doordash.com': return path === '/' || path === '/orders'; // An existing legacy order window can stay open.
    default: return false;
  }
}
