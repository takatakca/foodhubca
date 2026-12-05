import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COL, deleteImport, importStatement, listCases, reconcile, syncCases, updateCase, type ReconCase } from '../lib/foodhub/recon/engine';
import { getRepo } from '../lib/foodhub/repo';

const actor = { username: 'owner', name: 'Fixture owner', source: 'dashboard' as const };
const day = '2026-11-25';
const at = day + 'T14:00:00Z';
const range = { from: '2026-11-01T05:00:00Z', to: '2026-12-01T05:00:00Z' };
const header = 'Timestamp local date,Payout date,Merchant Store ID,Transaction type,DoorDash order ID,Merchant delivery ID,Description,Subtotal,Net total,Payout ID';
const movement = (store: string, ref = 'SHARED', alt = '', net = 17.24) =>
  [day, '2026-11-27', store, 'Order', ref, alt, 'Food', 20, net, 'PO-1'].join(',');

async function statement(fileName: string, ...rows: string[]) {
  const result = await importStatement({ fileName, bytes: new TextEncoder().encode([header, ...rows].join('\n')), actor });
  if (!result.ok) throw new Error(result.message);
  return result.import.id;
}
async function refresh(filters: { brands?: string[]; locationCodes?: string[] } = {}) {
  return syncCases(await reconcile({ ...range, ...filters }), actor);
}
async function unknown() { return (await listCases()).filter(c => c.type === 'unknown_order'); }

async function order(ref: string, store: string, display = ref, createdAt = at) {
  const repo = getRepo();
  const { order: saved } = await repo.insertOrderIfNew({ channel: 'doordash', marketplace: 'doordash', externalOrderId: ref,
    displayId: display, channelStoreId: store, brandName: 'Fixture', locationCode: store, fulfillment: 'delivery',
    placedAt: createdAt, createdAt, currency: 'CAD', subtotal: 20, tax: 0, total: 20, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: {} });
  await repo.updateOrder(saved.id, { status: 'completed' });
}
async function historic(status: ReconCase['status'] = 'disputed') {
  const id = 'doordash:unknown:SHARED';
  const c: ReconCase = { id, channel: 'doordash', type: 'unknown_order', ref: 'SHARED', orderDate: day, amount: 17.24,
    orderId: null, brandName: null, locationCode: null, status, platformCaseId: 'fixture-ticket', recoveredAmount: 3,
    notes: [{ at, by: 'operator', text: 'Follow-up recorded' }], openedAt: at, updatedAt: at };
  await getRepo().putDocs(COL.cases, [{ id, key: c.channel, at, data: c }]);
  return c;
}

describe('statement-only disputes keep the movement and the operator history together', () => {
  beforeEach(() => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it.each([true, false])('keeps the unverified storefront out of the eastern payout regardless of arrival order (order first: %s)', async (orderFirst) => {
    if (orderFirst) await order('SHARED', 'east');
    await statement('two.csv', movement('east'), movement('west'));
    if (!orderFirst) {
      expect((await refresh()).opened).toBe(2);
      await order('SHARED', 'east');
    }
    const r = await reconcile(range);
    expect(r.orders).toMatchObject([{ ref: 'SHARED', lines: 1, actual: 17.24 }]);
    expect(r.unmatched).toMatchObject([{ storeRef: 'west', net: 17.24 }]);
    await syncCases(r, actor);
    expect((await unknown()).filter(c => c.status === 'open')).toMatchObject([{ storeRef: 'west', amount: 17.24 }]);
  });

  it('retains verified aliases, same-store refunds and unassigned fees when a third, unverified store shares a reference', async () => {
    await order('SHARED', 'east');
    await getRepo().upsertStore({ channel: 'doordash', channelStoreId: 'east', brandName: 'Fixture', locationCode: 'east',
      cloverMerchantId: null, online: true, autoAccept: false, meta: { platformStoreId: 'merchant-east' } });
    await statement('movements.csv', movement('east'), movement('merchant-east', 'SHARED', '', -3), movement('west'),
      [day, '2026-11-27', 'west', 'Fee', '', '', 'Tablet fee', 0, -2, 'PO-1'].join(','),
      [day, '2026-11-27', 'west', 'Ads', 'SHARED', '', 'Ads', 0, -4, 'PO-1'].join(','));
    const report = await reconcile(range);
    expect(report.orders).toMatchObject([{ lines: 2, refunds: -3, actual: 14.24 }]);
    expect(report.unmatched).toMatchObject([{ storeRef: 'west', net: 17.24 }]);
    expect(report.other).toHaveLength(2);
    expect(report.other.map(l => [l.kind, l.storeRef, l.net])).toEqual(expect.arrayContaining([['fee', 'west', -2], ['ads', 'west', -4]]));
  });

  it('keeps two unconfirmed store references for review, while retaining a separate uncontested full reference', async () => {
    await order('SHARED', 'east');
    await order('OTHER', 'east');
    await statement('two.csv', movement('unknown-a'), movement('unknown-b'), movement('unknown-a', 'OTHER'));
    const r = await reconcile(range);
    expect(r.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'SHARED', actual: null, status: 'review' }),
      expect.objectContaining({ ref: 'OTHER', actual: 17.24, lines: 1 }),
    ]));
    expect(r.unmatched).toHaveLength(2);
  });

  it('keeps identical short codes, dates and amounts in two stores distinct across overlap and reimport', async () => {
    const east = movement('east', 'SHARED', 'alternate-east');
    const west = movement('west', 'SHARED', 'alternate-west');
    const firstImport = await statement('first.csv', east, west);
    expect(await refresh()).toEqual({ opened: 2, closed: 0 });
    const cases = await unknown();
    expect(cases).toHaveLength(2);
    expect(new Set(cases.map(c => c.statementLineId)).size).toBe(2);
    const eastern = cases.find(c => c.storeRef === 'east')!;
    await updateCase(eastern.id, { status: 'ignored', note: 'Investigated in east' }, actor);
    const secondImport = await statement('overlap.csv', west, east);
    expect(await refresh()).toEqual({ opened: 0, closed: 0 });
    await deleteImport(firstImport, actor);
    await deleteImport(secondImport, actor);
    expect(await refresh()).toEqual({ opened: 0, closed: 0 });
    await statement('reimport.csv', west, east);
    expect(await refresh()).toEqual({ opened: 0, closed: 0 });
    expect(await unknown()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: eastern.id, status: 'ignored', alternateRef: 'alternate-east', locationCode: null }),
      expect.objectContaining({ storeRef: 'west', status: 'open', alternateRef: 'alternate-west', locationCode: null }),
    ]));
  });

  it('retains the original URL, date, owner decision and notes when the historic case has one corroborated row', async () => {
    const prev = await historic('recovered');
    await statement('one.csv', movement('east'));
    expect(await refresh()).toEqual({ opened: 0, closed: 0 });
    const [c] = await unknown();
    expect(c).toMatchObject({ ...prev, updatedAt: expect.any(String), storeRef: 'east', statementLineId: expect.any(String) });
    await statement('another.csv', movement('west'));
    expect(await refresh()).toEqual({ opened: 1, closed: 0 });
    expect(await unknown()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: prev.id, storeRef: 'east', status: 'recovered', notes: prev.notes }),
      expect.objectContaining({ storeRef: 'west', status: 'open' }),
    ]));
  });

  it('preserves ambiguous historic notes separately, including when only part of the archive is in the report', async () => {
    const prev = await historic();
    await statement('one.csv', movement('east'), movement('west').replace(day, '2025-01-05'));
    expect(await refresh()).toEqual({ opened: 1, closed: 0 });
    const cases = await unknown();
    expect(cases).toHaveLength(2);
    expect(cases.find(c => c.id === prev.id)).toEqual({ ...prev, legacyUnassigned: true });
    expect(cases.find(c => c.id !== prev.id)).toMatchObject({ statementLineId: expect.any(String), storeRef: 'east', status: 'open' });
  });

  it('closes only the exact fully identified movement, independent of filters or a different row on the same order', async () => {
    await statement('two.csv', movement('east'), movement('west'));
    await refresh();
    await order('SHARED', 'east');
    await order('OTHER', 'west');
    expect((await refresh({ locationCodes: ['east'] })).closed).toBe(0);
    expect((await refresh({ brands: ['Fixture'] })).closed).toBe(0);
    expect((await unknown()).every(c => c.status === 'open')).toBe(true);
    expect((await refresh()).closed).toBe(1);
    expect(await unknown()).toEqual(expect.arrayContaining([
      expect.objectContaining({ storeRef: 'east', status: 'resolved', autoClosed: true }),
      expect.objectContaining({ storeRef: 'west', status: 'open' }),
    ]));
    expect((await refresh()).closed).toBe(0);
  });

  it.each([
    ['different unverified store', 'west', 'SHARED', at],
    ['display code only', 'east', 'external-full', at],
    ['different business day', 'east', 'SHARED', '2026-11-26T14:00:00Z'],
  ])('keeps a case open for a %s', async (_label, store, ref, createdAt) => {
    await statement('one.csv', movement('east'));
    await refresh();
    await order(ref, store, 'SHARED', createdAt);
    expect((await refresh()).closed).toBe(0);
    expect((await unknown())[0].status).toBe('open');
  });

  it('keeps an operator decision that lands while the automatic close is writing', async () => {
    await statement('one.csv', movement('east'));
    await refresh();
    const [c] = await unknown();
    await order('SHARED', 'east');
    const repo = getRepo();
    const apply = repo.replaceDocIfVersion.bind(repo);
    vi.spyOn(repo, 'replaceDocIfVersion').mockImplementationOnce(async (collection, document, version) => {
      await updateCase(c.id, { status: 'written_off', note: 'Settled by operator' }, actor);
      return apply(collection, document, version);
    });
    expect((await refresh()).closed).toBe(0);
    const [current] = await unknown();
    expect(current.status).toBe('written_off');
    expect(current.notes.at(-1)?.text).toContain('Settled by operator');
    expect((await refresh()).closed).toBe(0);
  });

  it('chooses one case for a movement when two workers see different generations of the archive', async () => {
    await historic();
    await statement('two.csv', movement('east'), movement('west'));
    const r = await reconcile(range);
    const repo = getRepo();
    const read = repo.listDocs.bind(repo);
    let readers = 0;
    let release!: () => void;
    const bothRead = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(repo, 'listDocs').mockImplementation(async (collection, filter) => {
      const rows = await read(collection, filter);
      if (collection !== COL.lines) return rows;
      const first = ++readers === 1;
      if (!first) release();
      await bothRead;
      return first ? rows.filter(row => (row.data as { storeRef: string }).storeRef === 'east') : rows;
    });
    await Promise.all([syncCases(r), syncCases(r)]);
    const cases = await unknown();
    const identified = cases.filter(c => c.statementLineId);
    expect(identified).toHaveLength(2);
    expect(new Set(identified.map(c => c.statementLineId)).size).toBe(2);
    expect(cases.find(c => c.platformCaseId === 'fixture-ticket')?.notes[0].text).toBe('Follow-up recorded');
  });

  it('only counts one winner under concurrent first refreshes, and preserves both simultaneous notes', async () => {
    await statement('one.csv', movement('east'));
    const r = await reconcile(range);
    const result = await Promise.all([syncCases(r), syncCases(r)]);
    expect(result.reduce((n, c) => n + c.opened, 0)).toBe(1);
    const [c] = await unknown();
    await Promise.all([updateCase(c.id, { note: 'one' }, actor), updateCase(c.id, { note: 'two' }, actor)]);
    expect((await unknown())[0].notes.map(n => n.text)).toEqual(expect.arrayContaining(['one', 'two']));
  });
});
