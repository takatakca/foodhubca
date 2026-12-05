import { approvalGate, inScope, withPerm } from '@/lib/foodhub/auth';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { setStoresOnline } from '@/lib/foodhub/ops';
import { getRepo } from '@/lib/foodhub/repo';

export const dynamic = 'force-dynamic';

// Pause / resume one or many stores on every channel. minutes = timed pause.
export const POST = withPerm('stores:toggle', async (req, _ctx, actor) => {
  const b = await readJson(req);
  const storeIds: string[] = Array.isArray(b.storeIds) ? b.storeIds.map(String) : [];
  if (!storeIds.length) return fail('storeIds is required');
  const stores = (await getRepo().listStores()).filter((s) => storeIds.includes(s.id));
  const outside = stores.filter((s) => !inScope(actor, s.locationCode));
  if (outside.length) return fail(`You can only pause stores at your locations (${actor.locations.join(', ')}).`, 403);
  if (!b.online) {
    const gate = await approvalGate(req, actor, 'store.pause', stores[0]?.locationCode, `${stores.length} store(s)`);
    if (gate) return gate;
  }
  const minutes = Number(b.minutes || 0);
  const results = await setStoresOnline(storeIds, Boolean(b.online), {
    untilMs: !b.online && minutes > 0 ? Date.now() + minutes * 60_000 : undefined,
    reason: b.reason ? String(b.reason) : undefined,
    actor,
    manual: { locations: actor.locations, minutes: !b.online && minutes > 0 ? minutes : 0 },
  });
  return ok({ results });
});
