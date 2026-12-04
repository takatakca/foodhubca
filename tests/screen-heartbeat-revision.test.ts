import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, PATCH } from '../app/api/foodhub/screens/[id]/route';
import { POST as heartbeat } from '../app/api/foodhub/screens/heartbeat/route';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo } from '../lib/foodhub/repo';
import { addScreen, getScreen, requestReload, SCREENS, type Heartbeat } from '../lib/foodhub/screens';

const owner = { username: 'owner', name: 'Demo owner', source: 'dashboard' as const };
const password = 'synthetic-owner-password';
const token = 'synthetic-screens-relay-test-token';
const base = 'http://test.local/api/foodhub/screens';

async function screen(name = 'Demo screen') {
  const entry = await addScreen({ name, platform: 'skip', locationCode: 'DEMO', viewUrl: 'https://relay.example.test/s01/' }, owner);
  if ('error' in entry) throw new Error(entry.error);
  return entry;
}

async function queuedScreen(name: string) {
  const entry = await screen(name);
  await requestReload(entry.id, owner);
  return entry.id;
}

async function report(screens: Heartbeat['screens'], assignmentFor: string) {
  const response = await heartbeat(new Request(base + '/heartbeat', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ screens, assignmentFor }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

function editRequest(id: string, method: string, body?: object, username = 'owner') {
  return new Request(base + '/' + id, {
    method, headers: { authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64'), 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

function pauseReads(id: string, count: number) {
  const repo = getRepo();
  const read = repo.getDocSnapshot.bind(repo);
  const reached = gate();
  const resume = gate();
  let waiting = 0;
  vi.spyOn(repo, 'getDocSnapshot').mockImplementation(async (collection, docId) => {
    const snapshot = await read(collection, docId);
    if (collection === SCREENS && docId === id && waiting < count) {
      if (++waiting === count) reached.release();
      await resume.wait;
    }
    return snapshot;
  });
  return { reached: reached.wait, release: resume.release };
}

beforeEach(() => {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('FOODHUB_SCREENS_AGENT_TOKEN', token);
  vi.stubEnv('FOODHUB_SCREENS_VIEW_HOSTS', 'relay.example.test');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('screen relay heartbeat during concurrent console changes', () => {
  it('returns the newly assigned platform and preserves its command when the previous platform already reported', async () => {
    const { id } = await screen();
    const paused = pauseReads(id, 1);
    const pending = report([{ id, state: 'ok', waiting: 3 }], id);
    try {
      await paused.reached;
      const response = await PATCH(editRequest(id, 'PATCH', { platform: 'doordash', storeIds: ['DEMO-DASH'] }), { params: Promise.resolve({ id }) });
      expect(response.status).toBe(200);
    } finally { paused.release(); }
    expect(await pending).toMatchObject({ assignment: { id, platform: 'doordash' }, commands: [], unknown: [] });
    expect(await getScreen(id)).toMatchObject({
      platform: 'doordash', storeIds: ['DEMO-DASH'], lastSeenAt: null, titleCount: null, command: { kind: 'open' },
    });
    const next = await report([{ id, state: 'blank' }], id);
    expect(next.commands).toEqual([{ id, kind: 'open', url: 'https://merchant-portal.doordash.com/' }]);
    expect(next.assignment.origin).toBe('https://merchant-portal.doordash.com');
  });

  it('returns a confirmed removal and never restores a deleted screen from an older heartbeat', async () => {
    const id = await queuedScreen('removed');
    const paused = pauseReads(id, 1);
    const pending = report([{ id, state: 'ok', waiting: 2 }], id);
    try {
      await paused.reached;
      const response = await DELETE(editRequest(id, 'DELETE'), { params: Promise.resolve({ id }) });
      expect(response.status).toBe(200);
    } finally { paused.release(); }
    expect(await pending).toMatchObject({ assignment: null, unknown: [id], commands: [] });
    expect(await getScreen(id)).toBeNull();
  });

  it('preserves the revised screen when the original kitchen manager is deleting it as the owner moves it', async () => {
    const { id } = await screen();
    const repo = getRepo();
    await repo.saveUser({ username: 'manager', name: 'Demo manager', role: 'manager', locations: ['DEMO'],
      passwordHash: hashPassword(password), active: true });
    await repo.setKv('catalog', { brands: [], locations: [{ code: 'SECOND', name: 'Second kitchen', address: '', active: true }] });
    const paused = pauseReads(id, 1);
    const params = { params: Promise.resolve({ id }) };
    const remove = () => DELETE(editRequest(id, 'DELETE', undefined, 'manager'), params);
    const pending = remove();
    try {
      await paused.reached;
      const moved = await PATCH(editRequest(id, 'PATCH', { locationCode: 'SECOND' }), params);
      expect(moved.status).toBe(200);
    } finally { paused.release(); }
    for (const response of [await pending, await remove()]) {
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain('SECOND');
    }
    expect(await getScreen(id)).toMatchObject({ id, locationCode: 'SECOND', platform: 'skip' });
    expect((await repo.listActivity()).filter(e => e.action === 'screen_removed')).toEqual([]);
  });

  it('delivers one pending command once when two heartbeats read the same stored version', async () => {
    const id = await queuedScreen('concurrent');
    const paused = pauseReads(id, 2);
    const send = () => report([{ id, state: 'ok' }], id);
    const both = Promise.all([send(), send()]);
    try { await paused.reached; } finally { paused.release(); }
    const results = await both;
    expect(results.flatMap(r => r.commands)).toEqual([{ id, kind: 'reload' }]);
    for (const r of results) expect(r).toMatchObject({ assignment: { id, platform: 'skip' }, unknown: [] });
    expect((await getScreen(id))?.command).toBeNull();
  });

  it('retains an existing screen and omits an unconfirmed assignment after repeated write conflicts', async () => {
    const first = await queuedScreen('first');
    const busy = await queuedScreen('busy');
    const repo = getRepo();
    const replace = repo.replaceDocIfVersion.bind(repo);
    const conflict = vi.spyOn(repo, 'replaceDocIfVersion').mockImplementation(async (collection, doc, version) => {
      if (collection === SCREENS && doc.id === busy) return false;
      return replace(collection, doc, version);
    });
    const reply = await report([{ id: first, state: 'ok' }, { id: busy, state: 'ok' }], busy);
    expect(reply).toMatchObject({ unknown: [], commands: [{ id: first, kind: 'reload' }] });
    expect(reply).not.toHaveProperty('assignment');
    expect(await getScreen(busy)).toMatchObject({ lastSeenAt: null, command: { kind: 'reload' } });
    conflict.mockRestore();
    expect(await report([{ id: busy, state: 'ok' }], busy)).toMatchObject({
      commands: [{ id: busy, kind: 'reload' }], assignment: { id: busy, platform: 'skip' },
    });
  });

  it.each(['read', 'committed write'] as const)('returns only confirmed commands when a later screen loses its %s response', async failure => {
    const first = await queuedScreen('first');
    const failed = await queuedScreen('second');
    const later = await queuedScreen('third');
    const repo = getRepo();
    const read = repo.getDocSnapshot.bind(repo);
    const replace = repo.replaceDocIfVersion.bind(repo);
    const error = new Error('private simulated driver detail');
    const reading = vi.spyOn(repo, 'getDocSnapshot').mockImplementation(async (collection, id) => {
      if (failure === 'read' && collection === SCREENS && id === failed) throw error;
      return read(collection, id);
    });
    const writing = vi.spyOn(repo, 'replaceDocIfVersion').mockImplementation(async (collection, doc, version) => {
      const saved = await replace(collection, doc, version);
      if (failure === 'committed write' && saved && collection === SCREENS && doc.id === failed) throw error;
      return saved;
    });
    const batch = [first, failed, later].map(id => ({ id, state: 'ok' as const }));
    const reply = await report(batch, failed);
    expect(reply).toMatchObject({ ok: true, partial: true, unknown: [], commands: [{ id: first, kind: 'reload' }] });
    expect(reply).not.toHaveProperty('assignment');
    expect(JSON.stringify(reply)).not.toContain(error.message);
    expect(await getScreen(later)).toMatchObject({ lastSeenAt: null, command: { kind: 'reload' } });
    reading.mockRestore(); writing.mockRestore();
    const retry = await report(batch, failed);
    expect(retry.commands.map((cmd: { id: string }) => cmd.id)).toEqual(failure === 'read' ? [failed, later] : [later]);
    expect(retry).toMatchObject({ assignment: { id: failed, platform: 'skip' } });
  });

  it('accepts an older unversioned screen, preserving its original binding', async () => {
    const legacy = { id: 's17', name: 'Old tablet', platform: 'skip', locationCode: 'DEMO', storeIds: ['DEMO-SKIP'],
      createdAt: '2026-10-01T10:00:00Z', viewUrl: 'https://relay.example.test/s17/', lastSeenAt: null,
      command: { kind: 'reload', by: 'Demo', at: '2026-10-02T10:00:00Z' } };
    await getRepo().putDocs(SCREENS, [{ id: legacy.id, key: 'DEMO', at: legacy.createdAt, data: legacy }]);
    const reply = await report([{ id: legacy.id, state: 'ok', waiting: 2 }], legacy.id);
    expect(reply).toMatchObject({ assignment: { id: legacy.id, platform: 'skip' }, unknown: [], commands: [{ id: legacy.id, kind: 'reload' }] });
    expect(await getScreen(legacy.id)).toMatchObject({ name: 'Old tablet', locationCode: 'DEMO', storeIds: ['DEMO-SKIP'], command: null, titleCount: 2 });
  });
});
