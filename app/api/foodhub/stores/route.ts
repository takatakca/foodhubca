import { inScope, withPerm } from '@/lib/foodhub/auth';
import { ok } from '@/lib/foodhub/http';
import { menuLockOf } from '@/lib/foodhub/menu/lock';
import { getRepo } from '@/lib/foodhub/repo';
import { removeMapping, removalVersion } from './remove-mapping';
import { saveMapping } from './save-mapping';

export const dynamic = 'force-dynamic';

export const GET = withPerm('view', async (_req, _ctx, actor) => {
  const repo = getRepo();
  // menuLock: whether Food Hub may change this store's menu, and why not (built in / environment / set here).
  const stores = (await repo.listStores()).filter((s) => inScope(actor, s.locationCode)).map((s) => ({ ...s, menuLock: menuLockOf(s), removalVersion: removalVersion(s) }));
  return ok({ mode: repo.mode, stores });
});

// The existing endpoint also supports partial updates by platform store ID.
export const POST = withPerm('stores:map', (req, _ctx, actor) => saveMapping(req, actor, 'upsert'));

// Older clients do not send a version. The server still checks the state it authorized before deleting.
export const DELETE = withPerm('stores:map', (req, _ctx, actor) => removeMapping(req, actor, false));
