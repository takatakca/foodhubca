// Order capture for a signed-in platform screen (owner's directive 2026-12-07). OFF unless BOTH are true:
//   - Food Hub lists the screen's platform in FOODHUB_SCREEN_CAPTURE_CHANNELS (the owner's switch), and
//   - this host has a rules file (SCREEN_ORDER_RULES=/path/rules.json) describing where the platform's own page
//     carries its orders. No rule is shipped: a rule is written once per platform from a real signed-in screen
//     (docs/PLATFORM_SCREENS.md, "Automatic capture"), because the pages' formats are the platforms' and they change.
// The agent only READS the JSON the page itself loads. It never clicks, accepts, types or calls the platform.
//
// A rule ("platform" is the screen's SCREEN_PLATFORM: doordash, uber or skip): { "platform": "doordash", "url": "<regex on the response address>", "orders": "data.orders",
//           "fields": { "code": "displayId", "storeId": "store.id", "storeName": "store.name", "customerName": "consumer.firstName",
//                       "fulfillment": "type", "placedAt": "createdAt", "note": "instructions", "tax": "tax" },
//           "lines": "items", "line": { "name": "name", "quantity": "quantity", "unitPrice": "price", "note": "instructions" },
//           "modifiers": "options", "modifier": { "name": "name", "quantity": "quantity", "unitPrice": "price" },
//           "cents": true, "onlyWhen": { "path": "status", "in": ["NEW", "CONFIRMED"] } }
// Paths are dotted ("a.b.0.c"); "orders": "" means the payload itself is the order (or the list).

/** obj.a.b.0.c, or undefined. */
export function pick(obj, path) {
  if (path === '' || path === undefined || path === null) return obj;
  let cur = obj;
  for (const key of String(path).split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}

const text = (v, max) => (v === null || v === undefined || typeof v === 'object' ? undefined : String(v).trim().slice(0, max) || undefined);
function amount(v, cents) {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? '').replace(/[^0-9.,-]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(cents ? n : n * 100) / 100;
}
const count = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 1 ? Math.min(n, 50) : 1; };

/** Valid rules only; a broken file gives none (capture stays off) and says why. */
export function loadRules(raw) {
  let list;
  try { list = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return { rules: [], error: 'rules file is not valid JSON' }; }
  if (!Array.isArray(list)) return { rules: [], error: 'rules file must be a list' };
  const rules = [];
  for (const r of list) {
    if (!r || typeof r.url !== 'string' || typeof r.platform !== 'string' || !r.fields?.code || typeof r.lines !== 'string' || !r.line?.name) continue;
    try { rules.push({ ...r, re: new RegExp(r.url) }); } catch { /* bad pattern: skipped */ }
  }
  return { rules, error: rules.length === list.length ? null : `${list.length - rules.length} rule(s) skipped (url, platform, fields.code, lines and line.name are needed)` };
}

export const ruleFor = (rules, platform, url) => rules.find((r) => r.platform === platform && r.re.test(url)) ?? null;

/** The orders one JSON payload carries, in Food Hub's capture shape. Anything without a number or a dish is left out. */
export function extractOrders(payload, rule) {
  const found = pick(payload, rule.orders ?? '');
  const list = Array.isArray(found) ? found : found && typeof found === 'object' ? [found] : [];
  const out = [];
  for (const o of list) {
    if (rule.onlyWhen && !(rule.onlyWhen.in ?? []).includes(pick(o, rule.onlyWhen.path))) continue;
    const f = rule.fields;
    const code = text(pick(o, f.code), 60);
    const rawLines = pick(o, rule.lines);
    if (!code || !Array.isArray(rawLines)) continue;
    const lines = rawLines.flatMap((l) => {
      const name = text(pick(l, rule.line.name), 120);
      if (!name) return [];
      const mods = rule.modifiers && rule.modifier?.name ? pick(l, rule.modifiers) : null;
      return [{
        name, quantity: count(pick(l, rule.line.quantity)),
        unitPrice: rule.line.unitPrice ? amount(pick(l, rule.line.unitPrice), rule.cents) : undefined,
        note: rule.line.note ? text(pick(l, rule.line.note), 200) : undefined,
        modifiers: (Array.isArray(mods) ? mods : []).flatMap((m) => {
          const n = text(pick(m, rule.modifier.name), 120);
          return n ? [{ name: n, quantity: Math.min(count(pick(m, rule.modifier.quantity)), 20), unitPrice: rule.modifier.unitPrice ? amount(pick(m, rule.modifier.unitPrice), rule.cents) : undefined }] : [];
        }).slice(0, 30),
      }];
    }).slice(0, 60);
    if (!lines.length) continue;
    const kind = String(pick(o, f.fulfillment) ?? '').toLowerCase();
    out.push({
      code, storeId: text(pick(o, f.storeId), 60), storeName: text(pick(o, f.storeName), 120),
      customerName: text(pick(o, f.customerName), 40), note: text(pick(o, f.note), 200), placedAt: text(pick(o, f.placedAt), 40),
      fulfillment: /pick|takeout|take_out|collect/.test(kind) ? 'pickup' : 'delivery',
      tax: f.tax ? amount(pick(o, f.tax), rule.cents) : undefined, lines,
    });
  }
  return out;
}

/** Remembers the order numbers already handed to Food Hub (it refuses a second copy anyway): fewer calls. */
export function seenStore(max = 500) {
  const seen = new Set();
  return {
    fresh(orders) { return orders.filter((o) => !seen.has(`${o.storeId ?? o.storeName ?? ''}|${o.code}`)); },
    mark(orders) {
      for (const o of orders) seen.add(`${o.storeId ?? o.storeName ?? ''}|${o.code}`);
      while (seen.size > max) seen.delete(seen.values().next().value);
    },
  };
}
