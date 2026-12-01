import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PATCH, POST as screenCommand } from '../app/api/foodhub/screens/[id]/route';
import { GET as listScreens } from '../app/api/foodhub/screens/route';
import { GET as entryOptions, POST as enter } from '../app/api/foodhub/screens/[id]/entry/route';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo } from '../lib/foodhub/repo';
import { addScreen, getScreen, recordHeartbeat, requestReload, SCREENS, updateScreen, type PlatformScreen } from '../lib/foodhub/screens';

const actor = { username: 'owner', name: 'Demo owner', source: 'dashboard' as const };
const password = 'synthetic-manager-password';
const oldStores = ['store-a', 'store-b'];
const first = (id: string) => ({ id, state: 'ok' as const, title: '(3) Orders', url: 'https://merchants.ubereats.com/orders', autoReloads: 2 });
const neutral = { mode: null, app: null, lastSeenAt: null, state: null, titleCount: null, waitingSince: null, pageTitle: null, pageHost: null, autoReloads: null, agentVersion: null };
let id: string;

function req(method: string, body?: unknown, user = 'owner') {
  return new Request('http://test.local/api/foodhub/screens/' + id, { method,
    headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(user + ':' + password).toString('base64') },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const context = () => ({ params: Promise.resolve({ id }) });
const patch = (body: unknown, user = 'owner') => PATCH(req('PATCH', body, user), context());
const confirm = (bindingConfirmationId: string, user = 'owner') => patch({ action: 'confirm_binding', bindingConfirmationId }, user);

async function move(stores: string[] = ['store-c']) {
  const response = await patch({ storeIds: stores });
  expect(response.status).toBe(200);
  const { screen } = await response.json();
  expect(screen.bindingConfirmationId).toEqual(expect.any(String));
  return screen.bindingConfirmationId as string;
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('FOODHUB_SCREENS_VIEW_HOSTS', 'relay.example.test');
  vi.stubGlobal('__foodhubMem', undefined);
  const entry = await addScreen({ name: 'Kitchen', platform: 'ubereats', locationCode: 'FIRST', storeIds: oldStores, viewUrl: 'https://relay.example.test/s01/' }, actor);
  if ('error' in entry) throw new Error(entry.error);
  id = entry.id;
  await recordHeartbeat({ version: 'fixture', screens: [first(id)] });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('confirming the new restaurant assigned to a screen', () => {
  it('leaves the original signal and command on rename, reordering and duplicate store IDs', async () => {
    await requestReload(id, actor);
    const before = await getScreen(id);
    expect((await patch({ name: 'Front', storeIds: ['store-b', 'store-b', 'store-a'] })).status).toBe(200);
    expect(await getScreen(id)).toEqual({ ...before, name: 'Front' });
  });

  it.each([['web' as const, ['store-c']], ['android' as const, []]])('keeps %s observations neutral while a manager checks the new binding', async (mode, stores) => {
    await requestReload(id, actor);
    const revision = await move(stores);
    expect(await getScreen(id)).toMatchObject({ ...neutral, storeIds: stores, command: null, bindingRevision: revision, bindingConfirmedAt: null });
    const report = mode === 'android' ? { id, state: 'ok' as const, mode, waiting: 7, app: 'com.uber.restaurants' } : first(id);
    const send = () => recordHeartbeat({ version: 'legacy', screens: [report] });
    expect((await send()).commands).toEqual([]);
    await requestReload(id, actor);
    expect((await Promise.all([send(), send()])).flatMap(result => result.commands)).toEqual([{ id, kind: 'reload' }]);
    expect(await getScreen(id)).toMatchObject({ ...neutral, bindingConfirmationId: revision });
    const response = await confirm(revision);
    expect(response.status).toBe(200);
    const confirmed = (await response.json()).screen;
    expect(confirmed).toMatchObject({ ...neutral, bindingConfirmationId: null, bindingRevision: revision, bindingConfirmedAt: expect.any(String) });
    expect((await confirm(revision)).status).toBe(409);
    await recordHeartbeat({ screens: [report] }, new Date(confirmed.bindingConfirmedAt));
    expect(await getScreen(id)).toMatchObject(neutral);
    const observedAt = new Date(Date.parse(confirmed.bindingConfirmedAt) + 1);
    await recordHeartbeat({ screens: [report] }, observedAt);
    expect(await getScreen(id)).toMatchObject({ lastSeenAt: observedAt.toISOString(), waitingSince: observedAt.toISOString(), titleCount: mode === 'android' ? 7 : 3 });
  });

  it('keeps the pending restaurant window and its controls available only to the verifying manager', async () => {
    await getRepo().saveUser({ username: 'prep', name: 'Kitchen shift', role: 'operator', locations: ['FIRST'],
      passwordHash: hashPassword(password), active: true });
    const list = async (username: string) => {
      const response = await listScreens(req('GET', undefined, username), undefined);
      expect(response.status).toBe(200);
      return (await response.json()).screens[0];
    };
    const url = (await list('owner')).viewUrl;
    expect((await list('prep')).viewUrl).toBe(url);
    const revision = await move();
    expect(await list('prep')).toMatchObject({ status: 'binding_unverified', viewUrl: '', command: null });
    expect((await list('owner')).viewUrl).toBe(url);
    for (const action of ['open', 'reload']) {
      const denied = await screenCommand(req('POST', { action }, 'prep'), context());
      expect(denied.status).toBe(403);
      expect(await denied.text()).not.toContain(url);
    }
    expect((await getScreen(id))?.command).toBeNull();
    expect((await screenCommand(req('POST', { action: 'reload' }), context())).status).toBe(200);
    expect((await confirm(revision)).status).toBe(200);
    expect((await list('prep')).viewUrl).toBe(url);
  });

  it('rechecks control of the window when a transfer races a kitchen operator’s reload', async () => {
    await getRepo().saveUser({ username: 'prep', name: 'Kitchen shift', role: 'operator', locations: ['FIRST'],
      passwordHash: hashPassword(password), active: true });
    const repo = getRepo();
    const replace = repo.replaceDocIfVersion.bind(repo);
    let moved = false;
    vi.spyOn(repo, 'replaceDocIfVersion').mockImplementation(async (collection, doc, version) => {
      if (!moved && collection === SCREENS && doc.id === id) {
        moved = true;
        await updateScreen(id, { storeIds: ['replacement'] }, actor);
      }
      return replace(collection, doc, version);
    });
    const response = await screenCommand(req('POST', { action: 'reload' }, 'prep'), context());
    expect(response.status).toBe(404);
    expect(await getScreen(id)).toMatchObject({ bindingConfirmationId: expect.any(String), command: null });
  });

  it('requires a fresh restaurant check when the live window changes after confirmation', async () => {
    const revision = await move();
    expect((await confirm(revision)).status).toBe(200);
    const url = 'https://relay.example.test/s02/';
    expect((await patch({ viewUrl: url })).status).toBe(200);
    const newBinding = await getScreen(id);
    expect(newBinding).toMatchObject({ ...neutral, bindingConfirmedAt: null, viewUrl: url });
    expect(newBinding?.bindingRevision).toBeTruthy();
    expect(newBinding?.bindingRevision).not.toBe(revision);
    expect((await confirm(revision)).status).toBe(409);
    expect((await patch({ viewUrl: url })).status).toBe(200);
    expect((await getScreen(id))?.bindingConfirmationId).toBe(newBinding?.bindingRevision);
  });

  it('rotates the confirmation on subsequent moves and provider changes without accepting the previous manager’s decision', async () => {
    const original = await move();
    const again = await move(oldStores);
    expect(again).not.toBe(original);
    await patch({ platform: 'doordash' });
    const current = await getScreen(id);
    expect(current).toMatchObject({ ...neutral, bindingRevision: current!.bindingConfirmationId, command: { kind: 'open' } });
    expect(current!.bindingRevision).not.toBe(again);
    expect((await confirm(original)).status).toBe(409);
    expect((await confirm(again)).status).toBe(409);
    expect((await patch({ action: 'confirm_binding', bindingConfirmationId: current!.bindingConfirmationId, name: 'Another restaurant' })).status).toBe(400);
    expect(await getScreen(id)).toEqual(current);
  });

  it('invalidates an in-flight confirmation when a newer edit changes the store list', async () => {
    const firstRevision = await move();
    const repo = getRepo();
    const replace = repo.replaceDocIfVersion.bind(repo);
    let changed = false;
    vi.spyOn(repo, 'replaceDocIfVersion').mockImplementation(async (collection, doc, version) => {
      if (!changed && collection === SCREENS && doc.id === id && !(doc.data as PlatformScreen).bindingConfirmationId) {
        changed = true;
        await updateScreen(id, { storeIds: ['newer'] }, actor);
      }
      return replace(collection, doc, version);
    });
    expect((await confirm(firstRevision)).status).toBe(409);
    expect((await getScreen(id))!.bindingConfirmationId).not.toBe(firstRevision);
    expect(await getScreen(id)).toMatchObject({ ...neutral, storeIds: ['newer'], bindingConfirmedAt: null });
  });

  it('keeps a heartbeat waiting when the manager confirms its binding during the same report', async () => {
    const revision = await move();
    await requestReload(id, actor);
    const repo = getRepo();
    const replace = repo.replaceDocIfVersion.bind(repo);
    let confirmed = false;
    vi.spyOn(repo, 'replaceDocIfVersion').mockImplementation(async (collection, doc, version) => {
      if (!confirmed && collection === SCREENS && doc.id === id && (doc.data as PlatformScreen).bindingConfirmationId) {
        confirmed = true;
        expect((await confirm(revision)).status).toBe(200);
      }
      return replace(collection, doc, version);
    });
    expect((await recordHeartbeat({ screens: [first(id)] })).commands).toEqual([]);
    expect(await getScreen(id)).toMatchObject({ ...neutral, command: { kind: 'reload' }, bindingConfirmationId: null });
    expect((await recordHeartbeat({ screens: [first(id)] }, new Date(Date.now() + 5000))).commands).toEqual([{ id, kind: 'reload' }]);
  });

  it('refuses confirmation from a previous kitchen manager or a bearer token from the relay', async () => {
    const repo = getRepo();
    await repo.saveUser({ username: 'former', name: 'First manager', role: 'manager', locations: ['FIRST'], passwordHash: hashPassword(password), active: true });
    const moved = await updateScreen(id, { locationCode: 'SECOND' }, actor);
    if (!moved || 'error' in moved || !moved.bindingConfirmationId) throw new Error('missing confirmation');
    const revision = moved.bindingConfirmationId;
    expect((await confirm(revision, 'former')).status).toBe(404);
    expect((await PATCH(new Request('http://test.local/', { method: 'PATCH', headers: { authorization: 'Bearer fixture-screen-relay-token' },
      body: JSON.stringify({ action: 'confirm_binding', bindingConfirmationId: revision }) }), context())).status).toBe(401);
    expect(await getScreen(id)).toMatchObject({ bindingConfirmationId: revision, bindingConfirmedAt: null });
  });

  it('blocks dispatch when the binding changes while the order form looks up a store', async () => {
    const repo = getRepo();
    await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'store-a', brandName: 'Demo', locationCode: 'FIRST', autoAccept: false, online: true, meta: {} });
    const lookup = repo.findOrder.bind(repo);
    let moved = false;
    vi.spyOn(repo, 'findOrder').mockImplementation(async (channel, externalId) => {
      if (!moved) {
        moved = true;
        await updateScreen(id, { storeIds: ['different'] }, actor);
      }
      return lookup(channel, externalId);
    });
    const order = { orderCode: 'DEMO9', channelStoreId: 'store-a', lines: [{ name: 'One dish', unitPrice: 1, quantity: 1 }] };
    const response = await enter(req('POST', order), context());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ bindingChanged: true });
    expect(await repo.listOrders()).toEqual([]);
  });

  it('blocks manual Clover entry before confirmation and rejects a stale order form after confirmation', async () => {
    const order = { orderCode: 'DEMO9', lines: [{ name: 'One dish', unitPrice: 1, quantity: 1 }] };
    const revision = await move();
    const blocked = await entryOptions(req('GET'), context());
    expect(await blocked.json()).toMatchObject({ stores: [], blocked: expect.any(String) });
    for (const stage of ['pending', 'confirmed']) {
      if (stage === 'confirmed') expect((await confirm(revision)).status).toBe(200);
      const response = await enter(req('POST', order), context());
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ bindingChanged: true });
    }
    const after = await enter(req('POST', { ...order, bindingRevision: revision }), context());
    // The current form proceeds to the normal no-store validation in this isolated kitchen.
    expect(after.status).toBe(400);
    expect(await after.json()).not.toHaveProperty('bindingChanged');
    expect(await getRepo().listOrders()).toEqual([]);
  });
});
