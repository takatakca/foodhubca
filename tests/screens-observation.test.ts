import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '../lib/ui/api';
import { observeScreens, screenAssignmentKey, SCREEN_MAX_AGE_MS, SCREEN_READ_TIMEOUT_MS, type ScreenObservation } from '../lib/ui/screens-observation';
import { frameSource, relayView } from '../lib/ui/relay-view';

function reading() {
  const requests: Array<{ signal: AbortSignal; resolve: (data: string) => void; reject: (error: Error) => void }> = [];
  const changes: ScreenObservation<string>[] = [];
  const reader = observeScreens<string>(
    (signal) => new Promise((resolve, reject) => requests.push({ signal, resolve, reject })),
    (change) => changes.push(change),
  );
  return { reader, requests, changes };
}

describe('platform screen observations', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-30T20:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('keeps the directory and last accepted time across a failed read, then recovers', async () => {
    const { reader, requests, changes } = reading();
    const first = reader.refresh();
    requests[0].resolve('first'); await first;
    const readAt = Date.now();
    vi.advanceTimersByTime(1_000);
    const second = reader.refresh();
    requests[1].reject(new TypeError('network unavailable')); await second;
    expect(changes.at(-1)).toEqual({ state: 'stale', data: 'first', readAt });
    expect(reader.currentData()).toBeNull();
    const recovery = reader.refresh();
    requests[2].resolve('latest'); await recovery;
    expect(changes.at(-1)).toEqual({ state: 'current', data: 'latest', readAt: Date.now() });
    expect(reader.currentData()).toBe('latest');
    reader.dispose();
  });

  it('invalidates a hung request at its deadline and accepts only its replacement', async () => {
    const { reader, requests, changes } = reading();
    const hung = reader.refresh();
    vi.advanceTimersByTime(SCREEN_READ_TIMEOUT_MS);
    expect(requests[0].signal.aborted).toBe(true);
    expect(changes).toEqual([{ state: 'stale', data: null, readAt: null }]);
    const retry = reader.refresh();
    requests[1].resolve('restored'); await retry;
    requests[0].resolve('obsolete count'); await hung;
    expect(changes.filter((x) => x.state === 'current').map((x) => x.data)).toEqual(['restored']);
    reader.dispose();
  });

  it('ignores an elapsed response even when the browser suspended timers', async () => {
    const { reader, requests, changes } = reading();
    const pending = reader.refresh();
    vi.setSystemTime(Date.now() + SCREEN_READ_TIMEOUT_MS);
    requests[0].resolve('too late'); await pending;
    expect(changes).toEqual([{ state: 'stale', data: null, readAt: null }]);
    reader.dispose();
  });

  it('expires a previous snapshot even when no polling request starts', async () => {
    const { reader, requests, changes } = reading();
    const first = reader.refresh();
    requests[0].resolve('old directory'); await first;
    vi.advanceTimersByTime(SCREEN_MAX_AGE_MS);
    expect(changes.at(-1)).toMatchObject({ state: 'stale', data: 'old directory' });
    reader.dispose();
  });

  it('breaks alert continuity when a returning tab missed its expiry timer', async () => {
    const { reader, requests, changes } = reading();
    const first = reader.refresh();
    requests[0].resolve('old'); await first;
    vi.setSystemTime(Date.now() + SCREEN_MAX_AGE_MS - 100);
    const next = reader.refresh();
    vi.setSystemTime(Date.now() + 100);
    requests[1].resolve('new'); await next;
    expect(changes.map((change) => change.state)).toEqual(['current', 'stale', 'current']);
    reader.dispose();
  });

  it.each([[401, 'expired'], [403, 'forbidden']] as const)('discards private data on %i and ignores superseded successes', async (status, state) => {
    const { reader, requests, changes } = reading();
    const first = reader.refresh();
    requests[0].resolve('private directory'); await first;
    const superseded = reader.refresh();
    const denied = reader.refresh();
    requests[2].reject(new ApiError('denied', status)); await denied;
    requests[1].resolve('previous private directory'); await superseded;
    reader.offline();
    expect(changes.map((change) => change.state)).toEqual(['current', state]);
    expect(changes.at(-1)).toEqual({ state, data: null, readAt: null });
    expect(reader.currentData()).toBeNull();
    reader.dispose();
  });

  it('checks freshness again before permitting a write after a suspended timer', async () => {
    const { reader, requests } = reading();
    expect(reader.currentData()).toBeNull();
    const load = reader.refresh();
    requests[0].resolve('allowed'); await load;
    expect(reader.currentData()).toBe('allowed');
    vi.setSystemTime(Date.now() + SCREEN_MAX_AGE_MS);
    expect(reader.currentData()).toBeNull();
    reader.dispose();
  });

  it('binds drafts to the same screen, kitchen, platform, relay and store assignments', () => {
    const original = { id: 's01', platform: 'skip', createdAt: 'yesterday', locationCode: 'NORTH', viewUrl: 'https://relay.example/s01/',
      storeIds: ['B', 'A'], protectedStoreIds: ['C'], status: 'online', name: 'Demo' };
    const refreshed = { ...original, name: 'Renamed', status: 'offline', storeIds: ['A', 'B', 'B'] };
    expect(screenAssignmentKey(refreshed)).toBe(screenAssignmentKey(original));
    const updatedLink = original.viewUrl + '?fh_exp=100&fh_sig=fixture';
    expect(screenAssignmentKey({ ...refreshed, viewUrl: updatedLink })).toBe(screenAssignmentKey(original));
    expect(screenAssignmentKey({ ...refreshed, viewUrl: updatedLink + '&screen=2' })).not.toBe(screenAssignmentKey(original));
    for (const change of [{ id: 's02' }, { platform: 'doordash' }, { createdAt: 'today' }, { locationCode: 'SOUTH' },
      { viewUrl: 'https://relay.example/s02/' }, { storeIds: ['A'] }, { protectedStoreIds: ['D'] }, { bindingConfirmationId: 'new-assignment' }, { bindingRevision: 'returned-to-same-kitchen' }]) {
      expect(screenAssignmentKey({ ...original, ...change })).not.toBe(screenAssignmentKey(original));
    }
  });

  it('keeps a loaded view across status polls and uses the latest link at expiry or a destination change', () => {
    const address = 'https://relay.example/s01/?locale=fr';
    const current = address + '&fh_exp=100&fh_sig=fixture';
    const next = address + '&fh_sig=changed&fh_exp=120';
    expect(relayView(current).address).toBe(address);
    expect(frameSource(current, next, 99000)).toBe(current);
    expect(frameSource(current, next, 100000)).toBe(next);
    expect(frameSource(current, '', 99000)).toBe('');
    expect(frameSource(address, next, 99000)).toBe(next);
    expect(frameSource(current, address, 99000)).toBe(address);
    for (const change of [next.replace('s01', 's02'), next.replace('locale=fr', 'locale=en'), next.replace('relay.', 'other.')]) {
      expect(frameSource(current, change, 99000)).toBe(change);
    }
  });

  it('ignores pending observations after going offline and after leaving the page', async () => {
    const { reader, requests, changes } = reading();
    const first = reader.refresh();
    reader.offline();
    expect(requests[0].signal.aborted).toBe(true);
    requests[0].resolve('old notification'); await first;
    const retry = reader.refresh();
    reader.dispose();
    expect(requests[1].signal.aborted).toBe(true);
    requests[1].resolve('after unmount'); await retry;
    vi.advanceTimersByTime(SCREEN_MAX_AGE_MS);
    expect(changes).toEqual([{ state: 'stale', data: null, readAt: null }]);
  });
});


describe('/grille screen inventory session expiry', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a 401 observable as expired when reloadOnUnauthorized is disabled', async () => {
    const reload = vi.fn();
    vi.stubGlobal('window', { location: { reload } });
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ ok: false, error: 'Session expirée' }),
    })));

    const changes: ScreenObservation<unknown>[] = [];
    const reader = observeScreens<unknown>(
      (signal) => api('/api/foodhub/screens', { signal, reloadOnUnauthorized: false }),
      (change) => changes.push(change),
    );

    await reader.refresh();

    expect(reload).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ state: 'expired', data: null, readAt: null });
    expect(reader.currentData()).toBeNull();
    reader.dispose();
  });
});


describe('screen entry dialog auth expiry contract', () => {
  it('keeps the entry-options 401 observable instead of reloading before onChanged()', () => {
    const src = readFileSync('app/(console)/stores/screens/page.tsx', 'utf8');
    expect(src).toContain(
      "api<{ blocked: string | null; stores: EntryStore[] }>(\`/api/foodhub/screens/\${screen.id}/entry\`, { signal: request.signal, reloadOnUnauthorized: false })",
    );
  });
});
