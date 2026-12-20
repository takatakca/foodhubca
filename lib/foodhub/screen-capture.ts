// Automatic capture from a platform screen (owner's directive 2026-12-07, "tablette → Food Hub → Clover").
// The relay agent of a signed-in screen (deploy/screens/agent/order-capture.mjs) reads the orders the platform's own
// page loads and posts them here. Each one follows the same path as "Enter in Clover" typed by hand
// (lib/foodhub/screen-entry.ts): Clover order at the platform's price, accepted, recorded as paid with the platform
// tender, kitchen ticket requested, and the platform itself is never called (viaHub 'screen').
//   - OFF by default. FOODHUB_SCREEN_CAPTURE_CHANNELS lists the platforms captured ("doordash,ubereats,skip"). Reading
//     orders off a merchant screen by software can break a platform's merchant terms (account suspension risk): turning
//     it on is the owner's decision, platform by platform. A platform linked through Clover is always refused.
//   - Same order id as a hand entry (platform order number + store): captured, typed or re-sent, one Clover order.
//   - Nothing is lost: an order that cannot be placed (no store, no price, protected store) is kept under
//     Channels → Unparsed payloads with the reason.
//   - The agent only reads. It never clicks, accepts or types in the screen.
import { z } from 'zod';
import { logActivity } from './activity';
import { isViaClover } from './adapters/via-clover';
import { getCatalog } from './catalog';
import { CHANNEL_LABELS, round2 } from './config';
import { getBrandMenu } from './menu/shared';
import { modifierPriceFor, priceFor } from './menu/translate';
import { processIncomingOrder } from './pipeline';
import { getRepo } from './repo';
import { matchesOptionALabel, optionARoute } from './screen-kitchen';
import { isProtectedStore, normalizeOrderCode, screenEntryChannel } from './screen-entry';
import { SCREEN_ENTRY_PREFIX, screenEntryOrderId } from './screen-entry-id';
import { assertCaptureBinding, captureBindingSnapshot, ScreenCaptureBindingHold, type ScreenCaptureBinding } from './screen-capture-binding';
import { getScreen, screenProofSandbox, SCREEN_OFFLINE_AFTER_MS, type PlatformScreen } from './screens';
import { foodTaxes, locationProvince, type Province } from './taxes';
import type { ChannelKey, ChannelStore, MasterMenu, NormalizedOrder, OrderLine } from './types';
import { keepUnparsed } from './webhook-utils';

const NAMES: Record<string, ChannelKey> = { doordash: 'doordash', ubereats: 'uber_eats', uber_eats: 'uber_eats', uber: 'uber_eats', skip: 'skip', skipthedishes: 'skip' };

/** Platforms whose screens may be captured. Empty (the default) = capture is off. */
export function captureChannels(env: Record<string, string | undefined> = process.env): ChannelKey[] {
  const list = (env.FOODHUB_SCREEN_CAPTURE_CHANNELS ?? '').split(',').map((x) => NAMES[x.trim().toLowerCase().replace(/[^a-z_]/g, '')]).filter(Boolean);
  return [...new Set(list)].filter((ch) => !isViaClover(ch));
}

const money = z.number().min(0).max(5000);
const capturedLine = z.object({
  name: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(50).default(1),
  unitPrice: money.optional(),
  note: z.string().trim().max(200).optional(),
  modifiers: z.array(z.object({ name: z.string().trim().min(1).max(120), quantity: z.number().int().min(1).max(20).default(1), unitPrice: money.optional() })).max(30).default([]),
});
export const capturedOrderSchema = z.object({
  code: z.string().max(60),
  /** The platform's own store id, or the store name the screen shows (one account often shows several stores). */
  storeId: z.string().trim().max(60).optional(),
  storeName: z.string().trim().max(120).optional(),
  customerName: z.string().trim().max(40).optional(),
  fulfillment: z.enum(['delivery', 'pickup']).default('delivery'),
  note: z.string().trim().max(200).optional(),
  placedAt: z.string().max(40).optional(),
  tax: money.optional(),
  lines: z.array(capturedLine).min(1).max(60),
});
export type CapturedOrder = z.infer<typeof capturedOrderSchema>;
// A proof deliberately lacks "orders". Older hubs strip unknown fields and would otherwise
// handle it as a real capture during mixed-version operation. Never accept a hybrid envelope.
const target = { screenId: z.string().min(1).max(64), bindingRevision: z.string().max(64).nullish() };
export const captureSchema = z.object({ ...target, orders: z.array(z.unknown()).min(1).max(20),
  proof: z.never().optional(), proofOrder: z.never().optional() });
const proofLine = 'TEST 0 $ - NE PAS PREPARER / DO NOT PREPARE';
const proofNote = 'TEST 0 $ - PREUVE WEBHOOK FOOD HUB - NE PAS PREPARER';
const proofRequest = z.object({ ...target, proof: z.literal(true),
  proofOrder: z.object({
    code: z.string().regex(/^[A-Z0-9-]{3,30}$/),
    storeId: z.string().trim().min(1).max(60).optional(),
    storeName: z.string().trim().min(1).max(120).optional(),
    customerName: z.literal('TEST'), fulfillment: z.literal('pickup'), note: z.literal(proofNote),
    placedAt: z.string().datetime(), tax: z.literal(0),
    lines: z.tuple([z.object({ name: z.literal(proofLine), quantity: z.literal(1), unitPrice: z.literal(0) }).strict()]),
  }).strict().refine(o => Boolean(o.storeId || o.storeName)),
}).strict().transform(({ proofOrder, ...rest }) => ({ ...rest, orders: [proofOrder] }));
const incoming = z.union([captureSchema, proofRequest]);

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The one entry whose name matches (accents, case and punctuation ignored). Two matches = no match: never guess. */
function byName<T extends { name: string }>(list: T[], name: string): T | undefined {
  const key = fold(name);
  const hits = key ? list.filter((x) => fold(x.name) === key) : [];
  return hits.length === 1 ? hits[0] : undefined;
}

export interface CaptureContext {
  channel: ChannelKey;
  store: Pick<ChannelStore, 'channelStoreId' | 'brandName'>;
  menu: MasterMenu | null;
  province: Province;
  screen: Pick<PlatformScreen, 'id' | 'name'>;
  binding?: ScreenCaptureBinding;
  now?: number;
}

/** The Food Hub order a captured order becomes. Pure. The screen's price wins; the menu's price fills a missing one. */
export function buildCapturedOrder(input: CapturedOrder, ctx: CaptureContext): { order: NormalizedOrder } | { error: string } {
  const code = normalizeOrderCode(input.code);
  if (!code) return { error: 'Order number not usable (letters and digits, 3 or more).' };
  const items = ctx.menu?.items ?? [];
  const mods = (ctx.menu?.modifierGroups ?? []).flatMap((g) => g.modifiers);
  const lines: OrderLine[] = [];
  for (const [n, l] of input.lines.entries()) {
    const item = byName(items, l.name);
    if (!item && typeof l.unitPrice !== 'number') return { error: `Line ${n + 1} ("${l.name}") is not on the menu and the screen gave no price.` };
    const modifiers = l.modifiers.map((m) => {
      const mod = byName(mods, m.name);
      return { ...(mod ? { externalId: mod.ref } : {}), name: mod?.name ?? m.name, quantity: m.quantity,
        unitPrice: round2(typeof m.unitPrice === 'number' ? m.unitPrice : mod ? modifierPriceFor(mod, ctx.channel, ctx.menu) : 0) };
    });
    const unitPrice = round2(typeof l.unitPrice === 'number' ? l.unitPrice : priceFor(item!, ctx.channel, ctx.menu));
    const each = unitPrice + modifiers.reduce((s, m) => s + m.unitPrice * m.quantity, 0);
    lines.push({ ...(item ? { externalId: item.ref } : {}), name: item?.name ?? l.name, quantity: l.quantity, unitPrice, total: round2(each * l.quantity), ...(l.note ? { notes: l.note } : {}), modifiers });
  }
  const subtotal = round2(lines.reduce((s, l) => s + l.total, 0));
  const tax = round2(typeof input.tax === 'number' ? input.tax : foodTaxes(ctx.province, subtotal).tax);
  const label = CHANNEL_LABELS[ctx.channel];
  const who = input.customerName?.trim();
  const placed = Date.parse(input.placedAt ?? '');
  const now = ctx.now ?? Date.now();
  // A clock far from ours (wrong time zone on the screen) would hide the order or break its deadline: use our clock.
  const placedAt = Number.isFinite(placed) && Math.abs(placed - now) < 6 * 3_600_000 ? placed : now;
  return {
    order: {
      channel: ctx.channel, marketplace: ctx.channel,
      externalOrderId: screenEntryOrderId(code, ctx.store.channelStoreId),
      displayId: code, channelStoreId: ctx.store.channelStoreId, brandName: ctx.store.brandName,
      customerName: who || undefined, fulfillment: input.fulfillment,
      placedAt: new Date(placedAt).toISOString(), currency: 'CAD',
      subtotal, tax, deliveryFee: 0, tip: 0, discount: 0, total: round2(subtotal + tax),
      notes: [`${label.toUpperCase()} #${code}`, who ? who.toUpperCase() : null, 'CAPTÉE DE L’ÉCRAN / CAPTURED FROM SCREEN', input.note || null].filter(Boolean).join(' | '),
      lines, viaHub: 'screen',
      raw: { source: 'screen_capture', code, screenId: ctx.screen.id, screenName: ctx.screen.name, ...(ctx.binding ? { captureBinding: ctx.binding } : {}) },
    },
  };
}

/** The store a captured order belongs to: by the platform's store id, by the name the screen shows, or the only one. */
export function captureStore(stores: ChannelStore[], o: Pick<CapturedOrder, 'storeId' | 'storeName'>): ChannelStore | undefined {
  const byId = o.storeId ? stores.find((s) => s.channelStoreId === o.storeId) : undefined;
  if (o.storeId && !byId) return undefined;
  // Two NDG stores use the same brand. Require the provider ID for every Option A
  // capture. An optional label must agree with that exact brand or official store name.
  if (stores.some(optionARoute)) {
    if (!byId) return undefined;
    const row = optionARoute(byId);
    if (!row || row.locationCode !== byId.locationCode || row.brandName !== byId.brandName) return undefined;
    if (o.storeName && !matchesOptionALabel(byId, fold(o.storeName), fold)) return undefined;
    return byId;
  }
  if (o.storeName) {
    const key = fold(o.storeName);
    const hits = stores.filter((s) => fold(s.brandName) === key || (key.length > 3 && (key.includes(fold(s.brandName)) || fold(s.brandName).includes(key))));
    // A supplied identity is evidence, not an optional hint: contradictory/unknown names never fall back.
    return hits.length === 1 && (!byId || byId.channelStoreId === hits[0].channelStoreId) ? hits[0] : undefined;
  }
  return byId ?? (stores.length === 1 ? stores[0] : undefined);
}

// ---- What the console shows per screen (Stores → Platform screens): is capture on, and the last order it entered ----

const CAPTURES = 'screen_captures';
/** The last order a screen's capture entered. Written with the order itself; one document per screen. */
export interface LastCapture { at: string; code: string; orderId: string; inClover: boolean }
type StoredCapture = LastCapture & { screenId: string; bindingRevision: string | null; destinationRevision?: string };

/**
 * on             — Food Hub allows the platform and a fresh web agent reports a reader on a confirmed order view;
 * waiting_reader — Food Hub allows it, the agent's reader is not running (no rule on the relay host, an agent older
 *                  than 1.5, or no signal): nothing is captured;
 * off            — the owner's switch does not list this platform (or it is linked through Clover, or "other").
 */
export type CaptureState = 'on' | 'waiting_reader' | 'off';
export interface ScreenCaptureInfo { state: CaptureState; last: LastCapture | null }

export function captureState(screen: Pick<PlatformScreen, 'platform' | 'captureReader' | 'bindingConfirmationId' | 'lastSeenAt' | 'mode' | 'state' | 'foregroundUncertain' | 'orderCountUncertain' | 'pageHost'>, channels: ChannelKey[] = captureChannels(), now = Date.now()): CaptureState {
  const channel = screenEntryChannel(screen.platform);
  if (!channel || !channels.includes(channel)) return 'off';
  // An agent that stopped reporting reads nothing, whatever it said last.
  const age = screen.lastSeenAt ? now - Date.parse(screen.lastSeenAt) : NaN;
  const live = age >= 0 && age <= SCREEN_OFFLINE_AFTER_MS;
  const orderView = screen.mode === 'web' && screen.state === 'ok' && !!screen.pageHost
    && screen.foregroundUncertain === false && screen.orderCountUncertain === false;
  return live && orderView && screen.captureReader === 'on' && !screen.bindingConfirmationId ? 'on' : 'waiting_reader';
}

/** Per screen id. `null` for the whole answer = the captures could not be read (the console then says nothing false). */
export async function screenCaptureInfo(screens: PlatformScreen[], now = Date.now()): Promise<Record<string, ScreenCaptureInfo> | null> {
  const channels = captureChannels();
  let docs: Array<{ id: string; data: StoredCapture }>;
  try { docs = await getRepo().listDocs<StoredCapture>(CAPTURES, { limit: 200 }); } catch { return null; }
  const byScreen = new Map(docs.map((d) => [d.id, d.data]));
  const rows = await Promise.all(screens.map(async (s): Promise<[string, ScreenCaptureInfo]> => {
    const c = byScreen.get(s.id);
    const state = captureState(s, channels, now);
    // A store or POS can move without an edit to the screen. Do not carry a former merchant's
    // receipt forward, including legacy rows which cannot establish their original destination.
    const candidate = c?.screenId === s.id && c.destinationRevision && !s.bindingConfirmationId
      && (c.bindingRevision ?? null) === (s.bindingRevision ?? null);
    if (!candidate && state !== 'on') return [s.id, { state, last: null }];
    const snapshot = await captureBindingSnapshot(s).catch(() => null);
    const routed = !!snapshot?.destinations.length && snapshot.destinations.every((d) => !!d.merchantId);
    const mine = candidate && snapshot && c.destinationRevision === snapshot.bindingRevision ? c : null;
    return [s.id, {
      state: state === 'on' && !routed ? 'waiting_reader' : state,
      last: mine ? { at: mine.at, code: mine.code, orderId: mine.orderId, inClover: mine.inClover } : null,
    }];
  }));
  return Object.fromEntries(rows);
}

export interface CaptureResult { code: string | null; status: 'entered' | 'duplicate' | 'kept'; reason?: string; orderId?: string; inClover?: boolean }
export type CaptureOutcome = { ok: true; results: CaptureResult[] } | { ok: false; status: number; error: string };

/** Takes the orders one screen's agent captured. Each is entered once, or kept with the reason. */
export async function captureScreenOrders(body: unknown, now = Date.now()): Promise<CaptureOutcome> {
  const parsed = incoming.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: 'Invalid capture: { screenId, orders: [...] } expected.' };
  const proof = parsed.data.proof === true;
  // Recognize the reserved legacy fixture before routing or persisting any member of the batch.
  if (!proof && parsed.data.orders.some(raw => (raw as { note?: unknown } | null)?.note === proofNote)) {
    return { ok: false, status: 400, error: 'Use the isolated proof protocol.' };
  }
  if (proof && !screenProofSandbox()) {
    return { ok: false, status: 409, error: 'Screen proof requires the memory repository, Clover sandbox, retry timer off and payment recording off.' };
  }
  const screen = await getScreen(parsed.data.screenId);
  if (!screen) return { ok: false, status: 404, error: 'Unknown screen: add it in Stores → Platform screens.' };
  const channel = screenEntryChannel(screen.platform);
  if (!channel || !captureChannels().includes(channel)) {
    return { ok: false, status: 409, error: `Capture is off for this screen's platform (FOODHUB_SCREEN_CAPTURE_CHANNELS${channel && isViaClover(channel) ? '; linked through Clover: its orders already reach Clover' : ''}).` };
  }
  if (screen.bindingConfirmationId) return { ok: false, status: 409, error: 'This screen was reassigned: a manager must confirm it in Stores → Platform screens first.' };

  const snapshot = await captureBindingSnapshot(screen);
  if (snapshot.blocked) {
    return { ok: false, status: 409, error: 'Capture paused. Verify the assigned provider IDs, kitchen and dedicated Clover register.' };
  }
  if (!parsed.data.bindingRevision || parsed.data.bindingRevision !== snapshot.bindingRevision) {
    return { ok: false, status: 409, error: 'Missing or stale capture binding. Refresh the relay assignment before observing another request.' };
  }

  const repo = getRepo();
  const stores = snapshot.stores;
  if (proof && (!stores[0]?.cloverMerchantId?.trim() || !stores.every(s => s.cloverMerchantId === stores[0].cloverMerchantId))) {
    return { ok: false, status: 409, error: 'Proof needs one explicitly mapped sandbox register.' };
  }
  const catalog = await getCatalog();
  const results: CaptureResult[] = [];
  for (const raw of parsed.data.orders) {
    const one = capturedOrderSchema.safeParse(raw);
    const code = normalizeOrderCode((raw as { code?: unknown } | null)?.code);
    const keep = async (reason: string) => {
      if (!proof) await keepUnparsed(channel, { source: 'screen_capture', screenId: screen.id, order: raw as Record<string, unknown> }, `Screen capture (${screen.name}): ${reason}`, code);
      results.push({ code, status: 'kept', reason });
    };
    if (!one.success || !code) { await keep('the captured order is incomplete (number, at least one dish with a name).'); continue; }
    if (one.data.storeId && isProtectedStore(one.data.storeId)) { await keep('protected store: nobody acts on it from Food Hub.'); continue; }
    const store = captureStore(stores, one.data);
    if (!store) { await keep(stores.length ? 'the store (brand) of this order could not be told apart on this screen.' : `no ${CHANNEL_LABELS[channel]} store is mapped to this screen's kitchen (Stores → Mapping).`); continue; }
    const existing = await repo.findOrder(channel, screenEntryOrderId(code, store.channelStoreId));
    const legacy = existing ? null : await repo.findOrder(channel, `${SCREEN_ENTRY_PREFIX}${code}`);
    if (existing || (legacy?.viaHub === 'screen' && legacy.channelStoreId === store.channelStoreId)) { results.push({ code, status: 'duplicate' }); continue; }
    const menu = await getBrandMenu(store.brandName, undefined, { allDishes: true });
    const destination = snapshot.destinations.find((entry) => entry.channelStoreId === store.channelStoreId)!;
    const binding: ScreenCaptureBinding = { v: 1, screenId: screen.id, revision: snapshot.bindingRevision, ...destination };
    const built = buildCapturedOrder(one.data, { channel, store, menu, province: locationProvince(catalog.locations.find((l) => l.code === store.locationCode)), screen, binding, now });
    if ('error' in built) { await keep(built.error); continue; }
    try { await assertCaptureBinding(built.order); }
    catch (error) {
      if (!(error instanceof ScreenCaptureBindingHold)) throw error;
      await keep(error.message); continue;
    }
    if (proof && (!screenProofSandbox() || built.order.total !== 0 || built.order.subtotal !== 0 || built.order.tax !== 0)) {
      return { ok: false, status: 409, error: 'Proof is no longer isolated or zero priced.' };
    }
    const out = await processIncomingOrder(built.order);
    if (out.duplicate) { results.push({ code, status: 'duplicate' }); continue; }
    const saved = await repo.getOrder(out.order.id);
    // A local order can retain a Clover ID while a receipt conflict is on hold.
    // Require persisted evidence for the chosen order and register on every path.
    const confirmed = Boolean(saved?.posOrderId?.trim() && !saved.posError
      && destination.merchantId && saved.timeline?.posMerchantId === destination.merchantId
      && saved.displayId === code && saved.channelStoreId === store.channelStoreId);
    if (proof) {
      // Leave the real reader's last-capture record and event stream untouched.
      const inClover = confirmed && saved?.total === 0;
      results.push({ code, status: 'entered', orderId: saved?.id, inClover });
      continue;
    }
    const order = saved ?? out.order;
    await repo.addEvent(order.id, 'screen_capture', { message: `Captured from the screen "${screen.name}" (${screen.id})`, screenId: screen.id });
    const inClover = confirmed;
    await logActivity({ actor: `Screen ${screen.name}`, source: 'automation', kind: 'order', action: 'screen_capture', status: inClover ? 'success' : 'failed', channel, brandName: order.brandName, locationCode: order.locationCode, orderId: order.id,
      summary: `${CHANNEL_LABELS[channel]} #${code} captured from the screen "${screen.name}": ${order.lines.length} line(s), ${order.total.toFixed(2)} $${inClover ? ', in Clover' : `, Clover receipt unconfirmed (${order.posError ?? out.pos?.error ?? 'verify the register'})`}` });
    // For the console only; the order is already entered, so a failed note changes nothing.
    await repo.putDocs<StoredCapture>(CAPTURES, [{ id: screen.id, key: screen.locationCode, at: order.createdAt,
      data: { screenId: screen.id, bindingRevision: screen.bindingRevision ?? null, destinationRevision: snapshot.bindingRevision, at: order.createdAt, code, orderId: order.id, inClover } }]).catch(() => undefined);
    results.push({ code, status: 'entered', orderId: order.id, inClover });
  }
  return { ok: true, results };
}
