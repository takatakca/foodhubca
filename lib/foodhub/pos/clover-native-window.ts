import { getRepo } from '../repo';

const PAGE = 100;
const MAX_PAGES = 10;
const DAY = 24 * 3600_000;
type Progress = { since: number; until: number; offset: number; anchor?: string };

interface Scan {
  key: string;
  field: 'createdTime' | 'modifiedTime';
  start: number;
  end: number;
  read(query: URLSearchParams): Promise<{ elements?: unknown }>;
  visit(row: any): Promise<void>;
}

/** Each feed owns its cursor. An interrupted page can be replayed because the sale is inserted by identity. */
export async function scanCloverNativeWindow(scan: Scan): Promise<void> {
  const repo = getRepo();
  const cursor = await repo.getKv<number>(scan.key);
  const progressKey = scan.key + ':window';
  let pending = await repo.getKv<Progress>(progressKey);
  if (cursor === null && !pending && scan.start < scan.end) {
    // Two first runs may begin seconds apart. The later worker must also cover the first one's lower bound.
    const initial = { since: scan.start, until: Math.min(scan.end, scan.start + DAY), offset: 0 };
    if (await repo.claimKv(progressKey, initial)) pending = initial;
    else {
      pending = await repo.getKv<Progress>(progressKey);
      if (!pending) throw new Error('Could not read the initial Clover scan window');
    }
  }
  const since = cursor ?? pending?.since ?? scan.start;
  if (!Number.isSafeInteger(since) || since < 0) throw new Error('Invalid Clover scan cursor');
  if (since >= scan.end) return;
  let window: Progress = pending?.since === since && pending.until <= scan.end
    ? pending : { since, until: Math.min(scan.end, since + DAY), offset: 0 };
  // Save the initial lower bound even if the first provider request fails or the server stops.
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
