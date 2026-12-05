import { parseUberOrder } from '@/lib/foodhub/adapters/uber-eats';
import { parseGenericOrder } from '@/lib/foodhub/adapters/partner';
import { parseRelayOrder } from '@/lib/foodhub/adapters/relay';
import { parseSkipOrder } from '@/lib/foodhub/adapters/skip';
import { skipDriverReceipt } from '@/lib/foodhub/webhooks/skip-driver';
import { skipBackupReceipt, skipCancelReceipt } from '@/lib/foodhub/webhooks/skip';
import { logActivity } from '@/lib/foodhub/activity';
import { withPerm } from '@/lib/foodhub/auth';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { doorDashReceiptProposal, inboxSummary, inboxView, inboxVisibleTo, receiveWebhook, replayInboxEntry, runInboxEntry, type InboxKind } from '@/lib/foodhub/inbox';
import { getRepo } from '@/lib/foodhub/repo';
import { can } from '@/lib/foodhub/session';
import type { FoodHubJob } from '@/lib/foodhub/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Webhook inbox (lib/foodhub/inbox.ts): what each platform sent that still needs a look, and Replay.
// GET → counts + open entries (payloads only for the owner, with ?bodies=1: they hold customer names and phones).
// A manager limited to some locations sees and replays only their locations' entries (same rule as the orders list).
export const GET = withPerm('stores:map', async (req, _ctx, actor) => {
  const params = new URL(req.url).searchParams;
  if (params.has('doorDashReceiptProposal')) {
    if (actor.role !== 'owner' || actor.locations?.length || actor.deviceId) return fail('Only the unrestricted owner can verify this DoorDash destination.', 403);
    const proposal = await doorDashReceiptProposal(params.get('doorDashReceiptProposal') ?? '');
    return proposal ? ok({ proposal }) : fail('A unique DoorDash destination could not be proposed for this receipt.', 409);
  }
  const bodies = params.get('bodies') === '1' && can(actor.role, 'admin');
  return ok({ inbox: await inboxSummary({ withBodies: bodies, locations: actor.locations, hideLegacyReview: Boolean(actor.deviceId) }) });
});

/** A kept "unparsed" payload, read again with today's readers: which inbox handler takes it (null = still unreadable). */
function asInbox(job: FoodHubJob): { kind: InboxKind; body: unknown; reference: string | null; id?: string } | null {
  const { channel, reference, request } = job;
  const body: any = request?.body;
  if (channel === 'skip') {
    const reason = job.result?.reason;
    if (request?.notice === 'skip_backup' || (reference && request?.label === `skip failed order ${reference}`)
        || reason === 'Skip backup notice names a different mapped store than the stored order.'
        || reason === 'Skip failed-order notice without order details') {
      const receipt = skipBackupReceipt(body);
      return receipt && (!reference || receipt.reference === reference) ? receipt : null;
    }
    if (reference && request?.label === `skip cancel ${reference}`) {
      const receipt = skipCancelReceipt(body);
      return receipt?.reference === reference ? receipt : null;
    }
  }
  if (channel === 'uber_eats') {
    if (body?.event_type) return { kind: 'uber', body, reference: String(body?.meta?.resource_id || '') || null };
    const o = parseUberOrder(body);
    return o ? { kind: 'order', body: o, reference: o.externalOrderId } : null;
  }
  if (channel === 'doordash') return body && typeof body === 'object' && !('raw' in body) ? { kind: 'doordash', body, reference: String(body?.id || body?.external_order_id || '') || null } : null;
  if (body?.order?.details) {
    const r = parseRelayOrder(body);
    return 'order' in r ? { kind: 'order', body: r.order, reference: r.order.externalOrderId } : null;
  }
  if (channel === 'skip' && body?.driverStatus) {
    // Failed notifications kept by older releases can be replayed against their original kitchen.
    return skipDriverReceipt(body);
  }
  const o = channel === 'skip' ? parseSkipOrder(body) : parseGenericOrder(channel, channel, body);
  return o ? { kind: 'order', body: o, reference: o.externalOrderId } : null;
}

// POST { id } → process an inbox entry again now. POST { jobId } → feed a kept "unparsed" payload through the inbox
// (after a reader was fixed, a store was mapped…). Orders are never duplicated: same platform + order id = same order.
export const POST = withPerm('stores:map', async (req, _ctx, actor) => {
  const b = await readJson(req);
  if ('confirmDoorDashReceiptId' in b || 'confirmedDoorDashRoute' in b) {
    if (actor.role !== 'owner' || actor.locations?.length || actor.deviceId) return fail('Only the unrestricted owner can confirm a DoorDash destination.', 403);
    const { confirmDoorDashReceiptId: id, confirmedDoorDashRoute: confirmed } = b;
    if (b.id || b.jobId || typeof id !== 'string' || !confirmed || typeof confirmed.locationCode !== 'string'
      || (confirmed.merchantId !== null && typeof confirmed.merchantId !== 'string') || typeof confirmed.revision !== 'string') return fail('A verified DoorDash destination and receipt are required.', 400);
    const done = await replayInboxEntry(id, actor, confirmed);
    if (!done) return fail('No inbox entry with that id.', 404);
    return done.status === 'done' ? ok({ entry: inboxView(done) }) : fail('Destination changed or the order could not be released. Review the DoorDash receipt again.', 409);
  }
  if (b.id) {
    const e = await replayInboxEntry(String(b.id), actor);
    if (!e) return fail('No inbox entry with that id.', 404);
    return ok({ entry: inboxView(e) });
  }
  if (b.jobId) {
    const repo = getRepo();
    const job = (await repo.listJobs(500)).find((j) => j.id === String(b.jobId) && j.kind === 'webhook_unparsed');
    if (!job) return fail('No kept payload with that id.', 404);
    const target = asInbox(job);
    if (!target) return fail('Food Hub still cannot read this payload — send it to your developer (nothing was lost).', 422);
    if (!(await inboxVisibleTo({ channel: job.channel, ...target, receivedAt: job.createdAt }, actor.locations))) return fail('No kept payload with that id.', 404);
    const entry = await receiveWebhook({ channel: job.channel, ...target, ...(target.kind === 'skip_backup' && { keptPayload: true, receivedAt: job.createdAt }) });
    const done = await runInboxEntry(entry.id, { replayBy: actor.name });
    if (done?.status === 'done') await repo.updateJob(job.id, { status: 'done', result: { ...(job.result ?? {}), replayedAt: new Date().toISOString(), replayedBy: actor.name, outcome: done.result } });
    await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'unparsed_replayed', status: done?.status === 'done' ? 'success' : 'failed', channel: job.channel,
      summary: `Kept ${job.channel} payload replayed: ${done?.status === 'done' ? done.result : done?.lastError ?? 'failed'}` });
    return ok({ entry: done ? inboxView(done) : null });
  }
  return fail('id or jobId is required');
});
