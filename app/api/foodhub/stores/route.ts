import { inScope, withPerm } from '@/lib/foodhub/auth';
import { ok } from '@/lib/foodhub/http';
import { menuLockOf } from '@/lib/foodhub/menu/lock';
import { getRepo } from '@/lib/foodhub/repo';
import { archivedStores } from '@/lib/foodhub/stores-archive';
import { removeMapping, removalVersion } from './remove-mapping';
import { saveMapping } from './save-mapping';

export const dynamic = 'force-dynamic';

export const GET = withPerm('view', async (req, _ctx, actor) => {
  const repo = getRepo();
  // menuLock: whether Food Hub may change this store's menu, and why not (built in / environment / set here).
  const stores = (await repo.listStores()).filter((s) => inScope(actor, s.locationCode)).map((s) => ({ ...s, menuLock: menuLockOf(s), removalVersion: removalVersion(s) }));
  // ?archive=1 (the "all stores" list only): add the platform stores not mapped yet, read-only, with their last known status.
  const withArchive = new URL(req.url).searchParams.get('archive') === '1';
  const extra = withArchive ? archivedStores(stores).filter((s) => inScope(actor, s.locationCode)) : [];
  return ok({ mode: repo.mode, stores: [...stores, ...extra] });
});

// The existing endpoint also supports partial updates by platform store ID.
export const POST = withPerm('stores:map', (req, _ctx, actor) => saveMapping(req, actor, 'upsert'));

// Older clients do not send a version. The server still checks the state it authorized before deleting.
export const DELETE = withPerm('stores:map', (req, _ctx, actor) => removeMapping(req, actor, false));
