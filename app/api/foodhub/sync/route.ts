import { withPerm } from '@/lib/foodhub/auth';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { can } from '@/lib/foodhub/session';
import { lastSyncReport, runSync } from '@/lib/foodhub/sync';
import { syncReportForLocations } from '@/lib/foodhub/sync-summary';
import { hasGlobalSyncScope } from '@/lib/foodhub/sync-scope';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Dashboard-triggered sync. runSync is a global orchestrator (platform polling, order recovery, auto-completion/settlement,
// scheduled publishes/reports), so POST needs the dedicated "sync:run" permission and all-location scope. { force: true } skips
// the FOODHUB_SYNC_MIN_INTERVAL_S rate limit (default 60 s) and is honoured for admins only. Cron uses CRON_SECRET independently.
export const POST = withPerm('sync:run', async (req, _ctx, actor) => {
  // runSync is global and performs cross-location recovery/settlement/publishing; response filtering is not side-effect isolation.
  if (!hasGlobalSyncScope(actor.locations, Boolean(actor.deviceId))) return fail('Global synchronization requires access to all locations.', 403);
  const body = await readJson(req);
  const res = await runSync({ trigger: body.trigger === 'auto' ? 'dashboard-auto' : 'dashboard', force: body.force === true && can(actor.role, 'admin') });
  return ok({ ran: res.ran, reason: res.reason ?? null, ...syncReportForLocations(res.report, actor.locations) });
});

export const GET = withPerm('view', async (_req, _ctx, actor) => {
  const fixedScope = Boolean(actor.deviceId);
  const report = hasGlobalSyncScope(actor.locations, fixedScope) ? await lastSyncReport() : null;
  return ok(syncReportForLocations(report, actor.locations, fixedScope));
});
