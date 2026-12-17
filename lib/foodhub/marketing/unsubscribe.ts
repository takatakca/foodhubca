// One-click opt-out for marketing messages (CASL / Loi 25). The link in every message carries a signed token
// "unsub.<customerId>.<hmac>" (same HMAC key as the customer tokens; it never expires: an opt-out link must keep working).
// Opting out sets marketingConsent=false on the customer record; the lifecycle plan then skips them (no_consent).
import { timingSafeEqual } from 'node:crypto';
import { logActivity } from '../activity';
import { maskContact } from '../notify';
import { sessionKey } from '../session';
import { getCustomer, updateCustomer } from '../customers/store';

const enc = new TextEncoder();

async function sign(data: string): Promise<string> {
  const k = await sessionKey();
  if (!k) throw new Error('Set SESSION_SECRET to enable unsubscribe links.');
  return Buffer.from(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)))).toString('base64url');
}

export async function signUnsubscribeToken(customerId: string): Promise<string> {
  const body = `unsub.${customerId}`;
  return `${body}.${await sign(body)}`;
}

/** The customer id inside a valid token, or null. */
export async function verifyUnsubscribeToken(token: string | null | undefined): Promise<string | null> {
  const parts = String(token ?? '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'unsub' || !parts[1] || !parts[2]) return null;
  let expected: string;
  try { expected = await sign(`unsub.${parts[1]}`); } catch { return null; }
  const a = Buffer.from(parts[2]); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? parts[1] : null;
}

export async function unsubscribeLink(base: string, customerId: string): Promise<string> {
  return `${base}${base.includes('?') ? '&' : '?'}t=${encodeURIComponent(await signUnsubscribeToken(customerId))}`;
}

/** Idempotent. Returns false for a bad token or an unknown / deleted customer. */
export async function unsubscribeByToken(token: string | null | undefined): Promise<boolean> {
  const id = await verifyUnsubscribeToken(token);
  if (!id) return false;
  const cur = await getCustomer(id);
  if (!cur || cur.deletedAt) return false;
  if (cur.marketingConsent) {
    await updateCustomer(id, (c) => ({ ...c, marketingConsent: false }));
    await logActivity({ actor: 'customer', source: 'api', kind: 'customer', action: 'marketing_unsubscribed', status: 'success', summary: `Customer ${maskContact(cur.phone)} opted out of marketing` });
  }
  return true;
}
