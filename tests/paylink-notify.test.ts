// Payment link options added for the ordering page: notify 'none' (the link opens in the customer's browser) texts
// nothing — no link, no reminder, no expiry text — and paylinkReadiness(…, { needSms: false }) skips only the texts
// check. The default (texted link) is unchanged. Clover (clover-checkout, clover-direct, REST token) and notify are
// mocked: nothing leaves the test.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  sms: [] as Array<{ to: string; body: string }>,
  smsOn: false,
  sessions: 0,
  found: [] as Array<{ paymentId: string; cloverOrderId: string; amountCents: number; result: string }>,
}));

vi.mock('../lib/foodhub/pos/clover-checkout', async (orig) => ({
  ...(await orig<typeof import('../lib/foodhub/pos/clover-checkout')>()),
  ecommConfigured: () => true,
  ecommKeyFor: () => 'ecomm-test-key',
  merchantQcTaxRates: async () => [{ id: 'TX1', name: 'TPS', rate: 500_000 }, { id: 'TX2', name: 'TVQ', rate: 997_500 }],
  createHostedCheckout: async () => { h.sessions++; return { ok: true, href: `https://checkout.example.test/s/${h.sessions}`, sessionId: `SESS${h.sessions}`, expiresAt: Date.now() + 15 * 60_000 }; },
  findPaidByMarker: async () => h.found,
  paymentWithOrder: async () => null,
  updateCloverOrder: async () => true,
}));
vi.mock('../lib/foodhub/delivery/clover-direct', async (orig) => ({
  ...(await orig<typeof import('../lib/foodhub/delivery/clover-direct')>()),
  explicitMerchantFor: async () => 'MID-TEST',
  storefrontMerchantFor: async () => 'MID-TEST',
  kitchenHasNoRegister: () => false,
  orderTypeId: async () => null,
  createDirectOrderInClover: async () => ({ ok: true, posOrderId: 'CLV-TEST', merchantId: 'MID-TEST' }),
}));
vi.mock('../lib/foodhub/pos/clover', async (orig) => ({ ...(await orig<typeof import('../lib/foodhub/pos/clover')>()), cloverToken: async () => 'rest-test-token' }));
vi.mock('../lib/foodhub/notify', async (orig) => ({
  ...(await orig<typeof import('../lib/foodhub/notify')>()),
  smsConfigured: () => h.smsOn,
  sendSms: vi.fn(async (m: { to: string; body: string }) => { h.sms.push(m); return { ok: true, channel: 'sms', message: 'sent' }; }),
  postToChat: vi.fn(async () => ({ ok: true, channel: 'chat', message: 'ok' })),
}));

import { createDirectOrder } from '../lib/foodhub/delivery/orders';
import { cancelHeldOrder, openPayLink, paylinkReadiness, payLinkNotify, releasePaidOrder, startPayLink, tickPaylinks } from '../lib/foodhub/delivery/paylink';
import { getDirectOrder } from '../lib/foodhub/delivery/store';

const actor = { username: 'storefront', name: 'Commander direct', source: 'api' as const };

async function held() {
  return createDirectOrder({
    source: 'website', sourceRef: 'sf_test', brandName: 'Pi Pita', locationCode: 'NDG_MAIN', customer: { name: 'Client', phone: '+15145550177', lang: 'fr' },
    fulfillment: 'pickup', lines: [{ name: 'Pita', quantity: 1, unitPrice: 20, total: 20, modifiers: [] }], payment: 'paid', holdForPayment: true,
  }, actor);
}

beforeEach(() => {
  process.env.FOODHUB_FORCE_MEMORY = 'true';
  (globalThis as any).__foodhubMem = undefined;
  process.env.FOODHUB_PUBLIC_URL = 'https://hub.example.test';
  process.env.FOODHUB_PAYLINK_PRINT = 'off';
  h.sms = []; h.smsOn = false; h.sessions = 0; h.found = [];
});

afterAll(() => { delete process.env.FOODHUB_PAYLINK_PRINT; });

describe('paylinkReadiness needSms', () => {
  it('without texts: refused by default, ready with needSms false; every other check stays', async () => {
    expect(await paylinkReadiness('Pi Pita', 'NDG_MAIN')).toMatchObject({ ok: false, reason: expect.stringMatching(/Texts are not set up/) });
    expect(await paylinkReadiness('Pi Pita', 'NDG_MAIN', { needSms: false })).toEqual({ ok: true, merchantId: 'MID-TEST' });
    expect(await paylinkReadiness('Pi Pita', 'NDG_MAIN', { needSms: true })).toMatchObject({ ok: false });
    process.env.FOODHUB_PUBLIC_URL = 'http://localhost:3000';
    expect(await paylinkReadiness('Pi Pita', 'NDG_MAIN', { needSms: false })).toMatchObject({ ok: false, reason: expect.stringMatching(/https/) });
  });
});

describe('startPayLink notify', () => {
  it("notify 'none': no text at all (link, reminder, expiry); event 'Payment link opened in the browser'", async () => {
    const o = await held();
    const r = await startPayLink(o, { lang: 'fr', expiryMin: 20, reminderMin: 10, notify: 'none' });
    if (!r.ok) throw new Error(r.error);
    expect(r.smsOk).toBe(false);
    expect(h.sms).toHaveLength(0);
    expect(payLinkNotify(r.order.paylink)).toBe('none');
    expect(r.order.paylink!.reminderMin).toBe(0);
    expect(r.order.events.map((e) => e.message)).toContain('Payment link opened in the browser');
    const t0 = Date.parse(r.order.paylink!.createdAt);
    h.smsOn = true;
    await tickPaylinks(t0 + 11 * 60_000); // would be the reminder
    expect(h.sms).toHaveLength(0);
    await tickPaylinks(t0 + 40 * 60_000); // expiry → cancelled, silently
    const after = (await getDirectOrder(o.id))!;
    expect(after.status).toBe('cancelled');
    expect(h.sms).toHaveLength(0);
  });

  it("default ('sms') is unchanged: the link is texted and the expiry text is sent", async () => {
    h.smsOn = true;
    const o = await held();
    const r = await startPayLink(o, { lang: 'fr', expiryMin: 20, reminderMin: 0 });
    if (!r.ok) throw new Error(r.error);
    expect(payLinkNotify(r.order.paylink)).toBe('sms');
    expect(h.sms).toHaveLength(1);
    expect(h.sms[0].body).toContain('https://hub.example.test/p/');
    await tickPaylinks(Date.parse(r.order.paylink!.createdAt) + 40 * 60_000);
    expect((await getDirectOrder(o.id))!.status).toBe('cancelled');
    expect(h.sms.at(-1)!.body).toMatch(/a expiré/);
  });
});

describe("notify 'none' once paid", () => {
  it('fails closed when Clover reports an amount more than 2 cents away from the expected total', async () => {
    const o = await held();
    const r = await startPayLink(o, { lang: 'fr', expiryMin: 20, reminderMin: 0, notify: 'none' });
    if (!r.ok) throw new Error(r.error);
    h.smsOn = true;
    const rel = await releasePaidOrder(o.id, {
      paymentId: 'PAY-MISMATCH-1',
      cloverOrderId: 'CLV-MISMATCH-1',
      amountCents: r.order.paylink!.expectedCents - 3,
      via: 'webhook',
    });
    expect(rel.state).toBe('amount_mismatch');
    const after = (await getDirectOrder(o.id))!;
    expect(after.status).toBe('awaiting_payment');
    expect(after.posOrderId).toBeUndefined();
    expect(after.paylink?.releasedAt).toBeUndefined();
    expect(after.paylink?.releaseClaim).toBeUndefined();
    expect(after.events.at(-1)?.type).toBe('paylink_amount_mismatch');
    expect(after.attention).toMatch(/Montant payé/);
    expect(h.sms).toHaveLength(0);
    // A real-but-wrong payment must never lead to another charge or to the false "nothing was charged" expiry text.
    expect(await openPayLink(r.order.paylink!.token)).toMatchObject({ ok: false, state: 'error' });
    await expect(cancelHeldOrder(o.id, 'staff cancel', 'Owner')).rejects.toThrow(/payment with a different amount/i);
    await tickPaylinks(Date.parse(r.order.paylink!.createdAt) + 40 * 60_000);
    expect((await getDirectOrder(o.id))!.status).toBe('awaiting_payment');
    expect(h.sms).toHaveLength(0);
  });

  it('quarantines a short payment found by the poller and never expires it as unpaid', async () => {
    const o = await held();
    const r = await startPayLink(o, { lang: 'fr', expiryMin: 20, reminderMin: 0, notify: 'none' });
    if (!r.ok) throw new Error(r.error);
    h.smsOn = true;
    h.found = [{
      paymentId: 'PAY-SHORT-POLLER',
      cloverOrderId: 'CLV-SHORT-POLLER',
      amountCents: r.order.paylink!.expectedCents - 3,
      result: 'SUCCESS',
    }];
    const t0 = Date.parse(r.order.paylink!.createdAt);
    await tickPaylinks(t0 + 60_000);
    let after = (await getDirectOrder(o.id))!;
    expect(after.status).toBe('awaiting_payment');
    expect(after.paylink).toMatchObject({ paymentId: 'PAY-SHORT-POLLER', cloverOrderId: 'CLV-SHORT-POLLER' });
    expect(after.attention).toMatch(/moins que le total/);
    await tickPaylinks(t0 + 40 * 60_000);
    after = (await getDirectOrder(o.id))!;
    expect(after.status).toBe('awaiting_payment');
    expect(h.sms).toHaveLength(0);
  });

  it('the paid confirmation is texted once (a real payment stands behind the number); nothing else is', async () => {
    const o = await held();
    const r = await startPayLink(o, { lang: 'fr', expiryMin: 20, reminderMin: 0, notify: 'none' });
    if (!r.ok) throw new Error(r.error);
    h.smsOn = true;
    const rel = await releasePaidOrder(o.id, { paymentId: 'PAY-TEST-1', cloverOrderId: 'CLV-PAID-1', amountCents: r.order.paylink!.expectedCents, via: 'webhook' });
    expect(rel.state).toBe('released');
    expect(h.sms).toHaveLength(1);
    expect(h.sms[0].to).toBe('+15145550177');
    expect(h.sms[0].body).not.toContain('/p/'); // a confirmation, never the payment link
    expect((await getDirectOrder(o.id))!.status).toBe('in_kitchen');
    await tickPaylinks(Date.parse(r.order.paylink!.createdAt) + 40 * 60_000);
    expect(h.sms).toHaveLength(1);
  });
});

it('refuses a storefront total that differs from the hosted checkout before requesting a session', async () => {
  const order = await held();
  const result = await startPayLink({ ...order, total: order.total + 0.01 }, { lang: 'en', expiryMin: 20, reminderMin: 0, notify: 'none' });
  expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/total/) });
  expect(h.sessions).toBe(0);
  expect(h.sms).toHaveLength(0);
  expect((await getDirectOrder(order.id))?.paylink).toBeUndefined();
});
