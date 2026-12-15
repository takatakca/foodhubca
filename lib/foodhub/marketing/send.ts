// Runs the lifecycle plan. DEFAULT = PLAN ONLY: nothing is sent and nothing is recorded.
// A real send needs ALL of: live=true in the call, FOODHUB_MARKETING_LIVE=true on the server, and
// FOODHUB_MARKETING_UNSUBSCRIBE_URL set to the public URL of /api/public/marketing/unsubscribe (every message carries it with the customer's signed token: CASL / Loi 25). Every attempt goes through
// lib/foodhub/notify (so it lands in the outbox, recipient masked). A send is recorded in "marketing_sends" only
// when the provider accepted it, or when the answer was lost (uncertain): then it is NEVER resent.
import { nowIso } from '../config';
import { normalizeEmail, normalizePhone, sendEmail, sendSms } from '../notify';
import { getRepo } from '../repo';
import { loadMarketableCustomers } from './data';
import { unsubscribeLink } from './unsubscribe';
import { DEFAULT_LIFECYCLE_CONFIG, planLifecycle, type CampaignKind, type LifecycleConfig, type PlannedSend, type SendRecord, type Skipped } from './lifecycle';

export const MARKETING_SENDS = 'marketing_sends';
const DEFAULT_MAX = 50;

interface SendDoc extends SendRecord { channel: 'sms' | 'email'; ok: boolean; uncertain?: boolean; ref?: string }

export async function loadSendHistory(): Promise<SendRecord[]> {
  const docs = await getRepo().listDocs<SendDoc>(MARKETING_SENDS, { limit: 100_000 });
  return docs.map((d) => d.data).filter((s) => s && (s.ok || s.uncertain)).map(({ customerId, kind, campaignKey, at }) => ({ customerId, kind, campaignKey, at }));
}

export function liveEnabled(env: NodeJS.ProcessEnv = process.env): { ok: boolean; reason?: string } {
  if (env.FOODHUB_MARKETING_LIVE !== 'true') return { ok: false, reason: 'FOODHUB_MARKETING_LIVE is not "true"' };
  if (!String(env.FOODHUB_MARKETING_UNSUBSCRIBE_URL ?? '').trim()) return { ok: false, reason: 'FOODHUB_MARKETING_UNSUBSCRIBE_URL is not set (an opt-out is mandatory)' };
  return { ok: true };
}

const COPY: Record<'fr' | 'en', Record<CampaignKind, { subject: string; body: string }>> = {
  fr: {
    welcome: { subject: 'Merci pour votre première commande', body: 'Merci d\'avoir commandé directement chez nous. Commandez en direct, c\'est simple et sans commission de plateforme.' },
    win_back: { subject: 'On s\'ennuie de vous', body: 'Ça fait un moment ! Revenez commander directement chez nous.' },
    vip: { subject: 'Merci d\'être un client fidèle', body: 'Vous êtes l\'un de nos meilleurs clients. Merci de votre fidélité !' },
    seasonal: { subject: 'Nos offres de saison', body: 'Découvrez nos nouveautés de saison, à commander directement chez nous.' },
  },
  en: {
    welcome: { subject: 'Thanks for your first order', body: 'Thanks for ordering direct. Ordering with us directly is simple and has no platform commission.' },
    win_back: { subject: 'We miss you', body: 'It has been a while! Come back and order directly from us.' },
    vip: { subject: 'Thank you for being a loyal customer', body: 'You are one of our best customers. Thank you for your loyalty!' },
    seasonal: { subject: 'Our seasonal specials', body: 'See what is new this season, available to order directly from us.' },
  },
};

export function renderMessage(p: Pick<PlannedSend, 'kind' | 'lang'>, unsubscribeUrl: string): { subject: string; text: string } {
  const c = COPY[p.lang][p.kind];
  const out = p.lang === 'fr' ? 'Se désabonner' : 'Unsubscribe';
  return { subject: c.subject, text: `${c.body}\n\n${out} : ${unsubscribeUrl}` };
}

export interface RunResult {
  live: boolean;
  liveBlockedReason?: string;
  planned: PlannedSend[];
  skipped: Skipped[];
  sent: Array<{ customerId: string; campaignKey: string; channel: 'sms' | 'email'; ok: boolean; uncertain?: boolean; message: string }>;
  /** Planned but held (SMS quiet hours) or over the per-run cap: picked up by the next run. */
  deferred: number;
}

export async function runLifecycle(opts: { live?: boolean; now?: number; max?: number; cfg?: LifecycleConfig; env?: NodeJS.ProcessEnv } = {}): Promise<RunResult> {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  const gate = liveEnabled(env);
  const live = Boolean(opts.live) && gate.ok;
  const [{ customers }, history] = await Promise.all([loadMarketableCustomers({ now }), loadSendHistory()]);
  const { planned, skipped } = planLifecycle(customers, history, now, opts.cfg ?? DEFAULT_LIFECYCLE_CONFIG);
  const base: RunResult = { live, ...(opts.live && !gate.ok ? { liveBlockedReason: gate.reason } : {}), planned, skipped, sent: [], deferred: 0 };
  if (!live) return base;

  const byId = new Map(customers.map((c) => [c.id, c]));
  const url = String(env.FOODHUB_MARKETING_UNSUBSCRIBE_URL).trim();
  const cap = opts.max ?? DEFAULT_MAX;
  for (const p of planned) {
    if (Date.parse(p.notBefore) > now || base.sent.length >= cap) { base.deferred++; continue; }
    const c = byId.get(p.customerId);
    if (!c || !c.marketingConsent) continue; // consent re-checked at the moment of sending
    // Cross-container guard: the first claim of (customer, campaign) wins; a lost claim means someone else sends it.
    const claimed = await getRepo().claimKv(`marketing_send:${p.customerId}:${p.campaignKey}:${Math.floor(now / 86400_000)}`, { at: nowIso() }).catch(() => false);
    if (!claimed) continue;
    const msg = renderMessage(p, await unsubscribeLink(url, p.customerId));
    const meta = { purpose: `marketing:${p.campaignKey}`, by: 'lifecycle' };
    const to = p.channel === 'email' ? normalizeEmail(c.email) : normalizePhone(c.phone);
    if (!to) continue;
    const r = p.channel === 'email' ? await sendEmail({ to, subject: msg.subject, text: msg.text }, meta) : await sendSms({ to, body: msg.text }, meta);
    base.sent.push({ customerId: p.customerId, campaignKey: p.campaignKey, channel: p.channel, ok: r.ok, ...(r.uncertain ? { uncertain: true } : {}), message: r.message });
    if (r.ok || r.uncertain) {
      const doc: SendDoc = { customerId: p.customerId, kind: p.kind, campaignKey: p.campaignKey, at: now, channel: p.channel, ok: r.ok, ...(r.uncertain ? { uncertain: true } : {}), ...(r.ref ? { ref: r.ref } : {}) };
      await getRepo().putDocs<SendDoc>(MARKETING_SENDS, [{ id: `${p.customerId}:${p.campaignKey}:${now}`, key: p.customerId, at: new Date(now).toISOString(), data: doc }]);
    }
  }
  return base;
}
