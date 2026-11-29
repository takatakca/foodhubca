import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/foodhub/sync/route';
import { sessionCookieFor } from '../lib/foodhub/auth';
import { DEVICES } from '../lib/foodhub/identity/devices';
import { getRepo } from '../lib/foodhub/repo';
import { runSync, type StoreSyncRow, type SyncReport } from '../lib/foodhub/sync';
import type { ChannelStore, Role } from '../lib/foodhub/types';

vi.mock('../lib/foodhub/sync', async (original) => ({
  ...await original<typeof import('../lib/foodhub/sync')>(),
  runSync: vi.fn(),
}));

const at = '2026-11-28T20:00:00.000Z';
const local = 'SCOPE_KITCHEN_A';
const remote = 'SCOPE_KITCHEN_B';
const pause = 'Fixture pause at this store';
const privateError = 'Fixture global provider error';

async function signed(role: Role, locations: string[], deviceId?: string) {
  const actor = await getRepo().saveUser({
    username: 'fixture-sync-' + role, name: 'Fixture sync viewer', role, locations, active: true,
  });
  return (await sessionCookieFor(actor, deviceId ? 'pin' : 'password', deviceId)).split(';', 1)[0];
}

function req(cookie?: string, params?: Record<string, unknown>) {
  const headers = new Headers(cookie ? { cookie } : {});
  if (params) headers.set('content-type', 'application/json');
  return new Request('http://hub.local/api/foodhub/sync', {
    headers,
    ...(params ? { method: 'POST', body: JSON.stringify(params) } : {}),
  });
}

async function store(identity: string, locationCode = local) {
  return getRepo().upsertStore({
    channel: 'uber_eats', channelStoreId: 'provider-' + identity, locationCode,
    brandName: 'Fixture ' + identity, online: true, autoAccept: true, meta: {},
  });
}

function status(s: ChannelStore): StoreSyncRow {
  return {
    storeId: s.id, channel: s.channel, channelStoreId: s.channelStoreId, locationCode: s.locationCode,
    brandName: s.brandName, polled: true, ok: false, state: 'paused', detail: pause, error: privateError, changed: false,
  };
}

function makeReport(...stores: StoreSyncRow[]): SyncReport {
  return {
    at, durationMs: 42, businessDayStart: '2026-11-28T05:00:00.000Z', trigger: 'private-run',
    reopened: 12, autoCompleted: 15, itemsReenabled: 4, holidayClosures: 6,
    scheduledPublishes: 3, reportsSent: 9, scheduledFired: 11,
    uberMissed: {
      recovered: 8, interruptedIntakes: 2, error: privateError,
      coverage: { mode: 'direct', mappedStores: 11, locallyEligibleStores: 9, successfulCreatedOrdersReads: 4 },
    },
    cloverInventory: { turnedOff: 7, turnedOn: 2, priceChanges: 3, errors: [privateError] },
    recon: { opened: 5, closed: 2 }, cloverConfigured: true,
    clover: [{ merchantId: 'private-clover', locationCodes: [remote], ok: true, gross: 190, tips: 19, tax: 0, refunds: 20, net: 170, payments: 9 }],
    platformErrors: { uber_eats: privateError },
    stores,
  };
}

function scopedReport(row?: StoreSyncRow) {
  if (!row) return { at, durationMs: 42, stores: [] };
  const { error: _error, ...allowed } = row;
  return { at, durationMs: 42, stores: [allowed] };
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('SESSION_SECRET', 'synthetic-local-sync-report-session-secret');
  vi.stubEnv('DASHBOARD_PASSWORD', 'synthetic-local-sync-report-password');
  vi.stubGlobal('__foodhubMem', undefined);
  vi.mocked(runSync).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('authenticated sync report location scope', () => {
  it('keeps only current, exact bindings from the allowed kitchen in a persisted report', async () => {
    const cookie = await signed('manager', [local]);
    const repo = getRepo();
    const [visible, elsewhere, moved, deleted, newBrand, newProvider, newChannel] = await Promise.all([
      store('visible'), store('outside', remote), store('moved'), store('deleted'),
      store('new-brand'), store('new-provider'), store('new-channel'),
    ]);
    const report = makeReport(...[visible, elsewhere, moved, deleted, newBrand, newProvider, newChannel].map(status));
    await repo.setKv('sync:last', report);
    await repo.updateStore(moved.id, { locationCode: remote });
    await repo.deleteStore(deleted.id);
    await repo.updateStore(newBrand.id, { brandName: 'Fixture updated brand' });
    await repo.updateStore(newProvider.id, { channelStoreId: 'fixture-replacement-provider' });
    await repo.updateStore(newChannel.id, { channel: 'doordash' });

    const response = await GET(req(cookie), undefined);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, report: scopedReport(status(visible)) });
    expect(runSync).not.toHaveBeenCalled();
  });

  it('scopes returned and rate-limited POST reports without changing trigger or force authorization', async () => {
    const visible = status(await store('visible'));
    const privateRow = status(await store('outside', remote));
    const report = makeReport(visible, privateRow);
    const manager = await signed('manager', [local]);
    vi.mocked(runSync).mockResolvedValueOnce({ ran: false, reason: 'Last sync 12 s ago', report });
    const automatic = await POST(req(manager, { trigger: 'auto', force: true }), undefined);
    expect(automatic.status).toBe(200);
    expect(await automatic.json()).toEqual({ ok: true, ran: false, reason: 'Last sync 12 s ago', report: scopedReport(visible) });
    expect(runSync).toHaveBeenNthCalledWith(1, { trigger: 'dashboard-auto', force: false });

    const scopedAdmin = await signed('owner', [local]);
    vi.mocked(runSync).mockResolvedValueOnce({ ran: true, report });
    const forced = await POST(req(scopedAdmin, { force: true }), undefined);
    expect(forced.status).toBe(200);
    expect(await forced.json()).toEqual({ ok: true, ran: true, reason: null, report: scopedReport(visible) });
    expect(runSync).toHaveBeenNthCalledWith(2, { trigger: 'dashboard', force: true });
  });

  it.each([true, false])('preserves the full report for callers with all locations (has coverage: %s)', async (hasCoverage) => {
    const owner = (await sessionCookieFor(null, 'password')).split(';', 1)[0];
    const report = makeReport(status(await store('outside', remote)));
    if (!hasCoverage) delete report.uberMissed?.coverage;
    await getRepo().setKv('sync:last', report);
    const lookup = vi.spyOn(getRepo(), 'listStores').mockRejectedValue(new Error('Simulated store read failure'));
    const get = await GET(req(owner), undefined);
    expect(await get.json()).toEqual({ ok: true, report });
    vi.mocked(runSync).mockResolvedValueOnce({ ran: true, report });
    const post = await POST(req(owner, { force: true }), undefined);
    expect(await post.json()).toEqual({ ok: true, ran: true, reason: null, report });
    expect(runSync).toHaveBeenCalledWith({ trigger: 'dashboard', force: true });
    expect(lookup).not.toHaveBeenCalled();
  });

  it('uses the current tablet kitchen even for an account with access to all kitchens', async () => {
    const deviceId = 'synthetic-sync-report-tablet';
    const cookie = await signed('owner', [], deviceId);
    const repo = getRepo();
    const [first, second] = await Promise.all([store('visible'), store('elsewhere', remote)]);
    const report = makeReport(status(first), status(second));
    await repo.setKv('sync:last', report);
    const enroll = (locationCode: string, revoked = false) => repo.putDocs(DEVICES, [{
      id: deviceId, data: { id: deviceId, name: 'Synthetic report tablet', locationCode, enrolledAt: at, enrolledBy: 'fixture', revoked },
    }]);
    await enroll(local);
    const read = await GET(req(cookie), undefined);
    expect(read.headers.get('cache-control')).toBe('private, no-store');
    expect(await read.json()).toEqual({ ok: true, report: scopedReport(status(first)) });
    await enroll(remote);
    vi.mocked(runSync).mockResolvedValueOnce({ ran: true, report });
    const post = await POST(req(cookie, {}), undefined);
    expect(post.headers.get('cache-control')).toBe('private, no-store');
    expect(await post.json()).toEqual({ ok: true, ran: true, reason: null, report: scopedReport(status(second)) });
    await enroll(remote, true);
    const revoked = await GET(req(cookie), undefined);
    expect(revoked.status).toBe(401);
    expect(await revoked.json()).not.toHaveProperty('report');
  });

  it('returns no report on a cold start and no store rows when the current mappings cannot be read', async () => {
    const cookie = await signed('manager', [local]);
    expect(await (await GET(req(cookie), undefined)).json()).toEqual({ ok: true, report: null });
    vi.mocked(runSync).mockResolvedValueOnce({ ran: false, report: null });
    expect(await (await POST(req(cookie, { trigger: 'auto' }), undefined)).json())
      .toEqual({ ok: true, ran: false, reason: null, report: null });
    vi.spyOn(getRepo(), 'getKv').mockRejectedValueOnce(new Error('Simulated report read failure'));
    expect(await (await GET(req(cookie), undefined)).json()).toEqual({ ok: true, report: null });

    const report = makeReport(status(await store('visible')));
    await getRepo().setKv('sync:last', report);
    vi.spyOn(getRepo(), 'listStores').mockRejectedValue(new Error('Simulated store read failure'));
    expect(await (await GET(req(cookie), undefined)).json()).toEqual({ ok: true, report: scopedReport() });
    vi.mocked(runSync).mockResolvedValueOnce({ ran: true, report });
    expect(await (await POST(req(cookie, {}), undefined)).json()).toEqual({ ok: true, ran: true, reason: null, report: scopedReport() });
  });

  it('requires a session and preserves the separate permission to trigger a sync', async () => {
    const analyst = await signed('analyst', [local]);
    expect((await GET(req(), undefined)).status).toBe(401);
    expect((await POST(req(undefined, {}), undefined)).status).toBe(401);
    expect((await GET(req(analyst), undefined)).status).toBe(200);
    expect((await POST(req(analyst, {}), undefined)).status).toBe(403);
    expect(runSync).not.toHaveBeenCalled();
  });
});
