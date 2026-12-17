// Stores that exist on a platform but are not mapped in Food Hub yet, for the "all stores" list only.
// Today that is the owner's DoorDash list (data/actual/platform-stores-doordash.json, owner tenant only): DoorDash stores
// have no provider ids in Food Hub yet, so the list used to show only the mapped Uber Eats stores (7 of 74).
// Each row keeps the REAL last-known status from the portal (deactivated / closed / suspended), marked as archive:
// never shown as live, never offered as a target for pause / reopen / menu actions (the route adds them on request only).
import { ownerSeedStores, type OwnerSeedStore } from './owner-seed';
import type { ChannelStore, PlatformState } from './types';

export function archiveState(row: Pick<OwnerSeedStore, 'activation_status' | 'open_status'>): PlatformState {
  if (row.activation_status === 'deactivated') return 'deactivated';
  if (row.open_status === 'suspended') return 'paused';
  if (row.open_status === 'closed') return 'closed';
  if (row.open_status === 'open') return 'online';
  return 'unknown';
}

export function isArchiveStore(s: Pick<ChannelStore, 'meta'>): boolean {
  return Boolean(s.meta && (s.meta as Record<string, unknown>).archive);
}

/** Seed stores whose brand + kitchen has no mapped DoorDash store yet, as read-only ChannelStore rows. */
export function archivedStores(mapped: ChannelStore[], env: NodeJS.ProcessEnv = process.env): ChannelStore[] {
  const have = new Set(mapped.filter((s) => s.channel === 'doordash').map((s) => `${s.brandName}|${s.locationCode}`));
  return ownerSeedStores(env)
    .filter((r) => !have.has(`${r.brand_name}|${r.location_code}`))
    .map((r, i) => ({
      id: `archive:doordash:${i}`,
      channel: 'doordash' as const,
      channelStoreId: String((r as OwnerSeedStore & { external_business_id?: string }).external_business_id ?? ''),
      brandName: r.brand_name,
      locationCode: r.location_code,
      autoAccept: false,
      online: false,
      meta: { archive: { source: 'DoorDash portal list', storeName: r.store_name, state: archiveState(r), activation: r.activation_status, open: r.open_status } },
    }));
}
