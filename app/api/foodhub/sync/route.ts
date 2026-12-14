import { withPerm } from '@/lib/foodhub/auth';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { can } from '@/lib/foodhub/session';
import { lastSyncReport, runSync } from '@/lib/foodhub/sync';
import { syncReportForLocations } from '@/lib/foodhub/sync-summary';
import { hasGlobalSyncScope } from '@/lib/foodhub/sync-scope';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Dashboard-triggered sync. runSync is not read-only (re-opens pauses, settles orders in Clover, runs due
// publishes/reports), so POST needs "stores:toggle"; { force: true } skips the FOODHUB_SYNC_MIN_INTERVAL_S
// rate limit (default 60 s) and is honoured for admins only. The cron route calls runSync directly.
export const POST = withPerm('stores:toggle', async (req, _ctx, actor) => {
  // runSync is global and performs cross-location recovery/settlement/publishing; response filtering is not side-effect isolation.
  if (!hasGlobalSyncScope(actor.locations)) return fail('Global synchronization requires access to all locations.', 403);
  const body = await readJson(req);
  const res = await runSync({ trigger: body.trigger === 'auto' ? 'dashboard-auto' : 'dashboard', force: body.force === true && can(actor.role, 'admin') });
  return ok({ ran: res.ran, reason: res.reason ?? null, ...syncReportForLocations(res.report, actor.locations) });
});

export const GET = withPerm('view', async (_req, _ctx, actor) => ok(syncReportForLocations(actor.locations.length ? null : await lastSyncReport(), actor.locations)));
