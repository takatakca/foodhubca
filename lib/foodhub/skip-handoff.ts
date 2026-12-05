import type { OrderEvent, StoredOrder } from './types';

type Order = Pick<StoredOrder, 'channel' | 'viaHub' | 'viaPos' | 'status' | 'timeline' | 'channelError' | 'posOrderId'>;
type Translate = (fr: string, en: string) => string;

export const SKIP_HANDOFF_ACTION = { fr: 'Demander la relève Skip', en: 'Request Skip fallback' };

export function isSkipHandoffAction(action: string, order: Pick<Order, 'channel'> & { viaHub?: string | null; viaPos?: string | null }) {
  return action === 'deny' && order.channel === 'skip' && !order.viaHub && !order.viaPos;
}

export function skipHandoffEvidence(order: Order) {
  if (order.channel !== 'skip' || order.viaHub || order.viaPos || !['new', 'failed'].includes(order.status)) return null;
  if (order.timeline?.skipBackupReported) return 'reported';
  const request = order.timeline?.skipHandoffRequest;
  if (request === 'acknowledged' || request === 'unconfirmed') return request;
  // These are exact messages written by previous releases. A bare failed status has no recorded receipt.
  const old = order.channelError;
  if (order.status === 'failed' && old?.startsWith('Skip sent this order to the tablet: ')) return 'reported';
  if (old === 'Sent to the Skip tablet (backup flow).' || old === 'Food Hub could not confirm the Clover order — Skip acknowledged the tablet fallback request.') return 'acknowledged';
  if (old?.startsWith('Skip tablet hand-off not sent: ')) return 'unconfirmed';
  return order.status === 'failed' ? 'unknown' : null;
}

/** Old event keys are shared by a request and a signed backup notice. Classify the durable receipt. */
export function skipHandoffEvent(order: Pick<Order, 'channel' | 'viaHub' | 'viaPos'>, event: OrderEvent) {
  if (order.channel !== 'skip' || order.viaHub || order.viaPos) return null;
  if (event.type === 'deny_failed' || event.type === 'routed_to_skip_tablet_failed') return 'unconfirmed';
  if (event.type === 'deny') return 'acknowledged';
  if (event.type !== 'routed_to_skip_tablet') return null;
  if (event.detail.status === 'done') return 'acknowledged';
  const message = typeof event.detail.message === 'string' ? event.detail.message : '';
  if (event.detail.source === 'provider_notice' || message.startsWith('Skip sent this order to the tablet: ')) return 'reported';
  return 'unknown';
}

export function skipHandoffLabel(evidence: NonNullable<ReturnType<typeof skipHandoffEvidence>>, t: Translate) {
  switch (evidence) {
    case 'acknowledged': return t('Demande de relève reçue par Skip', 'Skip acknowledged the fallback request');
    case 'reported': return t('Relève signalée par Skip', 'Skip reported fallback routing');
    case 'unconfirmed': return t('Demande de relève non confirmée', 'Fallback request unconfirmed');
    case 'unknown': return t('Relève Skip à vérifier', 'Check Skip fallback');
  }
}

export function skipHandoffInstructions(order: Pick<Order, 'posOrderId'>, t: Translate) {
  if (order.posOrderId) return t('Une référence Clover est enregistrée. Comparez le billet de cuisine à la commande sur la tablette Skip avant de la préparer.', 'A Clover order reference is recorded. Compare the kitchen ticket with the order on the Skip tablet before preparing it.');
  return t('Food Hub n’a aucune référence Clover pour cette commande. Vérifiez la tablette Skip, la caisse et le billet en cuisine avant de la préparer.', 'Food Hub has no Clover reference for this order. Check the Skip tablet, register and kitchen ticket before preparing it.');
}
