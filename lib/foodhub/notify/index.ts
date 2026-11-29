// Outbound messages: email (SMTP or Resend, see email.ts), SMS + voice calls (Twilio), team chat (Slack / Teams / Discord /
// Google Chat incoming webhook). Every attempt is written to the "messages" outbox (recipient masked),
// so the owner can see what was sent, to whom and whether it worked. Nothing here ever throws.
import crypto from 'node:crypto';
import { chunk } from '../adapters/common';
import { getRepo, type Doc } from '../repo';
import { dryRun, recordDry } from '../dry-run';
import { neverSent, timedFetch } from '../env-utils';
import { isCallStatus, isTerminalCallStatus, isTwilioCallSid, watchtowerCallSid, type CallStatus, type WatchtowerCallOutcome } from './call-status';
import { emailConfigured, emailFrom, emailProvider, emailSetupMessage, sendMail } from './email';

// The shared email helpers live in ./email; re-exported so existing imports from '../notify' keep working.
export { emailConfigured, emailFrom };

export type MessageChannel = 'email' | 'sms' | 'call' | 'chat';
export interface SendResult {
  ok: boolean; channel: MessageChannel; message: string; ref?: string; skipped?: boolean;
  /** Failed without an answer (timeout, dropped connection): the provider may still have sent it, so never resend blindly. */
  uncertain?: boolean;
  /** The voice request was never sent, or the provider explicitly rejected it without starting a call. */
  definitelyUnsent?: true;
}
export interface OutboxEntry {
  id: string; at: string; channel: MessageChannel; to: string; purpose: string; ok: boolean; skipped?: boolean; uncertain?: boolean;
  message: string; ref?: string; incidentId?: string; orderId?: string; by?: string; preview?: string;
}

export const OUTBOX = 'messages';
const CALL_OUTCOMES = 'watchtower_call_outcomes';
const strip = (u: string) => u.replace(/\/+$/, '');

export function smsConfigured(): boolean { return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_FROM || process.env.TWILIO_MESSAGING_SERVICE_SID)); }
export function callConfigured(): boolean { return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM); }
export function chatConfigured(): boolean { return Boolean(process.env.ALERT_WEBHOOK_URL); }
export function aiConfigured(): boolean { return Boolean(process.env.ANTHROPIC_API_KEY); }

export function channelsStatus() {
  return { email: emailConfigured(), emailProvider: emailProvider(), sms: smsConfigured(), call: callConfigured(), chat: chatConfigured(), ai: aiConfigured() };
}

/** North-American numbers to E.164 (+15145550123). Returns null when it does not look like a phone number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const digits = s.replace(/[^\d]/g, '');
  if (s.startsWith('+') && digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : null;
}

export function maskEmail(e: string): string {
  const [u, d] = e.split('@');
  return d ? `${u.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, u.length - 1)))}@${d}` : e;
}
export function maskPhone(p: string): string { return p.length <= 6 ? p : `${p.slice(0, 2)}${'•'.repeat(p.length - 6)}${p.slice(-4)}`; }
export function maskContact(c: string): string { return c.includes('@') ? maskEmail(c) : maskPhone(c); }

async function record(e: Omit<OutboxEntry, 'id' | 'at'>): Promise<'call-receipt-unconfirmed' | void> {
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  const data: OutboxEntry = { ...e, id, at };
  const hasWatchtowerReceipt = watchtowerCallSid(data) !== null;
  const doc = { id, at, key: e.incidentId ?? e.orderId ?? e.purpose, data };
  const save = async () => getRepo().putDocs<OutboxEntry>(OUTBOX, [doc]);
  try {
    await save().catch((error) => {
      if (!hasWatchtowerReceipt) throw error;
      // Retrying this upsert preserves the same row even if the original write committed.
      return save();
    });
  } catch (err) {
    console.error('[foodhub] outbox write failed', err);
    if (hasWatchtowerReceipt) return 'call-receipt-unconfirmed';
  }
}

type Meta = {
  purpose: string; incidentId?: string; orderId?: string; by?: string; /** do not keep the text (sign-in codes) */ secret?: boolean;
  /** Text kept in the outbox instead of the message (a payment link's secret token never lands there). */
  preview?: string;
};

/** Inside the call simulator (dry-run.ts): recorded, never sent. */
function dry(channel: MessageChannel, to: string, body: string, meta: Meta): SendResult | null {
  const ctx = dryRun();
  if (!ctx) return null;
  recordDry(ctx, { channel, to: channel === 'chat' ? 'team chat' : maskContact(to), purpose: meta.purpose, body: meta.secret ? '(secret)' : body });
  return { ok: true, channel, message: 'Simulation — not sent', ref: 'simulated' };
}

export async function sendEmail(input: { to: string; subject: string; text: string; html?: string }, meta: Meta): Promise<SendResult> {
  const to = normalizeEmail(input.to);
  const simulated = to ? dry('email', to, `${input.subject}\n${input.text}`, meta) : null;
  if (simulated) return simulated;
  let r: SendResult;
  if (!to) r = { ok: false, channel: 'email', message: 'Invalid email address.' };
  else if (!emailConfigured()) r = { ok: false, skipped: true, channel: 'email', message: emailSetupMessage('auth') };
  else {
    const m = await sendMail({ to: [to], subject: input.subject, text: input.text, ...(input.html ? { html: input.html } : {}) }, 'auth');
    if (m.ok) r = { ok: true, channel: 'email', message: 'Sent', ref: m.ref };
    else {
      const f = m.failure;
      r = { ok: false, channel: 'email', message: f.kind === 'http' ? `Resend HTTP ${f.status}: ${f.detail}`.trim() : f.kind === 'smtp' ? `SMTP error: ${f.detail}` : f.kind === 'network' ? `Network error: ${f.detail}` : f.detail };
    }
  }
  await record({ channel: 'email', to: to ? maskEmail(to) : String(input.to).slice(0, 3), purpose: meta.purpose, ok: r.ok, skipped: r.skipped, message: r.message, ref: r.ref, incidentId: meta.incidentId, orderId: meta.orderId, by: meta.by, preview: meta.secret ? undefined : input.subject });
  return r;
}

/** Twilio out of balance → ONE owner alert per incident; a later success re-arms it (phone/credit-alert.ts). Never throws. */
async function twilioCredit(ok: boolean, status: number, body: { code?: unknown; message?: unknown } | null): Promise<void> {
  try {
    const { noteCreditRecovered, noteLowCredit, twilioLowBalance } = await import('../phone/credit-alert');
    if (ok) await noteCreditRecovered('twilio');
    else if (twilioLowBalance(status, body)) await noteLowCredit('twilio', `HTTP ${status}${body?.code ? ` code ${String(body.code)}` : ''}: ${String(body?.message ?? '').slice(0, 120)}`);
  } catch { /* an alert problem never blocks a message */ }
}

function twilioAuth() {
  return `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`;
}
function twilioUrl(path: string) {
  return `${strip(process.env.TWILIO_BASE_URL || 'https://api.twilio.com')}/2010-04-01/Accounts/${encodeURIComponent(process.env.TWILIO_ACCOUNT_SID || '')}/${path}`;
}

/** A fetch that threw. Unless the request surely never left (DNS failure, connection refused), its outcome is unknown. */
function networkFailure(channel: MessageChannel, e: unknown): SendResult {
  return { ok: false, channel, message: `Network error: ${e instanceof Error ? e.message : String(e)}`, ...(neverSent(e) ? {} : { uncertain: true }) };
}

export async function sendSms(input: { to: string; body: string; /** Our own Twilio number to send from (e.g. the number the customer called); default TWILIO_FROM / the messaging service. */ from?: string }, meta: Meta): Promise<SendResult> {
  const to = normalizePhone(input.to);
  const simulated = to ? dry('sms', to, input.body, meta) : null;
  if (simulated) return simulated;
  let r: SendResult;
  if (!to) r = { ok: false, channel: 'sms', message: 'Invalid phone number.' };
  else if (!smsConfigured()) r = { ok: false, skipped: true, channel: 'sms', message: 'SMS is not set up (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM).' };
  else {
    const form = new URLSearchParams({ To: to, Body: input.body.slice(0, 1500) });
    const own = normalizePhone(input.from);
    if (own) form.set('From', own);
    else if (process.env.TWILIO_MESSAGING_SERVICE_SID) form.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID);
    else form.set('From', process.env.TWILIO_FROM!);
    try {
      const res = await timedFetch(twilioUrl('Messages.json'), { method: 'POST', headers: { Authorization: twilioAuth(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
      const body = await res.json().catch(() => ({}));
      r = res.ok ? { ok: true, channel: 'sms', message: 'Sent', ref: body?.sid } : { ok: false, channel: 'sms', message: `Twilio HTTP ${res.status}: ${body?.message ?? ''}`.trim() };
      await twilioCredit(res.ok, res.status, body);
    } catch (e) {
      r = networkFailure('sms', e);
    }
  }
  await record({ channel: 'sms', to: to ? maskPhone(to) : '?', purpose: meta.purpose, ok: r.ok, skipped: r.skipped, message: r.message, ref: r.ref, incidentId: meta.incidentId, orderId: meta.orderId, by: meta.by, preview: meta.secret ? undefined : (meta.preview ?? input.body).slice(0, 160) });
  return r;
}

const xml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));

/** A short spoken alert, read twice. */
export async function placeCall(input: { to: string; say: string; lang?: 'fr' | 'en' }, meta: Meta & { trackOutcome?: true }): Promise<SendResult> {
  const to = normalizePhone(input.to);
  const simulated = to ? dry('call', to, input.say, meta) : null;
  if (simulated) return simulated;
  let r: SendResult;
  let definitelyUnsent = false;
  if (!to) {
    definitelyUnsent = true;
    r = { ok: false, channel: 'call', message: 'Invalid phone number.' };
  } else if (!callConfigured()) {
    definitelyUnsent = true;
    r = { ok: false, skipped: true, channel: 'call', message: 'Phone calls are not set up (Twilio + TWILIO_FROM).' };
  } else {
    const fr = (input.lang ?? 'fr') === 'fr';
    const voice = fr ? 'language="fr-CA" voice="Polly.Chantal"' : 'language="en-US" voice="Polly.Joanna"';
    const twiml = `<Response><Say ${voice}>${xml(input.say)}</Say><Pause length="1"/><Say ${voice}>${xml(input.say)}</Say></Response>`;
    try {
      const res = await timedFetch(twilioUrl('Calls.json'), {
        method: 'POST', headers: { Authorization: twilioAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM!, Twiml: twiml }).toString(),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        definitelyUnsent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 409;
        const uncertain = meta.trackOutcome && (res.status >= 500 || res.status === 408 || res.status === 409);
        r = { ok: false, channel: 'call', message: `Twilio HTTP ${res.status}: ${body?.message ?? ''}`.trim(),
          ...(uncertain ? { uncertain: true } : {}) };
      } else if (isTwilioCallSid(body?.sid)) r = { ok: true, channel: 'call', message: 'Calling', ref: body.sid };
      else r = { ok: false, channel: 'call', message: 'Twilio did not confirm the call reference.', uncertain: true };
      await twilioCredit(r.ok, res.status, body);
    } catch (e) {
      r = networkFailure('call', e);
      definitelyUnsent = !r.uncertain;
    }
  }
  const outcome = await record({ channel: 'call', to: to ? maskPhone(to) : '?', purpose: meta.purpose, ok: r.ok, skipped: r.skipped, uncertain: r.uncertain, message: r.message, ref: r.ref, incidentId: meta.incidentId, orderId: meta.orderId, by: meta.by, preview: input.say.slice(0, 160) });
  if (outcome === 'call-receipt-unconfirmed') {
    return { ...r, message: 'Demande d’appel acceptée. Enregistrement du reçu non confirmé dans le journal des messages. / Call request accepted. Receipt storage in the message log is unconfirmed.' };
  }
  return meta.trackOutcome && definitelyUnsent ? { ...r, definitelyUnsent: true } : r;
}

/** Slack / Microsoft Teams / Google Chat / Discord incoming webhook (one URL in ALERT_WEBHOOK_URL). */
export async function postToChat(input: { title: string; text?: string; severity?: 'critical' | 'warning' | 'info'; link?: string }, meta: Meta): Promise<SendResult> {
  let r: SendResult;
  const icon = input.severity === 'critical' ? '🔴' : input.severity === 'warning' ? '🟠' : '🔵';
  const text = `${icon} *${input.title}*${input.text ? `\n${input.text}` : ''}${input.link ? `\n${input.link}` : ''}`;
  const simulated = dry('chat', '', text, meta);
  if (simulated) return simulated;
  if (!chatConfigured()) r = { ok: false, skipped: true, channel: 'chat', message: 'Team chat is not set up (ALERT_WEBHOOK_URL).' };
  else {
    try {
      const res = await timedFetch(process.env.ALERT_WEBHOOK_URL!, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text.replace(/\*/g, '**') }) });
      r = res.ok ? { ok: true, channel: 'chat', message: 'Posted' } : { ok: false, channel: 'chat', message: `Chat webhook HTTP ${res.status}` };
    } catch (e) {
      r = networkFailure('chat', e);
    }
  }
  await record({ channel: 'chat', to: 'team chat', purpose: meta.purpose, ok: r.ok, skipped: r.skipped, message: r.message, incidentId: meta.incidentId, orderId: meta.orderId, by: meta.by, preview: input.title });
  return r;
}

/** Bind the saved proof to the exact receipt and route. Never duplicate the provider reference or phone in storage. */
function watchtowerCallBinding(entry: Doc<OutboxEntry> | null) {
  if (!entry?.data) return null;
  const { data } = entry;
  const sid = watchtowerCallSid(data);
  if (!sid) return null;
  const id = crypto.createHash('sha256').update(JSON.stringify([
    entry.id, entry.key ?? null, entry.at ?? null, data.id, data.at, data.incidentId, data.purpose, data.to, sid,
  ])).digest('hex');
  return { id, sid };
}

function visibleOutcome(data?: WatchtowerCallOutcome | null): WatchtowerCallOutcome | undefined {
  return data && isTerminalCallStatus(data.status) && typeof data.verifiedAt === 'string' && Number.isFinite(Date.parse(data.verifiedAt))
    ? { status: data.status, verifiedAt: data.verifiedAt } : undefined;
}

/** Read the saved outcomes for these accepted receipts without contacting Twilio. */
export async function listWatchtowerCallOutcomes(entries: Doc<OutboxEntry>[]): Promise<Map<string, WatchtowerCallOutcome>> {
  const lookup = new Map<string, string>();
  for (const entry of entries) {
    const binding = watchtowerCallBinding(entry);
    if (binding) lookup.set(binding.id, entry.id);
  }
  const stored = (await Promise.all(chunk([...lookup.keys()], 100).map((ids) =>
    getRepo().listDocs<WatchtowerCallOutcome>(CALL_OUTCOMES, { ids, limit: ids.length }),
  ))).flat();
  const outcomes = new Map<string, WatchtowerCallOutcome>();
  for (const { id, data } of stored) {
    const receiptId = lookup.get(id);
    const outcome = visibleOutcome(data);
    if (receiptId && outcome) outcomes.set(receiptId, outcome);
  }
  return outcomes;
}

/** On owner request, verify one recorded call. Retain only provider-confirmed terminal outcomes. */
export async function lookupWatchtowerCall(id: string): Promise<{ status: CallStatus } | { error: 'not_found' | 'not_configured' | 'unavailable' }> {
  const repo = getRepo();
  const binding = watchtowerCallBinding(await repo.getDoc<OutboxEntry>(OUTBOX, id));
  if (!binding) return { error: 'not_found' };
  const { id: proofId, sid } = binding;

  try {
    const stored = async () => visibleOutcome((await repo.getDoc<WatchtowerCallOutcome>(CALL_OUTCOMES, proofId))?.data);
    const saved = await stored();
    if (saved) return { status: saved.status };
    if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return { error: 'not_configured' };
    const response = await timedFetch(twilioUrl(`Calls/${sid}.json`), {
      method: 'GET',
      headers: { Authorization: twilioAuth() },
      redirect: 'error',
    });
    if (!response.ok) return { error: 'unavailable' };
    const call = await response.json();
    if (call?.sid !== sid || !isCallStatus(call.status)) return { error: 'unavailable' };
    if (!isTerminalCallStatus(call.status)) return { status: call.status };
    if (watchtowerCallBinding(await repo.getDoc<OutboxEntry>(OUTBOX, id))?.id !== proofId) return { error: 'unavailable' };

    const verifiedAt = new Date().toISOString();
    const proof = { id: proofId, at: verifiedAt, data: { status: call.status, verifiedAt } };
    const inserted = await repo.insertDocIfAbsent(CALL_OUTCOMES, proof).catch(() => false);
    // A concurrent check or a lost write response can leave the one authoritative proof already stored.
    const outcome = inserted ? proof.data : await stored();
    if (outcome) return { status: outcome.status };
  } catch { /* Timeout, network errors and malformed responses all have the same public result. */ }
  return { error: 'unavailable' };
}

export async function listOutbox(limit = 200): Promise<OutboxEntry[]> {
  return (await getRepo().listDocs<OutboxEntry>(OUTBOX, { limit })).map((d) => d.data);
}
