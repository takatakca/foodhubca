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
// Optional "origins": ["https://exact-api-host"] explicitly allows another HTTPS API origin on the SAME provider.
// Without it, capture-request.mjs only reads the exact origin in Food Hub's assignment. Requests and final responses
// must both match; URL regexes alone never authorize a third-party source or another platform.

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

/** The Food Hub channel of a screen's platform, as the kit names it (uber / ubereats, doordash, skip), or null. */
export const captureChannel = (platform) => ({ doordash: 'doordash', uber: 'uber_eats', ubereats: 'uber_eats', uber_eats: 'uber_eats', skip: 'skip' })[String(platform ?? '').toLowerCase()] ?? null;
/** The name a rule uses for a platform ("ubereats" in Food Hub = "uber" in the kit and in the rules). */
export const rulePlatform = (platform) => ({ doordash: 'doordash', uber_eats: 'uber', skip: 'skip' })[captureChannel(platform)] ?? null;

/**
 * What this screen's agent may do now. Pure. `allowed` is Food Hub's answer (the owner's switch), null when it was never
 * read: nothing is read from the page then.
 *   capture   — hand orders over: the owner's switch AND a rule for the platform;
 *   calibrate — print the SHAPE of the page's JSON (never a value): the owner's switch AND SCREEN_CALIBRATE on this host.
 */
export function captureMode({ platform, rules = [], allowed = null, calibrate = false }) {
  const channel = captureChannel(platform);
  const on = Boolean(channel && Array.isArray(allowed) && allowed.includes(channel));
  const name = rulePlatform(platform);
  return { platform: on ? name : null, capture: on && rules.some((r) => r.platform === name), calibrate: on && Boolean(calibrate) };
}

/** Remembers the order numbers already handed to Food Hub (it refuses a second copy anyway): fewer calls. */
export function seenStore(max = 500) {
  const seen = new Set();
  const sending = new Set();
  const key = (o) => `${o.storeId ?? o.storeName ?? ''}|${o.code}`;
  return {
    fresh(orders) { return orders.filter((o) => !seen.has(key(o))); },
    /** The orders neither handed over nor being handed over right now (two answers of one page often carry the same
     *  order): each is reserved until mark() or release(). */
    claim(orders) {
      const out = [];
      for (const o of orders) {
        const k = key(o);
        if (seen.has(k) || sending.has(k)) continue;
        sending.add(k);
        out.push(o);
      }
      return out;
    },
    /** Food Hub did not take them: they are sent again the next time the page loads them. */
    release(orders) { for (const o of orders) sending.delete(key(o)); },
    mark(orders) {
      for (const o of orders) { sending.delete(key(o)); seen.add(key(o)); }
      while (seen.size > max) seen.delete(seen.values().next().value);
    },
  };
}

// ---- Calibration: what a rule is written from, without a single customer value ----
// With SCREEN_CALIBRATE=1 the agent prints, for the merchant page only, each JSON answer's address and the SHAPE of its
// payload: key names, value types, list lengths. Never a value: no name, phone, address, amount, order number or text.
// Someone reads that log once the owner has signed in, finds where the orders are, and writes the rule.

const PLAIN_KEY = /^[A-Za-z_$][A-Za-z0-9_$-]{0,47}$/;
const ID_LIKE = /\d{4,}|^[0-9a-f]{12,}$|^[0-9a-f]{8}-[0-9a-f]{4}-/i;
/** A key that is a field name is kept; a key that is data (an id, an email, a number, a sentence) becomes "*". */
const keyName = (k) => (PLAIN_KEY.test(k) && !ID_LIKE.test(k) ? k : '*');

function scalarType(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  if (typeof v !== 'string') return typeof v;
  if (v === '') return 'string:empty';
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}|$)/.test(v)) return 'string:date';
  return /^-?\d+([.,]\d+)?$/.test(v) ? 'string:number' : 'string';
}

// A node gathers every form one place of the payload takes: scalar types, object keys, list lengths.
const node = () => ({ types: new Set(), keys: null, objects: 0, list: null });
function add(n, v, depth, budget) {
  if (Array.isArray(v)) {
    n.list ??= { min: v.length, max: v.length, item: node() };
    n.list.min = Math.min(n.list.min, v.length);
    n.list.max = Math.max(n.list.max, v.length);
    if (depth > 0) for (const x of v.slice(0, budget.items)) add(n.list.item, x, depth - 1, budget);
  } else if (v && typeof v === 'object') {
    n.keys ??= new Map();
    n.objects++;
    if (depth <= 0) return;
    const names = Object.keys(v);
    // Many keys, or keys that are data: a map (orders by id…). Its names say nothing a rule can use and may be personal.
    const map = names.length > budget.keys || names.filter((k) => keyName(k) === '*').length > names.length / 2;
    const seen = new Set();
    for (const k of names.slice(0, budget.keys * 4)) {
      const name = map ? '*' : keyName(k);
      let slot = n.keys.get(name);
      if (!slot) { slot = { node: node(), count: 0 }; n.keys.set(name, slot); }
      if (!seen.has(name)) { seen.add(name); slot.count++; }
      add(slot.node, v[k], depth - 1, budget);
    }
  } else n.types.add(scalarType(v));
}
function render(n) {
  const forms = [...n.types];
  let complex = null;
  if (n.keys) {
    complex = {};
    for (const [k, slot] of n.keys) complex[k === '*' || slot.count >= n.objects ? k : `${k}?`] = render(slot.node);
  }
  const list = n.list ? [n.list.min === n.list.max ? n.list.max : `${n.list.min}-${n.list.max}`, n.list.max ? render(n.list.item) : null] : null;
  // One place that is sometimes an object, sometimes a list or a scalar: only the kinds are named.
  if (complex && (list || forms.length)) forms.push('object');
  if (list && (complex || forms.length)) forms.push('list');
  if (forms.length) return forms.sort().join('|');
  return complex ?? list ?? 'null';
}

/**
 * The shape of a JSON payload, never its values. Pure.
 *   object → { key: shape } ("key?" = not in every element of its list; "*" = keys that are data, e.g. a map by id)
 *   list   → [length, shape of its elements]   (a "2-5" length = that list's length varies inside its parent list)
 *   scalar → "string", "string:date", "string:number", "string:empty", "integer", "number", "boolean", "null"
 */
export function payloadShape(payload, { depth = 8, keys = 40, items = 25 } = {}) {
  const root = node();
  add(root, payload, depth, { keys, items });
  return render(root);
}

/** A response address without its values: origin + path (ids in the path become ":id") and the query's NAMES. */
export function calibrationAddress(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const path = u.pathname.split('/').map((seg) => {
    let s = seg;
    try { s = decodeURIComponent(seg); } catch { /* kept as is */ }
    return !s || /^[A-Za-z][A-Za-z_.-]{0,39}$/.test(s) || /^v\d{1,2}$/i.test(s) ? seg : ':id';
  }).join('/');
  const query = [...new Set([...u.searchParams.keys()].map(keyName))].sort();
  return { url: u.origin + path, query };
}

/** One log line per distinct (address, shape); the same answer seen again prints nothing. Lines are capped. */
export function calibrationLog({ max = 300, maxChars = 6000 } = {}) {
  const seen = new Set();
  return {
    line(url, payload) {
      const at = calibrationAddress(url);
      if (!at || payload === null || typeof payload !== 'object') return null;
      const text = JSON.stringify({ url: at.url, query: at.query, shape: payloadShape(payload) });
      if (seen.has(text) || seen.size >= max) return null;
      seen.add(text);
      return text.length > maxChars ? `${text.slice(0, maxChars)}… (cut at ${maxChars} characters)` : text;
    },
  };
}
