import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloverSalesView } from '../lib/foodhub/pos/clover-sales-view';
import { cloverCoverageText } from '../lib/ui/clover-coverage';
import { buildCommandCenter } from '../lib/foodhub/command';
import { getRepo } from '../lib/foodhub/repo';
import type { SyncReport } from '../lib/foodhub/sync';

const now = Date.parse('2026-12-13T18:00:00Z');
const dayStart = Date.parse('2026-12-13T05:00:00Z');
const A = 'FIXTUREA', B = 'FIXTUREB', X = 'NDG_MAIN', Y = 'SAINT_LEONARD';
const stores = [{ cloverMerchantId: A, locationCode: X }, { cloverMerchantId: B, locationCode: Y }];
const row = (merchantId: string, locationCodes: string[], net: number, ok = true): SyncReport['clover'][number] =>
  ({ merchantId, locationCodes, net, ok, gross: net, refunds: 0, tips: 0, tax: 0, payments: 1 });
const report = {
  at: new Date(now - 60_000).toISOString(), businessDayStart: new Date(dayStart).toISOString(), cloverConfigured: true,
  cloverExpectedMerchantIds: [A, B], clover: [row(A, [X], 25), row(B, [Y], 50)],
};
const view = (patch: Partial<Parameters<typeof cloverSalesView>[0]> = {}) => cloverSalesView({
  sync: report, dayStart, now, configured: true, excluded: false, stores, ...patch,
});

describe('Clover recorded sales coverage and kitchen scope', () => {
  it('requires a fresh complete batch and counts each merchant once', () => {
    expect(view().coverage).toMatchObject({ state: 'complete', expected: 2, verified: 2 });
    expect(view({ sync: { ...report, clover: [report.clover[0], report.clover[1], report.clover[1]] } }).coverage).toMatchObject({ state: 'partial', verified: 1 });
  });
  it('does not present missing, failed or unknown inventory as a complete total', () => {
    expect(view({ sync: { ...report, clover: [report.clover[0]] } }).coverage).toMatchObject({ state: 'partial', expected: 2, verified: 1 });
    expect(view({ sync: { ...report, clover: [report.clover[0], row(B, [Y], 0, false)] } }).coverage).toMatchObject({ state: 'partial', expected: 2, verified: 1 });
    expect(view({ sync: { ...report, cloverExpectedMerchantIds: undefined } }).coverage).toMatchObject({ state: 'partial', expected: null, verified: 2 });
    expect(view({ sync: { ...report, platformErrors: { clover: 'synthetic partial result' } } }).coverage.state).toBe('partial');
  });
  it('distinguishes old, impossible, absent and deliberately excluded reports', () => {
    expect(view({ sync: { ...report, at: new Date(now - 16 * 60_000).toISOString() } }).coverage.state).toBe('stale');
    expect(view({ sync: { ...report, at: new Date(now + 61_000).toISOString() } }).rows).toEqual([]);
    expect(view({ sync: { ...report, businessDayStart: new Date(dayStart - 86400_000).toISOString() } }).coverage.state).toBe('unavailable');
    expect(view({ sync: null }).coverage.state).toBe('unavailable');
    expect(view({ configured: false }).coverage.state).toBe('unconfigured');
    expect(view({ excluded: true }).rows).toEqual([]);
  });
  it('does not include unrelated, unassigned or mixed-location merchant rows in a scoped total', () => {
    const scoped = view({ scope: [X] });
    expect(scoped.rows.map((r) => r.merchantId)).toEqual([A]);
    expect(scoped.coverage).toMatchObject({ state: 'complete', expected: 1, verified: 1 });
    expect(view({ scope: ['__none__'] }).rows).toEqual([]);
    const mixed = view({ scope: [X], stores: [...stores, { cloverMerchantId: A, locationCode: Y }] });
    expect(mixed.rows).toEqual([]);
    expect(mixed.coverage.state).toBe('unavailable');
    expect(view({ scope: [X], sync: { ...report, clover: [row(A, [], 25), report.clover[1]] } }).rows).toEqual([]);
    expect(view({ scope: [X], stores: [{ cloverMerchantId: B, locationCode: Y }] }).rows).toEqual([]);
  });
  it('fails closed when a historically expected merchant has no current Clover assignment', () => {
    const result = view({ stores: [stores[1]] });
    expect(result.rows.map((r) => r.merchantId)).toEqual([B]);
    expect(result.coverage).toMatchObject({ state: 'partial', expected: 2, verified: 1 });
  });
  it('does not erase explicitly recorded failures when financial rows are excluded', () => {
    const failed = row(B, [Y], 0, false);
    const sync = { ...report, clover: [report.clover[0], failed, failed] };
    expect(view({ sync }).knownFailures).toBe(2);
    expect(view({ sync, scope: [X] }).knownFailures).toBe(0);
    expect(view({ sync, scope: [Y] }).knownFailures).toBe(2);
    expect(view({ sync, configured: false }).knownFailures).toBe(2);
    expect(view({ sync: { ...sync, businessDayStart: new Date(dayStart - 86400_000).toISOString() } }).knownFailures).toBe(2);
    expect(view({ sync, stores: [stores[0]] }).knownFailures).toBe(2);
    expect(view({ sync, excluded: true })).toMatchObject({ knownFailures: 0, coverage: { state: 'excluded' } });
  });
  it('does not interpret an actually verified zero or negative net as missing', () => {
    expect(view({ sync: { ...report, clover: [row(A, [X], 0), row(B, [Y], -5)] } }).coverage).toMatchObject({ state: 'complete', verified: 2 });
  });
  it('labels partial and stale data in both languages, with the report timestamp', () => {
    const coverage = view({ sync: { ...report, clover: [report.clover[0]] } }).coverage;
    expect(cloverCoverageText(coverage, 'en-CA', 'America/Toronto', (_fr, en) => en)).toContain('Partial Clover data');
    expect(cloverCoverageText(coverage, 'fr-CA', 'America/Toronto', (fr) => fr)).toContain('1/2');
    expect(cloverCoverageText(coverage, 'fr-CA', 'America/Toronto', (fr) => fr)).toContain('Relevé');
  });
});

describe('Command Center Clover totals use the same authorized coverage', () => {
  beforeEach(async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    vi.stubEnv('FOODHUB_TIMEZONE', 'America/Toronto');
    vi.stubEnv('CLOVER_MERCHANT_ID', A);
    vi.stubEnv('CLOVER_ACCESS_TOKEN', 'fixture-token');
    vi.stubEnv('CLOVER_MERCHANT_TOKENS', '{}');
    vi.stubGlobal('__foodhubMem', undefined);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('No provider access in this test'); }));
    const repo = getRepo();
    for (const [id, locationCode] of [[A, X], [B, Y]]) {
      await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'fixture-' + id, brandName: 'Fixture', locationCode, cloverMerchantId: id, autoAccept: false, online: true, meta: {} });
    }
    await repo.setKv('sync:last', { ...report, stores: [], trigger: 'fixture', durationMs: 1 });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('uses only the selected kitchen in KPI, merchant details and combined subtotal', async () => {
    const cc = await buildCommandCenter({ now, locationCodes: [X] });
    expect(cc.kpis.inStore).toBe(25);
    expect(cc.kpis.combinedSales).toBe(cc.kpis.deliverySales + 25);
    expect(cc.clover.merchants.map((m) => m.merchantId)).toEqual([A]);
    expect(cc.clover.coverage).toMatchObject({ expected: 1, verified: 1, state: 'complete' });
    expect(await buildCommandCenter({ now, locationCodes: ['__none__'] })).toMatchObject({ kpis: { inStore: 0 }, clover: { merchants: [] } });
    expect(await buildCommandCenter({ now, locationCodes: [X], brandNames: ['Fixture'] })).toMatchObject({ kpis: { inStore: 0 }, clover: { coverage: { state: 'excluded' }, merchants: [] } });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps error metrics within the same kitchen as the financial view', async () => {
    const mapped = await getRepo().listStores();
    const storeRows = mapped.map((s) => ({ storeId: s.id, channel: s.channel, brandName: s.brandName, locationCode: s.locationCode,
      channelStoreId: s.channelStoreId, polled: true, ok: s.locationCode === X, state: 'unknown', changed: false }));
    const failed = row(B, [Y], 0, false);
    await getRepo().setKv('sync:last', { ...report, stores: storeRows, trigger: 'fixture', durationMs: 1, clover: [report.clover[0], failed, failed] });
    const global = await buildCommandCenter({ now });
    expect(global.lastSync).toMatchObject({ scope: 'global', polled: 2, errors: 3, storeErrors: 1, cloverErrors: 2, cloverReadState: 'partial' });
    const x = await buildCommandCenter({ now, locationCodes: [X] });
    expect(x.lastSync).toMatchObject({ scope: 'selection', polled: 1, errors: 0, storeErrors: 0, cloverErrors: 0, cloverReadState: 'complete' });
    expect(x.clover.merchants.map((m) => m.merchantId)).toEqual([A]);
    expect(await buildCommandCenter({ now, locationCodes: [Y] })).toMatchObject({ lastSync: { polled: 1, errors: 3, cloverErrors: 2, cloverReadState: 'unavailable' } });
    expect(await buildCommandCenter({ now, locationCodes: ['__none__'] })).toMatchObject({ lastSync: { polled: 0, errors: 0, storeReadState: 'unavailable', cloverReadState: 'unavailable' }, clover: { merchants: [] } });
    expect(await buildCommandCenter({ now, locationCodes: [X], channelKeys: ['uber_eats'] })).toMatchObject({ lastSync: { scope: 'selection', polled: 1, errors: 0, cloverReadState: 'excluded' } });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('preserves the known subtotal but marks incomplete global coverage', async () => {
    await getRepo().setKv('sync:last', { ...report, stores: [], trigger: 'fixture', durationMs: 1, clover: [report.clover[0]] });
    const cc = await buildCommandCenter({ now });
    expect(cc.kpis.inStore).toBe(25);
    expect(cc.clover.coverage).toMatchObject({ expected: 2, verified: 1, state: 'partial' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
