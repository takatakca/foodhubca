import { withPerm } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';
import { CALL_HISTORY_ID } from '@/lib/foodhub/notify/call-status';
import { compareWatchtowerCallDestination, lookupWatchtowerCall } from '@/lib/foodhub/notify';

export const dynamic = 'force-dynamic';

// The messages outbox spans the account. Only an account-wide administrator may query Twilio for a recorded alert.
const lookup = withPerm('admin', async (req, _ctx, actor) => {
  if (actor.locations.length || actor.deviceId) return fail('This check requires account-wide access.', 403);
  const { searchParams } = new URL(req.url);
  // A server from before destination comparisons rejects a request without the status lookup's id.
  const compare = searchParams.get('compareDestination') === '1';
  if (compare && searchParams.has('id')) return fail('Destination comparison requires a receipt ID.');
  const id = searchParams.get(compare ? 'receiptId' : 'id');
  if (!id || !CALL_HISTORY_ID.test(id)) return fail('A valid message ID is required.');

  const incidentId = searchParams.get('incidentId');
  if (incidentId !== null && !CALL_HISTORY_ID.test(incidentId)) return fail('A valid incident ID is required.');
  if (compare && !incidentId) return fail('An incident ID is required to compare the destination.');
  const result = compare && incidentId
    ? await compareWatchtowerCallDestination(id, incidentId)
    : await lookupWatchtowerCall(id, incidentId ?? undefined);
  if ('checkedAt' in result) return ok({ destination: result });
  if ('status' in result) {
    const outcome = searchParams.get('includeOutcome') === '1' ? result.outcome : undefined;
    return ok({ status: result.status, ...(outcome ? { outcome } : {}) });
  }
  if (result.error === 'not_found') return fail('No recorded alert call is available for this message.', 404);
  if (result.error === 'not_configured') return fail('Twilio call status is not configured.', 503);
  return fail('Twilio call status is unavailable.', 502);
});

export async function GET(req: Request, ctx: unknown) {
  const response = await lookup(req, ctx);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
