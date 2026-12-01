import { createHash } from 'node:crypto';
import { logActivity } from '@/lib/foodhub/activity';
import type { AuthUser } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';
import { menuLockOf } from '@/lib/foodhub/menu/lock';
import { getRepo } from '@/lib/foodhub/repo';
import type { ChannelStore } from '@/lib/foodhub/types';
import { scopeError } from './save-mapping';

/** ETag for the identity, routing and protections approved by the operator. A routine online-status poll is immaterial. */
export function removalVersion(store: ChannelStore): string {
  const meta = store.meta ?? {};
  const fields = [store.id, store.createdAt, store.channel, store.channelStoreId, store.brandName, store.locationCode,
    store.cloverMerchantId ?? null, store.autoAccept, meta.platformStoreId ?? null, meta.doNotTouch === true,
    meta.menuLocked === true, meta.menuLockedReason ?? null, menuLockOf(store).source ?? null];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function removalError(actor: AuthUser, store: ChannelStore) {
  const denied = scopeError(actor, store.locationCode);
  if (denied) return fail(denied, 403);
  const lock = menuLockOf(store);
  if (lock.locked && lock.source !== 'store') return fail(`This store's menu stays locked, so its mapping cannot be removed here: ${lock.reason}`, 409);
  return null;
}

const changed = () => fail('Cette liaison a changé. Rechargez la liste. / This mapping changed. Reload the store list.', 409, { code: 'mapping_changed' });

export async function removeMapping(req: Request, actor: AuthUser, requireVersion: boolean) {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return fail('id is required');
  const header = req.headers.get('If-Match');
  if ((requireVersion || header !== null) && !/^"[0-9a-f]{64}"$/.test(header ?? '')) return fail('A current mapping version is required.', 400);
  let expected = header?.slice(1, -1);
  const repo = getRepo();
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await repo.getStoreRemovalSnapshot(id);
    if (!snapshot) return ok();
    const { store } = snapshot;
    const blocked = removalError(actor, store);
    if (blocked) return blocked;
    const version = removalVersion(store);
    expected ??= version;
    if (expected !== version) return changed();
    if (!await repo.deleteStoreIfUnchanged(snapshot)) continue;
    await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'store_unmapped', status: 'success', channel: store.channel,
      brandName: store.brandName, locationCode: store.locationCode, summary: `Removed ${store.channel} store ${store.channelStoreId} (${store.brandName} · ${store.locationCode})` });
    return ok();
  }
  return changed();
}
