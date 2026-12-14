/**
 * Dashboard POST sync is global: runSync performs recovery and operational side effects across all locations.
 * An empty location list is the auth contract for an explicitly all-location session.
 */
export function hasGlobalSyncScope(locations: readonly string[]): boolean {
  return locations.length === 0;
}

/** The background dashboard caller must not turn a scoped view or kitchen tablet into a global sync trigger. */
export function shouldAutoTriggerGlobalSync(input: {
  allLocations: boolean;
  canToggle: boolean;
  fixedScope: boolean;
}): boolean {
  return input.allLocations && input.canToggle && !input.fixedScope;
}
