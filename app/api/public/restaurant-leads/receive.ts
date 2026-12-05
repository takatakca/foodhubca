import { NextResponse } from 'next/server';
import { logActivity } from '@/lib/foodhub/activity';
import { allowLead, LEAD_MAX_BODY_BYTES, LEAD_RATE_WINDOW_MS, leadCorsHeaders, notifyLead, parseLead, saveLead, saveLeadOnce } from '@/lib/foodhub/restaurant-leads';
import { FOOD_HUB_SIGNUP_SOURCE } from '@/lib/foodhub/public-merchant-signup';
import { getRepo } from '@/lib/foodhub/repo';
import { clientIp } from '@/lib/foodhub/session';
import { BodyTooLargeError, readText } from '@/lib/foodhub/http';

export async function receiveRestaurantLead(req: Request, channel: 'directory' | 'foodhub') {
  const cors = channel === 'directory' ? leadCorsHeaders(req.headers.get('origin')) : {};
  const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
    NextResponse.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
  // The exact media type, parameters aside. A page on another site can send "text/plain;application/json" without a
  // CORS preflight; requiring application/json makes the browser ask first, and only the allowed origins get a yes.
  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return reply(415, { ok: false, error: 'Send JSON (Content-Type: application/json).' });
  // Reading stops at the cap (it used to read the whole body, then check its size).
  let raw = '';
  try { raw = await readText(req, LEAD_MAX_BODY_BYTES); } catch (error) {
    if (error instanceof BodyTooLargeError) return reply(413, { ok: false, error: 'Too large.' });
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply(400, { ok: false, errors: { body: 'invalid' } }); }

  const parsed = parseLead(body, channel);
  if (parsed.kind === 'honeypot') return reply(202, { ok: true });
  if (parsed.kind === 'invalid') return reply(400, { ok: false, errors: parsed.errors });

  if (channel === 'foodhub' && !parsed.requestId) return reply(400, { ok: false, errors: { requestId: 'required' } });

  if (!allowLead(clientIp(req.headers))) {
    return reply(429, { ok: false, error: 'Too many requests. Please try again in a few minutes.' }, { 'Retry-After': String(LEAD_RATE_WINDOW_MS / 1000) });
  }

  const isFoodHubSignup = parsed.lead.source === FOOD_HUB_SIGNUP_SOURCE;
  if (isFoodHubSignup && process.env.NODE_ENV === 'production' && getRepo().mode !== 'supabase') {
    return reply(503, { ok: false });
  }

  const lead = parsed.requestId
    ? await saveLeadOnce(parsed.lead, parsed.requestId).catch(() => undefined)
    : await saveLead(parsed.lead);
  if (lead === undefined) return reply(503, { ok: false });
  if (lead === null) return reply(202, { ok: true });

  const mail = await notifyLead(lead);
  await logActivity({
    actor: isFoodHubSignup ? FOOD_HUB_SIGNUP_SOURCE : 'on2go.ca', source: 'api', kind: 'message', action: 'restaurant-lead', status: 'info',
    summary: `Nouvelle demande de restaurant : ${lead.restaurant} (${lead.city})`,
    detail: { leadId: lead.id, platforms: lead.platforms, lang: lead.lang, supportMail: mail.support?.ok ?? null, replyMail: mail.reply.ok },
  });
  return reply(202, { ok: true });
}
