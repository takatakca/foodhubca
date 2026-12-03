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
import { isViaClover } from './adapters/via-clover';
import { CHANNEL_LABELS, nowIso } from './config';
import { deadlineFor, ORDER_DEADLINE_MIN } from './deadline';
import { e2eHookMs } from './e2e-hooks';
import { getRepo, type Doc, type DocFilter } from './repo';
import { matchesSkipReceipt, SKIP_LIFECYCLE_INBOX } from './skip-cancel-receipt';
import { getLegacySkipReceipt, getSkipOrderReceipt, isDirectSkip, matchesSkipOrderReceipt, firstSkipIntakeRoute, skipFallbackDestination, SKIP_CLOVER_INTAKE_HOLD, SKIP_LEGACY_ROUTE,
  SKIP_ORDER_INBOX, SKIP_ORDER_PREFIX, SKIP_ROUTE_CHANGED, skipOrderReceiptId, SkipOrderRouteChanged, type SkipOrderReceipt } from './skip-order-receipt';
import type { ChannelKey, NormalizedOrder, SkipOrderRoute } from './types';

export const INBOX = 'webhook_inbox';
// Earlier releases treat unfamiliar inbox kinds as new orders. Keep driver notices invisible to their recovery runner.
const SKIP_DRIVER_INBOX = 'skip_driver_inbox';
const DRIVER_PREFIX = 'skip-driver:';
const inboxes = [INBOX, SKIP_DRIVER_INBOX, SKIP_LIFECYCLE_INBOX, SKIP_ORDER_INBOX];
export type InboxKind = 'uber' | 'doordash' | 'order' | 'skip_order' | 'skip_driver' | 'skip_backup' | 'skip_cancel';

export function isSkipNotice(kind: InboxKind) {
  return kind === 'skip_driver' || kind === 'skip_cancel' || kind === 'skip_backup';
}

function atomicReceipt(kind: InboxKind) {
  return kind === 'skip_order' || isSkipNotice(kind);
}

function inboxForKind(kind: InboxKind) {
  if (kind === 'skip_order') return SKIP_ORDER_INBOX;
  if (kind === 'skip_driver') return SKIP_DRIVER_INBOX;
  if (kind === 'skip_cancel' || kind === 'skip_backup') return SKIP_LIFECYCLE_INBOX;
  return INBOX;
}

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
  skipRoute?: SkipOrderRoute | null;
  skipViaClover?: true;
  revision?: string;
  skipRedeliveryConfirmed?: true;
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
  if (isSkipNotice(e.kind)) return null;
  if (e.kind === 'order' || e.kind === 'skip_order') return { placedAt: body.placedAt ?? null, viaHub: body.viaHub };
  if (e.kind === 'uber') return UBER_ORDER_NOTIFICATION.test(String(body.event_type ?? '')) ? {} : null;
  // A DoorDash sandbox test has no kitchen deadline (the sandbox handler never cooks and never throws): never cut off.
  if (e.sandbox) return null;
  const { doorDashSandboxReason } = await import('./doordash/sandbox');
  if (await doorDashSandboxReason(body)) return null;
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
  if (e.kind === 'skip_driver' || e.kind === 'skip_cancel') return null;
  const b = (e.body ?? {}) as Record<string, any>;
  const id = e.kind === 'skip_backup' ? b.order?.restaurant?.id
    : e.kind === 'order' || e.kind === 'skip_order' ? b.channelStoreId
    : e.kind === 'uber' ? b.meta?.user_id ?? b.store_id ?? b.meta?.store_id
      : b.order?.store?.merchant_supplied_id ?? b.store?.merchant_supplied_id;
  return id ? String(id) : null;
}

/** Location code per platform store, for location-limited viewers. */
async function storeLocations(): Promise<Map<string, string>> {
  return new Map((await getRepo().listStores()).map((s) => [`${s.channel}:${s.channelStoreId}`, s.locationCode]));
}

/** A manager limited to some locations sees an entry when its store is mapped to one of them; unmapped stores only the unrestricted. */
async function visibleTo(e: Pick<InboxEntry, 'channel' | 'kind' | 'body' | 'skipRoute'> & { receivedAt?: string }, locations: string[] | undefined, where: Map<string, string>): Promise<boolean> {
  if (!locations?.length) return true;
  if (e.kind === 'skip_order') return Boolean(e.skipRoute && locations.includes(e.skipRoute.locationCode));
  if (e.kind === 'order' && isDirectSkip(e.body as NormalizedOrder)) return false;
  if (isSkipNotice(e.kind)) {
    const body = e.body as { orderID?: string; order?: { orderId?: string } } | null;
    if (e.kind === 'skip_backup') {
      const restaurant = inboxStoreRef(e);
      if (!restaurant || !body?.order?.orderId) return false;
      const destination = await skipFallbackDestination({ externalOrderId: String(body.order.orderId), channelStoreId: restaurant }, e);
      return Boolean(destination?.locationCode && locations.includes(destination.locationCode));
    }
    const reference = body?.orderID;
    if (!reference) return false;
    const order = await getRepo().findOrder('skip', String(reference));
    if (order) return Boolean(!order.viaHub && !order.viaPos && order.locationCode && locations.includes(order.locationCode));
    const received = await getSkipOrderReceipt(String(reference));
    return Boolean(received?.skipRoute && locations.includes(received.skipRoute.locationCode));
  }
  const loc = where.get(`${e.channel}:${inboxStoreRef(e) ?? ''}`);
  return Boolean(loc && locations.includes(loc));
}

type Handler = (body: any) => Promise<{ result: string; orderId?: string | null }>;

async function handlerFor(kind: InboxKind, sandbox?: string | null, skipRoute?: SkipOrderRoute | null, resumeHeld = false): Promise<Handler> {
  // Tagged as a DoorDash sandbox test when it arrived: the test list only, never processIncomingOrder.
  if (kind === 'doordash' && sandbox) {
    const { handleDoorDashSandboxWebhook } = await import('./webhooks/doordash-sandbox');
    return (body) => handleDoorDashSandboxWebhook(body, sandbox);
  }
  if (kind === 'skip_driver') return (await import('./webhooks/skip-driver')).handleSkipDriver;
  if (kind === 'skip_cancel') return (await import('./webhooks/skip')).handleSkipCancellation;
  if (kind === 'skip_backup') return (await import('./webhooks/skip')).handleSkipBackup;
  if (kind === 'uber') return (await import('./webhooks/uber')).handleUberWebhook;
  if (kind === 'doordash') return (await import('./webhooks/doordash')).handleDoorDashWebhook;
  const { pipelineOutcomeText, processIncomingOrder } = await import('./pipeline');
  return async (body: NormalizedOrder) => {
    // The pipeline annotates normalized lines. Leave the signed payload intact for subsequent compare-and-swap writes.
    const out = await processIncomingOrder(kind === 'skip_order' ? structuredClone(body) : body, { skipRoute, resumeHeld });
    return { result: pipelineOutcomeText(out), orderId: out.order.id };
  };
}

function inboxForId(id: string) {
  if (id.startsWith(SKIP_ORDER_PREFIX)) return SKIP_ORDER_INBOX;
  if (id.startsWith(DRIVER_PREFIX)) return SKIP_DRIVER_INBOX;
  if (id.startsWith('skip-cancel:') || id.startsWith('skip-backup:')) return SKIP_LIFECYCLE_INBOX;
  return INBOX;
}

function validInboxRow(collection: string, doc: Doc<InboxEntry>, id = doc.id) {
  // A lifecycle kind in another collection is never a signed lifecycle receipt.
  if (collection === SKIP_LIFECYCLE_INBOX) return matchesSkipReceipt(doc, id);
  if (collection === SKIP_ORDER_INBOX) return matchesSkipOrderReceipt(doc, id);
  return doc.data?.kind !== 'skip_order' && doc.data?.kind !== 'skip_cancel' && doc.data?.kind !== 'skip_backup';
}

async function listAcrossInboxes(filter: DocFilter) {
  const results = await Promise.all(inboxes.map(async (collection) => {
    const docs = await getRepo().listDocs<InboxEntry>(collection, filter);
    return docs.filter((doc) => validInboxRow(collection, doc)).map((doc) => doc.data);
  }));
  return results.flat();
}

async function save(e: InboxEntry, expected?: InboxEntry): Promise<boolean> {
  const repo = getRepo();
  const collection = inboxForKind(e.kind);
  if (e.kind === 'skip_order') {
    if (!expected) return false;
    // A receipt can contain a large customer order. Compare a short revision and status in the PostgREST URL.
    e.revision = crypto.randomUUID();
    const doc = { id: e.id, key: e.status, at: e.receivedAt, data: { ...e, revision: e.revision } };
    return repo.replaceDocRevision(collection, doc, expected.revision ?? null, expected.status);
  }
  const doc = { id: e.id, key: e.status, at: e.receivedAt, data: e };
  if (isSkipNotice(e.kind) && expected) return repo.replaceDocIfUnchanged(collection, doc, expected);
  await repo.putDocs<InboxEntry>(collection, [doc]);
  return true;
}

export async function getInboxEntry(id: string, kind?: InboxKind): Promise<InboxEntry | null> {
  const collection = kind ? inboxForKind(kind) : inboxForId(id);
  const doc = await getRepo().getDoc<InboxEntry>(collection, id);
  return doc && validInboxRow(collection, doc, id) && (!kind || doc.data.kind === kind) ? doc.data : null;
}

/**
 * Saves a webhook before the platform gets its answer. Throws when it cannot be saved: the route answers 503, after
 * refuseInboxEntry with the same id and receivedAt (the write may have landed with only its answer lost).
 */
export async function receiveWebhook(input: { channel: ChannelKey; kind: InboxKind; body: unknown; keptPayload?: boolean; reference?: string | null; id?: string; receivedAt?: string; sandbox?: string | null }): Promise<InboxEntry> {
  const at = input.receivedAt ?? nowIso();
  // `id`: the platform's own event id when it has one (Uber event_id — adapters/uber-inbox.ts), so a re-delivery is recognised.
  const entry: InboxEntry = { id: input.id || crypto.randomUUID(), channel: input.channel, kind: input.kind, reference: input.reference ? (isSkipNotice(input.kind) ? String(input.reference) : String(input.reference).slice(0, 200)) : null, status: 'received', receivedAt: at, updatedAt: at, attempts: 0, ...(input.kind === 'doordash' && input.sandbox ? { sandbox: input.sandbox } : {}), body: input.body };
  if (isSkipNotice(input.kind)) {
    const collection = inboxForKind(input.kind);
    if (inboxForId(entry.id) !== collection) throw new Error('Missing Skip notification receipt ID.');
    const doc = { id: entry.id, key: 'received', at, data: entry };
    if (!validInboxRow(collection, doc)) throw new Error('Skip notification does not match its receipt ID.');
    if (entry.kind === 'skip_backup') {
      const existing = await getInboxEntry(entry.id, entry.kind);
      if (existing) return existing;
      // A job replayed from an older server has no evidence of the kitchen when the notice arrived.
      if (!input.keptPayload) {
        const restaurant = inboxStoreRef(entry);
        entry.skipRoute = restaurant && entry.reference
          ? await firstSkipIntakeRoute({ externalOrderId: entry.reference, channelStoreId: restaurant }, 'backup') : null;
      }
    }
    const inserted = await getRepo().insertDocIfNew(collection, doc);
    if (inserted) return entry;
    const original = await getInboxEntry(entry.id);
    if (!original || original.kind !== input.kind) throw new Error('Could not reload the Skip notification receipt.');
    return original;
  }
  await save(entry);
  return entry;
}

/** An acknowledged redelivery owns the ready receipt too. A first writer that lost its response can only revoke its own revision. */
async function acknowledgeExistingSkipOrder(entry: SkipOrderReceipt): Promise<{ entry: InboxEntry; start: boolean }> {
  if (entry.status === 'received' && !entry.skipRedeliveryConfirmed) {
    const shared: SkipOrderReceipt = { ...entry, skipRedeliveryConfirmed: true };
    if (await save(shared, entry)) return { entry: shared, start: false };
    const current = await getSkipOrderReceipt(entry.reference);
    if (!current || current.status === 'refused' || (current.status === 'received' && !current.skipRedeliveryConfirmed)) {
      throw new Error('Skip order receipt could not be confirmed.');
    }
    return { entry: current, start: false };
  }
  return { entry, start: false };
}

/**
 * The immutable receipt owns the first payload and route. A refused reservation cannot be picked up by recovery
 * until its origin is durable and a delivery has successfully made it runnable.
 */
export async function receiveSkipOrder(order: NormalizedOrder): Promise<{ entry: InboxEntry; start: boolean }> {
  const repo = getRepo();
  const reference = order.externalOrderId;
  let original = await getSkipOrderReceipt(reference);
  if (!original) {
    const legacy = await getLegacySkipReceipt(reference);
    if (legacy) {
      if ((legacy.body as NormalizedOrder).channelStoreId !== order.channelStoreId) throw new SkipOrderRouteChanged();
      return { entry: legacy, start: false };
    }
    const at = nowIso();
    const skipRoute = await firstSkipIntakeRoute(order, 'ordinary');
    const entry: SkipOrderReceipt = { id: skipOrderReceiptId(reference), channel: 'skip', kind: 'skip_order', reference,
      status: 'refused', revision: crypto.randomUUID(), receivedAt: at, updatedAt: at, attempts: 0, body: order, skipRoute, ...(isViaClover('skip') && { skipViaClover: true }) };
    await repo.insertDocIfNew(SKIP_ORDER_INBOX, { id: entry.id, key: entry.status, at, data: entry });
    original = await getSkipOrderReceipt(reference);
  }
  if (!original || original.body.channelStoreId !== order.channelStoreId) throw new SkipOrderRouteChanged();
  if (original.status !== 'refused') return acknowledgeExistingSkipOrder(original);
  const ready: SkipOrderReceipt = { ...original, updatedAt: nowIso(), status: 'received' };
  try {
    if (await save(ready, original)) return { entry: ready, start: true };
  } catch (error) {
    // A lost write acknowledgement may have left a runnable receipt; acknowledge that committed delivery.
    const saved = await getSkipOrderReceipt(reference).catch(() => null);
    if (saved && saved.status !== 'refused') return { entry: saved, start: saved.status === 'received' };
    await save({ ...original }, ready).catch(() => false);
    throw error;
  }
  const saved = await getSkipOrderReceipt(reference);
  if (!saved || saved.status === 'refused') throw new Error('Skip order receipt could not be made ready.');
  return acknowledgeExistingSkipOrder(saved);
}

/**
 * Food Hub answered 503 because receiveWebhook threw — but the write may have reached the database with only its
 * answer lost. The platform keeps that message (it retries, or its tablet takes the order), so the entry this delivery
 * tried to write is marked refused (never swept), or removed when even that fails. Never throws.
 */
export async function refuseInboxEntry(id: string, receivedAt: string, why: string): Promise<void> {
  try {
    const e = (await getRepo().getDoc<InboxEntry>(INBOX, id))?.data;
    if (!e || e.receivedAt !== receivedAt || (e.status !== 'received' && e.status !== 'processing')) return;
    await save({ ...e, status: 'refused', nextAt: null, lastError: `Food Hub answered 503 (${why.slice(0, 200)}): the platform kept this message — not processed here.`, updatedAt: nowIso() });
  } catch {
    await getRepo().deleteDocs(INBOX, [id]).catch((err) => console.error(`[foodhub] inbox ${id}: answered 503 but could not mark or remove an entry that may have been saved —`, err));
  }
}

/** Hands an entry to a person: failed, no automatic retry, the reason on the entry and in the activity log (Watchtower). */
async function handToPerson(entry: InboxEntry, reason: string): Promise<InboxEntry> {
  const failed: InboxEntry = { ...entry, status: 'failed', nextAt: null, lastError: reason.slice(0, 500), updatedAt: nowIso() };
  const stored = await save(failed, entry).catch((e) => {
    console.error('[foodhub] could not save the inbox entry for a person', e);
    return !atomicReceipt(entry.kind);
  });
  if (!stored) return await getInboxEntry(entry.id, entry.kind) ?? entry;
  console.warn(`[foodhub] ${entry.channel} webhook ${entry.reference ?? entry.id} kept in the inbox for a person: ${reason}`);
  await logActivity({ actor: CHANNEL_LABELS[entry.channel], source: 'platform', kind: entry.kind === 'doordash' ? 'settings' : 'order', action: 'webhook_failed', status: 'failed', channel: entry.channel,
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
export async function runInboxEntry(id: string, opts: { now?: number; replayBy?: string; kind?: InboxKind } = {}): Promise<InboxEntry | null> {
  const now = opts.now ?? Date.now();
  const entry = await getInboxEntry(id, opts.kind);
  if (!entry) return null;
  const terminal = entry.status === 'done' || entry.status === 'refused';
  if (terminal && (!opts.replayBy || atomicReceipt(entry.kind))) return entry;
  if (atomicReceipt(entry.kind) && entry.status === 'processing' && now - Date.parse(entry.updatedAt) < stuckMs()) return entry;
  if (entry.kind === 'order' && isDirectSkip(entry.body as NormalizedOrder)) {
    if (terminal || (entry.status === 'failed' && entry.lastError === SKIP_LEGACY_ROUTE)) return entry;
    return handToPerson(entry, SKIP_LEGACY_ROUTE);
  }
  if (entry.kind === 'skip_order') {
    if (!opts.replayBy && entry.status === 'failed' && !entry.nextAt) return entry;
    if (entry.skipViaClover || isViaClover('skip')) {
      if (entry.status === 'failed' && entry.lastError === SKIP_CLOVER_INTAKE_HOLD) return entry;
      return handToPerson(entry, SKIP_CLOVER_INTAKE_HOLD);
    }
  }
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
  if (!(await save(started, entry))) {
    const current = await getInboxEntry(id, entry.kind);
    // A duplicate can confirm this same delivery while the first worker claims it. Claim the shared revision once.
    if (entry.kind === 'skip_order' && !entry.skipRedeliveryConfirmed && current?.skipRedeliveryConfirmed && current.status === 'received') {
      return runInboxEntry(id, opts);
    }
    return current;
  }
  // TEST-ONLY (npm run verify:crash): hold here so the check can kill the server mid-processing. 0 everywhere else —
  // e2e-hooks.ts refuses it outside FOODHUB_E2E=1 + NODE_ENV test/development.
  const holdMs = e2eHookMs('FOODHUB_E2E_PROCESS_DELAY_MS', { max: 120_000 });
  if (holdMs) await new Promise((resolve) => setTimeout(resolve, holdMs));
  try {
    const resumeHeld = Boolean(opts.replayBy && entry.kind === 'skip_order' && entry.status === 'failed' && entry.lastError === SKIP_ROUTE_CHANGED);
    const out = await (await handlerFor(entry.kind, entry.sandbox, entry.skipRoute, resumeHeld))(entry.body);
    const done: InboxEntry = { ...started, status: 'done', nextAt: null, lastError: null, result: out.result, orderId: out.orderId ?? entry.orderId ?? null, updatedAt: nowIso() };
    if (!(await save(done, started))) return getInboxEntry(id, entry.kind);
    if (opts.replayBy) {
      await logActivity({ actor: opts.replayBy, source: 'dashboard', kind: 'settings', action: 'webhook_replayed', status: 'success', channel: entry.channel, orderId: done.orderId ?? null,
        summary: `${CHANNEL_LABELS[entry.channel]} webhook replayed${entry.reference ? ` (${entry.reference})` : ''}: ${out.result}` });
    }
    return done;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (error instanceof SkipOrderRouteChanged) return handToPerson(started, error.message);
    const nextS = retryDelaysS()[started.attempts - 1];
    const failed: InboxEntry = { ...started, status: 'failed', lastError: reason.slice(0, 500), nextAt: nextS !== undefined && !opts.replayBy ? new Date(Date.now() + nextS * 1000).toISOString() : null, updatedAt: nowIso() };
    const stored = await save(failed, started).catch((e) => {
      console.error('[foodhub] could not save the failed inbox entry', e);
      return !atomicReceipt(entry.kind);
    });
    if (!stored) return getInboxEntry(id, entry.kind);
    // Handled, not a crash: the webhook stays in the inbox (retried by itself, or Replay).
    console.warn(`[foodhub] ${entry.channel} webhook ${entry.reference ?? entry.id} kept in the inbox (try ${failed.attempts}${failed.nextAt ? `, next at ${failed.nextAt}` : ', waits for Replay'}): ${reason}`);
    // Logged once per entry when it stops retrying by itself (or on a failed Replay): the Watchtower picks it up.
    if (!failed.nextAt) {
      await logActivity({ actor: opts.replayBy ?? CHANNEL_LABELS[entry.channel], source: opts.replayBy ? 'dashboard' : 'platform', kind: entry.kind === 'doordash' ? 'settings' : 'order', action: 'webhook_failed', status: 'failed', channel: entry.channel,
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
  const open = await listAcrossInboxes({ keys: ['received', 'processing', 'failed'], limit: 500 });
  const stuck = stuckMs();
  const due = open.filter((e) => (e.status === 'failed' ? Boolean(e.nextAt) && Date.parse(e.nextAt!) <= now : now - Date.parse(e.updatedAt) >= stuck))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
    .slice(0, opts.limit ?? 20);
  const out: InboxSweep = { processed: 0, failed: 0 };
  for (const e of due) {
    // Interrupted again and again (e.g. a payload that stops the server each time): a person looks at it.
    if (e.status !== 'failed' && e.attempts >= MAX_RECOVERY_ATTEMPTS) {
      await handToPerson(e, `still not processed after ${e.attempts} tries (the last one was interrupted: the server stopped)`);
      out.failed++;
      continue;
    }
    const r = await runInboxEntry(e.id, { now, kind: e.kind });
    if (r?.status === 'done') out.processed++; else out.failed++;
  }
  // Housekeeping: processed and refused entries are kept two weeks (proof of what each platform sent), then removed.
  await Promise.all(inboxes.map(async (collection) => {
    const old = await repo.listDocs<InboxEntry>(collection, { keys: ['done', 'refused'], until: new Date(now - KEEP_DONE_DAYS * 86400_000).toISOString(), limit: 500 }).catch(() => []);
    const expired = old.filter((doc) => validInboxRow(collection, doc)).map((doc) => doc.id);
    if (expired.length) await repo.deleteDocs(collection, expired).catch(() => undefined);
  }));
  return out;
}

export interface InboxSummary { received: number; stuck: number; failed: number; waiting: number; lastAt: string | null; entries: InboxEntry[] }

/**
 * For Settings → Platforms (entries that need a look) and /api/health (counts). `locations`: the viewer's location
 * limit (empty = all) — the same rule as the orders list.
 */
export async function inboxSummary(opts: { now?: number; withBodies?: boolean; locations?: string[] } = {}): Promise<InboxSummary> {
  const now = opts.now ?? Date.now();
  let open = await listAcrossInboxes({ keys: ['received', 'processing', 'failed'], limit: 500 });
  if (opts.locations?.length) {
    const where = await storeLocations();
    const allowed = await Promise.all(open.map((e) => visibleTo(e, opts.locations, where)));
    open = open.filter((_, i) => allowed[i]);
  }
  const recent = (await listAcrossInboxes({ since: new Date(now - 86400_000).toISOString(), limit: 1 })).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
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
export async function inboxVisibleTo(e: Pick<InboxEntry, 'channel' | 'kind' | 'body' | 'skipRoute'> & { receivedAt?: string }, locations: string[] | undefined): Promise<boolean> {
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
