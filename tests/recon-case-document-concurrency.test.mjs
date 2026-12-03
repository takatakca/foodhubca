import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRepo } from '../lib/foodhub/repo';
import { startRestProxy } from '../scripts/e2e/postgrest.mjs';

const target = process.env.FOODHUB_CRASH_POSTGREST_URL;
const backends = target ? ['memory', 'supabase'] : ['memory'];

describe.each(backends)('reconciliation document concurrency (%s)', (mode) => {
  const collection = 'recon_case_concurrency_test';
  let repo, proxy, id;

  beforeAll(async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', mode === 'memory' ? 'true' : 'false');
    if (mode === 'supabase') {
      // Only run writes against the disposable crash-replay database.
      if (new URL(target).hostname !== '127.0.0.1' || !process.env.FOODHUB_CRASH_SERVICE_KEY) {
        throw new Error('A loopback PostgREST fixture and its service role are required');
      }
      proxy = await startRestProxy({ target, port: 0 });
      vi.stubEnv('SUPABASE_URL', proxy.url);
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', process.env.FOODHUB_CRASH_SERVICE_KEY);
    }
    repo = getRepo();
    expect(repo.mode).toBe(mode);
  });
  beforeEach(() => { id = randomUUID(); });
  afterEach(async () => {
    vi.restoreAllMocks();
    await repo.deleteDocs(collection, [id]);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await proxy?.close();
  });

  const snapshot = () => repo.getDocSnapshot(collection, id);
  const openCase = () => ({ id, key: 'payout', data: { status: 'open', notes: [] } });

  it('lets one creator and one concurrent editor win for the same row', async () => {
    expect(await snapshot()).toBeNull();
    const claims = await Promise.all([0, 1].map(() => repo.insertDocIfNew(collection, openCase())));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const editors = await Promise.all([snapshot(), snapshot()]);
    expect(editors[0].version).toBe(editors[1].version);
    const results = await Promise.all(editors.map(({ doc, version }, n) =>
      repo.replaceDocIfVersion(collection, { ...doc, data: { status: 'in_review', notes: [n] } }, version)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await snapshot()).doc.data.notes).toEqual([results.indexOf(true)]);
  });

  it('a stale removal cannot erase a payout row claimed by another statement', async () => {
    const movement = { id, key: 'payout', data: { sources: ['first'] } };
    const claims = await Promise.all([repo.insertMissingDocs(collection, [movement]), repo.insertMissingDocs(collection, [movement])]);
    expect(claims.filter(result => result.has(id))).toHaveLength(1);
    const previous = await snapshot();
    const retained = { ...previous.doc, data: { sources: ['second'] } };
    expect(await repo.replaceDocIfVersion(collection, retained, previous.version)).toBe(true);
    expect(await repo.deleteDocIfVersion(collection, id, previous.version)).toBe(false);
    const current = await snapshot();
    expect(current.doc.data.sources).toEqual(['second']);
    expect(await repo.deleteDocIfVersion(collection, id, current.version)).toBe(true);
    expect(await snapshot()).toBeNull();
  });

  it('preserves operator notes and status through a stale automatic close, even with identical timestamps', async () => {
    vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-08-01T12:00:00.000Z');
    await repo.putDocs(collection, [openCase()]);
    const stale = await snapshot();
    const decision = { status: 'disputed', notes: ['Receipt attached'] };
    // Represents a still-running previous deployment using its ordinary unconditional upsert.
    await repo.putDocs(collection, [{ ...stale.doc, data: decision }]);
    const closed = { ...stale.doc, data: { status: 'resolved', notes: [] } };
    expect(await repo.replaceDocIfVersion(collection, closed, stale.version)).toBe(false);
    const current = await snapshot();
    expect(current.doc.data).toEqual(decision);
    expect(current.version).not.toBe(stale.version);

    const edited = { ...current.doc, data: { ...decision, notes: [...decision.notes, 'Reviewed'] } };
    expect(await repo.replaceDocIfVersion(collection, edited, current.version)).toBe(true);
    expect(await repo.replaceDocIfVersion(collection, closed, current.version)).toBe(false);
    expect((await snapshot()).doc.data).toEqual(edited.data);
  });

  it('rejects a deleted or subsequently recreated case with the same document ID', async () => {
    const doc = openCase();
    await repo.insertDocIfNew(collection, doc);
    const old = await snapshot();
    await repo.deleteDocs(collection, [id]);
    expect(await repo.replaceDocIfVersion(collection, doc, old.version)).toBe(false);
    expect(await repo.insertDocIfNew(collection, doc)).toBe(true);
    expect(await repo.replaceDocIfVersion(collection, doc, old.version)).toBe(false);
  });
});
