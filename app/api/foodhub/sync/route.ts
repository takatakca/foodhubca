import { inScope, withPerm, type AuthUser } from '@/lib/foodhub/auth';
import { ok, readJson } from '@/lib/foodhub/http';
import { getRepo } from '@/lib/foodhub/repo';
import { can } from '@/lib/foodhub/session';
import { lastSyncReport, runSync, type SyncReport } from '@/lib/foodhub/sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function reportFor(actor: AuthUser, report: SyncReport | null) {
  if (!report || !actor.locations.length) return report;

  // A previously saved report can outlive its mappings. Only keep rows that still belong to the viewer's kitchens.
  const current = new Map((await getRepo().listStores().catch(() => [])).filter((s) => inScope(actor, s.locationCode)).map((s) => [s.id, s]));
  const stores = (report.stores ?? []).filter((row) => {
    const saved = current.get(row.storeId);
    return saved && saved.channel === row.channel && saved.channelStoreId === row.channelStoreId
      && saved.locationCode === row.locationCode && saved.brandName === row.brandName;
  }).map(({ storeId, channel, channelStoreId, locationCode, brandName, polled, ok, state, detail, changed }) => ({
    storeId, channel, channelStoreId, locationCode, brandName, polled, ok, state, detail, changed,
  }));
  return { at: report.at, durationMs: report.durationMs, stores };
}

// Dashboard-triggered sync. runSync is not read-only (re-opens pauses, settles orders in Clover, runs due
// publishes/reports), so POST needs "stores:toggle"; { force: true } skips the FOODHUB_SYNC_MIN_INTERVAL_S
// rate limit (default 60 s) and is honoured for admins only. The cron route calls runSync directly.
export const POST = withPerm('stores:toggle', async (req, _ctx, actor) => {
  const body = await readJson(req);
  const res = await runSync({ trigger: body.trigger === 'auto' ? 'dashboard-auto' : 'dashboard', force: body.force === true && can(actor.role, 'admin') });
  return ok({ ran: res.ran, reason: res.reason ?? null, report: await reportFor(actor, res.report) });
});

export const GET = withPerm('view', async (_req, _ctx, actor) => {
  const report = await (actor.locations.length ? lastSyncReport().catch(() => null) : lastSyncReport());
  return ok({ report: await reportFor(actor, report) });
});
