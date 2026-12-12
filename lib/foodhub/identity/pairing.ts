// One-time pairing codes for the native FoodHub tablet app (no WebView, so it cannot reuse the
// browser enrollment cookie flow). A manager creates a short code in the console
// (POST /api/foodhub/devices/pair-code); the tablet redeems it once
// (POST /api/foodhub/devices/pair) and receives the same signed device cookie an enrolled
// browser tablet gets. Only the SHA-256 of the code is stored, for 15 minutes, single use.
import crypto from 'node:crypto';
import type { Actor } from '../activity';
import { getRepo } from '../repo';
import { enrollDevice, type Device } from './devices';

export const PAIR_CODE_TTL_MS = 15 * 60_000;
/** No 0/O, 1/I/L: the code is read aloud / typed on a kitchen tablet. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PAIR_CODE_LENGTH = 8;

export interface PairCodeRecord {
  locationCode: string;
  name: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}

/** Uppercase, drop spaces/dashes the person may have typed. */
export function normalizePairCode(raw: unknown): string {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function pairCodeKey(code: string): string {
  return `tablet_pair:${crypto.createHash('sha256').update(normalizePairCode(code)).digest('hex')}`;
}

function randomCode(): string {
  const bytes = crypto.randomBytes(PAIR_CODE_LENGTH);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** Create a pairing code for one kitchen. Returns the plain code once; only its hash is kept. */
export async function createPairCode(
  input: { name: string; locationCode: string },
  actor: Actor,
  now = Date.now(),
): Promise<{ code: string; expiresAt: string }> {
  const record: PairCodeRecord = {
    locationCode: input.locationCode,
    name: input.name.trim().slice(0, 60) || 'Tablette cuisine',
    createdBy: actor.name,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + PAIR_CODE_TTL_MS).toISOString(),
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomCode();
    if (await getRepo().claimKv(pairCodeKey(code), record)) return { code, expiresAt: record.expiresAt };
  }
  throw new Error('Could not create a pairing code. Try again.');
}

/**
 * Redeem a pairing code: enrols this tablet and returns the device + Set-Cookie value.
 * Null when the code is unknown, expired or already used (one answer for all three).
 */
export async function redeemPairCode(
  rawCode: unknown,
  now = Date.now(),
): Promise<{ device: Device; cookie: string } | null> {
  const code = normalizePairCode(rawCode);
  if (code.length !== PAIR_CODE_LENGTH) return null;
  const repo = getRepo();
  const key = pairCodeKey(code);
  const record = await repo.getKv<PairCodeRecord>(key);
  if (!record || record.usedAt || Date.parse(record.expiresAt) <= now) return null;
  // Atomic single use: only the caller that flips the record to used may enrol.
  const claimed = await repo.replaceKvIf(key, record, { ...record, usedAt: new Date(now).toISOString() });
  if (!claimed) return null;
  return enrollDevice(
    { name: record.name, locationCode: record.locationCode },
    { username: 'tablet-pairing', name: record.createdBy, source: 'dashboard' },
  );
}
