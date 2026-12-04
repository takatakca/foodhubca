import { chunk } from '@/lib/foodhub/adapters/common';
import { inScope, withPerm, type AuthUser } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';
import { getDevice } from '@/lib/foodhub/identity/devices';
import { channelsStatus, listOutbox, type OutboxHistoryEntry } from '@/lib/foodhub/notify';
import { CALL_HISTORY_ID } from '@/lib/foodhub/notify/call-status';
import { getRepo } from '@/lib/foodhub/repo';
import { can } from '@/lib/foodhub/session';
import { INCIDENTS } from '@/lib/foodhub/watch/engine';
import type { Incident } from '@/lib/foodhub/watch/types';

export const dynamic = 'force-dynamic';

const MESSAGE_LIMIT = 300;
const INCIDENT_BATCH = 50;
const SCOPED_PAGES = 4;

async function messageScope(actor: AuthUser): Promise<Set<string> | null> {
  if (!actor.deviceId) return actor.locations.length ? new Set(actor.locations) : null;
  const device = await getDevice(actor.deviceId);
  return new Set(device && !device.revoked && device.locationCode && inScope(actor, device.locationCode) ? [device.locationCode] : []);
}

async function historyForKitchens(rows: OutboxHistoryEntry[], locations: ReadonlySet<string>): Promise<OutboxHistoryEntry[]> {
  const linkedIds = rows.map(({ incidentId }) => incidentId)
    .filter((id): id is string => typeof id === 'string' && CALL_HISTORY_ID.test(id));
  const ids = [...new Set(linkedIds)];
  const repo = getRepo();
  const incidents = (await Promise.all(chunk(ids, INCIDENT_BATCH).map((batch) =>
    repo.listDocs<Pick<Incident, 'locationCode'>>(INCIDENTS, { ids: batch, limit: batch.length }),
  ))).flat();
  const allowed = new Set(incidents.filter(({ data }) => data?.locationCode && locations.has(data.locationCode)).map(({ id }) => id));
  // The incident captures the kitchen at the time of the alert. Legacy messages without that evidence are account-wide.
  return rows.filter(({ incidentId }) => incidentId && allowed.has(incidentId));
}

// A kitchen-scoped reader goes back through older pages of the log until its own kitchens fill the list, so newer
// messages from other kitchens cannot hide its history. Bounded to SCOPED_PAGES reads. Each older page starts 1 ms
// after the last row seen, so messages sent in that same millisecond are not skipped; rows already seen are dropped.
async function scopedHistory(locations: ReadonlySet<string>): Promise<OutboxHistoryEntry[]> {
  const seen = new Set<string>();
  const out: OutboxHistoryEntry[] = [];
  let until: string | undefined;
  for (let page = 0; page < SCOPED_PAGES && out.length < MESSAGE_LIMIT; page += 1) {
    const read = await listOutbox(MESSAGE_LIMIT, { until });
    const rows = read.filter(({ id }) => !seen.has(id));
    rows.forEach(({ id }) => seen.add(id));
    out.push(...await historyForKitchens(rows, locations));
    const oldest = Date.parse(read.at(-1)?.at ?? '');
    if (read.length < MESSAGE_LIMIT || !rows.length || !Number.isFinite(oldest)) break;
    until = new Date(oldest + 1).toISOString();
  }
  return out.slice(0, MESSAGE_LIMIT);
}

// Everything the system sent (SMS, calls, emails, chat), recipients masked. Sign-in codes are never stored.
const history = withPerm('stores:map', async (req, _ctx, actor) => {
  const scope = await messageScope(actor);
  const includeCallOutcomes = scope === null && !actor.deviceId && can(actor.role, 'admin') && new URL(req.url).searchParams.get('includeOutcome') === '1';
  const messages = !scope ? await listOutbox(MESSAGE_LIMIT, { includeCallOutcomes })
    : scope.size ? await scopedHistory(scope).catch(() => null) : [];
  if (!messages) return fail('Historique des messages temporairement indisponible. / Message history is temporarily unavailable.', 503);
  return ok({ messages, channels: channelsStatus() });
});

export async function GET(req: Request, ctx: unknown) {
  const response = await history(req, ctx);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
