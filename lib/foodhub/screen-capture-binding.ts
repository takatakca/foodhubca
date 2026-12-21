// A capture's destination is chosen once, before its asynchronous body/menu processing. The persisted context is
// never refreshed during replay. Revalidation narrows the race before each HTTP attempt; it is not a distributed
// transaction with the screen/mapping editor or Clover. A receipt returned after a remap must always be retained.
import { createHash } from 'node:crypto';
import { defaultCloverMerchant } from './pos/clover';
import { ScreenCaptureBindingHold, withCloverDispatchGuard } from './pos/clover-dispatch';
import { getRepo } from './repo';
import { blockedScreenKitchen, isCounterScreen, isOptionAKitchen } from './screen-kitchen';
import { maybeInClover } from './order-retry';
import type { PlatformScreen } from './screens';
import type { ChannelKey, NormalizedOrder, StoredOrder } from './types';

export { ScreenCaptureBindingHold } from './pos/clover-dispatch';

export const CAPTURE_RECEIPT_HOLD = 'Un autre reçu Clover est déjà associé à cette commande. Vérifiez les reçus et la caisse d’origine avant de continuer. / Another Clover receipt is already linked to this order. Review the receipts and the original register before continuing.';
export const CAPTURE_RECEIPT_PENDING = 'Clover a confirmé un reçu, mais son rattachement n’a pas pu être enregistré. Vérifiez le reçu et la caisse d’origine avant de continuer. / Clover confirmed a receipt, but its link could not be saved. Review the receipt and the original register before continuing.';
export function isCaptureReceiptHold(error: unknown): error is string { return error === CAPTURE_RECEIPT_HOLD || error === CAPTURE_RECEIPT_PENDING; }

export interface CaptureDestination {
  channel: ChannelKey;
  channelStoreId: string;
  brandName: string;
  locationCode: string;
  merchantId: string | null;
}
export interface ScreenCaptureBinding extends CaptureDestination {
  v: 1;
  screenId: string;
  revision: string;
}

/** Only automatic capture uses this protocol. Manual screen entry keeps its existing routing and settlement. */
export function isScreenCapture(order: Pick<NormalizedOrder, 'viaHub' | 'raw'>): boolean {
  return order.viaHub === 'screen' && !!order.raw && typeof order.raw === 'object'
    && (order.raw as { source?: unknown }).source === 'screen_capture';
}

export function captureBinding(order: Pick<NormalizedOrder, 'viaHub' | 'raw'>): ScreenCaptureBinding | null {
  if (!isScreenCapture(order)) return null;
  const b = (order.raw as { captureBinding?: ScreenCaptureBinding }).captureBinding;
  return b?.v === 1 && typeof b.screenId === 'string' && /^[a-f0-9]{64}$/.test(b.revision)
    && ['doordash', 'uber_eats', 'skip'].includes(b.channel) && typeof b.channelStoreId === 'string'
    && typeof b.brandName === 'string' && typeof b.locationCode === 'string'
    && (b.merchantId === null || typeof b.merchantId === 'string') ? b : null;
}

/** Includes creation/platform/account changes and store-only remaps; observational heartbeat fields are excluded. */
export async function captureBindingSnapshot(screen: PlatformScreen) {
  // These readers also serve the intake pipeline; defer their graph until the adapters have initialized.
  const { screenEntryChannel, screenEntryStores } = await import('./screen-entry');
  const channel = screenEntryChannel(screen.platform);
  const checkKitchen = channel === 'uber_eats' || (channel && (isCounterScreen(screen.id) || isOptionAKitchen(screen.locationCode)));
  const inventory = checkKitchen ? await getRepo().listStores() : undefined;
  const selected = await screenEntryStores(screen, inventory);
  const blocked = inventory ? blockedScreenKitchen(screen, selected, inventory) : false;
  const stores = blocked ? [] : selected;
  const fallback = stores.some((store) => !store.cloverMerchantId) ? await defaultCloverMerchant({ requireRead: true }) : null;
  const destinations: CaptureDestination[] = stores.map((store) => ({ channel: store.channel, channelStoreId: store.channelStoreId,
    brandName: store.brandName, locationCode: store.locationCode, merchantId: store.cloverMerchantId || fallback || null }))
    .sort((a, b) => a.channelStoreId.localeCompare(b.channelStoreId));
  const bindingRevision = createHash('sha256').update(JSON.stringify({
    v: 1, id: screen.id, createdAt: screen.createdAt, platform: screen.platform, locationCode: screen.locationCode,
    viewUrl: screen.viewUrl, storeIds: [...new Set(screen.storeIds ?? [])].sort(),
    revision: screen.bindingRevision ?? null, confirmation: screen.bindingConfirmationId ?? null, destinations,
  })).digest('hex');
  return { bindingRevision, channel, stores, destinations, blocked };
}

export async function assertCaptureBinding(order: NormalizedOrder, merchantId?: string | null): Promise<void> {
  if (!isScreenCapture(order)) return;
  try { await verifyCaptureBinding(order, merchantId); }
  catch (error) {
    if (error instanceof ScreenCaptureBindingHold) throw error;
    throw new ScreenCaptureBindingHold('Vérification de la caisse indisponible. Vérifiez la commande d’origine avant de continuer. / Register verification is unavailable. Review the original order before continuing.');
  }
}

async function verifyCaptureBinding(order: NormalizedOrder, merchantId?: string | null): Promise<void> {
  // A different worker may have recorded a receipt conflict after this async scope started.
  const latest = 'id' in order && typeof order.id === 'string' ? await getRepo().getOrder(order.id) : null;
  const receiptHold = latest ? latest.posError : 'posError' in order ? order.posError : undefined;
  if (isCaptureReceiptHold(receiptHold)) throw new ScreenCaptureBindingHold(receiptHold);
  const b = captureBinding(order);
  if (!b || !b.merchantId || (merchantId !== undefined && merchantId !== b.merchantId)
      || order.channel !== b.channel || order.channelStoreId !== b.channelStoreId || order.brandName !== b.brandName
      || ('locationCode' in order && order.locationCode !== b.locationCode)) throw new ScreenCaptureBindingHold();
  const { getScreen, sameScreenBinding } = await import('./screens');
  const screen = await getScreen(b.screenId);
  if (!screen || screen.bindingConfirmationId) throw new ScreenCaptureBindingHold();
  const snapshot = await captureBindingSnapshot(screen);
  if (snapshot.blocked || snapshot.bindingRevision !== b.revision) throw new ScreenCaptureBindingHold();
  const latestScreen = await getScreen(b.screenId);
  if (!latestScreen || !sameScreenBinding(screen, latestScreen)) throw new ScreenCaptureBindingHold();
}

/** Original-register GETs remain available to reconcile an uncertain creation; every new mutation must be current. */
export function withCaptureBinding<T>(order: NormalizedOrder, run: () => Promise<T>): Promise<T> {
  if (!isScreenCapture(order)) return withCloverDispatchGuard(undefined, run);
  const original = captureBinding(order);
  return withCloverDispatchGuard(async ({ url, method }) => {
    const match = new URL(url).pathname.match(/\/merchants\/([^/]+)(?:\/|$)/);
    const merchantId = match ? decodeURIComponent(match[1]) : null;
    if (!original?.merchantId || merchantId !== original.merchantId) throw new ScreenCaptureBindingHold();
    if (method !== 'GET' && method !== 'HEAD') await assertCaptureBinding(order, merchantId);
  }, run);
}

/** Record a hold without replacing the original receipt, identity, payment, uncertainty or claim fields. */
export async function holdCapturedOrder(order: StoredOrder, error: string, opts: { uncertain?: boolean; failure?: boolean } = {}): Promise<StoredOrder> {
  const repo = getRepo();
  for (let attempt = 0; attempt < 8; attempt++) {
    const latest = await repo.getOrder(order.id) ?? order;
    if (opts.failure && latest.posOrderId) return latest; // A delayed failure cannot replace a confirmed receipt.
    const prior = latest.timeline?.posRetry;
    const priorKey = JSON.stringify(prior);
    const priority = isCaptureReceiptHold(latest.posError);
    const reason = priority ? latest.posError! : error;
    const current = await repo.patchOrder(order.id, { posRetry: { ...prior, attempts: prior?.attempts ?? 0,
      nextAt: opts.failure && !priority ? prior?.nextAt ?? null : null,
      lastError: reason, ...(opts.uncertain || maybeInClover(latest) ? { uncertain: true } : {}) } }, { posError: reason },
    (fresh) => JSON.stringify(fresh.timeline?.posRetry) === priorKey && fresh.posError === latest.posError && fresh.posOrderId === latest.posOrderId);
    if (!current) continue; // A concurrent retry/receipt keeps its claim and uncertainty; reread before merging.
    if ((!opts.failure || priority) && latest.posError !== reason) await repo.addEvent(order.id, 'needs_attention', { reason, source: 'screen_capture_binding' });
    return current;
  }
  throw new Error('La mise en attente n’a pas pu être enregistrée sans remplacer une mise à jour en cours. Vérifiez le reçu d’origine. / The hold could not be saved without replacing a concurrent update. Verify the original receipt.');
}

/** Non-throwing boundary for follow-up effects (printing, acceptance, settlement). */
export async function captureBindingHold(order: StoredOrder): Promise<StoredOrder | null> {
  if (!isScreenCapture(order)) return null;
  try { await assertCaptureBinding(order); return null; }
  catch (error) {
    if (!(error instanceof ScreenCaptureBindingHold)) throw error;
    return holdCapturedOrder(order, error.message);
  }
}
