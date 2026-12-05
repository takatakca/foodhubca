// Reconciliation engine — "where is my money?"
//   orders (what customers paid, from the platforms' own webhooks)
//   × fee plans (what each platform should keep)
//   × payout lines (what each platform actually paid, from statements)
// → per order: matched / short-paid / over-paid / refunded / error charge / missing from payout / pending
// → per statement line: lines without a verified match in Food Hub, including ambiguous store and order references
// → per payout: statement total vs bank deposit
// → dispute cases (open → disputed → recovered / written off), opened and closed automatically.
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { logActivity, type Actor } from '../activity';
import { RELAY_ID_PREFIX, RELAY_STORE_PREFIX } from '../adapters/relay';
import { CHANNEL_LABELS, nowIso } from '../config';
import { localDate } from '../hours';
import { getRepo, type Doc } from '../repo';
import { SCREEN_ENTRY_PREFIX, screenEntryStoreRef } from '../screen-entry-id';
import type { ChannelKey, ChannelStore, StoredOrder } from '../types';
import { expectedPayout, getFees, planFor, type Expected, type FeeConfig } from './fees';
import { headerSignature, isPlaceholder, lineId, parseStatement, statementStoreRef, withoutYearZero, type ColumnMapping, type FormatKey, type LineKind, type ParsedStatement, type PayoutLine, type UberReportObservation } from './statements';

export const COL = { imports: 'payout_imports', lines: 'payout_lines', cases: 'recon_cases', deposits: 'payout_deposits', mappings: 'statement_mappings', approvals: 'ledger_approvals' } as const;
const DAY = 86400_000;
const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
const orderDay = (o: StoredOrder) => localDate(Date.parse(o.createdAt));
const WIDE_ORDER_LIMIT = 100_000;

export interface StatementImport {
  id: string;
  channel: ChannelKey;
  fileName: string;
  format: FormatKey;
  rows: number;
  lines: number;
  newLines: number;
  skipped: number;
  totalNet: number;
  periodFrom: string | null;
  periodTo: string | null;
  /** Included in the imported net, but not attributable to any day. */
  undatedLines?: number;
  /** `PERIOD_RULE` the period was worked out with (absent on imports saved before it). */
  periodRule?: number;
  importedBy: string;
  importedAt: string;
  source: 'upload' | 'uber_reporting_api' | 'doordash_reporting_api';
}

// ---------------------------------------------------------------- import

export type ImportOutcome =
  | { ok: true; import: StatementImport }
  | { ok: false; needsMapping: true; headers: string[]; sample: string[][]; mapping: ColumnMapping; format: FormatKey; channel: ChannelKey | null; message: string };

type StatementRow = ParsedStatement['lines'][number];
const FULL_UBER_WORKFLOW = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function uberMovementId(line: StatementRow): string {
  return lineId('uber_eats', { ...line, storeRef: null, uberStoreUuid: undefined,
    orderRef: isPlaceholder(line.orderRef) ? null : line.orderRef, orderRef2: isPlaceholder(line.orderRef2) ? null : line.orderRef2,
    payoutRef: isPlaceholder(line.payoutRef) ? null : line.payoutRef }, 0);
}

/** Older Payment Details imports lost the store name when the Store ID column was present but empty.
 * A fee has no workflow. Restore its label only from its original, order-anchored statement with a
 * complete row-for-row match, including the amounts ignored by the ordinary deduplication hash. */
async function restoreUberStoreNames(parsed: ParsedStatement, archive: Doc<PayoutLine>[], fileName: string): Promise<Doc<PayoutLine>[]> {
  const restorable = (row: StatementRow) => row.storeRef && !row.uberStoreUuid && !row.uberExternalStoreId;
  if (!parsed.lines.some(row => restorable(row) && !FULL_UBER_WORKFLOW.test(row.orderRef ?? '')) ||
      !parsed.lines.some(row => FULL_UBER_WORKFLOW.test(row.orderRef ?? '')) ||
      !archive.some(doc => doc.data.channel === 'uber_eats' && !doc.data.storeRef && !doc.data.uberStoreUuid)) return archive;

  const sourceRows = new Map(parsed.lines.map(row => [row.row, row]));
  const reports = (await getRepo().listDocs<StatementImport>(COL.imports, { keys: ['uber_eats'] }))
    .filter(({ data }) => data.format === parsed.format && data.fileName === fileName.slice(0, 120) && data.lines === parsed.lines.length && data.skipped === parsed.skipped);
  const comparable = ['payoutDate', 'description', 'sales', 'tax', 'commission', 'commissionTax', 'promotions', 'adjustments', 'otherFees', 'hasBreakdown'] as const;
  const originals = new Set<string>();
  for (const report of reports) {
    const documents = archive.filter(doc => doc.data.channel === 'uber_eats' && lineImportIds(doc.data).includes(report.id));
    if (documents.length !== parsed.lines.length || new Set(documents.map(doc => doc.data.row)).size !== documents.length) continue;
    if (documents.every(({data}) => {
      const row = sourceRows.get(data.row);
      return row && uberMovementId(row) === uberMovementId(data) && comparable.every(key => row[key] === data[key]) &&
        (!data.storeRef || data.storeRef === row.storeRef) && (!data.uberStoreUuid || data.uberStoreUuid === row.uberStoreUuid);
    })) originals.add(report.id);
  }
  if (!originals.size) return archive;
  return archive.map(doc => {
    const row = sourceRows.get(doc.data.row);
    if (doc.data.channel !== 'uber_eats' || doc.data.storeRef || doc.data.uberStoreUuid || !row || !restorable(row) ||
        !lineImportIds(doc.data).every(id => originals.has(id))) return doc;
    return { ...doc, data: { ...doc.data, storeRef: row.storeRef } };
  });
}

/** Join compatible legacy rows by a full order workflow before allocating per-store occurrence IDs.
 * Scope changes based only on a short order code, fees or a store name need the original reports. */
async function prepareUberHistory(incoming: StatementRow[], archive: Doc<PayoutLine>[]): Promise<Doc<PayoutLine>[]> {
  const groups = new Map<string, { incoming: StatementRow[]; archive: Doc<PayoutLine>[] }>();
  for (const line of incoming) {
    const k = uberMovementId(line);
    const group = groups.get(k) ?? { incoming: [], archive: [] };
    group.incoming.push(line);
    groups.set(k, group);
  }
  for (const doc of archive) {
    if (doc.data.channel === 'uber_eats') groups.get(uberMovementId(doc.data))?.archive.push(doc);
  }

  // Treat active legacy IDs exactly as before. A display label may itself resemble a UUID.
  const scope = (row: StatementRow) => JSON.stringify([row.uberStoreUuid ? 'uuid' : 'legacy', row.uberStoreUuid ?? statementStoreRef(row.storeRef)]);
  const upgrades = new Map<string, Partial<PayoutLine>>();
  for (const group of groups.values()) {
    if (!group.archive.length) continue;
    const saved = group.archive.map(doc => doc.data);
    const savedScopes = new Set(saved.map(scope));
    if (group.incoming.every(row => savedScopes.has(scope(row)))) continue;
    const rows = [...saved, ...group.incoming];
    const uuids = new Set(rows.flatMap(row => row.uberStoreUuid ? [row.uberStoreUuid] : []));
    const legacyRefs = new Set(rows.filter(row => !row.uberStoreUuid).map(row => statementStoreRef(row.storeRef)));
    // Different UUIDs or two different named stores are separate ordinary rows. Only a change
    // in the kind of evidence (unidentified → named, or untyped → UUID) can overlap an archive.
    if (!legacyRefs.size || (!uuids.size && !legacyRefs.has(''))) continue;
    legacyRefs.delete('');
    const [storeRef] = legacyRefs;
    const fullWorkflow = FULL_UBER_WORKFLOW.test(group.incoming[0].orderRef ?? '');
    const [uuid] = uuids;
    if (fullWorkflow && (uuids.size === 1 || (!uuids.size && legacyRefs.size === 1))) {
      // Update comparison copies only. A rejected upload must never alter rows in the memory repo.
      const patch = uuid ? { uberStoreUuid: uuid } : { storeRef };
      for (const doc of group.archive) {
        if (!doc.data.uberStoreUuid && (uuid || !doc.data.storeRef)) upgrades.set(doc.id, patch);
      }
      for (const row of group.incoming) {
        if (uuid) row.uberStoreUuid ??= uuid;
        else row.storeRef ||= storeRef;
      }
      continue;
    }

    const ids = new Set(group.archive.flatMap(doc => lineImportIds(doc.data)));
    const imports = await Promise.all([...ids].map(async id => (await getRepo().getDoc<StatementImport>(COL.imports, id))?.data.fileName || id));
    const files = [...new Set(imports)].join(', ');
    throw new Error(`Magasin Uber ambigu. Comparez les relevés d’origine associés (${files}). Dans Argent → Relevés, retirez uniquement les imports qui se chevauchent, puis réimportez leurs fichiers d’origine magasin par magasin. / Ambiguous Uber store. Compare the original statements for ${files}. In Money → Statements remove only the overlapping imports, then reimport the original files by store.`);
  }
  if (!upgrades.size) return archive;
  return archive.map(doc => {
    const patch = upgrades.get(doc.id);
    return patch ? { ...doc, data: { ...doc.data, ...patch } } : doc;
  });
}

export async function importStatement(input: { fileName: string; bytes: Uint8Array; channel?: ChannelKey | null; mapping?: ColumnMapping; actor: Actor; source?: StatementImport['source'] }): Promise<ImportOutcome> {
  const repo = getRepo();
  // Generic header shapes can be shared by several providers. An unselected provider is remembered only when unambiguous.
  let mapping = input.mapping && Object.keys(input.mapping).length ? input.mapping : undefined;
  let parsed = parseStatement(input.fileName, input.bytes, { mapping, channel: input.channel });
  const sig = headerSignature(parsed.headers);
  if (!mapping && parsed.format === 'generic') {
    type SavedMapping = { mapping: ColumnMapping; channel: ChannelKey };
    const providers = input.channel ? [input.channel] : Object.keys(CHANNEL_LABELS) as ChannelKey[];
    const [legacy, ...scoped] = await Promise.all([
      repo.getDoc<SavedMapping>(COL.mappings, sig),
      ...providers.map((ch) => repo.getDoc<SavedMapping>(COL.mappings, `${sig}:${ch}`)),
    ]);
    const confirmed = new Map<ChannelKey, Doc<SavedMapping>>();
    if (legacy && providers.includes(legacy.data.channel)) confirmed.set(legacy.data.channel, legacy);
    // Scoped columns take precedence over compatible legacy columns, without changing the legacy record.
    scoped.forEach((doc, i) => { if (doc && doc.data.channel === providers[i]) confirmed.set(doc.data.channel, doc); });
    const saved = input.channel ? confirmed.get(input.channel) : confirmed.size === 1 ? confirmed.values().next().value : undefined;
    if (saved) { mapping = saved.data.mapping; parsed = parseStatement(input.fileName, input.bytes, { mapping, channel: saved.data.channel }); }
  }
  const channel = parsed.channel;
  const orderCol = parsed.mapping.orderRef;
  const netOk = parsed.mapping.net !== undefined || parsed.mapping.sales !== undefined;
  if (parsed.format === 'generic' && (!mapping || !channel || orderCol === undefined || !netOk)) {
    return {
      ok: false, needsMapping: true, headers: parsed.headers, mapping: parsed.mapping, format: parsed.format, channel,
      sample: parsed.sample, message: !channel ? 'Which platform is this statement from? Then confirm the columns.' : 'Confirm which column is the order number and which is the net payout.',
    };
  }
  if (!channel) throw new Error('Choose the platform for this statement.');
  if (parsed.format === 'generic') await repo.putDocs(COL.mappings, [{ id: `${sig}:${channel}`, at: nowIso(), data: { mapping: parsed.mapping, channel } }]);

  let archive = (await repo.listDocs<PayoutLine>(COL.lines, {})).map(normalizeArchivedLine);
  const previousUberKeys = channel === 'uber_eats' ? new Map(archive.filter(doc => doc.data.channel === channel).map(doc => [doc.id, lineId(channel, doc.data, 0)])) : null;
  if (parsed.format === 'uber_payment_details') {
    archive = await restoreUberStoreNames(parsed, archive, input.fileName);
    archive = await prepareUberHistory(parsed.lines, archive);
  }
  const importId = crypto.randomUUID();
  const occurrences = new Map<string, number>();
  const lines: PayoutLine[] = parsed.lines.map(({ uberReportValues, ...l }) => {
    const base = lineId(channel, l, 0);
    const n = occurrences.get(base) ?? 0;
    occurrences.set(base, n + 1);
    return { ...l, id: n ? lineId(channel, l, n) : base, importId, importIds: [importId], channel,
      ...(uberReportValues && { uberReportObservations: [{ ...uberReportValues, importId, row: l.row }] }) };
  });
  const incomingIds = new Map(lines.map((l) => [l.id, l]));
  const existing = new Map<string, Doc<PayoutLine>>();
  const occupiedIds = new Set<string>();
  const previousIds = new Map<string, Doc<PayoutLine>[]>();
  const previousPlaceholders = new Map<string, Doc<PayoutLine>[]>();
  for (const d of archive) {
    const incoming = incomingIds.get(d.id);
    if (incoming) occupiedIds.add(d.id);
    if (d.data.channel !== channel) continue;
    if (incoming && lineId(channel, d.data, 0) === lineId(channel, incoming, 0)) {
      existing.set(d.id, d);
      continue;
    }
    const placeholder = [d.data.orderRef, d.data.orderRef2, d.data.payoutRef].some(isPlaceholder);
    const index = placeholder ? previousPlaceholders : previousIds;
    const key = placeholder ? sameRow(d.data) : lineId(channel, d.data, 0);
    if (!placeholder && !occurrences.has(key)) continue;
    const rows = index.get(key);
    if (rows) rows.push(d);
    else index.set(key, [d]);
  }
  let newLines = 0;
  const docs = lines.map((l): Doc<PayoutLine> => {
    // Older hashes did not include the store. Reuse only an equivalent row in this store's own occurrence group.
    const match = existing.get(l.id) ?? previousIds.get(lineId(channel, l, 0))?.pop();
    if (match) return { ...match, data: { ...match.data,
      ...(l.uberStoreUuid && { uberStoreUuid: l.uberStoreUuid, storeRef: l.storeRef || match.data.storeRef }),
      ...(l.uberExternalStoreId && { uberExternalStoreId: l.uberExternalStoreId }),
      importIds: [...lineImportIds(match.data), importId] } };

    // Clean values such as DoorDash's "NULL" merchant delivery IDs in place, retaining each import and the stored id.
    const previous = previousPlaceholders.get(sameRow(l))?.pop();
    if (!previous) newLines++;
    // A storeless row keeps its original hash unless a known-store archive already owns it.
    const id = previous?.id ?? (occupiedIds.has(l.id) ? crypto.createHash('sha1').update(`payout:storeless:${l.id}`).digest('hex').slice(0, 24) : l.id);
    const importIds = previous ? [...lineImportIds(previous.data), importId] : [importId];
    return { id, key: refKey(l.orderRef) ?? refKey(l.orderRef2), at: lineAt(l), data: { ...l, id, importId: importIds[0], importIds } };
  });
  const storeLines = async () => {
    if (previousUberKeys) {
      // Only this source's membership is owned by this import. Overlapping files may have started from the same archive.
      const incoming = docs.map((doc, i) => ({ ...doc, data: { ...doc.data, importId, importIds: [importId],
        uberDescriptionImportId: importId, uberReportObservations: lines[i].uberReportObservations } }));
      const inserted = await repo.insertMissingDocs(COL.lines, incoming);
      newLines = inserted.size;
      await eachBatch(incoming.filter(doc => !inserted.has(doc.id)), async doc => {
        await updateUberPayoutLine(doc.id, current => {
          if (!current) return doc;
          const normalized = normalizeArchivedLine(current);
          const currentKey = lineId(channel, normalized.data, 0);
          const sameIdentity = currentKey === lineId(channel, doc.data, 0);
          if (!sameIdentity && currentKey !== previousUberKeys.get(doc.id)) {
            throw new Error('The Uber statement store changed during this import. Recheck the original statements before retrying.');
          }
          const ids = lineImportIds(current.data);
          if (ids.includes(importId)) return current;
          const observations = [...(current.data.uberReportObservations ?? []), ...(doc.data.uberReportObservations ?? [])];
          // Keep the first financial breakdown on an overlap. Only the established historic-ID upgrade may replace it.
          const row = sameIdentity ? normalized : doc;
          return { ...row, data: { ...row.data,
            ...(doc.data.uberStoreUuid && { uberStoreUuid: doc.data.uberStoreUuid, storeRef: doc.data.storeRef || row.data.storeRef }),
            ...(doc.data.uberExternalStoreId && { uberExternalStoreId: doc.data.uberExternalStoreId }),
            uberDescriptionImportId: current.data.uberDescriptionImportId ?? current.data.importId,
            importId: ids[0], importIds: [...ids, importId], uberReportObservations: observations } };
        });
      });
    } else await repo.putDocs(COL.lines, docs);
  };
  const dates = statementDates(lines);
  const record: StatementImport = {
    id: importId, channel, fileName: input.fileName.slice(0, 120), format: parsed.format, rows: parsed.lines.length + parsed.skipped, lines: lines.length, newLines,
    skipped: parsed.skipped, totalNet: r2(lines.reduce((s, l) => s + l.net, 0)), ...dates, periodRule: PERIOD_RULE,
    importedBy: input.actor.name, importedAt: nowIso(), source: input.source ?? 'upload',
  };
  try {
    await storeLines();
    record.newLines = newLines;
    await repo.putDocs(COL.imports, [{ id: importId, at: record.importedAt, key: channel, data: record }]);
  } catch (err) {
    // A write can land while its answer is lost. Retain a committed import; remove only this uncommitted source
    // when the database confirms the header is absent. Other importers may already share these monetary lines.
    const committed = await repo.getDoc<StatementImport>(COL.imports, importId).catch(() => undefined);
    if (!committed) {
      if (committed === null && previousUberKeys) await eachBatch(docs, d => unlinkUberSource(d.id, importId));
      throw err;
    }
  }
  await logActivity({ actor: input.actor.name, source: input.actor.source, kind: 'settings', action: 'statement_import', status: 'success', channel,
    summary: `${CHANNEL_LABELS[channel]} statement imported: ${record.fileName} — ${record.lines} line(s), ${record.newLines} new, ${record.totalNet.toFixed(2)} $ net${record.periodFrom ? ` (${record.periodFrom} → ${record.periodTo})` : ''}` });
  return { ok: true, import: record };
}

/** Version of the `statementPeriod` rule an import's period was worked out with; imports saved by an older rule are redone from their lines. */
export const PERIOD_RULE = 3;
/** Rows dated by an older order (or not by an order at all): they never stretch a statement's period. */
const BACKDATED: LineKind[] = ['refund', 'adjustment', 'error_charge', 'other'];
/** A credit or debit about an older order that reads as an order row: Uber's "Refund Disputed" (money back for a refund the restaurant disputed). */
const CORRECTION = /refund|disput/i;

type StatementDatesRow = Pick<PayoutLine, 'kind' | 'orderDate' | 'payoutDate' | 'description'>;

/**
 * Days a statement covers (an order is only "missing" on a day the statement lists): from the earliest to the latest date
 * of its own rows (orders, fees, promotions). Payout dates come after the orders they pay (Uber pays a month's last days on
 * the next Monday, so a September file carries October payout dates), and refunds, adjustments, error charges and dispute
 * credits carry the date of an older order: neither stretches the period over days whose statement was never imported.
 * A statement whose rows have no order date (net-only payout lines) covers its payout dates; one with only charges covers no day.
 */
function statementDates(lines: StatementDatesRow[]) {
  let orderFrom: string | null = null;
  let orderTo: string | null = null;
  let payoutFrom: string | null = null;
  let payoutTo: string | null = null;
  let undatedLines = 0;
  for (const line of lines) {
    const order = withoutYearZero(line.orderDate)?.slice(0, 10);
    const payout = withoutYearZero(line.payoutDate)?.slice(0, 10);
    if (!order && !payout) undatedLines++;
    if (BACKDATED.includes(line.kind) || CORRECTION.test(line.description ?? '')) continue;
    if (order) {
      if (!orderFrom || order < orderFrom) orderFrom = order;
      if (!orderTo || order > orderTo) orderTo = order;
    }
    if (payout) {
      if (!payoutFrom || payout < payoutFrom) payoutFrom = payout;
      if (!payoutTo || payout > payoutTo) payoutTo = payout;
    }
  }
  return { periodFrom: orderFrom ?? payoutFrom, periodTo: orderTo ?? payoutTo, undatedLines };
}

export function statementPeriod(lines: StatementDatesRow[]): { periodFrom: string | null; periodTo: string | null } {
  const { periodFrom, periodTo } = statementDates(lines);
  return { periodFrom, periodTo };
}

/** Compatibility key for rows stored before placeholder references were read as empty. */
function sameRow(l: PayoutLine): string {
  const a = refKey(l.orderRef);
  const b = refKey(l.orderRef2);
  const description = a || b ? '' : (l.description ?? '').split(' — ').filter((part) => !isPlaceholder(part)).join(' — ');
  return JSON.stringify([a, b, l.uberStoreUuid ? ['uber-store-uuid', l.uberStoreUuid] : statementStoreRef(l.storeRef), l.net.toFixed(2), l.orderDate, isPlaceholder(l.payoutRef) ? null : l.payoutRef, description,
    l.channel === 'uber_eats' && !a && !b && !l.orderDate ? l.payoutDate : null]);
}

/** Imports a line belongs to (older lines only know their first import). */
export function lineImportIds(l: Pick<PayoutLine, 'importId' | 'importIds'>): string[] {
  return l.importIds?.length ? l.importIds : [l.importId];
}

/** Bound the number of concurrent database requests for a large recurring statement. */
async function eachBatch<T>(values: T[], work: (value: T) => Promise<void>) {
  for (let i = 0; i < values.length; i += 24) {
    const finished = await Promise.allSettled(values.slice(i, i + 24).map(work));
    for (const result of finished) if (result.status === 'rejected') throw result.reason;
  }
}

/** Re-read a contested row after an overlapping upload or removal, keeping source facts together. */
async function updateUberPayoutLine(id: string, edit: (doc: Doc<PayoutLine> | null) => Doc<PayoutLine> | null) {
  const repo = getRepo();
  for (let attempt = 0; attempt < 10; attempt++) {
    const snapshot = await repo.getDocSnapshot<PayoutLine>(COL.lines, id);
    const current = snapshot?.doc ?? null;
    const next = edit(current);
    if (next === current) return;
    if (!snapshot && next && await repo.insertDocIfNew(COL.lines, next)) return;
    if (snapshot && (next ? await repo.replaceDocIfVersion(COL.lines, next, snapshot.version)
      : await repo.deleteDocIfVersion(COL.lines, id, snapshot.version))) return;
  }
  throw new Error('The Uber statement row is being updated by another import. Retry the operation.');
}

async function unlinkUberSource(lineId: string, importId: string) {
  await updateUberPayoutLine(lineId, current => {
    if (!current || !lineImportIds(current.data).includes(importId)) return current;
    const ids = lineImportIds(current.data).filter(source => source !== importId);
    if (!ids.length) return null;
    return { ...current, data: { ...current.data, importId: ids[0], importIds: ids,
      uberDescriptionImportId: current.data.uberDescriptionImportId ?? current.data.importId,
      uberReportObservations: current.data.uberReportObservations?.filter(o => o.importId !== importId) } };
  });
}

export async function deleteImport(id: string, actor: Actor): Promise<boolean> {
  const repo = getRepo();
  const imp = await repo.getDoc<StatementImport>(COL.imports, id);
  if (!imp) return false;
  const docs = (await repo.listDocs<PayoutLine>(COL.lines, {})).filter((d) => lineImportIds(d.data).includes(id));
  // Lines another statement also contains stay with that statement; only lines nobody else references go.
  const gone = docs.filter((d) => lineImportIds(d.data).length === 1);
  const kept = docs.filter((d) => lineImportIds(d.data).length > 1).map((d) => { const ids = lineImportIds(d.data).filter((x) => x !== id); return { ...d, data: { ...d.data, importId: ids[0], importIds: ids } }; });
  if (imp.data.channel === 'uber_eats') {
    await eachBatch(docs, doc => unlinkUberSource(doc.id, id));
  } else {
    await repo.deleteDocs(COL.lines, gone.map((d) => d.id));
    if (kept.length) await repo.putDocs(COL.lines, kept);
  }
  await repo.deleteDocs(COL.imports, [id]);
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'statement_deleted', status: 'success', channel: imp.data.channel,
    summary: `Statement removed: ${imp.data.fileName} (${gone.length} line(s) removed${kept.length ? `, ${kept.length} kept — also in another statement` : ''})` });
  return true;
}

/** Matching key of an order reference; a placeholder ("NULL", "N/A", "-") is no reference. */
export function refKey(ref: string | null | undefined): string | null {
  const s = String(ref ?? '').trim().toLowerCase().replace(/^#/, '');
  return s && !isPlaceholder(s) ? s : null;
}
function lineAt(l: Pick<PayoutLine, 'orderDate' | 'payoutDate'>) {
  const d = l.orderDate ?? l.payoutDate;
  return d ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toISOString() : nowIso();
}

/** Keep the row ID and import links even when its formerly accepted sentinel date is repaired on reimport. */
function normalizeArchivedLine(doc: Doc<PayoutLine>): Doc<PayoutLine> {
  const orderDate = withoutYearZero(doc.data.orderDate);
  const payoutDate = withoutYearZero(doc.data.payoutDate);
  if (orderDate === doc.data.orderDate && payoutDate === doc.data.payoutDate) return doc;
  const data = { ...doc.data, orderDate, payoutDate };
  return { ...doc, data, at: lineAt(data) };
}

// ---------------------------------------------------------------- reconcile

export type ReconStatus = 'matched' | 'short_paid' | 'over_paid' | 'refunded' | 'error_charge' | 'missing' | 'pending' | 'cancelled' | 'not_covered' | 'review';

export const STATUS_LABEL: Record<ReconStatus, string> = {
  matched: 'Paid as expected', short_paid: 'Paid less than expected', over_paid: 'Paid more than expected', refunded: 'Refunded / charged back',
  error_charge: 'Error charge', missing: 'Missing from payout', pending: 'Payout not due yet', cancelled: 'Cancelled — nothing due', not_covered: 'No statement imported yet', review: 'Needs review',
};

export interface OrderRecon {
  orderId: string;
  channel: ChannelKey;
  ref: string;
  displayId: string;
  brandName: string | null;
  locationCode: string | null;
  storeId: string | null;
  date: string;
  fulfillment: string;
  orderStatus: string;
  total: number;
  expected: Expected;
  actual: number | null;
  diff: number | null;
  status: ReconStatus;
  lines: number;
  fullReferenceMatched?: boolean;
  /** The specific statement movements matched through a complete provider order reference. */
  fullReferenceLineIds?: string[];
  payoutDate: string | null;
  refunds: number;
  errorCharges: number;
  adjustments: number;
  /** Promotions the restaurant funded, as the statement shows them (≤ 0) — already inside `actual`, so `diff` is against expected + promotions. */
  promotions: number;
  planConfirmed: boolean;
  /** Dispute case for this order, when one exists (owner decisions: recovered / written off / ignored). */
  caseStatus: CaseStatus | null;
}

export interface UnmatchedLine { uberReportObservations?: (Pick<UberReportObservation, 'importId' | 'row' | 'orderStatus' | 'orderAcceptTime'> & { fileName: string })[]; id: string; channel: ChannelKey; ref: string | null; alternateRef?: string | null; storeRef?: string | null; storeUuid?: string; kind: string; description: string; orderDate: string | null; payoutDate: string | null; net: number }

export interface ChannelSummary {
  channel: ChannelKey;
  label: string;
  orders: number;
  sales: number;
  expected: number;
  paid: number;
  diff: number;
  missingMoney: number;
  counts: Record<ReconStatus, number>;
  otherCharges: number;
  unknownOrders: number;
  coveredUntil: string | null;
  planConfirmed: boolean;
}

export interface ReconResult {
  allRestaurants: boolean;
  range: { from: string; to: string };
  generatedAt: string;
  orders: OrderRecon[];
  unmatched: UnmatchedLine[];
  other: UnmatchedLine[];
  channels: ChannelSummary[];
  totals: { orders: number; expected: number; paid: number; diff: number; missingMoney: number; unknownOrders: number; otherCharges: number };
  imports: number;
}

/** Imported statements, each period worked out by the current `statementPeriod` rule: the Statements page shows the days coverage uses. */
export async function listImports(): Promise<Doc<StatementImport>[]> {
  const repo = getRepo();
  const docs = await repo.listDocs<StatementImport>(COL.imports, {});
  const stale = docs.filter((d) => d.data.periodRule !== PERIOD_RULE || d.data.undatedLines === undefined);
  if (stale.length) {
    // Imports saved by an older rule (period stretched to the last payout date or to a dispute credit's older order) are
    // worked out again, once, from their own lines: a stretched period calls orders "missing" that the next statement holds.
    const byImport = new Map<string, PayoutLine[]>();
    for (const l of await repo.listDocs<PayoutLine>(COL.lines, {})) for (const id of lineImportIds(l.data)) {
      const ls = byImport.get(id);
      if (ls) ls.push(l.data); else byImport.set(id, [l.data]);
    }
    const fixed: Doc<StatementImport>[] = [];
    const removed = new Set<string>();
    for (const d of stale) {
      d.data = { ...d.data, ...statementDates(byImport.get(d.id) ?? []), periodRule: PERIOD_RULE };
      if (await repo.getDoc(COL.imports, d.id)) fixed.push(d); else removed.add(d.id); // never brings back a statement removed meanwhile
    }
    if (fixed.length) await repo.putDocs(COL.imports, fixed);
    if (removed.size) return docs.filter((d) => !removed.has(d.id));
  }
  return docs;
}

/** Days covered by each platform's imported statements (an order is only "missing" inside a covered period). */
function coverage(imports: Doc<StatementImport>[]): Record<string, Array<[string, string]>> {
  const out: Record<string, Array<[string, string]>> = {};
  for (const d of imports) {
    const i = d.data;
    if (i.periodFrom && i.periodTo) (out[i.channel] ??= []).push([i.periodFrom, i.periodTo]);
  }
  return out;
}

function localOrderKey(order: StoredOrder): boolean {
  if (order.viaPos === 'clover' || order.viaHub === 'screen' || order.viaHub === 'relay') return true;
  const ref = order.externalOrderId;
  const raw = order.raw as { source?: unknown; cloverOrderId?: unknown } | null;
  const cloverId = raw?.cloverOrderId ?? order.posOrderId;
  return Boolean(screenEntryStoreRef(ref) || (raw?.source === 'screen_entry' && ref.startsWith(SCREEN_ENTRY_PREFIX))
    || (typeof cloverId === 'string' && cloverId && ref === `clover-${cloverId}`)
    || (order.hubOrderId && ref === `${RELAY_ID_PREFIX}${order.hubOrderId}`));
}

/** Resolve each line before applying the report's kitchen, brand and date filters. */
function matchPayoutLines(lines: PayoutLine[], orders: StoredOrder[], stores: ChannelStore[], complete: boolean) {
  const key = (channel: ChannelKey, ref: string) => `${channel}|${ref}`;
  const storeAliases = new Map<string, Set<string>>();
  const uberMerchantStores = new Map<string, Set<string>>();
  const recordAliases = (channel: ChannelKey, storeId: string, refs: (string | null | undefined)[]) => {
    const canonical = refKey(storeId);
    if (!canonical || canonical.startsWith('clover:')) return;
    for (const ref of refs.map(refKey)) {
      if (!ref) continue;
      const alias = key(channel, ref);
      const matches = storeAliases.get(alias) ?? new Set<string>();
      matches.add(canonical);
      storeAliases.set(alias, matches);
    }
  };
  for (const store of stores) {
    const number = store.channel === 'doordash' ? store.meta?.platformStoreId : undefined;
    const direct = !store.channelStoreId.startsWith(RELAY_STORE_PREFIX);
    recordAliases(store.channel, store.channelStoreId, [direct ? store.channelStoreId : null, direct ? store.id : null,
      typeof number === 'string' || typeof number === 'number' ? String(number) : null]);
  }

  const references = lines.map((line) => {
    const refs = new Set([refKey(line.orderRef), refKey(line.orderRef2)].filter((ref) => ref !== null));
    return { line, keys: [...refs].map((ref) => key(line.channel, ref)), storeRef: refKey(line.storeRef) };
  });
  const wanted = new Set(references.flatMap(({ keys }) => keys));
  const fullOrders = new Map<string, StoredOrder[]>();
  const shortOrders = new Map<string, StoredOrder[]>();
  const indexOrder = (index: Map<string, StoredOrder[]>, ref: string, order: StoredOrder) => {
    const bucket = index.get(ref);
    if (bucket) bucket.push(order); else index.set(ref, [order]);
  };
  for (const order of orders) {
    if (order.status === 'new') continue;
    if (order.channel === 'uber_eats' && !localOrderKey(order)) {
      const raw = order.raw as { store?: { id?: unknown; merchant_store_id?: unknown } } | null;
      const canonical = refKey(order.channelStoreId);
      const merchantId = raw?.store?.merchant_store_id;
      if (canonical && typeof raw?.store?.id === 'string' && refKey(raw.store.id) === canonical && typeof merchantId === 'string') {
        const alias = refKey(merchantId);
        if (alias) {
          const group = uberMerchantStores.get(alias) ?? new Set<string>();
          group.add(canonical);
          uberMerchantStores.set(alias, group);
        }
      }
    }
    if (!order.channelStoreId.startsWith(RELAY_STORE_PREFIX)) recordAliases(order.channel, order.channelStoreId, [order.channelStoreId]);
    const full = refKey(order.externalOrderId);
    if (full && wanted.has(key(order.channel, full))) indexOrder(fullOrders, key(order.channel, full), order);
    const short = refKey(order.displayId);
    if (short && short !== full && wanted.has(key(order.channel, short))) {
      indexOrder(shortOrders, `${key(order.channel, short)}|${orderDay(order)}`, order);
    }
  }

  // A known canonical UUID constrains both full-workflow and short-code matches, even if
  // the catalog has not seen that UUID. A merchant ID can only corroborate an existing alias.
  function eligibleStores(line: PayoutLine, legacyRef: string | null): Set<string> | undefined {
    const external = refKey(line.uberExternalStoreId);
    const externalAliases = external ? uberMerchantStores.get(external) : undefined;
    if (!line.uberStoreUuid) {
      if (external) return externalAliases;
      return legacyRef ? storeAliases.get(key(line.channel, legacyRef)) : undefined;
    }
    if (externalAliases && (externalAliases.size !== 1 || !externalAliases.has(line.uberStoreUuid))) return new Set();
    return new Set([line.uberStoreUuid]);
  }
  // Some providers reuse a visible order reference across storefronts. Compare all statement rows before
  // accepting a full order ID, including rows with store identifiers not in the Food Hub catalog yet.
  const scopedRows = references.map(row => ({ ...row, aliases: eligibleStores(row.line, row.storeRef) }));
  const storesByFullRef = new Map<string, Set<string>>();
  for (const { line, keys, storeRef, aliases } of scopedRows) {
    const confirmed = aliases?.size === 1 ? aliases.values().next().value : null;
    let source = storeRef ? `listed:${storeRef}` : null;
    if (confirmed) source = `mapped:${confirmed}`;
    else if (line.uberStoreUuid) source = `uuid:${line.uberStoreUuid}`;
    else if (line.uberExternalStoreId) source = `merchant:${refKey(line.uberExternalStoreId)}`;
    if (!source) continue;
    for (const ref of keys) {
      if (!fullOrders.has(ref)) continue;
      const group = storesByFullRef.get(ref) ?? new Set<string>();
      group.add(source);
      storesByFullRef.set(ref, group);
    }
  }

  const assigned = new Map<string, PayoutLine[]>();
  const known = new Set<string>();
  const held = new Set<string>();
  const attach = (order: StoredOrder, line: PayoutLine) => {
    const existing = assigned.get(order.id);
    if (existing) existing.push(line); else assigned.set(order.id, [line]);
  };
  const hold = (candidates: Iterable<StoredOrder>) => {
    for (const order of candidates) held.add(order.id);
  };
  const fullLines = new Map<string, string[]>();
  const unresolved: typeof scopedRows = [];
  for (const row of scopedRows) {
    const { line, keys, storeRef, aliases } = row;
    const full = new Set(keys.flatMap((ref) => fullOrders.get(ref) ?? []));
    if (!full.size) { unresolved.push(row); continue; }
    if (!complete && keys.length > 1) {
      hold(full);
      unresolved.push(row);
      continue;
    }
    // Local keys carry register, relay or manually entered references. Only an independent full partner ID can take priority.
    const platformOrders = [...full].filter((order) => !localOrderKey(order));
    if (platformOrders.length !== 1) { hold(full); continue; }
    const [order] = platformOrders;
    const canonical = refKey(order.channelStoreId);
    const storeMatches = !!canonical && aliases?.size === 1 && aliases.has(canonical);
    const assertedStores = storesByFullRef.get(key(order.channel, refKey(order.externalOrderId)!));
    const sharedReference = !!assertedStores && assertedStores.size > 1;
    const wrongStore = aliases && (!canonical || !aliases.has(canonical) || (line.uberExternalStoreId && aliases.size !== 1));
    if (wrongStore || (sharedReference && !storeMatches)) {
      if (!assertedStores?.has(`mapped:${canonical}`)) hold(platformOrders);
      continue;
    }
    attach(order, line);
    known.add(line.id);
    // A workflow can identify an order for accounting while the merchant's store label remains unverified.
    // Closing a store-specific investigation also requires corroborating its store evidence and business day.
    const storeConfirmed = (!storeRef && !line.uberExternalStoreId && !line.uberStoreUuid)
      || storeMatches;
    if (storeConfirmed && (!line.orderDate || line.orderDate === orderDay(order))) {
      const confirmed = fullLines.get(order.id);
      if (confirmed) confirmed.push(line.id); else fullLines.set(order.id, [line.id]);
    }
  }

  const paidByFull = new Set(assigned.keys());
  for (const { line, keys, storeRef, aliases } of unresolved) {
    const day = line.orderDate ? Date.parse(`${line.orderDate.slice(0, 10)}T00:00:00Z`) : NaN;
    if (!Number.isFinite(day)) continue;
    const days = [day - DAY, day, day + DAY].map((at) => new Date(at).toISOString().slice(0, 10));
    const possible = new Set<StoredOrder>();
    const candidates = new Set<StoredOrder>();
    for (const ref of keys) for (const date of days) for (const order of shortOrders.get(`${ref}|${date}`) ?? []) {
      const canonical = refKey(order.channelStoreId);
      if (aliases && (!canonical || !aliases.has(canonical))) continue;
      possible.add(order);
      if (aliases || !storeRef || (!line.uberExternalStoreId && refKey(order.brandName) === storeRef)) candidates.add(order);
    }
    if (!complete || candidates.size !== 1 || (aliases && aliases.size !== 1)) { hold(candidates.size ? candidates : possible); continue; }
    const [order] = candidates;
    // The title on a Clover mirror or screen entry needs a known storefront to support a short match.
    if (!aliases && localOrderKey(order)) { hold(candidates); continue; }
    // A short match may add a distinct adjustment to a paid order when its storefront is explicit.
    const adjustment = line.kind === 'refund' || line.kind === 'adjustment' || line.kind === 'error_charge';
    if (paidByFull.has(order.id) && !(aliases && adjustment)) { hold(candidates); continue; }
    attach(order, line);
    known.add(line.id);
  }
  return { assigned, known, held, paidByFull, fullLines };
}

export async function reconcile(q: { from: string; to: string; channels?: ChannelKey[]; locationCodes?: string[]; brands?: string[]; now?: number }): Promise<ReconResult> {
  const repo = getRepo();
  const now = q.now ?? Date.now();
  const fromMs = Date.parse(q.from); const toMs = Date.parse(q.to);
  const [fees, orders, wide, lineDocs, imports, stores, caseDocs] = await Promise.all([
    getFees(),
    repo.listOrders({ since: q.from, until: q.to, limit: 50_000, locationCodes: q.locationCodes, excludeCloverOperatorTests: true }),
    repo.listOrders({
      since: new Date(fromMs - 60 * DAY).toISOString(), until: new Date(toMs + 30 * DAY).toISOString(),
      limit: WIDE_ORDER_LIMIT, excludeCloverOperatorTests: true,
    }),
    Promise.all([
      repo.listDocs<PayoutLine>(COL.lines, { since: new Date(fromMs - 60 * DAY).toISOString(), until: new Date(toMs + 120 * DAY).toISOString() }),
      // Before the sentinel was recognized, the sort key used the undated order's year 0000.
      repo.listDocs<PayoutLine>(COL.lines, { until: '0001-01-01T00:00:00.000Z' }),
    ]).then(([recent, historic]) => [...recent, ...historic].map(normalizeArchivedLine)),
    listImports(),
    repo.listStores(),
    repo.listDocs<ReconCase>(COL.cases, {}),
  ]);
  const cover = coverage(imports);
  const uberSources = new Map(imports.filter(i => i.data.channel === 'uber_eats').map(i => [i.id, i.data.fileName]));
  const caseStatus = new Map(caseDocs.map((d) => [d.id, d.data.status]));
  const inScope = (ch: ChannelKey) => !q.channels?.length || q.channels.includes(ch);
  const lines = lineDocs.map((d) => d.data).filter((l) => inScope(l.channel));
  const storeIdOf = new Map(stores.map((s) => [`${s.channel}|${s.channelStoreId}`, s.id]));

  const eligible = new Map(wide.map((order) => [order.id, order]));
  for (const order of orders) if (!eligible.has(order.id)) eligible.set(order.id, order);
  // A capped read cannot establish uniqueness for short codes or a line carrying competing full references.
  const { assigned, known, held, paidByFull, fullLines } = matchPayoutLines(lines, [...eligible.values()], stores, wide.length < WIDE_ORDER_LIMIT);
  const scope = orders.filter((x) => inScope(x.channel) && x.status !== 'new' && (!q.brands?.length || !!x.brandName && q.brands.includes(x.brandName)));
  // Statement-only lines have no reliable brand/location assignment. Never count another restaurant's fees in a narrowed order view.
  const restaurantScoped = !!(q.brands?.length || q.locationCodes?.length);
  const covered = (ch: ChannelKey, date: string) => (cover[ch] ?? []).some(([a, b]) => date >= a && date <= b);

  const rows: OrderRecon[] = [];
  for (const o of scope) {
    const storeId = storeIdOf.get(`${o.channel}|${o.channelStoreId}`) ?? null;
    const plan = planFor(fees, o.channel, storeId);
    const exp = expectedPayout(o, plan);
    const ls = assigned.get(o.id) ?? [];
    const date = orderDay(o);
    const actual = ls.length ? r2(ls.reduce((s, l) => s + l.net, 0)) : null;
    const refunds = r2(ls.filter((l) => l.kind === 'refund').reduce((s, l) => s + Math.min(0, l.net), 0));
    const errorCharges = r2(ls.reduce((s, l) => s + (l.kind === 'error_charge' ? Math.min(0, l.net) : 0), 0));
    const adjustments = r2(ls.reduce((s, l) => s + l.adjustments, 0));
    // Promotions the restaurant funded ("Promotions on items", "discounts funded by you") are already taken out of the statement
    // net and were agreed to: the platform owes expected + promotions, so a difference they explain is not money to recover.
    const promotions = r2(ls.reduce((s, l) => s + Math.min(0, l.promotions), 0));
    const diff = actual === null ? null : r2(actual - (exp.net + promotionsBeyondOrder(promotions, o.discount)));
    let status: ReconStatus;
    const receiptUncertain = actual === null ? o.status !== 'cancelled' : diff! < -fees.tolerance;
    if (held.has(o.id) && receiptUncertain) status = 'review';
    else if (actual === null) {
      if (o.status === 'cancelled') status = 'cancelled';
      else if (now - Date.parse(o.createdAt) < plan.payoutLagDays * DAY) status = 'pending';
      else status = covered(o.channel, date) ? 'missing' : 'not_covered';
    } else if (Math.abs(diff!) <= fees.tolerance) status = o.status === 'cancelled' && actual === 0 ? 'cancelled' : 'matched';
    else if (refunds < 0 && diff! < 0) status = 'refunded';
    else if ((errorCharges < 0 || adjustments < 0) && diff! < 0) status = 'error_charge';
    else status = diff! < 0 ? 'short_paid' : 'over_paid';
    rows.push({
      orderId: o.id, channel: o.channel, ref: o.externalOrderId, displayId: o.displayId || o.externalOrderId.slice(0, 8), brandName: o.brandName ?? null, locationCode: o.locationCode ?? null, storeId,
      date: o.createdAt, fulfillment: o.fulfillment, orderStatus: o.status, total: o.total, expected: exp, actual, diff, status, lines: ls.length, fullReferenceMatched: paidByFull.has(o.id), fullReferenceLineIds: fullLines.get(o.id),
      payoutDate: ls.map((l) => l.payoutDate).filter(Boolean).sort().pop() ?? null, refunds, errorCharges, adjustments, promotions, planConfirmed: fees.confirmed[o.channel],
      caseStatus: caseStatus.get(`${o.channel}:${o.externalOrderId}`) ?? null,
    });
  }

  // A match outside the displayed range stays known. Conflicting or ambiguous evidence stays unmatched.
  const fromD = localDate(fromMs); const toD = localDate(toMs - 1);
  const inRange = (l: PayoutLine) => { const d = (l.orderDate ?? l.payoutDate)?.slice(0, 10); return Boolean(d && d >= fromD && d <= toD); };
  const unmatched: UnmatchedLine[] = []; const other: UnmatchedLine[] = [];
  for (const l of lines) {
    if (restaurantScoped || known.has(l.id) || !inRange(l)) continue;
    const primary = refKey(l.orderRef);
    const alternate = refKey(l.orderRef2);
    const view: UnmatchedLine = { id: l.id, channel: l.channel, ref: primary ? l.orderRef : alternate ? l.orderRef2 : null,
      alternateRef: primary && alternate && primary !== alternate ? l.orderRef2 : null, storeRef: refKey(l.storeRef) ? l.storeRef : null,
      ...(l.uberStoreUuid && { storeUuid: l.uberStoreUuid }),
      kind: l.kind, description: l.description, orderDate: l.orderDate, payoutDate: l.payoutDate, net: l.net };
    if (view.ref && (l.kind === 'order' || l.kind === 'refund' || l.kind === 'adjustment' || l.kind === 'error_charge')) {
      if (l.uberDescriptionImportId && !uberSources.has(l.uberDescriptionImportId)) view.description = '';
      if (l.uberReportObservations?.length) {
        // Historical deduplication may enrich a storeless payout with a later store. Show an observation only
        // under the storefront that its own source identified, even if its economic line gained a stronger match.
        const memberships = new Set(lineImportIds(l));
        const active = l.uberReportObservations.flatMap(o => {
          const fileName = uberSources.get(o.importId);
          const sameStore = o.sourceStoreUuid ? o.sourceStoreUuid === l.uberStoreUuid
            : !l.uberStoreUuid && statementStoreRef(o.sourceStoreRef) === statementStoreRef(l.storeRef);
          return fileName !== undefined && memberships.has(o.importId) && sameStore ? [{ ...o, fileName }] : [];
        });
        const observations = active.filter(o => o.orderStatus || o.orderAcceptTime).map(({ importId, row, fileName, orderStatus, orderAcceptTime }) => (
          { importId, row, fileName, orderStatus, orderAcceptTime }
        ));
        if (observations.length) view.uberReportObservations = observations;
        // The legacy description includes the first import's status. That status can outlive its source.
        const notes = active.filter(o => o.paymentDescription);
        const distinct = new Set(notes.map(o => o.paymentDescription));
        view.description = distinct.size <= 1 ? notes[0]?.paymentDescription || ''
          : notes.map(o => `${o.fileName} [${o.row}] — ${o.paymentDescription}`).join(' · ');
      }
      unmatched.push(view);
    }
    else other.push(view);
  }

  const channels: ChannelSummary[] = (Object.keys(CHANNEL_LABELS) as ChannelKey[]).filter(inScope).map((ch) => {
    const rs = rows.filter((r) => r.channel === ch);
    const counts = Object.fromEntries((Object.keys(STATUS_LABEL) as ReconStatus[]).map((s) => [s, rs.filter((r) => r.status === s).length])) as Record<ReconStatus, number>;
    const paid = r2(rs.reduce((s, r) => s + (r.actual ?? 0), 0));
    // What the platform owed for the paid orders, exactly as each order's diff counts it (actual − diff): a restaurant-funded
    // promotion the order already carries is in expected.net once, never subtracted a second time here.
    const expected = r2(rs.reduce((s, r) => s + (r.actual !== null && r.diff !== null ? r.actual - r.diff : 0), 0));
    return {
      channel: ch, label: CHANNEL_LABELS[ch], orders: rs.length, sales: r2(rs.reduce((s, r) => s + r.total, 0)), expected, paid, diff: r2(paid - expected),
      // Money still to chase: problems the owner has not already recovered, written off or ignored.
      missingMoney: r2(rs.reduce((s, r) => s + (r.caseStatus && OWNER_CLOSED.includes(r.caseStatus) ? 0 : missingAmount(r)), 0)), counts,
      otherCharges: r2(other.filter((l) => l.channel === ch).reduce((s, l) => s + l.net, 0)),
      unknownOrders: unmatched.filter((l) => l.channel === ch).length,
      coveredUntil: (cover[ch] ?? []).map(([, b]) => b).sort().pop() ?? null,
      planConfirmed: fees.confirmed[ch],
    };
  });
  return {
    allRestaurants: !restaurantScoped, range: { from: q.from, to: q.to }, generatedAt: nowIso(), orders: rows, unmatched, other, channels,
    totals: {
      orders: rows.length, expected: r2(channels.reduce((s, c) => s + c.expected, 0)), paid: r2(channels.reduce((s, c) => s + c.paid, 0)), diff: r2(channels.reduce((s, c) => s + c.diff, 0)),
      missingMoney: r2(channels.reduce((s, c) => s + c.missingMoney, 0)), unknownOrders: unmatched.length, otherCharges: r2(other.reduce((s, l) => s + l.net, 0)),
    },
    imports: Object.entries(cover).filter(([ch]) => inScope(ch as ChannelKey)).reduce((s, [, v]) => s + v.length, 0),
  };
}

/** Money the restaurant should chase for one order (always ≥ 0). */
/**
 * The part of a statement's promotions (≤ 0) that the order does not already carry. expectedPayout already takes the
 * order's own restaurant-funded discount off the sales, so the same promotion listed again on the statement must not
 * be counted twice (a correct payout would look "over paid" by the promotion). Only what the statement shows beyond
 * the order's discount is added back.
 */
export function promotionsBeyondOrder(statementPromotions: number, orderDiscount: number | null | undefined): number {
  const promo = Math.min(0, Number(statementPromotions) || 0);
  const own = Math.max(0, Number(orderDiscount) || 0);
  return r2(Math.min(0, promo + own));
}

export function missingAmount(r: Pick<OrderRecon, 'status' | 'diff' | 'expected'>): number {
  if (r.status === 'missing') return r2(r.expected.net);
  if (['short_paid', 'error_charge', 'refunded'].includes(r.status) && r.diff !== null && r.diff < 0) return r2(-r.diff);
  return 0;
}

// ---------------------------------------------------------------- dispute cases

export type CaseStatus = 'open' | 'disputed' | 'recovered' | 'written_off' | 'resolved' | 'ignored';
export type CaseType = 'short_paid' | 'missing' | 'error_charge' | 'refunded' | 'unknown_order' | 'deposit_gap';

export interface ReconCase {
  id: string;
  type: CaseType;
  channel: ChannelKey;
  ref: string;
  orderId: string | null;
  brandName: string | null;
  locationCode: string | null;
  orderDate: string | null;
  amount: number;
  status: CaseStatus;
  /** Indexed finance evidence; a statement store is not an assigned kitchen. */
  statementLineId?: string;
  /** A legacy investigation whose operator history could not be tied to one movement. */
  legacyUnassigned?: true;
  storeRef?: string | null;
  storeUuid?: string | null;
  alternateRef?: string | null;
  platformCaseId?: string;
  recoveredAmount?: number;
  notes: Array<{ at: string; by: string; text: string }>;
  openedAt: string;
  updatedAt: string;
  autoClosed?: boolean;
}

/** Case types that are money the platform owes you (an unknown order is a data gap, not a loss). */
export const RECOVERABLE: CaseType[] = ['short_paid', 'missing', 'error_charge', 'refunded'];
const OWNER_CLOSED: CaseStatus[] = ['recovered', 'written_off', 'ignored'];

export const CASE_LABEL: Record<CaseType, string> = {
  short_paid: 'Paid less than expected', missing: 'Order missing from payout', error_charge: 'Error charge', refunded: 'Refund / chargeback',
  unknown_order: 'Unmatched statement entry', deposit_gap: 'Bank deposit differs from statement',
};

const MIN_CASE = 1; // $ — smaller differences are rounding / small fees, not worth a dispute

type CaseSource = { statementLineId: string } & Pick<ReconCase, 'storeRef' | 'storeUuid' | 'alternateRef'>;
function caseSource(line: UnmatchedLine): CaseSource {
  return { statementLineId: line.id, storeRef: line.storeRef ?? null, storeUuid: line.storeUuid ?? null, alternateRef: line.alternateRef ?? null };
}

/** Legacy cases used a shared short reference. Bind their existing URL and notes only to one corroborated archive row. */
async function legacyCaseSources(legacy: ReconCase[]): Promise<Map<string, CaseSource>> {
  const sources = new Map<string, CaseSource>();
  if (!legacy.length) return sources;
  const key = (channel: ChannelKey, ref: string | null) => `${channel}|${ref}`;
  const references = new Set(legacy.map(c => key(c.channel, refKey(c.ref))));
  const archiveLimit = 100_000;
  // Store-ID/workflow repairs can move the old short reference into the secondary column. The document index
  // only covers the primary reference. An incomplete archive cannot establish uniqueness.
  const archive = await getRepo().listDocs<PayoutLine>(COL.lines, { limit: archiveLimit });
  if (archive.length >= archiveLimit) return sources;
  const candidates = new Map<string, PayoutLine | null>();
  for (const { data: line } of archive) {
    for (const ref of new Set([refKey(line.orderRef), refKey(line.orderRef2)])) {
      if (!ref) continue;
      const id = key(line.channel, ref);
      if (!references.has(id)) continue;
      candidates.set(id, candidates.has(id) ? null : line);
    }
  }
  const attached = new Map<string, string>();
  for (const c of legacy) {
    const line = candidates.get(key(c.channel, refKey(c.ref)));
    if (!line || line.orderDate !== c.orderDate || r2(Math.abs(line.net)) !== c.amount) continue;
    const previous = attached.get(line.id);
    if (previous) { sources.delete(previous); continue; }
    attached.set(line.id, c.id);
    const alternate = refKey(line.orderRef2);
    sources.set(c.id, { statementLineId: line.id, storeRef: statementStoreRef(line.storeRef) || null,
      storeUuid: line.uberStoreUuid ?? null, alternateRef: alternate && refKey(line.orderRef) && alternate !== refKey(line.orderRef) ? line.orderRef2 : null });
  }
  return sources;
}

/** Concurrent imports may see different generations of the archive. Store the decision on the historic case
 * before opening anything under the per-line key, so all workers use the same case for the movement. */
async function preserveLegacyCase(previous: ReconCase, source: CaseSource | undefined): Promise<ReconCase> {
  const repo = getRepo();
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await repo.getDocSnapshot<ReconCase>(COL.cases, previous.id);
    if (!snapshot) break;
    const current = snapshot.doc.data;
    if (current.statementLineId || current.legacyUnassigned) return current;
    if (current.ref !== previous.ref || current.channel !== previous.channel || current.amount !== previous.amount || current.orderDate !== previous.orderDate) break;
    const data: ReconCase = source ? { ...current, ...source } : { ...current, legacyUnassigned: true };
    if (await repo.replaceDocIfVersion(COL.cases, { ...snapshot.doc, data }, snapshot.version)) return data;
  }
  throw new Error('A historical dispute changed during reconciliation. Refresh the reconciliation to retry.');
}

async function writeCaseBatches(cases: ReconCase[], write: (c: ReconCase) => Promise<void>) {
  for (let start = 0; start < cases.length; start += 16) {
    await Promise.all(cases.slice(start, start + 16).map(write));
  }
}

/** Opens cases for new problems and closes the ones a later statement fixed. Owner decisions are never overwritten. */
export async function syncCases(result: ReconResult, actor: Actor = { username: 'system', name: 'TAKATAK automation', source: 'automation' }): Promise<{ opened: number; closed: number }> {
  const repo = getRepo();
  const existing = new Map((await repo.listDocs<ReconCase>(COL.cases, {})).map((d) => [d.id, d.data]));
  const now = nowIso();
  const rangeFrom = localDate(Date.parse(result.range.from)); const rangeTo = localDate(Date.parse(result.range.to) - 1);
  const channels = new Set(result.channels.map(c => c.channel));
  const inRange = (date: string) => date >= rangeFrom && date <= rangeTo;
  const unknown = [...existing.values()].filter(c => c.type === 'unknown_order');
  const byLine = new Map<string, string>();
  for (const c of unknown) if (c.statementLineId) byLine.set(c.statementLineId, c.id);
  const legacy = result.allRestaurants ? unknown.filter(c => !c.statementLineId && !c.legacyUnassigned && refKey(c.ref) && channels.has(c.channel)
    && (!c.orderDate || inRange(c.orderDate))) : [];
  const migrations = await legacyCaseSources(legacy);
  const mentioned = new Set<string>();
  for (const line of result.unmatched) for (const ref of [line.ref, line.alternateRef]) {
    if (refKey(ref)) mentioned.add(`${line.channel}|${refKey(ref)}`);
  }
  await writeCaseBatches(legacy, async c => {
    const candidate = migrations.get(c.id);
    // Preserve ambiguous old notes separately only when a current row might otherwise inherit them.
    if (!candidate && !mentioned.has(`${c.channel}|${refKey(c.ref)}`)) return;
    const source = candidate && !byLine.has(candidate.statementLineId) ? candidate : undefined;
    const current = await preserveLegacyCase(c, source);
    existing.set(current.id, current);
    if (current.statementLineId) byLine.set(current.statementLineId, current.id);
  });
  const want = new Map<string, Omit<ReconCase, 'status' | 'notes' | 'openedAt' | 'updatedAt'>>();
  for (const r of result.orders) {
    const amount = missingAmount(r);
    if (amount < MIN_CASE) continue;
    const type: CaseType = r.status === 'missing' ? 'missing' : r.status === 'error_charge' ? 'error_charge' : r.status === 'refunded' ? 'refunded' : 'short_paid';
    const id = `${r.channel}:${r.ref}`;
    want.set(id, { id, type, channel: r.channel, ref: r.displayId, orderId: r.orderId, brandName: r.brandName, locationCode: r.locationCode, orderDate: localDate(Date.parse(r.date)), amount });
  }
  for (const l of result.unmatched) {
    if (!result.allRestaurants || !l.ref || Math.abs(l.net) < MIN_CASE) continue;
    const id = byLine.get(l.id) ?? `statement:${l.channel}:${l.id}`;
    want.set(id, { id, ...caseSource(l), type: 'unknown_order', channel: l.channel, ref: String(l.ref), orderId: null, brandName: null, locationCode: null, orderDate: l.orderDate, amount: r2(Math.abs(l.net)) });
  }
  const writes = new Map<string, ReconCase>();
  const stage = (c: ReconCase) => writes.set(c.id, c);
  for (const [id, w] of want) {
    const cur = existing.get(id);
    if (!cur) {
      stage({ ...w, status: 'open', notes: [{ at: now, by: actor.name, text: `Opened automatically: ${CASE_LABEL[w.type]} (${w.amount.toFixed(2)} $)` }], openedAt: now, updatedAt: now });
    } else if (cur.status === 'resolved' && cur.autoClosed) {
      // Closed by itself earlier and the problem is back (a corrected statement, a removed import re-imported…): reopen it, never a second case.
      stage({ ...cur, ...w, status: 'open', autoClosed: false, updatedAt: now, notes: [...cur.notes, { at: now, by: actor.name, text: `Reopened: detected again (${CASE_LABEL[w.type]}, ${w.amount.toFixed(2)} $)` }] });
    } else if ((cur.status === 'open' || cur.status === 'disputed') && (cur.amount !== w.amount || cur.type !== w.type)) {
      stage({ ...cur, ...w, status: cur.status, updatedAt: now, notes: [...cur.notes, { at: now, by: actor.name, text: `Amount now ${w.amount.toFixed(2)} $ (${CASE_LABEL[w.type]})` }] });
    } else if (w.statementLineId && (cur.ref !== w.ref || cur.alternateRef !== w.alternateRef || cur.storeRef !== w.storeRef || cur.storeUuid !== w.storeUuid)) {
      // Reimport may enrich the statement evidence after an operator has already settled the case.
      stage({ ...cur, ref: w.ref, alternateRef: w.alternateRef, storeRef: w.storeRef, storeUuid: w.storeUuid, statementLineId: w.statementLineId, updatedAt: now });
    }
  }
  // Problems that disappeared because a later statement pays the order → resolved automatically. Never because the order
  // lost its statement (import removed → "no statement" / "not due yet"): the case stays open until a payout really fixes it.
  const orderRows = new Map(result.orders.map((r) => [`${r.channel}:${r.ref}`, r]));
  const paidLines = new Set(result.orders.filter(r => r.status !== 'review').flatMap(r => r.fullReferenceLineIds ?? []));
  const paidNow = (cur: ReconCase) => {
    if (cur.type === 'unknown_order') return !!cur.statementLineId && paidLines.has(cur.statementLineId);
    const r = orderRows.get(cur.id);
    return !!r && r.status !== 'review' && (r.status === 'cancelled' || r.actual !== null);
  };
  for (const [id, stored] of existing) {
    const cur = writes.get(id) ?? stored;
    if (!channels.has(cur.channel) || (cur.type === 'unknown_order' && !result.allRestaurants)) continue;
    if (want.has(id) || !(cur.status === 'open' || cur.status === 'disputed') || cur.type === 'deposit_gap') continue;
    // An unmatched entry opened for a placeholder reference ("doordash:unknown:NULL", a tablet fee or an equipment
    // rebate read as an order before placeholders were ignored): not an order, so it is closed whatever the range.
    if (cur.type === 'unknown_order' && refKey(cur.ref) === null) {
      stage({ ...cur, status: 'resolved', autoClosed: true, updatedAt: now, notes: [...cur.notes, { at: now, by: actor.name, text: 'Closed automatically: this statement row is a fee or a rebate, not an order.' }] });
      continue;
    }
    if ((!cur.orderDate && cur.type !== 'unknown_order') || (cur.orderDate && !inRange(cur.orderDate)) || !paidNow(cur)) continue;
    stage({ ...cur, status: 'resolved', autoClosed: true, updatedAt: now, notes: [...cur.notes, { at: now, by: actor.name, text: 'Closed automatically: the latest statements now pay this order.' }] });
  }
  let opened = 0; let closed = 0;
  await writeCaseBatches([...writes.values()], async c => {
    const id = c.id;
    const doc = { id, key: c.channel, at: c.openedAt, data: c };
    const previous = existing.get(id);
    if (!previous) {
      if (await repo.insertDocIfNew(COL.cases, doc)) opened++;
      return;
    }
    // A concurrent operator may have added a note, disputed or settled the case since the reconciliation read.
    const snapshot = await repo.getDocSnapshot<ReconCase>(COL.cases, id);
    if (!snapshot || !isDeepStrictEqual(previous, snapshot.doc.data) || !await repo.replaceDocIfVersion(COL.cases, doc, snapshot.version)) return;
    if (c.status === 'open' && previous.status === 'resolved') opened++;
    if (c.status === 'resolved' && previous.status !== 'resolved') closed++;
  });
  if (opened || closed) {
    await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'recon_cases', status: 'info', summary: `Reconciliation: ${opened} new case(s) to check, ${closed} closed by later payouts` });
  }
  return { opened, closed };
}

export async function listCases(filter: { status?: CaseStatus[]; channels?: ChannelKey[]; locationCodes?: string[]; brands?: string[] } = {}): Promise<ReconCase[]> {
  const all = (await getRepo().listDocs<ReconCase>(COL.cases, {})).map((d) => d.data);
  return all.filter((c) => (!filter.status?.length || filter.status.includes(c.status)) && (!filter.channels?.length || filter.channels.includes(c.channel))
    && (!filter.locationCodes?.length || !!c.locationCode && filter.locationCodes.includes(c.locationCode))
    && (!filter.brands?.length || !!c.brandName && filter.brands.includes(c.brandName)))
    .sort((a, b) => (a.status === b.status ? b.amount - a.amount : ['open', 'disputed'].indexOf(a.status) === -1 ? 1 : -1));
}

export async function updateCase(id: string, patch: { status?: CaseStatus; note?: string; platformCaseId?: string; recoveredAmount?: number }, actor: Actor): Promise<ReconCase | null> {
  const repo = getRepo();
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await repo.getDocSnapshot<ReconCase>(COL.cases, id);
    if (!snapshot) return null;
    const now = nowIso();
    const c = snapshot.doc.data;
    const text = [
      patch.status && patch.status !== c.status ? `Status: ${c.status} → ${patch.status}` : '',
      patch.platformCaseId ? `Platform case #${patch.platformCaseId}` : '',
      patch.recoveredAmount !== undefined ? `Recovered ${Number(patch.recoveredAmount).toFixed(2)} $` : '',
      patch.note?.trim() ?? '',
    ].filter(Boolean).join(' · ');
    const next: ReconCase = {
      ...c,
      status: patch.status ?? c.status,
      ...(patch.status && { autoClosed: false }),
      platformCaseId: patch.platformCaseId ?? c.platformCaseId,
      recoveredAmount: patch.recoveredAmount !== undefined ? r2(Number(patch.recoveredAmount)) : c.recoveredAmount,
      updatedAt: now,
      notes: text ? [...c.notes, { at: now, by: actor.name, text }] : c.notes,
    };
    if (!await repo.replaceDocIfVersion(COL.cases, { id, key: c.channel, at: c.openedAt, data: next }, snapshot.version)) continue;
    await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'recon_case_update', status: 'success', channel: c.channel, summary: `${CASE_LABEL[c.type]} ${CHANNEL_LABELS[c.channel]} #${c.ref}: ${text || 'updated'}` });
    return next;
  }
  throw new Error('The case was changed at the same time. Reload it before saving your changes.');
}

// ---------------------------------------------------------------- payouts & deposits

export interface PayoutBatch {
  key: string;
  channel: ChannelKey;
  payoutRef: string | null;
  payoutDate: string | null;
  lines: number;
  orders: number;
  sales: number;
  tax: number;
  commission: number;
  commissionTax: number;
  promotions: number;
  adjustments: number;
  otherFees: number;
  refunds: number;
  net: number;
  hasBreakdown: boolean;
  deposit: { amount: number; date: string; note?: string; by: string } | null;
  gap: number | null;
}

export async function payoutBatches(q: { from: string; to: string; channels?: ChannelKey[] }): Promise<PayoutBatch[]> {
  const repo = getRepo();
  const fromD = localDate(Date.parse(q.from)); const toD = localDate(Date.parse(q.to) - 1);
  const lines = (await repo.listDocs<PayoutLine>(COL.lines, {})).map((d) => normalizeArchivedLine(d).data)
    .filter((l) => (!q.channels?.length || q.channels.includes(l.channel)))
    .filter((l) => { const d = (l.payoutDate ?? l.orderDate ?? '').slice(0, 10); return d >= fromD && d <= toD; });
  const deposits = new Map((await repo.listDocs<PayoutBatch['deposit'] & { key: string }>(COL.deposits, {})).map((d) => [d.id, d.data]));
  const groups = new Map<string, PayoutLine[]>();
  for (const l of lines) {
    const key = `${l.channel}|${l.payoutRef || l.payoutDate?.slice(0, 10) || `week-${weekOf(l.orderDate)}`}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return [...groups.entries()].map(([key, ls]) => {
    const s = (f: keyof PayoutLine) => r2(ls.reduce((a, l) => a + (Number(l[f]) || 0), 0));
    const net = s('net');
    const dep = deposits.get(key) ?? null;
    return {
      key, channel: ls[0].channel, payoutRef: ls[0].payoutRef, payoutDate: ls.map((l) => l.payoutDate).filter(Boolean).sort().pop()?.slice(0, 10) ?? null,
      lines: ls.length, orders: new Set(ls.map((l) => l.orderRef ?? l.orderRef2).filter(Boolean)).size,
      sales: s('sales'), tax: s('tax'), commission: s('commission'), commissionTax: s('commissionTax'), promotions: s('promotions'), adjustments: s('adjustments'), otherFees: s('otherFees'),
      refunds: r2(ls.filter((l) => l.kind === 'refund').reduce((a, l) => a + Math.min(0, l.net), 0)),
      net, hasBreakdown: ls.every((l) => l.hasBreakdown),
      deposit: dep ? { amount: dep.amount, date: dep.date, note: dep.note, by: dep.by } : null,
      gap: dep ? r2(dep.amount - net) : null,
    };
  }).sort((a, b) => (b.payoutDate ?? '').localeCompare(a.payoutDate ?? ''));
}

function weekOf(d: string | null) {
  const t = Date.parse(d ?? '');
  if (!Number.isFinite(t)) return 'unknown';
  const day = new Date(t); const monday = new Date(t - ((day.getUTCDay() + 6) % 7) * DAY);
  return monday.toISOString().slice(0, 10);
}

export async function recordDeposit(key: string, deposit: { amount: number; date: string; note?: string }, actor: Actor) {
  const amount = r2(Number(deposit.amount));
  if (!Number.isFinite(amount)) throw new Error('Enter the amount that reached the bank.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deposit.date)) throw new Error('Enter the deposit date (YYYY-MM-DD).');
  await getRepo().putDocs(COL.deposits, [{ id: key, at: `${deposit.date}T12:00:00.000Z`, data: { key, amount, date: deposit.date, note: deposit.note?.slice(0, 200), by: actor.name } }]);
  const [channel] = key.split('|') as [ChannelKey];
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'deposit_recorded', status: 'success', channel, summary: `Bank deposit recorded for ${CHANNEL_LABELS[channel] ?? channel} payout ${key.split('|')[1]}: ${amount.toFixed(2)} $ on ${deposit.date}` });
  await syncDepositCase(key, amount, actor);
}

/** A bank deposit that differs from the statement by MIN_CASE or more is a case to check (closed by itself once it matches). */
async function syncDepositCase(key: string, amount: number, actor: Actor) {
  const repo = getRepo();
  const batch = (await payoutBatches({ from: new Date(0).toISOString(), to: new Date(Date.now() + 400 * DAY).toISOString() })).find((b) => b.key === key);
  if (!batch) return;
  const gap = r2(amount - batch.net);
  const [channel, ref] = key.split('|') as [ChannelKey, string];
  const id = `${channel}:deposit:${ref}`;
  const cur = (await repo.getDoc<ReconCase>(COL.cases, id))?.data;
  const now = nowIso();
  const active = !!cur && (cur.status === 'open' || cur.status === 'disputed');
  if (Math.abs(gap) >= MIN_CASE) {
    if (cur && OWNER_CLOSED.includes(cur.status)) return; // the owner's decision stands
    const text = `bank deposit ${amount.toFixed(2)} $ vs statement ${batch.net.toFixed(2)} $ (${gap > 0 ? '+' : ''}${gap.toFixed(2)} $)`;
    const base = { type: 'deposit_gap' as const, channel, ref, orderId: null, brandName: null, locationCode: null, orderDate: batch.payoutDate, amount: r2(Math.abs(gap)) };
    const next: ReconCase = cur
      ? { ...cur, ...base, status: active ? cur.status : 'open', autoClosed: false, updatedAt: now, notes: [...cur.notes, { at: now, by: actor.name, text: active ? `Deposit updated: ${text}` : `Reopened: ${text}` }] }
      : { id, ...base, status: 'open', notes: [{ at: now, by: actor.name, text: `Opened automatically: ${CASE_LABEL.deposit_gap} — ${text}` }], openedAt: now, updatedAt: now };
    await repo.putDocs(COL.cases, [{ id, key: channel, at: next.openedAt, data: next }]);
  } else if (cur && active) {
    await repo.putDocs(COL.cases, [{ id, key: channel, at: cur.openedAt, data: { ...cur, status: 'resolved', autoClosed: true, updatedAt: now, notes: [...cur.notes, { at: now, by: actor.name, text: 'Closed automatically: the deposit now matches the statement.' }] } }]);
  }
}

// ---------------------------------------------------------------- internal ledger

export interface JournalLine { account: string; debit: number; credit: number; memo?: string }
export interface JournalEntry {
  key: string;
  date: string | null;
  channel: ChannelKey;
  memo: string;
  lines: JournalLine[];
  debit: number;
  credit: number;
  balanced: boolean;
  /** approved_stale: the figures changed after the owner approved them (a later import touched this payout) — approve again. */
  status: 'draft' | 'approved' | 'approved_stale';
  approvedBy?: string;
  approvedAt?: string;
  warnings: string[];
}

/** What the owner approved: the figures at that moment, so a later change to the entry is visible. */
export interface LedgerApproval { by: string; at: string; debit?: number; credit?: number; lines?: number; hash?: string }

export function entryHash(lines: JournalLine[]): string {
  return crypto.createHash('sha1').update(lines.map((l) => `${l.account}|${l.debit.toFixed(2)}|${l.credit.toFixed(2)}`).join('\n')).digest('hex').slice(0, 16);
}

export const ACCOUNTS = {
  bank: '1010 Bank — platform deposits',
  clearing: '1150 Platform clearing (unclassified)',
  gstItc: '1310 GST input tax credits',
  qstItr: '1320 QST input tax refunds',
  gstPayable: '2310 GST payable',
  qstPayable: '2320 QST payable',
  sales: (ch: ChannelKey) => `4100 Delivery sales — ${CHANNEL_LABELS[ch]}`,
  otherIncome: '4900 Other platform income',
  commission: '5300 Platform commissions',
  promotions: '5310 Platform promotions & adjustments',
  refunds: '5320 Refunds & error charges',
  otherFees: '5390 Ads & other platform charges',
};

/**
 * One journal entry per payout (draft until the owner approves it — nothing is ever posted automatically):
 *   Dr Bank (net) · Dr Commissions · Dr GST ITC / QST ITR (tax on fees) · Dr Promotions/Adjustments · Dr Refunds · Dr Other charges
 *   Cr Delivery sales · Cr GST payable · Cr QST payable
 */
export function journalFor(b: PayoutBatch, approval?: LedgerApproval | null): JournalEntry {
  const L: JournalLine[] = [];
  const add = (account: string, amount: number, memo?: string) => {
    if (Math.abs(amount) < 0.005) return;
    L.push(amount > 0 ? { account, debit: r2(amount), credit: 0, memo } : { account, debit: 0, credit: r2(-amount), memo });
  };
  const warnings: string[] = [];
  if (b.hasBreakdown) {
    const { gst: gstOut, qst: qstOut } = split(b.tax);
    const { gst: gstIn, qst: qstIn } = split(b.commissionTax);
    add(ACCOUNTS.bank, b.net, b.payoutRef ? `Payout ${b.payoutRef}` : undefined);
    add(ACCOUNTS.commission, b.commission);
    add(ACCOUNTS.gstItc, gstIn);
    add(ACCOUNTS.qstItr, qstIn);
    add(ACCOUNTS.promotions, -(b.promotions + b.adjustments));
    add(ACCOUNTS.otherFees, -b.otherFees);
    add(ACCOUNTS.sales(b.channel), -b.sales);
    add(ACCOUNTS.gstPayable, -gstOut);
    add(ACCOUNTS.qstPayable, -qstOut);
    const debit = r2(L.reduce((s, l) => s + l.debit, 0)); const credit = r2(L.reduce((s, l) => s + l.credit, 0));
    const residual = r2(credit - debit);
    if (Math.abs(residual) >= 0.01) {
      // Whatever the statement does not break down (refunds, bag fees, tips…) lands here for review.
      add(residual > 0 ? ACCOUNTS.refunds : ACCOUNTS.otherIncome, residual, 'Not broken down by the statement — review');
      if (Math.abs(residual) >= 1) warnings.push(`${Math.abs(residual).toFixed(2)} $ is not broken down by the statement (refunds, bag fees…) — check before approving.`);
    }
  } else {
    add(ACCOUNTS.bank, b.net);
    add(ACCOUNTS.clearing, -b.net, 'Statement has only net amounts');
    warnings.push('This statement only has net amounts, so sales, fees and taxes cannot be split. Import the detailed report to split them.');
  }
  if (b.gap !== null && Math.abs(b.gap) >= 0.01) warnings.push(`Bank deposit differs from the statement by ${b.gap.toFixed(2)} $.`);
  const debit = r2(L.reduce((s, l) => s + l.debit, 0)); const credit = r2(L.reduce((s, l) => s + l.credit, 0));
  // An approval is the owner's review of specific figures: when a later import changes them, the entry needs a new review.
  const stale = !!approval?.hash && approval.hash !== entryHash(L);
  if (stale) warnings.push(`Changed since approval by ${approval!.by} on ${approval!.at.slice(0, 10)} (approved: ${(approval!.debit ?? 0).toFixed(2)} $ debit, ${approval!.lines ?? '?'} line(s)) — check and approve again.`);
  return {
    key: b.key, date: b.payoutDate, channel: b.channel, memo: `${CHANNEL_LABELS[b.channel]} payout ${b.payoutRef ?? b.payoutDate ?? ''} — ${b.lines} line(s)`.trim(),
    lines: L, debit, credit, balanced: Math.abs(debit - credit) < 0.01, status: approval ? (stale ? 'approved_stale' : 'approved') : 'draft', approvedBy: approval?.by, approvedAt: approval?.at, warnings,
  };
}
function split(total: number) { const gst = r2((total * 5) / 14.975); return { gst, qst: r2(total - gst) }; }

export async function ledger(q: { from: string; to: string; channels?: ChannelKey[] }): Promise<JournalEntry[]> {
  const batches = await payoutBatches(q);
  const approvals = new Map((await getRepo().listDocs<LedgerApproval>(COL.approvals, {})).map((d) => [d.id, d.data]));
  return batches.map((b) => journalFor(b, approvals.get(b.key)));
}

/** Records the owner's approval with a snapshot of the figures approved (nothing is posted anywhere). */
export async function approveEntry(entry: Pick<JournalEntry, 'key' | 'lines' | 'debit' | 'credit'>, actor: Actor): Promise<void> {
  const key = entry.key;
  const at = nowIso();
  const data: LedgerApproval = { by: actor.name, at, debit: entry.debit, credit: entry.credit, lines: entry.lines.length, hash: entryHash(entry.lines) };
  await getRepo().putDocs(COL.approvals, [{ id: key, at, data }]);
  const [channel] = key.split('|') as [ChannelKey];
  await logActivity({ actor: actor.name, source: actor.source, kind: 'settings', action: 'ledger_approved', status: 'success', channel, summary: `Ledger entry approved: ${CHANNEL_LABELS[channel] ?? channel} payout ${key.split('|')[1]}` });
}

export type { FeeConfig };
