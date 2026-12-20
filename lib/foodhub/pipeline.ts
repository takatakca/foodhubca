// The order pipeline: every channel's webhook ends here.
//   receive → dedupe → map to store/brand → inject into Clover → print in kitchen → auto-accept → log
// Every step is timestamped on the order (timeline) for the status-transitions report and analytics.
import crypto from 'node:crypto';
import { isDirectSkip, SKIP_CLOVER_INTAKE_HOLD, SKIP_LEGACY_ROUTE, SkipOrderRouteChanged, verifiedSkipStore } from './skip-order-receipt';
import { logActivity, type Actor } from './activity';
import { getAdapter } from './adapters';
import { hasUberFinished, readUberOrderRoute, verifyUberOrderRoute, UBER_PRINT_ROUTE_HOLD, UBER_ROUTE_HOLD, UberOrderRouteHold, type UberOrderRoute } from './adapters/uber-order-route';
import { CHANNEL_LABELS, nowIso } from './config';
import { allCloverMerchants, cloverAutoPrintEnabled, cloverBaseUrl, cloverExpected, cloverInjectionEnabled, cloverToken, defaultCloverMerchant, injectOrder, type InjectResult } from './pos/clover';
import { CLOVER_REPRINT_KITCHEN_CHANGED, cloverKitchenChanged, cloverOrderTypeForOrder, cloverTotalGap, describeMappingWarnings, findCloverOrderByTitle, mapOrderLines, platformFoodCents, printKitchenTicket } from './pos/clover-order';
import { isStoredCloverOperatorTest } from './pos/clover-test-markers';
import { cloverRetryDelaysS, maybeInClover, noteLastOrder, patchCloverRetry, scheduleCloverRetry } from './order-retry';
import { settleInClover } from './clover-settle';
import { mevOnOrderChange } from './mev/hooks';
import { closeCancelledCloverOrder } from './pos/clover-books';
import { doorDashMerchantCancelEnabled } from './adapters/doordash';
import { relayActions } from './adapters/relay';
import { reportSkipMissingItems } from './adapters/skip';
import { isViaClover } from './adapters/via-clover';
import { adjustDoorDashOrder, adjustmentFromMissing, doorDashAdjustEnabled } from './doordash/orders';
import { adjustUberOrderPrice, isUberMerchantDelivery, reportUberOutOfItems, setUberRestaurantDeliveryStatus, type UberAdjustReason } from './adapters/uber-api';
import { applyCourierUpdate, pendingKey, readPending } from './courier';
import { getBrandMenu } from './menu/shared';
import { prepFor } from './prep';
import { isWaitingScheduled, scheduledInfo } from './scheduling';
import { DOORDASH_PRINT_ROUTE_HOLD, DoorDashRouteHold, storedDoorDashRouteMatches, verifiedDoorDashStore, type DoorDashOrderRoute } from './doordash/order-receipt';
import { getRepo } from './repo';
import { blockedOptionAMapping, optionARoute } from './screen-kitchen';
import { assertCaptureBinding, CAPTURE_RECEIPT_HOLD, CAPTURE_RECEIPT_PENDING, captureBinding, captureBindingHold, holdCapturedOrder, isCaptureReceiptHold, isScreenCapture, ScreenCaptureBindingHold, withCaptureBinding } from './screen-capture-binding';
import { localTimeLabel } from './time';
import { isSkipHandoffAction } from './skip-handoff';
import { getSkipCancellationReceipt } from './skip-cancel-receipt';
import { applyRecordedSkipBackup, applySkipCancellation } from './webhooks/skip';
import { CANCEL_REASON_LABELS, type CancelReason, type ChannelAdapter, type ChannelKey, type ChannelResult, type ChannelStore, type NormalizedOrder, type OrderStatus, type OrderTimeline, type SkipOrderRoute, type StoredOrder } from './types';

export interface PipelineOutcome {
  order: StoredOrder;
  duplicate: boolean;
  /** Already stored, but its processing had stopped before Clover got it: finished by this delivery. */
  resumed?: boolean;
  pos?: { ok: boolean; posOrderId?: string; error?: string; skipped?: boolean };
  accept?: ChannelResult;
}

/** One line for the webhook inbox: what became of an incoming order. */
export function pipelineOutcomeText(out: PipelineOutcome): string {
  if (out.duplicate) return 'duplicate (already received)';
  if (out.order.status === 'cancelled') return out.order.timeline?.posClosedAt ? 'order cancelled, Clover cancellation recorded' : 'order cancelled';
  const clover = out.pos?.ok ? ', in Clover' : out.pos?.error ? `, Clover: ${out.pos.error}` : '';
  return `${out.resumed ? 'order resumed (its processing had stopped before Clover)' : 'order received'}${clover}`;
}

async function patchTimeline(order: StoredOrder, patch: OrderTimeline, extra: Partial<StoredOrder> = {}): Promise<StoredOrder> {
  // Merged against the order as stored now (concurrency-safe), never against our possibly stale copy.
  return (await getRepo().patchOrder(order.id, patch, extra)) ?? { ...order, ...extra, timeline: { ...(order.timeline ?? {}), ...patch } };
}

function finishedOnUber(order: StoredOrder) {
  return order.channel === 'uber_eats' && !order.viaPos && !order.viaHub && hasUberFinished(order.externalOrderId);
}

async function autoPrint(order: StoredOrder, merchantId?: string | null): Promise<StoredOrder> {
  if (!order.posOrderId || !cloverAutoPrintEnabled()) return order;
  // Scheduled orders print at their fire time (see scheduling.ts), not when they arrive.
  if (isWaitingScheduled(order) || await finishedOnUber(order)) return order;
  const hold = await printRouteHold(order);
  const p = hold
    ? { ok: false, message: hold, printEventId: undefined }
    : await printKitchenTicket(order.posOrderId, order.timeline?.posMerchantId ?? merchantId, order.locationCode);
  await getRepo().addEvent(order.id, p.ok ? 'printed' : 'print_failed', { message: p.message, printEventId: p.printEventId });
  // printError is what the board/alerts key on ("Ticket not printed" + Reprint); a successful print clears it.
  return patchTimeline(order, p.ok ? { printedAt: nowIso(), printError: undefined } : { printError: p.message });
}

/**
 * A bound Uber order still has its original store, kitchen and Clover register: the mapping can change while Clover
 * creates or prints the order. Returns the reason to hold, or null.
 */
async function uberRouteHold(order: StoredOrder): Promise<string | null> {
  const route = await savedUberDestination(order);
  if (!route) return null;
  try {
    await verifyUberOrderRoute(route, order.externalOrderId, order.channelStoreId, await getRepo().findStore(order.channel, order.channelStoreId), { allowFinished: true });
    return null;
  } catch (error) {
    if (error instanceof UberOrderRouteHold) return error.message;
    throw error;
  }
}

/** A kitchen ticket prints only at the destination the DoorDash or Uber order was bound to on arrival. */
async function printRouteHold(order: StoredOrder): Promise<string | null> {
  const captureHold = await captureBindingHold(order);
  if (captureHold) return captureHold.posError ?? new ScreenCaptureBindingHold().message;
  if (!(await storedDoorDashRouteMatches(order))) return DOORDASH_PRINT_ROUTE_HOLD;
  return (await uberRouteHold(order)) ? UBER_PRINT_ROUTE_HOLD : null;
}

/** Where an order's platform actions go: the platform's own API, or the relay callback for orders that came through it. */
function actionsFor(order: { channel: ChannelKey; viaHub?: 'relay' | 'screen' }): Pick<ChannelAdapter, 'acceptOrder' | 'denyOrder' | 'markReady' | 'cancelOrder'> {
  if (order.viaHub === 'screen') return screenActions(order.channel);
  return order.viaHub === 'relay' ? relayActions : getAdapter(order.channel);
}

function isDirectSkipOrder(order: Pick<NormalizedOrder, 'channel' | 'viaHub' | 'viaPos'>): boolean {
  return order.channel === 'skip' && !order.viaHub && !order.viaPos && !isViaClover('skip');
}

async function recordedSkipNotice(order: NormalizedOrder & { locationCode?: string }) {
  if (order.channel !== 'skip' || order.viaHub || order.viaPos) return null;
  const receipt = await getSkipCancellationReceipt(order.externalOrderId);
  const result = receipt
    ? await applySkipCancellation(order.externalOrderId, receipt, order)
    : await applyRecordedSkipBackup(order);
  if (!result) return null;
  if (!result.order || (result.outcome !== 'cancelled' && result.outcome !== 'backed_up')) {
    throw new Error('The saved Skip notice could not be applied to this order source and store.');
  }
  return { order: result.order, isNew: result.isNew };
}

function holdReason(order: StoredOrder) {
  return order.status === 'cancelled'
    ? 'Cancelled by the platform before processing.'
    : 'Skip reported fallback routing. Check the Skip tablet, register and kitchen ticket.';
}

function canRecordAcceptance(current: StoredOrder) {
  return current.status === 'new' && !current.timeline?.skipBackupReported;
}

async function orderOnHold(order: StoredOrder): Promise<StoredOrder | null> {
  const recorded = await recordedSkipNotice(order);
  if (recorded) return recorded.order;
  const current = await getRepo().getOrder(order.id);
  return current?.status === 'cancelled' ? current : null;
}

function heldBeforeClover(order: StoredOrder) {
  return { ok: false as const, skipped: true, error: holdReason(order) };
}

// A stored route can be unchanged and still be wrong. Protect both direct orders and
// manual screen entries from legacy destinations. Automatic readers have a pinned binding.
async function approvedRouteHold(order: StoredOrder, store: ChannelStore | null): Promise<string | null> {
  if (order.channel !== 'uber_eats' || order.viaPos || isScreenCapture(order)) return null;
  const approved = optionARoute({ channel: order.channel, channelStoreId: order.channelStoreId, brandName: order.brandName ?? '' });
  if (!approved) return null;
  const reason = 'Verify the approved Uber kitchen and dedicated Clover register before dispatch.';
  if (!store || store.channel !== order.channel || store.channelStoreId !== order.channelStoreId
    || store.brandName !== order.brandName || store.locationCode !== order.locationCode) return reason;
  const inventory = await getRepo().listStores();
  const latest = inventory.find(row => row.id === store.id);
  if (!latest || latest.channel !== store.channel || latest.channelStoreId !== store.channelStoreId
    || latest.locationCode !== store.locationCode || latest.brandName !== store.brandName
    || latest.cloverMerchantId !== store.cloverMerchantId || blockedOptionAMapping(latest, inventory, latest.id)) return reason;
  return null;
}

async function unmappedCloverHold(order: StoredOrder, store: ChannelStore | null): Promise<string | null> {
  const blocked = await approvedRouteHold(order, store);
  if (blocked) return blocked;
  if (store) return null;
  const merchantCount = (await allCloverMerchants()).length;
  let reason: string;
  if (merchantCount > 1) {
    reason = 'there are several Clover registers';
  } else if (merchantCount === 1 && cloverInjectionEnabled() && !order.locationCode) {
    const kitchens = new Set((await getRepo().listStores()).map((mapping) => mapping.locationCode).filter(Boolean));
    if (kitchens.size < 2) return null;
    reason = 'its kitchen is unknown among several mapped kitchens';
  } else {
    return null;
  }
  return `Store ${order.channelStoreId || '(no id)'} is not mapped in Food Hub and ${reason} — map it under Stores → Mapping, then use "Send to Clover".`;
}

/**
 * Orders entered by hand from a platform screen: the platform knows nothing of Food Hub for them, so every action stays
 * in Food Hub and Clover. Accept / ready / cancel are done by the staff inside the platform's own screen.
 */
export function screenActions(channel: ChannelKey): Pick<ChannelAdapter, 'acceptOrder' | 'denyOrder' | 'markReady' | 'cancelOrder'> {
  const label = CHANNEL_LABELS[channel];
  const done = (fr: string, en: string): ChannelResult => ({ channel, ok: true, status: 'skipped', message: `${en} · ${fr}` });
  return {
    acceptOrder: async () => done(`Entrée à la main depuis l’écran ${label} : rien n’est envoyé à ${label}.`, `Entered by hand from the ${label} screen: nothing is sent to ${label}.`),
    markReady: async () => done(`Marquée prête dans Food Hub ; faites-le aussi dans l’écran ${label}.`, `Marked ready in Food Hub; do it in the ${label} screen too.`),
    denyOrder: async () => done(`Annulée dans Food Hub ; annulez-la aussi dans l’écran ${label}.`, `Cancelled in Food Hub; cancel it in the ${label} screen too.`),
    cancelOrder: async () => done(`Annulée dans Food Hub ; annulez-la aussi dans l’écran ${label}.`, `Cancelled in Food Hub; cancel it in the ${label} screen too.`),
  };
}

/**
 * opts.holdClover: the source knows the order must not reach any register yet (a Too Good To Go e-mail whose store
 * name is not mapped): it is stored and shown on the Command Center, never sent to Clover, never printed, never
 * accepted automatically — the reason is kept as its POS error until the store is mapped (or a person sends it).
 */
export async function processIncomingOrder(n: NormalizedOrder, opts: { holdClover?: string; skipRoute?: SkipOrderRoute | null; resumeHeld?: boolean; doorDashRoute?: DoorDashOrderRoute; uberOrderRoute?: UberOrderRoute } = {}): Promise<PipelineOutcome> {
  return withCaptureBinding(n, () => processIncomingOrderBound(n, opts));
}

async function processIncomingOrderBound(n: NormalizedOrder, opts: Parameters<typeof processIncomingOrder>[1] = {}): Promise<PipelineOutcome> {
  const repo = getRepo();
  const captured = captureBinding(n);
  const route = opts.uberOrderRoute ?? await savedUberDestination(n);
  let store = opts.doorDashRoute ? await verifiedDoorDashStore(n, opts.doorDashRoute) : n.channelStoreId ? await repo.findStore(n.channel, n.channelStoreId) : null;
  if (route) store = await verifyUberOrderRoute(route, n.externalOrderId, n.channelStoreId, store);
  if (opts.skipRoute !== undefined) {
    // An older ticket already has its own kitchen. A signed cancellation or fallback can safely close that ticket
    // even when the original intake had no register binding. Never create a new ticket from the new mapping here.
    const previous = await repo.findOrder('skip', n.externalOrderId);
    if (previous && previous.channelStoreId === n.channelStoreId) {
      const notice = await recordedSkipNotice(previous);
      if (notice) return { order: notice.order, duplicate: true, pos: heldBeforeClover(notice.order) };
    }
    store = await verifiedSkipStore(store, opts.skipRoute);
  }
  const brandName = captured?.brandName ?? (store?.brandName || n.brandName);

  // Link every line and option to the Clover inventory through the brand's master menu (or the menu it shares):
  // by id, then by name, else a free-text line with a visible warning (pos/clover-order.ts). Clover item ids belong to
  // one merchant: a menu imported from another merchant than this store's is sent as free text (Clover would refuse
  // foreign ids). Orders Clover itself received ("via Clover") already carry their Clover ids.
  if (!n.viaPos && cloverExpected()) {
    const menu = brandName ? await getBrandMenu(brandName, undefined, { allDishes: true }) : null;
    const targetMerchant = captured?.merchantId ?? (store?.cloverMerchantId || process.env.CLOVER_MERCHANT_ID);
    const foreign = Boolean(menu?.posMerchantId && targetMerchant && menu.posMerchantId !== targetMerchant);
    const mapped = mapOrderLines(n.lines, menu, { foreign });
    n.lines = mapped.lines;
    n.mappingWarnings = mapped.warnings.length ? mapped.warnings : undefined;
  }

  const seed = { ...n, brandName, locationCode: captured?.locationCode ?? store?.locationCode, doorDashOrderRoute: opts.doorDashRoute, ...(opts.skipRoute !== undefined && { timeline: { skipOrderRoute: opts.skipRoute } }) };
  const noticeOnArrival = await recordedSkipNotice(seed);
  if (noticeOnArrival) {
    if (noticeOnArrival.isNew) await noteLastOrder(n.channel, noticeOnArrival.order.createdAt);
    return { order: noticeOnArrival.order, duplicate: !noticeOnArrival.isNew, pos: heldBeforeClover(noticeOnArrival.order) };
  }
  // Menu resolution can take time. Use the original kitchen for storage, and check it again before Clover.
  if (route) await verifyUberOrderRoute(route, n.externalOrderId, n.channelStoreId, await repo.findStore(n.channel, n.channelStoreId));
  const { order, isNew } = await repo.insertOrderIfNew(seed);
  if (!isNew) {
    // Stored, but the server stopped before Clover was even tried: this later delivery (inbox recovery, a platform
    // re-delivery, a Replay) finishes the job instead of answering "duplicate" and leaving the kitchen without it.
    if (opts.doorDashRoute && (order.viaHub || order.viaPos || order.channelStoreId !== n.channelStoreId || order.locationCode !== store?.locationCode
      || order.brandName !== store?.brandName || (order.timeline?.posMerchantId && order.timeline.posMerchantId !== store?.cloverMerchantId))) throw new DoorDashRouteHold();
    const restoredRoute = route && order.status === 'new' && !order.posOrderId && order.posError?.endsWith(UBER_ROUTE_HOLD);
    if (restoredRoute || neverSentToClover(order, Date.now(), opts.resumeHeld)) {
      if (opts.doorDashRoute && !order.doorDashOrderRoute) throw new DoorDashRouteHold();
      if (opts.skipRoute !== undefined && (!isDirectSkip(order) || order.timeline?.skipOrderRoute === undefined)) throw new SkipOrderRouteChanged();
      return resumeUnsentOrder(order);
    }
    await repo.addEvent(order.id, 'duplicate_delivery', { note: 'Webhook delivered again; ignored.' });
    return { order, duplicate: true };
  }
  await noteLastOrder(n.channel, order.createdAt);

  await repo.addEvent(order.id, 'received', { channel: n.channel, marketplace: n.marketplace, total: n.total, lines: n.lines.length });
  if (!store) {
    await repo.addEvent(order.id, 'unmapped_store', { channelStoreId: n.channelStoreId, hint: 'Map this store in Food Hub → Stores so orders route to the right brand, location and Clover merchant.' });
  }
  if (n.mappingWarnings?.length) {
    const said = describeMappingWarnings(n.mappingWarnings);
    await repo.addEvent(order.id, 'mapping_warning', { message: said.map((w) => w.en).join(' '), messageFr: said.map((w) => w.fr).join(' '), warnings: n.mappingWarnings });
  }

  // A cancellation that arrived before the order was stored: do not cook it, do not put it in Clover, do not accept it.
  const pending = await readPending(n.channel, n.externalOrderId);
  const ownStatus = pending?.status?.detail.source === 'skip_direct' && (n.viaHub || n.viaPos) ? undefined : pending?.status;
  if (pending && ownStatus === pending.status) await repo.setKv(pendingKey(n.channel, n.externalOrderId), { ...pending, consumedAt: nowIso() }).catch(() => undefined);
  if (ownStatus && /cancel|fail/i.test(ownStatus.platformState)) {
    const why = String(ownStatus.detail.reason ?? ownStatus.detail.event ?? 'Cancelled on the platform');
    const cancelled = await patchTimeline(order, { cancelledAt: nowIso(), cancelledBy: /customer|eater/i.test(why) ? 'customer' : 'platform', cancelStage: 'before_accept', cancelReason: why }, { status: 'cancelled' });
    await repo.addEvent(order.id, 'platform_status', { state: ownStatus.platformState, ...ownStatus.detail, at: ownStatus.at, note: 'Arrived before the order itself; applied on arrival — nothing sent to Clover or the platform.' });
    await logActivity({ actor: CHANNEL_LABELS[n.channel], source: 'platform', kind: 'order', action: 'platform_cancel', status: 'info', channel: n.channel, brandName, locationCode: store?.locationCode, orderId: order.id,
      summary: `${CHANNEL_LABELS[n.channel]} cancelled #${order.displayId || order.externalOrderId.slice(0, 8)} before it was processed — ${why}` });
    return { order: cancelled, duplicate: false, pos: { ok: false, skipped: true, error: 'Cancelled by the platform before processing.' } };
  }

  // 0) Prep time (normal / busy), scheduled orders, courier details sent with the order
  const prep = await prepFor(store?.locationCode);
  const scheduled = scheduledInfo(n, prep.minutes);
  let current: StoredOrder = await patchTimeline(order, {
    readyTarget: scheduled?.scheduledFor ?? new Date(Date.now() + prep.minutes * 60_000).toISOString(),
    ...(scheduled ?? {}),
    ...(n.courier?.status ? { courier: { ...n.courier, status: n.courier.status, updatedAt: nowIso(), source: n.channel } } : {}),
  });
  if (scheduled) await repo.addEvent(order.id, 'scheduled', { message: `Scheduled for ${localTimeLabel(scheduled.scheduledFor, { date: true })} — kitchen ticket at ${localTimeLabel(scheduled.fireAt)}` });

  // A platform cancel can land between the insert and this point: never cook, inject or accept a cancelled order.
  const beforeSend = await orderOnHold(current);
  if (beforeSend) return { order: beforeSend, duplicate: false, pos: heldBeforeClover(beforeSend) };

  // 1) POS injection (+ order type, payment record, kitchen ticket).
  // One register may serve several kitchens. Hold an order whose route cannot be determined until it has a mapping.
  const routingHold = opts.holdClover ? null : await unmappedCloverHold(current, store);
  // The first POST and retries share a single claim through receipt persistence. A manual retry
  // can start from the dashboard while the original delivery is still resolving its menu.
  const needsClaim = !opts.holdClover && !routingHold && !n.viaPos && cloverInjectionEnabled();
  const claim = needsClaim ? await claimCloverSending(order.id) : null;
  if (needsClaim && !claim) {
    const error = 'Clover send ownership could not be confirmed. Check the register before retrying.';
    await repo.addEvent(order.id, 'needs_attention', { reason: error });
    return { order: (await repo.getOrder(order.id)) ?? current, duplicate: false, pos: { ok: false, error } };
  }
  let pos: InjectResult;
  try {
    if (claim) {
      const fresh = await repo.getOrder(order.id);
      if (!fresh) throw new Error('Order missing before Clover dispatch');
      if (fresh.posOrderId || fresh.status !== 'new' || fresh.posError || fresh.timeline?.posRetry) {
        return { order: fresh, duplicate: false, pos: fresh.posOrderId
          ? { ok: true, posOrderId: fresh.posOrderId }
          : { ok: false, error: fresh.posError || 'Order changed before Clover dispatch. Review its status.' } };
      }
    }
    pos = opts.holdClover
      ? { ok: false, skipped: true, error: opts.holdClover }
      : routingHold
      ? { ok: false, skipped: false, error: routingHold }
      : await dispatchWithClaim(current, store, route, claim).catch(async (err) => {
        if (err instanceof ScreenCaptureBindingHold) return { ok: false as const, error: err.message, mappingChanged: true };
        // A remap during Clover setup can leave the correct local order inserted before its first register write.
        // Keep it resumable on an immediate replay once the original destination is restored.
        if (err instanceof UberOrderRouteHold) await repo.updateOrder(order.id, { posError: err.message });
        throw err;
      });
    if (pos.ok) {
      current = await recordCloverSuccess(current, store, pos);
    } else {
      if (isScreenCapture(current)) {
        current = await holdCapturedOrder(current, pos.error, { uncertain: pos.uncertain, failure: !pos.mappingChanged });
        if (isCaptureReceiptHold(current.posError) || current.posOrderId) pos = { ...pos, error: current.posError ?? pos.error, mappingChanged: true, uncertain: maybeInClover(current) || pos.uncertain };
      } else current = (await repo.updateOrder(order.id, { posError: pos.error })) ?? current;
      await repo.addEvent(order.id, pos.skipped ? 'pos_skipped' : 'pos_failed', { error: pos.error, ...(pos.uncertain ? { uncertain: true } : {}) });
    }
  } finally {
    if (claim) await releaseCloverSending(order.id, claim);
  }
  const confirmedId = isScreenCapture(current) ? current.posOrderId : pos.ok ? pos.posOrderId : undefined;
  const posOutcome = pos.ok ? (confirmedId ? { ok: true, posOrderId: confirmedId } : { ok: false, error: current.posError })
    : { ok: false, error: pos.error, skipped: pos.skipped };
  if (current.status === 'cancelled') return { order: current, duplicate: false, pos: posOutcome };

  // 3) Auto-accept — never accept an order the kitchen did not receive, nor one from a store nobody mapped
  // (wrong brand, wrong location or wrong kitchen are all possible): a person decides.
  if (!store) await repo.addEvent(order.id, 'needs_attention', { reason: `Not accepted automatically: store ${n.channelStoreId || '(no id)'} is not mapped in Food Hub. Check the brand and kitchen, then accept or reject.` });
  else if (opts.holdClover) await repo.addEvent(order.id, 'needs_attention', { reason: `Not sent to Clover, not accepted automatically: ${opts.holdClover}` });
  // JET's success means it can stop its tablet backup because the POS has the order.
  const skipNeedsReceipt = store?.autoAccept && isDirectSkipOrder(n) && !opts.holdClover;
  const posBlocksAccept = !pos.ok && (!pos.skipped || skipNeedsReceipt);
  let accept: ChannelResult | undefined;
  // Entered by hand from a platform screen: already accepted on that screen, so it is accepted (and paid in Clover) as
  // soon as Clover has it — never before (posBlocksAccept), and only for a mapped store.
  const acceptNow = Boolean(store) && (store?.autoAccept || n.viaHub === 'screen');
  if (acceptNow && !posBlocksAccept && !opts.holdClover) {
    if (opts.doorDashRoute && !(await verifiedDoorDashStore(current, opts.doorDashRoute)).autoAccept) return { order: current, duplicate: false, pos: posOutcome };
    const r = await autoAcceptAfterClover(current, pos.ok ? confirmedId : undefined);
    current = r.order;
    accept = r.accept;
  } else if (posBlocksAccept) {
    if (n.channel === 'skip' && !n.viaHub && !n.viaPos) {
      const beforeFallback = await orderOnHold(current);
      if (beforeFallback) return { order: beforeFallback, duplicate: false, pos: posOutcome };
      // Ask JET for fallback within the five-minute window and keep the result of that request.
      const fallback = await getAdapter('skip').denyOrder(current, 'Food Hub could not confirm the Clover order');
      const tag = `Skip #${order.displayId || order.externalOrderId.slice(0, 8)}`;
      if (fallback.ok && fallback.status === 'done') {
        await repo.addEvent(order.id, 'routed_to_skip_tablet', { status: fallback.status, message: fallback.message });
        current = (await orderOnHold(current)) ?? (await repo.patchOrder(order.id, { skipHandoffRequest: 'acknowledged' }, { status: 'failed', channelError: 'Food Hub could not confirm the Clover order — Skip acknowledged the tablet fallback request.' }, (latest) => latest.status === 'new')) ?? await repo.getOrder(order.id) ?? current;
        await logActivity({ actor: 'TAKATAK automation', source: 'automation', kind: 'order', action: 'skip_tablet_fallback', status: 'info', channel: 'skip', brandName, locationCode: store?.locationCode, orderId: order.id,
          summary: `${tag}: Skip acknowledged the tablet fallback request (Food Hub could not confirm the Clover order)` });
      } else {
        // The request may be blocked, queued or have an unknown outcome after a transport error.
        // The order stays "new" with Accept / Send to Skip tablet available so the operator can retry.
        await repo.addEvent(order.id, 'routed_to_skip_tablet_failed', { status: fallback.status, message: fallback.message });
        current = (await repo.patchOrder(order.id, { skipHandoffRequest: 'unconfirmed' }, { channelError: `Skip tablet fallback request unconfirmed: ${fallback.message}` }, (latest) => latest.status === 'new')) ?? await repo.getOrder(order.id) ?? current;
        await logActivity({ actor: 'TAKATAK automation', source: 'automation', kind: 'order', action: 'skip_tablet_fallback', status: 'failed', channel: 'skip', brandName, locationCode: store?.locationCode, orderId: order.id,
          summary: `${tag}: Clover receipt and the Skip fallback request are unconfirmed (${fallback.message}). Check the register and the Skip tablet before retrying.` });
      }
    } else if (!pos.ok && !routingHold && !pos.mappingChanged && (await scheduleCloverRetry(current, pos))) {
      current = (await repo.getOrder(order.id)) ?? current;
      await repo.addEvent(order.id, 'needs_attention', { reason: `Clover injection failed — Food Hub tries again by itself (${cloverRetryDelaysS().map((s) => `${s} s`).join(', then ')}) before waking a manager. Nothing is accepted on the platform until Clover has the order.` });
    } else {
      await repo.addEvent(order.id, 'needs_attention', { reason: 'Clover injection failed — use "Send to Clover" (or "Accept without Clover" after entering it by hand).' });
    }
  }

  // Platform events that arrived before the order (courier assigned, non-cancel status): apply them now.
  if (ownStatus) await applyExternalStatus(n.channel, n.externalOrderId, ownStatus.platformState, ownStatus.detail).catch(() => null);
  for (const c of pending?.courier ?? []) await applyCourierUpdate(n.channel, n.externalOrderId, c.update, c.source).catch(() => null);
  if (pending) current = (await repo.getOrder(order.id)) ?? current;

  return { order: current, duplicate: false, pos: posOutcome, accept };
}

/** A first processing still under way is given this long before a later delivery takes the order over. */
export const RESUME_AFTER_MS = 90_000;

/**
 * Stored but never sent to Clover, and not being sent: still new, no Clover id, no Clover error, no retry planned or
 * claimed, Clover expected, and old enough that its first processing has stopped (RESUME_AFTER_MS).
 */
export function neverSentToClover(o: StoredOrder, now = Date.now(), processingStopped = false): boolean {
  return o.status === 'new' && !o.posOrderId && !o.posError && !o.timeline?.posRetry && !o.viaPos && cloverExpected()
    && (processingStopped || now - Date.parse(o.createdAt) >= RESUME_AFTER_MS);
}

/**
 * Finishes an order whose processing stopped after it was stored: Clover is checked first (the stop may have come
 * after Clover created it — never two tickets), then sent, printed and auto-accepted as on arrival. Claimed on the
 * order first, so two deliveries arriving together resume it once.
 */
async function resumeUnsentOrder(order: StoredOrder): Promise<PipelineOutcome> {
  const repo = getRepo();
  const claim = crypto.randomUUID();
  await patchCloverRetry(order, { attempts: 0, nextAt: null, uncertain: true, claim, claimedAt: nowIso() });
  let current = await repo.getOrder(order.id);
  if (!current || current.timeline?.posRetry?.claim !== claim || current.status !== 'new' || current.posOrderId) {
    await repo.addEvent(order.id, 'duplicate_delivery', { note: 'Webhook delivered again while the order was being finished; ignored.' });
    return { order: current ?? order, duplicate: true };
  }
  await repo.addEvent(order.id, 'resumed', { message: 'Stored earlier, but processing stopped before Clover got it (server restart) — finished now; Clover is checked first so it is never sent twice.' });
  if (!current.timeline?.readyTarget) {
    const prep = await prepFor(current.locationCode);
    const scheduled = scheduledInfo(current, prep.minutes);
    current = await patchTimeline(current, { readyTarget: scheduled?.scheduledFor ?? new Date(Date.now() + prep.minutes * 60_000).toISOString(), ...(scheduled ?? {}) });
  }
  const sent = await resendToClover(current, { by: 'Food Hub (resumed)' });
  current = sent.order;
  let accept: ChannelResult | undefined;
  if (sent.pos.ok) {
    // As on arrival; an order that arrived from a store nobody had mapped keeps waiting for a person.
    if (sent.store?.autoAccept && order.locationCode && current.status === 'new') ({ order: current, accept } = await autoAcceptAfterClover(current, sent.pos.posOrderId));
  } else if (!sent.mappingChanged && !sent.pos.skipped) {
    const retrying = await scheduleCloverRetry(current, sent.pos);
    await repo.addEvent(order.id, 'needs_attention', { reason: retrying
      ? `Clover injection failed — Food Hub tries again by itself (${cloverRetryDelaysS().map((s) => `${s} s`).join(', then ')}) before waking a manager. Nothing is accepted on the platform until Clover has the order.`
      : 'Clover injection failed — use "Send to Clover" (or "Accept without Clover" after entering it by hand).' });
  }
  const tag = `${CHANNEL_LABELS[order.channel]} #${order.displayId || order.externalOrderId.slice(0, 8)}`;
  await logActivity({ actor: 'Food Hub', source: 'automation', kind: 'order', action: 'order_resumed', status: sent.pos.ok ? 'success' : 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
    summary: `${tag}: processing had stopped before Clover got it — ${sent.pos.ok ? `now in Clover (${sent.pos.posOrderId})${sent.pos.adopted ? ', Clover already had it' : ''}` : `Clover: ${sent.pos.error}`}` });
  return { order: (await repo.getOrder(order.id)) ?? current, duplicate: false, resumed: true, pos: sent.pos.ok ? { ok: true, posOrderId: sent.pos.posOrderId } : { ok: false, error: sent.pos.error, skipped: sent.pos.skipped }, accept };
}

async function savedUberDestination(order: NormalizedOrder): Promise<UberOrderRoute | null> {
  return order.channel === 'uber_eats' && !order.viaHub && !order.viaPos ? readUberOrderRoute(order.externalOrderId) : null;
}

/** Puts an order into Clover (the store's merchant, the right order type); its lines are already linked to the inventory. */
export async function sendToClover(order: StoredOrder, store: ChannelStore | null, route?: UberOrderRoute | null): Promise<InjectResult> {
  return withCaptureBinding(order, () => sendToCloverBound(order, store, route));
}

async function sendToCloverBound(order: StoredOrder, store: ChannelStore | null, route?: UberOrderRoute | null): Promise<InjectResult> {
  await assertCaptureBinding(order);
  const origin = order.timeline?.skipOrderRoute;
  if (origin !== undefined && !origin?.merchantId) return { ok: false, skipped: true, error: 'No Clover register was recorded at the first Skip delivery.' };
  if (route) store = await verifyUberOrderRoute(route, order.externalOrderId, order.channelStoreId, await getRepo().findStore(order.channel, order.channelStoreId));
  if (order.doorDashOrderRoute) {
    const verified = await verifiedDoorDashStore(order, order.doorDashOrderRoute);
    if (order.doorDashOrderRoute.target?.foodHubOnly) return { ok: false, skipped: true, error: 'Clover was not configured for this Food Hub order.' };
    store = verified;
  }
  const mid = captureBinding(order)?.merchantId ?? (store?.cloverMerchantId || (await defaultCloverMerchant()));
  const token = mid ? await cloverToken(mid).catch(() => null) : null;
  const orderTypeId = await cloverOrderTypeForOrder(mid, order, { token, base: cloverBaseUrl() }).catch((error) => {
    if (error instanceof ScreenCaptureBindingHold) throw error;
    return null;
  });
  if (origin !== undefined) {
    if (isViaClover('skip')) throw new SkipOrderRouteChanged(SKIP_CLOVER_INTAKE_HOLD);
    store = await verifiedSkipStore(await getRepo().findStore('skip', order.channelStoreId), origin);
  }
  if (route) {
    await verifyUberOrderRoute(route, order.externalOrderId, order.channelStoreId, await getRepo().findStore(order.channel, order.channelStoreId));
    // injectOrder normally resolves a default register at send time. A bound order may only use the recorded register.
    if (!route.target?.merchantId) return { ok: false, skipped: !cloverExpected(), error: 'No Clover merchant configured for the original Uber store.' };
  }
  const blocked = await approvedRouteHold(order, store);
  if (blocked) return { ok: false, error: blocked, mappingChanged: true };
  return injectOrder(order, captureBinding(order)?.merchantId ?? route?.target?.merchantId ?? store?.cloverMerchantId, { orderTypeId });
}

async function linkCloverOrder(order: StoredOrder, pos: Extract<InjectResult, { ok: true }>): Promise<StoredOrder> {
  if (isScreenCapture(order)) {
    // A lookup or HTTP response can race another saved receipt. The first recorded id/register wins atomically.
    const repo = getRepo();
    for (let attempt = 0; attempt < 8; attempt++) {
      const linked = await repo.patchOrder(order.id, { posMerchantId: pos.merchantId }, { posOrderId: pos.posOrderId, posError: undefined },
        (latest) => !latest.posOrderId && latest.posError !== CAPTURE_RECEIPT_PENDING && latest.posError !== CAPTURE_RECEIPT_HOLD);
      if (linked) return linked;
      const latest = await repo.getOrder(order.id);
      if (latest?.posOrderId) return latest;
      if (latest?.posError === CAPTURE_RECEIPT_PENDING || latest?.posError === CAPTURE_RECEIPT_HOLD) {
        // A known unlinked receipt needs reconciliation; a later answer cannot silently replace it.
        await repo.addEvent(order.id, 'pos_receipt_unlinked', { posOrderId: pos.posOrderId, merchantId: pos.merchantId, adopted: pos.adopted,
          message: latest.posError });
        return latest;
      }
      // An optimistic conflict can return null even though no receipt won. Retry the conditional link, not Clover.
    }
    await repo.addEvent(order.id, 'pos_receipt_unlinked', { posOrderId: pos.posOrderId, merchantId: pos.merchantId, adopted: pos.adopted,
      message: CAPTURE_RECEIPT_PENDING });
    return holdCapturedOrder(order, CAPTURE_RECEIPT_PENDING);
  }
  // A fabricated local receipt could trigger printing and acceptance even though no row was linked.
  const linked = await getRepo().patchOrder(order.id, { posMerchantId: pos.merchantId }, { posOrderId: pos.posOrderId, posError: undefined });
  if (!linked || linked.posOrderId !== pos.posOrderId) throw new Error('Clover receipt link was not persisted');
  return linked;
}

/**
 * Clover confirmed the order: keep its id, say how the lines were linked, flag a Clover total that differs from what
 * the platform charged (usually a Clover tax setting — flagged, never changed), then print the kitchen ticket.
 */
export async function recordCloverSuccess(order: StoredOrder, store: ChannelStore | null, pos: Extract<InjectResult, { ok: true }>, extra: Record<string, unknown> = {}): Promise<StoredOrder> {
  return withCaptureBinding(order, () => recordCloverSuccessBound(order, store, pos, extra));
}

async function recordCloverSuccessBound(order: StoredOrder, store: ChannelStore | null, pos: Extract<InjectResult, { ok: true }>, extra: Record<string, unknown>): Promise<StoredOrder> {
  const repo = getRepo();
  let current = await linkCloverOrder(order, pos);
  if (isScreenCapture(current) && !current.posOrderId) return current;
  if (isScreenCapture(current) && (current.posOrderId !== pos.posOrderId || current.timeline?.posMerchantId !== pos.merchantId)) {
    await repo.addEvent(order.id, 'pos_duplicate', { posOrderId: pos.posOrderId, merchantId: pos.merchantId,
      kept: current.posOrderId, keptMerchantId: current.timeline?.posMerchantId, ...extra,
      message: 'Another receipt was recorded first. Both references were kept for review; no receipt was removed or resent.' });
    return holdCapturedOrder(current, CAPTURE_RECEIPT_HOLD);
  }
  if (current.timeline?.posRetry) {
    const prior = current.timeline.posRetry;
    const completed = { ...prior, nextAt: null, doneAt: nowIso() };
    // A refreshed claim/uncertain result belongs to its writer. The receipt is saved even if this optional marker loses.
    current = isScreenCapture(current)
      ? (await repo.patchOrder(current.id, { posRetry: completed }, {}, (latest) => JSON.stringify(latest.timeline?.posRetry) === JSON.stringify(prior)))
        ?? (await repo.getOrder(current.id)) ?? current
      : await patchTimeline(current, { posRetry: completed });
  }
  const skipNotice = await recordedSkipNotice(current);
  current = skipNotice?.order ?? current;
  const cancelled = current.status === 'cancelled';
  await repo.addEvent(order.id, pos.adopted ? 'pos_adopted' : 'pos_injected', {
    posOrderId: pos.posOrderId, ...extra,
    ...(pos.lineItems !== undefined ? { lineItems: pos.lineItems } : {}),
    ...(pos.freeLines ? { freeLines: pos.freeLines } : {}),
    ...(pos.adopted ? { message: 'Clover already had this order (its earlier answer was lost) — linked to it, nothing sent twice.' } : {}),
    ...(cancelled ? { note: 'The platform cancelled the order while the Clover receipt was pending; kitchen print skipped.' }
      : skipNotice ? { note: 'Skip reported fallback routing while the Clover receipt was pending. Check the register and the Skip tablet before preparation.' } : {}),
  });
  const capturedHold = await captureBindingHold(current);
  if (capturedHold) return capturedHold;
  if (cancelled) return (await settleInClover(current)) ?? current;
  if (skipNotice) return current;
  if (pos.totalCents !== undefined) {
    const gap = cloverTotalGap(current, pos.totalCents, pos.lineItems ?? current.lines.length);
    if (gap.flagged) {
      const msg = `Clover total ${(pos.totalCents / 100).toFixed(2)} $ vs ${CHANNEL_LABELS[current.channel]} ${(platformFoodCents(current) / 100).toFixed(2)} $ (${gap.gapCents > 0 ? '+' : ''}${(gap.gapCents / 100).toFixed(2)} $). Clover computes its own tax from each item's tax rates — check Clover → Setup → Taxes (e.g. a stray default "Sales Tax"). Food Hub records the platform amount and changes nothing in Clover.`;
      await repo.addEvent(order.id, 'pos_total_mismatch', { message: msg, cloverTotalCents: pos.totalCents, gapCents: gap.gapCents });
      await logActivity({ actor: 'Food Hub', source: 'automation', kind: 'order', action: 'clover_total_mismatch', status: 'info', channel: current.channel, brandName: current.brandName, locationCode: current.locationCode, orderId: current.id,
        summary: `${CHANNEL_LABELS[current.channel]} #${current.displayId || current.externalOrderId.slice(0, 8)}: ${msg}` });
    }
  }
  return autoPrint(current, store?.cloverMerchantId).catch((error) => {
    if (error instanceof ScreenCaptureBindingHold) return holdCapturedOrder(current, error.message);
    throw error;
  });
}

/** A capture result reflects the receipt that was actually persisted, not merely the last HTTP answer. */
function capturedReceiptResult(order: StoredOrder, pos: Extract<InjectResult, { ok: true }>): InjectResult {
  return order.posOrderId ? { ...pos, posOrderId: order.posOrderId, merchantId: order.timeline?.posMerchantId }
    : { ok: false, error: order.posError ?? CAPTURE_RECEIPT_PENDING, mappingChanged: true, uncertain: maybeInClover(order) };
}

/**
 * Accept on the platform once Clover has the order, or when Clover is optional for this deployment. Direct Skip
 * requires a receipt. A cancellation that lands meanwhile always wins, and the Clover copy is removed.
 */
export async function autoAcceptAfterClover(order: StoredOrder, posOrderId?: string): Promise<{ order: StoredOrder; accept?: ChannelResult }> {
  return withCaptureBinding(order, () => autoAcceptAfterCloverBound(order, posOrderId));
}

async function autoAcceptAfterCloverBound(order: StoredOrder, posOrderId?: string): Promise<{ order: StoredOrder; accept?: ChannelResult }> {
  const repo = getRepo();
  const capturedHold = await captureBindingHold(order);
  if (capturedHold) return { order: capturedHold };
  let current = order;
  const beforeAccept = await orderOnHold(current);
  if (beforeAccept) {
    await repo.addEvent(order.id, 'accept_skipped', { reason: holdReason(beforeAccept) });
    return { order: beforeAccept.status === 'cancelled' ? (await settleInClover(beforeAccept)) ?? beforeAccept : beforeAccept };
  }
  if (isDirectSkipOrder(order) && !posOrderId?.trim() && !order.posOrderId?.trim()) {
    return { order, accept: { channel: 'skip', status: 'blocked', ok: false, message: 'Skip requires a Clover order ID for automatic confirmation.' } };
  }
  if (await finishedOnUber(current)) return { order: (await repo.getOrder(order.id)) ?? current };
  // Never accept for another destination: the order stays new, with its Clover receipt, for a person to review.
  const routeHold = await uberRouteHold(current);
  if (routeHold) {
    await repo.addEvent(order.id, 'needs_attention', { reason: `Not accepted automatically: ${routeHold}` });
    return { order: current, accept: { channel: current.channel, status: 'blocked', ok: false, message: routeHold } };
  }
  const accept = await actionsFor(current).acceptOrder(current, posOrderId);
  const captureAfterAccept = await captureBindingHold(current);
  if (captureAfterAccept) return { order: captureAfterAccept };
  if (await finishedOnUber(current)) return { order: (await repo.getOrder(order.id)) ?? current, accept };
  const duringAccept = accept.ok ? await orderOnHold(current) : null;
  if (duringAccept) {
    // Cancelled during the accept call itself: keep the cancellation, never write 'accepted' over it.
    await repo.addEvent(order.id, 'needs_attention', { reason: duringAccept.status === 'cancelled' ? 'The platform accepted then cancelled this order. Check its status and the Clover cancellation.' : holdReason(duringAccept) });
    current = duringAccept.status === 'cancelled' ? (await settleInClover(duringAccept)) ?? duringAccept : duringAccept;
  } else if (accept.ok) {
    // Only an order still new, with no Skip fallback reported, becomes accepted: the guarded patch is the single
    // conditional write (branch's canRecordAcceptance), and a lost race is reported with main's per-status handling —
    // neither the accepted event nor the fiscal hook runs when the guard refuses.
    const accepted = await repo.patchOrder(current.id, { acceptedAt: nowIso(), acceptedBy: 'auto' },
      { status: 'accepted', channelError: undefined },
      canRecordAcceptance);
    if (!accepted) {
      current = (await repo.getOrder(current.id)) ?? current;
      if (current.status === 'cancelled') {
        await repo.addEvent(order.id, 'needs_attention', { reason: 'Accepted on the platform, but the platform cancelled the order meanwhile — check the platform; the Clover copy is removed.' });
        current = (await settleInClover(current)) ?? current;
      } else if (current.timeline?.skipBackupReported) {
        await repo.addEvent(order.id, 'needs_attention', { reason: 'The platform accepted while the local order was changing. Check its latest status before preparing it.', response: summarize(accept) });
        return { order: current, accept };
      } else {
        await repo.addEvent(order.id, 'accept_skipped', { reason: `Accepted on the platform, but the order was already ${current.status} in Food Hub; that status is kept.` });
      }
      return { order: current, accept };
    }
    current = accepted;
    await repo.addEvent(order.id, 'accepted', { auto: true, response: summarize(accept) });
    // Accepted = sold: the Revenu Québec invoice follows (Takatak MEV; nothing when MEV is off). An order entered by hand
    // from a platform screen is also recorded as paid in Clover now (settleInClover runs the MEV hook itself).
    if (current.viaHub === 'screen') current = (await settleInClover(current)) ?? current;
    else await mevOnOrderChange(current);
  } else {
    current = (await repo.updateOrder(order.id, { channelError: accept.message })) ?? current;
    await repo.addEvent(order.id, 'accept_failed', { auto: true, status: accept.status, message: accept.message });
  }
  return { order: current, accept };
}

/** The last Clover answer may have been lost after Clover created the order (time-out, dropped connection, 5xx). */
type CloverResendOutcome = { order: StoredOrder; pos: InjectResult; store: ChannelStore | null; mappingChanged?: true };

/**
 * Sends an order Clover does not have yet — "Send to Clover" and the automatic retries:
 *  1. re-links its lines and brand (the store may have been mapped since it arrived);
 *  2. when the last answer was lost, looks in Clover first and links the order Clover already has (no second ticket);
 *  3. injects, then reads the order again: a copy someone else put in Clover meanwhile wins (ours is removed), and an
 *     order the platform cancelled meanwhile gets no kitchen ticket (removed from Clover); otherwise records and prints.
 * An order keeps the kitchen saved at arrival when its mapping moves. An unmapped store waits until its Clover
 * register and kitchen can be determined. A database claim limits sends to one at a time per order, across servers.
 * Accepting is the caller's decision.
 */
export async function resendToClover(order: StoredOrder, opts: { manual?: boolean; by?: string; attempt?: number } = {}): Promise<CloverResendOutcome> {
  const claim = await claimCloverSending(order.id);
  if (!claim) return { order, pos: { ok: false, skipped: true, error: 'Food Hub is already sending this order to Clover or cannot confirm send ownership. Check again shortly.' }, store: null };
  try {
    const current = await getRepo().getOrder(order.id);
    if (!current || current.posOrderId || current.viaPos || ['cancelled', 'completed', 'failed'].includes(current.status)) {
      return { order: current ?? order, pos: { ok: false, skipped: true, error: 'Order is missing, closed or already in Clover. Refresh before retrying.' }, store: null };
    }
    const notice = await recordedSkipNotice(current);
    if (notice) return { order: notice.order, pos: heldBeforeClover(notice.order), store: null };
    return await withCaptureBinding(current, () => resendNow(current, opts, claim));
  } finally {
    await releaseCloverSending(order.id, claim);
  }
}

function cloverSending(): Set<string> {
  const g = globalThis as unknown as { __foodhubCloverSending?: Set<string> };
  return (g.__foodhubCloverSending ??= new Set<string>());
}

/** The cross-server claim on "this order is being sent to Clover" (fh_kv): one send per order across every server. */
export const cloverSendingClaimKey = (orderId: string) => `clover_sending:${orderId}`;

/** Only a pre-dispatch claim may expire. A missing receipt after dispatch requires reconciliation. */
const CLOVER_SEND_CLAIM_STUCK_MS = 10 * 60_000;

type CloverReceipt = { posOrderId: string; merchantId?: string };
type CloverSendValue = { at: string; owner: string; awaitingReceipt?: boolean; receipt?: CloverReceipt };
type CloverSendClaim = { value: CloverSendValue; receipt?: CloverReceipt; uncertain?: boolean };

async function claimCloverSending(orderId: string): Promise<CloverSendClaim | null> {
  if (cloverSending().has(orderId)) return null;
  const repo = getRepo();
  const key = cloverSendingClaimKey(orderId);
  const claim = { at: nowIso(), owner: crypto.randomUUID() };
  try {
    if (!(await repo.claimKv(key, claim))) {
      const held = await repo.getKv<Partial<CloverSendValue>>(key);
      // A worker that reached dispatch may have created a ticket. Age alone cannot clear that hold.
      if (held?.awaitingReceipt) return null;
      const at = held?.at ? Date.parse(held.at) : NaN;
      if (!held || !Number.isFinite(at) || Date.now() - at <= CLOVER_SEND_CLAIM_STUCK_MS) return null;
      if (!(await repo.replaceKvIf(key, held, claim))) return null;
      // The lost worker may have created the ticket before it could save a receipt or error.
      // Persist uncertainty while we own the lease, so even a later manual retry must reconcile.
      // If the guarded write fails, leave this lease in place for the next safe takeover.
      const row = await repo.getOrder(orderId);
      if (!row) return null;
      if (!row.posOrderId && !row.viaPos && !['cancelled', 'completed', 'failed'].includes(row.status) && !row.timeline?.posRetry?.uncertain) {
        const prior = row.timeline?.posRetry;
        const marked = await repo.patchOrder(orderId, { posRetry: { ...prior, attempts: prior?.attempts ?? 0, nextAt: prior?.nextAt ?? null, uncertain: true } }, {},
          fresh => !fresh.posOrderId && !fresh.viaPos && fresh.status === row.status && fresh.posError === row.posError
            && JSON.stringify(fresh.timeline?.posRetry) === JSON.stringify(prior));
        if (!marked) return null;
      }
    }
  } catch {
    // A timed-out INSERT may have committed. Never fall back to a process-local send.
    return null;
  }
  cloverSending().add(orderId);
  return { value: claim };
}

async function dispatchWithClaim(order: StoredOrder, store: ChannelStore | null, route: UberOrderRoute | null, claim: CloverSendClaim | null): Promise<InjectResult> {
  if (!claim) return sendToClover(order, store, route); // injection disabled or followed through Clover
  // Install this marker BEFORE the external call. It survives a process crash or a database
  // outage after a successful POST, even if we cannot save the returned receipt anywhere.
  const marker = { ...claim.value, awaitingReceipt: true };
  if (!(await getRepo().replaceKvIf(cloverSendingClaimKey(order.id), claim.value, marker))) {
    throw new Error('Lost Clover send ownership before dispatch');
  }
  claim.value = marker;
  const result = await sendToClover(order, store, route);
  if (result.ok) claim.receipt = { posOrderId: result.posOrderId, merchantId: result.merchantId };
  else claim.uncertain = result.uncertain;
  return result;
}

async function releaseCloverSending(orderId: string, claim: CloverSendClaim): Promise<void> {
  const repo = getRepo();
  const key = cloverSendingClaimKey(orderId);
  try {
    if (claim.receipt || claim.uncertain) {
      const row = await repo.getOrder(orderId).catch(() => null);
      // A recorded receipt already prevents another send. An uncertain HTTP answer may
      // proceed to normal lookup recovery only after its uncertainty was actually saved.
      if (!row?.posOrderId && (claim.receipt || !row || !maybeInClover(row))) {
        const reason = 'Clover receipt not linked. Check the original register and reconcile before any further send.';
        if (claim.receipt) await repo.replaceKvIf(key, claim.value, { ...claim.value, receipt: claim.receipt }).catch(() => false);
        await repo.addEvent(orderId, 'needs_attention', { reason, ...claim.receipt }).catch(() => undefined);
        return; // Never delete the guard when storage is unavailable or the receipt was lost.
      }
    }
    await repo.releaseKvIf(key, claim.value).catch(() => undefined);
  } finally {
    cloverSending().delete(orderId);
  }
}

/** The retry runner waits for any live claim or outstanding receipt, regardless of the receipt's age. */
export async function isSendingToClover(orderId: string): Promise<boolean> {
  if (cloverSending().has(orderId)) return true;
  const held = await getRepo().getKv<Partial<CloverSendValue>>(cloverSendingClaimKey(orderId)).catch(() => null);
  if (held?.awaitingReceipt) return true;
  if (!held) return false;
  const at = held.at ? Date.parse(held.at) : NaN;
  return !Number.isFinite(at) || Date.now() - at <= CLOVER_SEND_CLAIM_STUCK_MS;
}

async function resendNow(order: StoredOrder, opts: { manual?: boolean; by?: string; attempt?: number }, claim: CloverSendClaim): Promise<CloverResendOutcome> {
  const repo = getRepo();
  const route = await savedUberDestination(order);
  let store: ChannelStore | null = null;
  let routeError: string | undefined;
  try {
    store = order.doorDashOrderRoute ? await verifiedDoorDashStore(order, order.doorDashOrderRoute) : await repo.findStore(order.channel, order.channelStoreId);
    if (route) store = await verifyUberOrderRoute(route, order.externalOrderId, order.channelStoreId, store);
  } catch (error) {
    if (!(error instanceof DoorDashRouteHold || error instanceof UberOrderRouteHold)) throw error;
    routeError = error.message;
  }
  // A stale capture may reconcile an uncertain receipt on its ORIGINAL register, never inject using today's mapping.
  const captureHold = await captureBindingHold(order);
  if (captureHold) {
    const original = captureBinding(order);
    if (!order.posOrderId && original?.merchantId && maybeInClover(order)) {
      const token = await cloverToken(original.merchantId).catch(() => null);
      const hit = token ? await findCloverOrderByTitle(original.merchantId, token, cloverBaseUrl(), order, Date.parse(order.createdAt) - 5 * 60_000).catch(() => null) : null;
      if (hit) {
        const latest = (await repo.getOrder(order.id)) ?? captureHold;
        const pos: Extract<InjectResult, { ok: true }> = { ok: true, posOrderId: hit.id, merchantId: original.merchantId, adopted: true,
          ...(hit.totalCents !== undefined ? { totalCents: hit.totalCents } : {}) };
        const kept = await recordCloverSuccess(latest, store, pos);
        return { order: kept, pos: capturedReceiptResult(kept, pos), store, mappingChanged: true };
      }
    }
    return { order: captureHold, pos: { ok: false, error: captureHold.posError ?? new ScreenCaptureBindingHold().message,
      uncertain: maybeInClover(order), mappingChanged: true }, store, mappingChanged: true };
  }
  let skipHold: string | undefined;
  if (isDirectSkip(order)) {
    if (isViaClover('skip')) skipHold = SKIP_CLOVER_INTAKE_HOLD;
    else if (order.timeline?.skipOrderRoute === undefined) skipHold = SKIP_LEGACY_ROUTE;
    else {
      try {
        store = await verifiedSkipStore(store, order.timeline.skipOrderRoute);
      } catch (error) {
        if (!(error instanceof SkipOrderRouteChanged)) throw error;
        skipHold = error.message;
      }
    }
  }
  const tag = { ...(opts.manual ? { manual: true } : {}), ...(opts.by ? { by: opts.by } : {}), ...(opts.attempt ? { attempt: opts.attempt } : {}) };
  if (skipHold || routeError || cloverKitchenChanged(order, store)) {
    const error = skipHold || routeError || 'This store is now mapped to a different kitchen. Review the order and store mapping before using "Send to Clover".';
    const previous = order.timeline?.posRetry;
    // Keep an uncertain prior attempt so recovery can look for the original Clover order after the mapping is repaired.
    const posRetry = { ...previous, attempts: previous?.attempts ?? 0, nextAt: null, lastError: error, uncertain: maybeInClover(order) };
    const held = isScreenCapture(order) ? await holdCapturedOrder(order, error) : await patchTimeline(order, { posRetry }, { posError: error });
    await repo.addEvent(order.id, 'needs_attention', { reason: error, ...tag });
    return { order: held, pos: { ok: false, error }, store, mappingChanged: true };
  }
  let current = order;
  const patch: Partial<StoredOrder> = {};
  if (store && !order.locationCode) Object.assign(patch, { locationCode: store.locationCode, brandName: store.brandName });
  const brandName = store?.brandName || order.brandName;
  if (!order.viaPos && cloverExpected() && order.lines.some((l) => !l.posItemRef)) {
    const menu = brandName ? await getBrandMenu(brandName, undefined, { allDishes: true }) : null;
    const target = store?.cloverMerchantId || process.env.CLOVER_MERCHANT_ID;
    const mapped = mapOrderLines(order.lines, menu, { foreign: Boolean(menu?.posMerchantId && target && menu.posMerchantId !== target) });
    if (mapped.lines.some((l, i) => l.posItemRef !== order.lines[i].posItemRef)) Object.assign(patch, { lines: mapped.lines, mappingWarnings: mapped.warnings.length ? mapped.warnings : undefined });
  }
  if (Object.keys(patch).length) current = (await repo.updateOrder(order.id, patch)) ?? { ...current, ...patch };

  let pos: InjectResult | null = null;
  const routingHold = await unmappedCloverHold(current, store);
  if (routingHold) {
    pos = { ok: false, skipped: false, error: routingHold, uncertain: maybeInClover(current) };
  } else if (maybeInClover(current)) {
    const mid = captureBinding(current)?.merchantId ?? (store?.cloverMerchantId || (await defaultCloverMerchant()));
    const token = mid ? await cloverToken(mid).catch(() => null) : null;
    try {
      if (!mid || !token) throw new Error('Missing Clover lookup credentials');
      const hit = await findCloverOrderByTitle(mid, token, cloverBaseUrl(), current, Date.parse(current.createdAt) - 5 * 60_000);
      if (hit) pos = { ok: true, posOrderId: hit.id, merchantId: mid, adopted: true, ...(hit.totalCents !== undefined ? { totalCents: hit.totalCents } : {}) };
    } catch {
      // An unavailable or ambiguous lookup is not evidence of an empty register. Preserve
      // the original error/uncertainty so every later retry must still reconcile first.
      const error = 'Clover receipt lookup inconclusive. Check the original register before retrying.';
      await repo.addEvent(order.id, 'needs_attention', { reason: error, ...tag });
      return { order: current, pos: { ok: false, error, uncertain: true }, store };
    }
  }
  try {
    pos ??= await dispatchWithClaim(current, store, route, claim);
  } catch (error) {
    if (error instanceof ScreenCaptureBindingHold) {
      const held = await holdCapturedOrder(current, error.message);
      return { order: held, pos: { ok: false, error: error.message, uncertain: maybeInClover(current), mappingChanged: true }, store, mappingChanged: true };
    }
    if (!(error instanceof SkipOrderRouteChanged)) throw error;
    const posRetry = { ...current.timeline?.posRetry, attempts: current.timeline?.posRetry?.attempts ?? 0, nextAt: null, lastError: error.message };
    const held = await patchTimeline(current, { posRetry }, { posError: error.message });
    await repo.addEvent(order.id, 'needs_attention', { reason: error.message, ...tag });
    return { order: held, pos: { ok: false, error: error.message }, store, mappingChanged: true };
  }
  if (pos.ok) {
    // Read again: another server or a person may have put it in Clover meanwhile, or the platform cancelled it.
    const latest = (await repo.getOrder(order.id)) ?? current;
    if (latest.posOrderId) {
      if (isScreenCapture(latest)) {
        const kept = await recordCloverSuccess(latest, store, pos, tag);
        return { order: kept, pos: capturedReceiptResult(kept, pos), store, ...(kept.posError ? { mappingChanged: true as const } : {}) };
      }
      const keptMerchant = latest.timeline?.posMerchantId;
      const differentRegister = Boolean(keptMerchant && pos.merchantId && keptMerchant !== pos.merchantId);
      if (!pos.adopted && (latest.posOrderId !== pos.posOrderId || differentRegister)) {
        // Theirs is kept; this second copy is removed so Clover never has the order twice.
        const extra = { ...latest, posOrderId: pos.posOrderId, timeline: { ...latest.timeline, posMerchantId: pos.merchantId } };
        const r = await closeCancelledCloverOrder(extra, pos.merchantId ?? store?.cloverMerchantId);
        await repo.addEvent(order.id, 'pos_duplicate', { posOrderId: pos.posOrderId, kept: latest.posOrderId, ...tag,
          message: r.ok ? `Reached Clover just after another send (${latest.posOrderId}) — this extra copy was removed.` : `Reached Clover just after another send (${latest.posOrderId}) — remove the extra copy ${pos.posOrderId} in Clover: ${r.message}` });
        if (!r.ok) {
          await logActivity({ actor: 'Food Hub', source: 'automation', kind: 'order', action: 'clover_duplicate', status: 'failed', channel: latest.channel, brandName: latest.brandName, locationCode: latest.locationCode, orderId: latest.id,
            summary: `${CHANNEL_LABELS[latest.channel]} #${latest.displayId || latest.externalOrderId.slice(0, 8)} is in Clover twice (${latest.posOrderId}, ${pos.posOrderId}) — delete ${pos.posOrderId} in the Clover Orders app: ${r.message}` });
        }
      }
      return { order: latest, pos: { ok: true, posOrderId: latest.posOrderId, adopted: true }, store };
    }
    const kept = await recordCloverSuccess(latest, store, pos, tag);
    return { order: kept, pos: isScreenCapture(kept) ? capturedReceiptResult(kept, pos) : pos, store,
      ...(isScreenCapture(kept) && kept.posError ? { mappingChanged: true } : {}) };
  }
  const priorRetry = current.timeline?.posRetry;
  if (isScreenCapture(current)) {
    current = await holdCapturedOrder(current, pos.error, { uncertain: pos.uncertain, failure: true });
    if (isCaptureReceiptHold(current.posError) || current.posOrderId) pos = { ...pos, error: current.posError ?? pos.error, mappingChanged: true, uncertain: maybeInClover(current) || pos.uncertain };
  } else if (routingHold && pos.uncertain && !priorRetry?.uncertain) {
    // Keep an earlier lost response trace after the routing error replaces the old POS error.
    const posRetry = { ...priorRetry, attempts: priorRetry?.attempts ?? 0, nextAt: priorRetry?.nextAt ?? null, lastError: pos.error, uncertain: true };
    current = await patchTimeline(current, { posRetry }, { posError: pos.error });
  } else {
    current = (await repo.updateOrder(order.id, { posError: pos.error })) ?? current;
  }
  await repo.addEvent(order.id, 'pos_failed', { error: pos.error, ...tag, ...(pos.uncertain ? { uncertain: true } : {}) });
  return { order: current, pos, store, ...(pos.mappingChanged ? { mappingChanged: true as const } : {}) };
}

function summarize(r: ChannelResult) {
  return { status: r.status, httpStatus: r.httpStatus, message: r.message };
}

/** 'accept_no_pos' = explicit "Accept without Clover (entered by hand)" override when Clover did not receive the order. */
export type OrderAction = 'accept' | 'accept_no_pos' | 'deny' | 'ready' | 'dispatch' | 'complete' | 'cancel' | 'retry_pos' | 'print' | 'report_missing' | 'adjust_price' | 'ack' | 'delay';
export const ORDER_ACTIONS: OrderAction[] = ['accept', 'accept_no_pos', 'deny', 'ready', 'dispatch', 'complete', 'cancel', 'retry_pos', 'print', 'report_missing', 'adjust_price', 'ack', 'delay'];
/** Not buttons of their own: "seen" on the new-order pop-up, and "+5 min" on an order in the kitchen. */
const META_ACTIONS: OrderAction[] = ['ack', 'delay'];

const NEXT_STATUS: Partial<Record<OrderAction, OrderStatus>> = { accept: 'accepted', accept_no_pos: 'accepted', deny: 'cancelled', ready: 'ready', dispatch: 'dispatched', complete: 'completed', cancel: 'cancelled' };

/** Locked rule: never accept an order Clover did not receive — unless Clover is not part of this deployment. */
export function acceptNeedsClover(order: Pick<StoredOrder, 'posOrderId' | 'posError'>): boolean {
  // Clover is expected for this deployment, or it was expected for this very order (its injection failed).
  return !order.posOrderId && (cloverExpected() || Boolean(order.posError));
}

/** Which actions make sense for an order right now (the UI shows only these buttons). */
export function allowedActions(order: StoredOrder): OrderAction[] {
  if (isStoredCloverOperatorTest(order)) return [];
  const a: OrderAction[] = [];
  // Received through Clover's own platform integration: Food Hub only follows it. The kitchen can still move it
  // on its own screen (Ready / Completed) and reprint it; nothing is sent to the platform.
  if (order.viaPos) {
    if (order.status === 'accepted') a.push('ready');
    if (order.status === 'ready' || order.status === 'accepted') a.push('complete');
    if (order.posOrderId) a.push('print');
    return a;
  }
  if (order.status === 'new') a.push(acceptNeedsClover(order) ? 'accept_no_pos' : 'accept', 'deny');
  // Uber Eats lets a store cancel an accepted order by API; DoorDash too once it allowlisted the integration. Skip (and
  // DoorDash otherwise) cancellations are done in their merchant portal / tablet and arrive back here through webhooks.
  // DoorDash only when DoorDash allowlisted merchant cancellations for this integration (DOORDASH_MERCHANT_CANCEL=true).
  // An order entered by hand from a screen is cancelled in Food Hub and Clover only (the staff cancels it on the platform screen).
  const canCancel = order.viaHub === 'screen' || order.channel === 'uber_eats' || (order.channel === 'doordash' && !order.viaHub && doorDashMerchantCancelEnabled());
  if (order.status === 'accepted') a.push('ready', ...(canCancel ? (['cancel'] as const) : []));
  if (order.status === 'ready') a.push('dispatch', 'complete', ...(canCancel ? (['cancel'] as const) : []));
  if (order.status === 'dispatched') a.push('complete');
  // "Send to Clover" only while the order is still ours to make — never for orders on the Skip tablet, cancelled or closed.
  if (!order.posOrderId && ['new', 'accepted', 'ready', 'dispatched'].includes(order.status)) a.push('retry_pos');
  if (order.posOrderId) a.push('print');
  // SkipTheDishes (JET Connect) lets the store report an out-of-stock item after accepting; Skip adjusts the customer's bill.
  // (Not for Skip orders that came through the relay: Skip's API does not know them.)
  if (order.channel === 'skip' && !order.viaHub && ['accepted', 'ready'].includes(order.status)) a.push('report_missing');
  // DoorDash: the order adjustment endpoint (remove / reduce an item after confirming), once DoorDash allowlisted it.
  if (order.channel === 'doordash' && !order.viaHub && doorDashAdjustEnabled() && ['accepted', 'ready'].includes(order.status)) a.push('report_missing');
  // Uber Eats (direct): an item out of stock after accepting goes to the customer (Resolve Fulfillment Issues), and a
  // price change (an add-on the customer asked for, a removed item) is confirmed by the customer (Adjust Order Price).
  if (order.channel === 'uber_eats' && !order.viaHub && order.status === 'accepted') a.push('report_missing', 'adjust_price');
  return a;
}

const ACTION_LABEL: Record<OrderAction, string> = {
  accept: 'Accepted', accept_no_pos: 'Accepted without Clover (entered by hand)', deny: 'Rejected', ready: 'Marked ready', dispatch: 'Handed to courier', complete: 'Completed', cancel: 'Cancelled', retry_pos: 'Sent to Clover', print: 'Printed in kitchen',
  report_missing: 'Reported missing items', adjust_price: 'Price change sent', ack: 'Seen', delay: 'More time',
};

export async function runOrderAction(orderId: string, action: OrderAction, opts: { reason?: string; reasonCode?: CancelReason; actor?: Actor; missing?: Array<{ line: number; quantity: number }>; prepMinutes?: number; delayMinutes?: number; approvedBy?: string; adjust?: { amount: number; reason: UberAdjustReason; customReason?: string } } = {}): Promise<{ order: StoredOrder | null; result: ChannelResult | { ok: boolean; message: string } }> {
  const repo = getRepo();
  const order = await repo.getOrder(orderId);
  if (!order) return { order: null, result: { ok: false, message: 'Order not found.' } };
  return withCaptureBinding(order, () => runOrderActionBound(order, action, opts)).catch(async (error) => {
    if (!(error instanceof ScreenCaptureBindingHold)) throw error;
    return { order: await holdCapturedOrder(order, error.message), result: { ok: false, message: error.message } };
  });
}

async function runOrderActionBound(order: StoredOrder, action: OrderAction, opts: NonNullable<Parameters<typeof runOrderAction>[2]>): ReturnType<typeof runOrderAction> {
  const repo = getRepo();
  // Retry may adopt an existing original receipt. Acknowledgement is local; other actions need the same binding.
  if (action !== 'retry_pos' && action !== 'ack') {
    const held = await captureBindingHold(order);
    if (held) return { order: held, result: { ok: false, message: held.posError ?? new ScreenCaptureBindingHold().message } };
  }
  if (isStoredCloverOperatorTest(order)) return { order, result: { ok: false, message: 'This historical Clover test is read-only.' } };
  const actor = opts.actor ?? { username: 'owner', name: 'Owner', source: 'dashboard' as const };
  const tag = `${CHANNEL_LABELS[order.channel]} #${order.displayId || order.externalOrderId.slice(0, 8)}`;
  const skipHandoff = isSkipHandoffAction(action, order);
  const log = (status: 'success' | 'failed' | 'info', message: string) => logActivity({
    actor: actor.name, source: actor.source, kind: 'order', action, status, channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
    summary: `${skipHandoff ? 'Skip fallback request' : ACTION_LABEL[action]}: ${tag}${opts.reasonCode ? ` — ${CANCEL_REASON_LABELS[opts.reasonCode]}` : opts.reason ? ` — ${opts.reason}` : ''}${opts.approvedBy ? ` (approved by ${opts.approvedBy})` : ''}${status === 'failed' ? ` (failed: ${message})` : ''}`,
  });

  const skipAcceptance = (action === 'accept' || action === 'accept_no_pos') && order.channel === 'skip' && !order.viaHub && !order.viaPos;
  if (skipAcceptance) {
    const notice = await recordedSkipNotice(order);
    if (notice) return { order: notice.order, result: { ok: false, message: holdReason(notice.order) } };
  }
  if (action === 'accept' && order.status === 'new' && acceptNeedsClover(order)) {
    // Nothing is sent to the platform: the kitchen has no Clover order yet.
    return { order, result: { ok: false, message: 'Clover did not receive this order — use "Send to Clover" first. If you entered it in Clover by hand, use "Accept without Clover (entered by hand)".' } };
  }
  if (action === 'ack' && order.status === 'cancelled') {
    if (order.timeline?.cancelSeenAt) return { order, result: { ok: true, message: 'Already seen.' } };
    const updated = await patchTimeline(order, { cancelSeenAt: nowIso(), cancelSeenBy: actor.name });
    await repo.addEvent(order.id, 'cancel_seen', { by: actor.name });
    await log('info', 'cancellation seen in the kitchen');
    return { order: updated, result: { ok: true, message: 'Seen.' } };
  }
  if (action === 'ack') {
    if (order.timeline?.seenAt) return { order, result: { ok: true, message: 'Already seen.' } };
    const updated = await patchTimeline(order, { seenAt: nowIso(), seenBy: actor.name });
    await repo.addEvent(order.id, 'seen', { by: actor.name });
    return { order: updated, result: { ok: true, message: 'Seen.' } };
  }

  if (action === 'delay') {
    const minutes = Math.round(Number(opts.delayMinutes) || 0);
    if (!['accepted', 'ready'].includes(order.status) || minutes < 1 || minutes > 60) return { order, result: { ok: false, message: 'Add 1–60 minutes to an order in the kitchen.' } };
    const base = Math.max(Date.now(), Date.parse(order.timeline?.readyTarget ?? '') || Date.now());
    const readyAt = new Date(base + minutes * 60_000).toISOString();
    const updated = await patchTimeline(order, { readyTarget: readyAt, delayedMinutes: (order.timeline?.delayedMinutes ?? 0) + minutes });
    // Where the platform takes a new ready time by API (Uber Eats), it is sent too; a refusal never undoes the timer.
    const push = !order.viaPos && !order.viaHub && order.status === 'accepted' ? getAdapter(order.channel).updateReadyTime : undefined;
    const sent = push ? await push(order, readyAt).catch((e) => ({ ok: false, status: 'error' as const, message: e instanceof Error ? e.message : String(e) })) : null;
    const told = sent?.ok ? ` ${CHANNEL_LABELS[order.channel]} has the new ready time.` : '';
    await repo.addEvent(order.id, 'delayed', { minutes, by: actor.name, message: `+${minutes} min on the kitchen timer${sent ? (sent.ok ? ` — sent to ${CHANNEL_LABELS[order.channel]}` : ` — ${CHANNEL_LABELS[order.channel]} not updated: ${sent.message}`) : ' (the platform keeps its own estimate)'}` });
    await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action, status: 'success', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id, summary: `+${minutes} min: ${tag}${sent?.ok ? ` (sent to ${CHANNEL_LABELS[order.channel]})` : ''}` });
    return { order: updated, result: { ok: true, message: `+${minutes} min on the kitchen timer.${told || ((order.channel === 'uber_eats' || order.channel === 'doordash') ? ' The courier follows the platform estimate — call support if it is a long delay.' : '')}`.trim() } };
  }

  if (!allowedActions(order).includes(action) && !META_ACTIONS.includes(action)) {
    return { order, result: { ok: false, message: `"${ACTION_LABEL[action]}" is not possible while the order is ${order.status}.` } };
  }

  if (action === 'report_missing') {
    const picks = (opts.missing ?? []).map((m) => ({ line: order.lines[m.line], quantity: Math.max(1, Math.round(m.quantity)) }))
      .filter((m) => m.line && m.quantity <= m.line.quantity);
    if (!picks.length) return { order, result: { ok: false, message: 'Choose the missing item(s) and quantity.' } };
    if (order.channel === 'doordash') {
      // DoorDash: ITEM_REMOVE / ITEM_UPDATE on the order adjustment endpoint (needs the line ids kept from the order).
      const adj = adjustmentFromMissing(order, picks.map((m) => ({ line: order.lines.indexOf(m.line), quantity: m.quantity })));
      if (!adj.items) return { order, result: { ok: false, message: adj.error ?? 'Nothing to adjust.' } };
      const sent = await adjustDoorDashOrder(order, adj.items);
      const at = nowIso();
      const done = sent.ok
        ? await patchTimeline(order, { missingItems: [...(order.timeline?.missingItems ?? []), ...picks.map((m) => ({ name: m.line.name, ref: m.line.externalId, quantity: m.quantity, at }))] })
        : await repo.updateOrder(order.id, { channelError: sent.message });
      const what = picks.map((m) => `${m.quantity}× ${m.line.name}`).join(', ');
      await repo.addEvent(order.id, sent.ok ? 'report_missing' : 'report_missing_failed', { message: `${what}: ${sent.message}`, by: actor.name });
      await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action, status: sent.ok ? 'success' : 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
        summary: `Order adjusted on DoorDash for ${tag}: ${what}${sent.ok ? '' : ` (failed: ${sent.message})`}` });
      if (sent.ok) await mevOnOrderChange(order);
      return { order: done, result: sent };
    }
    if (order.channel === 'uber_eats') {
      // Uber asks the customer (remove the item or cancel); the answer arrives as orders.fulfillment_issues.resolved.
      const res = await reportUberOutOfItems(order, picks.map((m) => m.line), { note: opts.reason });
      const label = picks.map((m) => m.line.name).join(', ');
      const updated = res.ok
        ? await patchTimeline(order, { missingItems: [...(order.timeline?.missingItems ?? []), ...picks.map((m) => ({ name: m.line.name, ref: m.line.externalId, quantity: m.line.quantity, at: nowIso() }))] })
        : await repo.updateOrder(order.id, { channelError: res.message });
      await repo.addEvent(order.id, res.ok ? 'report_missing' : 'report_missing_failed', { message: `${label}: ${res.message}`, by: actor.name });
      await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action, status: res.ok ? 'success' : 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
        summary: `Out of stock sent to Uber Eats for ${tag}: ${label}${res.ok ? '' : ` (failed: ${res.message})`}` });
      return { order: updated, result: res };
    }
    const noPlu = picks.find((m) => !m.line.externalId);
    if (noPlu) return { order, result: { ok: false, message: `"${noPlu.line.name}" has no Skip item reference (PLU), so it cannot be reported by API — use the Skip tablet.` } };
    const res = await reportSkipMissingItems(order, picks.map((m) => ({ plu: m.line.externalId!, missingQuantity: m.quantity })));
    const now = nowIso();
    const updated = res.ok
      ? await patchTimeline(order, { missingItems: [...(order.timeline?.missingItems ?? []), ...picks.map((m) => ({ name: m.line.name, ref: m.line.externalId, quantity: m.quantity, at: now }))] })
      : await repo.updateOrder(order.id, { channelError: res.message });
    const label = picks.map((m) => `${m.quantity}× ${m.line.name}`).join(', ');
    await repo.addEvent(order.id, res.ok ? 'report_missing' : 'report_missing_failed', { message: `${label}: ${res.message}`, by: actor.name });
    await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action, status: res.ok ? 'success' : 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
      summary: `Missing items reported to SkipTheDishes for ${tag}: ${label}${res.ok ? '' : ` (failed: ${res.message})`}` });
    if (res.ok) await mevOnOrderChange(order);
    return { order: updated, result: res };
  }

  if (action === 'adjust_price') {
    if (!opts.adjust) return { order, result: { ok: false, message: 'Enter the amount and the reason.' } };
    const res = await adjustUberOrderPrice(order, opts.adjust);
    if (!res.ok) await repo.updateOrder(order.id, { channelError: res.message });
    await repo.addEvent(order.id, res.ok ? 'adjust_price' : 'adjust_price_failed', { message: res.message, amount: opts.adjust.amount, reason: opts.adjust.reason, by: actor.name });
    await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action, status: res.ok ? 'success' : 'failed', channel: order.channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
      summary: `Price change ${opts.adjust.amount > 0 ? '+' : ''}${opts.adjust.amount} $ (${opts.adjust.reason}) for ${tag}${res.ok ? '' : ` (failed: ${res.message})`}` });
    if (res.ok) await mevOnOrderChange(order);
    return { order: (await repo.getOrder(order.id)) ?? order, result: res };
  }

  if (action === 'retry_pos' || action === 'print') {
    if (action === 'print') {
      const store = await repo.findStore(order.channel, order.channelStoreId);
      const hold = await printRouteHold(order);
      const p = hold || cloverKitchenChanged(order, store)
        ? { ok: false, message: hold ?? (order.doorDashOrderRoute ? DOORDASH_PRINT_ROUTE_HOLD : CLOVER_REPRINT_KITCHEN_CHANGED) }
        : await printKitchenTicket(order.posOrderId!, order.timeline?.posMerchantId ?? store?.cloverMerchantId, order.locationCode);
      await repo.addEvent(order.id, p.ok ? 'printed' : 'print_failed', { message: p.message, manual: true, by: actor.name });
      const updated = await patchTimeline(order, p.ok ? { printedAt: nowIso(), printError: undefined } : { printError: p.message });
      await log(p.ok ? 'success' : 'failed', p.message);
      return { order: updated, result: { ok: p.ok, message: p.message } };
    }
    const sent = await resendToClover(order, { manual: true, by: actor.name });
    const pos = sent.pos;
    let updated: StoredOrder | null = sent.order;
    if (pos.ok) updated = await settleInClover(updated);
    await log(pos.ok ? 'success' : 'failed', pos.ok ? '' : pos.error);
    return { order: updated, result: { ok: pos.ok, message: pos.ok ? (pos.adopted ? `Already in Clover (${pos.posOrderId}) — linked, nothing sent twice.` : `Created in Clover (${pos.posOrderId}).`) : pos.error } };
  }

  const reasonText = opts.reasonCode ? `${CANCEL_REASON_LABELS[opts.reasonCode]}${opts.reason?.trim() ? ` — ${opts.reason.trim()}` : ''}` : opts.reason || (skipHandoff ? 'Restaurant requested Skip tablet fallback' : 'Rejected by restaurant');
  const adapter = actionsFor(order);
  let res: ChannelResult | { ok: boolean; message: string };
  let working = order;
  if ((action === 'accept' || action === 'accept_no_pos') && opts.prepMinutes && opts.prepMinutes >= 5 && opts.prepMinutes <= 120) {
    // The cook's estimate from the pop-up becomes the ready-by target (DoorDash receives it as prep_time).
    working = await patchTimeline(order, { readyTarget: new Date(Date.now() + Math.round(opts.prepMinutes) * 60_000).toISOString() });
  }
  if (order.viaPos) res = { ok: true, message: action === 'ready' ? 'Marked ready in Food Hub only — this order is handled by Clover’s own platform integration.' : 'Marked completed in Food Hub.' };
  else if (action === 'accept' || action === 'accept_no_pos') res = await adapter.acceptOrder(working, order.posOrderId);
  else if (action === 'deny') res = await adapter.denyOrder(order, reasonText);
  else if (action === 'cancel') res = await adapter.cancelOrder(order, opts.reasonCode ?? 'other', opts.reason);
  else if (action === 'ready') res = await adapter.markReady(order, order.posOrderId);
  else if (action === 'complete' && !order.viaHub && getAdapter(order.channel).completeOrder) {
    // Picked up: platforms that want to hear it (Too Good To Go through Deliverect) are told, but a refusal never blocks the kitchen.
    const told = await getAdapter(order.channel).completeOrder!(order).catch((e: unknown) => ({ ok: false, status: 'error' as const, message: e instanceof Error ? e.message : String(e), channel: order.channel }));
    res = { ok: true, message: told.status === 'done' ? `Marked completed in Food Hub. ${told.message}` : told.ok || told.status === 'skipped' ? 'Marked completed in Food Hub.' : `Marked completed in Food Hub (not reported to the platform: ${told.message}).` };
  }
  else res = { ok: true, message: action === 'dispatch' ? 'Handed to the courier.' : 'Marked completed in Food Hub.' };
  // An Uber Eats order our own driver delivers: Uber shows the customer "on the way" / "delivered" (never blocks the kitchen).
  if (!order.viaPos && !order.viaHub && (action === 'dispatch' || action === 'complete') && isUberMerchantDelivery(order)) {
    const told = await setUberRestaurantDeliveryStatus(order.externalOrderId, action === 'dispatch' ? 'started' : 'delivered').catch((e) => ({ ok: false, message: String(e) }));
    res = { ok: true, message: `${res.message} ${told.ok ? 'Uber Eats shows it to the customer.' : `Uber Eats not updated (${told.message}).`}` };
  }

  // On Skip, "reject" hands the order to the Skip tablet (JET backup flow) — it is not cancelled for the customer.
  const nextStatus: OrderStatus = action === 'deny' && order.channel === 'skip' && !order.viaHub ? 'failed' : NEXT_STATUS[action]!;
  const now = nowIso();
  const t: OrderTimeline = {};
  if (res.ok) {
    if (action === 'accept' || action === 'accept_no_pos') Object.assign(t, { acceptedAt: now, acceptedBy: actor.username, seenAt: order.timeline?.seenAt ?? now, seenBy: order.timeline?.seenBy ?? actor.name });
    if (action === 'deny') Object.assign(t, { seenAt: order.timeline?.seenAt ?? now, seenBy: order.timeline?.seenBy ?? actor.name });
    if (opts.approvedBy) t.approvedBy = opts.approvedBy;
    if (action === 'ready') t.readyAt = now;
    if (action === 'dispatch') Object.assign(t, { dispatchedAt: now, readyAt: order.timeline?.readyAt ?? now });
    if (action === 'complete') t.completedAt = now;
    if ((action === 'deny' && nextStatus === 'cancelled') || action === 'cancel') {
      Object.assign(t, { cancelledAt: now, cancelledBy: opts.reasonCode === 'customer_request' ? 'customer' : 'store', cancelStage: order.timeline?.acceptedAt ? 'after_accept' : 'before_accept', cancelReason: reasonText });
    }
  }
  let updated: StoredOrder | null;
  let applySettlement = res.ok;
  if (skipHandoff) {
    const acknowledged = res.ok && 'status' in res && res.status === 'done';
    t.skipHandoffRequest = acknowledged ? 'acknowledged' : 'unconfirmed';
    if (res.ok && !acknowledged) res = { ...res, ok: false, message: 'Skip has not acknowledged the fallback request. Check the Skip tablet.' };
    updated = await repo.patchOrder(order.id, acknowledged ? t : { skipHandoffRequest: 'unconfirmed' },
      { ...(acknowledged ? { status: nextStatus } : {}), channelError: res.message }, (latest) => latest.status === 'new');
    applySettlement = acknowledged && Boolean(updated);
    updated ??= await repo.getOrder(order.id);
  } else if (skipAcceptance) {
    const notice = await recordedSkipNotice(working);
    updated = notice ? null : await repo.patchOrder(order.id, res.ok ? t : {},
      res.ok ? { status: nextStatus, channelError: undefined } : { channelError: res.message }, canRecordAcceptance);
    if (!updated) {
      updated = notice?.order ?? await repo.getOrder(order.id);
      const message = 'The order changed during the Skip acceptance request. Check Skip and the current order before preparing it.';
      await repo.addEvent(order.id, 'needs_attention', { message, response: res.message, by: actor.name });
      return { order: updated, result: { ok: false, message } };
    }
  } else {
    updated = res.ok ? await patchTimeline(working, t, { status: nextStatus, channelError: undefined }) : await repo.updateOrder(order.id, { channelError: res.message });
  }
  const eventType = action === 'accept_no_pos' ? 'accept_without_pos' : action;
  await repo.addEvent(order.id, res.ok ? eventType : `${eventType}_failed`, { message: res.message, reason: reasonText, by: actor.name, ...(action === 'accept_no_pos' ? { note: 'Operator confirmed the order was entered in Clover by hand.' } : {}), ...(opts.approvedBy ? { approvedBy: opts.approvedBy } : {}) });
  // Clover follows the saved lifecycle; a late fallback response cannot change a progressed order.
  if (applySettlement) updated = await settleInClover(updated);
  await log(res.ok ? 'success' : 'failed', res.message);
  return { order: updated, result: res };
}

/** Status changes pushed by a platform (customer cancellation, courier picked up, completed…). */
export async function applyExternalStatus(channel: ChannelKey, externalOrderId: string, platformState: string, detail: Record<string, unknown> = {}) {
  const repo = getRepo();
  let order = await repo.findOrder(channel, externalOrderId);
  if (!order) {
    // Not stored yet (webhooks race the order fetch): keep it for processIncomingOrder instead of dropping it.
    const prev = (await readPending(channel, externalOrderId)) ?? {};
    await repo.setKv(pendingKey(channel, externalOrderId), { ...prev, status: { platformState, detail, at: nowIso() } }).catch(() => undefined);
    // The order may have been inserted while we wrote the note: then apply it now and mark the note consumed.
    order = await repo.findOrder(channel, externalOrderId);
    if (!order) return null;
    await repo.setKv(pendingKey(channel, externalOrderId), { ...prev, status: { platformState, detail, at: nowIso() }, consumedAt: nowIso() }).catch(() => undefined);
  }
  const s = platformState.toLowerCase();
  const status: OrderStatus | null =
    s.includes('cancel') || s.includes('fail') ? 'cancelled'
      : s.includes('complete') || s.includes('deliver') ? 'completed'
        : s.includes('pick') || s.includes('dispatch') ? 'dispatched'
          : s.includes('ready') ? 'ready'
            : s.includes('ack') || s.includes('accept') ? 'accepted'
              : null;
  if (status && status !== order.status) {
    const now = nowIso();
    const t: OrderTimeline = {};
    if (status === 'cancelled') {
      const why = String(detail.reason ?? detail.event ?? '').toLowerCase();
      Object.assign(t, { cancelledAt: now, cancelledBy: why.includes('customer') || why.includes('eater') ? 'customer' : 'platform', cancelStage: order.timeline?.acceptedAt ? 'after_accept' : 'before_accept', cancelReason: String(detail.reason ?? detail.event ?? 'Cancelled on the platform') });
      await logActivity({ actor: CHANNEL_LABELS[channel], source: 'platform', kind: 'order', action: 'platform_cancel', status: 'info', channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
        summary: `${CHANNEL_LABELS[channel]} cancelled #${order.displayId || order.externalOrderId.slice(0, 8)}${t.cancelReason ? ` — ${t.cancelReason}` : ''}` });
    }
    if (status === 'completed') t.completedAt = now;
    if (status === 'dispatched') t.dispatchedAt = now;
    if (status === 'ready') t.readyAt = now;
    if (status === 'accepted') t.acceptedAt = order.timeline?.acceptedAt ?? now;
    const updated = await patchTimeline(order, t, { status });
    order = (await settleInClover(updated)) ?? updated;
  }
  await repo.addEvent(order.id, 'platform_status', { state: platformState, ...detail, at: nowIso() });
  return order; // the order as stored after the update
}
