import { describe, expect, it } from 'vitest';
import { archiveState, archivedStores } from '@/lib/foodhub/stores-archive';
import type { ChannelStore } from '@/lib/foodhub/types';

describe('stores not mapped yet (owner DoorDash list)', () => {
  it('lists every unmapped DoorDash store with its real saved status, read-only', () => {
    const rows = archivedStores([], { FOODHUB_TENANT_ID: 'takatak' } as unknown as NodeJS.ProcessEnv);
    expect(rows.length).toBeGreaterThan(60);
    expect(rows.every((r) => r.channel === 'doordash' && r.id.startsWith('archive:') && (r.meta as { archive?: unknown }).archive)).toBe(true);
    const states = new Set(rows.map((r) => (r.meta as { archive: { state: string } }).archive.state));
    expect(states.has('deactivated')).toBe(true); // deactivated stores are shown, not hidden
    expect(states.has('closed')).toBe(true);
  });
  it('skips a brand + kitchen that is already mapped, and shows nothing on another merchant', () => {
    const all = archivedStores([], { FOODHUB_TENANT_ID: 'takatak' } as unknown as NodeJS.ProcessEnv);
    const first = all[0];
    const mapped = [{ id: 'x', channel: 'doordash', channelStoreId: '1', brandName: first.brandName, locationCode: first.locationCode, autoAccept: false, online: true, meta: {} }] as ChannelStore[];
    expect(archivedStores(mapped, { FOODHUB_TENANT_ID: 'takatak' } as unknown as NodeJS.ProcessEnv).length).toBeLessThan(all.length);
    expect(archivedStores([], { FOODHUB_TENANT_ID: 'someone-else' } as unknown as NodeJS.ProcessEnv)).toEqual([]);
  });
  it('maps portal states', () => {
    expect(archiveState({ activation_status: 'deactivated', open_status: 'unknown' })).toBe('deactivated');
    expect(archiveState({ activation_status: 'active', open_status: 'suspended' })).toBe('paused');
    expect(archiveState({ activation_status: 'active', open_status: 'closed' })).toBe('closed');
  });
});
