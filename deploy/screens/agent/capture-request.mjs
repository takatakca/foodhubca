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

// A transport acknowledgement stops replay. Only matched per-order receipts can attest processing.
// Match normalizeOrderCode in lib/foodhub/screen-entry.ts and the ordered result list in screen-capture.ts.
function receiptCounts(batch, body) {
  const counts = { cloverReported: 0, enteredWithoutClover: 0, duplicate: 0, kept: 0, unverified: 0 };
  if (body?.ok !== true || Object.hasOwn(body, 'partial') || Object.hasOwn(body, 'error') || !Array.isArray(body.results) || body.results.length !== batch.length) {
    return { ...counts, unverified: batch.length };
  }
  for (const [i, order] of batch.entries()) {
    const normalized = String(order.code ?? '').trim().replace(/^#+/, '').replace(/\s+/g, '').toUpperCase();
    const code = /^[A-Z0-9-]{3,40}$/.test(normalized) ? normalized : null;
    const row = body.results[i];
    if (row?.code !== code) counts.unverified++;
    else if (row.status === 'kept') counts.kept++;
    else if (code && row.status === 'duplicate') counts.duplicate++;
    else if (code && row.status === 'entered' && typeof row.orderId === 'string' && row.orderId.trim()
        && typeof row.inClover === 'boolean') {
      if (row.inClover) counts.cloverReported++;
      else counts.enteredWithoutClover++;
    } else counts.unverified++;
  }
  return counts;
}

export function captureRequests({ screenId, post, onCalibration = () => {}, onRejected = () => {}, onTaken = () => {} }) {
  const requests = new WeakMap();
  let current = null;
  let scope = null;
  let key = '';
  return {
    configure({ bindingRevision, platform, origin, rules = [], calibrationOrigins = [], capture = false, calibrate = false }) {
      const nextKey = JSON.stringify([bindingRevision, platform, origin, rules, calibrationOrigins, capture, calibrate]);
      if (nextKey === key) return;
      key = nextKey;
      // Legacy/missing assignments still supervise the page, but cannot capture it under an unverified binding.
      current = null;
      if (!/^[a-f0-9]{64}$/.test(bindingRevision ?? '')) { scope = null; return; }
      // A permission outage disables observation (platform becomes null) and invalidates
      // old requests. Preserve only the same binding's successful and pending claims.
      if (scope && (scope.bindingRevision !== bindingRevision || scope.origin !== origin || (platform && scope.platform !== platform))) scope = null;
      if (!platform) return;
      scope ??= { bindingRevision, platform, origin, ledger: seenStore() };
      current = Object.freeze({ ...scope, rules: structuredClone(rules), calibrationOrigins: [...calibrationOrigins], capture, calibrate });
    },
    observe(request, liveView) {
      if (!current || (!current.capture && !current.calibrate)) return;
      const context = current;
      const candidate = ruleFor(context.rules, context.platform, request.url());
      const captureAllowed = context.capture && sourceAllowed(request.url(), context, candidate);
      const calibrationRule = { origins: [...context.calibrationOrigins, ...(Array.isArray(candidate?.origins) ? candidate.origins : [])] };
      const calibrateAllowed = context.calibrate && sourceAllowed(request.url(), context, calibrationRule);
      if (!(captureAllowed && candidate) && !calibrateAllowed) return;
      // Start the title check now, before a same-URL SPA can replace a history title with Orders.
      const initialView = liveView?.('request');
      requests.set(request, { context, initialView, liveView, rule: captureAllowed ? candidate : null, calibrate: calibrateAllowed, calibrationRule });
    },
    async respond(response) {
      const request = response.request();
      const observed = requests.get(request);
      requests.delete(request);
      if (!observed || observed.context !== current || !response.ok() || !/json/i.test(response.headers()['content-type'] ?? '')) return;
      const { context, liveView } = observed;
      const rule = observed.rule && sourceAllowed(response.url(), context, observed.rule) ? observed.rule : null;
      const calibrate = observed.calibrate && sourceAllowed(response.url(), context, observed.calibrationRule);
      if (!rule && !calibrate) return;
      // The browser agent supplies a request-scoped view guard. Only matching JSON
      // responses need title checks. Recheck the binding after each asynchronous check.
      if (liveView && (!(await observed.initialView) || context !== current)) return;
      if (liveView && (!(await liveView('response')) || context !== current)) return;
      let payload;
      try { payload = await response.json(); } catch { return; }
      if (context !== current) return;
      if (liveView && (!(await liveView('send')) || context !== current)) return;
      if (calibrate) onCalibration(response.url(), payload);
      if (!rule) return;
      const orders = context.ledger.claim(extractOrders(payload, rule));
      for (let i = 0; i < orders.length; i += 20) {
        if (i && liveView && !(await liveView('send'))) { context.ledger.release(orders.slice(i)); break; }
        if (context !== current) { context.ledger.release(orders.slice(i)); break; }
        const batch = orders.slice(i, i + 20);
        let taken = false;
        try {
          const response = await post({ screenId, bindingRevision: context.bindingRevision, orders: batch });
          taken = response.ok;
          if (taken && context === current) {
            let receipt = null;
            try { receipt = await response.json(); } catch { /* A 2xx may have already committed. */ }
            if (context === current) onTaken(receiptCounts(batch, receipt));
          } else if (!taken && context === current) onRejected(response.status);
        } finally {
          // Never mark/release another assignment's ledger, even if a delayed hand-over completed after reassignment.
          if (taken) context.ledger.mark(batch); else context.ledger.release(orders.slice(i));
        }
        if (!taken) break;
      }
    },
  };
}
