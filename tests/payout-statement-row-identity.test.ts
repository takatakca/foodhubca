import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COL, deleteImport, importStatement, lineImportIds } from '../lib/foodhub/recon/engine';
import { parseStatement, type PayoutLine } from '../lib/foodhub/recon/statements';
import { getRepo } from '../lib/foodhub/repo';

const actor = { username: 'owner', name: 'Fixture owner', source: 'dashboard' as const };
const header = 'Timestamp local date,Payout date,Merchant Store ID,Transaction type,DoorDash order ID,Merchant delivery ID,Description,Subtotal,Net total,Payout ID';
const order = (store: string) => `2026-11-25,2026-11-27,${store},Order,SHARED,,Food,20,17.24,PO-1`;
const fee = (store: string) => `2026-11-25,2026-11-27,${store},Fee,,,Tablet fee,0,-3,PO-1`;
const file = (rows: string[]) => new TextEncoder().encode([header, ...rows].join('\n'));

async function storeFile(fileName: string, ...rows: string[]) {
  const out = await importStatement({ fileName, bytes: file(rows), actor });
  if (!out.ok) throw new Error(out.message);
  return out.import;
}

async function savedLines() {
  return (await getRepo().listDocs<PayoutLine>(COL.lines)).map(doc => doc.data);
}

function oldHash(row: PayoutLine, occurrence: number) {
  const pieces = [row.channel, row.orderRef ?? '', row.orderRef2 ?? '', row.kind, row.net.toFixed(2), row.orderDate ?? '', row.payoutRef ?? '', row.orderRef || row.orderRef2 ? '' : row.description, occurrence];
  return crypto.createHash('sha1').update(pieces.join('|')).digest('hex').slice(0, 24);
}

function historicOrder(store: string, importId: string, occurrence = 0, placeholder = false): PayoutLine {
  const [parsed] = parseStatement('legacy.csv', file([order(store)])).lines;
  const row = { ...parsed, channel: 'doordash' as const, importId, id: '', ...(placeholder ? { orderRef2: 'NULL' } : {}) };
  return { ...row, id: oldHash(row, occurrence) };
}

async function seed(...rows: PayoutLine[]) {
  await getRepo().putDocs(COL.lines, rows.map(row => ({ id: row.id, data: row, at: `${row.orderDate}T12:00:00Z` })));
}

describe('payout statement row identity', () => {
  beforeEach(() => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
  });

  it('keeps separate stores when short order references, payout and fee amounts are identical', async () => {
    const east = await storeFile('east.csv', order('east'), fee('east'));
    const west = await storeFile('west.csv', order('west'), fee('west'));
    const again = await storeFile('east-again.csv', fee('east'), order('east'));
    expect([east.newLines, west.newLines, again.newLines]).toEqual([2, 2, 0]);
    expect((await savedLines()).map(line => [line.storeRef, lineImportIds(line)])).toEqual(expect.arrayContaining([
      ['east', [east.id, again.id]], ['west', [west.id]],
    ]));
    expect(await savedLines()).toHaveLength(4);
    await deleteImport(east.id, actor);
    await deleteImport(west.id, actor);
    const retained = await savedLines();
    expect(retained).toHaveLength(2);
    expect(retained.every(line => line.storeRef === 'east' && line.importId === again.id)).toBe(true);
  });

  it('keeps repeated rows and overlapping import membership when stores reorder', async () => {
    const old = await storeFile('mixed.csv', order('east'), order('west'), order('east'));
    const overlap = await storeFile('overlap.csv', order('west'), order('east'), order('west'));
    expect([old.newLines, overlap.newLines]).toEqual([3, 1]);
    expect(await savedLines()).toHaveLength(4);
    await deleteImport(old.id, actor);
    const retained = await savedLines();
    expect(retained.map(line => line.storeRef).sort()).toEqual(['east', 'west', 'west']);
    expect(retained.every(line => line.importId === overlap.id)).toBe(true);
  });

  it('reuses the old hashes for the same store, even after interleaved occurrences are reordered', async () => {
    const old = [historicOrder('east', 'old', 0), historicOrder('west', 'old', 1), historicOrder('east', 'old', 2)];
    await seed(...old);
    const overlap = await storeFile('west-east.csv', order('west'), order('east'), order('east'));
    expect(overlap.newLines).toBe(0);
    const after = await savedLines();
    expect(after.map(line => line.id).sort()).toEqual(old.map(line => line.id).sort());
    expect(after.every(line => lineImportIds(line).includes(overlap.id))).toBe(true);
    expect(after.find(line => line.id === old[1].id)?.storeRef).toBe('west');
  });

  it('only reuses old identity when the stored store is known to be the same', async () => {
    const noStore = historicOrder('', 'unscoped-archive');
    await seed(noStore);
    const west = await storeFile('west.csv', order('west'));
    const repeat = await storeFile('west-repeat.csv', order('west'));
    expect([west.newLines, repeat.newLines]).toEqual([1, 0]);
    expect(await savedLines()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: noStore.id, storeRef: null, importId: 'unscoped-archive' }),
      expect.objectContaining({ storeRef: 'west', importIds: [west.id, repeat.id] }),
    ]));
    expect(await savedLines()).toHaveLength(2);
  });

  it('preserves the old hash for a new row without store evidence', async () => {
    const unscoped = await storeFile('no-store.csv', order(''));
    const repeat = await storeFile('no-store-again.csv', order('NULL'));
    expect([unscoped.newLines, repeat.newLines]).toEqual([1, 0]);
    expect(await savedLines()).toEqual([expect.objectContaining({
      id: historicOrder('', 'old').id, storeRef: null, importIds: [unscoped.id, repeat.id],
    })]);
  });

  it('does not treat a known-store archive occupying the old hash as an unscoped row', async () => {
    const known = historicOrder('east', 'old-east');
    await seed(known);
    const unscoped = await storeFile('no-store.csv', order(''));
    const repeat = await storeFile('no-store-repeat.csv', order(''));
    const east = await storeFile('east.csv', order('east'));
    expect([unscoped.newLines, repeat.newLines, east.newLines]).toEqual([1, 0, 0]);
    expect(await savedLines()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: known.id, storeRef: 'east', importIds: ['old-east', east.id] }),
      expect.objectContaining({ storeRef: null, importIds: [unscoped.id, repeat.id] }),
    ]));
    expect(await savedLines()).toHaveLength(2);
  });

  it('normalises a placeholder only when a later file gives the same store', async () => {
    const old = historicOrder('east', 'old', 0, true);
    await seed(old);
    const west = await storeFile('west.csv', order('west'));
    expect(west.newLines).toBe(1);
    expect(await savedLines()).toContainEqual(expect.objectContaining({ id: old.id, orderRef2: 'NULL' }));
    const east = await storeFile('east.csv', order('east'));
    expect(east.newLines).toBe(0);
    expect(await savedLines()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: old.id, storeRef: 'east', orderRef2: null, importIds: ['old', east.id] }),
      expect.objectContaining({ storeRef: 'west', importIds: [west.id] }),
    ]));
    expect(await savedLines()).toHaveLength(2);
  });

  it('keeps separate stores when uploads start concurrently', async () => {
    const [east, west] = await Promise.all([storeFile('east.csv', order('east')), storeFile('west.csv', order('west'))]);
    expect(await savedLines()).toEqual(expect.arrayContaining([
      expect.objectContaining({ storeRef: 'east', importId: east.id }),
      expect.objectContaining({ storeRef: 'west', importId: west.id }),
    ]));
    expect(await savedLines()).toHaveLength(2);
  });
});
