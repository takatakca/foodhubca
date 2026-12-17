// Interac e-Transfer for website orders: the order is HELD until a PERSON confirms the transfer arrived; then it is
// released EXACTLY ONCE — one Clover order (= the kitchen ticket, printed once), status 'in_kitchen', and for a delivery
// the courier is booked by the usual dispatch tick (dispatch.ts) like every paid order.
//
//   order placed (website.ts, payment "interac", fee declared and checked) → status 'awaiting_payment', payment 'unpaid',
//     `interac` block: recipient e-mail, exact amount, short reference ("PPP-7K3Q") for the transfer's message field,
//     question + answer when auto-deposit is off, expiry (setting "holdMinutes", default 45)
//   → instructions texted to the customer (the same text is returned to the website)
//   → "Virement reçu / Transfer received" pressed in the Direct orders drawer → markInteracReceived():
//       one release (in-process lock plus durable fh_kv lease/CAS, interac-release-claim.ts), payment 'paid' + who confirmed it FIRST, then
//       the Clover order (clover-direct.ts prints it once), 'in_kitchen', "virement reçu" text, ready time from now.
//       A release that stops after "paid" (restart, error) is never cancelled by the expiry: the tick flags it, and the
//       next "Transfer received" resumes it (no second "paid"; Clover again only if the first call never started).
//   → "Pay at the counter" (pickup): the Interac fee and its taxes come off the order before it goes to Clover.
//   → never confirmed: one reminder, then cancelled with a courtesy text (a transfer already sent is returned by a person).
//   → "Received" after the cancel / expiry: NOT released — flagged for a person (send to the kitchen anyway, or note
//     that the money was returned by hand). Food Hub never reads a bank account and never refunds by itself.
import crypto from 'node:crypto';
import { logActivity, type Actor } from '../activity';
import { getCatalog } from '../catalog';
import { round2 } from '../config';
import { postToChat, sendSms } from '../notify';
import { money as textMoney, textTime } from '../phone/style';
import { prepFor } from '../prep';
import { DEFAULT_PROVINCE, foodTaxes, locationProvince, type Province } from '../taxes';
import { createDirectOrderInClover, findExistingDirectOrderInClover } from './clover-direct';
import { claimFresh, withOrderLock } from './lock';
import { acquireInteracRelease, advanceInteracRelease, readInteracRelease, type InteracReleaseClaim } from './interac-release-claim';
import { createPaymentLaneStore, type PaymentLaneStore } from './payment-lane';
import { confirmToCustomer, feesTotal, totalsFor } from './orders';
import { addDirectEvent, getDeliverySettings, getDirectOrder, listDirectOrders, ruleFor, saveDirectOrder } from './store';
import type { DeliverySettings, DirectOrder, InteracSettings, InteracTransfer } from './types';

type Lang = InteracTransfer['lang'];
const SYSTEM = 'Interac e-Transfer';
/** Reference characters: no 0 / O / 1 / I (read over the phone, typed in a bank app). */
const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const iso = (ms: number) => new Date(ms).toISOString();

// ---------------------------------------------------------------------------------------------------------------
// Settings

/** The fee the website must show before checkout: fee + the kitchen's taxes (Québec: GST + QST, 5.00 → 5.75). */
export function interacFeeAllIn(fee: number, province: Province = DEFAULT_PROVINCE): number {
  return round2(fee + foodTaxes(province, fee).tax);
}

export function recipientFor(s: InteracSettings, locationCode: string): string {
  return s.recipients[locationCode] || s.recipientEmail || '';
}

export interface InteracReady { ok: boolean; recipient?: string; fee: number; reason?: string }

/** Can this kitchen take an Interac e-Transfer right now? Switch on, a recipient e-mail, and the question + answer when auto-deposit is off. */
export function interacReadiness(s: DeliverySettings, locationCode: string): InteracReady {
  const i = s.interac;
  if (!i.enabled) return { ok: false, fee: i.fee, reason: 'Interac e-Transfer is turned off in Food Hub (Settings → Expansion → Delivery → Paiements).' };
  const recipient = recipientFor(i, locationCode);
  if (!recipient) return { ok: false, fee: i.fee, reason: `No Interac e-mail for ${locationCode} (Settings → Expansion → Delivery → Paiements, or FOODHUB_INTERAC_EMAIL).` };
  if (!i.autoDeposit && (!i.question || !i.answer)) return { ok: false, fee: i.fee, recipient, reason: 'Auto-deposit is off but the security question or its answer is missing (Settings → Expansion → Delivery → Paiements).' };
  return { ok: true, recipient, fee: i.fee };
}

/** "PP" for "Po Poulet", "PPP" for "PPP Pizzeria", the first letters of a one-word brand. */
export function brandInitials(brandName: string): string {
  const words = brandName.split(/[\s'’-]+/).map((w) => w.replace(/[^A-Za-z0-9]/g, '')).filter(Boolean);
  const initials = words.map((w) => w[0]).join('').toUpperCase().slice(0, 3);
  if (initials.length >= 2) return initials;
  return (words[0] ?? 'FH').toUpperCase().slice(0, 3) || 'FH';
}

/** A short reference the customer types in the transfer's message field, unused by any order of the last 2 days. */
export async function newInteracReference(brandName: string, now = Date.now()): Promise<string> {
  const recent = new Set((await listDirectOrders({ since: iso(now - 2 * 86400_000), limit: 2000 }).catch(() => [] as DirectOrder[])).map((o) => o.interac?.reference).filter(Boolean));
  const prefix = brandInitials(brandName);
  for (let i = 0; i < 20; i++) {
    const ref = `${prefix}-${Array.from(crypto.randomBytes(4), (b) => REF_ALPHABET[b % REF_ALPHABET.length]).join('')}`;
    if (!recent.has(ref)) return ref;
  }
  return `${prefix}-${now.toString(36).toUpperCase().slice(-5)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Texts (Québec French, English). No platform names, no round-the-clock wording, never the answer in a log.

const amountOf = (o: DirectOrder, lang: Lang) => textMoney(o.interac?.amount ?? o.total, lang);

/** The question / answer sentence, only when auto-deposit is off. */
function qa(i: InteracTransfer, lang: Lang): string {
  if (i.autoDeposit || !i.question) return '';
  return lang === 'en' ? ` Security question: ${i.question} — answer: ${i.answer ?? ''}.` : ` Question de sécurité : ${i.question} — réponse : ${i.answer ?? ''}.`;
}

export const INTERAC_SMS = {
  instructions: (o: DirectOrder, i: InteracTransfer, lang: Lang) => {
    const amt = amountOf(o, lang);
    const by = textTime(i.expiresAt, lang);
    if (lang === 'en') return `${o.brandName}: order ${o.number}, total ${amt}. Pay by Interac e-Transfer to ${i.recipient} — exact amount ${amt}, message: ${i.reference}.${qa(i, lang)} Send it before ${by}. As soon as a team member confirms it arrived, we start preparing your order${o.fulfillment === 'delivery' ? ' and send the courier' : ' for pickup'}.`;
    return `${o.brandName} : commande ${o.number}, total ${amt}. Payez par virement Interac à ${i.recipient} — montant exact ${amt}, message : ${i.reference}.${qa(i, lang)} À envoyer avant ${by}. Dès qu’une personne de notre équipe confirme la réception, on prépare votre commande${o.fulfillment === 'delivery' ? ' et on envoie le livreur' : ' pour emporter'}.`;
  },
  reminder: (o: DirectOrder, i: InteracTransfer, left: number, lang: Lang) => {
    const amt = amountOf(o, lang);
    if (lang === 'en') return `${o.brandName}: your order ${o.number} is waiting for your Interac e-Transfer (${amt} to ${i.recipient}, message ${i.reference}). Without it within ${left} min, the order will be cancelled.`;
    return `${o.brandName} : votre commande ${o.number} attend votre virement Interac (${amt} à ${i.recipient}, message ${i.reference}). Sans virement d’ici ${left} min, elle sera annulée.`;
  },
  received: (o: DirectOrder, address: string, lang: Lang) => {
    const at = o.readyAt ? textTime(o.readyAt, lang) : '';
    if (lang === 'en') return o.fulfillment === 'delivery' ? `${o.brandName}: Interac e-Transfer received, thank you! Order ${o.number} is being prepared; delivery in about 45 minutes. The courier tracking link will follow by text.` : `${o.brandName}: Interac e-Transfer received, thank you! Order ${o.number} ready for pickup around ${at}${address ? ` at ${address}` : ''}.`;
    return o.fulfillment === 'delivery' ? `${o.brandName} : virement Interac reçu, merci! Commande ${o.number} en préparation, livraison dans environ 45 minutes. Le lien de suivi du livreur suivra par texto.` : `${o.brandName} : virement Interac reçu, merci! Commande ${o.number} prête pour emporter vers ${at}${address ? `, au ${address}` : ''}.`;
  },
  expired: (o: DirectOrder, lang: Lang) => {
    if (lang === 'en') return `${o.brandName}: we could not confirm your Interac e-Transfer in time, so order ${o.number} is cancelled. If you did send it, a team member will return it to you.`;
    return `${o.brandName} : nous n’avons pas pu confirmer votre virement Interac à temps : la commande ${o.number} est annulée. Si vous l’avez envoyé, une personne de notre équipe vous le retourne.`;
  },
  cancelled: (o: DirectOrder, lang: Lang) => {
    if (lang === 'en') return `${o.brandName}: order ${o.number} is cancelled. If you already sent the Interac e-Transfer, a team member will return it to you.`;
    return `${o.brandName} : la commande ${o.number} est annulée. Si vous avez déjà envoyé le virement Interac, une personne de notre équipe vous le retourne.`;
  },
};

/** The instructions the website shows on its confirmation page (one line per step). */
export function interacInstructions(o: DirectOrder, lang: Lang): string {
  const i = o.interac!;
  const amt = amountOf(o, lang);
  const by = textTime(i.expiresAt, lang);
  if (lang === 'en') {
    return [
      `Pay order ${o.number} by Interac e-Transfer:`,
      `• Recipient: ${i.recipient}`,
      `• Exact amount: ${amt}`,
      `• Message: ${i.reference}`,
      ...(!i.autoDeposit && i.question ? [`• Security question: ${i.question} — answer: ${i.answer ?? ''}`] : []),
      `Send it before ${by}. As soon as a team member confirms it arrived, your order goes to the kitchen${o.fulfillment === 'delivery' ? ' and the courier is sent' : ''}.`,
    ].join('\n');
  }
  return [
    `Payez la commande ${o.number} par virement Interac :`,
    `• Destinataire : ${i.recipient}`,
    `• Montant exact : ${amt}`,
    `• Message : ${i.reference}`,
    ...(!i.autoDeposit && i.question ? [`• Question de sécurité : ${i.question} — réponse : ${i.answer ?? ''}`] : []),
    `À envoyer avant ${by}. Dès qu’une personne de notre équipe confirme la réception, votre commande part en cuisine${o.fulfillment === 'delivery' ? ' et le livreur est envoyé' : ''}.`,
  ].join('\n');
}

/** What the website gets back (contract section B): never the bare answer — only inside the instructions text. */
export function interacSummary(o: DirectOrder) {
  const i = o.interac!;
  return {
    recipient: i.recipient, amount: i.amount, reference: i.reference, ...(i.autoDeposit || !i.question ? {} : { question: i.question }), autoDeposit: i.autoDeposit, expiresAt: i.expiresAt,
    instructionsFr: interacInstructions(o, 'fr'), instructionsEn: interacInstructions(o, 'en'),
  };
}

/** Outbox preview: the answer never lands in the outbox. */
const redact = (body: string, answer: string | undefined) => (answer ? body.split(answer).join('••••') : undefined);

async function textCustomer(o: DirectOrder, body: string, purpose: string): Promise<{ ok: boolean; message: string }> {
  if (!o.customer.phone) return { ok: false, message: 'No phone number on the order.' };
  const preview = redact(body, o.interac?.answer);
  const r = await sendSms({ to: o.customer.phone, body }, { purpose, orderId: o.id, by: SYSTEM, ...(preview ? { preview } : {}) });
  return { ok: r.ok, message: r.message };
}

async function pickupAddress(locationCode: string): Promise<string> {
  const loc = (await getCatalog()).locations.find((l) => l.code === locationCode);
  return loc?.address ?? '';
}

// ---------------------------------------------------------------------------------------------------------------
// Start (the order was just saved held by createDirectOrder with its `interac` block)
function manualInteracLaneInput(order: DirectOrder) {
  const amount = order.interac?.amount ?? order.total;
  const amountCents = Math.round(amount * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 ||
      Math.abs(amount - amountCents / 100) > 0.000001)
    throw new Error('Manual Interac amount must be exact positive cents');
  const currency = order.currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Manual Interac currency is invalid');
  return { orderId: order.id, lane: 'manual_interac' as const, amountCents, currency };
}

async function reserveManualInteracLane(
  order: DirectOrder, store: PaymentLaneStore = createPaymentLaneStore(),
) {
  return store.reserve(manualInteracLaneInput(order));
}


export async function startInterac(
  order: DirectOrder, opts: { by?: string; paymentLaneStore?: PaymentLaneStore } = {},
): Promise<{ order: DirectOrder; smsOk: boolean }> {
  const i = order.interac;
  if (!i || order.status !== 'awaiting_payment') throw new Error('The order is not waiting for an Interac e-Transfer.');
  const lane = await reserveManualInteracLane(order, opts.paymentLaneStore);
  if (!lane.created) {
    // A repeated start must never send the same instructions twice. Staff can use the explicit resend action.
    const current = await getDirectOrder(order.id) ?? order;
    return { order: current, smsOk: Boolean(current.interac?.smsAt) };
  }
  const min = Math.max(1, Math.round((Date.parse(i.expiresAt) - Date.parse(i.createdAt)) / 60_000));
  let o = await addDirectEvent(order, 'interac_created', `Interac e-Transfer: ${i.amount.toFixed(2)} $ to ${i.recipient}, reference ${i.reference}, valid ${min} min${i.autoDeposit ? '' : ' (security question)'}`, opts.by ?? SYSTEM);
  const sms = await textCustomer(o, INTERAC_SMS.instructions(o, i, i.lang), 'interac_instructions');
  o = await addDirectEvent(o, sms.ok ? 'interac_sent' : 'sms_failed', sms.ok ? 'Interac instructions texted to the customer' : `Interac instructions not texted: ${sms.message}`, SYSTEM, { interac: { ...o.interac!, ...(sms.ok ? { smsAt: new Date().toISOString() } : { smsError: sms.message }) } });
  return { order: o, smsOk: sms.ok };
}

export async function resendInterac(orderId: string, actor: Actor): Promise<DirectOrder> {
  const o = await getDirectOrder(orderId);
  if (!o?.interac || o.status !== 'awaiting_payment') throw new Error('This order is not waiting for an Interac e-Transfer.');
  if (o.interac.receivedAt) throw new Error(STOPPED_HALF_WAY(o));
  await reserveManualInteracLane(o);
  const sms = await textCustomer(o, INTERAC_SMS.instructions(o, o.interac, o.interac.lang), 'interac_resend');
  if (!sms.ok) throw new Error(`The text was not sent: ${sms.message}`);
  return addDirectEvent(o, 'interac_sent', 'Interac instructions texted again', actor.name);
}

// ---------------------------------------------------------------------------------------------------------------
// Release — exactly once, by a person

export type InteracReceivedResult = { state: 'released' | 'already' | 'pending' | 'late'; message: string; order: DirectOrder };

/** The money was confirmed received but the release stopped before the kitchen (a restart, an error). */
const STOPPED_HALF_WAY = (o: DirectOrder) => `The Interac e-Transfer of ${o.number} was already confirmed received${o.interac?.receivedBy ? ` by ${o.interac.receivedBy}` : ''}: press "Transfer received" to finish sending it to the kitchen.`;

/** A held order whose transfer a person already confirmed: its release is running, or stopped half-way. */
export const interacReleaseStarted = (o: Pick<DirectOrder, 'status' | 'interac'>): boolean => o.status === 'awaiting_payment' && Boolean(o.interac?.receivedAt) && !o.interac?.releasedAt;

type PreparedInteracRelease =
  | { state: 'ready'; order: DirectOrder; claim: InteracReleaseClaim }
  | { state: 'pending'; order: DirectOrder; message: string }
  | { state: 'already'; order: DirectOrder; message: string };

/** Reconcile a stale durable lease before any worker can repeat the Clover side effect. */
async function prepareInteracRelease(
  order: DirectOrder,
  acquired: Awaited<ReturnType<typeof acquireInteracRelease>>,
  now: number,
): Promise<PreparedInteracRelease> {
  if (acquired.state === 'busy')
    return { state: 'pending', order, message: 'Another server is handling this Interac release; no second Clover request was sent.' };
  if (acquired.state === 'released')
    return { state: 'already', order, message: 'This Interac release is already complete.' };
  let claim = acquired.claim;
  if (acquired.state === 'resume') {
    if (acquired.previousPhase === 'sending') {
      if (order.interac?.releasedAt) {
        await advanceInteracRelease(claim, 'released', {}, Math.max(now, Date.now()));
        return { state: 'already', order, message: 'This Interac release is already complete.' };
      }
      if (order.posOrderId) {
        const next = await advanceInteracRelease(claim, 'pos_created', { posOrderId: order.posOrderId }, Math.max(now, Date.now()));
        if (!next) return { state: 'pending', order, message: 'The Interac release lease changed during recovery; retry after reconciliation.' };
        claim = next;
      } else if (!order.interac?.cloverSentAt) {
        // The old worker had not persisted the pre-send marker, so the Clover POST was not started.
        const next = await advanceInteracRelease(claim, 'claimed', {}, Math.max(now, Date.now()));
        if (!next) return { state: 'pending', order, message: 'The Interac release lease changed before recovery; no Clover request was repeated.' };
        claim = next;
      } else {
        try {
          const found = await findExistingDirectOrderInClover(order, Date.parse(order.interac.cloverSentAt) - 3 * 60_000);
          if (!found)
            return { state: 'pending', order, message: 'Clover may have received the previous request, but no matching order is visible yet. No duplicate was sent; verify the original register.' };
          const next = await advanceInteracRelease(claim, 'pos_created', { posOrderId: found.posOrderId, merchantId: found.merchantId }, Math.max(now, Date.now()));
          if (!next) return { state: 'pending', order, message: 'The Clover order was found, but another worker won the recovery lease. No duplicate was sent.' };
          claim = next;
          order = await addDirectEvent(order, 'pos_recovered', `Recovered existing Clover order ${found.posOrderId} after an interrupted Interac release; no second order was created.`, undefined, {
            posOrderId: found.posOrderId, posError: undefined,
          });
        } catch (e) {
          return { state: 'pending', order, message: `Clover reconciliation is unavailable; no duplicate was sent: ${e instanceof Error ? e.message : String(e)}` };
        }
      }
    } else if (acquired.previousPhase === 'pos_created') {
      if (!claim.posOrderId)
        return { state: 'pending', order, message: 'The durable Interac claim has no Clover order id; manual reconciliation required.' };
      if (order.posOrderId && order.posOrderId !== claim.posOrderId)
        return { state: 'pending', order, message: 'The order record and durable Interac claim disagree on the Clover order id; manual reconciliation required.' };
      if (!order.posOrderId) {
        order = await addDirectEvent(order, 'pos_recovered', `Recovered Clover order ${claim.posOrderId} from the durable Interac release record.`, undefined, {
          posOrderId: claim.posOrderId, posError: undefined,
        });
      }
    } else if (acquired.previousPhase === 'finalizing' && order.interac?.releasedAt) {
      await advanceInteracRelease(claim, 'released', {}, Math.max(now, Date.now()));
      return { state: 'already', order, message: 'This Interac release is already complete.' };
    }
  }
  return { state: 'ready', order, claim };
}

/**
 * A person pressed "Transfer received". Held → released once. Held with the transfer already confirmed (a release that
 * stopped half-way) → the release resumes where it stopped. Cancelled / expired → flagged as a late transfer (a person
 * decides: releaseLateInterac or markLateInteracRefunded), never released here. Already released → nothing.
 */
export async function markInteracReceived(orderId: string, actor: Actor, now = Date.now()): Promise<InteracReceivedResult> {
  return withOrderLock(orderId, async () => {
    let o = await getDirectOrder(orderId);
    if (!o?.interac) throw new Error('This order is not paid by Interac e-Transfer.');
    await reserveManualInteracLane(o);
    const i0 = o.interac;
    if (i0.releasedAt) return { state: 'already', message: 'Already received and sent to the kitchen.', order: o };
    if (o.status === 'cancelled') return flagLateTransfer(o, actor, now);
    if (o.status !== 'awaiting_payment') return { state: 'already', message: `Order is ${o.status}${i0.cancelReason === 'pay at the counter' ? ' (the customer pays at the counter)' : ''}.`, order: o };
    if (!await readInteracRelease(orderId) && claimFresh(i0, now))
      return { state: 'pending', message: 'A legacy Interac release claim is still fresh; no second Clover request was sent.', order: o };

    const prepared = await prepareInteracRelease(o, await acquireInteracRelease(orderId, now), now);
    if (prepared.state === 'already') return { state: 'already', message: prepared.message, order: prepared.order };
    if (prepared.state === 'pending') return { state: 'pending', message: prepared.message, order: prepared.order };

    const localClaim = crypto.randomUUID();
    o = await saveDirectOrder({ ...prepared.order, interac: { ...prepared.order.interac!, releaseClaim: localClaim, releaseClaimAt: iso(now) } });
    if (o.interac?.releaseClaim !== localClaim) return { state: 'pending', message: 'Another request is releasing it.', order: o };
    return releaseInteracOrder(o, actor, now, 'received', prepared.claim);
  });
}

/**
 * Under the process lock and durable PostgreSQL lease/CAS, persist payment confirmation, reconcile one Clover order,
 * then release to the kitchen. A stale sending lease must find the immutable Clover order marker before it can resume;
 * an uncertain remote result never authorizes an automatic second POST.
 */
async function releaseInteracOrder(
  o: DirectOrder,
  actor: Actor,
  now: number,
  how: 'received' | 'late',
  initialClaim: InteracReleaseClaim,
): Promise<InteracReceivedResult> {
  const i = o.interac!;
  const amount = (i.amount ?? o.total).toFixed(2);
  const resumed = Boolean(i.receivedAt) && o.payment === 'paid';
  let claim = initialClaim;

  // Persist the cross-process ownership before writing payment state or calling Clover.
  if (claim.phase === 'claimed') {
    const sending = await advanceInteracRelease(claim, 'sending', { sendingAt: iso(now) }, Math.max(now, Date.now()));
    if (!sending) return { state: 'pending', message: 'Another server won the durable Interac release claim.', order: o };
    claim = sending;
  }

  // 1) Payment confirmation is persisted once; a resumed worker does not append another "paid" event.
  if (!resumed) {
    o = await addDirectEvent(o, 'paid', `Interac e-Transfer ${i.reference} received — ${amount} $ (confirmed by ${actor.name}${how === 'late' ? ', after the cancel' : ''})`, actor.name, {
      payment: 'paid', interac: { ...i, receivedAt: iso(now), receivedBy: actor.name },
    });
  } else if (!o.events.some((event) => event.type === 'interac_resumed')) {
    o = await addDirectEvent(o, 'interac_resumed', `Release resumed by ${actor.name} (transfer ${i.reference} confirmed by ${i.receivedBy ?? 'a person'} earlier; it had stopped before the kitchen)`, actor.name);
  }

  // 2) Clover. A pre-existing cloverSentAt means a remote request may already have happened; search, never blindly POST.
  if (!o.posOrderId && claim.phase !== 'pos_created' && claim.phase !== 'finalizing') {
    if (o.interac?.cloverSentAt) {
      try {
        const found = await findExistingDirectOrderInClover(o, Date.parse(o.interac.cloverSentAt) - 3 * 60_000);
        if (!found)
          return { state: 'pending', message: 'The previous Clover request is uncertain. No duplicate was sent; verify the original register.', order: o };
        const adopted = await advanceInteracRelease(claim, 'pos_created', { posOrderId: found.posOrderId, merchantId: found.merchantId }, Math.max(now, Date.now()));
        if (!adopted) return { state: 'pending', message: 'The Clover order was found, but another worker owns the release lease. No duplicate was sent.', order: o };
        claim = adopted;
        o = await addDirectEvent(o, 'pos_recovered', `Recovered existing Clover order ${found.posOrderId}; no second order was created.`, undefined, {
          posOrderId: found.posOrderId, posError: undefined,
        });
      } catch (e) {
        return { state: 'pending', message: `Clover reconciliation failed; no duplicate was sent: ${e instanceof Error ? e.message : String(e)}`, order: o };
      }
    } else {
      const cloverSentAt = iso(now);
      o = await saveDirectOrder({ ...o, interac: { ...o.interac!, cloverSentAt } });
      const pos = await createDirectOrderInClover(o, {
        allowCreateAfterReview: true,
        recoverySinceMs: Date.parse(cloverSentAt) - 3 * 60_000,
      });
      if (pos.ok) {
        const created = await advanceInteracRelease(claim, 'pos_created', { posOrderId: pos.posOrderId, merchantId: pos.merchantId }, Math.max(now, Date.now()));
        if (!created) return { state: 'pending', message: 'Clover returned an order, but another worker won the durable claim. Reconcile the saved Clover order before continuing.', order: o };
        claim = created;
        o = await addDirectEvent(o, pos.recovered ? 'pos_recovered' : 'pos_injected',
          `${pos.recovered ? 'Recovered' : 'Created'} in Clover (${pos.posOrderId})${pos.printed ? ` — ${pos.printed}` : ''}`,
          undefined, { posOrderId: pos.posOrderId, posError: undefined });
      } else {
        o = await addDirectEvent(o, pos.skipped ? 'pos_skipped' : 'pos_failed', pos.error, undefined, { posError: pos.skipped ? undefined : pos.error });
      }
    }
  } else if (!o.posOrderId && claim.phase === 'pos_created' && claim.posOrderId) {
    o = await addDirectEvent(o, 'pos_recovered', `Recovered Clover order ${claim.posOrderId} from the durable Interac release record.`, undefined, {
      posOrderId: claim.posOrderId, posError: undefined,
    });
  }

  // 3) One finalizer at a time. A stale finalizing lease can resume the DB transition after a process crash.
  if (claim.phase !== 'finalizing') {
    const finalizing = await advanceInteracRelease(claim, 'finalizing', {}, Math.max(now, Date.now()));
    if (!finalizing) return { state: 'pending', message: 'Another server owns the Interac kitchen-finalization lease.', order: o };
    claim = finalizing;
  }

  const prep = await prepFor(o.locationCode);
  const wanted = o.wantedAt ? Date.parse(o.wantedAt) : NaN;
  const readyMs = Number.isFinite(wanted) && wanted > now + prep.minutes * 60_000 ? wanted - (o.fulfillment === 'delivery' ? 20 : 0) * 60_000 : now + prep.minutes * 60_000;
  const rule = ruleFor(await getDeliverySettings(), o.locationCode);
  const needCourier = o.fulfillment === 'delivery' && !rule.autoDispatch;
  const late = (o.interac!.lateTransfers ?? []).map((l) => (!l.releasedAt && !l.refundedAt ? { ...l, releasedAt: iso(now), releasedBy: actor.name } : l));
  o = await addDirectEvent(o, 'interac_released', `Released to the kitchen${how === 'late' ? ' by a person, after the cancel' : ''}${o.posError ? ' — Clover refused the order (send it again)' : ''}`, actor.name, {
    status: o.posError || !o.posOrderId ? 'new' : 'in_kitchen', readyAt: iso(readyMs),
    attention: needCourier ? 'Virement reçu — appelez un livreur (envoi automatique éteint pour cette cuisine).' : undefined,
    interac: { ...o.interac!, releasedAt: iso(now), releaseClaim: undefined, releaseClaimAt: undefined, ...(late.length ? { lateTransfers: late } : {}) },
  });

  // 4) Customer notification. The persisted releasedAt prevents a restarted worker from sending it twice.
  if (o.customer.phone) {
    const sms = await textCustomer(o, INTERAC_SMS.received(o, await pickupAddress(o.locationCode), i.lang), 'interac_received');
    o = await addDirectEvent(o, sms.ok ? 'sms_confirmation' : 'sms_failed', sms.ok ? 'Transfer confirmation texted' : `Transfer confirmation not texted: ${sms.message}`, SYSTEM);
  }
  await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action: 'interac_received', status: 'success', brandName: o.brandName, locationCode: o.locationCode,
    summary: `${o.number} Interac e-Transfer ${i.reference} received (${amount} $) confirmed by ${resumed ? `${i.receivedBy ?? 'a person'} (release resumed by ${actor.name})` : actor.name}${how === 'late' ? ' after the cancel' : ''} — ${o.fulfillment === 'delivery' ? 'courier next' : 'kitchen ticket'}` });
  await advanceInteracRelease(claim, 'released', {}, now);
  return { state: 'released', message: resumed ? 'Release resumed — sent to the kitchen.' : 'Transfer received — sent to the kitchen.', order: o };
}

/**
 * Explicit staff recovery for an interrupted Clover POST. The action first searches by the immutable Food Hub marker;
 * only this deliberate operator action may send a new POST when the original register has been checked and no order exists.
 */
export async function retryInteracCloverAfterReview(orderId: string, actor: Actor, now = Date.now()): Promise<DirectOrder> {
  return withOrderLock(orderId, async () => {
    let o = await getDirectOrder(orderId);
    if (!o?.interac || !o.interac.receivedAt || !o.interac.cloverSentAt || o.interac.releasedAt || o.posOrderId)
      throw new Error('This order is not an interrupted, paid Interac release awaiting Clover reconciliation.');

    await reserveManualInteracLane(o);
    const acquired = await acquireInteracRelease(orderId, now);
    if (acquired.state === 'busy') throw new Error('Another server still owns the Interac release lease; wait for it to expire.');
    if (acquired.state === 'released') throw new Error('This Interac release is already complete.');
    let claim = acquired.claim;

    if (acquired.state === 'resume' && acquired.previousPhase === 'pos_created') {
      if (!claim.posOrderId) throw new Error('The durable release record has no Clover order id; manual reconciliation required.');
      o = await addDirectEvent(o, 'pos_recovered', `Recovered Clover order ${claim.posOrderId} from the durable Interac release record.`, undefined, {
        posOrderId: claim.posOrderId, posError: undefined,
      });
      return (await releaseInteracOrder(o, actor, now, 'received', claim)).order;
    }
    if (acquired.state === 'resume' && acquired.previousPhase === 'finalizing')
      return (await releaseInteracOrder(o, actor, now, 'received', claim)).order;

    if (claim.phase === 'claimed') {
      const sending = await advanceInteracRelease(claim, 'sending', { sendingAt: iso(now) }, now);
      if (!sending) throw new Error('Another server won the durable Interac release claim.');
      claim = sending;
    }

    // The function performs a Clover lookup first. allowCreateAfterReview is reached only from this explicit staff action.
    const pos = await createDirectOrderInClover(o, {
      allowCreateAfterReview: true,
      recoverySinceMs: Date.parse(o.interac.cloverSentAt) - 3 * 60_000,
    });
    if (!pos.ok) {
      if (!pos.requestStarted) await advanceInteracRelease(claim, 'claimed', {}, Math.max(now, Date.now()));
      return addDirectEvent(o, 'pos_failed', pos.error, actor.name, { posError: pos.error });
    }
    const created = await advanceInteracRelease(claim, 'pos_created', { posOrderId: pos.posOrderId, merchantId: pos.merchantId }, Math.max(now, Date.now()));
    if (!created) throw new Error('Clover returned an order, but the durable release claim changed. Reconcile before proceeding.');
    o = await addDirectEvent(o, pos.recovered ? 'pos_recovered' : 'pos_injected',
      `${pos.recovered ? 'Recovered' : 'Created'} in Clover (${pos.posOrderId})${pos.printed ? ` — ${pos.printed}` : ''}`,
      actor.name, { posOrderId: pos.posOrderId, posError: undefined });
    return (await releaseInteracOrder(o, actor, now, 'received', created)).order;
  });
}

/** "Received" on a cancelled / expired order: flagged once; a person decides. Never printed, never refunded here. */
async function flagLateTransfer(o: DirectOrder, actor: Actor, now: number): Promise<InteracReceivedResult> {
  const i = o.interac!;
  const amount = (i.amount ?? o.total).toFixed(2);
  if ((i.lateTransfers ?? []).some((l) => !l.releasedAt && !l.refundedAt)) return { state: 'late', message: 'Already flagged: a person decides (send to the kitchen anyway, or return the money by hand).', order: o };
  const flag = `Virement Interac ${i.reference} reçu après l’annulation (${amount} $) — une personne décide : envoyer en cuisine quand même, ou retourner l’argent à la main. Food Hub ne rembourse jamais tout seul.`;
  const msg = `Transfer ${i.reference} received after the order was cancelled (${amount} $) — a person decides: send it to the kitchen anyway, or return the money by hand (not printed).`;
  const next = await addDirectEvent(o, 'interac_late', msg, actor.name, { attention: flag, interac: { ...i, lateTransfers: [...(i.lateTransfers ?? []), { at: iso(now), by: actor.name }] } });
  await postToChat({ title: `💸 ${o.number}: Interac transfer after the cancel — a person decides`, text: msg, severity: 'warning' }, { purpose: 'interac_late', orderId: o.id }).catch(() => undefined);
  return { state: 'late', message: msg, order: next };
}

/** The late transfer is accepted: a person sends the cancelled order to the kitchen after all (release, once). */
export async function releaseLateInterac(orderId: string, actor: Actor, now = Date.now()): Promise<DirectOrder> {
  return withOrderLock(orderId, async () => {
    let o = await getDirectOrder(orderId);
    if (!o?.interac) throw new Error('This order is not paid by Interac e-Transfer.');
    await reserveManualInteracLane(o);
    if (o.interac.releasedAt) throw new Error('This order was already sent to the kitchen.');
    if (o.status !== 'cancelled') throw new Error('Only a cancelled order with a late transfer can be sent to the kitchen this way.');
    if (!(o.interac.lateTransfers ?? []).some((l) => !l.releasedAt && !l.refundedAt)) throw new Error('No late transfer is flagged on this order.');

    const prepared = await prepareInteracRelease(o, await acquireInteracRelease(orderId, now), now);
    if (prepared.state === 'already') throw new Error(prepared.message);
    if (prepared.state === 'pending') throw new Error(prepared.message);
    const localClaim = crypto.randomUUID();
    o = await saveDirectOrder({ ...prepared.order, interac: { ...prepared.order.interac!, releaseClaim: localClaim, releaseClaimAt: iso(now) } });
    if (o.interac?.releaseClaim !== localClaim) throw new Error('Another request is releasing it.');
    return (await releaseInteracOrder(o, actor, now, 'late', prepared.claim)).order;
  });
}

/** The late transfer was returned to the customer by hand (in the bank app): noted, the flag is cleared. */
export async function markLateInteracRefunded(orderId: string, actor: Actor, now = Date.now()): Promise<DirectOrder> {
  return withOrderLock(orderId, async () => {
    const o = await getDirectOrder(orderId);
    if (!o?.interac) throw new Error('This order is not paid by Interac e-Transfer.');
    if (await readInteracRelease(orderId)) throw new Error('A durable Interac release claim exists; reconcile it before recording a manual refund.');
    const late = o.interac.lateTransfers ?? [];
    if (!late.some((l) => !l.releasedAt && !l.refundedAt)) throw new Error('No late transfer is flagged on this order.');
    const next = await addDirectEvent(o, 'interac_refunded', `Late transfer ${o.interac.reference} returned to the customer by hand (noted by ${actor.name})`, actor.name, {
      attention: undefined, interac: { ...o.interac, lateTransfers: late.map((l) => (!l.releasedAt && !l.refundedAt ? { ...l, refundedAt: iso(now), refundedBy: actor.name } : l)) },
    });
    await logActivity({ actor: actor.name, source: actor.source, kind: 'order', action: 'interac_refunded', status: 'success', brandName: o.brandName, locationCode: o.locationCode, summary: `${o.number}: late Interac transfer ${o.interac.reference} returned by hand (noted by ${actor.name})` });
    return next;
  });
}

/** True when a cancelled order holds a late transfer nobody has dealt with yet. */
export function interacLatePending(o: Pick<DirectOrder, 'interac'>): boolean {
  return (o.interac?.lateTransfers ?? []).some((l) => !l.releasedAt && !l.refundedAt);
}

// ---------------------------------------------------------------------------------------------------------------
// Staff actions, expiry

/** Cancels a held Interac order (expired, or a person): the customer is told a transfer already sent is returned by a person. */
export async function cancelHeldInterac(orderId: string, reason: string, by = SYSTEM, opts: { expired?: boolean; text?: boolean } = {}): Promise<DirectOrder> {
  const r = await withOrderLock(orderId, async () => {
    const o = await getDirectOrder(orderId);
    if (!o) throw new Error('Order not found.');
    if (await readInteracRelease(orderId))
      throw new Error('A durable Interac release claim exists. Reconcile the release before cancelling this order.');
    // A release that just finished (or is running) wins: a received order is never cancelled here.
    if (o.status !== 'awaiting_payment' || !o.interac || claimFresh(o.interac)) return { o, done: false };
    const i = o.interac;
    if (i.receivedAt) {
      // The transfer was confirmed received and the release stopped half-way. The expiry never cancels it (tickInterac
      // flags it for a person instead). A PERSON may still cancel it: the money stays flagged until a person decides —
      // send it to the kitchen anyway (releaseLateInterac resumes the release), or return it by hand. Never refunded here.
      if (opts.expired) return { o, done: false };
      const amount = (i.amount ?? o.total).toFixed(2);
      const flag = `Virement Interac ${i.reference} confirmé reçu (${amount} $) puis commande annulée — une personne décide : envoyer en cuisine quand même, ou retourner l’argent à la main.${o.posOrderId ? ` La commande Clover ${o.posOrderId} existe déjà : annulez-la dans Clover si besoin.` : ''} Food Hub ne rembourse jamais tout seul.`;
      return {
        o: await addDirectEvent(o, 'cancelled', `${reason} — the Interac e-Transfer ${i.reference} (${amount} $) was already confirmed received: flagged for a person (send to the kitchen anyway, or return the money by hand)`, by, {
          status: 'cancelled', attention: flag,
          interac: { ...i, cancelledAt: new Date().toISOString(), cancelReason: reason, releaseClaim: undefined, releaseClaimAt: undefined, lateTransfers: [...(i.lateTransfers ?? []), { at: i.receivedAt, by: i.receivedBy ?? by }] },
        }),
        done: true,
      };
    }
    return { o: await addDirectEvent(o, 'cancelled', reason, by, { status: 'cancelled', attention: undefined, interac: { ...i, cancelledAt: new Date().toISOString(), cancelReason: reason } }), done: true };
  });
  if (!r.done) return r.o;
  let next = r.o;
  if (opts.text !== false && next.interac) {
    const sms = await textCustomer(next, opts.expired ? INTERAC_SMS.expired(next, next.interac.lang) : INTERAC_SMS.cancelled(next, next.interac.lang), 'interac_cancelled');
    next = await addDirectEvent(next, sms.ok ? 'sms_cancelled' : 'sms_failed', sms.ok ? 'Customer told: cancelled; a transfer already sent is returned by a person' : `Cancel text not sent: ${sms.message}`, SYSTEM);
  }
  return next;
}

/**
 * Pickup only: the customer pays at the counter instead. The transfer is not expected any more, so the Interac fee
 * (and its taxes) comes off the order: Clover, the confirmation text and the invoice carry the price without it. The
 * order then goes to Clover and the kitchen. A transfer already confirmed received cannot switch (finish its release).
 */
export async function interacPayAtCounter(orderId: string, actor: Actor): Promise<DirectOrder> {
  const converted = await withOrderLock(orderId, async () => {
    const cur = await getDirectOrder(orderId);
    if (!cur?.interac || cur.status !== 'awaiting_payment') throw new Error('This order is not waiting for an Interac e-Transfer.');
    if (await readInteracRelease(orderId)) throw new Error('An Interac release claim already exists; finish its reconciliation before switching to counter payment.');
    await reserveManualInteracLane(cur);
    if (cur.fulfillment !== 'pickup') throw new Error('A delivery is paid before the courier leaves: text the instructions again, or cancel.');
    if (claimFresh(cur.interac)) return null;
    if (cur.interac.receivedAt) throw new Error(STOPPED_HALF_WAY(cur));
    const fee = feesTotal(cur.fees);
    const loc = (await getCatalog()).locations.find((l) => l.code === cur.locationCode);
    const t = totalsFor(cur.lines, cur.deliveryFee, cur.tip, true, loc ? locationProvince(loc) : DEFAULT_PROVINCE);
    return addDirectEvent(cur, 'pay_at_counter', `The customer pays at the counter (Interac e-Transfer no longer expected)${fee > 0 ? ` — Interac fee ${fee.toFixed(2)} $ removed, total ${t.total.toFixed(2)} $ (was ${cur.total.toFixed(2)} $)` : ''}`, actor.name, {
      status: 'new', payment: 'pay_at_pickup', fees: undefined, subtotal: t.subtotal, tax: t.tax, total: t.total,
      interac: { ...cur.interac, cancelledAt: new Date().toISOString(), cancelReason: 'pay at the counter' },
    });
  });
  if (!converted) return (await getDirectOrder(orderId))!;
  let next = converted;
  const pos = await createDirectOrderInClover(next);
  next = pos.ok
    ? await addDirectEvent(next, 'pos_injected', `Created in Clover (${pos.posOrderId})${pos.printed ? ` — ${pos.printed}` : ''}`, undefined, { posOrderId: pos.posOrderId, posError: undefined, status: 'in_kitchen' })
    : await addDirectEvent(next, pos.skipped ? 'pos_skipped' : 'pos_failed', pos.error, undefined, { posError: pos.skipped ? undefined : pos.error });
  if (next.customer.phone) await confirmToCustomer(next);
  return (await getDirectOrder(next.id)) ?? next;
}

/** A release that stopped after "paid" (still held, claim stale): one flag for a person, once. Never cancelled. */
async function flagStalledRelease(orderId: string, now: number): Promise<void> {
  const flagged = await withOrderLock(orderId, async () => {
    const cur = await getDirectOrder(orderId);
    if (!cur?.interac || !interacReleaseStarted(cur) || cur.interac.releaseStalledAt || claimFresh(cur.interac, now)) return null;
    const i = cur.interac;
    const flag = `Virement Interac ${i.reference} confirmé reçu${i.receivedBy ? ` par ${i.receivedBy}` : ''}, mais l’envoi en cuisine s’est arrêté — appuyez sur « Virement reçu » pour le terminer (pas de deuxième billet).`;
    return addDirectEvent(cur, 'interac_stalled', `The release stopped after the transfer was confirmed (${i.receivedBy ?? 'a person'}): flagged for a person — press "Transfer received" to finish it`, SYSTEM, { attention: flag, interac: { ...i, releaseStalledAt: iso(now) } });
  });
  if (flagged) await postToChat({ title: `⚠️ ${flagged.number}: Interac transfer confirmed, kitchen not reached — press "Transfer received" again`, text: flagged.attention ?? '', severity: 'warning' }, { purpose: 'interac_stalled', orderId: flagged.id }).catch(() => undefined);
}

/** Background (expansion tick, with own delivery on): the one reminder, then the expiry of held Interac orders. */
export async function tickInterac(now = Date.now()): Promise<{ checked: number; cancelled: number; reminded: number }> {
  const out = { checked: 0, cancelled: 0, reminded: 0 };
  const held = (await listDirectOrders({ since: iso(now - 2 * 86400_000), limit: 1000 })).filter((o) => o.status === 'awaiting_payment' && o.interac);
  for (const o of held) {
    try {
      out.checked++;
      const i = o.interac!;
      if (i.receivedAt) {
        // Confirmed received by a person, release not finished: never reminded, never cancelled. Stopped half-way (claim
        // gone stale: a restart, an error) → flagged once for a person, who presses "Transfer received" to finish it.
        if (!i.releaseStalledAt && !claimFresh(i, now)) await flagStalledRelease(o.id, now);
        continue;
      }
      if (now >= Date.parse(i.expiresAt)) {
        await cancelHeldInterac(o.id, 'Interac e-Transfer not confirmed in time — cancelled', SYSTEM, { expired: true });
        out.cancelled++;
        continue;
      }
      if (i.reminderMin > 0 && !i.remindedAt && now >= Date.parse(i.createdAt) + i.reminderMin * 60_000) {
        const left = Math.max(1, Math.round((Date.parse(i.expiresAt) - now) / 60_000));
        const sms = await textCustomer(o, INTERAC_SMS.reminder(o, i, left, i.lang), 'interac_reminder');
        await withOrderLock(o.id, async () => {
          const cur = await getDirectOrder(o.id);
          if (cur?.interac && cur.status === 'awaiting_payment' && !cur.interac.receivedAt) await addDirectEvent(cur, sms.ok ? 'interac_reminder' : 'sms_failed', sms.ok ? 'Interac reminder texted' : `Reminder not texted: ${sms.message}`, SYSTEM, { interac: { ...cur.interac, remindedAt: iso(now) } });
        });
        if (sms.ok) out.reminded++;
      }
    } catch (e) {
      console.error('[foodhub] interac tick', o.number, e instanceof Error ? e.message : e);
    }
  }
  return out;
}

// — signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-06
