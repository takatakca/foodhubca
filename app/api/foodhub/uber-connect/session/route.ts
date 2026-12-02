import { uberConnectSession } from '@/lib/foodhub/adapters/uber-provision';
import { inScope, withPerm } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';
import { uberStoreInScope } from '@/lib/foodhub/known-stores';
import { allCloverMerchants } from '@/lib/foodhub/pos/clover';
import { listCloverConnections } from '@/lib/foodhub/pos/clover-oauth';
import { getRepo } from '@/lib/foodhub/repo';

export const dynamic = 'force-dynamic';

// The owner's Uber stores from the Connect flow, with brand / location / Clover suggestions, and the Clover merchants
// a store can be sent to (ids and names only — never tokens).
export const GET = withPerm('stores:map', async (req, _ctx, actor) => {
  const s = await uberConnectSession(new URL(req.url).searchParams.get('id') || '');
  if (!s) return fail('This Uber connection expired. Click “Connect Uber Eats” again.', 404);
  const names = new Map((await listCloverConnections().catch(() => [])).map((c) => [c.merchantId, c.name]));
  const mapped = await getRepo().listStores();
  const mappedLocations = new Map(mapped.filter((store) => store.channel === 'uber_eats').map((store) => [store.channelStoreId, store.locationCode]));
  const stores = actor.locations.length ? s.stores.filter((store) =>
    (!store.address || store.confirmedByPlatform)
    && uberStoreInScope(actor, store.id, mappedLocations.get(store.id), store.suggestedLocation)) : s.stores;
  const ids = actor.locations.length
    ? [...new Set(mapped.filter((store) => inScope(actor, store.locationCode)).map((store) => store.cloverMerchantId).filter((id): id is string => Boolean(id)))]
    : await allCloverMerchants(mapped.map((store) => store.cloverMerchantId)).catch(() => [] as string[]);
  return ok({ ...s, stores, cloverMerchants: ids.map((id) => ({ id, name: names.get(id) ?? null, isDefault: id === process.env.CLOVER_MERCHANT_ID })) });
});
