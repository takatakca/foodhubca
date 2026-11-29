import { isChannelKey } from '@/lib/foodhub/adapters';
import { UBER_LINK_STATUS_FIELDS } from '@/lib/foodhub/adapters/uber-link';
import { logActivity } from '@/lib/foodhub/activity';
import { inScope, withPerm, type AuthUser } from '@/lib/foodhub/auth';
import { getCatalog } from '@/lib/foodhub/catalog';
import { CHANNEL_LABELS } from '@/lib/foodhub/config';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { menuLockOf } from '@/lib/foodhub/menu/lock';
import { storeCloverMerchantIdProblem } from '@/lib/foodhub/pos/clover';
import { getRepo } from '@/lib/foodhub/repo';
import type { ChannelStore } from '@/lib/foodhub/types';

/** A manager limited to some locations may only map stores at those locations. */
function scopeError(actor: AuthUser, locationCode: string): string | null {
  return inScope(actor, locationCode) ? null : `You can only map stores at your locations (${actor.locations.join(', ')}).`;
}

function mappingConflict(actor: AuthUser, store: ChannelStore) {
  const scoped = scopeError(actor, store.locationCode);
  return scoped ? fail(scoped, 403) : fail(`This ${CHANNEL_LABELS[store.channel]} store already has a mapping. Open that mapping before moving it.`, 409);
}

/** brand + location must exist in Brands & Locations, so a typo cannot create an orphan mapping. */
async function catalogError(brandName: string, locationCode: string): Promise<string | null> {
  const catalog = await getCatalog();
  if (!catalog.brands.some((b) => b.name === brandName)) return `Unknown brand "${brandName}". Add it in Brands & Locations first.`;
  if (!catalog.locations.some((l) => l.code === locationCode)) return `Unknown location "${locationCode}". Add it in Brands & Locations first.`;
  return null;
}

export const dynamic = 'force-dynamic';

export const GET = withPerm('view', async (_req, _ctx, actor) => {
  const repo = getRepo();
  // menuLock: whether Food Hub may change this store's menu, and why not (built in / environment / set here).
  const stores = (await repo.listStores()).filter((s) => inScope(actor, s.locationCode)).map((s) => ({ ...s, menuLock: menuLockOf(s) }));
  return ok({ mode: repo.mode, stores });
});

// Create or update a store mapping (channel store id → brand + location + Clover merchant).
export const POST = withPerm('stores:map', async (req, _ctx, actor) => {
  const b = await readJson(req);
  const channel = String(b.channel);
  if (!isChannelKey(channel)) return fail('channel must be one of uber_eats, doordash, skip, tgtg');
  if (!b.channelStoreId || !b.brandName || !b.locationCode) return fail('channelStoreId, brandName and locationCode are required');
  const channelStoreId = String(b.channelStoreId).trim();
  const brandName = String(b.brandName).trim();
  const locationCode = String(b.locationCode).trim();
  const scoped = scopeError(actor, locationCode);
  if (scoped) return fail(scoped, 403);
  const unknown = await catalogError(brandName, locationCode);
  if (unknown) return fail(unknown);
  const repo = getRepo();
  const byId = b.id ? await repo.getStore(String(b.id)) : null;
  const mapped = await repo.findStore(channel, channelStoreId);
  const existing = byId ?? mapped;
  // Re-mapping a store that belongs to another location is out of scope too.
  if (existing && !inScope(actor, existing.locationCode)) return fail(scopeError(actor, existing.locationCode)!, 403);
  if (byId && mapped && mapped.id !== byId.id) return mappingConflict(actor, mapped);
  const badMerchant = storeCloverMerchantIdProblem({ channel, locationCode, cloverMerchantId: b.cloverMerchantId }, existing);
  if (badMerchant) return fail(badMerchant.en);
  if (b.id && !byId) return fail('This store mapping no longer exists. Reload the store list and try again.', 409);
  // "Never change this store's menu" + the platform's own store number (DoorDash store number ≠ merchant_supplied_id).
  const meta: Record<string, unknown> = { ...(existing?.meta ?? {}) };
  if (existing?.channel === 'uber_eats' && (channel !== 'uber_eats' || existing.channelStoreId !== channelStoreId)) {
    delete meta.uberPos;
    for (const key of UBER_LINK_STATUS_FIELDS) delete meta[key];
  }
  if (b.platformStoreId !== undefined) {
    const n = String(b.platformStoreId ?? '').trim().slice(0, 80);
    if (n) meta.platformStoreId = n; else delete meta.platformStoreId;
  }
  if (b.menuLocked !== undefined) {
    const want = Boolean(b.menuLocked);
    const before = menuLockOf({ channel, channelStoreId, meta });
    // A store locked by the owner's standing instruction (built in) or by the hosting setup cannot be unlocked here.
    if (!want && before.locked && before.source !== 'store') return fail(`This store's menu stays locked: ${before.reason}`, 409);
    if (want) {
      const why = String(b.menuLockedReason ?? '').trim().slice(0, 200);
      meta.menuLocked = true; meta.menuLockedBy = actor.name; meta.menuLockedAt = new Date().toISOString();
      if (why) meta.menuLockedReason = why; else delete meta.menuLockedReason;
    } else { delete meta.menuLocked; delete meta.menuLockedReason; delete meta.menuLockedAt; delete meta.menuLockedBy; }
  }
  // "Do not touch": Food Hub never sends this store a menu or an 86 (lib/foodhub/ops.ts isDoNotTouch).
  if (typeof b.doNotTouch === 'boolean') meta.doNotTouch = b.doNotTouch;
  // The owner's standing lock (built in) or the hosting setup's cannot be dodged from here either: no edit — clearing or
  // changing the platform store number, moving the mapping to another id or platform — may leave the store without it.
  const standing = existing ? menuLockOf(existing) : null;
  if (standing?.locked && standing.source !== 'store') {
    const next = menuLockOf({ channel, channelStoreId, meta });
    if (!next.locked || next.source === 'store') return fail(`This store's menu stays locked: ${standing.reason}`, 409);
  }
  const mapping = {
    channel,
    channelStoreId,
    brandName,
    locationCode,
    // The editor sends an empty string for the default register. Older partial updates omit the field.
    cloverMerchantId: b.cloverMerchantId == null ? existing?.cloverMerchantId ?? null : String(b.cloverMerchantId).trim() || null,
    autoAccept: b.autoAccept === undefined ? existing?.autoAccept ?? true : Boolean(b.autoAccept),
    online: existing?.online ?? true,
    pausedUntil: existing?.pausedUntil ?? null,
    lastStatusSource: existing?.lastStatusSource ?? null,
    meta,
  };
  const store = existing ? await repo.updateStore(existing.id, mapping, existing) : await repo.insertStoreIfAbsent(mapping);
  if (!store) {
    const current = existing && await repo.getStore(existing.id);
    if (current && !inScope(actor, current.locationCode)) return fail(scopeError(actor, current.locationCode)!, 403);
    const conflicting = await repo.findStore(channel, channelStoreId);
    if (conflicting && conflicting.id !== existing?.id) return mappingConflict(actor, conflicting);
    return fail('This store mapping changed while saving. Reload it and review the destination register.', 409);
  }
  const touchChanged = typeof b.doNotTouch === 'boolean' && b.doNotTouch !== (existing?.meta?.doNotTouch === true);
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: existing ? 'store_mapping_updated' : 'store_mapped', status: 'success', channel: store.channel, brandName: store.brandName, locationCode: store.locationCode, storeId: store.id,
    summary: `${existing ? 'Updated' : 'Mapped'} ${store.channel} store ${store.channelStoreId} → ${store.brandName} · ${store.locationCode}${menuLockOf(store).locked ? ' (menu locked — never changed by Food Hub)' : ''}${touchChanged ? (b.doNotTouch ? ' — marked “Do not touch” (no menu or 86 sent)' : ' — “Do not touch” removed') : ''}` });
  return ok({ store: { ...store, menuLock: menuLockOf(store) } });
});

function removalError(actor: AuthUser, store: ChannelStore) {
  const scoped = scopeError(actor, store.locationCode);
  if (scoped) return fail(scoped, 403);
  // Removing the mapping and adding it again without its store number would lift the owner's standing lock.
  const lock = menuLockOf(store);
  if (lock.locked && lock.source !== 'store') return fail(`This store's menu stays locked, so its mapping cannot be removed here: ${lock.reason}`, 409);
  return null;
}

export const DELETE = withPerm('stores:map', async (req, _ctx, actor) => {
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return fail('id is required');
  const repo = getRepo();
  const store = await repo.getStore(id);
  if (!store) return ok();
  const blocked = removalError(actor, store);
  if (blocked) return blocked;
  if (!await repo.deleteStoreIfUnchanged(store)) {
    const current = await repo.getStore(id);
    if (!current) return ok();
    return removalError(actor, current) ?? fail('This store mapping changed while removing it. Reload the store list and try again.', 409);
  }
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'store_unmapped', status: 'success', channel: store.channel, brandName: store.brandName, locationCode: store.locationCode, summary: `Removed ${store.channel} store ${store.channelStoreId} (${store.brandName} · ${store.locationCode})` });
  return ok();
});
