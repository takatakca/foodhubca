// Uber Eats webhook events → Food Hub. Run from the webhook inbox (lib/foodhub/inbox.ts, kind "uber"): right after the
// route answers 200, by the inbox's automatic retries / sweep, and by an owner's Replay — and by the missed-order check.
// Every handler is idempotent and throws when the work failed, so the inbox keeps the event and tries again.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { logActivity } from '../activity';
import { nowIso } from '../config';
import { applyCourierUpdate, readPending } from '../courier';
import { menuChangesRefused } from '../menu/lock';
import { publishMenu } from '../ops';
import { applyExternalStatus, neverSentToClover, pipelineOutcomeText, processIncomingOrder, UberPollRouteChangedError } from '../pipeline';
import { handleUberReportWebhook } from '../recon/automation';
import { getRepo, type FoodHubRepo } from '../repo';
import type { ChannelStore, OrderTimeline, PlatformStatus, StoredOrder } from '../types';
import { UBER_CUSTOMER_ORDER_EDIT, UBER_FULFILLMENT_ISSUE_RESOLVED, UBER_POLL_MISMATCH_REASON, UberSignedOrderIdentityMismatch } from '../uber-review';
import { listUberCanceledOrders } from './uber-api';
import { isRelayStore } from './relay';
import { UBER_LINK_STATUS_FIELDS, uberPosForStore } from './uber-link';
import { keepUnparsed, uberDeliveryStatus } from '../webhook-utils';
import { enableUberIntegration, fetchUberOrder, fetchUberPosData, listUberCreatedOrders, parseUberOrder, uberApiBase, uberEatsAdapter, type UberPosState } from './uber-eats';
import { isViaClover } from './via-clover';

const RECOVERY_LINK_FIELDS = ['awaitingProvision', 'provisioned', 'provisionedAt', 'provisionChangedAt', 'uberDisconnectedAt'] as const;
const POLL_INTAKE_REVIEW = 'Uber still lists this order without a confirmed Clover outcome. Verify the order in Uber Eats Manager and the original Clover register before taking action.';
// Older releases already decline to recover an interrupted first send when a retry state exists.
const POLL_REVIEW_RETRY: NonNullable<OrderTimeline['posRetry']> = {
  attempts: 0, nextAt: null, uncertain: true, lastError: POLL_INTAKE_REVIEW,
};

function recoveryRoute(store: ChannelStore): string {
  const route = [store.id, store.channelStoreId, store.locationCode, store.brandName, store.cloverMerchantId,
    ...RECOVERY_LINK_FIELDS.map((key) => store.meta[key])];
  return createHash('sha256').update(JSON.stringify(route)).digest('hex');
}

/** The polled order row was saved, but handing it to Clover may already have started before the interruption. */
async function reviewInterruptedIntake(
  repo: FoodHubRepo, order: StoredOrder, route: string, store: ChannelStore, currentStore: () => Promise<ChannelStore | null>, now: number,
): Promise<boolean> {
  const awaitingClover = (fresh: StoredOrder) => {
    const timeline = fresh.timeline;
    if (fresh.channelStoreId !== store.channelStoreId || fresh.locationCode !== store.locationCode || fresh.brandName !== store.brandName
      || timeline?.uberPollIntakeRoute !== route || fresh.viaHub || fresh.viaPos || fresh.channelError
      || timeline.posMerchantId || timeline.posCreateAttempt) return false;
    if (!timeline.uberPollIntakeReviewAt) return neverSentToClover(fresh, now);
    return fresh.status === 'new' && !fresh.posError && !fresh.posOrderId && !timeline.inactiveKitchenHold
      && isDeepStrictEqual(timeline.posRetry, POLL_REVIEW_RETRY);
  };
  if (!awaitingClover(order)) return false;
  const current = await currentStore();
  if (!current || isRelayStore(current) || menuChangesRefused(current)) return false;

  const reviewed = order.timeline?.uberPollIntakeReviewAt ? await repo.getOrder(order.id) : await repo.patchOrder(
    order.id, { uberPollIntakeReviewAt: new Date(now).toISOString(), posRetry: POLL_REVIEW_RETRY }, {},
    (fresh) => awaitingClover(fresh) && !fresh.timeline?.uberPollIntakeReviewAt,
    ['uberPollIntakeRoute', 'uberPollIntakeReviewAt', 'posRetry', 'posMerchantId', 'posCreateAttempt', 'readyTarget', 'inactiveKitchenHold'],
  );
  if (!reviewed || !awaitingClover(reviewed)) return false;

  // The same event key also repairs an interruption after saving the review marker.
  const hash = createHash('sha256').update(`uber-poll-intake-review:${order.id}`).digest('hex');
  const eventId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  await repo.addEvent(order.id, 'needs_attention', { reason: POLL_INTAKE_REVIEW, source: 'uber_poll_intake' }, eventId);
  return true;
}

/** Recheck the same connection and kitchen, without invalidating unrelated store settings or fresh status observations. */
async function currentRecoveryStore(repo: FoodHubRepo, before: ChannelStore): Promise<ChannelStore | null> {
  if (isViaClover('uber_eats') || !uberEatsAdapter.readiness().canSend) return null;
  const current = await repo.findStore('uber_eats', before.channelStoreId);
  if (!current || current.id !== before.id || current.brandName !== before.brandName
    || current.locationCode !== before.locationCode || current.cloverMerchantId !== before.cloverMerchantId
    || uberPosForStore(current)?.orderManager !== 'foodhub') return null;
  return RECOVERY_LINK_FIELDS.every((key) => current.meta[key] === before.meta[key]) ? current : null;
}

/** Routine Uber events with nothing to do in Food Hub: noted in the activity log, never an alert. */
const NOTED = /^orders\.release$|^orders\.scheduled\.reminder/;

/** The order / store id an event is about (Uber puts it in meta.resource_id; older payloads use store_id). */
export function uberEventResource(body: any): string {
  return String(body?.meta?.resource_id || body?.meta?.order_id || body?.store_id || body?.meta?.store_id || '');
}

/** Order states (GET /v2/eats/order current_state) after which the order must not be cooked or put in Clover. */
const ENDED = /^(CANCELED|CANCELLED|DENIED)$/i;

/** What the webhook inbox remembers about the outcome (Settings → Platforms → Webhook inbox). */
export type HandlerOutcome = { result: string; orderId?: string | null };

/** Follow-ups belong to the original order, independent of later moves to another kitchen. */
async function readUberOrderChange(order: Pick<StoredOrder, 'externalOrderId' | 'channelStoreId'>, href: string, signedStoreId: unknown) {
  const signedStore = signedStoreId == null ? '' : String(signedStoreId);
  const expectedStore = order.channelStoreId || signedStore;
  if (signedStore && signedStore !== expectedStore) throw new UberSignedOrderIdentityMismatch();
  const details = await fetchUberOrder(href || order.externalOrderId);
  const detailStoreId = details?.store?.id;
  if (String(details?.id ?? '') !== order.externalOrderId
    || (expectedStore && detailStoreId != null && String(detailStoreId) !== expectedStore)) {
    throw new UberSignedOrderIdentityMismatch();
  }
  return details;
}

/** Kept under Channels → Unparsed payloads (never dropped), and said so on the inbox entry. */
async function kept(body: unknown, reason: string, reference: string | null = null): Promise<HandlerOutcome> {
  await keepUnparsed('uber_eats', body, reason, reference);
  return { result: `kept: ${reason}` };
}

function pendingActivationTime(store: ChannelStore): number | null {
  const { awaitingProvision, provisionedAt } = store.meta;
  if (awaitingProvision !== true || typeof provisionedAt !== 'string') return null;
  const at = Date.parse(provisionedAt);
  return Number.isFinite(at) ? at : null;
}

function activationAfterDisconnect(at: number | null, marker: unknown): boolean {
  return marker == null || (at !== null && typeof marker === 'string' && at > Date.parse(marker));
}

function automaticProvisioningKey(store: ChannelStore): string | null {
  const at = pendingActivationTime(store);
  const { provisioned, provisionChangedAt, uberDisconnectedAt } = store.meta;
  return at !== null && activationAfterDisconnect(at, uberDisconnectedAt)
    && (provisioned !== false || activationAfterDisconnect(at, provisionChangedAt))
    ? `uber:provision:webhook:${store.id}:${at}` : null;
}

function canFinishProvisioning(store: ChannelStore): boolean {
  return automaticProvisioningKey(store) !== null && !isRelayStore(store) && !isViaClover('uber_eats')
    && !menuChangesRefused(store) && uberEatsAdapter.readiness().canSend;
}

async function currentProvisioningClaim(repo: FoodHubRepo, key: string | null, owner: string | null): Promise<boolean> {
  return key === null || (await repo.getKv<string>(key)) === owner;
}

async function currentUberLink(repo: FoodHubRepo, before: ChannelStore): Promise<ChannelStore | null> {
  const current = await repo.getStore(before.id);
  if (!current || current.channel !== before.channel || current.channelStoreId !== before.channelStoreId
    || current.locationCode !== before.locationCode || current.brandName !== before.brandName
    || current.cloverMerchantId !== before.cloverMerchantId) return null;
  return UBER_LINK_STATUS_FIELDS.every((key) => current.meta[key] === before.meta[key])
    && isDeepStrictEqual(current.meta.uberPos, before.meta.uberPos) ? current : null;
}

async function saveProvisioning(
  repo: FoodHubRepo, before: ChannelStore, off: boolean, state: UberPosState | undefined, refreshRequested: boolean,
  claim: { key: string | null; owner: string | null },
): Promise<ChannelStore | null> {
  const at = nowIso();
  for (let attempt = 0; attempt < 2; attempt++) {
    const current = await currentUberLink(repo, before);
    if (!current || !await currentProvisioningClaim(repo, claim.key, claim.owner)) return null;
    const { uberPos: _old, ...meta } = current.meta;
    const saved = await repo.updateStore(current.id, {
      meta: {
        ...meta, provisioned: !off, awaitingProvision: false, provisionChangedAt: at,
        ...(state ? { uberPos: state } : {}), ...(refreshRequested ? { menuRefreshRequested: at } : {}),
      },
    }, current);
    if (saved) return saved;
  }
  return null;
}

async function provisionReview(store: ChannelStore | null, reason: string, providerAccepted?: boolean): Promise<HandlerOutcome> {
  await logActivity({
    actor: 'Uber Eats', source: 'platform', kind: 'store_status', action: 'uber_provision_review', status: 'info', channel: 'uber_eats',
    brandName: store?.brandName, locationCode: store?.locationCode, storeId: store?.id,
    summary: reason, detail: { providerAccepted: providerAccepted ?? null },
  });
  return { result: 'store provisioning needs review' };
}

/** Processes one Uber webhook body. Throws when the work failed (the inbox then retries it). */
export async function handleUberEvent(
  body: any,
  polled?: { orderId: string; storeId: string; route: string; currentStore: () => Promise<ChannelStore | null> },
): Promise<HandlerOutcome> {
  const event = String(body?.event_type || '');
  // Order events carry the order id in meta.resource_id; delivery.state_changed in meta.order_id.
  const orderId = String(body?.meta?.resource_id || body?.meta?.order_id || '');

  if (event === 'orders.notification' || event === 'orders.scheduled.notification') {
    const href = body.resource_href || orderId;
    if (!href) return kept(body, 'Uber order notification without resource_href or order id');
    const readOrder = async () => {
      if (polled && !await polled.currentStore()) throw new UberPollRouteChangedError();
      return fetchUberOrder(href);
    };
    // One immediate retry; after that the inbox replays the notification (Uber does not resend it).
    const details = await readOrder().catch((error: unknown) => {
      if (error instanceof UberPollRouteChangedError) throw error;
      return readOrder();
    });
    if (polled && !await polled.currentStore()) throw new UberPollRouteChangedError();
    const detailStoreId = details?.store?.id;
    if (polled && (String(details?.id ?? '') !== polled.orderId
      || (detailStoreId != null && String(detailStoreId) !== polled.storeId))) {
      const reason = UBER_POLL_MISMATCH_REASON;
      const repo = getRepo();
      const previous = await repo.findJobByReference(polled.orderId, {
        kind: 'webhook_unparsed', channel: 'uber_eats', reason, listedStoreId: polled.storeId, reviewOnly: true,
      });
      if (!previous) {
        // Review the listed identity without keeping data that can enter the normal webhook handler on Replay.
        await repo.addJob({
          kind: 'webhook_unparsed', channel: 'uber_eats', reference: polled.orderId, status: 'error',
          request: { replayable: false, body: { meta: { resource_id: polled.orderId, user_id: polled.storeId } } },
          result: { reason },
        });
      }
      return { result: `kept: ${reason}` };
    }
    // Uber documents resource_id as the order ID and user_id as the store ID. Legacy notices may omit either.
    const signedStoreId = body.meta?.user_id;
    if (!polled && ((orderId && details?.id != null && String(details.id) !== orderId)
      || (signedStoreId && detailStoreId != null && String(detailStoreId) !== String(signedStoreId)))) {
      throw new UberSignedOrderIdentityMismatch();
    }
    const order = parseUberOrder(details, polled?.storeId ?? body.meta?.user_id);
    if (!order) return kept(details, 'Uber order details could not be parsed', orderId || null);
    // Already cancelled / denied on Uber by the time Food Hub read it (a late replay): recorded as cancelled — never sent
    // to Clover, never accepted (the pipeline applies a cancel that arrived first).
    if (ENDED.test(String(details?.current_state ?? ''))) await applyExternalStatus('uber_eats', order.externalOrderId, 'cancelled', { event: `current_state ${details.current_state}`, reason: `Already ${String(details.current_state).toLowerCase()} on Uber when Food Hub read it` });
    const out = await processIncomingOrder(order, { currentUberPollStore: polled?.currentStore, uberPollIntakeRoute: polled?.route });
    return { result: pipelineOutcomeText(out), orderId: out.order.id };
  }
  if (event === 'orders.cancel' || event === 'orders.failure') {
    if (!orderId) return kept(body, `Uber ${event} without an order id`);
    const o = await applyExternalStatus('uber_eats', orderId, 'cancelled', { event, ...(body.meta?.reason ? { reason: String(body.meta.reason) } : {}) });
    return { result: o ? 'cancellation applied' : 'cancellation kept until the order arrives', orderId: o?.id ?? null };
  }
  if (event === UBER_CUSTOMER_ORDER_EDIT) {
    // The customer changed the order (Uber, 2026-07). Food Hub never edits a Clover ticket on its own: the new cart is
    // read, kept on the order and flagged so the kitchen checks it.
    const repo = getRepo();
    const stored = orderId ? await repo.findOrder('uber_eats', orderId) : null;
    if (!stored) return kept(body, 'Uber customer order edit for an order Food Hub does not have', orderId || null);
    const details = await readUberOrderChange(stored, body.resource_href, body.meta?.user_id);
    const edited = parseUberOrder(details, stored.channelStoreId);
    await repo.addEvent(stored.id, 'customer_order_edit', { lines: (edited?.lines ?? []).map((l) => `${l.quantity}× ${l.name}`), total: edited?.total ?? null, note: 'The customer changed this order on Uber Eats. The Clover ticket was NOT changed — check the items with the platform.' });
    await repo.updateOrder(stored.id, { channelError: 'The customer changed this order on Uber Eats — check the new items (the Clover ticket was not changed).' });
    await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'order', action: 'customer_order_edit', status: 'failed', channel: 'uber_eats', brandName: stored.brandName, locationCode: stored.locationCode, orderId: stored.id,
      summary: `The customer changed Uber Eats order #${stored.displayId || orderId.slice(0, 8)} — check the new items; the Clover ticket was not changed` });
    return { result: 'customer edit flagged for the kitchen', orderId: stored.id };
  }
  if (UBER_FULFILLMENT_ISSUE_RESOLVED.test(event)) {
    // After "Out of stock" from the kitchen: the customer removed the item, took a change, or cancelled. Food Hub reads
    // the order again; a cancellation is applied, otherwise the new items are kept and the kitchen is told to check.
    const repo = getRepo();
    const stored = orderId ? await repo.findOrder('uber_eats', orderId) : null;
    if (!stored) return kept(body, 'Uber fulfillment issue answer for an order Food Hub does not have', orderId || null);
    const details = await readUberOrderChange(stored, body.resource_href, body.meta?.user_id);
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
    const before = storeId ? await repo.findStore('uber_eats', storeId) : null;
    const off = event === 'store.deprovisioned';
    if (!before) return provisionReview(null, 'Uber sent a store provisioning event without a current Food Hub mapping.');
    // A signed provider reconnection can clear a provider-only alert. A saved owner disconnect requires a new pending activation.
    if (!off && !activationAfterDisconnect(pendingActivationTime(before), before.meta.uberDisconnectedAt)) {
      return provisionReview(before, 'Uber sent a provisioning event after a saved disconnect. Check current routing in Stores → Mapping.');
    }

    const key = off ? null : automaticProvisioningKey(before);
    let owner: string | null = null;
    const claimed = 'An automatic webhook enable is already reserved for this Uber activation. Check current routing in Stores → Mapping.';
    if (!await currentProvisioningClaim(repo, key, null)) return provisionReview(before, claimed);

    // Read what Uber reports. A pending, explicitly requested activation can finish switching the webhooks on.
    let pos = off ? null : await fetchUberPosData(storeId);
    const current = await currentUberLink(repo, before);
    const changed = 'The Food Hub link or activation changed while handling a provisioning event. Review current Uber routing in Stores → Mapping.';
    if (!current) return provisionReview(before, changed);
    let providerAccepted: boolean | undefined;
    if (key && pos?.ok && pos.state?.integrationEnabled === false && canFinishProvisioning(current)) {
      owner = crypto.randomUUID();
      if (!await repo.claimKv(key, owner)) return provisionReview(before, claimed);
      let mayHaveSent = false;
      const enabled = await enableUberIntegration(storeId, async () => {
        if (!await currentProvisioningClaim(repo, key, owner)) return false;
        const allowed = await currentUberLink(repo, before);
        if (!allowed || !canFinishProvisioning(allowed)) return false;
        mayHaveSent = true;
        return true;
      });
      // The only releaser is this claimant. After any permitted send, retain the generation for operator review.
      if (!mayHaveSent && await currentProvisioningClaim(repo, key, owner)) await repo.releaseKv(key);
      if (!enabled.ok) return provisionReview(before, 'Uber webhook enable was not confirmed. Check current routing in Stores → Mapping.');
      providerAccepted = true;
      if (!await currentUberLink(repo, before)) return provisionReview(before, changed, providerAccepted);
      pos = await fetchUberPosData(storeId);
      if (!pos.ok || pos.state?.integrationEnabled !== true) {
        return provisionReview(before, 'Uber accepted the enable request. Check webhook status in Stores → Mapping.', providerAccepted);
      }
    }

    const state = pos?.ok ? pos.state : undefined;
    const refreshRequested = body.perform_refresh_menu === true;
    const saved = await saveProvisioning(repo, before, off, state, refreshRequested, { key, owner });
    if (!saved) return provisionReview(before, changed, providerAccepted);

    const routingConfirmed = state?.orderManager === 'foodhub' && state.integrationEnabled === true;
    const where = `${saved.brandName} · ${saved.locationCode}`;
    const routing = state?.orderManager === 'other' ? 'another integration receives its orders'
      : state?.orderManager === 'pending' ? 'the order manager change is pending'
        : 'Uber has not confirmed that Food Hub receives its orders';
    await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'store_status', action: off ? 'platform_deprovisioned' : 'platform_provisioned',
      status: off ? 'failed' : routingConfirmed ? 'success' : 'info', channel: 'uber_eats',
      brandName: saved.brandName, locationCode: saved.locationCode, storeId: saved.id,
      summary: off ? `Uber Eats disconnected ${where} from Food Hub. Reconnect it under Stores.`
        : `Uber Eats provisioning recorded for ${where}: ${routingConfirmed ? 'Food Hub is the order manager and order webhooks are enabled' : routing}.${refreshRequested ? ' Uber asks for the menu: Menus → All Uber stores.' : ''}` });
    return { result: off ? 'store disconnected' : routingConfirmed ? 'store connected' : 'store provisioning recorded; routing unconfirmed' };
  }
  if (event === 'store.status.changed') {
    const repo = getRepo();
    const store = await repo.findStore('uber_eats', uberEventResource(body));
    if (!store) return { result: 'store not mapped — ignored' };
    const online = String(body.meta?.status || '').toUpperCase() === 'ONLINE';
    const platformStatus: PlatformStatus = { state: online ? 'online' : 'paused', detail: online ? undefined : String(body.meta?.status || 'Changed on Uber Eats'), until: null, checkedAt: nowIso(), source: 'webhook' };
    const saveStatus = (current: ChannelStore) => repo.updateStore(current.id, {
      online, lastStatusSource: 'uber_eats:webhook', meta: { ...current.meta, platformStatus },
    }, current);
    let saved = await saveStatus(store);
    if (!saved) {
      // Keep independent metadata edits. A different link or availability warrants a new observation.
      const current = await currentUberLink(repo, store);
      if (current && current.online === store.online && current.pausedUntil === store.pausedUntil
        && current.lastStatusSource === store.lastStatusSource
        && isDeepStrictEqual(current.meta.platformStatus, store.meta.platformStatus)) saved = await saveStatus(current);
    }
    if (!saved) return { result: 'store status not applied; mapping or availability changed' };
    if (store.online !== online) {
      await logActivity({ actor: 'Uber Eats', source: 'platform', kind: 'store_status', action: online ? 'platform_online' : 'platform_paused', status: online ? 'success' : 'info',
        channel: 'uber_eats', brandName: saved.brandName, locationCode: saved.locationCode, storeId: saved.id, summary: `${saved.brandName} · ${saved.locationCode} on Uber Eats is now ${online ? 'online' : 'paused'}` });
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
  return (await runInboxEntry(id))?.status === 'done';
}

type UberMissedCoverage =
  | { mode: 'disabled' | 'via_clover' }
  | {
    mode: 'direct';
    mappedStores: number;
    /** Mappings with local Food Hub order-manager evidence at selection time, before per-store revalidation. */
    locallyEligibleStores: number;
    /** Complete created-orders list reads, including empty lists, regardless of later order handling. */
    successfulCreatedOrdersReads: number;
  };

export interface UberMissedReport {
  recovered: number;
  /** Existing interrupted poll receipts found again with no confirmed Clover outcome. */
  interruptedIntakes?: number;
  cancelled?: number;
  error?: string;
  /** Older reports and runs interrupted by an unexpected error may omit coverage. */
  coverage?: UberMissedCoverage;
}

/**
 * Missed-order check (every sync): orders still waiting for an accept on Uber (created-orders) that never reached Food
 * Hub by webhook are fetched and run through the normal pipeline (Clover first, accept only after). Only for stores
 * where Uber confirmed Food Hub is the order manager (meta.uberPos.orderManager = 'foodhub') and only while Uber Eats
 * is live and direct — Clover and other integrations already take their own orders. The webhook gets a 60-second head
 * start, and orders past Uber's 11.5-minute window are left alone (Uber cancels them).
 */
export async function recoverMissedUberOrders(now = Date.now()): Promise<UberMissedReport> {
  if (!uberEatsAdapter.readiness().canSend) {
    return { recovered: 0, coverage: { mode: isViaClover('uber_eats') ? 'via_clover' : 'disabled' } };
  }
  const repo = getRepo();
  const mapped = await repo.listStores('uber_eats');
  const stores = mapped.filter((s) => uberPosForStore(s)?.orderManager === 'foodhub');
  // No new intake via Uber in Clover mode; a previously imported direct order may still need cancellation reconciliation.
  const viaClover = isViaClover('uber_eats');
  const intakeStores = viaClover ? [] : stores;
  let successfulCreatedOrdersReads = 0;
  let recovered = 0;
  const interruptedIntakes = new Set<string>();
  let error: string | undefined;
  intake: for (const s of intakeStores) {
    const route = recoveryRoute(s);
    const currentStore = () => currentRecoveryStore(repo, s);
    let waiting: Array<{ id: string; placedAt: string | null }>;
    try {
      if (!await currentStore()) continue;
      const listing = await listUberCreatedOrders(s.channelStoreId);
      waiting = listing.orders;
      if (listing.complete) successfulCreatedOrdersReads++;
      else error = 'Uber created-orders response is incomplete';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      if (/token refused/i.test(error)) break; // scope not granted: the same for every store
      continue;
    }
    for (const o of waiting) {
      const age = o.placedAt ? now - Date.parse(o.placedAt) : null;
      if (age !== null && (age < 60_000 || age > 11.5 * 60_000)) continue;
      let outcome: HandlerOutcome;
      try {
        const existing = await repo.findOrder('uber_eats', o.id).catch(() => {
          throw new Error('Could not read a saved Uber order during recovery');
        });
        if (existing) {
          if (await reviewInterruptedIntake(repo, existing, route, s, currentStore, now)) interruptedIntakes.add(existing.id);
          continue;
        }
        outcome = await handleUberEvent(
          { event_type: 'orders.notification', meta: { resource_id: o.id, user_id: s.channelStoreId, status: 'pos' }, resource_href: `${uberApiBase()}/v2/eats/order/${encodeURIComponent(o.id)}` },
          { orderId: o.id, storeId: s.channelStoreId, route, currentStore },
        );
      } catch (e) {
        if (e instanceof UberPollRouteChangedError) continue intake;
        error = e instanceof Error ? e.message : String(e);
        if (/token refused/i.test(error)) break intake; // the order-details token is shared by every store
        continue;
      }
      if (!outcome.orderId) continue;
      recovered++;
      await logActivity({ actor: 'TAKATAK automation', source: 'automation', kind: 'order', action: 'uber_order_recovered', status: 'info', channel: 'uber_eats', brandName: s.brandName, locationCode: s.locationCode, orderId: outcome.orderId,
        summary: `Uber Eats order ${o.id.slice(0, 8)} for ${s.brandName} · ${s.locationCode} found on Uber — ${outcome.result}` });
    }
  }
  const cancelled = await recoverMissedUberCancellations(now, stores).catch(() => 0);
  return {
    recovered,
    ...(interruptedIntakes.size ? { interruptedIntakes: interruptedIntakes.size } : {}),
    ...(cancelled ? { cancelled } : {}),
    ...(error ? { error } : {}),
    coverage: viaClover ? { mode: 'via_clover' } : {
      mode: 'direct',
      mappedStores: mapped.length,
      locallyEligibleStores: stores.length,
      successfulCreatedOrdersReads,
    },
  };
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
  if (!stores.length) return 0;
  const open = await repo.listOrders({
    channel: 'uber_eats',
    channelStoreIds: stores.map((store) => store.channelStoreId),
    directOnly: true,
    statuses: ['new', 'accepted', 'ready'],
    since: new Date(now - 3 * 3600_000).toISOString(),
    limit: 500,
  });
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
