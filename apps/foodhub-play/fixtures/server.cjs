// Synthetic records exercise the compiled FoodHub handlers and real staff authentication.
// This file is run only by run.sh, inside its temporary directory with an empty environment.
'use strict';
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const { randomBytes, randomUUID } = require('node:crypto');

process.umask(0o077);
const host = '127.0.0.1';
const site = __dirname + '/site';
process.chdir(site);
const disposable = () => randomBytes(36).toString('hex');
Object.assign(process.env, {
  NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', TZ: 'UTC',
  FOODHUB_FORCE_MEMORY: 'true', FOODHUB_INTERNAL_SYNC_MIN: '0', FOODHUB_WATCH_INTERVAL_S: '0',
  LIVE_CONNECTORS_GLOBAL_ENABLED: 'false', FOODHUB_FEATURE_MEV: 'false',
  FOODHUB_CLOVER_RECORD_PAYMENT: 'false', FOODHUB_CLOVER_AUTOPRINT: 'false',
  DASHBOARD_PASSWORD: disposable(), SESSION_SECRET: disposable(),
});

// No external services are needed by the read-only order routes.
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (!opts || ![host, '::1'].includes(opts.host)) throw new Error('Local fixture only');
  return originalConnect.apply(this, args);
};

const locationCode = 'DEMO';
const brandName = 'Demo Kitchen';
const store = { id: randomUUID(), locationCode, brandName, channel: 'doordash', channelStoreId: 'fixture', online: true, meta: {} };
const orders = new Map();
const direct = new Map();
globalThis.__foodhubMem = {
  orders, stores: new Map([[store.id, store]]), docs: new Map([['direct_orders', direct]]),
  events: [], menus: new Map(), jobs: new Map(), kv: new Map(), activity: [], users: new Map(),
};

function ticket(name, quantity) {
  const now = new Date().toISOString();
  return {
    id: randomUUID(), locationCode, brandName, createdAt: now, updatedAt: now, placedAt: now,
    currency: 'CAD', fulfillment: 'pickup', subtotal: 12, tax: 0, tip: 0, discount: 0, deliveryFee: 0, total: 12,
    lines: [{ name, quantity, unitPrice: 12 / quantity, total: 12, modifiers: [] }],
  };
}

function marketplace() {
  const order = {
    ...ticket('Sandwich', 2), channel: store.channel, marketplace: store.channel, channelStoreId: store.channelStoreId,
    externalOrderId: 'demo-731', displayId: '731', status: 'new', timeline: {}, raw: {},
  };
  orders.clear();
  orders.set(order.id, order);
  return order;
}

function kitchen(source, status, number, name) {
  const data = {
    ...ticket(name, 1), number, source, status, customer: {}, events: [], containsAlcohol: false, payment: 'unpaid',
  };
  direct.set(data.id, { id: data.id, key: locationCode, at: data.createdAt, data });
}

let failure = 0;
let relayDown = false;
function change(action) {
  switch (action) {
    case 'empty':
      orders.clear();
      direct.clear();
      failure = 0;
      relayDown = false;
      break;
    case 'online': failure = 0; relayDown = false; break;
    case 'offline': failure = 503; break;
    case 'expired': failure = 401; break;
    case 'relay-down': relayDown = true; break;
    case 'seed': failure = 0; marketplace(); break;
    case 'direct':
      direct.clear();
      kitchen('manual', 'in_kitchen', '732', 'Salad');
      kitchen('clover_online', 'new', '733', 'Soup');
      break;
    case 'accepted': case 'ready': case 'completed': case 'cancelled': {
      const order = orders.values().next().value || marketplace();
      order.status = action;
      order.updatedAt = new Date().toISOString();
      break;
    }
    default: return false;
  }
  return true;
}

// All control actions run on the temporary Unix socket, never via an application endpoint.
const controls = net.createServer((socket) => {
  socket.once('data', (action) => socket.end(change(action.toString()) ? 'ok' : 'unknown'));
});

const allowed = new Set([
  'POST auth/login', 'POST auth/logout', 'GET auth/me', 'GET orders', 'GET delivery/kitchen',
  'GET website-orders', 'GET kitchen/channels', 'GET kitchen/print-queue', 'GET screens',
]);
let handle;
const server = http.createServer(async (req, res) => {
  const prefix = '/api/foodhub/';
  const url = req.url.split('?')[0];
  const reply = (code, data) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  if (!handle || req.socket.remoteAddress !== host || req.headers.host !== host + ':' + server.address().port ||
      !url.startsWith(prefix) || !allowed.has(req.method + ' ' + url.slice(prefix.length))) {
    return reply(404, { ok: false });
  }
  if (failure && url === prefix + 'orders') return reply(failure, { ok: false });
  if (relayDown && url === prefix + 'screens') {
    return reply(200, { ok: true, screens: [{ status: 'error', platform: 'doordash' }] });
  }
  try { await handle(req, res); }
  catch { if (!res.headersSent) reply(500, { ok: false }); else res.end(); }
});

async function start() {
  await new Promise(resolve => server.listen(0, host, resolve));
  const port = server.address().port;
  process.env.FOODHUB_PUBLIC_URL = 'http://' + host + ':' + port;
  const next = require('./site/node_modules/next');
  const app = next({ dir: site, dev: false, hostname: host, port });
  await app.prepare();
  handle = app.getRequestHandler();
  await new Promise(resolve => controls.listen(__dirname + '/control.sock', resolve));
  fs.writeFileSync(__dirname + '/private', process.env.DASHBOARD_PASSWORD, { mode: 0o600, flag: 'wx' });
  fs.writeFileSync(__dirname + '/ready', String(port), { mode: 0o600, flag: 'wx' });
}

start().catch(() => process.exit(1));
