import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COL, deleteImport, importStatement, lineImportIds, listImports, payoutBatches, reconcile } from '../lib/foodhub/recon/engine';
import { lineId, parseDate, parseStatement, type PayoutLine } from '../lib/foodhub/recon/statements';
import { getRepo } from '../lib/foodhub/repo';

const north = 'aaaa1111-0000-4000-8000-111111111111';
const south = 'bbbb2222-0000-4000-8000-222222222222';
const unknown = 'cccc3333-0000-4000-8000-333333333333';
const workflow = 'dddd4444-0000-4000-8000-444444444444';
const actor = { name: 'Fixture owner', username: 'owner', source: 'dashboard' as const };
const header = 'Store Name,Store UUID,Store ID,Order ID,Workflow ID,Order Date,Sales (excl. tax),Total payout,Payout Date';
const period = { from: '2026-11-26T00:00:00Z', to: '2026-11-30T23:59:59Z' };

type ExportRow = [name: string, uuid: string, externalId: string, display: string, workflow: string];
const csv = (...rows: ExportRow[]) => new TextEncoder().encode([header, ...rows.map(row => [...row, '2026-11-27', '20', '15', '2026-11-30'].join(','))].join('\n'));

async function upload(bytes: Uint8Array) {
  const result = await importStatement({ fileName: 'fixture.csv', bytes, actor });
  if (!result.ok) throw new Error(result.message);
  return result.import;
}
const savedLines = () => getRepo().listDocs<PayoutLine>(COL.lines);
async function order(id: string, store: string, merchantId?: string) {
  const at = '2026-11-27T17:00:00Z';
  const { order } = await getRepo().insertOrderIfNew({
    channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: id, displayId: 'SHORT', channelStoreId: store, brandName: 'Shared brand', fulfillment: 'delivery',
    placedAt: at, createdAt: at, currency: 'CAD', subtotal: 20, tax: 0, deliveryFee: 0, tip: 0, total: 20, discount: 0, lines: [], raw: { store: { id: store, merchant_store_id: merchantId } },
  });
  await getRepo().updateOrder(order.id, { status: 'completed' });
}

describe('Uber Payment Details storefront identity', () => {
  beforeEach(() => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    (globalThis as typeof globalThis & { __foodhubMem?: unknown }).__foodhubMem = undefined;
  });

  it('reads the manager UUID even when a merchant ID exists; blank IDs retain the store label', () => {
    const result = parseStatement('fixture.csv', csv(['Shared brand', north, 'till-7', 'SHORT', workflow], ['Other label', 'NULL', '', 'A-2', '']));
    expect(result.lines[0]).toMatchObject({ uberStoreUuid: north, storeRef: 'till-7', orderRef: workflow, orderRef2: 'SHORT' });
    expect(result.lines[1].storeRef).toBe('Other label');
    expect(result.lines[1].uberStoreUuid).toBeUndefined();
  });

  it('distinguishes two equally named kitchens and deduplicates a renamed store', async () => {
    const a = await upload(csv(['Shared brand', north, '', 'SHORT', '']));
    const b = await upload(csv(['Shared brand', south, '', 'SHORT', '']));
    const again = await upload(csv(['New label', north.toUpperCase(), '', 'SHORT', '']));
    expect([a.newLines, b.newLines, again.newLines]).toEqual([1, 1, 0]);
    await deleteImport(a.id, actor);
    expect((await savedLines()).map(({data}) => [data.uberStoreUuid, lineImportIds(data)])).toEqual(expect.arrayContaining([[north, [again.id]], [south, [b.id]]]));
  });

  it('uses the UUID to resolve otherwise identical short codes', async () => {
    await order('north-long-order', north);
    await order('south-long-order', south);
    await upload(csv(['Shared brand', south, '', 'SHORT', '']));
    const report = await reconcile(period);
    expect(report.orders.find(o => o.ref === 'south-long-order')?.actual).toBe(15);
    expect(report.orders.find(o => o.ref === 'north-long-order')?.actual).toBeNull();
  });

  it.each([[unknown, ''], [north, 'till-south'], [unknown, unknown]])('holds full and short matches contradicted by UUID or known merchant ID (%s,%s)', async (uuid, externalId) => {
    await order(workflow, north);
    await order('second-long-order', south, 'till-south');
    await upload(csv(['Shared brand', uuid, externalId, 'SHORT', workflow]));
    const report = await reconcile(period);
    expect(report.unmatched).toHaveLength(1);
    expect(report.unmatched[0].storeUuid).toBe(uuid);
    expect(report.orders.find(o => o.ref === workflow)?.actual).toBeNull();
  });

  it('uses observed merchant IDs without treating a matching display label or canonical UUID as an alias', async () => {
    await order('north-order', north, 'merchant-north');
    await order('south-order', south, 'merchant-south');
    const file = await upload(csv(['Shared brand', '', 'merchant-south', 'SHORT', '']));
    expect((await reconcile(period)).orders.find(o => o.ref === 'south-order')?.actual).toBe(15);
    await deleteImport(file.id, actor);
    await upload(csv(['Shared brand', '', south, 'SHORT', '']));
    expect((await reconcile(period)).unmatched).toHaveLength(1);
  });

  it('preserves repeated movements when legacy rows lacked the label because Store ID was empty', async () => {
    const bytes = csv(['Common label', '', '', 'SHORT', workflow], ['Common label', '', '', 'SHORT', workflow]);
    const [parsed] = parseStatement('fixture.csv', bytes).lines;
    const storeless = { ...parsed, storeRef: null };
    const items = [0, 1].map(occurrence => {
      const id = lineId('uber_eats', storeless, occurrence);
      return { id, at: '2026-11-27T00:00:00Z', data: { ...storeless, id, channel: 'uber_eats', importId: 'previous-file' } };
    });
    await getRepo().putDocs(COL.lines, items);
    expect((await upload(bytes)).newLines).toBe(0);
    expect((await upload(bytes)).newLines).toBe(0);
    const retained = await savedLines();
    expect(retained.map(d => d.id).sort()).toEqual(items.map(d => d.id).sort());
    expect(retained.every(d => d.data.storeRef === 'Common label' && lineImportIds(d.data).length === 3)).toBe(true);
  });

  it('keeps the real payout day and excludes year-zero date placeholders across supported representations', () => {
    for (const value of ['0000-12-31', '0000-12-31T12:34:56', '31/12/0000', '12.31.0000']) expect(parseDate(value)).toBeNull();
    expect(parseDate('12/31/00')).toBe('2000-12-31');
  });

  it('repairs historic orderless fees against the full original statement, including an undated fee and neighboring payout days', async () => {
    const contents = [
      'Store Name,Store ID,Order ID,Workflow ID,Order Date,Sales (excl. tax),Total payout,Payout Date,Other payments description',
      `First label,,SHORT,${workflow},2026-11-27,20,15,2026-11-28,`,
      'First label,,,,0000-12-31,0,-3,2026-11-28,Service fee',
      'Second label,,,,0000-12-31,0,-3,2026-12-02,Service fee',
      'Second label,,,,0000-12-31,0,-3,,Service fee',
    ].join('\n');
    const bytes = new TextEncoder().encode(contents);
    const first = await upload(bytes);
    const repo = getRepo();
    const current = await savedLines();
    await repo.deleteDocs(COL.lines, current.map(doc => doc.id));
    const parsed = parseStatement('fixture.csv', bytes).lines;
    const legacy = parsed.map((line, index) => {
      const old = { ...line, storeRef: null, orderDate: index ? '0000-12-31' : line.orderDate };
      // The previous identity assigned occurrences to matching balances with the same year-zero order date.
      const id = lineId('uber_eats', old, index ? index - 1 : 0);
      return { id, at: old.orderDate + 'T12:00:00.000Z', data: { ...old, id, channel: 'uber_eats' as const, importId: first.id } };
    });
    await repo.putDocs(COL.lines, legacy);
    await repo.putDocs(COL.imports, [{ id: first.id, key: 'uber_eats', at: first.importedAt, data: { ...first, periodFrom: '0000-12-31', periodRule: 2, undatedLines: undefined } }]);
    expect((await listImports())[0].data).toMatchObject({ periodFrom: '2026-11-27', undatedLines: 1, totalNet: 6 });
    const fees = (await reconcile(period)).other;
    expect(fees).toHaveLength(1);
    expect(fees[0]).toMatchObject({ orderDate: null, payoutDate: '2026-11-28', net: -3 });
    expect((await payoutBatches(period)).reduce((sum, batch) => sum + batch.net, 0)).toBe(12);
    const december = {from: '2026-12-01T12:00:00Z', to: '2026-12-31T23:59:59Z'};
    expect((await reconcile(december)).other).toHaveLength(1);

    // A partial or altered file with the same name and net total is insufficient evidence to move a fee.
    await expect(upload(new TextEncoder().encode(contents.replace('2026-11-27,20,15', '2026-11-27,21,15')))).rejects.toThrow(/fixture.csv/);
    expect((await savedLines()).every(doc => doc.data.storeRef === null)).toBe(true);

    const second = await upload(bytes);
    expect(second).toMatchObject({ newLines: 0, undatedLines: 1, totalNet: 6 });
    expect((await upload(bytes)).newLines).toBe(0);
    const after = await savedLines();
    expect(after.map(d => d.id).sort()).toEqual(legacy.map(d => d.id).sort());
    for (const doc of after) {
      const row = parsed[doc.data.row - 1];
      expect(doc.data).toMatchObject({ storeRef: row.storeRef, orderDate: row.orderDate, payoutDate: row.payoutDate });
      expect(lineImportIds(doc.data)).toEqual(expect.arrayContaining([first.id, second.id]));
      expect(doc.at?.startsWith('0000')).toBe(false);
    }
    expect((await reconcile(period)).other).toHaveLength(1);
  });

  it('keeps otherwise identical orderless fees on different payout dates when statements overlap', async () => {
    const fee = (date: string) => new TextEncoder().encode(header + '\n' + ['Store', '', '', '', '', '0000-12-31', '0', '-5', date].join(','));
    expect((await upload(fee('2026-11-29'))).newLines).toBe(1);
    expect((await upload(fee('2026-12-03'))).newLines).toBe(1);
    expect((await upload(fee('2026-11-29'))).newLines).toBe(0);
    expect(await savedLines()).toHaveLength(2);
  });

  it('prevents double counting an ambiguous legacy fee across shared imports and leaves the ledger intact', async () => {
    const legacy = new TextEncoder().encode('Store Name,Store ID,Order ID,Workflow ID,Order Date,Sales (excl. tax),Total payout,Payout Date\nShared brand,,,,2026-11-27,20,15,2026-11-30');
    const first = await importStatement({ fileName: 'legacy-a.csv', bytes: legacy, actor });
    const second = await importStatement({ fileName: 'legacy-b.csv', bytes: legacy, actor });
    expect(first.ok && second.ok).toBe(true);
    const current = csv(['Other', unknown, '', 'NEW', workflow], ['Shared brand', north, '', '', ''], ['Shared brand', south, '', '', '']);
    await expect(upload(current)).rejects.toThrow(/legacy-a.csv.*legacy-b.csv/);
    const before = await savedLines();
    expect(before).toHaveLength(1);
    expect(before[0].data.uberStoreUuid).toBeUndefined();
    if (!first.ok || !second.ok) throw new Error('Fixture import failed');
    await deleteImport(first.import.id, actor);
    await expect(upload(current)).rejects.toThrow(/legacy-b.csv/);
    await deleteImport(second.import.id, actor);
    expect((await upload(current)).newLines).toBe(3);
    expect((await upload(current)).newLines).toBe(0);
  });

  it('retains the original ID when a historic workflow had a placeholder secondary reference', async () => {
    const bytes = csv(['Brand', north, '', '', workflow]);
    const [row] = parseStatement('fixture.csv', bytes).lines;
    const old = { ...row, uberStoreUuid: undefined, orderRef2: 'NULL' };
    const id = lineId('uber_eats', old, 0);
    await getRepo().putDocs(COL.lines, [{id, at: '2026-11-27T12:00:00Z', data: {...old, id, channel: 'uber_eats', importId: 'old'}}]);
    expect((await upload(bytes)).newLines).toBe(0);
    expect(await savedLines()).toEqual([expect.objectContaining({id, data: expect.objectContaining({uberStoreUuid: north, orderRef2: null})})]);
  });

  it('upgrades the same historic workflow in place, preserving both import memberships', async () => {
    const bytes = csv(['Shared brand', north, '', 'SHORT', workflow]);
    const old = new TextEncoder().encode(new TextDecoder().decode(bytes).split('\n').map(row => row.split(',').filter((_, i) => i !== 1 && i !== 2).join(',')).join('\n'));
    const first = await upload(old);
    const [{ id }] = await savedLines();
    const second = await upload(bytes);
    expect(second.newLines).toBe(0);
    const lines = await savedLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ id, data: { uberStoreUuid: north, importIds: [first.id, second.id] } });
    expect((await upload(old)).newLines).toBe(0);
    await deleteImport(first.id, actor);
    expect((await savedLines())[0].data.uberStoreUuid).toBe(north);
  });
});
