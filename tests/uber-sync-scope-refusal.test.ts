import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetUberTokenMemory } from '../lib/foodhub/adapters/uber-eats';
import { getRepo } from '../lib/foodhub/repo';
import { getWatchSettings, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';
import { lastSyncReport, runSync } from '../lib/foodhub/sync';
import type { ChannelStore, PlatformStatus } from '../lib/foodhub/types';

const UBER_AUTH = 'https://uber-auth.example.test';
const UBER_API = 'https://uber-api.example.test';
const DOORDASH_API = 'https://doordash-api.example.test';
const STORE_READ_SCOPE = 'eats.store';
const EXPLICIT_SCOPE = 'eats.order eats.store';
const DIRECT_STORES = 8;
const BEFORE_CHECK = '2025-01-01T12:00:00.000Z';
const DOORDASH_STORE = 'test-doordash-store';
const RELAY_STORE = 'relay:test-uber-screen';
const WATCH_ACTOR = { username: 'owner', name: 'Owner', source: 'dashboard' as const };

let tokenScopes: string[];
let uberReads: string[];
let doordashReads: string[];
let unexpected: string[];
let oauthError: (scope: string) => string | null;
let uberReadStatus: number;
let doordashReadStatus: number;
let storesBefore: ChannelStore[];

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  vi.stubEnv('FOODHUB_MEV', 'off');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('ALERT_WEBHOOK_URL', undefined);
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
  vi.stubEnv('TWILIO_ACCOUNT_SID', undefined);
  vi.stubEnv('TWILIO_AUTH_TOKEN', undefined);
  vi.stubEnv('TWILIO_FROM', undefined);
  vi.stubEnv('CLOVER_MERCHANT_ID', undefined);
  vi.stubEnv('CLOVER_MERCHANT_TOKENS', undefined);
  vi.stubEnv('CLOVER_CLIENT_ID', undefined);
  vi.stubEnv('UBER_AUTH_URL', `${UBER_AUTH}/oauth/v2/token`);
  vi.stubEnv('UBER_BASE_URL', UBER_API);
  vi.stubEnv('UBER_CLIENT_ID', 'test-uber-app');
  vi.stubEnv('UBER_CLIENT_SECRET', 'test-uber-secret');
  vi.stubEnv('UBER_ACCESS_TOKEN', undefined);
  vi.stubEnv('UBER_OAUTH_SCOPE', EXPLICIT_SCOPE);
  vi.stubEnv('DOORDASH_BASE_URL', DOORDASH_API);
  vi.stubEnv('DOORDASH_ENV', 'production');
  vi.stubEnv('DOORDASH_PROVIDER_TYPE', 'test_marketplace');
  vi.stubEnv('DOORDASH_DEVELOPER_ID', 'test-doordash-app');
  vi.stubEnv('DOORDASH_KEY_ID', 'test-doordash-key');
  vi.stubEnv('DOORDASH_SIGNING_SECRET', Buffer.from('test-doordash-secret').toString('base64'));
  vi.stubGlobal('__foodhubMem', undefined);
  forgetUberTokenMemory();

  tokenScopes = [];
  uberReads = [];
  doordashReads = [];
  unexpected = [];
  oauthError = () => 'invalid_scope';
  uberReadStatus = 200;
  doordashReadStatus = 200;
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const { origin, pathname } = new URL(String(input));
    const method = init?.method ?? 'GET';
    if (origin === UBER_AUTH && pathname === '/oauth/v2/token' && method === 'POST') {
      const params = new URLSearchParams(String(init?.body));
      const scope = params.get('scope') ?? '';
      tokenScopes.push(scope);
      const error = oauthError(scope);
      if (error) return Response.json({ error, error_description: 'Synthetic OAuth refusal' }, { status: 400 });
      return Response.json({ access_token: 'test-uber-token' });
    }
    const store = /^\/v1\/eats\/store\/(test-uber-store-\d+)\/status$/.exec(pathname);
    if (origin === UBER_API && method === 'GET' && store) {
      uberReads.push(store[1]);
      if (uberReadStatus !== 200) return Response.json({ error: 'invalid_scope' }, { status: uberReadStatus });
      return Response.json({ status: 'ONLINE' });
    }
    if (origin === DOORDASH_API && pathname === `/api/v1/stores/${DOORDASH_STORE}/store_details` && method === 'GET') {
      doordashReads.push(DOORDASH_STORE);
      if (doordashReadStatus !== 200) return Response.json({}, { status: doordashReadStatus });
      return Response.json({ is_active: true });
    }
    unexpected.push(`${method} ${origin}${pathname}`);
    throw new Error('Unexpected provider request');
  }));

  const repo = getRepo();
  await repo.setKv('watch:settings', { enabled: false });
  const future = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  const store = { locationCode: 'TEST_KITCHEN', autoAccept: false };
  storesBefore = await Promise.all(Array.from({ length: DIRECT_STORES }, (_, index) => {
    const pausedUntil = index % 2 === 0 ? future : null;
    const platformStatus: PlatformStatus = {
      state: pausedUntil ? 'paused' : 'online', detail: `Saved provider status ${index}`, until: pausedUntil, checkedAt: BEFORE_CHECK, source: 'webhook',
    };
    return repo.upsertStore({ ...store, channel: 'uber_eats', channelStoreId: `test-uber-store-${index}`, brandName: `Test Uber ${index}`, online: !pausedUntil, pausedUntil, meta: { platformStatus } });
  }));
  await repo.upsertStore({ ...store, channel: 'uber_eats', channelStoreId: RELAY_STORE, brandName: 'Test relay', online: false, meta: {} });
  await repo.upsertStore({ ...store, channel: 'doordash', channelStoreId: DOORDASH_STORE, brandName: 'Test DoorDash', online: true, meta: {} });
});

afterEach(() => {
  forgetUberTokenMemory();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Uber OAuth scope refusal in status sync', () => {
  it('uses one app token attempt per sync, preserves the saved states and retries next run', async () => {
    const failed = await runSync({ force: true, trigger: 'test-scope-refusal' });
    expect(failed.ran).toBe(true);
    expect(tokenScopes).toEqual([STORE_READ_SCOPE]);
    expect(uberReads).toEqual([]);
    expect(doordashReads).toEqual([DOORDASH_STORE]);
    expect(failed.report?.platformErrors?.uber_eats).toMatch(/invalid_scope/i);
    expect(await lastSyncReport()).toMatchObject({ platformErrors: { uber_eats: expect.stringMatching(/invalid_scope/i) } });
    for (const saved of storesBefore) {
      const current = await getRepo().getStore(saved.id);
      const status = saved.meta.platformStatus as PlatformStatus;
      expect(failed.report?.stores.find((row) => row.storeId === saved.id)).toMatchObject({ ok: false, changed: false, state: status.state });
      expect(current).toMatchObject({ online: saved.online, pausedUntil: saved.pausedUntil, meta: { platformStatus: { state: status.state, detail: status.detail, until: status.until } } });
    }
    expect(failed.report?.stores.find((row) => row.channelStoreId === RELAY_STORE)).toMatchObject({ polled: false, ok: true, state: 'paused' });
    expect(failed.report?.stores.find((row) => row.channelStoreId === DOORDASH_STORE)).toMatchObject({ polled: true, ok: true, state: 'online' });

    oauthError = () => null;
    const recovered = await runSync({ force: true, trigger: 'test-scope-recovered' });
    expect(recovered.ran).toBe(true);
    expect(tokenScopes).toEqual([STORE_READ_SCOPE, STORE_READ_SCOPE]);
    expect([...uberReads].sort()).toEqual(storesBefore.map((s) => s.channelStoreId).sort());
    expect(recovered.report?.platformErrors?.uber_eats).toBeUndefined();
    expect((await getRepo().getStore(storesBefore[0].id))).toMatchObject({ online: true, pausedUntil: null, meta: { platformStatus: { state: 'online' } } });
    expect(unexpected).toEqual([]);
  });

  it('polls current Uber status with only the store scope when broader grants are refused', async () => {
    vi.stubEnv('UBER_OAUTH_SCOPE', undefined);
    oauthError = (scope) => scope === STORE_READ_SCOPE ? null : 'invalid_scope';
    const result = await runSync({ force: true });
    expect(tokenScopes).toEqual([STORE_READ_SCOPE]);
    expect([...uberReads].sort()).toEqual(storesBefore.map((store) => store.channelStoreId).sort());
    expect(result.report?.stores.find((row) => row.channelStoreId === RELAY_STORE)).toMatchObject({ polled: false, ok: true });
    expect(doordashReads).toEqual([DOORDASH_STORE]);
    expect(result.report?.platformErrors?.uber_eats).toBeUndefined();
    expect(unexpected).toEqual([]);
  });

  it('does not request an intentionally omitted scope and keeps other sync paths running', async () => {
    vi.stubEnv('UBER_OAUTH_SCOPE', 'eats.order');
    const result = await runSync({ force: true });
    expect(tokenScopes).toEqual([]);
    expect(uberReads).toEqual([]);
    expect(doordashReads).toEqual([DOORDASH_STORE]);
    expect(result.report?.platformErrors?.uber_eats).toMatch(/UBER_OAUTH_SCOPE.*eats\.store/);
    expect(result.report?.stores.find((row) => row.storeId === storesBefore[0].id)).toMatchObject({ state: 'paused', ok: false, changed: false });
    expect(result.report?.stores.find((row) => row.channelStoreId === RELAY_STORE)).toMatchObject({ polled: false, ok: true });
    expect(unexpected).toEqual([]);
  });

  it('keeps using the configured static token without an OAuth request', async () => {
    vi.stubEnv('UBER_ACCESS_TOKEN', 'synthetic-static-token');
    vi.stubEnv('UBER_OAUTH_SCOPE', 'eats.order');
    const result = await runSync({ force: true });
    expect(tokenScopes).toEqual([]);
    expect(uberReads).toHaveLength(DIRECT_STORES);
    expect(result.report?.platformErrors?.uber_eats).toBeUndefined();
    expect(unexpected).toEqual([]);
  });

  it('does not treat a store status HTTP 400 as an app OAuth scope refusal', async () => {
    oauthError = () => null;
    uberReadStatus = 400;
    const result = await runSync({ force: true });
    expect(tokenScopes).toEqual([STORE_READ_SCOPE]);
    expect(uberReads).toHaveLength(DIRECT_STORES);
    expect(result.report?.platformErrors?.uber_eats).toBeUndefined();
    expect(result.report?.stores.find((row) => row.storeId === storesBefore[0].id)).toMatchObject({ state: 'paused', ok: false, error: 'Uber status HTTP 400' });
    expect(unexpected).toEqual([]);
  });
  it('opens a non-escalating Watchtower incident for a fresh OAuth scope refusal and resolves it after recovery', async () => {
    const failed = await runSync({ force: true, trigger: 'test-scope-refusal' });
    expect(failed.report?.platformErrors?.uber_eats).toMatch(/invalid_scope/i);
    const failedAt = failed.report?.at;
    if (!failedAt) throw new Error('The failed sync did not return its timestamp.');

    await saveWatchSettings({ enabled: true }, WATCH_ACTOR);
    await runWatch({ force: true, now: Date.parse(failedAt) + 1_000 });
    const incident = (await listIncidents({ status: ['open'] })).find((item) => item.kind === 'platform_auth_failed' && item.channel === 'uber_eats');
    expect(incident).toMatchObject({ id: expect.any(String), key: 'platform_auth_failed:uber_eats', kind: 'platform_auth_failed', channel: 'uber_eats', title: 'Autorisation Uber Eats refusée', severity: 'critical', status: 'open' });
    expect(incident?.detail ?? '').toMatch(/portées/i);
    expect(incident?.detail ?? '').not.toMatch(/invalid_scope|eats\.store|test-uber-secret/i);
    expect((await getWatchSettings()).rules.platform_auth_failed).toEqual({ enabled: true, escalate: false });

    // Stale reports, absent status reads, and partial failures cannot prove recovery.
    const originalId = incident?.id;
    await runWatch({ force: true, now: Date.parse(failedAt) + 16 * 60_000 });
    expect((await listIncidents({ status: ['open'] })).find((item) => item.kind === 'platform_auth_failed')?.id).toBe(originalId);
    for (const stores of [
      [],
      [{ storeId: storesBefore[0].id, channel: 'uber_eats', polled: true, ok: true }],
      storesBefore.map((store, index) => ({ storeId: store.id, channel: 'uber_eats', polled: true, ok: index !== 0 })),
    ]) {
      await getRepo().setKv('sync:last', { at: failedAt, stores });
      await runWatch({ force: true, now: Date.parse(failedAt) + 2_000 });
      expect((await listIncidents({ status: ['open'] })).find((item) => item.kind === 'platform_auth_failed')?.id).toBe(originalId);
    }

    oauthError = () => null;
    const recovered = await runSync({ force: true, trigger: 'test-scope-recovered' });
    expect(recovered.report?.platformErrors?.uber_eats).toBeUndefined();
    const recoveredAt = recovered.report?.at;
    if (!recoveredAt) throw new Error('The recovered sync did not return its timestamp.');
    await runWatch({ force: true, now: Date.parse(recoveredAt) + 1_000 });

    const resolved = (await listIncidents({ status: ['resolved'] })).find((item) => item.kind === 'platform_auth_failed' && item.channel === 'uber_eats');
    expect(resolved).toMatchObject({ id: originalId, status: 'resolved' });
    expect(unexpected).toEqual([]);
  });

  it('does not open a fresh authorization incident from a stale sync report', async () => {
    await saveWatchSettings({ enabled: true }, WATCH_ACTOR);
    const now = Date.now();
    await getRepo().setKv('sync:last', {
      at: new Date(now - 16 * 60_000).toISOString(),
      platformErrors: { uber_eats: 'OAuth refused: invalid_scope' },
    });
    await runWatch({ force: true, now });
    expect((await listIncidents({ status: ['open'] })).some((item) => item.kind === 'platform_auth_failed')).toBe(false);
  });

  it('detects DoorDash row-level authorization refusal, retains an incident beyond three days, and requires all direct reads', async () => {
    oauthError = () => null;
    doordashReadStatus = 403;
    const failed = await runSync({ force: true, trigger: 'test-doordash-auth-refusal' });
    expect(failed.report?.platformErrors?.doordash).toBeUndefined();
    const failedAt = failed.report?.at;
    if (!failedAt) throw new Error('Missing sync report timestamp');
    const first = (await getRepo().listStores()).find((store) => store.channelStoreId === DOORDASH_STORE);
    if (!first) throw new Error('Missing DoorDash fixture');
    expect(failed.report?.stores.find((row) => row.storeId === first.id)).toMatchObject({ polled: true, ok: false, error: 'DoorDash store_details HTTP 403' });
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false }, WATCH_ACTOR);
    const start = Date.parse(failedAt) + 1_000;
    await runWatch({ force: true, now: start });
    const incidents = () => listIncidents().then((items) => items.filter((item) => item.kind === 'platform_auth_failed' && item.channel === 'doordash'));
    const original = (await incidents())[0];
    expect(original).toMatchObject({ status: 'open', severity: 'critical' });
    const later = start + 4 * 86400_000;
    await runWatch({ force: true, now: later });
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    const second = await getRepo().upsertStore({ channel: 'doordash', channelStoreId: 'test-doordash-second', brandName: 'Test second', locationCode: 'TEST_KITCHEN', autoAccept: false, online: true, meta: {} });
    const relay = await getRepo().upsertStore({ channel: 'doordash', channelStoreId: 'relay:test-dd', brandName: 'Test relay DD', locationCode: 'TEST_KITCHEN', autoAccept: false, online: false, meta: {} });
    const row = (store: ChannelStore, ok: boolean, polled = true, error?: string) => ({ storeId: store.id, channel: store.channel, polled, ok, error });
    await getRepo().setKv('sync:last', { at: new Date(later + 1_000).toISOString(), stores: [row(first, false, true, 'DoorDash store_details HTTP 401')] });
    await runWatch({ force: true, now: later + 2_000 });
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    await getRepo().setKv('sync:last', { at: new Date(later + 3_000).toISOString(), stores: [row(first, true), row(relay, true, false)] });
    await runWatch({ force: true, now: later + 4_000 });
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    await getRepo().setKv('sync:last', { at: new Date(later + 5_000).toISOString(), stores: [row(first, true), row(second, true), row(relay, false, false)] });
    await runWatch({ force: true, now: later + 6_000 });
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'resolved' }]);
    expect(unexpected).toEqual([]);
  });

  it('detects Clover payment-read refusal and only resolves with a complete enumerated merchant batch', async () => {
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false }, WATCH_ACTOR);
    const now = Date.now();
    const expected = ['TESTMERCHANTA', 'TESTMERCHANTB'];
    const row = (merchantId: string, ok: boolean, error?: string) => ({ merchantId, ok, error });
    const incidents = () => listIncidents().then((items) => items.filter((item) => item.kind === 'platform_auth_failed' && item.channel === 'clover'));
    await getRepo().setKv('sync:last', { at: new Date(now).toISOString(), cloverConfigured: true, cloverExpectedMerchantIds: expected, clover: [row(expected[0], false, 'Clover payments HTTP 401'), row(expected[1], true)] });
    await runWatch({ force: true, now: now + 1_000 });
    const original = (await incidents())[0];
    expect(original).toMatchObject({ status: 'open', severity: 'critical' });
    expect(original.detail).not.toContain(expected[0]);
    const incomplete = [
      { clover: [row(expected[0], true), row(expected[1], true)] },
      { cloverExpectedMerchantIds: [], clover: [row(expected[0], true)] },
      { cloverExpectedMerchantIds: expected, clover: [] },
      { cloverExpectedMerchantIds: expected, clover: [row(expected[0], true)] },
      { cloverExpectedMerchantIds: expected, clover: [row(expected[0], true), row('UNRELATED', true)] },
      { cloverExpectedMerchantIds: expected, clover: [row(expected[0], true), row(expected[1], false, 'Clover payments HTTP 500')] },
    ];
    for (const [i, report] of incomplete.entries()) {
      const at = now + (i + 2) * 1_000;
      await getRepo().setKv('sync:last', { at: new Date(at).toISOString(), cloverConfigured: true, ...report });
      await runWatch({ force: true, now: at + 100 });
      expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    }
    await getRepo().setKv('sync:last', { at: new Date(now + 10_000).toISOString(), cloverConfigured: true, cloverExpectedMerchantIds: expected, clover: expected.map((id) => row(id, true)) });
    await runWatch({ force: true, now: now + 11_000 });
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'resolved' }]);
    expect(unexpected).toEqual([]);
  });


  it.each([401, 403])('uses one Clover incident for refund HTTP %i and payment authorization failures until a complete recovery', async (status) => {
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false }, WATCH_ACTOR);
    const now = Date.now();
    const expected = ['TESTMERCHANTA', 'TESTMERCHANTB'];
    const row = (merchantId: string, ok: boolean, error?: string) => ({ merchantId, ok, error });
    const incidents = () => listIncidents().then((items) => items.filter((item) => item.kind === 'platform_auth_failed' && item.channel === 'clover'));
    const report = async (offset: number, clover: ReturnType<typeof row>[]) => {
      const at = now + offset;
      await getRepo().setKv('sync:last', { at: new Date(at).toISOString(), cloverConfigured: true, cloverExpectedMerchantIds: expected, clover });
      await runWatch({ force: true, now: at + 100 });
    };
    await report(0, [row(expected[0], false, `Clover refunds HTTP ${status}`), row(expected[1], true)]);
    const original = (await incidents())[0];
    expect(await incidents()).toMatchObject([{ key: 'platform_auth_failed:clover', status: 'open', severity: 'critical' }]);
    expect(original.detail).not.toContain(expected[0]);
    expect((await getWatchSettings()).rules.platform_auth_failed).toEqual({ enabled: true, escalate: false });
    await report(1_000, [row(expected[0], false, `Clover refunds HTTP ${status}`), row(expected[1], false, 'Clover payments HTTP 403')]);
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    await report(2_000, [row(expected[0], true), row(expected[1], false, 'Clover refunds HTTP 503')]);
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    await report(3_000, [row(expected[0], true)]);
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'open' }]);
    await report(4_000, expected.map((id) => row(id, true)));
    expect(await incidents()).toMatchObject([{ id: original.id, status: 'resolved' }]);
    expect(unexpected).toEqual([]);
  });

  it('does not label missing stores, transient provider errors, or unpolled relay rows as authorization refusals', async () => {
    await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false }, WATCH_ACTOR);
    const now = Date.now();
    await getRepo().setKv('sync:last', {
      at: new Date(now).toISOString(),
      stores: [
        { channel: 'doordash', polled: true, ok: false, error: 'DoorDash store_details HTTP 404' },
        { channel: 'uber_eats', polled: true, ok: false, error: 'Uber status HTTP 400' },
        { channel: 'doordash', polled: false, ok: false, error: 'DoorDash store_details HTTP 403' },
      ],
      cloverConfigured: true,
      cloverExpectedMerchantIds: ['TESTMERCHANTA'],
      clover: [{ merchantId: 'TESTMERCHANTA', ok: false, error: 'Clover refunds HTTP 503' }],
    });
    await runWatch({ force: true, now: now + 1_000 });
    expect((await listIncidents()).filter((item) => item.kind === 'platform_auth_failed')).toEqual([]);
    expect(unexpected).toEqual([]);
  });

});
