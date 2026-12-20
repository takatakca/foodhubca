import { isChannelKey } from '@/lib/foodhub/adapters';
import { UBER_LINK_STATUS_FIELDS } from '@/lib/foodhub/adapters/uber-link';
import { logActivity } from '@/lib/foodhub/activity';
import { inScope, type AuthUser } from '@/lib/foodhub/auth';
import { getCatalog } from '@/lib/foodhub/catalog';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { menuLockOf } from '@/lib/foodhub/menu/lock';
import { storeCloverMerchantIdProblem } from '@/lib/foodhub/pos/clover';
import { blockedOptionAMapping, optionARoute, singleCounterMapping } from '@/lib/foodhub/screen-kitchen';
import { getRepo } from '@/lib/foodhub/repo';
import { skipStatusBinding } from '@/lib/foodhub/store-availability/skip-status-request';

/** A manager limited to some locations may only map stores at those locations. */
export function scopeError(actor: AuthUser, locationCode: string): string | null {
  return inScope(actor, locationCode) ? null : `You can only map stores at your locations (${actor.locations.join(', ')}).`;
}

/** brand + location must exist in Brands & Locations, so a typo cannot create an orphan mapping. */
async function catalogError(brandName: string, locationCode: string): Promise<string | null> {
  const catalog = await getCatalog();
  if (!catalog.brands.some((b) => b.name === brandName)) return `Unknown brand "${brandName}". Add it in Brands & Locations first.`;
  if (!catalog.locations.some((l) => l.code === locationCode)) return `Unknown location "${locationCode}". Add it in Brands & Locations first.`;
  return null;
}

export async function saveMapping(req: Request, actor: AuthUser, intent: 'create' | 'upsert') {
  const b = await readJson(req);
  const channel = String(b.channel);
  if (!isChannelKey(channel)) return fail('channel must be one of uber_eats, doordash, skip, tgtg');
  if (!b.channelStoreId || !b.brandName || !b.locationCode) return fail('channelStoreId, brandName and locationCode are required');
  const channelStoreId = String(b.channelStoreId).trim();
  const createOnly = intent === 'create';
  if (createOnly && (!channelStoreId || b.id)) return fail('Creating a mapping requires a platform store ID and no existing mapping ID.');
  const brandName = String(b.brandName).trim();
  const locationCode = String(b.locationCode).trim();
  const scoped = scopeError(actor, locationCode);
  if (scoped) return fail(scoped, 403);
  const unknown = await catalogError(brandName, locationCode);
  if (unknown) return fail(unknown);
  const repo = getRepo();
  const byId = b.id ? await repo.getStore(String(b.id)) : null;
  // A missing or stale row id does not make an already mapped Uber store a fresh mapping.
  const mapped = !b.id || channel === 'uber_eats' || channel === 'skip' ? await repo.findStore(channel, channelStoreId) : null;
  const existing = byId ?? mapped;
  // Re-mapping a store that belongs to another location is out of scope too.
  if (existing && !inScope(actor, existing.locationCode)) return fail(scopeError(actor, existing.locationCode)!, 403);
  const conflict = 'Ce magasin est déjà relié. Ouvrez sa liaison pour la modifier. / This platform store already has a mapping. Open the existing mapping to edit it.';
  if (createOnly && existing) return fail(conflict, 409);
  if (byId && mapped && byId.id !== mapped.id) {
    if (!inScope(actor, mapped.locationCode)) return fail(scopeError(actor, mapped.locationCode)!, 403);
    return fail(`This ${channel === 'skip' ? 'Skip' : 'Uber Eats'} store already has a mapping. Open that mapping before moving it.`, 409);
  }
  if (String(b.cloverMerchantId || existing?.cloverMerchantId || '').trim().toUpperCase() === 'RNVTBYMCKXEJ1') return fail('This Clover register is not authorized for delivery.', 409);
  const badMerchant = storeCloverMerchantIdProblem({ channel, locationCode, cloverMerchantId: b.cloverMerchantId }, existing);
  if (badMerchant) return fail(badMerchant.en);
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
  const approved = optionARoute({ channel, channelStoreId, brandName });
  if (existing && optionARoute(existing) && (existing.channel !== channel || existing.channelStoreId !== channelStoreId)) {
    return fail('An approved provider mapping cannot be reassigned to another store.', 409);
  }
  const merchant = b.cloverMerchantId ? String(b.cloverMerchantId).trim() : existing?.cloverMerchantId ?? null;
  const inventory = approved || ((channel === 'doordash' || channel === 'skip') && locationCode === 'NDG_6284')
    ? await repo.listStores() : [];
  const guarded = !!approved || singleCounterMapping(channel, locationCode, merchant, inventory);
  const stage = guarded && !existing;
  const mapping = {
    channel,
    channelStoreId,
    brandName,
    locationCode,
    cloverMerchantId: merchant,
    autoAccept: stage ? false : b.autoAccept === undefined ? existing?.autoAccept ?? true : Boolean(b.autoAccept),
    online: existing?.online ?? !stage,
    pausedUntil: existing?.pausedUntil ?? null,
    lastStatusSource: existing?.lastStatusSource ?? null,
    meta,
  };
  if (guarded && blockedOptionAMapping(mapping, inventory, existing?.id)) {
    return fail('Check the approved provider store, brand, kitchen and approved Clover register before saving.', 409);
  }
  // A Skip status request belongs to the binding it was sent for.
  if (existing?.channel === 'skip' && skipStatusBinding(existing) !== skipStatusBinding(mapping)) delete meta.skipStatusRequest;
  // Compare against the row we authorized to avoid losing a concurrent register or Skip status edit.
  const skipEdit = !createOnly && Boolean(existing) && (existing?.channel === 'skip' || channel === 'skip');
  const guardedEdit = skipEdit || guarded;
  const store = createOnly ? await repo.insertStoreIfAbsent(mapping)
    : guardedEdit && existing ? await repo.updateStore(existing.id, mapping, existing)
    : (guarded || channel === 'skip') ? await repo.insertStoreIfAbsent(mapping)
    : await repo.upsertStore({ ...mapping, id: existing?.id });
  if (!store && guardedEdit && existing) return fail('This store changed while the mapping was being saved. Refresh and try again.', 409);
  if (!store) {
    // Another request can claim the same platform store after our initial lookup.
    const winner = await repo.findStore(channel, channelStoreId);
    const denied = winner && scopeError(actor, winner.locationCode);
    return denied ? fail(denied, 403) : fail(conflict, 409);
  }
  const touchChanged = typeof b.doNotTouch === 'boolean' && b.doNotTouch !== (existing?.meta?.doNotTouch === true);
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: existing ? 'store_mapping_updated' : 'store_mapped', status: 'success', channel: store.channel, brandName: store.brandName, locationCode: store.locationCode, storeId: store.id,
    summary: `${existing ? 'Updated' : 'Mapped'} ${store.channel} store ${store.channelStoreId} → ${store.brandName} · ${store.locationCode}${menuLockOf(store).locked ? ' (menu locked — never changed by Food Hub)' : ''}${touchChanged ? (b.doNotTouch ? ' — marked “Do not touch” (no menu or 86 sent)' : ' — “Do not touch” removed') : ''}` });
  return ok({ store: { ...store, menuLock: menuLockOf(store) } });
}
