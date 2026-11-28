import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as disconnectStore } from '../app/api/foodhub/uber-connect/disconnect/route';
import { POST as receiveUber } from '../app/api/foodhub/webhooks/uber-eats/route';
import { forgetUberTokenMemory } from '../lib/foodhub/adapters/uber-eats';
import { getInboxEntry } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';

const callbacks = vi.hoisted(() => [] as Array<() => Promise<void>>);
vi.mock('next/server', async (original) => ({
  ...await original<typeof import('next/server')>(),
  after: (callback: () => Promise<void>) => { callbacks.push(callback); },
}));

const api = 'https://uber-provision.example.test';
const storeId = 'synthetic-uber-provision-store';
const webhookKey = 'synthetic-webhook-signing-key';
const ownerPassword = 'synthetic-owner-password';
const sessionId = '7'.repeat(36);
const older = '2026-11-27T11:00:00.000Z';
const posPath = '/v1/eats/stores/' + storeId + '/pos_data';

function heldReply() {
  let start!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { start = resolve; });
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  return { entered, release, wait: () => { start(); return waiting; } };
}

function provider(hold?: { method: 'GET' | 'PATCH'; wait: () => Promise<void> }, patchStatus = 204) {
  let enabled = false;
  const methods: string[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe(api + posPath);
    const method = init?.method ?? 'GET';
    methods.push(method);
    expect(new Headers(init?.headers).get('authorization'))
      .toBe(method === 'DELETE' ? 'Bearer fixture-merchant-token' : 'Bearer fixture-app-token');
    if (method === hold?.method && methods.filter((item) => item === method).length === 1) await hold.wait();
    if (method === 'GET') return Response.json({ order_manager_client_id: 'fixture-app-id', integration_enabled: enabled });
    if (method === 'PATCH') {
      expect(init?.body).toBe(JSON.stringify({ integration_enabled: true }));
      enabled = patchStatus === 204;
      return new Response(null, { status: patchStatus });
    }
    if (method === 'DELETE') return new Response(null, { status: 204 });
    throw new Error('Unexpected provider method');
  });
  vi.stubGlobal('fetch', fetch);
  return methods;
}

async function mappedStore(meta: Record<string, unknown> = {}) {
  return getRepo().upsertStore({
    channel: 'uber_eats', channelStoreId: storeId, brandName: 'Fixture brand', locationCode: 'KITCHEN_FIXTURE',
    cloverMerchantId: 'TESTMERCH0001', online: true, autoAccept: false,
    meta: { provisionedAt: older, awaitingProvision: true, retained: 'initial', ...meta },
  });
}

async function signedEvent(eventId: string, type = 'store.provisioned', meta: Record<string, string> = {}) {
  const raw = JSON.stringify({ event_id: eventId, event_type: type, meta: { resource_id: storeId, ...meta }, perform_refresh_menu: type === 'store.provisioned' });
  const response = await receiveUber(new NextRequest('http://hub.local/api/foodhub/webhooks/uber-eats', {
    method: 'POST', body: raw, headers: { 'x-uber-signature': createHmac('sha256', webhookKey).update(raw).digest('hex') },
  }));
  expect(response.status).toBe(200);
  expect(await getInboxEntry(eventId)).toMatchObject({ status: 'received' });
  const callback = callbacks.shift();
  if (!callback) throw new Error('Provider receipt did not queue inbox processing');
  return { done: callback() };
}

async function confirmedDisconnect() {
  const response = await disconnectStore(new Request('http://hub.local/api/foodhub/uber-connect/disconnect', {
    method: 'POST',
    headers: {
      authorization: 'Basic ' + Buffer.from('owner:' + ownerPassword).toString('base64'),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ id: sessionId, storeId }),
  }), undefined);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json()).not.toHaveProperty('mappingConflict', true);
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', ownerPassword);
  vi.stubEnv('UBER_WEBHOOK_SIGNING_KEY', webhookKey);
  vi.stubEnv('UBER_CLIENT_ID', 'fixture-app-id');
  vi.stubEnv('UBER_CLIENT_SECRET', 'fixture-app-secret');
  vi.stubEnv('UBER_ACCESS_TOKEN', 'fixture-app-token');
  vi.stubEnv('UBER_BASE_URL', api);
  vi.stubEnv('UBER_AUTH_URL', api + '/oauth/v2/token');
  vi.stubEnv('UBER_OAUTH_SCOPE', 'eats.order eats.store');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'true');
  vi.stubEnv('FOODHUB_VIA_CLOVER', undefined);
  vi.stubEnv('FOODHUB_MENU_LOCKED_STORES', undefined);
  vi.stubGlobal('__foodhubMem', undefined);
  callbacks.length = 0;
  forgetUberTokenMemory();
  await getRepo().setKv('uber-connect:' + sessionId, {
    createdAt: Date.now(), token: 'fixture-merchant-token', stores: [{ id: storeId, name: 'Fixture Uber store' }],
  });
});

afterEach(() => {
  forgetUberTokenMemory();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('signed Uber availability notices during store changes', () => {
  it.each(['disconnect', 'remap', 'availability', 'metadata'] as const)('preserves a concurrent %s before saving the notice', async (change) => {
    const repo = getRepo();
    const mapped = await mappedStore({ uberPos: { storeId, orderManager: 'foodhub', integrationEnabled: true } });
    const calls = provider();
    const held = heldReply();
    const original = repo.updateStore.bind(repo);
    let statusWrites = 0;
    vi.spyOn(repo, 'updateStore').mockImplementation(async (id, patch, expected) => {
      if (patch.lastStatusSource === 'uber_eats:webhook' && ++statusWrites === 1) await held.wait();
      return original(id, patch, expected);
    });
    const eventId = 'status-race-' + change;
    const { done } = await signedEvent(eventId, 'store.status.changed', { status: 'PAUSED' });
    try {
      await Promise.race([held.entered, done.then(() => { throw new Error('Expected availability write was never issued'); })]);
      if (change === 'disconnect') await confirmedDisconnect();
      if (change === 'remap') await original(mapped.id, { locationCode: 'NEW_KITCHEN', cloverMerchantId: 'TESTMERCH0002', meta: { retained: 'new link' } });
      if (change === 'availability') await original(mapped.id, { online: false, pausedUntil: '2026-11-29T04:00:00.000Z', lastStatusSource: 'operator', meta: { ...mapped.meta, platformStatus: { state: 'paused', detail: 'operator reason' } } });
      if (change === 'metadata') await original(mapped.id, { meta: { ...mapped.meta, retained: 'operator edit' } });
      const changed = await repo.getStore(mapped.id);
      expect(changed).not.toEqual(mapped);
      held.release();
      await done;

      const saved = await repo.getStore(mapped.id);
      const activity = (await repo.listActivity({ limit: 20 })).filter((entry) => entry.action === 'platform_paused');
      if (change === 'metadata') {
        expect(saved).toMatchObject({ online: false, lastStatusSource: 'uber_eats:webhook', meta: { retained: 'operator edit', platformStatus: { state: 'paused' } } });
        expect(activity).toHaveLength(1);
      } else {
        expect(saved).toEqual(changed);
        expect(activity).toEqual([]);
      }
      expect(await getInboxEntry(eventId)).toMatchObject({ status: 'done', result: change === 'metadata' ? 'store paused' : 'store status not applied; mapping or availability changed' });
      expect(calls).toEqual(change === 'disconnect' ? ['DELETE'] : []);
    } finally {
      held.release();
      await done;
    }
  });
});

describe('signed Uber provisioning receipts', () => {
  it('does not replay an older activation after an already completed disconnect', async () => {
    const repo = getRepo();
    const mapped = await mappedStore();
    const calls = provider();
    await confirmedDisconnect();
    const disconnected = await repo.getStore(mapped.id);

    await (await signedEvent('stale-ub-provision')).done;
    expect(calls).toEqual(['DELETE']);
    expect(await repo.getStore(mapped.id)).toEqual(disconnected);
    expect(await getInboxEntry('stale-ub-provision')).toMatchObject({ status: 'done', result: 'store provisioning needs review' });
    expect(await repo.listActivity({ limit: 20 })).toContainEqual(expect.objectContaining({ action: 'uber_provision_review', status: 'info' }));
  });

  it.each(['GET', 'PATCH'] as const)('preserves a newer disconnect when a provisioning %s is held', async (method) => {
    const repo = getRepo();
    const mapped = await mappedStore();
    const held = heldReply();
    const calls = provider({ method, wait: held.wait });
    const eventId = 'held-ub-provision-' + method;
    const { done } = await signedEvent(eventId);
    try {
      await Promise.race([held.entered, done.then(() => { throw new Error('Expected provider operation was never issued'); })]);
      await confirmedDisconnect();
      const disconnected = await repo.getStore(mapped.id);
      held.release();

      await done;
      expect(await repo.getStore(mapped.id)).toEqual(disconnected);
      expect(await getInboxEntry(eventId)).toMatchObject({ status: 'done', result: 'store provisioning needs review' });
      expect(calls).toEqual(method === 'GET' ? ['GET', 'DELETE'] : ['GET', 'PATCH', 'DELETE']);
      expect(await repo.listActivity({ limit: 20 })).not.toContainEqual(expect.objectContaining({ action: 'platform_provisioned', status: 'success' }));
    } finally {
      held.release();
      await done;
    }
  });

  it('rechecks authorization after OAuth refresh before retrying a provider 401', async () => {
    vi.stubEnv('UBER_ACCESS_TOKEN', undefined);
    const repo = getRepo();
    const mapped = await mappedStore();
    const refresh = heldReply();
    const methods: string[] = [];
    let exchanges = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(api);
      if (url.pathname === '/oauth/v2/token') {
        exchanges++;
        if (exchanges === 2) await refresh.wait();
        return Response.json({ access_token: 'refreshed-app-token-' + exchanges, expires_in: 3600 });
      }
      expect(url.pathname).toBe(posPath);
      const method = init?.method ?? 'GET';
      methods.push(method);
      const bearer = new Headers(init?.headers).get('authorization');
      if (method === 'GET') return Response.json({ order_manager_client_id: 'fixture-app-id', integration_enabled: false });
      if (method === 'DELETE') {
        expect(bearer).toBe('Bearer fixture-merchant-token');
        return new Response(null, { status: 204 });
      }
      expect(method).toBe('PATCH');
      return new Response(null, { status: bearer === 'Bearer refreshed-app-token-1' ? 401 : 204 });
    }));
    const { done } = await signedEvent('held-refresh');
    try {
      await Promise.race([refresh.entered, done.then(() => { throw new Error('Expected OAuth refresh was never issued'); })]);
      await confirmedDisconnect();
      const disconnected = await repo.getStore(mapped.id);
      refresh.release();
      await done;

      expect(exchanges).toBe(2);
      expect(methods).toEqual(['GET', 'PATCH', 'DELETE']);
      expect(await getInboxEntry('held-refresh')).toMatchObject({ status: 'done', result: 'store provisioning needs review' });
      expect(await repo.getStore(mapped.id)).toEqual(disconnected);
    } finally {
      refresh.release();
      await done;
    }
  });

  it.each(['protected', 'via Clover'] as const)('does not automatically PATCH a %s store', async (restriction) => {
    const repo = getRepo();
    const mapped = await mappedStore(restriction === 'protected' ? { doNotTouch: true } : {});
    if (restriction === 'via Clover') vi.stubEnv('FOODHUB_VIA_CLOVER', 'uber_eats');
    const calls = provider();
    await (await signedEvent('observe-only-' + restriction)).done;

    expect(calls).toEqual(['GET']);
    expect(await repo.getStore(mapped.id)).toMatchObject({
      meta: { provisioned: true, retained: 'initial', uberPos: { integrationEnabled: false } },
    });
    expect(await repo.listActivity({ limit: 20 })).not.toContainEqual(expect.objectContaining({ action: 'platform_provisioned', status: 'success' }));
  });

  it('records a historical activation without sending an automatic PATCH', async () => {
    const repo = getRepo();
    const mapped = await mappedStore({ awaitingProvision: false, provisioned: true });
    const calls = provider();
    await (await signedEvent('historical-provisioning')).done;

    expect(calls).toEqual(['GET']);
    expect(await getInboxEntry('historical-provisioning')).toMatchObject({
      status: 'done', result: 'store provisioning recorded; routing unconfirmed',
    });
    expect(await repo.getStore(mapped.id)).toMatchObject({ meta: { provisioned: true, uberPos: { integrationEnabled: false } } });
  });

  it('sends only one automatic PATCH for two simultaneous signed receipts of the same activation', async () => {
    const repo = getRepo();
    const mapped = await mappedStore({ uberPos: { storeId, orderManager: 'foodhub', integrationEnabled: false } });
    const held = heldReply();
    const calls = provider({ method: 'PATCH', wait: held.wait });
    const { done: first } = await signedEvent('provision-concurrent-first');
    try {
      await Promise.race([held.entered, first.then(() => { throw new Error('The first PATCH was never issued'); })]);
      await (await signedEvent('provision-concurrent-second')).done;
      expect(await getInboxEntry('provision-concurrent-second')).toMatchObject({ status: 'done', result: 'store provisioning needs review' });
      expect(await repo.getStore(mapped.id)).toEqual(mapped);
      expect(calls).toEqual(['GET', 'PATCH']);

      held.release();
      await first;
      expect(calls).toEqual(['GET', 'PATCH', 'GET']);
      expect(await getInboxEntry('provision-concurrent-first')).toMatchObject({ status: 'done', result: 'store connected' });
      expect(await repo.getStore(mapped.id)).toMatchObject({
        meta: { awaitingProvision: false, uberPos: { integrationEnabled: true, orderManager: 'foodhub' } },
      });
    } finally {
      held.release();
      await first;
    }
  });

  it('keeps an uncertain PATCH under review without consuming or retrying the authorization', async () => {
    const repo = getRepo();
    const mapped = await mappedStore();
    const calls = provider(undefined, 503);
    await (await signedEvent('provision-uncertain')).done;
    await (await signedEvent('provision-uncertain-redelivery')).done;

    expect(calls).toEqual(['GET', 'PATCH']);
    expect(await repo.getStore(mapped.id)).toEqual(mapped);
    expect(await getInboxEntry('provision-uncertain')).toMatchObject({ status: 'done', result: 'store provisioning needs review' });
    expect(await getInboxEntry('provision-uncertain-redelivery')).toMatchObject({ status: 'done', result: 'store provisioning needs review' });
  });

  it('honors a new explicit activation and merges unrelated changes during its POS read', async () => {
    const repo = getRepo();
    const mapped = await mappedStore({ uberDisconnectedAt: older, provisionedAt: '2026-11-28T13:00:00.000Z' });
    const first = heldReply();
    const calls = provider({ method: 'GET', wait: first.wait });
    const { done } = await signedEvent('new-activation');
    try {
      await Promise.race([first.entered, done.then(() => { throw new Error('Expected provider read was never issued'); })]);
      await repo.updateStore(mapped.id, { meta: { ...mapped.meta, retained: 'updated' } });
      first.release();
      await done;

      expect(calls).toEqual(['GET', 'PATCH', 'GET']);
      expect(await getInboxEntry('new-activation')).toMatchObject({ status: 'done', result: 'store connected' });
      expect(await repo.getStore(mapped.id)).toMatchObject({
        meta: { provisioned: true, awaitingProvision: false, retained: 'updated', uberPos: { orderManager: 'foodhub', integrationEnabled: true } },
      });
    } finally {
      first.release();
      await done;
    }
  });

  it('records signed provider-only reconnection when POS data is unavailable', async () => {
    const repo = getRepo();
    const mapped = await mappedStore({ provisioned: true, uberPos: { storeId, orderManager: 'foodhub', integrationEnabled: true } });
    const methods: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(api + posPath);
      methods.push(init?.method ?? 'GET');
      return new Response(null, { status: 404 });
    }));
    await (await signedEvent('provider-disconnect', 'store.deprovisioned')).done;
    const disconnected = await repo.getStore(mapped.id);
    expect(disconnected?.meta).toMatchObject({ provisioned: false, awaitingProvision: false });
    expect(disconnected?.meta).not.toHaveProperty('uberDisconnectedAt');
    await (await signedEvent('provider-reconnect')).done;

    expect(methods).toEqual(['GET']);
    expect(await getInboxEntry('provider-reconnect')).toMatchObject({ status: 'done', result: 'store provisioning recorded; routing unconfirmed' });
    const reconnected = await repo.getStore(mapped.id);
    expect(reconnected?.meta).toMatchObject({ provisioned: true, awaitingProvision: false });
    expect(reconnected?.meta).not.toHaveProperty('uberPos');
    expect(await repo.listActivity({ limit: 20 })).toContainEqual(expect.objectContaining({ action: 'platform_provisioned', status: 'info' }));
  });

  it('keeps an older pending activation read-only after a provider deprovision', async () => {
    const repo = getRepo();
    const mapped = await mappedStore({ provisioned: false, provisionChangedAt: '2026-11-27T12:00:00.000Z' });
    const calls = provider();
    await (await signedEvent('provider-reconnect-with-older-activation')).done;

    expect(calls).toEqual(['GET']);
    expect(await getInboxEntry('provider-reconnect-with-older-activation')).toMatchObject({ status: 'done', result: 'store provisioning recorded; routing unconfirmed' });
    expect(await repo.getStore(mapped.id)).toMatchObject({ meta: { provisioned: true, awaitingProvision: false } });
  });

  it('keeps normal deprovisioning local and preserves the receipt parser', async () => {
    const repo = getRepo();
    const mapped = await mappedStore({ provisioned: true, uberPos: { storeId, orderManager: 'foodhub', integrationEnabled: true } });
    const calls = provider();
    await (await signedEvent('deprovision-receipt', 'store.deprovisioned')).done;
    expect(calls).toEqual([]);
    expect(await getInboxEntry('deprovision-receipt')).toMatchObject({ status: 'done', result: 'store disconnected' });
    const saved = await repo.getStore(mapped.id);
    expect(saved?.meta).toMatchObject({ provisioned: false, awaitingProvision: false, retained: 'initial' });
    expect(saved?.meta).not.toHaveProperty('uberPos');
  });
});
