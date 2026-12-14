import { ApiError } from './api';
import { relayView } from './relay-view';

export type ScreenObservation<T> = {
  state: 'loading' | 'current' | 'stale' | 'expired' | 'forbidden';
  data: T | null;
  readAt: number | null;
};

export function initialScreenObservation<T>(): ScreenObservation<T> {
  return { state: 'loading', data: null, readAt: null };
}

export const SCREEN_READ_TIMEOUT_MS = 8_000;
export const SCREEN_MAX_AGE_MS = 25_000;

/** Link a draft to the same restaurant account across heartbeats and reordered store lists. */
export function screenAssignmentKey(screen: {
  id: string; createdAt: string; platform: string; locationCode: string; viewUrl: string;
  storeIds?: string[]; protectedStoreIds?: string[]; bindingRevision?: string | null; bindingConfirmationId?: string | null;
}): string {
  return JSON.stringify([screen.id, screen.createdAt, screen.platform, screen.locationCode, relayView(screen.viewUrl).address, screen.bindingRevision ?? null, screen.bindingConfirmationId ?? null,
    [...new Set(screen.storeIds)].sort(), [...new Set(screen.protectedStoreIds)].sort()]);
}

/** A missed reading invalidates the statuses. Only an authorization failure discards the screen directory. */
export function observeScreens<T>(read: (signal: AbortSignal) => Promise<T>, publish: (value: ScreenObservation<T>) => void) {
  let observation = initialScreenObservation<T>();
  let active: AbortController | null = null;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function update(value: ScreenObservation<T>) {
    observation = value;
    publish(value);
  }

  function cancelRead() {
    clearTimeout(deadline);
    active?.abort();
    active = null;
  }

  function markStale() {
    clearTimeout(expiry);
    if (observation.state === 'current' || observation.state === 'loading') {
      update({ ...observation, state: 'stale' });
    }
  }

  function offline() {
    if (disposed) return;
    cancelRead();
    markStale();
  }

  function expireOldReading() {
    if (observation.readAt !== null && Date.now() - observation.readAt >= SCREEN_MAX_AGE_MS) markStale();
  }

  async function refresh() {
    if (disposed) return;
    cancelRead();
    expireOldReading();
    const request = new AbortController();
    active = request;
    const started = Date.now();
    deadline = setTimeout(offline, SCREEN_READ_TIMEOUT_MS);
    try {
      const data = await read(request.signal);
      if (active !== request) return;
      if (Date.now() - started >= SCREEN_READ_TIMEOUT_MS) { markStale(); return; }
      // Timers can pause while a tablet sleeps. Break alert continuity before accepting a new snapshot.
      expireOldReading();
      clearTimeout(expiry);
      update({ state: 'current', data, readAt: Date.now() });
      expiry = setTimeout(markStale, SCREEN_MAX_AGE_MS);
    } catch (error) {
      if (active !== request) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        clearTimeout(expiry);
        update({ state: error.status === 401 ? 'expired' : 'forbidden', data: null, readAt: null });
      } else {
        markStale();
      }
    } finally {
      if (active === request) { clearTimeout(deadline); active = null; }
    }
  }

  function dispose() {
    disposed = true;
    cancelRead();
    clearTimeout(expiry);
  }

  function currentData(): T | null {
    if (disposed) return null;
    expireOldReading();
    return observation.state === 'current' ? observation.data : null;
  }

  return { refresh, offline, dispose, currentData };
}
