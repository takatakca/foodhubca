// Lifecycle runner: plan-only by default, live gated by env, consent re-checked, send recorded, never resent.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DIRECT_ORDERS } from '../lib/foodhub/delivery/store';
import { saveCustomer } from '../lib/foodhub/customers/store';
import type { MasterCustomer } from '../lib/foodhub/customers/types';
import { MARKETING_SENDS, liveEnabled, loadSendHistory, renderMessage, runLifecycle } from '../lib/foodhub/marketing/send';
import { OUTBOX } from '../lib/foodhub/notify';
import { runDry } from '../lib/foodhub/dry-run';
import { getRepo } from '../lib/foodhub/repo';

const DAY = 86400_000;
const NOW = Date.parse('2026-12-05T17:00:00.000Z');
const LIVE = { FOODHUB_MARKETING_LIVE: 'true', FOODHUB_MARKETING_UNSUBSCRIBE_URL: 'https://example.com/stop' } as unknown as NodeJS.ProcessEnv;

beforeEach(async () => {
  vi.stubEnv('SESSION_SECRET', 'marketing-test-secret-0123456789-abcdefghijklmnop');
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  process.env.FOODHUB_TIMEZONE = 'America/Toronto';
  (globalThis as any).__foodhubMem = undefined;
  const acct: MasterCustomer = { id: 'cus_1', phone: '+15145550111', email: 'a@example.com', tenants: ['pppmtl'], lang: 'en', marketingConsent: true, createdAt: new Date(NOW - 100 * DAY).toISOString(), verifiedAt: new Date(NOW).toISOString(), tokenVersion: 1, addresses: [], favourites: [] };
  await saveCustomer(acct);
  await saveCustomer({ ...acct, id: 'cus_2', phone: '+15145550122', email: undefined, marketingConsent: false });
  for (const [id, cid] of [['d1', 'cus_1'], ['d2', 'cus_2']]) {
    await getRepo().putDocs(DIRECT_ORDERS, [{ id, key: id, at: new Date(NOW - DAY).toISOString(), data: { id, status: 'completed', total: 25, placedAt: new Date(NOW - DAY).toISOString(), customer: { id: cid } } as any }]);
  }
});

describe('gate', () => {
  it('needs the live flag AND an unsubscribe URL', () => {
    expect(liveEnabled({} as any).ok).toBe(false);
    expect(liveEnabled({ FOODHUB_MARKETING_LIVE: 'true' } as any).reason).toMatch(/UNSUBSCRIBE/);
    expect(liveEnabled(LIVE).ok).toBe(true);
  });
  it('every message carries the opt-out link, in the customer language', () => {
    expect(renderMessage({ kind: 'welcome', lang: 'fr' }, 'https://example.com/stop').text).toContain('Se désabonner : https://example.com/stop');
    expect(renderMessage({ kind: 'vip', lang: 'en' }, 'https://example.com/stop').text).toContain('Unsubscribe : https://example.com/stop');
  });
});

describe('run', () => {
  it('plan only by default: nothing recorded, nothing sent', async () => {
    const r = await runLifecycle({ now: NOW, env: LIVE });
    expect(r.live).toBe(false);
    expect(r.planned.map((p) => p.customerId)).toEqual(['cus_1']);
    expect(r.sent).toEqual([]);
    expect(await loadSendHistory()).toEqual([]);
  });
  it('live requested but not enabled: says why and still sends nothing', async () => {
    const r = await runLifecycle({ now: NOW, live: true, env: {} as any });
    expect(r.live).toBe(false);
    expect(r.liveBlockedReason).toMatch(/FOODHUB_MARKETING_LIVE/);
    expect(r.sent).toEqual([]);
  });
  it('live: provider not set up = failure, not recorded, retried next run (inside a dry run nothing leaves)', async () => {
    const r = await runLifecycle({ now: NOW, live: true, env: LIVE });
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0].ok).toBe(false); // no SMTP / Resend configured in tests
    expect(await loadSendHistory()).toEqual([]);
  });
  it('live inside the simulator: accepted, recorded once, never planned again', async () => {
    const dry = { sent: [] as any[] };
    const r = await runDry(dry, () => runLifecycle({ now: NOW, live: true, env: LIVE }));
    expect(r.sent).toEqual([expect.objectContaining({ customerId: 'cus_1', campaignKey: 'welcome', channel: 'email', ok: true })]);
    expect(dry.sent[0].body).toContain('https://example.com/stop?t=unsub.cus_1.');
    expect(await loadSendHistory()).toEqual([{ customerId: 'cus_1', kind: 'welcome', campaignKey: 'welcome', at: NOW }]);
    const again = await runDry({ sent: [] }, () => runLifecycle({ now: NOW + 1000, live: true, env: LIVE }));
    expect(again.planned).toEqual([]);
    expect(again.sent).toEqual([]);
    expect((await getRepo().listDocs(MARKETING_SENDS, { limit: 10 })).length).toBe(1);
    void OUTBOX;
  });
  it('the per-run cap defers the rest', async () => {
    const r = await runDry({ sent: [] }, () => runLifecycle({ now: NOW, live: true, env: LIVE, max: 0 }));
    expect(r.sent).toEqual([]);
    expect(r.deferred).toBe(1);
  });
});

describe('unsubscribe', () => {
  it('a signed link opts the customer out, idempotently; a forged or foreign token does not', async () => {
    const { signUnsubscribeToken, unsubscribeByToken, verifyUnsubscribeToken } = await import('../lib/foodhub/marketing/unsubscribe');
    const { getCustomer } = await import('../lib/foodhub/customers/store');
    const t = await signUnsubscribeToken('cus_1');
    expect(await verifyUnsubscribeToken(t)).toBe('cus_1');
    expect(await verifyUnsubscribeToken(t.replace('cus_1', 'cus_2'))).toBeNull();
    expect(await verifyUnsubscribeToken('unsub.cus_1.forged')).toBeNull();
    expect(await unsubscribeByToken('unsub.cus_1.forged')).toBe(false);
    expect((await getCustomer('cus_1'))!.marketingConsent).toBe(true);
    expect(await unsubscribeByToken(t)).toBe(true);
    expect(await unsubscribeByToken(t)).toBe(true);
    expect((await getCustomer('cus_1'))!.marketingConsent).toBe(false);
    const r = await runLifecycle({ now: NOW, env: LIVE });
    expect(r.planned).toEqual([]);
    expect(r.skipped).toContainEqual({ customerId: 'cus_1', reason: 'no_consent' });
  });
  it('the route answers 200 for a good link and 400 for a bad one', async () => {
    const { signUnsubscribeToken } = await import('../lib/foodhub/marketing/unsubscribe');
    const { GET, POST } = await import('../app/api/public/marketing/unsubscribe/route');
    const t = await signUnsubscribeToken('cus_1');
    expect((await GET(new Request(`https://x.test/u?t=${encodeURIComponent(t)}`))).status).toBe(200);
    expect((await POST(new Request(`https://x.test/u?t=${encodeURIComponent(t)}`, { method: 'POST' }))).status).toBe(200);
    expect((await GET(new Request('https://x.test/u?t=nope'))).status).toBe(400);
  });
});
