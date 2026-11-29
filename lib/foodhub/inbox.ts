// Webhook inbox — "never lose an order" (docs/MASTER_PLAN.md Phase 1, item 1).
//
// Every platform webhook that carries an order, a cancellation, a courier or a store/menu update is SAVED here before
// Food Hub answers the platform, then processed. So:
//  - the server stopping right after answering loses nothing: the recovery runner (recovery.ts) processes again any
//    entry still "received" after 2 minutes;
//  - a failure (Uber order fetch refused, database hiccup…) is retried by itself after 30 s and 2 min, then waits
//    for a person: Settings → Platforms & Clover → Webhook inbox → Replay;
//  - processing twice is harmless: orders are de-duplicated by platform + order id, statuses only move forward;
//  - an automatic run never cooks a late order: past the platform's answer window (deadline.ts — DoorDash 3 min,
//    Skip 5, Uber 11.5; relay and Too Good To Go: FOODHUB_INBOX_MAX_AGE_MIN, default 30) the platform has cancelled
//    it or sent it to its tablet, so the entry waits for a person (Replay) instead of printing a ticket nobody should
//    make; an entry interrupted again and again (the server stops each time) also goes to a person after
//    MAX_RECOVERY_ATTEMPTS tries.
// When the inbox itself cannot be written (database down), the route answers 503 so the platform sends it again — and
// if the write did land with only its answer lost, that entry is marked "refused" (never swept): the platform kept the
// message (it retries, or its tablet takes the order), so Food Hub must not process it a second time.
//
// Stored in fh_docs, collection "webhook_inbox"; the doc key is the status, so the runner only reads open entries.
import crypto from 'node:crypto';
import { logActivity, type Actor } from './activity';
import { parseRelayStatus, relayTargetStatus } from './adapters/relay';
import { parseSkipCancelNotice } from './adapters/skip';
import { isViaClover } from './adapters/via-clover';
import { CHANNEL_LABELS, nowIso } from './config';
import { deadlineFor, ORDER_DEADLINE_MIN } from './deadline';
import { e2eHookMs } from './e2e-hooks';
import { DOORDASH_INTAKE_ROUTE_REVIEW, DoorDashCloverReceiptNeedsReview, DoorDashIntakePending, DoorDashIntakeRouteNeedsReview } from './order-retry';
import { getRepo } from './repo';
import type { ChannelKey, NormalizedOrder } from './types';
import { UBER_CUSTOMER_ORDER_EDIT, UBER_FULFILLMENT_ISSUE_RESOLVED, UBER_SIGNED_IDENTITY_MISMATCH, UberSignedOrderIdentityMismatch } from './uber-review';

export const INBOX = 'webhook_inbox';
export type InboxKind = 'uber' | 'doordash' | 'order' | 'skip_backup' | 'skip_cancel' | 'skip_final' | 'relay_cancel';
export type InboxStatus = 'received' | 'processing' | 'done' | 'failed' | 'refused';

export interface InboxEntry {
  id: string;
  channel: ChannelKey;
  kind: InboxKind;
  /** Platform order id / event reference, for the list and for search. */
  reference: string | null;
  status: InboxStatus;
  receivedAt: string;
  updatedAt: string;
  attempts: number;
  /** Next automatic try for a failed entry (null = waits for a person). */
  nextAt?: string | null;
  lastError?: string | null;
  result?: string | null;
  orderId?: string | null;
  /**
   * DoorDash only: why this webhook is a DoorDash SANDBOX test (doordash/sandbox.ts), decided when it arrived. A tagged
   * entry is always processed as a test (never the kitchen pipeline), whatever the env says when it is retried or
   * replayed, and the answer-window cutoff never applies to it.
   */
  sandbox?: string | null;
  body: unknown;
}

/** Seconds before each automatic re-try of a failed entry (FOODHUB_INBOX_RETRY_S, default "30,120"). */
function retryDelaysS(): number[] {
  const list = String(process.env.FOODHUB_INBOX_RETRY_S ?? '30,120').split(/[\s,;]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return list.length ? list.slice(0, 5) : [30, 120];
}
/** An entry still "received" / "processing" after this long was interrupted (server stopped): process it again. */
const STUCK_MS = 2 * 60_000;
/** STUCK_MS, or FOODHUB_E2E_INBOX_STUCK_MS in the crash-replay check only (e2e-hooks.ts: refused outside FOODHUB_E2E=1 + NODE_ENV test). */
function stuckMs(): number {
  return e2eHookMs('FOODHUB_E2E_INBOX_STUCK_MS', { min: 1000, max: STUCK_MS }) ?? STUCK_MS;
}
const KEEP_DONE_DAYS = 14;
const UBER_ORDER_NOTIFICATION = /^orders(?:\.scheduled)?\.notification$/;
const UBER_CLOVER_INTAKE_HOLD = 'Uber Eats is linked through Clover. Check the order in Clover before replaying this notification.';
/** Tries before an entry that keeps being interrupted (the server stops each time) is handed to a person. */
export const MAX_RECOVERY_ATTEMPTS = 5;

/** Orders without a platform answer window (relay, Too Good To Go) are not processed automatically after this long. */
export function noDeadlineMaxMs(): number {
  const min = Number(process.env.FOODHUB_INBOX_MAX_AGE_MIN);
  return (Number.isFinite(min) && min > 0 ? min : 30) * 60_000;
}

/** Does this entry carry a new order (vs a cancel, a courier or a store update)? DoorDash is read the way its route reads it. */
async function carriesOrder(e: InboxEntry): Promise<{ placedAt?: string | null; viaHub?: 'relay' } | null> {
  const body = (e.body ?? {}) as Record<string, any>;
  if (e.kind === 'order') return { placedAt: body.placedAt ?? null, viaHub: body.viaHub };
  if (e.kind === 'uber') return UBER_ORDER_NOTIFICATION.test(String(body.event_type ?? '')) ? {} : null;
  // Skip status and reconciliation notices describe existing orders and cannot begin kitchen intake.
  if (e.kind !== 'doordash') return null;
  // A DoorDash sandbox test has no kitchen deadline (the sandbox handler never cooks and never throws): never cut off.
  if (e.sandbox) return null;
  const { doorDashSandboxReason } = await import('./doordash/sandbox');
  // An ambiguous DoorDash order can still be real. Keep its cutoff even if the processing read later succeeds.
  if (await doorDashSandboxReason(body).catch(() => null)) return null;
  const { classifyDoorDash } = await import('./webhooks/doordash');
  const c = classifyDoorDash(body);
  return c.kind === 'order' ? { placedAt: c.order?.placedAt ?? null } : null;
}

/**
 * When automatic runs must stop for an order entry: the platform's answer window (from when the order was placed, else
 * from its arrival here), or FOODHUB_INBOX_MAX_AGE_MIN for orders that have none. Null = not an order.
 */
export async function inboxOrderCutoff(e: InboxEntry): Promise<{ at: number; deadline: boolean } | null> {
  const o = await carriesOrder(e).catch(() => null);
  if (!o) return null;
  const deadline = deadlineFor({ channel: e.channel, createdAt: e.receivedAt, placedAt: o.placedAt ?? null, viaHub: o.viaHub });
  return deadline ? { at: Date.parse(deadline), deadline: true } : { at: Date.parse(e.receivedAt) + noDeadlineMaxMs(), deadline: false };
}

/** The platform store an entry is about (channelStoreId), for a manager limited to some locations. */
export function inboxStoreRef(e: Pick<InboxEntry, 'kind' | 'body'>): string | null {
  const b = (e.body ?? {}) as Record<string, any>;
  let id: unknown;
  switch (e.kind) {
    case 'order': id = b.channelStoreId; break;
    case 'uber': id = b.meta?.user_id ?? b.store_id ?? b.meta?.store_id; break;
    case 'skip_backup': id = b.order?.restaurant?.id; break;
    case 'doordash': id = b.order?.store?.merchant_supplied_id ?? b.store?.merchant_supplied_id; break;
  }
  return id ? String(id) : null;
}

/** Location code per platform store, for location-limited viewers. */
async function storeLocations(): Promise<Map<string, string>> {
  return new Map((await getRepo().listStores()).map((s) => [`${s.channel}:${s.channelStoreId}`, s.locationCode]));
}

type ScopedInboxEntry = Pick<InboxEntry, 'channel' | 'kind' | 'body' | 'orderId' | 'lastError'>;

/** Notices tied to an existing order can be limited to its recorded kitchen rather than a later mapping. */
async function visibleTo(e: ScopedInboxEntry, locations: string[], where: Map<string, string>): Promise<boolean> {
  if (e.kind === 'uber' && e.channel === 'uber_eats') {
    const notice = e.body as { event_type?: unknown; meta?: { resource_id?: unknown; order_id?: unknown } } | null;
    const event = String(notice?.event_type ?? '');
    if (event === UBER_CUSTOMER_ORDER_EDIT || UBER_FULFILLMENT_ISSUE_RESOLVED.test(event)) {
      const reference = notice?.meta?.resource_id || notice?.meta?.order_id;
      const order = reference ? await getRepo().findOrder('uber_eats', String(reference)) : null;
      return Boolean(order?.locationCode && locations.includes(order.locationCode));
    }
  }
  if (e.kind === 'relay_cancel') {
    const notice = parseRelayStatus(e.body);
    const order = notice?.channel === e.channel && await getRepo().findOrder(e.channel, notice.externalOrderId);
    return Boolean(order && order.viaHub === 'relay' && order.locationCode && locations.includes(order.locationCode));
  }
  if (e.kind === 'skip_cancel') {
    const cancellation = parseSkipCancelNotice(e.body);
    const order = cancellation && await getRepo().findOrder('skip', cancellation.externalOrderId);
    return Boolean(order?.locationCode && locations.includes(order.locationCode));
  }
  if (e.kind === 'skip_final') {
    const final = (e.body as { finalPicked?: { id?: unknown; posLocationId?: unknown } } | null)?.finalPicked;
    if (!final?.id || !final.posLocationId) return false;
    const order = await getRepo().findOrder('skip', String(final.id));
    return Boolean(order?.channelStoreId === String(final.posLocationId) && order.locationCode && locations.includes(order.locationCode));
  }
  const store = inboxStoreRef(e);
  if (e.kind === 'doordash' && e.lastError === DOORDASH_INTAKE_ROUTE_REVIEW) {
    const order = e.orderId ? await getRepo().getOrder(e.orderId) : null;
    return Boolean(order?.channel === 'doordash' && !order.viaHub && !order.viaPos && order.channelStoreId === store
      && order.locationCode && locations.includes(order.locationCode));
  }
  if (e.kind === 'skip_backup') {
    const body = e.body as { order?: { orderId?: unknown } } | null;
    const ref = body?.order?.orderId;
    const order = (typeof ref === 'string' || typeof ref === 'number') ? await getRepo().findOrder('skip', String(ref)) : null;
    if (order) return Boolean(store && store === order.channelStoreId && order.locationCode && locations.includes(order.locationCode));
  }
  const loc = where.get(`${e.channel}:${store ?? ''}`);
  return Boolean(loc && locations.includes(loc));
}

type Handler = (body: any, retrying: boolean, receipt: Pick<InboxEntry, 'id' | 'receivedAt'>) => Promise<{ result: string; orderId?: string | null }>;

async function handlerFor(kind: InboxKind, sandbox?: string | null): Promise<Handler> {
  // Tagged as a DoorDash sandbox test when it arrived: the test list only, never processIncomingOrder.
  if (kind === 'doordash' && sandbox) {
    const { handleDoorDashSandboxWebhook } = await import('./webhooks/doordash-sandbox');
    return (body) => handleDoorDashSandboxWebhook(body, sandbox);
  }
  if (kind === 'uber') return (await import('./webhooks/uber')).handleUberWebhook;
  if (kind === 'doordash') return (await import('./webhooks/doordash')).handleDoorDashWebhook;
  if (kind === 'skip_backup') return (await import('./webhooks/skip')).handleSkipBackupWebhook;
  if (kind === 'skip_cancel') return (await import('./webhooks/skip')).handleSkipCancelWebhook;
  if (kind === 'skip_final') {
    const { handleSkipFinalWebhook } = await import('./webhooks/skip');
    return (body, _retrying, receipt) => handleSkipFinalWebhook(body, receipt);
  }
  if (kind === 'relay_cancel') {
    const { applyRelayCancellation } = await import('./pipeline');
    return async (body) => {
      const notice = parseRelayStatus(body);
      if (!notice || relayTargetStatus(notice.state) !== 'cancelled') throw new Error('Invalid relay cancellation.');
      const order = await applyRelayCancellation(notice);
      return { result: order ? `Relay cancellation checked: ${order.status}` : 'Relay cancellation kept for order intake.', orderId: order?.id };
    };
  }
  const { pipelineOutcomeText, processIncomingOrder } = await import('./pipeline');
  return async (body: NormalizedOrder, retrying) => {
    const out = await processIncomingOrder(body, { retrying });
    return { result: pipelineOutcomeText(out), orderId: out.order.id };
  };
}

async function save(e: InboxEntry) {
  await getRepo().putDocs<InboxEntry>(INBOX, [{ id: e.id, key: e.status, at: e.receivedAt, data: e }]);
}

export async function getInboxEntry(id: string): Promise<InboxEntry | null> {
  return (await getRepo().getDoc<InboxEntry>(INBOX, id))?.data ?? null;
}

/** Keep the first durable arrival time and a payload that older inbox runners cannot confuse with an initial order. */
export async function receiveSkipFinal(body: unknown, reference: string, fingerprint: string): Promise<string | null> {
  const id = `skip-final:${fingerprint}`;
  const at = nowIso();
  const entry: InboxEntry = {
    id, channel: 'skip', kind: 'skip_final', reference: reference.slice(0, 200),
    status: 'received', receivedAt: at, updatedAt: at, attempts: 0, body: { finalPicked: body },
  };
  return await getRepo().insertDocIfAbsent(INBOX, { id, key: entry.status, at, data: entry }) ? id : null;
}

function relayCancellationInboxId(channel: ChannelKey, externalOrderId: string): string {
  return `relay-cancel:${crypto.createHash('sha256').update(JSON.stringify([channel, externalOrderId])).digest('hex')}`;
}

/** A signed relay cancellation is an upstream decision. Preserve its first receipt and its place in recovery. */
export async function receiveRelayCancellation(body: unknown, notice: NonNullable<ReturnType<typeof parseRelayStatus>>): Promise<string | null> {
  const { channel, externalOrderId } = notice;
  const id = relayCancellationInboxId(channel, externalOrderId);
  const at = nowIso();
  const entry: InboxEntry = {
    id, channel, kind: 'relay_cancel', reference: externalOrderId.slice(0, 200),
    status: 'received', receivedAt: at, updatedAt: at, attempts: 0, body,
  };
  return await getRepo().insertDocIfAbsent(INBOX, { id, key: entry.status, at, data: entry }) ? id : null;
}

/** Look up this order's precise receipt even when its cancellation worker has never run. */
export async function readRelayCancellation(channel: ChannelKey, externalOrderId: string) {
  const entry = await getInboxEntry(relayCancellationInboxId(channel, externalOrderId));
  if (!entry) return null;
  const notice = parseRelayStatus(entry.body);
  if (entry.kind !== 'relay_cancel' || entry.status === 'refused' || entry.channel !== channel
    || notice?.channel !== channel || notice.externalOrderId !== externalOrderId || relayTargetStatus(notice.state) !== 'cancelled') {
    throw new Error('Stored relay cancellation does not match this order.');
  }
  return notice;
}

/**
 * Saves a webhook before the platform gets its answer. Throws when it cannot be saved: the route answers 503, after
 * refuseInboxEntry with the same id and receivedAt (the write may have landed with only its answer lost).
 */
export async function receiveWebhook(input: { channel: ChannelKey; kind: InboxKind; body: unknown; reference?: string | null; id?: string; receivedAt?: string; sandbox?: string | null }): Promise<InboxEntry> {
  const at = input.receivedAt ?? nowIso();
  // `id`: the platform's own event id when it has one (Uber event_id — adapters/uber-inbox.ts), so a re-delivery is recognised.
  const entry: InboxEntry = { id: input.id || crypto.randomUUID(), channel: input.channel, kind: input.kind, reference: input.reference ? String(input.reference).slice(0, 200) : null, status: 'received', receivedAt: at, updatedAt: at, attempts: 0, ...(input.kind === 'doordash' && input.sandbox ? { sandbox: input.sandbox } : {}), body: input.body };
  await save(entry);
  return entry;
}

/**
 * Food Hub answered 503 because receiveWebhook threw — but the write may have reached the database with only its
 * answer lost. The platform keeps that message (it retries, or its tablet takes the order), so the entry this delivery
 * tried to write is marked refused (never swept), or removed when even that fails. Never throws.
 */
export async function refuseInboxEntry(id: string, receivedAt: string, why: string): Promise<void> {
  try {
    const e = await getInboxEntry(id);
    if (!e || e.receivedAt !== receivedAt || (e.status !== 'received' && e.status !== 'processing')) return;
    await save({ ...e, status: 'refused', nextAt: null, lastError: `Food Hub answered 503 (${why.slice(0, 200)}): the platform kept this message — not processed here.`, updatedAt: nowIso() });
  } catch {
    await getRepo().deleteDocs(INBOX, [id]).catch((err) => console.error(`[foodhub] inbox ${id}: answered 503 but could not mark or remove an entry that may have been saved —`, err));
  }
}

/** Hands an entry to a person: failed, no automatic retry, the reason on the entry and in the activity log (Watchtower). */
async function handToPerson(entry: InboxEntry, reason: string): Promise<InboxEntry> {
  const failed: InboxEntry = { ...entry, status: 'failed', nextAt: null, lastError: reason.slice(0, 500), updatedAt: nowIso() };
  await save(failed).catch((e) => console.error('[foodhub] could not save the inbox entry for a person', e));
  console.warn(`[foodhub] ${entry.channel} webhook ${entry.reference ?? entry.id} kept in the inbox for a person: ${reason}`);
  await logActivity({ actor: CHANNEL_LABELS[entry.channel], source: 'platform', kind: entry.kind === 'order' || entry.kind === 'uber' ? 'order' : 'settings', action: 'webhook_failed', status: 'failed', channel: entry.channel,
    summary: `${CHANNEL_LABELS[entry.channel]} webhook${entry.reference ? ` ${entry.reference}` : ''} not processed automatically: ${reason} — kept in the webhook inbox (Settings → Platforms → Replay)`,
    detail: { inboxId: entry.id, reason } }).catch(() => undefined);
  return failed;
}

/** Evaluate the current intake mode when processing, including entries saved before the switch or replayed by staff. */
function uberOrderIntakeUsesClover(entry: InboxEntry): boolean {
  if (entry.channel !== 'uber_eats' || !isViaClover('uber_eats')) return false;
  const body = (entry.body ?? {}) as Record<string, unknown>;
  if (entry.kind === 'uber') return UBER_ORDER_NOTIFICATION.test(String(body.event_type ?? ''));
  return entry.kind === 'order' && body.viaPos !== 'clover' && body.viaHub !== 'screen';
}

/** Processes one entry (live, retry or Replay). Never throws: the outcome is written on the entry. */
export async function runInboxEntry(id: string, opts: { now?: number; replayBy?: string } = {}): Promise<InboxEntry | null> {
  const now = opts.now ?? Date.now();
  const entry = await getInboxEntry(id);
  if (!entry) return null;
  const terminal = entry.status === 'done' || entry.status === 'refused';
  if (terminal && !opts.replayBy) return entry;
  if (!opts.replayBy && entry.kind === 'doordash' && entry.status === 'failed' && !entry.nextAt
    && entry.lastError === DOORDASH_INTAKE_ROUTE_REVIEW) return entry;
  if (!opts.replayBy && entry.kind === 'uber' && entry.status === 'failed' && !entry.nextAt
    && entry.lastError === UBER_SIGNED_IDENTITY_MISMATCH) return entry;
  if (uberOrderIntakeUsesClover(entry)) {
    const alreadyHeld = entry.status === 'failed' && !entry.nextAt && entry.lastError === UBER_CLOVER_INTAKE_HOLD;
    if (terminal || alreadyHeld) return entry;
    return handToPerson(entry, UBER_CLOVER_INTAKE_HOLD);
  }
  if (!opts.replayBy) {
    // Never a late kitchen ticket from an automatic run: past the answer window the platform has given up on the order.
    const cutoff = await inboxOrderCutoff(entry);
    if (cutoff && now > cutoff.at) {
      const label = CHANNEL_LABELS[entry.channel];
      return handToPerson(entry, cutoff.deadline
        ? `not processed within ${label}'s ${ORDER_DEADLINE_MIN[entry.channel]}-minute answer window — ${label} may have cancelled it or sent it to its tablet; check there before replaying`
        : `not processed within ${Math.round(noDeadlineMaxMs() / 60_000)} minutes — check with ${label} that the order still stands before replaying`);
    }
  }
  const started: InboxEntry = { ...entry, status: 'processing', attempts: entry.attempts + 1, updatedAt: new Date(now).toISOString() };
  await save(started);
  // TEST-ONLY (npm run verify:crash): hold here so the check can kill the server mid-processing. 0 everywhere else —
  // e2e-hooks.ts refuses it outside FOODHUB_E2E=1 + NODE_ENV test/development.
  const holdMs = e2eHookMs('FOODHUB_E2E_PROCESS_DELAY_MS', { max: 120_000 });
  if (holdMs) await new Promise((resolve) => setTimeout(resolve, holdMs));
  try {
    const out = await (await handlerFor(entry.kind, entry.sandbox))(entry.body, entry.attempts > 0, entry);
    const done: InboxEntry = { ...started, status: 'done', nextAt: null, lastError: null, result: out.result, orderId: out.orderId ?? entry.orderId ?? null, updatedAt: nowIso() };
    await save(done);
    if (opts.replayBy) {
      await logActivity({ actor: opts.replayBy, source: 'dashboard', kind: 'settings', action: 'webhook_replayed', status: 'success', channel: entry.channel, orderId: done.orderId ?? null,
        summary: `${CHANNEL_LABELS[entry.channel]} webhook replayed${entry.reference ? ` (${entry.reference})` : ''}: ${out.result}` });
    }
    return done;
  } catch (error) {
    if (error instanceof DoorDashCloverReceiptNeedsReview || error instanceof DoorDashIntakeRouteNeedsReview) {
      return handToPerson({ ...started, orderId: error.orderId }, error.message);
    }
    if (error instanceof UberSignedOrderIdentityMismatch) return handToPerson(started, error.message);
    const reason = error instanceof Error ? error.message : String(error);
    const nextS = retryDelaysS()[started.attempts - 1];
    const nextAt = error instanceof DoorDashIntakePending && (!opts.replayBy || entry.nextAt)
      ? error.retryAt
      : nextS !== undefined && !opts.replayBy ? new Date(Date.now() + nextS * 1000).toISOString() : null;
    const failed: InboxEntry = { ...started, status: 'failed', lastError: reason.slice(0, 500), nextAt, updatedAt: nowIso() };
    await save(failed).catch((e) => console.error('[foodhub] could not save the failed inbox entry', e));
    // Handled, not a crash: the webhook stays in the inbox (retried by itself, or Replay).
    console.warn(`[foodhub] ${entry.channel} webhook ${entry.reference ?? entry.id} kept in the inbox (try ${failed.attempts}${failed.nextAt ? `, next at ${failed.nextAt}` : ', waits for Replay'}): ${reason}`);
    // Logged once per entry when it stops retrying by itself (or on a failed Replay): the Watchtower picks it up.
    if (!failed.nextAt) {
      await logActivity({ actor: opts.replayBy ?? CHANNEL_LABELS[entry.channel], source: opts.replayBy ? 'dashboard' : 'platform', kind: entry.kind === 'order' || entry.kind === 'uber' ? 'order' : 'settings', action: 'webhook_failed', status: 'failed', channel: entry.channel,
        summary: `${CHANNEL_LABELS[entry.channel]} webhook${entry.reference ? ` ${entry.reference}` : ''} could not be processed after ${failed.attempts} tr${failed.attempts > 1 ? 'ies' : 'y'}: ${reason} — kept in the webhook inbox (Settings → Platforms → Replay)`,
        detail: { inboxId: entry.id, reason } }).catch(() => undefined);
    }
    return failed;
  }
}

export interface InboxSweep { processed: number; failed: number }

/** Interrupted entries (still received / processing after 2 min) and failed entries whose retry is due. */
export async function sweepInbox(opts: { now?: number; limit?: number } = {}): Promise<InboxSweep> {
  const now = opts.now ?? Date.now();
  const repo = getRepo();
  const due = await repo.listDueInboxEntries(INBOX, {
    interruptedAt: new Date(now - stuckMs()).toISOString(),
    retryAt: new Date(now).toISOString(),
    limit: opts.limit ?? 20,
  });
  const out: InboxSweep = { processed: 0, failed: 0 };
  for (const e of due) {
    // Interrupted again and again (e.g. a payload that stops the server each time): a person looks at it.
    if (e.status !== 'failed' && e.attempts >= MAX_RECOVERY_ATTEMPTS) {
      await handToPerson(e, `still not processed after ${e.attempts} tries (the last one was interrupted: the server stopped)`);
      out.failed++;
      continue;
    }
    const r = await runInboxEntry(e.id, { now });
    if (r?.status === 'done') out.processed++; else out.failed++;
  }
  // Housekeeping: processed and refused entries are kept two weeks (proof of what each platform sent), then removed.
  const old = await repo.listDocs<InboxEntry>(INBOX, { keys: ['done', 'refused'], until: new Date(now - KEEP_DONE_DAYS * 86400_000).toISOString(), limit: 500 }).catch(() => []);
  if (old.length) await repo.deleteDocs(INBOX, old.map((d) => d.id)).catch(() => undefined);
  return out;
}

export interface InboxSummary { received: number; stuck: number; failed: number; waiting: number; lastAt: string | null; entries: InboxEntry[] }

/**
 * For Settings → Platforms (entries that need a look) and /api/health (counts). `locations`: the viewer's location
 * limit (empty = all) — the same rule as the orders list.
 */
export async function inboxSummary(opts: { now?: number; withBodies?: boolean; locations?: string[] } = {}): Promise<InboxSummary> {
  const now = opts.now ?? Date.now();
  const repo = getRepo();
  let open = (await repo.listDocs<InboxEntry>(INBOX, { keys: ['received', 'processing', 'failed'], limit: 500 })).map((d) => d.data);
  const locations = opts.locations;
  if (locations?.length) {
    const where = await storeLocations();
    const allowed: InboxEntry[] = [];
    // Follow-ups may need an order lookup. Keep those reads bounded on a large inbox.
    for (let offset = 0; offset < open.length; offset += 25) {
      const entries = open.slice(offset, offset + 25);
      const visibility = await Promise.all(entries.map((entry) => visibleTo(entry, locations, where)));
      allowed.push(...entries.filter((_entry, index) => visibility[index]));
    }
    open = allowed;
  }
  const recent = (await repo.listDocs<InboxEntry>(INBOX, { since: new Date(now - 86400_000).toISOString(), limit: 1 })).map((d) => d.data);
  const stuckAfter = stuckMs();
  const stuck = open.filter((e) => e.status !== 'failed' && now - Date.parse(e.updatedAt) >= stuckAfter).length;
  const failed = open.filter((e) => e.status === 'failed');
  return {
    received: open.filter((e) => e.status !== 'failed').length,
    stuck,
    failed: failed.filter((e) => !e.nextAt).length,
    waiting: failed.filter((e) => e.nextAt).length,
    lastAt: recent[0]?.receivedAt ?? null,
    entries: open.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 50).map((e) => (opts.withBodies ? e : { ...e, body: undefined })),
  };
}

/** Can a viewer limited to `locations` (empty = all) see / replay this entry or payload? */
export async function inboxVisibleTo(e: ScopedInboxEntry, locations: string[] | undefined): Promise<boolean> {
  return !locations?.length || visibleTo(e, locations, await storeLocations());
}

/** Owner / manager: process an entry again now (after fixing a mapping, a key, or once the platform is back). */
export async function replayInboxEntry(id: string, actor: Actor & { locations?: string[] }): Promise<InboxEntry | null> {
  const e = await getInboxEntry(id);
  if (!e) return null;
  // A manager limited to some locations replays only their locations' entries (same rule as the list).
  if (!(await inboxVisibleTo(e, actor.locations))) return null;
  if (e.status === 'processing' && Date.now() - Date.parse(e.updatedAt) < stuckMs()) return e;
  return runInboxEntry(id, { replayBy: actor.name });
}
