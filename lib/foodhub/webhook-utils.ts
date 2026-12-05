import crypto from 'node:crypto';
import { after, NextResponse } from 'next/server';
import { logActivity } from './activity';
import { CHANNEL_LABELS, nowIso } from './config';
import { getRepo } from './repo';
import { isDirectSkip } from './skip-order-receipt';
import { uberCourierState } from './courier';
import { isSkipNotice, receiveDoorDashOrder, receiveSkipOrder, receiveWebhook, refuseInboxEntry, runInboxEntry, type InboxKind } from './inbox';
import type { ActivityKind, ChannelKey, CourierStatus, NormalizedOrder } from './types';

/** What to keep when deferred webhook work fails: the platform already got its 2xx and will not retry. */
export interface BackgroundContext { channel: ChannelKey; body?: unknown; reference?: string | null; kind?: ActivityKind }

/**
 * Run work after the HTTP response is sent (platforms need a fast 200), and never let it crash silently:
 * a failure keeps the payload under Channels → Unparsed payloads (Command Center alert) and logs a failed activity entry.
 */
export function background(label: string, work: () => Promise<unknown>, ctx?: BackgroundContext) {
  after(async () => {
    try {
      await work();
    } catch (error) {
      console.error(`[foodhub] ${label} failed:`, error);
      await recordBackgroundFailure(label, error, ctx);
    }
  });
}

/** Persist a deferred-work failure (exported so it can be unit-tested without a request scope). */
export async function recordBackgroundFailure(label: string, error: unknown, ctx?: BackgroundContext) {
  const reason = error instanceof Error ? error.message : String(error);
  let kept = false;
  if (ctx) {
    try {
      await getRepo().addJob({ kind: 'webhook_unparsed', channel: ctx.channel, reference: ctx.reference ?? null, status: 'error', request: { body: ctx.body as Record<string, unknown>, label }, result: { reason } });
      kept = true;
    } catch (e) { console.error(`[foodhub] could not keep failed ${label} payload:`, e); }
  }
  await logActivity({
    actor: ctx ? CHANNEL_LABELS[ctx.channel] : 'Webhook', source: 'platform', kind: ctx?.kind ?? 'settings', action: 'webhook_failed', status: 'failed', channel: ctx?.channel ?? null,
    summary: `${label} failed: ${reason}${kept ? ' — payload kept under Channels → Unparsed payloads' : ''}`, detail: { label, reason, reference: ctx?.reference ?? null },
  });
}

export function unauthorized(channel: ChannelKey) {
  return NextResponse.json({ ok: false, error: `Webhook signature/token check failed for ${channel}.` }, { status: 401 });
}

export function parseJson(raw: string): any | undefined {
  try { return raw ? JSON.parse(raw) : {}; } catch { return undefined; }
}

/**
 * Saves a webhook in the inbox BEFORE the platform gets its answer, then processes it once the answer is sent
 * (inbox.ts: interrupted or failed entries are processed again by the recovery runner, and can be replayed).
 * Returns false when it could not be saved — the route then answers 503 so the platform sends it again (and a copy
 * that did land, with only the database's answer lost, is marked refused: the platform keeps that one).
 */
export async function saveThenProcess(input: { channel: ChannelKey; kind: InboxKind; body: unknown; reference?: string | null; sandbox?: string | null; id?: string; doorDashOrder?: NormalizedOrder }): Promise<boolean> {
  if (input.doorDashOrder && input.kind === 'doordash' && !input.sandbox) {
    try {
      const { entry, start } = await receiveDoorDashOrder(input.body, input.doorDashOrder);
      if (start) after(async () => { await runInboxEntry(entry.id); });
      return true;
    } catch (error) {
      console.error('[foodhub] could not bind the DoorDash order receipt:', error);
      return false;
    }
  }
  const id = input.id ?? crypto.randomUUID();
  const receivedAt = nowIso();
  let entry: Awaited<ReturnType<typeof receiveWebhook>>;
  try {
    entry = await receiveWebhook({ ...input, id, receivedAt });
  } catch (error) {
    console.error(`[foodhub] could not save the ${input.channel} webhook before answering:`, error);
    // A duplicate Skip notice is the same provider observation even after a lost commit acknowledgement.
    if (!isSkipNotice(input.kind)) await refuseInboxEntry(id, receivedAt, error instanceof Error ? error.message : String(error));
    return false;
  }
  if (!isSkipNotice(input.kind) || entry.status === 'received') after(async () => { await runInboxEntry(entry.id, { kind: input.kind }); });
  return true;
}

/** A parsed order (Skip, TGTG, relay, DoorDash): saved first, processed after the answer. False = answer 503. */
export async function queueOrder(order: NormalizedOrder): Promise<boolean> {
  if (isDirectSkip(order)) {
    try {
      const { entry, start } = await receiveSkipOrder(order);
      if (start) after(async () => { await runInboxEntry(entry.id, { kind: entry.kind }); });
      return true;
    } catch (error) {
      console.error('[foodhub] could not retain the first Skip order receipt:', error);
      return false;
    }
  }
  return saveThenProcess({ channel: order.channel, kind: 'order', body: order, reference: order.externalOrderId });
}

/** The platform must send this webhook again: Food Hub could not save it (database unreachable). */
export function retryLater(channel: ChannelKey) {
  return NextResponse.json({ ok: false, error: `Food Hub could not save this ${CHANNEL_LABELS[channel]} webhook — please send it again.` }, { status: 503, headers: { 'Retry-After': '30' } });
}

/** Uber delivery.state_changed (body.meta.status) → courier status; null when the state is not one we map with confidence. */
export function uberDeliveryStatus(state: unknown): CourierStatus | null {
  return uberCourierState(state);
}

/** Keep payloads we could not parse so nothing is silently lost. */
export async function keepUnparsed(channel: ChannelKey, body: unknown, reason: string, reference: string | null = null) {
  await getRepo().addJob({ kind: 'webhook_unparsed', channel, reference, status: 'error', request: { body: body as Record<string, unknown> }, result: { reason } });
}
