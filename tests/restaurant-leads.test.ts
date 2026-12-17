// Restaurant leads: the ON2GO.ca "Join / get listed" form → POST /api/public/restaurant-leads → Settings → Restaurant leads.
// Validation, honeypot, CORS (on2go.ca only), per-IP quota, storage + listing (newest first, status, notes), emails
// skipped without a provider, owner-only console route.
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as leadApi from '../lib/foodhub/restaurant-leads';
import * as notify from '../lib/foodhub/notify';
import {
  allowLead, LEAD_RATE_MAX, leadAutoReplyText, leadCorsHeaders, leadNotificationText, leadOrigin, listLeads, notifyLead, parseLead,
  resetLeadRateLimit, saveLead, updateLead,
} from '../lib/foodhub/restaurant-leads';
import { FOOD_HUB_SIGNUP_SOURCE } from '../lib/foodhub/public-merchant-signup';
import { getRepo } from '../lib/foodhub/repo';
import { resetThrottle } from '../lib/foodhub/session';

const ORIGIN = 'https://on2go.ca';
const URL_ = 'http://hub.local/api/public/restaurant-leads';
const valid = () => ({
  restaurant: 'Chez Mimi', contact: 'Mimi Tremblay', email: 'Mimi@Example.com', phone: '(514) 555-0199', city: 'Montréal',
  address: '123 rue Test', website: 'chezmimi.example', platforms: ['uber', 'direct'], brands: 2, message: 'On veut être sur ON2GO.', lang: 'fr', source: 'on2go.ca', company: '',
});
const post = (body: unknown, headers: Record<string, string> = {}, ip?: string) =>
  new Request(URL_, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', origin: ORIGIN, ...(ip ? { 'x-forwarded-for': ip } : {}), ...headers } });

async function clearLeads() {
  const repo = getRepo();
  const docs = await repo.listDocs('restaurant_leads');
  if (docs.length) await repo.deleteDocs('restaurant_leads', docs.map((d) => d.id));
}

beforeEach(async () => { resetLeadRateLimit(); resetThrottle(); await clearLeads(); });
afterEach(() => { delete process.env.FOODHUB_SUPPORT_EMAIL; delete process.env.FOODHUB_TRUST_PROXY; delete process.env.DASHBOARD_PASSWORD; delete process.env.SESSION_SECRET; });

describe('parseLead (validation)', () => {
  it('accepts a complete form and normalises email, phone and website', () => {
    const r = parseLead(valid());
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect(r.lead.email).toBe('mimi@example.com');
    expect(r.lead.phone).toBe('+15145550199');
    expect(r.lead.website).toBe('https://chezmimi.example');
    expect(r.lead.platforms).toEqual(['uber', 'direct']);
    expect(r.lead.brands).toBe(2);
    expect(r.lead.lang).toBe('fr');
    expect(r.lead.source).toBe('on2go.ca');
  });

  it('refuses missing or malformed fields, one error key per field', () => {
    const r = parseLead({ ...valid(), restaurant: ' ', email: 'not-an-email', phone: '12', platforms: 'uber', brands: 0, lang: 'de', website: 'nope' });
    expect(r.kind).toBe('invalid');
    if (r.kind !== 'invalid') return;
    expect(r.errors).toEqual({ restaurant: 'required', email: 'invalid', phone: 'invalid', platforms: 'invalid', brands: 'invalid', lang: 'invalid', website: 'invalid' });
    const empty = parseLead({});
    expect(empty.kind).toBe('invalid');
    if (empty.kind === 'invalid') expect(empty.errors).toMatchObject({ restaurant: 'required', contact: 'required', city: 'required', email: 'required', phone: 'required', platforms: 'invalid' });
  });

  it('enforces the length limits (message 2000, restaurant 120) and strips control characters', () => {
    const r = parseLead({ ...valid(), message: 'x'.repeat(2001), restaurant: 'y'.repeat(121) });
    expect(r.kind).toBe('invalid');
    if (r.kind === 'invalid') expect(r.errors).toEqual({ message: 'too_long', restaurant: 'too_long' });
    const ok = parseLead({ ...valid(), contact: 'Mi\u0000mi\u0007 T' });
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') expect(ok.lead.contact).toBe('Mimi T');
  });

  it('province: optional two-letter code, upper-cased, the « , QC » suffix of the city dropped when it repeats it', () => {
    const none = parseLead(valid());
    if (none.kind === 'ok') expect(none.lead.province).toBeUndefined();
    const r = parseLead({ ...valid(), city: 'Montréal, qc', province: 'qc' });
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') { expect(r.lead.province).toBe('QC'); expect(r.lead.city).toBe('Montréal'); }
    const keep = parseLead({ ...valid(), city: 'Gatineau, ON', province: 'QC' });
    if (keep.kind === 'ok') expect(keep.lead.city).toBe('Gatineau, ON');
    const bad = parseLead({ ...valid(), province: 'XX' });
    expect(bad.kind).toBe('invalid');
    if (bad.kind === 'invalid') expect(bad.errors).toEqual({ province: 'invalid' });
  });

  it.each(['directory', 'foodhub'] as const)('checks the remaining city after removing a repeated province on %s', (channel) => {
    for (const city of [', QC', 'X, qc']) {
      expect(parseLead({ ...valid(), city, province: 'QC' }, channel)).toEqual({ kind: 'invalid', errors: { city: 'required' } });
    }
    expect(parseLead({ ...valid(), city: 'Montréal, qc', province: 'QC' }, channel)).toMatchObject({
      kind: 'ok', lead: { city: 'Montréal', province: 'QC' },
    });
  });

  it.each(['directory', 'foodhub'] as const)('accepts only numeric counts or decimal integer strings for brands on %s', (channel) => {
    for (const brands of [true, [2], { toString: null }, '0x20', 0, '51', 1.5]) {
      expect(parseLead({ ...valid(), brands }, channel)).toEqual({ kind: 'invalid', errors: { brands: 'invalid' } });
    }
    for (const brands of [1, '2', '50']) {
      expect(parseLead({ ...valid(), brands }, channel)).toMatchObject({ kind: 'ok', lead: { brands: Number(brands) } });
    }
    expect(parseLead({ ...valid(), brands: '' }, channel)).toMatchObject({ kind: 'ok', lead: { brands: undefined } });
  });

  it('single-line fields lose their line breaks (no second email header); restaurant, contact and city refuse links', () => {
    const ok = parseLead({ ...valid(), restaurant: 'Chez\r\nBcc: victim@example.com', city: 'Mont\nréal', message: 'ligne 1\r\nligne 2' });
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.lead.restaurant).toBe('Chez Bcc: victim@example.com');
      expect(ok.lead.city).toBe('Mont réal');
      expect(ok.lead.message).toBe('ligne 1\nligne 2');
    }
    for (const bad of ['Visit https://evil.example', 'www.evil.example', 'evil://x']) {
      const r = parseLead({ ...valid(), restaurant: bad, contact: bad, city: bad });
      expect(r.kind).toBe('invalid');
      if (r.kind === 'invalid') expect(r.errors).toEqual({ restaurant: 'invalid', contact: 'invalid', city: 'invalid' });
    }
  });

  it('optional fields may be absent; unknown platforms are dropped; lang defaults to fr; brands is optional', () => {
    const r = parseLead({ restaurant: 'Resto', contact: 'A B', email: 'a@b.ca', phone: '4385550100', city: 'Laval', platforms: ['skip', 'bogus', 'skip'] });
    expect(r.kind).toBe('ok');
    if (r.kind !== 'ok') return;
    expect(r.lead).toMatchObject({ platforms: ['skip'], lang: 'fr', source: 'on2go.ca' });
    expect(r.lead.address).toBeUndefined();
    expect(r.lead.website).toBeUndefined();
    expect(r.lead.brands).toBeUndefined();
    expect(r.lead.message).toBeUndefined();
  });

  it('honeypot: any value in "company" is a bot', () => {
    expect(parseLead({ ...valid(), company: 'Acme' }).kind).toBe('honeypot');
    expect(parseLead({ company: { toString: null } }, 'foodhub')).toEqual({ kind: 'honeypot' });
    expect(parseLead({ company: [] })).toEqual({ kind: 'honeypot' });
    expect(parseLead({ ...valid(), company: ' ' }).kind).toBe('ok');
    expect(parseLead({ company: 'x' }).kind).toBe('honeypot'); // before validation: the bot sees no field errors
  });
});

describe('CORS', () => {
  it('allows on2go.ca and www.on2go.ca only (no localhost, no partners, no http)', () => {
    expect(leadOrigin('https://on2go.ca')).toBe('https://on2go.ca');
    expect(leadOrigin('https://www.on2go.ca/')).toBe('https://www.on2go.ca');
    expect(leadOrigin('http://on2go.ca')).toBeNull();
    expect(leadOrigin('https://qmaps.ca')).toBeNull();
    expect(leadOrigin('http://localhost:3000')).toBeNull();
    expect(leadOrigin('https://on2go.ca.evil.example')).toBeNull();
    expect(leadOrigin(null)).toBeNull();
    expect(leadCorsHeaders('https://on2go.ca')).toMatchObject({ 'Access-Control-Allow-Origin': 'https://on2go.ca', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' });
    expect(leadCorsHeaders('https://evil.example')).toEqual({ Vary: 'Origin' });
  });
});

describe('per-IP quota', () => {
  it(`allows ${LEAD_RATE_MAX} submissions per window per IP, then refuses until the window passes`, () => {
    const t0 = 1_000_000;
    for (let i = 0; i < LEAD_RATE_MAX; i++) expect(allowLead('1.2.3.4', t0 + i)).toBe(true);
    expect(allowLead('1.2.3.4', t0 + 10)).toBe(false);
    expect(allowLead('5.6.7.8', t0 + 10)).toBe(true); // another IP is not affected
    expect(allowLead('1.2.3.4', t0 + 10 * 60_000 + 1)).toBe(true); // window passed
  });
});

describe('POST /api/public/restaurant-leads', () => {
  it('is public (proxy lets it through), answers 202 with CORS, stores the lead newest first', async () => {
    const { proxy } = await import('../proxy');
    process.env.DASHBOARD_PASSWORD = 'Owner-pass-123';
    process.env.SESSION_SECRET = 's'.repeat(32);
    expect((await proxy(new NextRequest(URL_, { method: 'POST' }))).headers.get('x-middleware-next')).toBe('1');

    const { POST, OPTIONS } = await import('../app/api/public/restaurant-leads/route');
    const res = await POST(post(valid()));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const second = await POST(post({ ...valid(), restaurant: 'Deuxième' }));
    expect(second.status).toBe(202);
    const leads = await listLeads();
    expect(leads.map((l) => l.restaurant)).toEqual(['Deuxième', 'Chez Mimi']);
    expect(leads[1]).toMatchObject({ status: 'new', notes: '', email: 'mimi@example.com', phone: '+15145550199', lang: 'fr', source: 'on2go.ca' });
    expect(leads[1].id).toMatch(/^[0-9a-f-]{36}$/);

    const pre = await OPTIONS(new Request(URL_, { method: 'OPTIONS', headers: { origin: 'https://www.on2go.ca' } }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://www.on2go.ca');
    const other = await OPTIONS(new Request(URL_, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it.each(['fr', 'en'] as const)('accepts a %s Food Hub signup from the same site and stores the source', async (lang) => {
    const { POST } = await import('../app/api/public/restaurant-leads/route');
    const res = await POST(post({
      ...valid(), lang, source: FOOD_HUB_SIGNUP_SOURCE, province: 'QC', platforms: ['uber', 'skip'],
    }, { origin: `https://${FOOD_HUB_SIGNUP_SOURCE}` }));

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const [lead] = await listLeads();
    expect(lead).toMatchObject({
      source: FOOD_HUB_SIGNUP_SOURCE, lang, email: 'mimi@example.com',
      province: 'QC', platforms: ['uber', 'skip'], status: 'new',
    });
    expect(leadNotificationText(lead).subject).toContain('[TAKATAK Food Hub]');
    const reply = leadAutoReplyText(lead);
    expect(reply.text).toContain('Clover');
    expect(reply.text).not.toMatch(/ON2GO|deux jours|two business days/);
    expect(reply.text).toContain(lang === 'fr' ? 'Bonjour Mimi Tremblay' : 'Hello Mimi Tremblay');
  });

  it('never accepts a production Food Hub signup into memory, while legacy directory intake keeps its contract', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    try {
      const { POST } = await import('../app/api/public/restaurant-leads/route');
      const signup = await POST(post({ ...valid(), source: FOOD_HUB_SIGNUP_SOURCE }));
      expect(signup.status).toBe(503);
      expect(await signup.json()).toEqual({ ok: false });
      expect(await listLeads()).toHaveLength(0);

      const directory = await POST(post(valid()));
      expect(directory.status).toBe(202);
      expect((await listLeads())[0].source).toBe('on2go.ca');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('deduplicates concurrent and normalized Food Hub retries and preserves the owner follow-up', async () => {
    const { POST } = await import('../app/api/public/restaurant-leads/route');
    const notify = vi.spyOn(leadApi, 'notifyLead').mockResolvedValue({
      support: { ok: true, message: '' }, reply: { ok: true, message: '' },
    });
    try {
      const requestId = '12345678-1234-4abc-8def-123456789abc';
      const signup = { ...valid(), requestId, source: FOOD_HUB_SIGNUP_SOURCE };
      const responses = await Promise.all([POST(post(signup)), POST(post(signup))]);
      for (const response of responses) {
        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ ok: true });
      }
      expect(notify).toHaveBeenCalledTimes(1);
      const original = await listLeads();
      expect(original).toHaveLength(1);
      expect(original[0].id).toMatch(/^signup-[0-9a-f]{64}$/);
      expect(original[0]).not.toHaveProperty('requestId');

      await updateLead(original[0].id, { status: 'won', notes: 'Reviewed privately' }, 'owner');
      const replay = await POST(post({
        ...signup, requestId: requestId.toUpperCase(), email: 'mimi@example.com ', platforms: ['direct', 'uber'],
      }));
      expect(replay.status).toBe(202);
      expect(await replay.json()).toEqual({ ok: true });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(await listLeads()).toMatchObject([{ id: original[0].id, at: original[0].at, status: 'won', notes: 'Reviewed privately', updatedBy: 'owner' }]);

      const next = await POST(post({ ...signup, requestId: '22345678-1234-4abc-8def-123456789abc' }));
      const changed = await POST(post({ ...signup, restaurant: 'Chez Mimi Deux' }));
      expect([next.status, changed.status]).toEqual([202, 202]);
      expect(notify).toHaveBeenCalledTimes(3);
      expect((await listLeads()).map((lead) => lead.restaurant).sort()).toEqual(['Chez Mimi', 'Chez Mimi', 'Chez Mimi Deux']);
    } finally {
      notify.mockRestore();
    }
  });

  it('validates keyed Food Hub input without changing legacy directory intake', async () => {
    const { POST } = await import('../app/api/public/restaurant-leads/route');
    const requestId = '12345678-1234-4abc-8def-123456789abc\n';
    const rejected = await POST(post({ ...valid(), source: FOOD_HUB_SIGNUP_SOURCE, requestId }));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ ok: false, errors: { requestId: 'invalid' } });
    expect(await listLeads()).toHaveLength(0);

    expect((await POST(post({ ...valid(), requestId }))).status).toBe(202);
    expect((await POST(post({ ...valid(), requestId }))).status).toBe(202);
    expect(await listLeads()).toHaveLength(2);
  });

  it('keeps Spanish from Food Hub signup through storage and acknowledgment, including a retry', async () => {
    const { POST: signup } = await import('../app/api/public/foodhub-signup/route');
    const body = { ...valid(), lang: 'es', requestId: '12345678-1234-4abc-8def-123456789abc' };
    const mail = vi.spyOn(leadApi, 'notifyLead').mockResolvedValue({
      support: null, reply: { ok: true, skipped: true, message: '' },
    });
    try {
      expect((await signup(post(body))).status).toBe(202);
      expect((await signup(post(body))).status).toBe(202);
      const rows = await listLeads();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ lang: 'es', source: FOOD_HUB_SIGNUP_SOURCE });
      expect(leadAutoReplyText(rows[0])).toMatchObject({
        subject: 'TAKATAK Food Hub ha recibido tu solicitud de registro',
        text: expect.stringContaining('Hola, Mimi Tremblay:'),
      });
      expect(leadNotificationText(rows[0]).text).toContain('Langue : español');
      expect(mail).toHaveBeenCalledTimes(1);
      expect(parseLead({ ...body, lang: 'es' }, 'directory')).toEqual({ kind: 'invalid', errors: { lang: 'invalid' } });
    } finally {
      mail.mockRestore();
    }
  });

  it('requires a request ID on the Food Hub endpoint and deduplicates the same application across both intake routes', async () => {
    const { POST: signup } = await import('../app/api/public/foodhub-signup/route');
    const { POST: directory } = await import('../app/api/public/restaurant-leads/route');
    const body = { ...valid(), requestId: '12345678-1234-4abc-8def-123456789abc' };
    expect((await signup(post(valid()))).status).toBe(400);
    expect((await signup(post({ ...body, requestId: 'invalid' }))).status).toBe(400);
    expect(await listLeads()).toHaveLength(0);

    const first = await signup(post({ ...body, source: 'on2go.ca' }));
    expect(first.status).toBe(202);
    expect(first.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect((await signup(post(body))).status).toBe(202);
    expect((await directory(post({ ...body, source: FOOD_HUB_SIGNUP_SOURCE }))).status).toBe(202);
    const rows = await listLeads();
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe(FOOD_HUB_SIGNUP_SOURCE);
  });

  it('refuses a cross-site simple request on the Food Hub endpoint and accepts JSON with a charset', async () => {
    const { POST: signup } = await import('../app/api/public/foodhub-signup/route');
    const body = { ...valid(), requestId: '12345678-1234-4abc-8def-123456789abc' };
    // No preflight for this type, so the browser would send it from any page: nothing stored, nothing sent.
    const notify = vi.spyOn(leadApi, 'notifyLead');
    try {
      expect((await signup(post(body, { 'content-type': 'text/plain;application/json' }))).status).toBe(415);
      expect(await listLeads()).toHaveLength(0);
      expect(notify).not.toHaveBeenCalled();
    } finally {
      notify.mockRestore();
    }
    expect((await signup(post(body, { 'content-type': 'application/json; charset=utf-8' }))).status).toBe(202);
    expect(await listLeads()).toHaveLength(1);
  });

  it('keeps a failed keyed storage write retryable without notifying for that failure', async () => {
    const { POST } = await import('../app/api/public/restaurant-leads/route');
    const signup = { ...valid(), requestId: '12345678-1234-4abc-8def-123456789abc', source: FOOD_HUB_SIGNUP_SOURCE };
    const insert = vi.spyOn(getRepo(), 'insertDocIfNew').mockRejectedValueOnce(new Error('synthetic private store detail'));
    const notify = vi.spyOn(leadApi, 'notifyLead').mockResolvedValue({
      support: { ok: true, message: '' }, reply: { ok: true, message: '' },
    });
    try {
      const failed = await POST(post(signup));
      expect(failed.status).toBe(503);
      expect(await failed.json()).toEqual({ ok: false });
      expect(await listLeads()).toHaveLength(0);
      expect(notify).not.toHaveBeenCalled();

      const retried = await POST(post(signup));
      expect(retried.status).toBe(202);
      expect(await retried.json()).toEqual({ ok: true });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(await listLeads()).toHaveLength(1);
    } finally {
      insert.mockRestore();
      notify.mockRestore();
    }
  });

  it('honeypot: silent 202 and nothing stored; invalid: 400 with field errors; wrong content type: 415; bad JSON: 400', async () => {
    const { POST } = await import('../app/api/public/restaurant-leads/route');
    const bot = await POST(post({ ...valid(), company: 'SEO Agency' }));
    expect(bot.status).toBe(202);
    expect(await bot.json()).toEqual({ ok: true });
    expect(await listLeads()).toHaveLength(0);

    const bad = await POST(post({ ...valid(), email: 'nope' }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ ok: false, errors: { email: 'invalid' } });

    expect((await POST(post(valid(), { 'content-type': 'text/plain' }))).status).toBe(415);
    // A browser sends this from another site without a CORS preflight: the substring alone must not pass.
    expect((await POST(post(valid(), { 'content-type': 'text/plain;application/json' }))).status).toBe(415);
    expect((await POST(post('{not json'))).status).toBe(400);
    expect((await POST(post('x'.repeat(20_000)))).status).toBe(413);
    expect(await listLeads()).toHaveLength(0);
  });

  it('429 after the quota, per client IP behind a trusted proxy', async () => {
    process.env.FOODHUB_TRUST_PROXY = 'true';
    const { POST } = await import('../app/api/public/restaurant-leads/route');
    for (let i = 0; i < LEAD_RATE_MAX; i++) expect((await POST(post(valid(), {}, '9.9.9.9'))).status).toBe(202);
    const blocked = await POST(post(valid(), {}, '9.9.9.9'));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('600');
    expect(blocked.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect((await POST(post(valid(), {}, '8.8.8.8'))).status).toBe(202);
    expect(await listLeads()).toHaveLength(LEAD_RATE_MAX + 1);
  });
});

describe('emails', () => {
  it('without a provider both emails are skipped (never an error); the texts name the restaurant and never another platform', async () => {
    process.env.FOODHUB_SUPPORT_EMAIL = 'support@example.com';
    const p = parseLead(valid());
    if (p.kind !== 'ok') throw new Error('fixture');
    const lead = await saveLead(p.lead);
    const r = await notifyLead(lead);
    expect(r.support?.skipped).toBe(true);
    expect(r.reply.skipped).toBe(true);
    const n = leadNotificationText(lead);
    expect(n.subject).toContain('Chez Mimi');
    expect(n.text).toContain('Uber Eats');
    expect(n.text).toContain('mimi@example.com');
    const fr = leadAutoReplyText(lead);
    expect(fr.subject).toContain('Chez Mimi');
    expect(fr.text).toContain('Bonjour Mimi Tremblay');
    const en = leadAutoReplyText({ ...lead, lang: 'en' });
    expect(en.text).toContain('Hello Mimi Tremblay');
    for (const s of [fr.text, en.text]) expect(s).not.toMatch(/uber|doordash|skip|too good/i);
    delete process.env.FOODHUB_SUPPORT_EMAIL;
    expect((await notifyLead(lead)).support).toBeNull();
  });
});

describe('listing and follow-up', () => {
  it('status moves new → contacted → won, notes are kept with the author, unknown ids answer null', async () => {
    const p = parseLead(valid());
    if (p.kind !== 'ok') throw new Error('fixture');
    const a = await saveLead(p.lead, '2026-10-20T10:00:00.000Z');
    const b = await saveLead({ ...p.lead, restaurant: 'Plus récent' }, '2026-10-21T10:00:00.000Z');
    expect((await listLeads()).map((l) => l.id)).toEqual([b.id, a.id]);
    const moved = await updateLead(a.id, { status: 'contacted', notes: 'Appel lundi' }, 'owner');
    expect(moved).toMatchObject({ status: 'contacted', notes: 'Appel lundi', updatedBy: 'owner' });
    const won = await updateLead(a.id, { status: 'won' }, 'owner');
    expect(won).toMatchObject({ status: 'won', notes: 'Appel lundi' });
    expect(await updateLead('missing', { status: 'lost' })).toBeNull();
    expect((await listLeads()).find((l) => l.id === a.id)?.status).toBe('won');
  });

  it('the console route is owner only: no sign-in → 401, the owner (Basic) → the list', async () => {
    process.env.DASHBOARD_PASSWORD = 'Owner-pass-123';
    process.env.SESSION_SECRET = 's'.repeat(32);
    const { GET } = await import('../app/api/foodhub/restaurant-leads/route');
    const anon = await GET(new Request('http://hub.local/api/foodhub/restaurant-leads'), {} as never);
    expect(anon.status).toBe(401);
    const owner = await GET(new Request('http://hub.local/api/foodhub/restaurant-leads', { headers: { authorization: `Basic ${Buffer.from('owner:Owner-pass-123').toString('base64')}` } }), {} as never);
    expect(owner.status).toBe(200);
    expect(owner.headers.get('cache-control')).toBe('private, no-store');
    expect(await owner.json()).toMatchObject({ ok: true, leads: [], statuses: ['new', 'contacted', 'won', 'lost'] });
  });

  it('refreshes stored leads and reports recipient and sender readiness separately without sending mail', async () => {
    for (const name of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'RESEND_API_KEY', 'AUTH_EMAIL_FROM', 'REPORT_EMAIL_FROM']) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv('FOODHUB_SUPPORT_EMAIL', 'private-support@example.test');
    process.env.DASHBOARD_PASSWORD = 'Owner-pass-123';
    process.env.SESSION_SECRET = 's'.repeat(32);
    const { GET } = await import('../app/api/foodhub/restaurant-leads/route');
    const read = () => GET(new Request('http://hub.local/api/foodhub/restaurant-leads', {
      headers: { authorization: 'Basic ' + Buffer.from('owner:Owner-pass-123').toString('base64') },
    }), {} as never);
    const send = vi.spyOn(notify, 'sendEmail').mockResolvedValue({ ok: true, channel: 'email', message: 'synthetic' });
    try {
      const initial = await read();
      expect(initial.status).toBe(200);
      const initialJson = await initial.json();
      expect(initialJson).toMatchObject({ leads: [], supportEmail: 'set', emailConfigured: false });
      expect(JSON.stringify(initialJson)).not.toContain('private-support@example.test');

      const parsed = parseLead(valid());
      if (parsed.kind !== 'ok') throw new Error('fixture');
      const lead = await saveLead(parsed.lead);
      await updateLead(lead.id, { status: 'contacted', notes: 'Reviewed privately' }, 'owner');

      vi.stubEnv('RESEND_API_KEY', 'synthetic-key');
      vi.stubEnv('FOODHUB_SUPPORT_EMAIL', undefined);
      const withoutFrom = await read();
      expect(await withoutFrom.json()).toMatchObject({ supportEmail: null, emailConfigured: false });
      vi.stubEnv('REPORT_EMAIL_FROM', 'synthetic-sender@example.test');
      const legacy = await read();
      expect(await legacy.json()).toMatchObject({
        leads: [{ id: lead.id, status: 'contacted', notes: 'Reviewed privately' }],
        supportEmail: null,
        emailConfigured: false,
      });

      vi.stubEnv('RESEND_API_KEY', undefined);
      vi.stubEnv('SMTP_HOST', 'smtp.example.test');
      vi.stubEnv('SMTP_USER', 'synthetic-user');
      vi.stubEnv('SMTP_PASS', 'synthetic-pass');
      vi.stubEnv('FOODHUB_SUPPORT_EMAIL', 'private-support@example.test');
      const smtp = await read();
      expect(await smtp.json()).toMatchObject({ supportEmail: 'set', emailConfigured: true });
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
