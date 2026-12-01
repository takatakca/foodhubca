import { logActivity } from '@/lib/foodhub/activity';
import { inScope, withPerm } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';
import { menuLockOf } from '@/lib/foodhub/menu/lock';
import { getRepo } from '@/lib/foodhub/repo';
import { saveMapping, scopeError } from './save-mapping';

export const dynamic = 'force-dynamic';

export const GET = withPerm('view', async (_req, _ctx, actor) => {
  const repo = getRepo();
  // menuLock: whether Food Hub may change this store's menu, and why not (built in / environment / set here).
  const stores = (await repo.listStores()).filter((s) => inScope(actor, s.locationCode)).map((s) => ({ ...s, menuLock: menuLockOf(s) }));
  return ok({ mode: repo.mode, stores });
});

// The existing endpoint also supports partial updates by platform store ID.
export const POST = withPerm('stores:map', (req, _ctx, actor) => saveMapping(req, actor, 'upsert'));

export const DELETE = withPerm('stores:map', async (req, _ctx, actor) => {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return fail('id is required');
  const store = await getRepo().getStore(id);
  if (store && !inScope(actor, store.locationCode)) return fail(scopeError(actor, store.locationCode)!, 403);
  // Removing the mapping and adding it again without its store number would lift the owner's standing lock.
  const lock = store ? menuLockOf(store) : null;
  if (lock?.locked && lock.source !== 'store') return fail(`This store's menu stays locked, so its mapping cannot be removed here: ${lock.reason}`, 409);
  await getRepo().deleteStore(id);
  if (store) await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'store_unmapped', status: 'success', channel: store.channel, brandName: store.brandName, locationCode: store.locationCode, summary: `Removed ${store.channel} store ${store.channelStoreId} (${store.brandName} · ${store.locationCode})` });
  return ok();
});
