import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createServiceClient, hasSupabaseEnv } from '../supabase/server';
import { uberNotificationIds } from './adapters/uber-notification';
import { nowIso } from './config';
import type { PendingPlatformEvents } from './courier';
import { skipHandoffEvent } from './skip-handoff';
import { isStoredCloverOperatorTest } from './pos/clover-test-markers';
import type { ActivityEntry, ActivityKind, ChannelKey, ChannelStore, FoodHubJob, FoodHubUser, MasterMenu, NormalizedOrder, OrderEvent, OrderStatus, OrderTimeline, StoredOrder } from './types';

export interface OrderFilter { limit?: number; posOrderId?: string; pendingCloverReceiptFor?: string; statuses?: OrderStatus[]; since?: string; until?: string; locationCodes?: string[]; excludeCloverOperatorTests?: boolean }
export interface ActivityFilter { limit?: number; since?: string; until?: string; kinds?: ActivityKind[]; locationCodes?: string[] }
/** Generic document store (payout lines, statement imports, reconciliation cases, ledger approvals…). */
export interface Doc<T = Record<string, unknown>> { id: string; key?: string | null; at?: string | null; data: T }
export interface DocSnapshot<T> { doc: Doc<T>; version: string }
export interface DocFilter { reference?: string; since?: string; until?: string; keys?: string[]; ids?: string[]; kinds?: string[]; statuses?: string[]; limit?: number }

type StoreSnapshot = Pick<ChannelStore, 'channel' | 'channelStoreId' | 'locationCode' | 'updatedAt' | 'meta' | 'cloverMerchantId'>
  & Partial<Pick<ChannelStore, 'brandName'>>;

type SkipOrderSeed = NormalizedOrder & { locationCode?: string };
export type SkipLifecycleInput =
  | { kind: 'backup'; order: SkipOrderSeed; message: string; detail: Record<string, unknown> }
  | { kind: 'cancel'; externalOrderId: string; order?: SkipOrderSeed; detail: Record<string, unknown> };

export interface SkipLifecycleResult {
  order: StoredOrder | null;
  isNew: boolean;
  outcome: 'conflicting_store' | 'ignored' | 'cancelled' | 'parked' | 'backed_up';
  transitioned?: true;
}

export interface StoreRemovalSnapshot { store: ChannelStore; version: string }
type InitialOrderState = Pick<StoredOrder, 'status' | 'posOrderId' | 'timeline'>;
type UserScopeSnapshot = Pick<FoodHubUser, 'id' | 'role' | 'locations'>;

export class UserScopeChangedError extends Error {
  constructor() { super('Team member scope changed.'); }
}

export interface FoodHubRepo {
  mode: 'supabase' | 'memory';
  applySkipLifecycle(input: SkipLifecycleInput): Promise<SkipLifecycleResult>;
  insertOrderIfNew(order: NormalizedOrder & { locationCode?: string; createdAt?: string }, initialState?: InitialOrderState): Promise<{ order: StoredOrder; isNew: boolean }>;
  getOrder(id: string): Promise<StoredOrder | null>;
  findOrder(channel: ChannelKey, externalOrderId: string): Promise<StoredOrder | null>;
  updateOrder(id: string, patch: Partial<StoredOrder>, onlyInStatuses?: OrderStatus[]): Promise<StoredOrder | null>;
  /**
   * Merges a timeline patch (plus optional top-level fields) into the order as stored NOW, so two writers
   * (courier webhook + operator click, auto-complete + cancel) do not overwrite each other's timeline fields.
   * Supabase: optimistic concurrency on updated_at with one retry; memory: read-merge-write.
   */
  patchOrder(id: string, timeline: OrderTimeline, extra?: Partial<StoredOrder>, guard?: (order: StoredOrder) => boolean): Promise<StoredOrder | null>;
  listOrders(filter?: OrderFilter): Promise<StoredOrder[]>;
  listDueCloverRetries(now: number, limit: number): Promise<StoredOrder[]>;
  /** A stable event id records the first receipt once across retries and processes: callers pass either the id
   * alone (Skip lifecycle) or a receipt { id, at } (native Clover receipts); both dedupe on the same id. */
  addEvent(orderId: string, type: string, detail?: Record<string, unknown>, eventId?: string | { id: string; at?: string }): Promise<void>;
  listEvents(orderId: string): Promise<OrderEvent[]>;
  /** First signed (or legacy signed) Skip fallback receipt from this order's history. */
  findReportedSkipBackup(order: StoredOrder): Promise<OrderEvent | null>;
  /** Clear a completed native receipt only if its timeline has not changed since the read. */
  finishNativeReceipt(order: StoredOrder): Promise<void>;
  listStores(channel?: ChannelKey, channelStoreId?: string): Promise<ChannelStore[]>;
  findStore(channel: ChannelKey, channelStoreId: string): Promise<ChannelStore | null>;
  getStore(id: string): Promise<ChannelStore | null>;
  upsertStore(store: Omit<ChannelStore, 'id'> & { id?: string }): Promise<ChannelStore>;
  insertStoreIfAbsent(store: Omit<ChannelStore, 'id'>): Promise<ChannelStore | null>;
  /** With a snapshot, update only if the stored identity, location and metadata still match. */
  updateStore(id: string, patch: Partial<ChannelStore>, expected?: StoreSnapshot): Promise<ChannelStore | null>;
  deleteStore(id: string): Promise<void>;
  getStoreRemovalSnapshot(id: string): Promise<StoreRemovalSnapshot | null>;
  deleteStoreIfUnchanged(expected: StoreRemovalSnapshot): Promise<boolean>;
  getMenu(brandName: string): Promise<MasterMenu | null>;
  saveMenu(menu: MasterMenu): Promise<MasterMenu>;
  listMenus(): Promise<MasterMenu[]>;
  addJob(job: Omit<FoodHubJob, 'id' | 'createdAt' | 'updatedAt'>): Promise<FoodHubJob>;
  findJobByReference(reference: string): Promise<FoodHubJob | null>;
  updateJob(id: string, patch: Partial<FoodHubJob>): Promise<void>;
  listJobs(limit?: number): Promise<FoodHubJob[]>;
  /** Small key/value store (last sync report, Clover sales cache). */
  getKv<T = unknown>(key: string): Promise<T | null>;
  /** Finish a scanned interval only if a concurrent worker has not already advanced it. */
  advanceCursor(key: string, before: number | null, next: number): Promise<void>;
  /** Replace an existing JSON value only if it still equals the snapshot. */
  replaceKv(key: string, before: Record<string, string>, next: Record<string, string>): Promise<boolean>;
  setKv(key: string, value: unknown): Promise<void>;
  /** Atomically replace an existing value that still matches the caller's snapshot. */
  replaceKvIf(key: string, expected: unknown, value: unknown): Promise<boolean>;
  /**
   * Write `key` only if it does not exist yet, in one atomic step (Supabase: INSERT on the primary key; the database
   * refuses a duplicate). True = this caller claimed it; false = it was already there (another run or container).
   * For "do this once" steps that must hold across processes (Clover metered charges).
   */
  claimKv(key: string, value: unknown): Promise<boolean>;
  /** Atomically records this installation's confirmation and the first kitchen receipt. Only a new device receipt wins. */
  confirmTabletPrint(deviceKey: string, deviceValue: object, kitchenKey: string, kitchenValue: object): Promise<boolean>;
  /** Gives a claimKv key back (the step it guarded definitely failed), so a later run can claim it again. */
  releaseKv(key: string): Promise<void>;
  /** Gives a claim back only if its stored value still matches the caller's reservation. */
  releaseKvIf(key: string, expected: object): Promise<void>;
  addActivity(entry: ActivityEntry): Promise<void>;
  listActivity(filter?: ActivityFilter): Promise<ActivityEntry[]>;
  listUsers(): Promise<FoodHubUser[]>;
  getUser(username: string): Promise<FoodHubUser | null>;
  // Edits can require the scope read at authorization. A null snapshot creates a new account only.
  saveUser(user: Omit<FoodHubUser, 'id' | 'createdAt'> & { id?: string; createdAt?: string }, expected?: UserScopeSnapshot | null): Promise<FoodHubUser>;
  putDocs<T>(collection: string, docs: Doc<T>[]): Promise<void>;
  /** Atomically replace a document only if its stored data still matches the snapshot. */
  replaceDocIfUnchanged<T>(collection: string, doc: Doc<T>, expected: T): Promise<boolean>;
  /** Insert atomically and return whether this caller created the document. */
  /** A pending signed Uber notification received before order destinations were recorded. */
  hasUnboundUberNotice(orderId: string): Promise<boolean>;
  insertDocIfNew<T>(collection: string, doc: Doc<T>): Promise<boolean>;
  /** Insert missing documents in batches and return the IDs created by this call. */
  insertMissingDocs<T>(collection: string, docs: Doc<T>[]): Promise<Set<string>>;
  /** Read a document and its database row version together for a conditional edit or removal. */
  getDocSnapshot<T>(collection: string, id: string): Promise<DocSnapshot<T> | null>;
  /** Replaces an existing document only if the revision still matches. A false result requires a fresh read. */
  replaceDocIfVersion<T>(collection: string, doc: Doc<T>, version: string): Promise<boolean>;
  deleteDocIfVersion(collection: string, id: string, version: string): Promise<boolean>;
  /** Replace exactly the document revision previously read, without putting its body in the query. */
  replaceDocRevision<T extends { revision: string }>(collection: string, doc: Doc<T>, expectedRevision: string | null, expectedKey: string): Promise<boolean>;
  listDocs<T>(collection: string, filter?: DocFilter): Promise<Doc<T>[]>;
  getDoc<T>(collection: string, id: string): Promise<Doc<T> | null>;
  deleteDocs(collection: string, ids: string[], onlyIf?: { keys: string[]; until: string }): Promise<void>;
}

// ---------------------------------------------------------------------------
// In-memory repository — used before Supabase is configured (demo / tests).
// Data lives in process memory and is lost on restart; the UI says so.
// ---------------------------------------------------------------------------

type MemState = {
  orders: Map<string, StoredOrder>;
  events: OrderEvent[];
  stores: Map<string, ChannelStore>;
  menus: Map<string, MasterMenu>;
  jobs: Map<string, FoodHubJob>;
  kv: Map<string, unknown>;
  activity: ActivityEntry[];
  users: Map<string, FoodHubUser>;
  docs: Map<string, Map<string, Doc<any>>>;
};

function memState(): MemState {
  const g = globalThis as unknown as { __foodhubMem?: MemState };
  if (!g.__foodhubMem) {
    g.__foodhubMem = { orders: new Map(), events: [], stores: new Map(), menus: new Map(), jobs: new Map(), kv: new Map(), activity: [], users: new Map(), docs: new Map() };
  }
  return g.__foodhubMem;
}

function skipReference(input: SkipLifecycleInput): string {
  const ref = input.kind === 'cancel' ? input.externalOrderId : input.order.externalOrderId;
  if (!ref || (input.order && (input.order.channel !== 'skip' || input.order.externalOrderId !== ref))) {
    throw new Error('Invalid Skip lifecycle reference');
  }
  return ref;
}

function storedSkipCancellation(state: MemState, ref: string): PendingPlatformEvents['status'] {
  const doc = state.docs.get('skip_lifecycle_inbox')?.get('skip-cancel:' + ref);
  if (!doc) return;
  const entry = doc.data;
  if (!entry || entry.id !== doc.id || entry.channel !== 'skip' || entry.kind !== 'skip_cancel' || entry.reference !== ref
      || entry.body?.orderID !== ref || !['received', 'processing', 'failed', 'done'].includes(doc.key ?? '') || entry.status !== doc.key) {
    throw new Error('The saved Skip cancellation could not be matched with its provider order.');
  }
  return { platformState: 'cancelled', at: entry.receivedAt, detail: {
    reason: entry.body.reason?.code, happenedAt: entry.body.happenedAt, source: 'skip_direct',
  } };
}

// One synchronous decision/write in memory mirrors the database transaction for a direct Skip reference.
function applySkipLifecycleInMemory(input: SkipLifecycleInput): SkipLifecycleResult {
  const ref = skipReference(input);
  const state = memState();
  const seed = input.order;
  const existing = [...state.orders.values()].find((o) => o.channel === 'skip' && o.externalOrderId === ref);
  const done = (outcome: SkipLifecycleResult['outcome'], order: StoredOrder | null = null): SkipLifecycleResult => ({ order, isNew: false, outcome });
  if (seed?.viaHub || seed?.viaPos || existing?.viaHub || existing?.viaPos) return done('ignored');
  if (seed && (!seed.channelStoreId || (existing && existing.channelStoreId !== seed.channelStoreId))) return done('conflicting_store');

  const at = nowIso();
  const key = 'pending:skip:' + ref;
  const pending = state.kv.get(key) as PendingPlatformEvents | undefined;
  const parked = !pending?.consumedAt && pending?.status && /cancel|fail/i.test(pending.status.platformState) ? pending.status : undefined;
  const cancellation = parked ?? storedSkipCancellation(state, ref) ?? (input.kind === 'cancel'
    ? { platformState: 'cancelled', detail: { ...input.detail, source: 'skip_direct' }, at } : undefined);
  if (!existing && !seed) {
    if (!parked) {
      const { consumedAt: _prior, ...rest } = pending ?? {};
      state.kv.set(key, { ...rest, status: cancellation });
    }
    return done('parked');
  }
  const order: StoredOrder = existing ?? {
    ...seed!, id: crypto.randomUUID(), status: cancellation ? 'cancelled' : 'failed', timeline: {}, createdAt: at, updatedAt: at,
  };
  const cancel = Boolean(cancellation) && (!existing || (existing.status !== 'cancelled'
    && (input.kind === 'cancel' || ['new', 'failed', 'accepted', 'ready'].includes(existing.status))));
  const previousFulfillment = cancel && input.kind === 'cancel' && (existing?.status === 'dispatched' || existing?.status === 'completed')
    ? existing.status : undefined;
  const route = input.kind === 'backup';
  const evidenceMissing = route && !state.events.some((e) => e.orderId === order.id && skipHandoffEvent(order, e) === 'reported');
  if (evidenceMissing && state.events.some((e) => e.id === order.id)) throw new Error('Skip backup receipt key is occupied');

  let next = order;
  if (cancel && cancellation) {
    const reason = String(cancellation.detail.reason ?? cancellation.detail.event ?? 'Cancelled on the platform');
    next = { ...order, status: 'cancelled', updatedAt: at, timeline: {
      ...order.timeline, cancelledAt: at, cancelReason: reason, cancelledBy: /customer|eater/i.test(reason) ? 'customer' : 'platform',
      ...(order.timeline?.acceptedAt ? { cancelStage: 'after_accept' as const } : !previousFulfillment ? { cancelStage: 'before_accept' as const } : {}),
      ...(previousFulfillment ? { skipCancelledAfterFulfillment: previousFulfillment } : {}),
    } };
  }
  const setFailed = route && !cancel && !order.timeline?.skipBackupReported && ['new', 'failed'].includes(next.status);
  if (input.kind === 'backup' && !next.timeline?.skipBackupReported) {
    next = { ...next, ...(setFailed ? { status: 'failed' as const, channelError: order.status === 'failed' && order.channelError ? order.channelError : input.message } : {}),
      updatedAt: at, timeline: { ...next.timeline, skipBackupReported: true } };
  }
  // The provider notice is distinct from a previous request accepted by Skip, and from physical delivery.
  if (input.kind === 'backup' && evidenceMissing) state.events.push({ id: order.id, orderId: order.id, type: 'routed_to_skip_tablet',
    detail: { ...input.detail, source: 'provider_notice', message: input.message }, at });
  if (cancel && cancellation) state.events.push({ id: crypto.randomUUID(), orderId: order.id, type: 'platform_status',
    detail: { ...cancellation.detail, state: cancellation.platformState, at: cancellation.at,
      ...(previousFulfillment ? { previousStatus: previousFulfillment,
        message: 'Skip cancelled after handoff. Compare the Clover ticket, handoff record and Skip payout before closing or refunding the order.',
        messageFr: 'Skip a annulé la commande après sa remise. Comparez le billet Clover, la preuve de remise et le versement Skip avant toute clôture ou tout remboursement.',
      } : {}),
    }, at });
  if (parked && (cancel || next.status === 'cancelled')) state.kv.set(key, { ...pending, consumedAt: at });
  if (!existing || next !== existing) state.orders.set(next.id, next);
  return { order: next, isNew: !existing, outcome: next.status === 'cancelled' ? 'cancelled' : 'backed_up',
    ...(cancel || setFailed ? { transitioned: true } : {}) };
}

// Every write replaces the stored object. Keep revisions outside the public document shape.
const memoryDocVersions = new WeakMap<Doc<unknown>, string>();

function findMemoryStore(channel: ChannelKey, channelStoreId: string) {
  for (const store of memState().stores.values()) {
    if (store.channel === channel && store.channelStoreId === channelStoreId) return store;
  }
  return null;
}

const memoryStoreVersions = new WeakMap<ChannelStore, string>();

const CLOVER_RETRY_STATUSES: OrderStatus[] = ['new', 'accepted'];
const CLOVER_RETRY_DATE = 'timeline->posRetry->>nextAt';
const CLOVER_RETRY_DATE_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$';

export function cloverRetryDate(date: unknown): string | null {
  if (typeof date !== 'string') return null;
  const ms = Date.parse(date);
  return Number.isFinite(ms) && new Date(ms).toISOString() === date ? date : null;
}

const memoryRepo: FoodHubRepo = {
  mode: 'memory',
  async applySkipLifecycle(input) { return applySkipLifecycleInMemory(input); },
  async insertOrderIfNew(order, initialState = { status: 'new' }) {
    const s = memState();
    for (const o of s.orders.values()) {
      if (o.channel === order.channel && o.externalOrderId === order.externalOrderId) return { order: o, isNew: false };
    }
    const stored: StoredOrder = { ...order, ...initialState, id: crypto.randomUUID(), createdAt: order.createdAt ?? nowIso(), updatedAt: nowIso() };
    s.orders.set(stored.id, stored);
    return { order: stored, isNew: true };
  },
  async getOrder(id) { return memState().orders.get(id) ?? null; },
  async findOrder(channel, externalOrderId) {
    for (const o of memState().orders.values()) if (o.channel === channel && o.externalOrderId === externalOrderId) return o;
    return null;
  },
  async updateOrder(id, patch, onlyInStatuses) {
    const s = memState();
    const cur = s.orders.get(id);
    if (!cur || (onlyInStatuses && !onlyInStatuses.includes(cur.status))) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso() };
    s.orders.set(id, next);
    return next;
  },
  async patchOrder(id, timeline, extra = {}, guard) {
    const cur = memState().orders.get(id);
    if (!cur || (guard && !guard(cur))) return null;
    return memoryRepo.updateOrder(id, { ...extra, timeline: { ...(cur.timeline ?? {}), ...timeline } });
  },
  async listOrders(filter = {}) {
    let list = [...memState().orders.values()];
    if (filter.statuses?.length) list = list.filter((o) => filter.statuses!.includes(o.status));
    if (filter.since) list = list.filter((o) => o.createdAt >= filter.since!);
    if (filter.until) list = list.filter((o) => o.createdAt < filter.until!);
    if (filter.pendingCloverReceiptFor) list = list.filter((o) => o.timeline?.cloverReceiptPendingFor === filter.pendingCloverReceiptFor);
    if (filter.posOrderId) list = list.filter((o) => o.posOrderId === filter.posOrderId);
    if (filter.locationCodes?.length) list = list.filter((o) => o.locationCode && filter.locationCodes!.includes(o.locationCode));
    if (filter.excludeCloverOperatorTests) list = list.filter((order) => !isStoredCloverOperatorTest(order));
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, filter.limit ?? 200);
  },
  async listDueCloverRetries(now, limit) {
    if (limit <= 0) return [];
    const cutoff = new Date(now).toISOString();
    const due = [...memState().orders.values()].flatMap((order) => {
      if (order.posOrderId || !CLOVER_RETRY_STATUSES.includes(order.status)) return [];
      const date = cloverRetryDate(order.timeline?.posRetry?.nextAt);
      return date && date <= cutoff ? [{ order, date }] : [];
    });
    return due.sort((a, b) => a.date.localeCompare(b.date) || a.order.createdAt.localeCompare(b.order.createdAt) || a.order.id.localeCompare(b.order.id))
      .slice(0, limit).map(({ order }) => order);
  },
  async addEvent(orderId, type, detail = {}, eventId) {
    const receipt = typeof eventId === 'string' ? { id: eventId } : eventId;
    const events = memState().events;
    if (receipt && events.some((event) => event.id === receipt.id)) return;
    events.push({ id: receipt?.id ?? crypto.randomUUID(), orderId, type, detail, at: receipt?.at ?? nowIso() });
  },
  async finishNativeReceipt(order) {
    const current = memState().orders.get(order.id);
    if (!current || !order.timeline?.cloverReceiptPendingFor || current.timeline !== order.timeline) return;
    const timeline = { ...current.timeline };
    delete timeline.cloverReceiptPendingFor;
    memState().orders.set(order.id, { ...current, timeline, updatedAt: nowIso() });
  },
  async listEvents(orderId) { return memState().events.filter((e) => e.orderId === orderId); },
  async findReportedSkipBackup(order) {
    return memState().events.find((e) => e.orderId === order.id && skipHandoffEvent(order, e) === 'reported') ?? null;
  },
  async listStores(channel, channelStoreId) {
    const list = [...memState().stores.values()];
    return list.filter((s) => (!channel || s.channel === channel) && (channelStoreId === undefined || s.channelStoreId === channelStoreId)).sort((a, b) => (a.brandName + a.locationCode).localeCompare(b.brandName + b.locationCode));
  },
  async findStore(channel, channelStoreId) {
    return findMemoryStore(channel, channelStoreId);
  },
  async getStore(id) { return memState().stores.get(id) ?? null; },
  async upsertStore(store) {
    const s = memState();
    const existing = store.id ? s.stores.get(store.id) : findMemoryStore(store.channel, store.channelStoreId);
    const next: ChannelStore = { ...(existing ?? {}), ...store, id: existing?.id ?? store.id ?? crypto.randomUUID(), updatedAt: nowIso(), createdAt: existing?.createdAt ?? nowIso() } as ChannelStore;
    s.stores.set(next.id, next);
    return next;
  },
  async insertStoreIfAbsent(store) {
    if (findMemoryStore(store.channel, store.channelStoreId)) return null;
    return memoryRepo.upsertStore(store);
  },
  async updateStore(id, patch, expected) {
    const s = memState();
    const cur = s.stores.get(id);
    if (!cur) return null;
    if (expected?.cloverMerchantId !== undefined && cur.cloverMerchantId !== expected.cloverMerchantId) return null;
    if (expected?.brandName !== undefined && cur.brandName !== expected.brandName) return null;
    if (expected && (cur.channel !== expected.channel || cur.channelStoreId !== expected.channelStoreId || cur.locationCode !== expected.locationCode
      || cur.updatedAt !== expected.updatedAt || !isDeepStrictEqual(cur.meta, expected.meta))) return null;
    const next = { ...cur, ...patch, updatedAt: nowIso() };
    s.stores.set(id, next);
    return next;
  },
  async deleteStore(id) { memState().stores.delete(id); },
  async getStoreRemovalSnapshot(id) {
    const store = memState().stores.get(id);
    if (!store) return null;
    const version = memoryStoreVersions.get(store) ?? crypto.randomUUID();
    memoryStoreVersions.set(store, version);
    return { store: structuredClone(store), version };
  },
  async deleteStoreIfUnchanged({ store, version }) {
    const rows = memState().stores;
    const current = rows.get(store.id);
    return !!current && memoryStoreVersions.get(current) === version && rows.delete(store.id);
  },
  async getMenu(brandName) { return memState().menus.get(brandName) ?? null; },
  async saveMenu(menu) {
    const next = { ...menu, updatedAt: nowIso() };
    memState().menus.set(menu.brandName, next);
    return next;
  },
  async listMenus() { return [...memState().menus.values()]; },
  async addJob(job) {
    const full: FoodHubJob = { ...job, id: crypto.randomUUID(), createdAt: nowIso(), updatedAt: nowIso() };
    memState().jobs.set(full.id, full);
    return full;
  },
  async findJobByReference(reference) {
    // Newest first, same as the Supabase implementation.
    return [...memState().jobs.values()].reverse().find((j) => j.reference === reference) ?? null;
  },
  async updateJob(id, patch) {
    const s = memState();
    const cur = s.jobs.get(id);
    if (cur) s.jobs.set(id, { ...cur, ...patch, updatedAt: nowIso() });
  },
  async listJobs(limit = 50) {
    return [...memState().jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  },
  async getKv<T>(key: string) { return (memState().kv.get(key) as T) ?? null; },
  async advanceCursor(key, before, next) {
    const kv = memState().kv;
    if ((kv.get(key) ?? null) === before) kv.set(key, next);
  },
  async replaceKv(key, before, next) {
    const kv = memState().kv;
    if (JSON.stringify(kv.get(key)) !== JSON.stringify(before)) return false;
    kv.set(key, { ...next });
    return true;
  },
  async setKv(key, value) { memState().kv.set(key, JSON.parse(JSON.stringify(value))); },
  async replaceKvIf(key, expected, value) {
    const kv = memState().kv;
    if (!isDeepStrictEqual(kv.get(key), expected)) return false;
    kv.set(key, JSON.parse(JSON.stringify(value)));
    return true;
  },
  async claimKv(key, value) {
    const kv = memState().kv;
    if (kv.has(key)) return false;
    kv.set(key, JSON.parse(JSON.stringify(value)));
    return true;
  },
  async confirmTabletPrint(deviceKey, deviceValue, kitchenKey, kitchenValue) {
    const kv = memState().kv;
    const device = structuredClone(deviceValue);
    const kitchen = structuredClone(kitchenValue);
    const won = !kv.has(deviceKey);
    if (won) kv.set(deviceKey, device);
    if (!kv.has(kitchenKey)) kv.set(kitchenKey, kitchen);
    return won;
  },
  async releaseKv(key) { memState().kv.delete(key); },
  async releaseKvIf(key, expected) {
    const kv = memState().kv;
    if (isDeepStrictEqual(kv.get(key), expected)) kv.delete(key);
  },
  async addActivity(entry) { memState().activity.push({ ...entry, id: entry.id ?? crypto.randomUUID() }); },
  async listActivity(filter = {}) {
    let list = [...memState().activity];
    if (filter.since) list = list.filter((a) => a.at >= filter.since!);
    if (filter.until) list = list.filter((a) => a.at < filter.until!);
    if (filter.kinds?.length) list = list.filter((a) => filter.kinds!.includes(a.kind));
    if (filter.locationCodes?.length) list = list.filter((a) => !a.locationCode || filter.locationCodes!.includes(a.locationCode));
    return list.sort((a, b) => b.at.localeCompare(a.at)).slice(0, filter.limit ?? 500);
  },
  async listUsers() { return [...memState().users.values()].sort((a, b) => a.username.localeCompare(b.username)); },
  async putDocs(collection, docs) {
    const st = memState();
    if (!st.docs) st.docs = new Map();
    const col = st.docs.get(collection) ?? new Map();
    for (const d of docs) col.set(d.id, JSON.parse(JSON.stringify(d)));
    st.docs.set(collection, col);
  },
  async hasUnboundUberNotice(orderId) {
    const open = ['received', 'processing', 'failed'];
    for (const { key, data } of memState().docs?.get('webhook_inbox')?.values() ?? []) {
      if (!key || !open.includes(key) || data.kind !== 'uber' || data.channel !== 'uber_eats' || data.uberOrderRoute) continue;
      const ids = uberNotificationIds(data.body);
      if (ids?.orderId === orderId) return true;
    }
    return false;
  },
  async replaceDocIfUnchanged(collection, doc, expected) {
    const docs = memState().docs.get(collection);
    const current = docs?.get(doc.id);
    if (!docs || !current || !isDeepStrictEqual(current.data, expected)) return false;
    docs.set(doc.id, JSON.parse(JSON.stringify(doc)));
    return true;
  },
  async insertDocIfNew(collection, doc) {
    const st = memState();
    if (!st.docs) st.docs = new Map();
    const col = st.docs.get(collection) ?? new Map();
    if (col.has(doc.id)) return false;
    col.set(doc.id, JSON.parse(JSON.stringify(doc)));
    st.docs.set(collection, col);
    return true;
  },
  async insertMissingDocs(collection, docs) {
    const inserted = new Set<string>();
    for (const doc of docs) if (await this.insertDocIfNew(collection, doc)) inserted.add(doc.id);
    return inserted;
  },
  async getDocSnapshot<T>(collection: string, id: string) {
    const doc = memState().docs?.get(collection)?.get(id) as Doc<T> | undefined;
    if (!doc) return null;
    const version = memoryDocVersions.get(doc) ?? crypto.randomUUID();
    memoryDocVersions.set(doc, version);
    return { doc: structuredClone(doc), version };
  },
  async replaceDocIfVersion(collection, doc, version) {
    const col = memState().docs?.get(collection);
    const current = col?.get(doc.id);
    if (!col || !current || !version || memoryDocVersions.get(current) !== version) return false;
    col.set(doc.id, JSON.parse(JSON.stringify(doc)));
    return true;
  },
  async deleteDocIfVersion(collection, id, version) {
    const col = memState().docs?.get(collection);
    const current = col?.get(id);
    if (!col || !current || !version || memoryDocVersions.get(current) !== version) return false;
    return col.delete(id);
  },
  async replaceDocRevision(collection, doc, expectedRevision, expectedKey) {
    const col = memState().docs.get(collection);
    const previous = col?.get(doc.id);
    if (!col || previous?.key !== expectedKey || (previous.data?.revision ?? null) !== expectedRevision) return false;
    col.set(doc.id, JSON.parse(JSON.stringify(doc)));
    return true;
  },
  async listDocs<T>(collection: string, filter: DocFilter = {}) {
    const col = memState().docs?.get(collection);
    let list = col ? [...col.values()] as Doc<T>[] : [];
    if (filter.reference !== undefined) list = list.filter((d) => (d.data as { reference?: string })?.reference === filter.reference);
    if (filter.since) list = list.filter((d) => (d.at ?? '') >= filter.since!);
    if (filter.until) list = list.filter((d) => (d.at ?? '') < filter.until!);
    if (filter.reference !== undefined) list = list.filter((d) => (d.data as { reference?: string })?.reference === filter.reference);
    if (filter.keys?.length) list = list.filter((d) => d.key && filter.keys!.includes(d.key));
    if (filter.ids) list = list.filter((d) => filter.ids!.includes(d.id));
    if (filter.kinds?.length) list = list.filter((d) => filter.kinds!.includes((d.data as { kind: string }).kind));
    if (filter.statuses?.length) list = list.filter((d) => filter.statuses!.includes((d.data as { status: string }).status));
    list.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
    return list.slice(0, filter.limit ?? 100_000);
  },
  async getDoc<T>(collection: string, id: string) { return (memState().docs?.get(collection)?.get(id) as Doc<T> | undefined) ?? null; },
  async deleteDocs(collection, ids, onlyIf) {
    const col = memState().docs?.get(collection);
    for (const id of ids) {
      const doc = col?.get(id);
      if (doc && (!onlyIf || (doc.key && onlyIf.keys.includes(doc.key) && doc.at && doc.at <= onlyIf.until))) col!.delete(id);
    }
  },
  async getUser(username) { return memState().users.get(username.toLowerCase()) ?? null; },
  async saveUser(user, expected) {
    const s = memState();
    const key = user.username.toLowerCase();
    const prev = s.users.get(key);
    if (expected === null && prev) throw new UserScopeChangedError();
    if (expected && (prev?.id !== expected.id || prev.role !== expected.role || !isDeepStrictEqual(prev.locations, expected.locations))) {
      throw new UserScopeChangedError();
    }
    const full: FoodHubUser = { ...prev, ...user, username: key, id: prev?.id ?? user.id ?? crypto.randomUUID(), createdAt: prev?.createdAt ?? user.createdAt ?? nowIso() } as FoodHubUser;
    s.users.set(key, full);
    return full;
  },
};

// ---------------------------------------------------------------------------
// Supabase repository — production. Tables are created by supabase/foodhub.sql.
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

function toIso(v: unknown): string | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : (/^\d{9,13}$/.test(String(v)) ? Number(v) : NaN);
  const ms = Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : Date.parse(String(v));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function orderToRow(o: Partial<StoredOrder>): Row {
  const row: Row = {};
  if (o.channel !== undefined) row.channel = o.channel;
  if (o.marketplace !== undefined) row.marketplace = o.marketplace;
  if (o.externalOrderId !== undefined) row.external_order_id = o.externalOrderId;
  if (o.channelStoreId !== undefined) row.channel_store_id = o.channelStoreId;
  if (o.brandName !== undefined) row.brand_name = o.brandName;
  if (o.locationCode !== undefined) row.location_code = o.locationCode;
  if (o.status !== undefined) row.status = o.status;
  if (o.total !== undefined) row.total = o.total;
  // Key presence, not value: a patch of `undefined` clears the column (the pipeline clears errors that way).
  if ('posOrderId' in o) row.pos_order_id = o.posOrderId ?? null;
  if ('posError' in o) row.pos_error = o.posError ?? null;
  if ('channelError' in o) row.channel_error = o.channelError ?? null;
  // timestamptz column: normalise whatever the partner feed sent (ISO, epoch seconds/ms, locale text → null) so the insert never fails.
  if (o.placedAt !== undefined) row.placed_at = toIso(o.placedAt);
  if (o.timeline !== undefined) row.timeline = o.timeline;
  return row;
}
export { orderToRow as orderToSupabaseRow };

const DATA_FIELDS = ['lines', 'subtotal', 'tax', 'total', 'discount', 'deliveryFee', 'tip', 'notes', 'customerName', 'courier', 'readyBy', 'fulfillment', 'mappingWarnings'] as const;

function rowToOrder(r: Row): StoredOrder {
  return {
    ...(r.data as NormalizedOrder),
    id: r.id,
    status: r.status,
    locationCode: r.location_code ?? undefined,
    brandName: r.brand_name ?? (r.data as NormalizedOrder)?.brandName,
    posOrderId: r.pos_order_id ?? undefined,
    posError: r.pos_error ?? undefined,
    channelError: r.channel_error ?? undefined,
    timeline: r.timeline ?? {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function storeToRow(s: Partial<ChannelStore>): Row {
  const row: Row = {};
  if (s.channel !== undefined) row.channel = s.channel;
  if (s.channelStoreId !== undefined) row.channel_store_id = s.channelStoreId;
  if (s.brandName !== undefined) row.brand_name = s.brandName;
  if (s.locationCode !== undefined) row.location_code = s.locationCode;
  if (s.cloverMerchantId !== undefined) row.clover_merchant_id = s.cloverMerchantId;
  if (s.autoAccept !== undefined) row.auto_accept = s.autoAccept;
  if (s.online !== undefined) row.online = s.online;
  if (s.pausedUntil !== undefined) row.paused_until = s.pausedUntil;
  if (s.lastStatusSource !== undefined) row.last_status_source = s.lastStatusSource;
  if (s.meta !== undefined) row.meta = s.meta;
  return row;
}

function rowToStore(r: Row): ChannelStore {
  return {
    id: r.id,
    channel: r.channel,
    channelStoreId: r.channel_store_id,
    brandName: r.brand_name,
    locationCode: r.location_code,
    cloverMerchantId: r.clover_merchant_id,
    autoAccept: r.auto_accept,
    online: r.online,
    pausedUntil: r.paused_until,
    lastStatusSource: r.last_status_source,
    meta: r.meta ?? {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToJob(r: Row): FoodHubJob {
  return { id: r.id, kind: r.kind, channel: r.channel, reference: r.reference, status: r.status, request: r.request ?? {}, result: r.result, createdAt: r.created_at, updatedAt: r.updated_at };
}

function rowToUser(r: Row): FoodHubUser {
  return {
    id: r.id, username: r.username, name: r.name, role: r.role, locations: r.locations ?? [], email: r.email ?? null, phone: r.phone ?? null,
    passwordHash: r.password_hash ?? null, pinHash: r.pin_hash ?? null, prefs: r.prefs ?? {}, active: r.active, createdAt: r.created_at, lastLoginAt: r.last_login_at,
  };
}

function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(`Supabase: ${res.error.message}`);
  return res.data;
}

function supabaseRepo(): FoodHubRepo {
  const db = createServiceClient();
  const repo: FoodHubRepo = {
    mode: 'supabase',
    async applySkipLifecycle(input) {
      const seed = input.order;
      const result = must(await db.rpc('fh_apply_skip_lifecycle', {
        p_kind: input.kind, p_external_id: skipReference(input),
        p_order: seed ? { ...orderToRow(seed), data: seed } : null,
        p_message: input.kind === 'backup' ? input.message : null, p_detail: input.detail,
      })) as Omit<SkipLifecycleResult, 'order'> & { order: Row | null };
      return { ...result, order: result.order ? rowToOrder(result.order) : null };
    },
    async insertOrderIfNew(order, initialState = { status: 'new' }) {
      const existing = await repo.findOrder(order.channel, order.externalOrderId);
      if (existing) return { order: existing, isNew: false };
      const { createdAt, ...rest } = order;
      const row: Row = { ...orderToRow({ ...rest, ...initialState }), data: rest };
      if (createdAt) row.created_at = createdAt;
      const res = await db.from('fh_orders').insert(row).select('*').single();
      if (res.error) {
        // Unique (channel, external_order_id) race: another webhook delivery won. Treat as duplicate.
        const again = await repo.findOrder(order.channel, order.externalOrderId);
        if (again) return { order: again, isNew: false };
        throw new Error(`Supabase: ${res.error.message}`);
      }
      return { order: rowToOrder(res.data), isNew: true };
    },
    async getOrder(id) {
      const res = await db.from('fh_orders').select('*').eq('id', id).maybeSingle();
      const data = must(res);
      return data ? rowToOrder(data) : null;
    },
    async findOrder(channel, externalOrderId) {
      const res = await db.from('fh_orders').select('*').eq('channel', channel).eq('external_order_id', externalOrderId).maybeSingle();
      const data = must(res);
      return data ? rowToOrder(data) : null;
    },
    async updateOrder(id, patch, onlyInStatuses) {
      const row: Row = { ...orderToRow(patch), updated_at: nowIso() };
      // Order details (lines, amounts…) live in the data column: merge them when they change.
      if (DATA_FIELDS.some((f) => f in patch)) {
        const cur = must(await db.from('fh_orders').select('data').eq('id', id).maybeSingle());
        if (cur) {
          const merged = { ...(cur.data ?? {}) } as Row;
          for (const f of DATA_FIELDS) if (f in patch) merged[f] = (patch as Row)[f];
          row.data = merged;
        }
      }
      let update = db.from('fh_orders').update(row).eq('id', id);
      if (onlyInStatuses) update = update.in('status', onlyInStatuses);
      const res = await update.select('*').maybeSingle();
      const data = must(res);
      return data ? rowToOrder(data) : null;
    },
    async patchOrder(id, timeline, extra = {}, guard) {
      // Optimistic concurrency: write only if nobody changed the row since we read it; re-read and retry once.
      for (let attempt = 0; attempt < 2; attempt++) {
        const cur = await repo.getOrder(id);
        if (!cur || (guard && !guard(cur))) return null;
        const row: Row = { ...orderToRow({ ...extra, timeline: { ...(cur.timeline ?? {}), ...timeline } }), updated_at: nowIso() };
        let update = db.from('fh_orders').update(row).eq('id', id).eq('updated_at', cur.updatedAt);
        // A new order and its cancellation can have the same millisecond timestamp.
        if (guard) update = update.eq('status', cur.status).eq('timeline', JSON.stringify(cur.timeline ?? {}));
        const res = await update.select('*').maybeSingle();
        const data = must(res);
        if (data) return rowToOrder(data);
      }
      if (guard) return null;
      // Still racing after a retry: last writer wins (same as before), never lose the patch itself.
      const cur = await repo.getOrder(id);
      return cur ? repo.updateOrder(id, { ...extra, timeline: { ...(cur.timeline ?? {}), ...timeline } }) : null;
    },
    async listOrders(filter = {}) {
      // PostgREST returns at most 1000 rows per request on Supabase: page through.
      const limit = filter.limit ?? 200;
      const out: StoredOrder[] = [];
      for (let from = 0; out.length < limit;) {
        const pageSize = Math.min(1000, limit - out.length);
        const to = from + pageSize - 1;
        let q = db.from('fh_orders').select('*').order('created_at', { ascending: false }).order('id').range(from, to);
        if (filter.statuses?.length) q = q.in('status', filter.statuses);
        if (filter.pendingCloverReceiptFor) q = q.eq('timeline->>cloverReceiptPendingFor', filter.pendingCloverReceiptFor);
        if (filter.posOrderId) q = q.eq('pos_order_id', filter.posOrderId);
        if (filter.since) q = q.gte('created_at', filter.since);
        if (filter.until) q = q.lt('created_at', filter.until);
        if (filter.locationCodes?.length) q = q.in('location_code', filter.locationCodes);
        const rows = (must(await q) ?? []) as Row[];
        const orders = rows.map(rowToOrder);
        out.push(...(filter.excludeCloverOperatorTests ? orders.filter((order) => !isStoredCloverOperatorTest(order)) : orders));
        if (rows.length < pageSize) break;
        from += rows.length;
      }
      return out;
    },
    async listDueCloverRetries(now, limit) {
      if (limit <= 0) return [];
      const cutoff = new Date(now).toISOString();
      const pageSize = Math.min(limit, 1000);
      const due: StoredOrder[] = [];
      for (let from = 0; due.length < limit; from += pageSize) {
        const rows = (must(await db.from('fh_orders').select('*')
          .in('status', CLOVER_RETRY_STATUSES).or('pos_order_id.is.null,pos_order_id.eq.')
          .filter(CLOVER_RETRY_DATE, 'match', CLOVER_RETRY_DATE_PATTERN).lte(CLOVER_RETRY_DATE, cutoff)
          .order(CLOVER_RETRY_DATE).order('created_at').order('id').range(from, from + pageSize - 1)) ?? []) as Row[];
        // A calendar-invalid value can fit the SQL shape. Skip it without displacing a due order.
        due.push(...rows.map(rowToOrder).filter((row) => cloverRetryDate(row.timeline?.posRetry?.nextAt) !== null));
        if (rows.length < pageSize) break;
      }
      return due.slice(0, limit);
    },
    async addEvent(orderId, type, detail = {}, eventId) {
      const receipt = typeof eventId === 'string' ? { id: eventId } : eventId;
      const events = db.from('fh_order_events');
      const row = { order_id: orderId, type, detail };
      must(await (receipt
        ? events.upsert({ ...row, id: receipt.id, ...(receipt.at && { created_at: receipt.at }) }, { onConflict: 'id', ignoreDuplicates: true })
        : events.insert(row)));
    },
    async finishNativeReceipt(order) {
      if (!order.timeline?.cloverReceiptPendingFor) return;
      const timeline = { ...order.timeline };
      delete timeline.cloverReceiptPendingFor;
      // If the kitchen changed the timeline, leave the marker for the next pass. Never overwrite its update.
      must(await db.from('fh_orders').update({ timeline, updated_at: nowIso() })
        .eq('id', order.id).eq('timeline', JSON.stringify(order.timeline)));
    },
    async listEvents(orderId) {
      const data = must(await db.from('fh_order_events').select('*').eq('order_id', orderId).order('created_at'));
      return (data ?? []).map((r: Row) => ({ id: r.id, orderId: r.order_id, type: r.type, detail: r.detail, at: r.created_at }));
    },
    async findReportedSkipBackup(order) {
      if (order.channel !== 'skip' || order.viaHub || order.viaPos) return null;
      // A JET request acknowledgement can use the same event type. Apply the historical classifier before LIMIT.
      const row = must(await db.from('fh_order_events').select('*').eq('order_id', order.id).eq('type', 'routed_to_skip_tablet')
        .or('detail->>status.is.null,detail->>status.neq.done')
        .or('detail->>source.eq.provider_notice,detail->>message.like."Skip sent this order to the tablet: *"')
        .order('created_at').order('id').limit(1).maybeSingle());
      return row ? { id: row.id, orderId: row.order_id, type: row.type, detail: row.detail, at: row.created_at } : null;
    },
    async listStores(channel, channelStoreId) {
      let q = db.from('fh_channel_stores').select('*').order('brand_name').order('location_code');
      if (channel) q = q.eq('channel', channel);
      if (channelStoreId !== undefined) q = q.eq('channel_store_id', channelStoreId);
      return (must(await q) ?? []).map(rowToStore);
    },
    async findStore(channel, channelStoreId) {
      const data = must(await db.from('fh_channel_stores').select('*').eq('channel', channel).eq('channel_store_id', channelStoreId).maybeSingle());
      return data ? rowToStore(data) : null;
    },
    async getStore(id) {
      const data = must(await db.from('fh_channel_stores').select('*').eq('id', id).maybeSingle());
      return data ? rowToStore(data) : null;
    },
    async upsertStore(store) {
      const row = { ...storeToRow(store), updated_at: nowIso() };
      const res = store.id
        ? await db.from('fh_channel_stores').update(row).eq('id', store.id).select('*').single()
        : await db.from('fh_channel_stores').upsert(row, { onConflict: 'channel,channel_store_id' }).select('*').single();
      return rowToStore(must(res));
    },
    async insertStoreIfAbsent(store) {
      const data = must(await db.from('fh_channel_stores').upsert({ ...storeToRow(store), updated_at: nowIso() }, {
        onConflict: 'channel,channel_store_id', ignoreDuplicates: true,
      }).select('*').maybeSingle());
      return data ? rowToStore(data) : null;
    },
    async updateStore(id, patch, expected) {
      let query = db.from('fh_channel_stores').update({ ...storeToRow(patch), updated_at: nowIso() }).eq('id', id);
      if (expected) {
        if (!expected.updatedAt) return null;
        query = query.eq('channel', expected.channel).eq('channel_store_id', expected.channelStoreId)
          .eq('location_code', expected.locationCode).eq('updated_at', expected.updatedAt).eq('meta', JSON.stringify(expected.meta));
        if (expected.cloverMerchantId === null) query = query.is('clover_merchant_id', null);
        else if (expected.cloverMerchantId !== undefined) query = query.eq('clover_merchant_id', expected.cloverMerchantId);
        if (expected.brandName !== undefined) query = query.eq('brand_name', expected.brandName);
      }
      const data = must(await query.select('*').maybeSingle());
      return data ? rowToStore(data) : null;
    },
    async deleteStore(id) { must(await db.from('fh_channel_stores').delete().eq('id', id)); },
    async getStoreRemovalSnapshot(id) {
      const row = must(await db.from('fh_channel_stores').select('*,xmin').eq('id', id).maybeSingle());
      return row ? { store: rowToStore(row), version: String(row.xmin) } : null;
    },
    async deleteStoreIfUnchanged({ store, version }) {
      // xmin distinguishes same-millisecond updates; updated_at bounds transaction ID reuse.
      if (!/^\d+$/.test(version) || !store.updatedAt) return false;
      const rows = must(await db.from('fh_channel_stores').delete().eq('id', store.id)
        .eq('xmin', version).eq('updated_at', store.updatedAt).select('id'));
      return rows?.length === 1;
    },
    async getMenu(brandName) {
      const data = must(await db.from('fh_menus').select('*').eq('brand_name', brandName).maybeSingle());
      return data ? (data.menu as MasterMenu) : null;
    },
    async saveMenu(menu) {
      const next = { ...menu, updatedAt: nowIso() };
      must(await db.from('fh_menus').upsert({ brand_name: menu.brandName, menu: next, updated_at: next.updatedAt }, { onConflict: 'brand_name' }));
      return next;
    },
    async listMenus() {
      const data = must(await db.from('fh_menus').select('menu').order('brand_name'));
      return (data ?? []).map((r: Row) => r.menu as MasterMenu);
    },
    async addJob(job) {
      const data = must(await db.from('fh_jobs').insert({ kind: job.kind, channel: job.channel, reference: job.reference, status: job.status, request: job.request, result: job.result ?? null }).select('*').single());
      return rowToJob(data);
    },
    async findJobByReference(reference) {
      const data = must(await db.from('fh_jobs').select('*').eq('reference', reference).order('created_at', { ascending: false }).limit(1).maybeSingle());
      return data ? rowToJob(data) : null;
    },
    async updateJob(id, patch) {
      const row: Row = { updated_at: nowIso() };
      if (patch.status) row.status = patch.status;
      if (patch.result !== undefined) row.result = patch.result;
      if (patch.reference !== undefined) row.reference = patch.reference;
      must(await db.from('fh_jobs').update(row).eq('id', id));
    },
    async listJobs(limit = 50) {
      const data = must(await db.from('fh_jobs').select('*').order('created_at', { ascending: false }).limit(limit));
      return (data ?? []).map(rowToJob);
    },
    async getKv<T>(key: string) {
      const data = must(await db.from('fh_kv').select('value').eq('key', key).maybeSingle());
      return data ? (data.value as T) : null;
    },
    async advanceCursor(key, before, next) {
      if (before === null) { await repo.claimKv(key, next); return; }
      must(await db.from('fh_kv').update({ value: next, updated_at: nowIso() }).eq('key', key).eq('value', before));
    },
    async replaceKv(key, before, next) {
      const rows = must(await db.from('fh_kv').update({ value: next, updated_at: nowIso() })
        .eq('key', key).eq('value', JSON.stringify(before)).select('key'));
      return rows?.length === 1;
    },
    async setKv(key, value) {
      must(await db.from('fh_kv').upsert({ key, value, updated_at: nowIso() }, { onConflict: 'key' }));
    },
    async replaceKvIf(key, expected, value) {
      const updated = must(await db.from('fh_kv').update({ value, updated_at: nowIso() }).eq('key', key)
        .eq('value', JSON.stringify(expected)).select('key').maybeSingle());
      return updated !== null;
    },
    async claimKv(key, value) {
      const res = await db.from('fh_kv').insert({ key, value, updated_at: nowIso() });
      if (!res.error) return true;
      if ((res.error as { code?: string }).code === '23505') return false; // unique_violation: already claimed
      throw new Error(`Supabase: ${res.error.message}`);
    },
    async confirmTabletPrint(deviceKey, deviceValue, kitchenKey, kitchenValue) {
      const at = nowIso();
      const inserted = must(await db.from('fh_kv').upsert([
        { key: deviceKey, value: deviceValue, updated_at: at },
        { key: kitchenKey, value: kitchenValue, updated_at: at },
      ], { onConflict: 'key', ignoreDuplicates: true }).select('key'));
      return (inserted ?? []).some((row) => row.key === deviceKey);
    },
    async releaseKv(key) {
      must(await db.from('fh_kv').delete().eq('key', key));
    },
    async releaseKvIf(key, expected) {
      must(await db.from('fh_kv').delete().eq('key', key).eq('value', JSON.stringify(expected)));
    },
    async addActivity(e) {
      must(await db.from('fh_activity').insert({
        at: e.at, actor: e.actor, source: e.source, kind: e.kind, action: e.action, status: e.status, summary: e.summary,
        channel: e.channel ?? null, brand_name: e.brandName ?? null, location_code: e.locationCode ?? null, store_id: e.storeId ?? null, order_id: e.orderId ?? null, detail: e.detail ?? {},
      }));
    },
    async listActivity(filter = {}) {
      const limit = filter.limit ?? 500;
      const out: ActivityEntry[] = [];
      for (let from = 0; from < limit; from += 1000) {
        const to = Math.min(limit, from + 1000) - 1;
        let q = db.from('fh_activity').select('*').order('at', { ascending: false }).order('id').range(from, to);
        if (filter.since) q = q.gte('at', filter.since);
        if (filter.until) q = q.lt('at', filter.until);
        if (filter.kinds?.length) q = q.in('kind', filter.kinds);
        if (filter.locationCodes?.length) q = q.or(`location_code.is.null,location_code.in.(${filter.locationCodes.map((c) => `"${c}"`).join(',')})`);
        const rows = (must(await q) ?? []) as Row[];
        out.push(...rows.map((r) => ({
          id: r.id, at: r.at, actor: r.actor, source: r.source, kind: r.kind, action: r.action, status: r.status, summary: r.summary,
          channel: r.channel, brandName: r.brand_name, locationCode: r.location_code, storeId: r.store_id, orderId: r.order_id, detail: r.detail ?? {},
        })));
        if (rows.length < to - from + 1) break;
      }
      return out;
    },
    async putDocs(collection, docs) {
      for (let i = 0; i < docs.length; i += 500) {
        const rows = docs.slice(i, i + 500).map((d) => ({ collection, id: d.id, key: d.key ?? null, at: d.at ?? null, data: d.data, updated_at: nowIso() }));
        must(await db.from('fh_docs').upsert(rows, { onConflict: 'collection,id' }));
      }
    },
    async hasUnboundUberNotice(orderId) {
      // Select only the identifiers needed to recognize legacy pending notifications, including URL-only notices.
      // New signed receipts already have uberOrderRoute; historical completed/refused entries never enter this scan.
      for (let start = 0; ; start += 500) {
        const rows = must(await db.from('fh_docs').select('event:data->body->>event_type,meta:data->body->meta,href:data->body->>resource_href')
          .eq('collection', 'webhook_inbox').in('key', ['received', 'processing', 'failed'])
          .eq('data->>channel', 'uber_eats').eq('data->>kind', 'uber').is('data->uberOrderRoute', null)
          .in('data->body->>event_type', ['orders.notification', 'orders.scheduled.notification'])
          .order('id').range(start, start + 499)) ?? [];
        if (rows.some((row) => {
          const ids = uberNotificationIds({ event_type: row.event, meta: row.meta, resource_href: row.href });
          return ids?.orderId === orderId;
        })) return true;
        if (rows.length < 500) return false;
      }
    },
    async replaceDocIfUnchanged(collection, doc, expected) {
      const row = { key: doc.key ?? null, at: doc.at ?? null, data: doc.data, updated_at: nowIso() };
      const result = await db.from('fh_docs').update(row)
        .eq('collection', collection).eq('id', doc.id).eq('data', JSON.stringify(expected)).select('id').maybeSingle();
      return Boolean(must(result));
    },
    async insertDocIfNew(collection, doc) {
      const res = await db.from('fh_docs').insert({
        collection, id: doc.id, key: doc.key ?? null, at: doc.at ?? null, data: doc.data, updated_at: nowIso(),
      });
      if (res.error?.code === '23505') return false;
      must(res);
      return true;
    },
    async insertMissingDocs(collection, docs) {
      const inserted = new Set<string>();
      for (let i = 0; i < docs.length; i += 500) {
        const rows = docs.slice(i, i + 500).map(d => ({ collection, id: d.id, key: d.key ?? null, at: d.at ?? null, data: d.data, updated_at: nowIso() }));
        const saved = must(await db.from('fh_docs').upsert(rows, { onConflict: 'collection,id', ignoreDuplicates: true }).select('id'));
        for (const row of saved ?? []) inserted.add(row.id);
      }
      return inserted;
    },
    async getDocSnapshot<T>(collection: string, id: string) {
      const row = must(await db.from('fh_docs').select('id,key,at,data,xmin,updated_at')
        .eq('collection', collection).eq('id', id).maybeSingle());
      if (!row) return null;
      return {
        doc: { id: row.id, key: row.key, at: row.at, data: row.data as T },
        version: `${row.xmin}|${row.updated_at}`,
      };
    },
    async replaceDocIfVersion(collection, doc, version) {
      // PostgreSQL changes xmin on every write, even when a legacy upsert reuses the same timestamp.
      // Pair it with updated_at because transaction IDs eventually wrap.
      const [transactionId, updatedAt] = version.split('|');
      if (!/^\d+$/.test(transactionId) || !updatedAt) return false;
      const rows = must(await db.from('fh_docs').update({
        key: doc.key ?? null, at: doc.at ?? null, data: doc.data, updated_at: nowIso(),
      }).eq('collection', collection).eq('id', doc.id).eq('xmin', transactionId).eq('updated_at', updatedAt).select('id'));
      return rows?.length === 1;
    },
    async deleteDocIfVersion(collection, id, version) {
      const [transactionId, updatedAt] = version.split('|');
      if (!/^\d+$/.test(transactionId) || !updatedAt) return false;
      const rows = must(await db.from('fh_docs').delete()
        .eq('collection', collection).eq('id', id).eq('xmin', transactionId).eq('updated_at', updatedAt).select('id'));
      return rows?.length === 1;
    },
    async replaceDocRevision(collection, doc, expectedRevision, expectedKey) {
      const row = { key: doc.key ?? null, at: doc.at ?? null, data: doc.data, updated_at: nowIso() };
      const update = db.from('fh_docs').update(row).eq('collection', collection).eq('id', doc.id).eq('key', expectedKey);
      const matching = expectedRevision === null ? update.is('data->>revision', null) : update.eq('data->>revision', expectedRevision);
      return Boolean(must(await matching.select('id').maybeSingle()));
    },
    async listDocs<T>(collection: string, filter: DocFilter = {}) {
      if (filter.ids?.length === 0) return [];
      const limit = filter.limit ?? 100_000;
      const out: Doc<T>[] = [];
      const keys = filter.keys?.length ? filter.keys : null;
      for (let from = 0; from < limit; from += 1000) {
        const to = Math.min(limit, from + 1000) - 1;
        let q = db.from('fh_docs').select('id,key,at,data').eq('collection', collection).order('at', { ascending: false, nullsFirst: false }).order('id').range(from, to);
        if (filter.reference !== undefined) q = q.eq('data->>reference', filter.reference);
        if (filter.since) q = q.gte('at', filter.since);
        if (filter.until) q = q.lt('at', filter.until);
        if (keys) q = q.in('key', keys.slice(0, 500));
        if (filter.reference !== undefined) q = q.eq('data->>reference', filter.reference);
        if (filter.ids) q = q.in('id', filter.ids);
        if (filter.kinds?.length) q = q.in('data->>kind', filter.kinds);
        if (filter.statuses?.length) q = q.in('data->>status', filter.statuses);
        const rows = (must(await q) ?? []) as Row[];
        out.push(...rows.map((r) => ({ id: r.id, key: r.key, at: r.at, data: r.data as T })));
        if (rows.length < to - from + 1) break;
      }
      return out;
    },
    async getDoc<T>(collection: string, id: string) {
      const r = must(await db.from('fh_docs').select('id,key,at,data').eq('collection', collection).eq('id', id).maybeSingle());
      return r ? { id: r.id, key: r.key, at: r.at, data: r.data as T } : null;
    },
    async deleteDocs(collection, ids, onlyIf) {
      for (let i = 0; i < ids.length; i += 500) {
        let query = db.from('fh_docs').delete().eq('collection', collection).in('id', ids.slice(i, i + 500));
        if (onlyIf) query = query.in('key', onlyIf.keys).lte('at', onlyIf.until);
        must(await query);
      }
    },
    async listUsers() {
      return ((must(await db.from('fh_users').select('*').order('username')) ?? []) as Row[]).map(rowToUser);
    },
    async getUser(username) {
      const data = must(await db.from('fh_users').select('*').eq('username', username.toLowerCase()).maybeSingle());
      return data ? rowToUser(data) : null;
    },
    async saveUser(u, expected) {
      const row = {
        username: u.username.toLowerCase(), name: u.name, role: u.role, locations: u.locations, email: u.email ? u.email.toLowerCase() : null, phone: u.phone || null,
        password_hash: u.passwordHash ?? null, pin_hash: u.pinHash ?? null, prefs: u.prefs ?? {}, active: u.active, last_login_at: u.lastLoginAt ?? null,
      };
      if (expected !== undefined) {
        const users = db.from('fh_users');
        const write = expected === null
          ? users.upsert(row, { onConflict: 'username', ignoreDuplicates: true })
          : users.update(row).eq('id', expected.id).eq('username', row.username).eq('role', expected.role)
            .eq('locations', `{${expected.locations.map(code => JSON.stringify(code)).join(',')}}`);
        const data = must(await write.select('*').maybeSingle());
        if (!data) throw new UserScopeChangedError();
        return rowToUser(data);
      }
      const data = must(await db.from('fh_users').upsert(row, { onConflict: 'username' }).select('*').single());
      return rowToUser(data);
    },
  };
  return repo;
}

let cached: FoodHubRepo | null = null;
export function getRepo(): FoodHubRepo {
  if (process.env.FOODHUB_FORCE_MEMORY === 'true' || !hasSupabaseEnv()) return memoryRepo;
  if (!cached) cached = supabaseRepo();
  return cached;
}
