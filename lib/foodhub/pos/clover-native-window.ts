import { getRepo } from '../repo';

const PAGE = 100;
const MAX_PAGES = 10;
const DAY = 24 * 3600_000;
const INITIAL_GAPS = 'clover_native_initial_gaps';
type Bounds = { since: number; until: number };
type Progress = Bounds & { offset: number; anchor?: string; initialSince?: number };

interface Scan {
  key: string;
  field: 'createdTime' | 'modifiedTime';
  start: number;
  end: number;
  read(query: URLSearchParams): Promise<{ elements?: unknown }>;
  visit(row: any): Promise<void>;
}

function newWindow(since: number, end: number, initialSince?: number): Progress {
  return { since, until: Math.min(end, since + DAY), offset: 0, initialSince };
}

/** Each feed owns its cursor. An interrupted page can be replayed because the sale is inserted by identity. */
export async function scanCloverNativeWindow(scan: Scan): Promise<void> {
  const repo = getRepo();
  const cursor = await repo.getKv<number>(scan.key);
  const progressKey = scan.key + ':window';
  let pending = await repo.getKv<Progress>(progressKey);
  if (cursor === null && !pending && scan.start < scan.end) {
    const initial = newWindow(scan.start, scan.end, scan.start);
    if (await repo.claimKv(progressKey, initial)) pending = initial;
    else {
      pending = await repo.getKv<Progress>(progressKey);
      if (!pending) throw new Error('Could not read the initial Clover scan window');
    }
  }
  // The later of two first workers can win the initial reservation and finish before the older
  // worker reads it. Persist the uncovered prefix separately so a restart still visits its rows.
  const initialSince = pending?.initialSince;
  if (initialSince !== undefined && scan.start < initialSince && scan.start < scan.end) {
    const until = Math.min(initialSince, scan.end);
    const id = scan.key + ':initial:' + scan.start + ':' + until;
    await repo.insertDocIfNew(INITIAL_GAPS, { id, key: scan.key, at: new Date(scan.start).toISOString(),
      data: { since: scan.start, until } });
  }
  const [gap] = await repo.listDocs<Bounds>(INITIAL_GAPS, { keys: [scan.key], limit: 1 });
  if (gap) {
    // Give a previously blocked prefix the same bounded, resumable pagination as the main feed.
    await scanRange({ ...scan, key: gap.id, start: gap.data.since, end: gap.data.until },
      await repo.getKv<number>(gap.id), await repo.getKv<Progress>(gap.id + ':window'));
    if ((await repo.getKv<number>(gap.id) ?? gap.data.since) < gap.data.until) return;
    await repo.deleteDocs(INITIAL_GAPS, [gap.id]);
  }
  await scanRange(scan, cursor, pending);
}

async function scanRange(scan: Scan, cursor: number | null, pending: Progress | null): Promise<void> {
  const repo = getRepo();
  const since = cursor ?? pending?.since ?? scan.start;
  if (!Number.isSafeInteger(since) || since < 0) throw new Error('Invalid Clover scan cursor');
  if (since >= scan.end) return;
  const progressKey = scan.key + ':window';
  let window = pending?.since === since && pending.until <= scan.end
    ? pending : newWindow(since, scan.end, pending?.initialSince);
  if (window !== pending) await repo.setKv(progressKey, window);
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = Math.max(0, window.offset - 1);
    const query = new URLSearchParams({ limit: String(PAGE), offset: String(offset), orderBy: scan.field + ' ASC' });
    query.append('filter', scan.field + '>=' + since);
    query.append('filter', scan.field + '<' + window.until);
    const rows = (await scan.read(query))?.elements;
    if (!Array.isArray(rows) || rows.length > PAGE) throw new Error('Incomplete Clover ' + scan.field + ' page');
    let previous = since;
    const ids = new Set<string>();
    for (const row of rows) {
      const time = row?.[scan.field];
      if (!Number.isSafeInteger(time) || time < previous || time >= window.until || typeof row.id !== 'string' || !row.id || ids.has(row.id)) {
        throw new Error('Invalid or unordered Clover ' + scan.field + ' page');
      }
      previous = time;
      ids.add(row.id);
    }
    if (window.offset && rows[0]?.id !== window.anchor) {
      // The preceding row moved. Offsets from the old page cannot establish coverage.
      window = { ...window, offset: 0, anchor: undefined };
      await repo.setKv(progressKey, window);
      continue;
    }
    let failure: unknown;
    for (const row of window.offset ? rows.slice(1) : rows) {
      try { await scan.visit(row); }
      catch (err) { failure ??= err; }
    }
    if (failure) throw failure;
    if (rows.length < PAGE) {
      await repo.advanceCursor(scan.key, cursor, window.until);
      return;
    }
    window = { ...window, offset: offset + rows.length, anchor: rows[rows.length - 1].id };
    await repo.setKv(progressKey, window);
  }
}
