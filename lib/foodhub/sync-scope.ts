/**
 * Dashboard POST sync is global: runSync performs recovery and operational side effects across all locations.
 * An empty location list is the auth contract for an explicitly all-location session.
 */
export function hasGlobalSyncScope(locations: readonly string[], fixedScope = false): boolean {
  return locations.length === 0 && !fixedScope;
}

/** The background dashboard caller must not turn a scoped view or kitchen tablet into a global sync trigger. */
export function shouldAutoTriggerGlobalSync(input: {
  allLocations: boolean;
  canSync: boolean;
  fixedScope: boolean;
}): boolean {
  return input.allLocations && input.canSync && !input.fixedScope;
}
