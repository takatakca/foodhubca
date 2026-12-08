// Request-scoped capture. The binding, rule and duplicate ledger belong to the request that loaded the JSON,
// not to whichever assignment happens to be current when its body or a previous batch eventually finishes.
import { extractOrders, ruleFor, seenStore } from './order-capture.mjs';
import { packageForUrl } from './commands.mjs';

const PROVIDER = { doordash: 'com.dd.ddmerchant', uber: 'com.uber.restaurants', skip: 'ca.skipthedishes.dashboard' };
/** Exact assigned origin, or explicit exact API origins on the same provider. No implicit subdomain wildcard. */
function sourceAllowed(raw, context, rule) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || !PROVIDER[context.platform]
        || packageForUrl(url.href) !== PROVIDER[context.platform]) return false;
    const origins = [context.origin, ...(Array.isArray(rule?.origins) ? rule.origins : [])];
    return origins.some((origin) => typeof origin === 'string' && origin === url.origin && new URL(origin).href === `${origin}/`);
  } catch { return false; }
}

export function captureRequests({ screenId, post, onCalibration = () => {}, onRejected = () => {}, onTaken = () => {} }) {
  const requests = new WeakMap();
  let current = null;
  let key = '';
  return {
    configure({ bindingRevision, platform, origin, rules = [], calibrationOrigins = [], capture = false, calibrate = false }) {
      const nextKey = JSON.stringify([bindingRevision, platform, origin, rules, calibrationOrigins, capture, calibrate]);
      if (nextKey === key) return;
      key = nextKey;
      // Legacy/missing assignments still supervise the page, but cannot capture it under an unverified binding.
      current = /^[a-f0-9]{64}$/.test(bindingRevision ?? '') && platform
        ? Object.freeze({ bindingRevision, platform, origin, rules: structuredClone(rules), calibrationOrigins: [...calibrationOrigins], capture, calibrate, ledger: seenStore() }) : null;
    },
    observe(request) {
      if (!current || (!current.capture && !current.calibrate)) return;
      const context = current;
      const candidate = ruleFor(context.rules, context.platform, request.url());
      const captureAllowed = context.capture && sourceAllowed(request.url(), context, candidate);
      const calibrationRule = { origins: [...context.calibrationOrigins, ...(Array.isArray(candidate?.origins) ? candidate.origins : [])] };
      const calibrateAllowed = context.calibrate && sourceAllowed(request.url(), context, calibrationRule);
      if (!captureAllowed && !calibrateAllowed) return;
      requests.set(request, { context, rule: captureAllowed ? candidate : null, calibrate: calibrateAllowed, calibrationRule });
    },
    async respond(response) {
      const request = response.request();
      const observed = requests.get(request);
      requests.delete(request);
      if (!observed || observed.context !== current || !response.ok() || !/json/i.test(response.headers()['content-type'] ?? '')) return;
      const { context } = observed;
      const rule = observed.rule && sourceAllowed(response.url(), context, observed.rule) ? observed.rule : null;
      const calibrate = observed.calibrate && sourceAllowed(response.url(), context, observed.calibrationRule);
      if (!rule && !calibrate) return;
      let payload;
      try { payload = await response.json(); } catch { return; }
      if (context !== current) return;
      if (calibrate) onCalibration(response.url(), payload);
      if (!rule) return;
      const orders = context.ledger.claim(extractOrders(payload, rule));
      for (let i = 0; i < orders.length; i += 20) {
        if (context !== current) { context.ledger.release(orders.slice(i)); break; }
        const batch = orders.slice(i, i + 20);
        let taken = false;
        try {
          const response = await post({ screenId, bindingRevision: context.bindingRevision, orders: batch });
          taken = response.ok;
          if (taken) onTaken(batch.length);
          else if (context === current) onRejected(response.status);
        } finally {
          // Never mark/release another assignment's ledger, even if a delayed hand-over completed after reassignment.
          if (taken) context.ledger.mark(batch); else context.ledger.release(orders.slice(i));
        }
        if (!taken) break;
      }
    },
  };
}
