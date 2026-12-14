import { describe, expect, it } from 'vitest';
import { hasGlobalSyncScope, shouldAutoTriggerGlobalSync } from '../lib/foodhub/sync-scope';
import { can } from '../lib/foodhub/session';

describe('global dashboard synchronization scope', () => {
  it('treats only an empty location list as all-location authority', () => {
    expect(hasGlobalSyncScope([])).toBe(true);
    expect(hasGlobalSyncScope(['NDG_MAIN'])).toBe(false);
    expect(hasGlobalSyncScope(['NDG_MAIN', 'SAINT_LEONARD'])).toBe(false);
    expect(hasGlobalSyncScope([], true)).toBe(false); // an all-location manager PIN session is still fixed to its enrolled tablet
  });

  it('grants the dedicated sync:run permission only to owner and manager', () => {
    expect(can('owner', 'sync:run')).toBe(true);
    expect(can('manager', 'sync:run')).toBe(true);
    expect(can('operator', 'sync:run')).toBe(false);
    expect(can('menu', 'sync:run')).toBe(false);
    expect(can('analyst', 'sync:run')).toBe(false);
  });

  it.each([
    ['all-location manager with sync permission', { allLocations: true, canSync: true, fixedScope: false }, true],
    ['scoped manager', { allLocations: false, canSync: true, fixedScope: false }, false],
    ['all-location operator without sync permission', { allLocations: true, canSync: false, fixedScope: false }, false],
    ['fixed kitchen tablet', { allLocations: true, canSync: true, fixedScope: true }, false],
  ])('auto-sync policy: %s', (_label, input, expected) => {
    expect(shouldAutoTriggerGlobalSync(input)).toBe(expected);
  });
});
