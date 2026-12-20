// Uber Eats webhook events → Food Hub. Run from the webhook inbox (lib/foodhub/inbox.ts, kind "uber"): right after the
// route answers 200, by the inbox's automatic retries / sweep, and by an owner's Replay — and by the missed-order check.
// Every handler is idempotent and throws when the work failed, so the inbox keeps the event and tries again.
import { logActivity } from '../activity';
import { nowIso } from '../config';
import { applyCourierUpdate, readPending } from '../courier';
import { publishMenu } from '../ops';
import { applyExternalStatus, pipelineOutcomeText, processIncomingOrder } from '../pipeline';
import { handleUberReportWebhook } from '../recon/automation';
import { getRepo } from '../repo';
import type { ChannelStore, PlatformStatus } from '../types';
import { listUberCanceledOrders } from './uber-api';
import { uberPosForStore } from './uber-link';
import { keepUnparsed, uberDeliveryStatus } from '../webhook-utils';
import { enableUberIntegration, fetchUberOrder, fetchUberPosData, listUberCreatedOrders, parseUberOrder, uberApiBase, uberEatsAdapter } from './uber-eats';
import { bindUberOrderRoute, hasUberFinished, rememberUberFinished, uberNotificationIds, verifyUberOrderRoute, UberOrderRouteHold, type UberOrderRoute } from './uber-order-route';
import { isViaClover } from './via-clover';

/** Routine Uber events with nothing to do in Food Hub: noted in the activity log, never an alert. */
const NOTED = /^orders\.release$|^orders\.scheduled\.reminder/;
/** The customer answered an out-of-stock question (Resolve Fulfillment Issues); Uber spells it both ways in its docs. */
const ISSUE_RESOLVED = /^orders?\.fulfillment_issues\.resolved$/;

/** The order / store id an event is about (Uber puts it in meta.resource_id; older payloads use store_id). */
export function uberEventResource(body: any): string {
  return String(body?.meta?.resource_id || body?.meta?.order_id || body?.store_id || body?.meta?.store_id || '');
}

/** Order states (GET /v2/eats/order current_state) after which the order must not be cooked or put in Clover. */
const ENDED = /^(CANCELED|CANCELLED|DENIED)$/i;

/** What the webhook inbox remembers about the outcome (Settings → Platforms → Webhook inbox). */
export type HandlerOutcome = { result: string; orderId?: string | null; alreadyFinished?: boolean };

/** Kept under Channels → Unparsed payloads (never dropped), and said so on the inbox entry. */
async function kept(body: unknown, reason: string, reference: string | null = null): Promise<HandlerOutcome> {
  await keepUnparsed('uber_eats', body, reason, reference);
  return { result: `kept: ${reason}` };
}

async function finishedUberOutcome(orderId: string, route?: UberOrderRoute): Promise<HandlerOutcome> {
  const repo = getRepo();
  const existing = await repo.findOrder('uber_eats', orderId);
  let result = 'Order already finished on Uber.';
  if (route?.target && existing && !existing.viaPos && !existing.viaHub && existing.channelStoreId === route.channelStoreId
    && existing.locationCode === route.target.locationCode && existing.brandName === route.target.brandName
    && (!existing.timeline?.posMerchantId || existing.timeline.posMerchantId === route.target.merchantId)) {
    // Only the remote state is known. Leave payment, receipt and physical delivery timestamps to their own evidence.
    const closed = await repo.updateOrder(existing.id, { status: 'completed' }, ['new', 'accepted', 'ready', 'dispatched']);
    const status = closed?.status ?? (await repo.getOrder(existing.id))?.status;
    if (status && status !== 'completed') result += ' Local status: ' + status + '.';
    return { alreadyFinished: true, result, orderId: existing.id };
  }
  return { alreadyFinished: true, result };
}

/** Processes one Uber webhook body. Throws when the work failed (the inbox then retries it). */
export async function handleUberEvent(body: any, route?: UberOrderRoute): Promise<HandlerOutcome> {
  const event = String(body?.event_type || '');
  // Order events carry the order id in meta.resource_id; delivery.state_changed in meta.order_id.
  const orderId = String(body?.meta?.resource_id || body?.meta?.order_id || '');

  if (event === 'orders.notification' || event === 'orders.scheduled.notification') {
    const href = body.resource_href || orderId;
    if (!href) return kept(body, 'Uber order notification without resource_href or order id');
    const expected = uberNotificationIds(body)!;
    if (!expected.orderId) return kept(body, 'Uber order notification without a recognizable order identifier');
    if (route) {
      const store = await getRepo().findStore('uber_eats', route.channelStoreId);
      await verifyUberOrderRoute(route, expected.orderId || route.orderId, expected.channelStoreId || route.channelStoreId, store, { allowFinished: true });
      if (await hasUberFinished(route.orderId)) return finishedUberOutcome(route.orderId, route);
    }
    // One immediate retry; after that the inbox replays the notification (Uber does not resend it).
    const details = await fetchUberOrder(href).catch(() => fetchUberOrder(href));
    if ((expected.orderId && details?.id && String(details.id) !== expected.orderId)
      || (expected.channelStoreId && details?.store?.id && String(details.store.id) !== expected.channelStoreId)) {
      throw new UberOrderRouteHold('Uber order details disagree with the order notification.');
    }
    const order = parseUberOrder(details, expected.channelStoreId);
    if (!order) return kept(details, 'Uber order details could not be parsed', orderId || null);
    // Direct callers outside the inbox still require a verified destination before processing an order.
    if (!route && order.channelStoreId) {
      route = await bindUberOrderRoute(order.externalOrderId, order.channelStoreId);
    }
    if (route && (route.orderId !== order.externalOrderId || route.channelStoreId !== order.channelStoreId)) {
      throw new UberOrderRouteHold('Uber order details disagree with the saved order destination.');
    }
    if (details.current_state === 'FINISHED') {
      await rememberUberFinished(order.externalOrderId, order.channelStoreId);
      return finishedUberOutcome(order.externalOrderId, route);
    }
    // Already cancelled / denied on Uber by the time Food Hub read it (a late replay): recorded as cancelled — never sent
    // to Clover, never accepted (the pipeline applies a cancel that arrived first).
    if (ENDED.test(String(details?.current_state ?? ''))) await applyExternalStatus('uber_eats', order.externalOrderId, 'cancelled', { event: `current_state ${details.current_state}`, reason: `Already ${String(details.current_state).toLowerCase()} on Uber when Food Hub read it` });
    const out = await processIncomingOrder(order, { uberOrderRoute: route });
    return { result: pipelineOutcomeText(out), orderId: out.order.id };
  }
  if (event === 'orders.cancel' || event === 'orders.failure') {
    if (!orderId) return kept(body, `Uber ${event} without an order id`);
    const o = await applyExternalStatus('uber_eats', orderId, 'cancelled', { event, ...(body.meta?.reason ? { reason: String(body.meta.reason) } : {}) });
    return { result: o ? 'cancellation applied' : 'cancellation kept until the order arrives', orderId: o?.id ?? null };
  }
  if (event === 'orders.customer_order_edit') {
    // The customer changed the order (Uber, 2026-07). Food Hub never edits a Clover ticket on its own: the new cart is
    // read, kept on the order and flagged so the kitchen checks it.
    const repo = getRepo();
    const stored = orderId ? await repo.findOrder('uber_eats', orderId) : null;
    if (!stored) return kept(body, 'Uber customer order edit for an order Food Hub does not have', orderId || null);
    const details = await fetchUberOrder(body.resource_href || orderId);
    const edited = parseUberOrder(details, stored.channelStoreId);
    await repo.addEvent(stored.id, 'customer_order_edit', { lines: (edited?.lines ?? []).map((l) => `${l.quantity}× ${l.name}`), total: edited?.total ?? null, note: 'The customer changed this order on Uber Eats. The Clover ticket was NOT changed — check the items with the platform.' });
    await repo.updateOrder(stored.id, { channelError: 'The customer changed this order on Uber Eats — check the new items (the Clover ticket was not changed).' });
    await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'order', action: 'customer_order_edit', status: 'failed', channel: 'uber_eats', brandName: stored.brandName, locationCode: stored.locationCode, orderId: stored.id,
      summary: `The customer changed Uber Eats order #${stored.displayId || orderId.slice(0, 8)} — check the new items; the Clover ticket was not changed` });
    return { result: 'customer edit flagged for the kitchen', orderId: stored.id };
  }
  if (ISSUE_RESOLVED.test(event)) {
    // After "Out of stock" from the kitchen: the customer removed the item, took a change, or cancelled. Food Hub reads
    // the order again; a cancellation is applied, otherwise the new items are kept and the kitchen is told to check.
    const repo = getRepo();
    const stored = orderId ? await repo.findOrder('uber_eats', orderId) : null;
    if (!stored) return kept(body, 'Uber fulfillment issue answer for an order Food Hub does not have', orderId || null);
    const details = await fetchUberOrder(body.resource_href || orderId);
    if (ENDED.test(String(details?.current_state ?? ''))) {
      await applyExternalStatus('uber_eats', orderId, 'cancelled', { event, reason: 'The customer cancelled after the out-of-stock question' });
      return { result: 'customer cancelled after the out-of-stock question', orderId: stored.id };
    }
    const edited = parseUberOrder(details, stored.channelStoreId);
    await repo.addEvent(stored.id, 'fulfillment_issue_resolved', { lines: (edited?.lines ?? []).map((l) => `${l.quantity}× ${l.name}`), total: edited?.total ?? null, note: 'The customer answered the out-of-stock question on Uber Eats. The Clover ticket was NOT changed — check the items.' });
    await repo.updateOrder(stored.id, { channelError: 'The customer answered the out-of-stock question on Uber Eats — check the items (the Clover ticket was not changed).' });
    await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'order', action: 'fulfillment_issue_resolved', status: 'info', channel: 'uber_eats', brandName: stored.brandName, locationCode: stored.locationCode, orderId: stored.id,
      summary: `The customer answered the out-of-stock question for Uber Eats order #${stored.displayId || orderId.slice(0, 8)} — check the items` });
    return { result: 'customer answer flagged for the kitchen', orderId: stored.id };
  }
  if (event === 'delivery.state_changed') {
    // Courier state from the webhook itself (body.meta.status); anything we cannot map with confidence is kept, not guessed.
    const rawState = body.meta?.status ?? body.delivery?.status ?? body.delivery?.current_status ?? body.status;
    if (String(rawState ?? '').toUpperCase() === 'FAILED' && orderId) {
      const stored = await getRepo().findOrder('uber_eats', orderId);
      if (!stored) return kept(body, 'Uber delivery FAILED for an order Food Hub does not have', orderId);
      await getRepo().addEvent(stored.id, 'courier_failed', { message: 'Uber reports the delivery failed.' });
      await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'order', action: 'courier_failed', status: 'failed', channel: 'uber_eats', brandName: stored.brandName, locationCode: stored.locationCode, orderId: stored.id,
        summary: `Uber reports the delivery of #${stored.displayId || orderId.slice(0, 8)} failed — check Uber Eats Manager` });
      return { result: 'courier failed (flagged)', orderId: stored.id };
    }
    const status = uberDeliveryStatus(rawState);
    if (!status || !orderId) return kept(body, `Uber delivery state not recognized (${String(rawState ?? 'missing')})`, orderId || null);
    const saved = await applyCourierUpdate('uber_eats', orderId, { status }, 'uber_eats:delivery.state_changed');
    if (!saved && !(await readPending('uber_eats', orderId))) await keepUnparsed('uber_eats', body, 'Uber courier update for an order Food Hub does not have', orderId);
    return { result: `courier ${status}` };
  }
  if (event.startsWith('eats.report') || event.includes('report')) {
    // Reporting API: the requested payment report is ready → download, import, reconcile.
    if (/fail|error/i.test(event)) {
      await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'settings', action: 'uber_report_failed', status: 'failed', channel: 'uber_eats', summary: `Uber could not build the requested report (${event})` });
      return { result: 'report failed on Uber' };
    }
    await handleUberReportWebhook(body);
    return { result: 'report imported' };
  }
  if (event === 'store.provisioned' || event === 'store.deprovisioned') {
    const repo = getRepo();
    const storeId = uberEventResource(body);
    const store = storeId ? await repo.findStore('uber_eats', storeId) : null;
    const off = event === 'store.deprovisioned';
    // Provisioned "might promote this app to become the store's order manager": read back who takes the orders now
    // (read-only). perform_refresh_menu = Uber wants a menu; it is flagged for the owner, not pushed blindly.
    let pos = !off && storeId ? await fetchUberPosData(storeId).catch(() => null) : null;
    // Activated from Food Hub but the order webhooks are still off (the PATCH right after activation came too early):
    // finish the activation the owner asked for. A write on Uber, so only with the live switch.
    if (store?.meta?.provisionedAt && pos?.ok && pos.state?.integrationEnabled === false && uberEatsAdapter.readiness().canSend) {
      const on = await enableUberIntegration(storeId);
      if (on.ok) pos = await fetchUberPosData(storeId).catch(() => pos);
    }
    if (store) {
      const { uberPos: _old, ...rest } = store.meta as Record<string, unknown>;
      await repo.updateStore(store.id, { meta: { ...rest, provisioned: !off, awaitingProvision: false, provisionChangedAt: nowIso(), ...(pos?.ok && pos.state ? { uberPos: pos.state } : {}), ...(body.perform_refresh_menu === true ? { menuRefreshRequested: nowIso() } : {}) } });
    }
    const who = pos?.state?.orderManager === 'other' ? ' — but another integration (UrbanPiper) still receives its orders' : pos?.state?.orderManager === 'pending' ? ' — Uber is moving its orders to Food Hub (pending)' : '';
    await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'store_status', action: off ? 'platform_deprovisioned' : 'platform_provisioned', status: off ? 'failed' : who ? 'info' : 'success', channel: 'uber_eats',
      brandName: store?.brandName, locationCode: store?.locationCode, storeId: store?.id,
      summary: off ? `Uber Eats disconnected store ${store ? `${store.brandName} · ${store.locationCode}` : storeId} from Food Hub — orders will no longer arrive here. Reconnect it under Stores.`
        : `Uber Eats connected store ${store ? `${store.brandName} · ${store.locationCode}` : storeId} to Food Hub${who}${body.perform_refresh_menu === true ? '. Uber asks for the menu: Menus → All Uber stores' : ''}` });
    return { result: off ? 'store disconnected' : 'store connected' };
  }
  if (event === 'store.status.changed') {
    const repo = getRepo();
    const store = await repo.findStore('uber_eats', uberEventResource(body));
    if (!store) return { result: 'store not mapped — ignored' };
    const online = String(body.meta?.status || '').toUpperCase() === 'ONLINE';
    const platformStatus: PlatformStatus = { state: online ? 'online' : 'paused', detail: online ? undefined : String(body.meta?.status || 'Changed on Uber Eats'), until: null, checkedAt: nowIso(), source: 'webhook' };
    await repo.updateStore(store.id, { online, lastStatusSource: 'uber_eats:webhook', meta: { ...store.meta, platformStatus } });
    if (store.online !== online) {
      await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'store_status', action: online ? 'platform_online' : 'platform_paused', status: online ? 'success' : 'info',
        channel: 'uber_eats', brandName: store.brandName, locationCode: store.locationCode, storeId: store.id, summary: `${store.brandName} · ${store.locationCode} on Uber Eats is now ${online ? 'online' : 'paused'}` });
    }
    return { result: `store ${online ? 'online' : 'paused'}` };
  }
  if (event === 'store.menu_refresh_request') {
    // Uber asks for the menu again (store re-activated, menu reset…): Food Hub is the menu's source, so publish it now
    // (a store marked "Do not touch", or whose menu is locked, is left alone by publishMenu — it reports it, sends nothing).
    const id = uberEventResource(body);
    const store = await getRepo().findStore('uber_eats', id);
    if (!store) return kept(body, 'Uber menu refresh request for a store that is not mapped', id || null);
    const rows = await publishMenu(store.brandName, { storeIds: [store.id], channels: ['uber_eats'], actor: { username: 'uber', name: 'Uber Eats (menu refresh)', source: 'platform' } });
    return { result: rows[0]?.result.message ?? 'menu refresh handled' };
  }
  if (NOTED.test(event)) {
    await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'order', action: 'uber_event', status: 'info', channel: 'uber_eats', orderId: null, summary: `Uber Eats event ${event} noted${orderId ? ` for order ${orderId}` : ''} — no action needed` });
    return { result: 'noted' };
  }
  // Unknown event types are kept under Channels → Unparsed payloads, never dropped.
  await keepUnparsed('uber_eats', body, `Unhandled Uber event ${event || '(no event_type)'}`, orderId || null);
  return { result: 'kept: unknown event' };
}

/**
 * Runs one saved Uber webhook through the shared webhook inbox (lib/foodhub/inbox.ts) and records the outcome there.
 * A failure is retried by the inbox itself (30 s, 2 min — inside Uber's 11.5-minute accept window); after the last
 * automatic try it waits for Replay and raises the usual "webhook failed" alert. True when it was processed.
 */
export async function runUberWebhook(id: string): Promise<boolean> {
  const { runInboxEntry } = await import('../inbox');
  return (await runInboxEntry(id, { kind: 'uber' }))?.status === 'done';
}

/**
 * Missed-order check (every sync): orders still waiting for an accept on Uber (created-orders) that never reached Food
 * Hub by webhook are fetched and run through the normal pipeline (Clover first, accept only after). Only for stores
 * where Uber confirmed Food Hub is the order manager (meta.uberPos.orderManager = 'foodhub') and only while Uber Eats
 * is live and direct — Clover and other integrations already take their own orders. The webhook gets a 60-second head
 * start, and orders past Uber's 11.5-minute window are left alone (Uber cancels them).
 */
export async function recoverMissedUberOrders(now = Date.now()): Promise<{ recovered: number; cancelled?: number; error?: string }> {
  if (!uberEatsAdapter.readiness().canSend) return { recovered: 0 };
  const repo = getRepo();
  const stores = (await repo.listStores('uber_eats')).filter((s) => uberPosForStore(s)?.orderManager === 'foodhub');
  // No new intake via Uber in Clover mode; a previously imported direct order may still need cancellation reconciliation.
  const intakeStores = isViaClover('uber_eats') ? [] : stores;
  let recovered = 0;
  let error: string | undefined;
  for (const s of intakeStores) {
    let waiting: Array<{ id: string; placedAt: string | null }>;
    try { waiting = await listUberCreatedOrders(s.channelStoreId); } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      if (/token refused/i.test(error)) break; // scope not granted: the same for every store
      continue;
    }
    for (const o of waiting) {
      const age = o.placedAt ? now - Date.parse(o.placedAt) : null;
      if (age !== null && (age < 60_000 || age > 11.5 * 60_000)) continue;
      if (await repo.findOrder('uber_eats', o.id)) continue;
      try {
        const route = await bindUberOrderRoute(o.id, s.channelStoreId, s);
        const outcome = await handleUberEvent({ event_type: 'orders.notification', meta: { resource_id: o.id, user_id: s.channelStoreId, status: 'pos' }, resource_href: `${uberApiBase()}/v2/eats/order/${encodeURIComponent(o.id)}` }, route);
        if (outcome.alreadyFinished) continue;
        if (!outcome.orderId) {
          error ??= 'Uber order details could not be processed. Check unparsed payloads.';
          continue;
        }
      } catch (err) {
        // A failed detail read for one order must not starve later orders or cancellation checks.
        // Never retry a write here. A later sweep checks the persisted order first.
        error ??= err instanceof UberOrderRouteHold ? err.message : 'Uber order recovery incomplete. Check order activity before retrying.';
        continue;
      }
      recovered++;
      await logActivity({ actor: 'TAKATAK automation', source: 'automation', kind: 'order', action: 'uber_order_recovered', status: 'info', channel: 'uber_eats', brandName: s.brandName, locationCode: s.locationCode,
        summary: `Uber Eats order ${o.id.slice(0, 8)} for ${s.brandName} · ${s.locationCode} never arrived by webhook — found on Uber and processed` });
    }
  }
  const cancelled = await recoverMissedUberCancellations(now, stores).catch(() => 0);
  return { recovered, ...(cancelled ? { cancelled } : {}), ...(error ? { error } : {}) };
}

/**
 * Same idea for cancellations: an Uber order still open in the kitchen (last 3 hours) that Uber lists under
 * canceled-orders lost its orders.cancel webhook — it is cancelled here too, so nobody cooks it. One read per store,
 * only for stores with an open Uber order.
 */
export async function recoverMissedUberCancellations(now = Date.now(), managed?: ChannelStore[]): Promise<number> {
  if (!uberEatsAdapter.readiness().canSend) return 0;
  const repo = getRepo();
  const stores = managed ?? (await repo.listStores('uber_eats')).filter((s) => uberPosForStore(s)?.orderManager === 'foodhub');
  const open = (await repo.listOrders({ statuses: ['new', 'accepted', 'ready'], since: new Date(now - 3 * 3600_000).toISOString(), limit: 500 }))
    .filter((o) => o.channel === 'uber_eats' && !o.viaHub && !o.viaPos);
  let cancelled = 0;
  for (const s of stores) {
    const mine = open.filter((o) => o.channelStoreId === s.channelStoreId);
    if (!mine.length) continue;
    const list = await listUberCanceledOrders(s.channelStoreId);
    if (!list.ok) continue;
    for (const o of mine.filter((x) => list.ids.includes(x.externalOrderId))) {
      await applyExternalStatus('uber_eats', o.externalOrderId, 'cancelled', { event: 'canceled-orders', reason: 'Cancelled on Uber (found by the cancellation check; the webhook never arrived)' });
      cancelled++;
    }
  }
  return cancelled;
}
