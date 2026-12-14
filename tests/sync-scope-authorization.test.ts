import { describe, expect, it } from 'vitest';
import { hasGlobalSyncScope, shouldAutoTriggerGlobalSync } from '../lib/foodhub/sync-scope';

describe('global dashboard synchronization scope', () => {
  it('treats only an empty location list as all-location authority', () => {
    expect(hasGlobalSyncScope([])).toBe(true);
    expect(hasGlobalSyncScope(['NDG_MAIN'])).toBe(false);
    expect(hasGlobalSyncScope(['NDG_MAIN', 'SAINT_LEONARD'])).toBe(false);
  });

  it.each([
    ['all-location manager with toggle permission', { allLocations: true, canToggle: true, fixedScope: false }, true],
    ['scoped manager', { allLocations: false, canToggle: true, fixedScope: false }, false],
    ['read-only all-location user', { allLocations: true, canToggle: false, fixedScope: false }, false],
    ['fixed kitchen tablet', { allLocations: true, canToggle: true, fixedScope: true }, false],
  ])('auto-sync policy: %s', (_label, input, expected) => {
    expect(shouldAutoTriggerGlobalSync(input)).toBe(expected);
  });
});
