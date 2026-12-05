import { NextResponse, type NextRequest } from 'next/server';
import { skipAdapter } from '@/lib/foodhub/adapters/skip';
import { logActivity } from '@/lib/foodhub/activity';
import { nowIso } from '@/lib/foodhub/config';
import { getRepo } from '@/lib/foodhub/repo';
import { skipNoticeOnline, skipNoticeTime, skipStatusBinding, skipStatusObservation, skipStatusRequest } from '@/lib/foodhub/store-availability/skip-status-request';
import type { PlatformStatus } from '@/lib/foodhub/types';
import { background, parseJson, unauthorized } from '@/lib/foodhub/webhook-utils';
import { readTextOr413 } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface NoticeTime { wholeSecondMs: number; fraction: string }
interface OfflineNotice { restaurantId: string; offline: boolean; at: NoticeTime | null }

function noticeTime(timestamp: unknown): NoticeTime | null {
  if (typeof timestamp !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d+))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(timestamp);
  if (!match) return null;
  const [, date, clock, fraction = '', zone] = match;
  const day = new Date(`${date}T00:00:00Z`);
  // JavaScript accepts inputs such as February 30 by rolling them into March.
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  const wholeSecondMs = Date.parse(`${date}T${clock}${zone}`);
  // Removing trailing zeroes makes fractions directly comparable at any precision.
  let digits = fraction.length;
  while (digits > 0 && fraction[digits - 1] === '0') digits--;
  return Number.isFinite(wholeSecondMs) ? { wholeSecondMs, fraction: fraction.slice(0, digits) } : null;
}

function isNewer(incoming: NoticeTime, saved: NoticeTime): boolean {
  return incoming.wholeSecondMs > saved.wholeSecondMs
    || (incoming.wholeSecondMs === saved.wholeSecondMs && incoming.fraction > saved.fraction);
}

function serviceOffline(service: unknown): unknown {
  return service && typeof service === 'object' && 'isOffline' in service ? service.isOffline : undefined;
}

function offlineNotice(payload: unknown): OfflineNotice | null {
  if (!payload || typeof payload !== 'object') return null;
  const body = payload as Record<string, unknown>;
  if ('restaurantID' in body) {
    if ('restaurantId' in body || 'lastChangedTimeStampUtc' in body || 'delivery' in body || 'collection' in body) return null;
    if (typeof body.restaurantID !== 'string' || !body.restaurantID.trim() || (body.status !== 'online' && body.status !== 'offline')) return null;
    if (!body.reason || typeof body.reason !== 'object' || !('code' in body.reason)
        || typeof body.reason.code !== 'string' || !body.reason.code.trim()) return null;
    const at = noticeTime(body.happenedAt);
    return at ? { restaurantId: body.restaurantID, offline: body.status === 'offline', at } : null;
  }
  if ('status' in body || 'happenedAt' in body) return null;
  if (!body.restaurantId || (typeof body.restaurantId !== 'string' && typeof body.restaurantId !== 'number')) return null;
  const offline = Boolean(serviceOffline(body.delivery)) && serviceOffline(body.collection) !== false;
  return { restaurantId: String(body.restaurantId), offline, at: noticeTime(body.lastChangedTimeStampUtc) };
}

function savedNoticeTime(payload: unknown): NoticeTime | null {
  if (!payload || typeof payload !== 'object') return null;
  const body = payload as Record<string, unknown>;
  // Earlier versions stored any signed lowercase-ID payload, including extra fields.
  if ('restaurantId' in body) return noticeTime(body.lastChangedTimeStampUtc);
  return 'restaurantID' in body ? noticeTime(body.happenedAt) : null;
}

// JET Connect Restaurant Temporarily Offline Notification and earlier per-service notices.
// Echo the signed notice, and preserve the original kitchen and any manual status request.
export async function POST(req: NextRequest) {
  const read = await readTextOr413(req);
  if ('response' in read) return read.response;
  const raw = read.text;
  if (!skipAdapter.verifyWebhook(req.headers, raw)) return unauthorized('skip');
  const body = parseJson(raw);
  const notice = offlineNotice(body);
  if (!notice) return NextResponse.json({ error: 'Invalid Skip store status notification' }, { status: 400 });
  const { restaurantId, offline, at: incoming } = notice;
  background(`skip offline ${restaurantId}`, async () => {
    const repo = getRepo();
    const original = await repo.findStore('skip', restaurantId);
    if (!original) return;
    const observedAt = noticeTime(new Date(Date.now()).toISOString())!;
    if (incoming && isNewer(incoming, observedAt)) return;
    const noticeAt = skipNoticeTime(body);
    if (noticeAt === undefined && typeof body.lastChangedTimeStampUtc === 'string' && Date.parse(body.lastChangedTimeStampUtc) > Date.now()) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const store = attempt === 0 ? original : await repo.getStore(original.id);
      if (!store || skipStatusBinding(store) !== skipStatusBinding(original)) return;
      const earlier = savedNoticeTime(store.meta.skipOfflineNotice);
      // A future timestamp saved by an older release cannot suppress a current provider observation.
      if (earlier && !isNewer(earlier, observedAt) && (!incoming || !isNewer(incoming, earlier))) return;
      if (skipStatusRequest(store) && (noticeAt === undefined || skipNoticeOnline(body) !== !offline)) return;
      const observation = skipStatusObservation(store, !offline, noticeAt);
      const saved = await repo.updateStore(store.id, {
        ...observation,
        online: !offline,
        lastStatusSource: 'skip:platform',
        meta: {
          ...(observation.meta ?? store.meta),
          platformStatus: { state: offline ? 'paused' : 'online', detail: offline ? 'Taken offline by SkipTheDishes' : undefined, until: null, checkedAt: nowIso(), source: 'webhook' } satisfies PlatformStatus,
          skipOfflineNotice: body,
        },
      }, store);
      if (!saved) continue;
      if (store.online === offline) {
        await logActivity({ actor: 'SkipTheDishes', source: 'platform', kind: 'store_status', action: offline ? 'platform_paused' : 'platform_online', status: offline ? 'info' : 'success',
          channel: 'skip', brandName: store.brandName, locationCode: store.locationCode, storeId: store.id,
          summary: `${store.brandName} · ${store.locationCode} on SkipTheDishes ${offline ? 'taken offline by Skip' : 'back online'}` });
      }
      return;
    }
    throw new Error('Skip store status could not be saved after concurrent changes');
  }, { channel: 'skip', body, reference: restaurantId, kind: 'store_status' });
  return NextResponse.json(body, { status: 200 });
}
