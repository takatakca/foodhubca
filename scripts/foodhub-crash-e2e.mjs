#!/usr/bin/env node
// TAKATAK Food Hub — crash-replay check, MASTER PLAN Phase 1 acceptance: "Killing the server between receiving an order
// and processing it loses nothing; the order is replayed." (docs/CRASH_REPLAY_E2E.md)
//
// Run:  npm run build && npm run verify:crash
// Needs a REAL Postgres behind PostgREST (memory mode forgets everything on a restart, so it cannot prove this):
//   FOODHUB_CRASH_POSTGREST_URL  PostgREST root on this machine, e.g. http://127.0.0.1:3000 (loopback only)
//   FOODHUB_CRASH_SERVICE_KEY    a service_role JWT for it (node scripts/e2e/postgrest.mjs service-jwt)
// Without them it SKIPS (exit 0) — CI provides both (.github/workflows/ci.yml, job "crash-replay").
//
// It boots the built app (`next start`) on that database against the same simulated platforms as verify:foodhub
// (scripts/e2e/platform-mock.mjs), then:
//   1. sends a signed Uber Eats order webhook; the app saves it in the webhook inbox and answers 200; the TEST-ONLY
//      delay hook (FOODHUB_E2E_PROCESS_DELAY_MS, lib/foodhub/e2e-hooks.ts) holds it in "processing"; the server is
//      KILLED (SIGKILL to its process group / taskkill /F /T) and restarted on the same database: the recovery runner
//      must process the saved webhook — exactly ONE order row, ONE Clover order, ONE kitchen ticket, ONE Uber accept;
//   2. checks a signed Skip cancellation and fallback survive that same crash and remain deduplicated on redelivery;
//   3. restarts after the kitchen tablet claims a DoorDash cancellation and a second Uber order finishes:
//      the same enrolled tablet can recover its receipt once the server is back, with one recorded claim.
// A separate native Clover scenario runs first, before any other Uber order updates the last-order timestamp.
// FOODHUB_E2E_INBOX_STUCK_MS (same guard) makes "interrupted" mean 3 s instead of 2 minutes so the check is quick.
import { spawn, spawnSync } from 'node:child_process';
import { APP, APP_PORT, MOCK_PORT, appEnv, call, cloverNativeOrders, cloverPayments, log, mock, skipOrder, skipWebhook, sleep, uberOrderStates, uberWebhook, waitFor } from './e2e/platform-mock.mjs';
import { startRestProxy } from './e2e/postgrest.mjs';

const REST = String(process.env.FOODHUB_CRASH_POSTGREST_URL || '').replace(/\/+$/, '');
const KEY = String(process.env.FOODHUB_CRASH_SERVICE_KEY || '');
if (!REST || !KEY) {
  console.log('SKIP  verify:crash needs a real Postgres behind PostgREST (FOODHUB_CRASH_POSTGREST_URL + FOODHUB_CRASH_SERVICE_KEY).');
  console.log('      Memory mode cannot survive a restart, so this proof runs in CI: Food Hub CI → "Crash replay (real Postgres)".');
  console.log('      To run it yourself, see docs/CRASH_REPLAY_E2E.md.');
  process.exit(0);
}
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(REST).hostname)) {
  console.error(`verify:crash refuses ${REST}: it writes test orders, so the database must be a throwaway one on this machine (127.0.0.1).`);
  process.exit(1);
}

const STUCK_MS = 3000; // "interrupted" after 3 s in this check (2 minutes in real life)
const PROXY_PORT = Number(process.env.FOODHUB_CRASH_PROXY_PORT) || APP_PORT + 1;
const RUN = Date.now().toString(36); // order ids unique per run, in case the same database is used twice

let passed = 0; let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log(`  PASS  ${name}`); } else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

// ---- the database, read directly through PostgREST (never through the app under test) ----
async function rest(query) {
  const res = await fetch(`${REST}/${query}`, { headers: { authorization: `Bearer ${KEY}`, apikey: KEY, accept: 'application/json' } });
  const text = await res.text();
  if (!res.ok) throw new Error(`PostgREST ${res.status} on ${query}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const q = encodeURIComponent;
const inboxEntry = async (id) => (await rest(`fh_docs?collection=eq.webhook_inbox&id=eq.${q(id)}&select=key,data`))[0]?.data ?? null;
const orderRows = (externalId, channel = 'uber_eats') => rest(`fh_orders?channel=eq.${channel}&external_order_id=eq.${q(externalId)}&select=id,status,pos_order_id,timeline,location_code`);
const orderEvents = (orderId) => rest(`fh_order_events?order_id=eq.${q(orderId)}&select=type,detail`);
const skipNotices = (id) => rest(`fh_docs?collection=eq.skip_lifecycle_inbox&data->>reference=eq.${q(id)}&select=key,data`);
const kv = async (key) => (await rest(`fh_kv?key=eq.${q(key)}&select=value`))[0]?.value ?? null;

async function enrollKitchenTablet(locationCode) {
  const result = await call('POST', '/api/foodhub/devices', { body: { name: 'Crash replay tablet', locationCode } });
  if (result.json?.device?.locationCode !== locationCode || !result.cookie) {
    throw new Error(`Kitchen tablet enrollment failed for ${locationCode} (HTTP ${result.status})`);
  }
  return result.cookie.split(';')[0];
}

// ---- what reached the simulated platforms since `mark` (index in the mock's request log) ----
const since = (mark, method, re) => log.slice(mark).filter((e) => e.method === method && re.test(e.path));
const cloverOrders = (mark) => since(mark, 'POST', /\/atomic_order\/orders$/);
const prints = (mark) => since(mark, 'POST', /\/print_event$/);
const uberAccepts = (mark, id) => since(mark, 'POST', new RegExp(`^/uber/v1/eats/orders/${id}/accept_pos_order$`));
const uberFetches = (mark, id) => since(mark, 'GET', new RegExp(`/uber/v2/eats/order/${id}$`));

// ---- the app process: start, hard kill, restart ----
let appLog = '';
let app = null;
const baseEnv = appEnv();
const secondRegister = 'TESTREGISTERB';
baseEnv.CLOVER_MERCHANT_TOKENS = JSON.stringify({
  ...JSON.parse(baseEnv.CLOVER_MERCHANT_TOKENS), [secondRegister]: baseEnv.CLOVER_ACCESS_TOKEN,
});
for (const k of ['FOODHUB_FORCE_MEMORY', 'SUPABASE_URL', 'FOODHUB_E2E_PROCESS_DELAY_MS', 'FOODHUB_E2E_INBOX_STUCK_MS']) delete baseEnv[k];
Object.assign(baseEnv, {
  // The test-only hooks act only with FOODHUB_E2E=1 and a run-time NODE_ENV other than production (e2e-hooks.ts).
  NODE_ENV: 'test',
  FOODHUB_E2E: '1',
  SUPABASE_SERVICE_ROLE_KEY: KEY,
  FOODHUB_WATCH_INTERVAL_S: '0', // no server timer unless a step turns it on (the restarts do)
});

function startApp(label, extra = {}) {
  const proc = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(APP_PORT), '-H', '127.0.0.1'], {
    env: { ...baseEnv, ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32', // its own process group, so SIGKILL reaches every child
  });
  const keep = (d) => { appLog += String(d).split('\n').filter(Boolean).map((l) => `[${label}] ${l}\n`).join(''); };
  proc.stdout.on('data', keep);
  proc.stderr.on('data', keep);
  return proc;
}
const appUp = () => waitFor(async () => { try { return (await fetch(`${APP}/api/foodhub/channels`)).status > 0; } catch { return false; } }, 60_000);
const appDown = () => waitFor(async () => { try { await fetch(`${APP}/api/foodhub/channels`); return false; } catch { return true; } }, 15_000);

/** The crash: no shutdown hook, no after() callback, nothing gets to finish. */
async function hardKill(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return;
  const exited = new Promise((r) => proc.once('exit', () => r()));
  if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore' });
  else { try { process.kill(-proc.pid, 'SIGKILL'); } catch { proc.kill('SIGKILL'); } }
  await Promise.race([exited, sleep(10_000)]);
}

// Run before the webhook cases so the native receipt can advance Uber's last-order timestamp.
async function checkNativeReceiptCrash() {
  console.log('Native Clover receipt: late Uber payment interrupted after the order insert');
  const merchant = baseEnv.CLOVER_MERCHANT_ID;
  const register = '/clover/v3/merchants/' + merchant;
  const storeId = 'uber-store-uuid-1';
  const location = 'NDG_MAIN';
  const brand = 'Native fixture kitchen';
  const ticketId = 'NATIVELATE' + RUN;
  const externalId = 'clover-' + ticketId;
  const sync = () => call('POST', '/api/foodhub/sync', { body: { force: true } });
  const nativeEnv = { CLOVER_MERCHANT_TOKENS: '{}' };
  const rows = () => rest(`fh_orders?channel=eq.uber_eats&external_order_id=eq.${q(externalId)}&select=id,pos_order_id,channel_store_id,location_code,data`);
  const lastUber = async () => (await kv('orders:last_at'))?.uber_eats;
  app = startApp('native-intake', nativeEnv);
  if (!(await appUp())) throw new Error('Native Clover test app did not start');
  const mapped = await call('POST', '/api/foodhub/stores', { body: {
    channel: 'uber_eats', channelStoreId: storeId, brandName: brand, locationCode: location, cloverMerchantId: merchant,
  } });
  if (mapped.json?.store?.cloverMerchantId !== merchant) throw new Error('Native Clover fixture register was not mapped');

  const prior = await lastUber();
  const ordersCursor = 'clover_platform_orders_since:' + merchant;
  const createdTime = Math.max(Date.now() - 125_000, (Date.parse(prior) || 0) + 1, (await kv(ordersCursor)) ?? 0);
  if (createdTime > Date.now()) throw new Error('The previous receipt or Clover cursor in the test database is in the future');
  // Clover waits two minutes before reading a register order. A reused database can have a recent receipt.
  await sleep(Math.max(0, createdTime + 120_001 - Date.now()));
  const ticket = { mid: merchant, id: ticketId, title: brand + ' pickup receipt', currency: 'CAD', createdTime, modifiedTime: createdTime,
    state: 'open', total: 1234, lineItems: { elements: [{ name: 'Test meal', price: 1234 }] }, payments: { elements: [] } };
  cloverNativeOrders.push(ticket);
  const unclassified = await sync();
  check('the register ticket passed the order cursor without a marketplace sale',
    unclassified.json?.ran === true && (await kv(ordersCursor)) > createdTime && (await rows()).length === 0);

  const mark = log.length;
  const paidAt = Date.now();
  const payment = { mid: merchant, id: 'PAY' + RUN, createdTime: paidAt, modifiedTime: paidAt, result: 'SUCCESS',
    amount: ticket.total, order: { id: ticketId }, tender: { id: 'T-LATE-UBER', label: 'Uber Eats' } };
  ticket.payments.elements.push(payment);
  cloverPayments.push(payment);
  const committed = proxy.holdNextInsertResponse('fh_orders', { channel: 'uber_eats', external_order_id: externalId });
  const interrupted = sync().then((reply) => reply.status === 200, () => false);
  if (!await Promise.race([committed.then(() => true), sleep(30_000).then(() => false)])) {
    throw new Error('PostgREST did not acknowledge the targeted native order insert to the crash proxy');
  }
  const [original] = await rows();
  const placedAt = new Date(createdTime).toISOString();
  check('the held response follows a committed native sale on the mapped register and kitchen',
    !!original?.id && original.pos_order_id === ticketId && original.channel_store_id === storeId && original.location_code === location &&
    original.data.viaPos === 'clover' && original.data.raw?.cloverMerchantId === merchant && original.data.placedAt === placedAt);
  if (!original?.id) throw new Error('The committed native sale is missing');
  check('the payment feed identified the ticket before any native receipt event or last-order update',
    log.slice(mark).some((e) => e.method === 'GET' && e.path === register + '/payments' &&
      new URLSearchParams(e.query).get('orderBy') === 'modifiedTime ASC') &&
    log.slice(mark).some((e) => e.method === 'GET' && e.path === register + '/orders/' + ticketId) &&
    !(await orderEvents(original.id)).some((e) => e.type === 'via_clover') && (await lastUber()) === prior);
  await hardKill(app); app = null;
  check('the interrupted native sync lost its response when the process was killed', !(await interrupted) && !!(await appDown()));

  app = startApp('native-replay', nativeEnv);
  if (!(await appUp())) throw new Error('Native Clover test app did not restart');
  // The killed sync owns a durable 90-second lease. Retry through the normal route until it expires.
  const recovered = await waitFor(async () => {
    const reply = await sync();
    if (reply.json?.reason !== 'A sync is already running (another instance)') return reply;
    await sleep(2000);
    return null;
  }, 110_000);
  const nativeReport = (reply) => reply?.json?.report?.clover?.find((c) => c.merchantId === merchant);
  async function recoveredReceipt() {
    const matches = await rows();
    const events = (await orderEvents(original.id)).filter((e) => e.type === 'via_clover');
    return matches.length === 1 && matches[0].id === original.id && matches[0].pos_order_id === ticketId &&
      matches[0].data.raw?.cloverMerchantId === merchant && matches[0].location_code === location &&
      matches[0].channel_store_id === storeId && events.length === 1 && events[0].detail?.cloverOrderId === ticketId &&
      await lastUber() === placedAt;
  }
  check('the first sync after the crash restored one native event and the original Uber order time on the same sale',
    recovered?.json?.ran === true && !!nativeReport(recovered) && !nativeReport(recovered).platformOrdersError && await recoveredReceipt());
  // Clover can report the same payment again with a newer modification time and unchanged sale details.
  const repeatMark = log.length;
  payment.modifiedTime = Date.now();
  const repeated = await sync();
  check('redelivery of the same payment kept the native sale, register, kitchen, event and order time',
    repeated.json?.ran === true && nativeReport(repeated)?.platformOrders === 0 && !nativeReport(repeated).platformOrdersError &&
    log.slice(repeatMark).some((e) => e.method === 'GET' && e.path === register + '/orders/' + ticketId) && await recoveredReceipt());
  const effects = log.slice(mark).filter((e) => !['GET', 'HEAD'].includes(e.method) &&
    !(e.method === 'POST' && e.path === '/uber/oauth/v2/token'));
  check('the interrupted sync and both replays issued no external mutations, tickets, payments or calls',
    effects.length === 0, effects.map((e) => e.method + ' ' + e.path).join(', '));
  await hardKill(app); app = null;
}

// ---------------- run ----------------
await new Promise((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
const proxy = await startRestProxy({ target: REST, port: PROXY_PORT });
baseEnv.NEXT_PUBLIC_SUPABASE_URL = proxy.url;

try {
  console.log('\n0. Food Hub on a real Postgres (postgres + PostgREST, the pair Supabase runs)');
  check('PostgREST answers with the service_role key and the Food Hub schema is installed', Array.isArray(await rest('fh_orders?select=id&limit=1')));
  await checkNativeReceiptCrash();
  app = startApp('boot-1', { FOODHUB_E2E_PROCESS_DELAY_MS: '60000' });
  check('the built app starts on the database', !!(await appUp()), appLog.slice(-2000));
  const store = (await call('POST', '/api/foodhub/stores', { body: { channel: 'uber_eats', channelStoreId: 'uber-store-uuid-1', brandName: 'Po Poulet', locationCode: 'NDG_MAIN' } })).json?.store;
  const storeRows = await rest('fh_channel_stores?channel=eq.uber_eats&channel_store_id=eq.uber-store-uuid-1&select=id');
  check('the app writes to Postgres, not to memory (store mapping row in fh_channel_stores)', !!store?.id && storeRows.length === 1, JSON.stringify({ store: store?.id, storeRows }));

  // Move a DoorDash listing after its first 202, while boot 1 still holds all deferred processing.
  const ddId = `dd-crash-${RUN}`;
  const listing = { channel: 'doordash', channelStoreId: `dd-store-${RUN}`, brandName: 'Po Poulet' };
  const mapDoorDash = (locationCode) => call('POST', '/api/foodhub/stores', { body: { ...listing, locationCode } });
  const ddBody = { id: ddId, store: { merchant_supplied_id: listing.channelStoreId }, subtotal: 500,
    categories: [{ name: 'Test', items: [{ name: 'Test item', quantity: 1, price: 500 }] }] };
  const deliverDoorDash = (body = ddBody) => call('POST', '/api/foodhub/webhooks/doordash', {
    auth: false, headers: { authorization: 'dd-hook-e2e' }, body,
  });
  const ddReceipts = () => rest(`fh_docs?collection=eq.doordash_order_inbox&data->>reference=eq.${q(ddId)}&select=id,data`);
  const originalStore = (await mapDoorDash('NDG_MAIN')).json?.store;
  const firstDelivery = await deliverDoorDash();
  const beforeMove = await ddReceipts();
  const movedStore = (await mapDoorDash('HOCHELAGA')).json?.store;
  check('DoorDash receives 202 with its original kitchen saved before the listing is reassigned',
    firstDelivery.status === 202 && beforeMove.length === 1 && beforeMove[0].data.doorDashRoute?.target?.locationCode === 'NDG_MAIN'
    && !!originalStore?.id && originalStore.id === movedStore?.id && movedStore.locationCode === 'HOCHELAGA');

  // The mock returns this store in the order details as well as in the signed notification.
  const movedUberId = `uber-stl-crash-route-${RUN}`;
  const uberStoreId = 'uber-store-stl';
  const uberEventId = `evt-${movedUberId}`;
  const mapUber = async (locationCode, cloverMerchantId) => {
    const result = await call('POST', '/api/foodhub/stores', {
      body: { channel: 'uber_eats', channelStoreId: uberStoreId, brandName: listing.brandName, locationCode, cloverMerchantId },
    });
    const mapped = result.json?.store;
    if (!mapped?.id || mapped.locationCode !== locationCode || mapped.cloverMerchantId !== cloverMerchantId) {
      throw new Error(`Uber fixture mapping failed for ${locationCode} (HTTP ${result.status}): ${result.json?.error ?? 'unexpected destination'}`);
    }
    return mapped;
  };
  const uberDestinations = () => rest(`fh_docs?collection=eq.uber_order_destinations&id=eq.${q(movedUberId)}&select=id,data`);
  const originalUber = await mapUber('NDG_MAIN', baseEnv.CLOVER_MERCHANT_ID);
  const firstUber = await uberWebhook(movedUberId, uberStoreId);
  const finishedUberId = `uber-finished-crash-${RUN}`;
  const finishedEventId = `evt-${finishedUberId}`;
  const finishedDelivery = await uberWebhook(finishedUberId, uberStoreId);
  const [destination] = await uberDestinations();
  const movedUber = await mapUber('HOCHELAGA', secondRegister);
  check('Uber gets 200 after its original kitchen and register are durable, before any kitchen order exists',
    firstUber.status === 200 && !!originalUber?.id && movedUber?.id === originalUber.id
    && movedUber.locationCode === 'HOCHELAGA' && destination?.data.channelStoreId === uberStoreId
    && destination.data.target?.storeId === originalUber.id && destination.data.target.locationCode === 'NDG_MAIN'
    && destination.data.target.merchantId === baseEnv.CLOVER_MERCHANT_ID && (await orderRows(movedUberId)).length === 0);

  // The first Skip receipt belongs to A even when the listing moves before the worker finishes.
  const routedId = `skip-first-${RUN}`;
  const routedListing = `skip-location-${RUN}`;
  const routedBody = skipOrder(routedId, routedListing, `transmission-${RUN}`);
  // An 80-line catering order must fit through PostgREST even when the normalized receipt exceeds a URL header.
  const mealCount = 40;
  const meal = routedBody.items;
  routedBody.items = Array.from({ length: mealCount }, (_, index) =>
    meal.map((item) => ({ ...item, notes: `Fixture catering box ${index + 1}, package separately with the selected sides.` }))).flat();
  routedBody.total *= mealCount;
  for (const amount of [routedBody.payment.items_in_cart, routedBody.payment.final]) {
    amount.inc_tax *= mealCount;
    amount.tax *= mealCount;
  }
  const mapSkip = (locationCode) => call('POST', '/api/foodhub/stores', {
    body: { channel: 'skip', channelStoreId: routedListing, brandName: 'Po Poulet', locationCode,
      cloverMerchantId: locationCode === 'NDG_MAIN' ? baseEnv.CLOVER_MERCHANT_ID : secondRegister },
  });
  const skipReceipts = () => rest(`fh_docs?collection=eq.skip_order_inbox&data->>reference=eq.${q(routedId)}&select=id,data`);
  const jetSuccess = () => log.filter((event) => event.method === 'POST' && event.path === `/skip/order/${routedId}/sent-to-pos-success`);
  const originalSkip = (await mapSkip('NDG_MAIN')).json?.store;
  const acceptedSkip = await skipWebhook('orders', routedBody);
  const [firstSkip] = await skipReceipts();
  // This order starts with a provider fallback notice alone. Its worker sleeps until the server restarts.
  const fallbackOnlyId = `skip-fallback-first-${RUN}`;
  const fallbackOnly = { validationError: 'unknownReference', unknownReference: 'fixture-plu',
    order: { orderId: fallbackOnlyId, restaurant: { id: routedListing }, items: [] } };
  const fallbackAck = await skipWebhook('failed', fallbackOnly);
  const firstFallback = await waitFor(async () => {
    const [receipt] = await skipNotices(fallbackOnlyId);
    return receipt?.key === 'processing' && receipt.data.attempts === 1 ? receipt : null;
  }, 10_000);
  const movedSkip = (await mapSkip('HOCHELAGA')).json?.store;
  check('the full 80-line Skip receipt survives the initial acknowledgement without a request-size failure',
    acceptedSkip.status === 202 && firstSkip?.data.body?.lines?.length === meal.length * mealCount
    && Buffer.byteLength(JSON.stringify(firstSkip.data.body)) > 16_384);
  check('the ordinary signed JET order is acknowledged with its original kitchen durable in Postgres',
    acceptedSkip.status === 202 && !!originalSkip?.id && originalSkip.id === movedSkip?.id
    && movedSkip.locationCode === 'HOCHELAGA' && movedSkip.cloverMerchantId === secondRegister && firstSkip?.data.kind === 'skip_order'
    && firstSkip.data.skipRoute?.locationCode === 'NDG_MAIN' && firstSkip.data.skipRoute.merchantId === baseEnv.CLOVER_MERCHANT_ID
    && (await orderRows(routedId, 'skip')).length === 0);

  check('Skip receives 200 for a standalone fallback notice with the original restaurant and kitchen already on disk',
    fallbackAck.status === 200 && firstFallback?.data.kind === 'skip_backup'
    && firstFallback.data.skipRoute?.storeId === originalSkip.id && firstFallback.data.skipRoute.channelStoreId === routedListing
    && firstFallback.data.skipRoute.locationCode === 'NDG_MAIN' && firstFallback.data.skipRoute.merchantId === baseEnv.CLOVER_MERCHANT_ID
    && (await orderRows(fallbackOnlyId, 'skip')).length === 0);

  console.log('\n1. Server killed between the 200 and the end of processing → the order is replayed exactly once');
  const mid = `uber-crash-mid-${RUN}`;
  const midEvent = `evt-${mid}`;
  const skipId = `skip-crash-${RUN}`;
  const skipStore = `skip-store-${RUN}`;
  const cancelNotice = { orderID: skipId, reason: { code: 'CUSTOMER_REQUEST' } };
  const backupNotice = {
    validationError: 'unknownReference', unknownReference: 'e2e-plu',
    order: { orderId: skipId, totalPrice: 1199, restaurant: { id: skipStore }, items: [{ name: 'Test meal', price: 1199, quantity: 1, plu: 'e2e-plu' }] },
  };
  const mapping = await call('POST', '/api/foodhub/stores', { body: { channel: 'skip', channelStoreId: skipStore, brandName: 'Po Poulet', locationCode: 'NDG_MAIN' } });
  check('Skip fixture store mapped to the test kitchen', mapping.json?.store?.locationCode === 'NDG_MAIN');
  const mark1 = log.length;
  const hook1 = await uberWebhook(mid);
  // Within milliseconds of the 200: the entry is "processing" and the delay hook holds it there.
  const held = await waitFor(async () => { const e = await inboxEntry(midEvent); return e?.status === 'processing' ? e : null; }, 10_000);
  const cancelAck = await skipWebhook('cancel', cancelNotice);
  const backupAck = await skipWebhook('failed', backupNotice);
  const skipHeld = await waitFor(async () => {
    const notices = await skipNotices(skipId);
    return notices.length === 2 && notices.every((n) => n.key === 'processing' && n.data.attempts === 1) ? notices : null;
  }, 10_000);
  const pendingUber = await waitFor(async () => {
    const event = await inboxEntry(uberEventId);
    return event?.status === 'processing' ? event : null;
  }, 10_000);
  await hardKill(app); app = null;
  check('the signed Uber event survives termination while processing, before a register or Uber acceptance',
    !!pendingUber && (await inboxEntry(uberEventId))?.status === 'processing' && (await orderRows(movedUberId)).length === 0
    && uberAccepts(0, movedUberId).length === 0);
  check('Skip acknowledged the cancellation and fallback before the interrupted workers finished',
    cancelAck.status === 200 && backupAck.status === 200 && !!skipHeld);
  check('both Skip receipts survived the crash before a kitchen order existed',
    (await skipNotices(skipId)).filter((n) => n.key === 'processing').length === 2 && (await orderRows(skipId, 'skip')).length === 0);
  check('Uber got its 200 (the webhook was saved in the inbox before the answer)', hook1.status === 200, String(hook1.status));
  check('the server was killed while the entry was "processing" (test delay hook)', held?.status === 'processing' && held.attempts === 1, JSON.stringify(held && { status: held.status, attempts: held.attempts }));
  check('the server is really gone', !!(await appDown()));
  const atKill = await inboxEntry(midEvent);
  check('the saved webhook survived the kill (still "processing", never finished)', atKill?.status === 'processing' && atKill.attempts === 1, JSON.stringify(atKill && { status: atKill.status, attempts: atKill.attempts }));
  check('nothing reached the kitchen before the kill: no order row, no Clover order, no ticket', (await orderRows(mid)).length === 0 && cloverOrders(mark1).length === 0 && prints(mark1).length === 0 && uberFetches(mark1, mid).length === 0,
    JSON.stringify({ rows: (await orderRows(mid)).length, clover: cloverOrders(mark1).length, prints: prints(mark1).length }));

  await sleep(STUCK_MS + 500); // by the restart the entry counts as interrupted
  const restart1 = Date.now();
  app = startApp('boot-2', { FOODHUB_E2E_INBOX_STUCK_MS: String(STUCK_MS), FOODHUB_WATCH_INTERVAL_S: '15' });
  check('restarted on the same database', !!(await appUp()), appLog.slice(-2000));
  const replayed = await waitFor(async () => { const e = await inboxEntry(midEvent); return e?.status === 'done' ? e : null; }, 90_000);
  check('the recovery runner processed the saved webhook after the restart (2nd try, done, linked to its order)', replayed?.attempts === 2 && !!replayed.orderId, JSON.stringify(replayed && { status: replayed.status, attempts: replayed.attempts, result: replayed.result, lastError: replayed.lastError }));
  const last1 = await kv('recovery:last');
  check('…run by the restarted server\'s own timer (no person, no platform re-delivery)', last1?.trigger === 'timer' && Date.parse(last1.at) >= restart1, JSON.stringify(last1));
  const rows1 = await orderRows(mid);
  const posId = rows1[0]?.pos_order_id;
  check('exactly ONE order row, accepted', rows1.length === 1 && rows1[0].status === 'accepted' && rows1[0].id === replayed?.orderId, JSON.stringify(rows1));
  check('exactly ONE Clover order, the one on the order row', cloverOrders(mark1).length === 1 && !!posId && posId.startsWith('CLV'), JSON.stringify({ clover: cloverOrders(mark1).length, posId }));
  check('the confirmed Clover merchant is stored with the recovered order in Postgres', !!posId && rows1[0]?.timeline?.posMerchantId === baseEnv.CLOVER_MERCHANT_ID);
  check('exactly ONE kitchen ticket printed, for that Clover order', prints(mark1).length === 1 && prints(mark1)[0].body?.orderRef?.id === posId, JSON.stringify(prints(mark1).map((p) => p.body?.orderRef?.id)));
  check('accepted on Uber exactly once, with the Clover order id', uberAccepts(mark1, mid).length === 1 && uberAccepts(mark1, mid)[0].body?.external_reference_id === posId);
  const skipRecovered = await waitFor(async () => {
    const notices = await skipNotices(skipId);
    return notices.length === 2 && notices.every((n) => n.key === 'done' && n.data.attempts === 2) ? notices : null;
  }, 45_000);
  check('both interrupted Skip notifications finished on the second attempt', !!skipRecovered);
  const skipRows = await orderRows(skipId, 'skip');
  check('the recovered Skip order is cancelled at its mapped kitchen with a recorded fallback and no Clover order',
    skipRows.length === 1 && skipRows[0].status === 'cancelled' && skipRows[0].location_code === 'NDG_MAIN'
    && skipRows[0].timeline?.skipBackupReported === true && skipRows[0].pos_order_id === null);
  // Keep B as the current mapping throughout recovery and redelivery of the standalone notice.
  const recoveredFallback = await waitFor(async () => {
    const [receipt] = await skipNotices(fallbackOnlyId);
    return receipt?.key === 'done' ? receipt.data : null;
  }, 30_000);
  const duplicateFallback = await skipWebhook('failed', fallbackOnly);
  const fallbackRows = await orderRows(fallbackOnlyId, 'skip');
  const fallbackEvents = fallbackRows.length === 1 ? await orderEvents(fallbackRows[0].id) : [];
  const afterDuplicate = await skipNotices(fallbackOnlyId);
  check('restarting and redelivering the standalone Skip notice records the provider report once in A after the listing moves to B',
    recoveredFallback?.id === firstFallback?.data.id && recoveredFallback?.attempts === 2 && duplicateFallback.status === 200
    && afterDuplicate.length === 1 && afterDuplicate[0].data.id === recoveredFallback.id
    && afterDuplicate[0].data.attempts === 2 && fallbackRows.length === 1 && fallbackRows[0].location_code === 'NDG_MAIN'
    && fallbackRows[0].status === 'failed' && fallbackRows[0].pos_order_id === null && fallbackRows[0].timeline?.skipBackupReported === true
    && fallbackEvents.filter(e => e.type === 'routed_to_skip_tablet').length === 1
    && fallbackEvents.some(e => e.type === 'routed_to_skip_tablet' && e.detail?.source === 'provider_notice')
    && !log.some(e => e.method === 'POST' && e.path === `/skip/order/${fallbackOnlyId}/sent-to-pos-success`));
  const heldDoorDash = await waitFor(async () => {
    const [receipt] = await ddReceipts();
    return receipt?.data.status === 'failed' && !receipt.data.nextAt ? receipt : null;
  }, 30_000);
  check('the restarted worker holds the reassigned DoorDash order for the original kitchen',
    !!heldDoorDash && heldDoorDash.id === beforeMove[0]?.id && heldDoorDash.data.doorDashRoute?.target?.locationCode === 'NDG_MAIN');
  const repeatedDelivery = await deliverDoorDash();
  const afterRepeat = await ddReceipts();
  const ddOrders = await rest(`fh_orders?channel=eq.doordash&external_order_id=eq.${q(ddId)}&select=id`);
  check('redelivery finds the same held receipt and creates no kitchen order or DoorDash confirmation',
    repeatedDelivery.status === 202 && !!heldDoorDash && afterRepeat.length === 1 && afterRepeat[0].id === heldDoorDash.id
    && afterRepeat[0].data.status === 'failed' && afterRepeat[0].data.attempts === heldDoorDash.data.attempts
    && ddOrders.length === 0 && !log.some((entry) => entry.method === 'PATCH' && entry.path === `/dd/api/v1/orders/${ddId}`));
  const heldSkip = await waitFor(async () => {
    const [receipt] = await skipReceipts();
    return receipt?.data.status === 'failed' && receipt.data.nextAt === null ? receipt : null;
  }, 30_000);
  const writesBeforeSkipReplay = cloverOrders(mark1).length;
  const retriedSkip = await skipWebhook('orders', routedBody);
  const afterMove = await skipReceipts();
  check('after the restart Skip redelivery holds one receipt for A and creates no order or POS confirmation for B',
    !!heldSkip && heldSkip.id === firstSkip?.id && retriedSkip.status === 202 && afterMove.length === 1
    && afterMove[0].data.status === 'failed' && afterMove[0].data.attempts === heldSkip.data.attempts
    && (await orderRows(routedId, 'skip')).length === 0 && jetSuccess().length === 0
    && writesBeforeSkipReplay === 1 && cloverOrders(mark1).length === writesBeforeSkipReplay
    && !cloverOrders(0).some((event) => event.path.includes(`/merchants/${secondRegister}/`)));
  if (!heldSkip) throw new Error('Missing held Skip receipt after reassignment');
  await mapSkip('NDG_MAIN');
  const replayMark = log.length;
  const replaySkip = () => call('POST', '/api/foodhub/inbox', { body: { id: heldSkip.id } });
  const replayResult = await replaySkip();
  const finalDelivery = await skipWebhook('orders', routedBody);
  const [finalSkipReceipt] = await skipReceipts();
  const routedRows = await orderRows(routedId, 'skip');
  check('restoring the original kitchen and explicitly replaying the held Skip receipt sends exactly one order to its POS',
    replayResult.json?.entry?.status === 'done' && finalDelivery.status === 202 && finalSkipReceipt?.id === heldSkip.id
    && finalSkipReceipt.data.status === 'done' && routedRows.length === 1 && routedRows[0].location_code === 'NDG_MAIN'
    && routedRows[0].status === 'accepted' && routedRows[0].timeline?.skipOrderRoute?.storeId === originalSkip.id
    && routedRows[0].timeline.skipOrderRoute.locationCode === 'NDG_MAIN'
    && routedRows[0].timeline.posMerchantId === baseEnv.CLOVER_MERCHANT_ID
    && cloverOrders(replayMark).length === 1 && prints(replayMark).length === 1
    && prints(replayMark)[0].body?.orderRef?.id === routedRows[0].pos_order_id && jetSuccess().length === 1);
  const heldUber = await waitFor(async () => {
    const event = await inboxEntry(uberEventId);
    return event?.status === 'failed' && event.nextAt === null ? event : null;
  }, 30_000);
  const redeliveredUber = await uberWebhook(movedUberId, uberStoreId);
  const nextEventId = `${uberEventId}-redelivered`;
  const redeliveredNewEvent = await uberWebhook(movedUberId, uberStoreId, nextEventId);
  const heldNewEvent = await waitFor(async () => {
    const entry = await inboxEntry(nextEventId);
    return entry?.status === 'failed' && entry.nextAt === null ? entry : null;
  }, 30_000);
  const destinationsAfterRetry = await uberDestinations();
  check('the restarted Uber worker and a repeated signed delivery keep the receipt in A without sending to B',
    !!heldUber && redeliveredUber.status === 200 && destinationsAfterRetry.length === 1
    && destinationsAfterRetry[0].data.target?.storeId === originalUber.id
    && destinationsAfterRetry[0].data.target?.merchantId === baseEnv.CLOVER_MERCHANT_ID
    && (await orderRows(movedUberId)).length === 0 && uberAccepts(0, movedUberId).length === 0
    && !cloverOrders(0).some((event) => event.path.includes(`/merchants/${secondRegister}/`)));
  check('a second signed event for the same Uber order also stays held for A after the move',
    redeliveredNewEvent.status === 200 && heldNewEvent?.uberOrderRoute?.target?.storeId === originalUber.id
    && heldNewEvent.uberOrderRoute.target.merchantId === baseEnv.CLOVER_MERCHANT_ID);
  if (!heldUber || !heldNewEvent) throw new Error('Missing held Uber receipt after reassignment');
  const heldFinished = await waitFor(async () => {
    const event = await inboxEntry(finishedEventId);
    return event?.status === 'failed' && event.nextAt === null ? event : null;
  }, 30_000);
  check('the second Uber order is held at its first kitchen when the store moves',
    finishedDelivery.status === 200 && heldFinished?.uberOrderRoute?.target?.storeId === originalUber.id
    && (await orderRows(finishedUberId)).length === 0);
  // Staff finished this order on the provider tablet while Food Hub held it for review.
  uberOrderStates.set(finishedUberId, 'FINISHED');
  await mapUber('NDG_MAIN', baseEnv.CLOVER_MERCHANT_ID);
  const uberReplayMark = log.length;
  const replayUber = (id) => call('POST', '/api/foodhub/inbox', { body: { id } });
  const uberReplayed = await replayUber(uberEventId);
  const replayedNewEvent = await replayUber(nextEventId);
  const movedUberRows = await orderRows(movedUberId);
  check('two operator replays after restoring A create one Clover order and one ticket on A and accept once on Uber',
    uberReplayed.json?.entry?.status === 'done' && replayedNewEvent.json?.entry?.status === 'done' && movedUberRows.length === 1
    && movedUberRows[0].location_code === 'NDG_MAIN' && movedUberRows[0].status === 'accepted'
    && movedUberRows[0].timeline?.posMerchantId === baseEnv.CLOVER_MERCHANT_ID && cloverOrders(uberReplayMark).length === 1
    && prints(uberReplayMark).length === 1 && prints(uberReplayMark)[0].body?.orderRef?.id === movedUberRows[0].pos_order_id
    && uberAccepts(0, movedUberId).length === 1);
  const beforeFinished = log.length;
  const finishedReplay = await replayUber(finishedEventId);
  const repeatedFinished = await uberWebhook(finishedUberId, uberStoreId);
  const [terminal] = await rest(`fh_docs?collection=eq.uber_finished_orders&id=eq.${q(finishedUberId)}&select=id,data`);
  const finishedReceipt = await inboxEntry(finishedEventId);
  const finishedRows = await orderRows(finishedUberId);
  check('replay checks the finished Uber order and records the outcome without sending it to a kitchen again',
    finishedReplay.status === 200 && repeatedFinished.status === 200 && finishedReceipt?.status === 'done'
    && finishedReceipt.result === 'Order already finished on Uber.' && terminal?.data.state === 'FINISHED'
    && terminal.data.channelStoreId === uberStoreId
    && uberFetches(beforeFinished, finishedUberId).length === 1 && uberAccepts(0, finishedUberId).length === 0
    && cloverOrders(beforeFinished).length === 0 && prints(beforeFinished).length === 0
    && finishedRows.length === 0);
  const events1 = rows1[0] ? await orderEvents(rows1[0].id) : [];
  check('no duplicate: no "duplicate_delivery" event, no unique-key error in the logs', !events1.some((e) => e.type === 'duplicate_delivery') && !/duplicate key|23505/i.test(appLog), JSON.stringify(events1.map((e) => e.type)));
  await hardKill(app); app = null;
  await appDown();

  console.log('\n2. Server killed after processing finished → nothing is processed again');
  const done = `uber-crash-done-${RUN}`;
  const doneEvent = `evt-${done}`;
  app = startApp('boot-3');
  check('started again on the database', !!(await appUp()), appLog.slice(-2000));

  const tabletCookie = await enrollKitchenTablet('NDG_MAIN');
  const otherKitchenCookie = await enrollKitchenTablet('HOCHELAGA');
  const tabletOrderId = `dd-tablet-${RUN}`;
  const tabletStoreId = `dd-tablet-store-${RUN}`;
  const storeMapping = await call('POST', '/api/foodhub/stores', { body: {
    ...listing, channelStoreId: tabletStoreId, locationCode: 'NDG_MAIN',
  } });
  const tabletStore = { merchant_supplied_id: tabletStoreId };
  const intake = await deliverDoorDash({ ...ddBody, id: tabletOrderId, store: tabletStore });
  const tabletOrder = await waitFor(async () => {
    const [row] = await orderRows(tabletOrderId, 'doordash');
    return row?.status === 'accepted' ? row : null;
  }, 30_000);
  check('DoorDash delivered a second order to the mapped tablet kitchen',
    storeMapping.json?.store?.locationCode === 'NDG_MAIN' && intake.status === 202 && tabletOrder?.location_code === 'NDG_MAIN');
  if (!tabletOrder) throw new Error('No accepted DoorDash order for the tablet claim');
  const claimPath = `/api/foodhub/kitchen/print-queue/${encodeURIComponent(tabletOrder.id)}/printed`;
  const ordinaryClaim = { deviceId: crypto.randomUUID(), source: 'platform', kind: 'order' };
  const cancelClaim = { ...ordinaryClaim, kind: 'cancel', attemptId: crypto.randomUUID() };
  const claimTicket = (cookie, body) => call('POST', claimPath, { auth: false, cookie, body });
  const ordinary = await claimTicket(tabletCookie, ordinaryClaim);
  const cancellation = await deliverDoorDash({ external_order_id: tabletOrderId, store: tabletStore, is_asap: true });
  const cancelledOrder = await waitFor(async () => (await orderRows(tabletOrderId, 'doordash'))[0]?.status === 'cancelled');
  const firstClaim = await claimTicket(tabletCookie, cancelClaim);
  check('the enrolled tablet claimed the ordinary ticket and then its cancellation before restart',
    ordinary.json?.claimed === true && cancellation.status === 200 && cancelledOrder && firstClaim.json?.claimed === true && !firstClaim.json.recovered);

  const mark2 = log.length;
  const hook2 = await uberWebhook(done);
  const finished = await waitFor(async () => { const e = await inboxEntry(doneEvent); return e?.status === 'done' ? e : null; }, 30_000);
  check('Uber got its 200 and the order was processed live (done after one try)', hook2.status === 200 && finished?.attempts === 1, JSON.stringify(finished && { status: finished.status, attempts: finished.attempts }));
  const before = { rows: (await orderRows(done)).length, clover: cloverOrders(mark2).length, prints: prints(mark2).length, accepts: uberAccepts(mark2, done).length };
  check('one order row, one Clover order, one ticket, one Uber accept before the kill', Object.values(before).every((n) => n === 1), JSON.stringify(before));

  // Interrupt the second order's ordinary tablet claim after the provisional insert, before confirmation.
  const orderId = finished?.orderId;
  if (!orderId) throw new Error('Missing completed order for tablet restart');
  const path = `/api/foodhub/kitchen/print-queue/${encodeURIComponent(orderId)}/printed`;
  const claimOrdinary = (cookie) => call('POST', path, { auth: false, cookie, body: ordinaryClaim });
  const suffix = `${ordinaryClaim.deviceId}:order:platform:${orderId}`;
  const pendingKey = `tablet_print_pending:${suffix}`;
  const confirmedKey = `tablet_print:${suffix}`;
  proxy.holdNextInsertResponse('fh_kv', { key: pendingKey });
  const interruptedClaim = claimOrdinary(tabletCookie).then((reply) => reply.json?.claimed === true, () => false);
  const pendingRow = await waitFor(() => kv(pendingKey));
  check('the provisional tablet reservation is in Postgres before the app can confirm it',
    Boolean(pendingRow?.nonce) && !(await kv(confirmedKey)));
  await hardKill(app); app = null;
  check('the interrupted tablet request never received permission to print', !(await interruptedClaim));
  check('the server is really gone', !!(await appDown()));
  await sleep(STUCK_MS + 500);
  const restart2 = Date.now();
  app = startApp('boot-4', { FOODHUB_E2E_INBOX_STUCK_MS: String(STUCK_MS), FOODHUB_WATCH_INTERVAL_S: '15' });
  check('restarted on the same database', !!(await appUp()), appLog.slice(-2000));
  const wrongTablet = await claimOrdinary(otherKitchenCookie);
  const pendingAfterRestart = await kv(pendingKey);
  const resumedClaim = await claimOrdinary(tabletCookie);
  const repeatedClaim = await claimOrdinary(tabletCookie);
  check('a restarted server finishes the original kitchen reservation once',
    wrongTablet.status === 404 && pendingAfterRestart?.nonce === pendingRow?.nonce &&
    resumedClaim.json?.claimed === true && repeatedClaim.json?.claimed === false &&
    !(await kv(pendingKey)) && Boolean(await kv(confirmedKey)));
  const reinstalledQueue = await call('GET', `/api/foodhub/kitchen/print-queue?device=${crypto.randomUUID()}`,
    { auth: false, cookie: tabletCookie });
  const reinstalledTicket = reinstalledQueue.json?.items?.find((item) => item.orderId === orderId && item.kind === 'order');
  check('a fresh installation sees the kitchen confirmation and there is one tablet claim event',
    reinstalledTicket?.printed === false && reinstalledTicket.printedElsewhere === true &&
    (await orderEvents(orderId)).filter((event) => event.type === 'tablet_printed').length === 1);
  const wrongKitchen = await claimTicket(otherKitchenCookie, cancelClaim);
  const differentAttempt = await claimTicket(tabletCookie, { ...cancelClaim, attemptId: crypto.randomUUID() });
  const recovered = await claimTicket(tabletCookie, cancelClaim);
  check('after restart only the original kitchen and attempt can recover the cancellation receipt',
    wrongKitchen.status === 404 && !wrongKitchen.json?.claimed &&
    differentAttempt.json?.claimed === false && recovered.json?.claimed === true && recovered.json.recovered === true &&
    recovered.json.id === firstClaim.json.id);
  const tabletEvents = await orderEvents(tabletOrder.id);
  check('Postgres contains one ordinary tablet claim and one cancellation claim after the retries',
    tabletEvents.filter((e) => e.type === 'tablet_printed').length === 1 &&
    tabletEvents.filter((e) => e.type === 'tablet_cancel_printed').length === 1);
  const repeatedCancel = await skipWebhook('cancel', cancelNotice);
  const repeatedBackup = await skipWebhook('failed', backupNotice);
  check('Skip redelivery after restart was acknowledged again', repeatedCancel.status === 200 && repeatedBackup.status === 200);
  // Two recovery runs after the restart: the second only starts once the first has finished its sweep (recovery.ts).
  const firstRun = await waitFor(async () => { const l = await kv('recovery:last'); return l && Date.parse(l.at) >= restart2 ? l : null; }, 60_000);
  const secondRun = firstRun && await waitFor(async () => { const l = await kv('recovery:last'); return l && Date.parse(l.at) > Date.parse(firstRun.at) ? l : null; }, 60_000);
  check('the recovery runner ran (twice) after the restart, past the "interrupted" time', !!secondRun && Date.parse(firstRun.at) - Date.parse(finished?.updatedAt ?? '') >= STUCK_MS, JSON.stringify({ firstRun, secondRun }));
  const after = await inboxEntry(doneEvent);
  check('the finished entry was not processed again (still done, one try, untouched)', after?.status === 'done' && after.attempts === 1 && after.updatedAt === finished?.updatedAt, JSON.stringify(after && { status: after.status, attempts: after.attempts }));
  const afterCounts = { rows: (await orderRows(done)).length, clover: cloverOrders(mark2).length, prints: prints(mark2).length, accepts: uberAccepts(mark2, done).length };
  check('still exactly ONE order row, ONE Clover order, ONE ticket, ONE Uber accept', Object.values(afterCounts).every((n) => n === 1), JSON.stringify(afterCounts));

  const finalRows = await orderRows(skipId, 'skip');
  const finalEvents = finalRows[0] ? await orderEvents(finalRows[0].id) : [];
  const finalNotices = await skipNotices(skipId);
  check('Skip redelivery retained the same cancelled order and both completed receipts',
    finalRows.length === 1 && finalRows[0].id === skipRows[0]?.id && finalRows[0].status === 'cancelled'
    && finalNotices.length === 2 && finalNotices.every((n) => n.key === 'done'
      && skipRecovered?.some((prior) => prior.data.id === n.data.id && prior.data.updatedAt === n.data.updatedAt && prior.data.attempts === n.data.attempts)));
  check('Skip recorded one cancellation and one provider handoff report after redelivery',
    finalEvents.filter((e) => e.type === 'platform_status' && e.detail?.state === 'cancelled').length === 1
    && finalEvents.filter((e) => e.type === 'routed_to_skip_tablet').length === 1
    && finalEvents.some((e) => e.type === 'routed_to_skip_tablet' && e.detail?.source === 'provider_notice'));

  const crashes = appLog.split('\n').filter((l) => /\[foodhub\] .* failed|Unhandled|TypeError|ReferenceError/.test(l) && !/kept in the inbox/.test(l));
  check('no background job crashed during the crash-replay checks', crashes.length === 0, crashes.slice(0, 3).join(' | '));
} catch (e) {
  failed += 1;
  console.log(`  FAIL  the check itself stopped: ${e instanceof Error ? e.stack : e}`);
} finally {
  await hardKill(app);
  mock.close();
  await proxy.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('\n--- app log ---\n' + appLog.slice(-6000)); process.exit(1); }
process.exit(0);
