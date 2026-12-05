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

// JET Connect "Restaurant Temporarily Offline Notification":
// { restaurantId, lastChangedTimeStampUtc, delivery: { isOffline }, collection: { isOffline } }
// Skip can take a store offline on its side (e.g. too many missed orders) — this keeps Food Hub in sync.
// JET expects 200 and the same payload back as the acknowledgement.
export async function POST(req: NextRequest) {
  const read = await readTextOr413(req);
  if ('response' in read) return read.response;
  const raw = read.text;
  if (!skipAdapter.verifyWebhook(req.headers, raw)) return unauthorized('skip');
  const body = parseJson(raw);
  if (!body?.restaurantId) return NextResponse.json({ error: 'restaurantId missing' }, { status: 400 });
  background(`skip offline ${body.restaurantId}`, async () => {
    const repo = getRepo();
    const original = await repo.findStore('skip', String(body.restaurantId));
    if (!original) return;
    const offline = Boolean(body.delivery?.isOffline) && body.collection?.isOffline !== false;
    const noticeAt = skipNoticeTime(body);
    if (noticeAt === undefined && typeof body.lastChangedTimeStampUtc === 'string' && Date.parse(body.lastChangedTimeStampUtc) > Date.now()) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const store = attempt === 0 ? original : await repo.getStore(original.id);
      if (!store || skipStatusBinding(store) !== skipStatusBinding(original)) return;
      const earlier = skipNoticeTime(store.meta.skipOfflineNotice);
      if (noticeAt !== undefined && earlier !== undefined && noticeAt <= earlier) return;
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
  }, { channel: 'skip', body, reference: String(body.restaurantId), kind: 'store_status' });
  return NextResponse.json(body, { status: 200 });
}
