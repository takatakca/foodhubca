import type { ChannelStore } from '../types';
import type { T } from '@/lib/i18n';

type SkipStatusStore = Pick<ChannelStore, 'channel' | 'channelStoreId' | 'locationCode' | 'brandName'> & { cloverMerchantId?: string | null; meta?: Record<string, unknown> };

export interface SkipStatusRequest {
  id: string;
  binding: string;
  online: boolean;
  untilMs: number | null;
  minutes: number;
  requestedAt: number;
  sendDeadline: number;
  phase: 'sending' | 'queued' | 'review';
  observedAt?: number;
}

// Only the failure responses documented for these JET endpoints establish a refusal.
export function skipStatusHttpRefused(httpStatus: number | undefined): boolean {
  return httpStatus === 400 || httpStatus === 403 || httpStatus === 404 || httpStatus === 429;
}

export function skipStatusBinding(store: SkipStatusStore): string {
  return JSON.stringify([store.channel, store.channelStoreId, store.locationCode, store.brandName, store.cloverMerchantId ?? null]);
}

export function skipStatusRequest(store: SkipStatusStore): SkipStatusRequest | undefined {
  const r = store.meta?.skipStatusRequest as SkipStatusRequest | undefined;
  return store.channel === 'skip' && r?.binding === skipStatusBinding(store) ? r : undefined;
}

export function pendingSkipStatus(store: SkipStatusStore): SkipStatusRequest | undefined {
  const r = skipStatusRequest(store);
  return r?.observedAt === undefined ? r : undefined;
}

export function skipStatusRequestText(t: T, store: SkipStatusStore, now = Date.now()): string | null {
  const request = pendingSkipStatus(store);
  if (!request) return null;
  if (request.phase === 'queued') return request.online
    ? t('Réouverture demandée à Skip', 'Reopening requested from Skip')
    : t('Pause demandée à Skip', 'Pause requested from Skip');
  if (request.phase === 'sending' && request.sendDeadline > now) return t('Envoi de la demande à Skip', 'Sending request to Skip');
  return t('Demande à vérifier dans Skip', 'Check the request in Skip');
}

/** Dispatching a newer request is explicit. Do not automatically reverse an unresolved manual instruction. */
export function skipStatusHeld(store: ChannelStore, now = Date.now()): boolean {
  const r = skipStatusRequest(store);
  return Boolean(r && (r.observedAt === undefined || (!r.online && !store.online && (r.untilMs === null || r.untilMs > now))));
}

export function skipNoticeOnline(payload: unknown): boolean | undefined {
  if (!payload || typeof payload !== 'object') return;
  const body = payload as { restaurantID?: unknown; status?: unknown; delivery?: { isOffline?: unknown }; collection?: { isOffline?: unknown } };
  if ('restaurantID' in body) {
    if (body.status === 'online' || body.status === 'offline') return body.status === 'online';
    return;
  }
  const delivery = body.delivery?.isOffline;
  const collection = body.collection?.isOffline;
  if ((delivery !== undefined && typeof delivery !== 'boolean') || (collection !== undefined && typeof collection !== 'boolean')) return;
  if (delivery === false || collection === false) return true;
  if (delivery === true && collection === true) return false;
}

export function skipNoticeTime(payload: unknown): number | undefined {
  if (!payload || typeof payload !== 'object') return;
  const body = payload as Record<string, unknown>;
  const at = 'restaurantId' in body ? body.lastChangedTimeStampUtc : body.happenedAt;
  if (typeof at !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(at)) return;
  const date = new Date(`${at.slice(0, 10)}T00:00:00Z`);
  const ms = Date.parse(at);
  if (Number.isFinite(ms) && ms <= Date.now() && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === at.slice(0, 10)) return ms;
}

/** A provider observation can resolve the desired state without attributing the change to a particular PUT. */
export function skipStatusObservation(store: ChannelStore, online: boolean, noticeAt: number | undefined): Partial<ChannelStore> {
  const pending = skipStatusRequest(store);
  if (!pending || pending.phase === 'sending' || noticeAt === undefined || noticeAt <= pending.requestedAt) return {};
  if (pending.observedAt !== undefined) {
    if (noticeAt <= pending.observedAt || pending.online === online) return {};
    const meta = { ...store.meta };
    delete meta.skipStatusRequest;
    return { meta };
  }
  if (pending.online !== online) return {};
  // Skip controls the new timed offline period through onlineAt. The previous local expiry belongs to an older action.
  return { pausedUntil: null, meta: { ...store.meta, skipStatusRequest: { ...pending, observedAt: noticeAt } } };
}
