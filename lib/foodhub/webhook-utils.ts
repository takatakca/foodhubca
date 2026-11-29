import crypto from 'node:crypto';
import { after, NextResponse } from 'next/server';
import { logActivity } from './activity';
import { CHANNEL_LABELS, nowIso } from './config';
import { getRepo } from './repo';
import { uberCourierState } from './courier';
import { receiveSkipFinal, receiveWebhook, refuseInboxEntry, runInboxEntry, type InboxKind } from './inbox';
import type { ActivityKind, ChannelKey, CourierStatus, NormalizedOrder } from './types';

export const SKIP_FINAL_PICKED_NOTICE = 'skip_final_picked';
type RetainedNotice = typeof SKIP_FINAL_PICKED_NOTICE | 'skip_backup';

/** What to keep when deferred webhook work fails: the platform already got its 2xx and will not retry. */
export interface BackgroundContext { channel: ChannelKey; body?: unknown; reference?: string | null; kind?: ActivityKind; notice?: RetainedNotice }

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
      await getRepo().addJob({
        kind: 'webhook_unparsed', channel: ctx.channel, reference: ctx.reference ?? null, status: 'error',
        request: { body: ctx.body as Record<string, unknown>, label, ...(ctx.notice ? { notice: ctx.notice } : {}) }, result: { reason },
      });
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
export async function saveThenProcess(input: { channel: ChannelKey; kind: InboxKind; body: unknown; reference?: string | null; sandbox?: string | null }): Promise<boolean> {
  const id = crypto.randomUUID();
  const receivedAt = nowIso();
  let entry: Awaited<ReturnType<typeof receiveWebhook>>;
  try {
    entry = await receiveWebhook({ ...input, id, receivedAt });
  } catch (error) {
    console.error(`[foodhub] could not save the ${input.channel} webhook before answering:`, error);
    await refuseInboxEntry(id, receivedAt, error instanceof Error ? error.message : String(error));
    return false;
  }
  after(async () => { await runInboxEntry(entry.id); });
  return true;
}

/** Preserve a previously saved reconciliation even if the response to its insert could not be read. */
export async function saveSkipFinalThenProcess(body: unknown, reference: string, fingerprint: string): Promise<boolean> {
  let id: string | null;
  try {
    id = await receiveSkipFinal(body, reference, fingerprint);
  } catch (error) {
    console.error('[foodhub] could not save the Skip final notice before answering:', error);
    return false;
  }
  if (id) after(async () => { await runInboxEntry(id); });
  return true;
}

/** A parsed order (Skip, TGTG, relay, DoorDash): saved first, processed after the answer. False = answer 503. */
export function queueOrder(order: NormalizedOrder): Promise<boolean> {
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
export async function keepUnparsed(channel: ChannelKey, body: unknown, reason: string, reference: string | null = null, notice?: RetainedNotice) {
  await getRepo().addJob({
    kind: 'webhook_unparsed', channel, reference, status: 'error',
    request: { body: body as Record<string, unknown>, ...(notice ? { notice } : {}) }, result: { reason },
  });
}
