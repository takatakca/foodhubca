import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COL, deleteImport, importStatement, reconcile } from '../lib/foodhub/recon/engine';
import { getRepo } from '../lib/foodhub/repo';
import type { PayoutLine } from '../lib/foodhub/recon/statements';

const actor = { name: 'Fixture', username: 'fixture', source: 'dashboard' as const };
const north = 'aaaa1111-0000-4000-8000-111111111111';
const south = 'bbbb2222-0000-4000-8000-222222222222';
const period = { from: '2026-11-26T05:00:00Z', to: '2026-11-29T05:00:00Z' };

function csv(columns: string[], values: string[], store = north, amount = '15') {
  const common = ['Workflow ID', 'Order ID', 'Store UUID', 'Order Date', 'Total payout'];
  return new TextEncoder().encode([[...common, ...columns], ['test-workflow', 'SHORT', store, '2026-11-27', amount, ...values]].map(row => row.join(',')).join('\n'));
}

async function upload(bytes: Uint8Array, fileName: string, source: 'upload' | 'uber_reporting_api' = 'upload') {
  const result = await importStatement({ bytes, fileName, source, actor });
  if (!result.ok) throw new Error(result.message);
  return result.import;
}

beforeEach(() => { vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true'); vi.stubGlobal('__foodhubMem', undefined); });

describe('Uber Payment Details observations on an unmatched payout', () => {
  it('returns the literal status and acceptance time from the same row, without changing the amount or scope', async () => {
    const source = await upload(csv(['Order Status', 'Order Accept Time'], ['Completed', '12:17 PM']), 'one.csv');
    const report = await reconcile(period);
    expect(report.unmatched).toHaveLength(1);
    expect(report.unmatched[0]).toMatchObject({ net: 15, storeUuid: north, uberReportObservations: [
      { importId: source.id, row: 1, orderStatus: 'Completed', orderAcceptTime: '12:17 PM' },
    ] });
    expect((await reconcile({ ...period, locationCodes: ['SOUTH'] })).unmatched).toEqual([]);
  });

  it('preserves partial and contradictory sources across concurrent upload and report delivery, then removes only the selected source', async () => {
    const [a, b, c] = await Promise.all([
      upload(csv(['Order Status'], ['Completed']), 'a.csv'),
      upload(csv(['Order Accept Time'], ['17:12']), 'b.csv', 'uber_reporting_api'),
      upload(csv(['Order Status', 'Order Accept Time'], ['Returned', '17:18']), 'c.csv'),
    ]);
    const first = await reconcile(period);
    expect(first.unmatched).toHaveLength(1);
    const row = first.unmatched[0];
    expect(row.uberReportObservations).toHaveLength(3);
    expect(row.uberReportObservations).toEqual(expect.arrayContaining([
      { importId: a.id, fileName: 'a.csv', row: 1, orderStatus: 'Completed', orderAcceptTime: null },
      { importId: b.id, fileName: 'b.csv', row: 1, orderStatus: null, orderAcceptTime: '17:12' },
      { importId: c.id, fileName: 'c.csv', row: 1, orderStatus: 'Returned', orderAcceptTime: '17:18' },
    ]));
    await deleteImport(b.id, actor);
    const after = (await reconcile(period)).unmatched[0];
    expect(after.id).toBe(row.id);
    expect(after.net).toBe(15);
    expect(after.uberReportObservations?.map(o => o.importId).sort()).toEqual([a.id, c.id].sort());
    await Promise.all([deleteImport(a.id, actor), deleteImport(c.id, actor)]);
    expect((await reconcile(period)).unmatched).toHaveLength(0);
  });

  it('removes the old status and payment note from the visible description when their statement is deleted', async () => {
    const first = await upload(csv(['Order Status', 'Order Accept Time', 'Other payments description'], ['Completed', '18:08', 'First adjustment']), 'first.csv');
    await upload(csv(['Order Status', 'Other payments description'], ['Canceled', 'Final adjustment']), 'second.csv');
    await deleteImport(first.id, actor);
    const [remaining] = (await reconcile(period)).unmatched;
    expect(remaining.description).toBe('Final adjustment');
    expect(remaining.uberReportObservations).toMatchObject([{ orderStatus: 'Canceled', orderAcceptTime: null }]);
    expect(JSON.stringify(remaining)).not.toMatch(/Completed|18:08|First adjustment/);
  });

  it('does not resurrect the removed description after an older binary attached a second report without source fields', async () => {
    const first = await upload(csv(['Order Status', 'Other payments description'], ['Completed', 'Original source note']), 'a.csv');
    const repo = getRepo();
    const oldReport = { ...first, id: 'older-writer', fileName: 'b.csv' };
    const [line] = await repo.listDocs<PayoutLine>(COL.lines);
    await repo.putDocs(COL.lines, [{ ...line, data: { ...line.data, importIds: [first.id, oldReport.id] } }]);
    await repo.putDocs(COL.imports, [{ id: oldReport.id, key: 'uber_eats', data: oldReport }]);
    await deleteImport(first.id, actor);
    const [remaining] = (await reconcile(period)).unmatched;
    expect(remaining).toMatchObject({ id: line.id, net: 15, description: '' });
    expect(remaining.uberReportObservations).toBeUndefined();
  });

  it('needs a reimport for an old source and never borrows the observation of a different store', async () => {
    const first = await upload(csv([], []), 'old.csv');
    const [old] = await getRepo().listDocs<PayoutLine>(COL.lines);
    // This is the old persisted shape: it retained the financial line, without report-cell provenance.
    const { uberReportObservations: _absent, ...legacy } = old.data;
    await getRepo().putDocs(COL.lines, [{ ...old, data: legacy }]);
    const status = await upload(csv(['Order Status'], ['Completed']), 'new.csv');
    await upload(csv(['Order Accept Time'], ['09:07']), 'south.csv', 'uber_reporting_api');
    await upload(csv(['Order Accept Time'], ['08:00'], south), 'other.csv');
    const rows = (await reconcile(period)).unmatched;
    const n = rows.find(row => row.storeUuid === north)!;
    const s = rows.find(row => row.storeUuid === south)!;
    expect(n.id).toBe(old.id);
    expect(n.uberReportObservations?.map(o => o.orderAcceptTime).filter(Boolean)).toEqual(['09:07']);
    expect(s.uberReportObservations?.map(o => o.orderAcceptTime)).toEqual(['08:00']);
    expect(n.uberReportObservations?.some(o => o.importId === first.id)).toBe(false);
    await deleteImport(status.id, actor);
    expect((await reconcile(period)).unmatched.find(row => row.id === old.id)?.uberReportObservations?.map(o => o.orderStatus)).toEqual([null]);
  });

  it('rolls back an uncommitted source without disturbing an existing statement for the same line', async () => {
    const first = await upload(csv(['Order Status'], ['Completed']), 'first.csv');
    const repo = getRepo();
    const put = repo.putDocs.bind(repo);
    vi.spyOn(repo, 'putDocs').mockImplementation(async (collection, docs) => {
      if (collection === COL.imports) throw new Error('fixture header unavailable');
      await put(collection, docs);
    });
    try {
      await expect(upload(csv(['Order Accept Time'], ['12:48']), 'incomplete.csv')).rejects.toThrow('fixture header unavailable');
    } finally { vi.restoreAllMocks(); }
    const [row] = (await reconcile(period)).unmatched;
    expect(row.uberReportObservations).toMatchObject([{ importId: first.id, orderStatus: 'Completed', orderAcceptTime: null }]);
    expect((await repo.getDoc<PayoutLine>(COL.lines, row.id))?.data.importIds).toEqual([first.id]);
  });

  it('reads the Canadian French labels on an explicitly mapped Uber statement without changing the financial column choices', async () => {
    const bytes = new TextEncoder().encode([
      'Identifiant du flux de travail,Numéro de commande,Statut de la commande,Heure d’acceptation de la commande,Date,Versement,Description des autres paiements',
      'test-fr,COURT,Terminée,17 h 25,2026-11-27,15,Note comptable originale',
    ].join('\n'));
    const mapped = await importStatement({ fileName: 'fr.csv', bytes, channel: 'uber_eats', actor,
      mapping: { orderRef: 0, orderRef2: 1, kind: 2, orderDate: 4, net: 5, description: 6 } });
    expect(mapped.ok).toBe(true);
    const [row] = (await reconcile(period)).unmatched;
    expect(row).toMatchObject({ net: 15, description: 'Note comptable originale',
      uberReportObservations: [{ orderStatus: 'Terminée', orderAcceptTime: '17 h 25', fileName: 'fr.csv' }] });
    expect((await importStatement({ fileName: 'other.csv', bytes, channel: 'doordash', actor,
      mapping: { orderRef: 0, orderRef2: 1, orderDate: 4, net: 5 } })).ok).toBe(true);
    expect((await reconcile({ ...period, channels: ['doordash'] })).unmatched[0]?.uberReportObservations).toBeUndefined();
  });

  it('does not attach an observation to a storefront learned only from another statement', async () => {
    const full = 'dddd4444-0000-4000-8000-444444444444';
    const fixture = (store: string, status: string) => new TextEncoder().encode(
      new TextDecoder().decode(csv(['Order Status'], [status], store)).replace('test-workflow', full));
    await upload(fixture('', 'Original unknown store'), 'unknown.csv');
    await upload(fixture(north, 'With store UUID'), 'known.csv');
    const [row] = (await reconcile(period)).unmatched;
    expect(row.storeUuid).toBe(north);
    expect(row.uberReportObservations?.map(o => o.orderStatus)).toEqual(['With store UUID']);
  });

  it('keeps the existing zero-amount rule for unfulfilled orders', async () => {
    await upload(csv(['Order Status', 'Order Accept Time'], ['Unfulfilled', '12:00'], north, '0'), 'zero.csv');
    expect((await reconcile(period)).unmatched).toEqual([]);
    expect(await getRepo().listDocs(COL.lines)).toHaveLength(0);
  });
});
