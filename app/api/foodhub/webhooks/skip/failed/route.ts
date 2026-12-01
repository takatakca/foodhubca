import { NextResponse, type NextRequest } from 'next/server';
import { logActivity } from '@/lib/foodhub/activity';
import { parseSkipFailedOrder, skipAdapter } from '@/lib/foodhub/adapters/skip';
import { mevOnOrderChange } from '@/lib/foodhub/mev/hooks';
import type { StoredOrder } from '@/lib/foodhub/types';
import { skipHandoffEvent } from '@/lib/foodhub/skip-handoff';
import { getRepo } from '@/lib/foodhub/repo';
import { background, keepUnparsed, parseJson, unauthorized } from '@/lib/foodhub/webhook-utils';
import { readTextOr413 } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// JET Connect "Failed Order For Backup Flow": the order failed JET's validation (e.g. an unknown item
// reference). This notice identifies provider-side fallback routing; the kitchen verifies tablet receipt.
export async function POST(req: NextRequest) {
  const read = await readTextOr413(req);
  if ('response' in read) return read.response;
  const raw = read.text;
  if (!skipAdapter.verifyWebhook(req.headers, raw)) return unauthorized('skip');
  const body = parseJson(raw);
  const parsed = parseSkipFailedOrder(body);
  if (!parsed) {
    background('keep unparsed skip failed order', () => keepUnparsed('skip', body, 'Skip failed-order notice without order details'));
    return NextResponse.json({ ok: false, error: 'order.orderId missing' }, { status: 400 });
  }
  background(`skip failed order ${parsed.externalOrderId}`, async () => {
    const repo = getRepo();
    const { failure, ...n } = parsed;
    const store = n.channelStoreId ? await repo.findStore('skip', n.channelStoreId) : null;
    const { order, isNew } = await repo.insertOrderIfNew({ ...n, brandName: store?.brandName, locationCode: store?.locationCode });
    if (!isNew && (order.viaHub || order.viaPos || !n.channelStoreId || n.channelStoreId !== order.channelStoreId)) {
      await logActivity({ actor: 'SkipTheDishes', source: 'platform', kind: 'order', action: 'skip_backup_unmatched', status: 'failed', channel: 'skip',
        summary: 'A Skip fallback notice could not be matched to the source and store of the saved order. Check the provider reference.' });
      return;
    }
    const message = `Skip reported fallback routing after order validation failed: ${failure}. Check the Skip tablet${failure.includes('unknown item') ? ' and fix the item id in Menu Manager' : ''}.`;
    // The order UUID is the event key for its first direct Skip backup notice. Save the receipt before setting the marker.
    const alreadyInHistory = !isNew && (await repo.listEvents(order.id)).some((event) => skipHandoffEvent(order, event) === 'reported');
    if (!alreadyInHistory) {
      await repo.addEvent(order.id, 'routed_to_skip_tablet', { source: 'provider_notice', message, validationError: body.validationError, unknownReference: body.unknownReference, menuId: body.menuId }, order.id);
    }
    if (order.timeline?.skipBackupReported) return;
    // A late notice is evidence of routing even after the order was made or cancelled. Preserve its lifecycle.
    const canRecord = (current: StoredOrder) => !current.viaHub && !current.viaPos && current.channelStoreId === n.channelStoreId && !current.timeline?.skipBackupReported;
    const pending = (current: StoredOrder) => current.status === 'new' || current.status === 'failed';
    const handled = await repo.patchOrder(order.id, { skipBackupReported: true }, { status: 'failed', channelError: message },
      (current) => canRecord(current) && pending(current));
    const recorded = handled ?? await repo.patchOrder(order.id, { skipBackupReported: true }, {},
      (current) => canRecord(current) && !pending(current));
    if (!recorded) {
      if ((await repo.getOrder(order.id))?.timeline?.skipBackupReported) return;
      throw new Error('Order changed while recording the Skip fallback notice.');
    }
    if (handled) await mevOnOrderChange(handled);
    if (isNew) {
      await logActivity({ actor: 'SkipTheDishes', source: 'platform', kind: 'order', action: 'skip_backup_flow', status: 'failed', channel: 'skip', brandName: store?.brandName, locationCode: store?.locationCode, orderId: order.id,
        summary: `Skip #${n.displayId || n.externalOrderId.slice(0, 8)} has a fallback routing notice from Skip — ${failure}` });
    }
  }, { channel: 'skip', body, reference: parsed.externalOrderId, kind: 'order' });
  // JET expects 200 and the same payload back as the acknowledgement.
  return NextResponse.json(body, { status: 200 });
}
