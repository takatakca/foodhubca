import { withPerm } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';
import { listWatchtowerCallOutcomes, maskedHistoryPhone, OUTBOX, type OutboxEntry } from '@/lib/foodhub/notify';
import { CALL_HISTORY_ID, watchtowerCallSid, type WatchtowerCallReceipt } from '@/lib/foodhub/notify/call-status';
import { getRepo } from '@/lib/foodhub/repo';

export const dynamic = 'force-dynamic';

const history = withPerm('admin', async (req, _ctx, actor) => {
  if (actor.locations.length || actor.deviceId) return fail('This check requires account-wide access.', 403);
  const incidentId = new URL(req.url).searchParams.get('incidentId');
  if (!incidentId || !CALL_HISTORY_ID.test(incidentId)) return fail('A valid incident ID is required.');

  // The outbox indexes messages by their incident before the history limit is applied.
  const rows = await getRepo().listDocs<OutboxEntry>(OUTBOX, { keys: [incidentId] });
  const accepted = rows.filter(({ id, data }) => data?.id === id && data.incidentId === incidentId && watchtowerCallSid(data));
  const outcomes = await listWatchtowerCallOutcomes(accepted);
  const receipts: WatchtowerCallReceipt[] = accepted.map(({ id, data }) => {
    const destination = typeof data.to === 'string' ? data.to : '';
    const outcome = outcomes.get(id);
    return { id, at: data.at, to: maskedHistoryPhone(destination), ...(outcome ? { outcome } : {}) };
  });
  return ok({ receipts });
});

export async function GET(req: Request, ctx: unknown) {
  const response = await history(req, ctx);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
