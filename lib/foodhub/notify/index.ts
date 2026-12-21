// Outbound messages: email (SMTP only, see email.ts), SMS + voice calls (Twilio), team chat (Slack / Teams / Discord /
// Google Chat incoming webhook). Every attempt is written to the "messages" outbox (recipient masked),
// so the owner can see what was sent, to whom and whether it worked. Nothing here ever throws.
import crypto from 'node:crypto';
import { getRepo, type Doc } from '../repo';
import { chunk } from '../adapters/common';
import { dryRun, recordDry } from '../dry-run';
import { neverSent, timedFetch } from '../env-utils';
import { canCompareWatchtowerDestination, isCallStatus, isTerminalCallStatus, isTwilioCallSid, watchtowerCallSid, type CallStatus, type WatchtowerCallOutcome, type WatchtowerDestinationCheck } from './call-status';
import { emailConfigured, emailFrom, emailProvider, emailSetupMessage, sendMail } from './email';

// The shared email helpers live in ./email; re-exported so existing imports from '../notify' keep working.
export { emailConfigured, emailFrom };

export type MessageChannel = 'email' | 'sms' | 'call' | 'chat';
export interface SendResult {
  ok: boolean; channel: MessageChannel; message: string; ref?: string; skipped?: boolean;
  /** Failed without an answer (timeout, dropped connection): the provider may still have sent it, so never resend blindly. */
  uncertain?: boolean;
}
export interface OutboxEntry {
  id: string; at: string; channel: MessageChannel; to: string; purpose: string; ok: boolean; skipped?: boolean; uncertain?: boolean;
  message: string; ref?: string; incidentId?: string; orderId?: string; by?: string; preview?: string;
}

export type OutboxHistoryEntry = OutboxEntry & { outcome?: WatchtowerCallOutcome };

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

async function record(e: Omit<OutboxEntry, 'id' | 'at'>): Promise<void> {
  try {
    const id = crypto.randomUUID();
    const at = new Date().toISOString();
    await getRepo().putDocs<OutboxEntry>(OUTBOX, [{ id, at, key: e.incidentId ?? e.orderId ?? e.purpose, data: { ...e, id, at } }]);
  } catch (err) {
    console.error('[foodhub] outbox write failed', err);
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
      r = { ok: false, channel: 'email', message: f.kind === 'http' ? `Email HTTP ${f.status}: ${f.detail}`.trim() : f.kind === 'smtp' ? `SMTP error: ${f.detail}` : f.kind === 'network' ? `Network error: ${f.detail}` : f.detail };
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
export async function placeCall(input: { to: string; say: string; lang?: 'fr' | 'en' }, meta: Meta): Promise<SendResult> {
  const to = normalizePhone(input.to);
  const simulated = to ? dry('call', to, input.say, meta) : null;
  if (simulated) return simulated;
  let r: SendResult;
  if (!to) r = { ok: false, channel: 'call', message: 'Invalid phone number.' };
  else if (!callConfigured()) r = { ok: false, skipped: true, channel: 'call', message: 'Phone calls are not set up (Twilio + TWILIO_FROM).' };
  else {
    const fr = (input.lang ?? 'fr') === 'fr';
    const voice = fr ? 'language="fr-CA" voice="Polly.Chantal"' : 'language="en-US" voice="Polly.Joanna"';
    const twiml = `<Response><Say ${voice}>${xml(input.say)}</Say><Pause length="1"/><Say ${voice}>${xml(input.say)}</Say></Response>`;
    try {
      const res = await timedFetch(twilioUrl('Calls.json'), {
        method: 'POST', headers: { Authorization: twilioAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM!, Twiml: twiml }).toString(),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) r = { ok: false, channel: 'call', message: `Twilio HTTP ${res.status}: ${body?.message ?? ''}`.trim() };
      else if (isTwilioCallSid(body?.sid)) r = { ok: true, channel: 'call', message: 'Calling', ref: body.sid };
      else r = { ok: false, channel: 'call', message: 'Twilio did not confirm the call reference.', uncertain: true };
      await twilioCredit(r.ok, res.status, body);
    } catch (e) {
      r = networkFailure('call', e);
    }
  }
  await record({ channel: 'call', to: to ? maskPhone(to) : '?', purpose: meta.purpose, ok: r.ok, skipped: r.skipped, uncertain: r.uncertain, message: r.message, ref: r.ref, incidentId: meta.incidentId, orderId: meta.orderId, by: meta.by, preview: input.say.slice(0, 160) });
  return r;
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
  await record({ channel: 'chat', to: 'team chat', purpose: meta.purpose, ok: r.ok, skipped: r.skipped, uncertain: r.uncertain, message: r.message, incidentId: meta.incidentId, orderId: meta.orderId, by: meta.by, preview: input.title });
  return r;
}

function watchtowerCallBinding(entry: Doc<OutboxEntry> | null) {
  if (!entry?.data || entry.id !== entry.data.id) return null;
  const { data } = entry;
  const sid = watchtowerCallSid(data);
  if (!sid) return null;
  const id = crypto.createHash('sha256').update(JSON.stringify([
    entry.id, entry.key ?? null, entry.at ?? null, data.id, data.at, data.incidentId, data.purpose, data.to, sid,
  ])).digest('hex');
  return { id, sid };
}

/** Only telephone numbers may be compared. Stripping letters or masking characters can manufacture a match. */
function completePhone(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\+?[\d(][\d ().-]*\d$/.test(value.trim())) return null;
  const number = normalizePhone(value);
  if (!number || !/^\+[1-9]\d{7,14}$/.test(number)) return null;
  return number.startsWith('+1') && number.length !== 12 ? null : number;
}

async function firstCallDestination(id: string, incidentId: string) {
  const { firstAlertCallTarget, getIncident, readStoredWatchSettings } = await import('../watch/engine');
  const { getCatalog } = await import('../catalog');
  const [receipt, incident] = await Promise.all([getRepo().getDoc<OutboxEntry>(OUTBOX, id), getIncident(incidentId)]);
  const binding = watchtowerCallBinding(receipt);
  if (!binding || receipt?.id !== id || receipt.key !== incidentId || receipt.data.incidentId !== incidentId || receipt.data.ok !== true
    || incident?.id !== incidentId || !incident.locationCode || !canCompareWatchtowerDestination(incident.kind, receipt.data.purpose)) return null;

  const [settings, catalog] = await Promise.all([readStoredWatchSettings(), getCatalog({ strict: true })]);
  const kitchen = catalog.locations.find((location) => location.code === incident.locationCode && location.active);
  const shared = settings?.screenAlertPhone;
  const target = kitchen && (shared == null || typeof shared === 'string')
    ? firstAlertCallTarget(incident.kind, shared?.trim() || null, kitchen.phone ?? undefined) : null;
  const expected = completePhone(target?.to);
  const source: WatchtowerDestinationCheck['source'] = expected ? (target?.purpose === 'alert_shared_screen' ? 'shared' : 'kitchen') : null;
  // Keep the incident's identity and attribution stable even when two kitchens share the same phone.
  const identity = JSON.stringify([binding.id, incident.key, incident.openedAt, incident.kind, incident.locationCode, incident.deviceId,
    incident.storeId, incident.brandName, incident.channel]);
  return { identity, sid: binding.sid, expected, source };
}

/** Compare a provider's complete dialled number with today's eligible destination. No number or comparison is persisted. */
export async function compareWatchtowerCallDestination(id: string, incidentId: string): Promise<WatchtowerDestinationCheck | { error: 'not_found' | 'not_configured' | 'unavailable' }> {
  try {
    const before = await firstCallDestination(id, incidentId);
    if (!before) return { error: 'not_found' };
    if (!before.expected) return { result: 'unavailable', source: null, checkedAt: new Date().toISOString() };
    const account = process.env.TWILIO_ACCOUNT_SID;
    if (!account || !process.env.TWILIO_AUTH_TOKEN) return { error: 'not_configured' };
    const response = await timedFetch(twilioUrl(`Calls/${before.sid}.json`), {
      method: 'GET', headers: { Authorization: twilioAuth() }, redirect: 'error',
    });
    if (!response.ok) return { error: 'unavailable' };
    const call = await response.json();
    if (call?.sid !== before.sid || (call.account_sid !== undefined && call.account_sid !== account)
      || (call.direction !== undefined && call.direction !== 'outbound-api')) return { error: 'unavailable' };

    const current = await firstCallDestination(id, incidentId);
    if (!current || current.identity !== before.identity || current.source !== before.source || current.expected !== before.expected) {
      return { error: 'unavailable' };
    }
    const dialled = completePhone(call.to);
    const result = dialled ? (dialled === current.expected ? 'matches' : 'differs') : 'unavailable';
    return { result, source: current.source, checkedAt: new Date().toISOString() };
  } catch {
    return { error: 'unavailable' };
  }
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
  const outcomes = new Map<string, WatchtowerCallOutcome>();
  // Limit the size of each PostgREST URL, including its list of SHA-256 identifiers.
  for (const ids of chunk([...lookup.keys()], 64)) {
    const rows = await getRepo().listDocs<WatchtowerCallOutcome>(CALL_OUTCOMES, { ids, limit: ids.length });
    for (const { id, data } of rows) {
      const receiptId = lookup.get(id);
      const outcome = visibleOutcome(data);
      if (receiptId && outcome) outcomes.set(receiptId, outcome);
    }
  }
  return outcomes;
}

/** On owner request, verify one recorded call. Retain only provider-confirmed terminal outcomes. */
export async function lookupWatchtowerCall(id: string, incidentId?: string): Promise<{ status: CallStatus; outcome?: WatchtowerCallOutcome } | { error: 'not_found' | 'not_configured' | 'unavailable' }> {
  const repo = getRepo();
  const entry = await repo.getDoc<OutboxEntry>(OUTBOX, id);
  if (incidentId && (entry?.key !== incidentId || entry.data.incidentId !== incidentId)) return { error: 'not_found' };
  const binding = watchtowerCallBinding(entry);
  if (!binding) return { error: 'not_found' };
  const { id: proofId, sid } = binding;

  try {
    const stored = async () => visibleOutcome((await repo.getDoc<WatchtowerCallOutcome>(CALL_OUTCOMES, proofId))?.data);
    const saved = await stored().catch(() => undefined);
    if (saved) return { status: saved.status, outcome: saved };
    if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) return { error: 'not_configured' };
    const response = await timedFetch(twilioUrl(`Calls/${sid}.json`), {
      method: 'GET',
      headers: { Authorization: twilioAuth() },
      redirect: 'error',
    });
    if (!response.ok) return { error: 'unavailable' };
    const call = await response.json();
    if (call?.sid !== sid || !isCallStatus(call.status)) return { error: 'unavailable' };
    if (watchtowerCallBinding(await repo.getDoc<OutboxEntry>(OUTBOX, id))?.id !== proofId) return { error: 'unavailable' };
    if (!isTerminalCallStatus(call.status)) return { status: call.status };

    const verifiedAt = new Date().toISOString();
    const proof = { id: proofId, at: verifiedAt, data: { status: call.status, verifiedAt } };
    const inserted = await repo.insertDocIfNew(CALL_OUTCOMES, proof).catch(() => false);
    // A concurrent check or a lost write response can leave the one authoritative proof already stored.
    const outcome = inserted ? proof.data : await stored().catch(() => undefined);
    // A read-only proof store must not hide the provider's answer or label it as durably saved.
    return outcome ? { status: outcome.status, outcome } : { status: call.status };
  } catch { /* Timeout, network errors and malformed responses all have the same public result. */ }
  return { error: 'unavailable' };
}

/** Preserve the stored receipt for outcome matching; only the displayed copy has a masked destination. */
export function maskedHistoryPhone(destination: string): string {
  const phone = /^\+\d•{3,10}\d{4}$/.test(destination) ? destination : normalizePhone(destination);
  return phone ? maskPhone(phone) : '?';
}

// `until` (exclusive) reads an older page of the log: messages sent strictly before that time.
export async function listOutbox(limit = 200, { includeCallOutcomes = false, until }: { includeCallOutcomes?: boolean; until?: string } = {}): Promise<OutboxHistoryEntry[]> {
  const entries = await getRepo().listDocs<OutboxHistoryEntry>(OUTBOX, { limit, until });
  const outcomes = includeCallOutcomes ? await listWatchtowerCallOutcomes(entries) : null;
  return entries.map(({ id, data }) => {
    const row = { ...data };
    // Only the independently stored, receipt-bound proof may supply a terminal result.
    delete row.outcome;
    if (row.channel === 'call' || row.channel === 'sms') row.to = maskedHistoryPhone(row.to);
    const outcome = outcomes?.get(id);
    if (outcome) row.outcome = outcome;
    return row;
  });
}
