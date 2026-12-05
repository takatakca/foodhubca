import { discoverUberStores, IncompleteUberStoreListError, uberEatsAdapter } from '@/lib/foodhub/adapters/uber-eats';
import { suggestUberMapping } from '@/lib/foodhub/adapters/uber-provision';
import { withPerm } from '@/lib/foodhub/auth';
import { getCatalog } from '@/lib/foodhub/catalog';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { uberStoreInScope } from '@/lib/foodhub/known-stores';
import { getRepo } from '@/lib/foodhub/repo';

export const dynamic = 'force-dynamic';

// One-click store discovery (Uber Eats lists every store provisioned to the app).
export const POST = withPerm('stores:map', async (req, _ctx, actor) => {
  const b = await readJson(req);
  if (b.channel !== 'uber_eats') return fail('Discovery is available for uber_eats. DoorDash, Skip and TGTG stores are mapped with their store id.');
  const r = uberEatsAdapter.readiness();
  if (!r.canSend) return fail(r.note, 409);
  let stores: Awaited<ReturnType<typeof discoverUberStores>>;
  try {
    stores = await discoverUberStores();
  } catch (error) {
    if (error instanceof IncompleteUberStoreListError) return fail(error.message, 502, { code: 'incomplete_uber_store_list' });
    throw error;
  }
  const catalog = await getCatalog({ strict: true });
  const suggested = stores.map((store) => ({ ...store, ...suggestUberMapping(store.name, store.address, catalog) }));
  if (!actor.locations.length) return ok({ stores: suggested, evidenceVersion: 1 });
  const mappedLocations = new Map((await getRepo().listStores('uber_eats')).map((store) => [store.channelStoreId, store.locationCode]));
  return ok({ evidenceVersion: 1, stores: suggested.filter((store) => {
    // An address suggestion can flag a conflict but cannot authorize an unlinked store.
    if (store.address && !store.confirmedByPlatform) return false;
    return uberStoreInScope(actor, store.id, mappedLocations.get(store.id), store.suggestedLocation);
  }) });
});
