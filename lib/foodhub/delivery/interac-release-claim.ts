import crypto from 'node:crypto';
import { getRepo, type FoodHubRepo } from '../repo';

export type InteracReleasePhase = 'claimed' | 'sending' | 'pos_created' | 'finalizing' | 'released';

export interface InteracReleaseClaim {
  version: 1;
  orderId: string;
  ownerToken: string;
  phase: InteracReleasePhase;
  claimedAt: string;
  updatedAt: string;
  leaseUntil: string;
  sendingAt?: string;
  posOrderId?: string;
  merchantId?: string;
  recoveredAt?: string;
}

type ClaimRepo = Pick<FoodHubRepo, 'claimKv' | 'getKv' | 'replaceKvIf'>;

export const INTERAC_RELEASE_LEASE_MS = 10 * 60_000;

export function interacReleaseClaimKey(orderId: string): string {
  const digest = crypto.createHash('sha256').update(orderId).digest('hex').slice(0, 40);
  return `direct_interac_release:${digest}`;
}

function validClaim(value: unknown): value is InteracReleaseClaim {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<InteracReleaseClaim>;
  return v.version === 1 && typeof v.orderId === 'string' &&
    typeof v.ownerToken === 'string' && v.ownerToken.length >= 16 &&
    ['claimed', 'sending', 'pos_created', 'finalizing', 'released'].includes(String(v.phase)) &&
    typeof v.claimedAt === 'string' && Number.isFinite(Date.parse(v.claimedAt)) &&
    typeof v.updatedAt === 'string' && Number.isFinite(Date.parse(v.updatedAt)) &&
    typeof v.leaseUntil === 'string' && Number.isFinite(Date.parse(v.leaseUntil)) &&
    (v.posOrderId === undefined || typeof v.posOrderId === 'string') &&
    (v.merchantId === undefined || typeof v.merchantId === 'string');
}

function freshClaim(orderId: string, now: number): InteracReleaseClaim {
  const at = new Date(now).toISOString();
  return {
    version: 1, orderId, ownerToken: crypto.randomUUID(), phase: 'claimed',
    claimedAt: at, updatedAt: at, leaseUntil: new Date(now + INTERAC_RELEASE_LEASE_MS).toISOString(),
  };
}

export type AcquireInteracRelease =
  | { state: 'acquired'; claim: InteracReleaseClaim }
  | { state: 'resume'; claim: InteracReleaseClaim; previousPhase: InteracReleasePhase }
  | { state: 'released'; claim: InteracReleaseClaim }
  | { state: 'busy'; claim: InteracReleaseClaim };

/**
 * A durable lease for the manual Interac release. claimKv is the cross-process unique-key gate;
 * replaceKvIf is the compare-and-swap used to recover only after the previous lease expired.
 * A stale "sending" claim is never permission to POST again: callers must reconcile Clover first.
 */
export async function acquireInteracRelease(
  orderId: string,
  now = Date.now(),
  repo: ClaimRepo = getRepo(),
): Promise<AcquireInteracRelease> {
  if (!orderId || orderId.trim() !== orderId || orderId.length > 200) throw new Error('Invalid Interac order id.');
  const key = interacReleaseClaimKey(orderId);
  const candidate = freshClaim(orderId, now);
  if (await repo.claimKv(key, candidate)) return { state: 'acquired', claim: candidate };

  const current = await repo.getKv<unknown>(key);
  if (!validClaim(current) || current.orderId !== orderId)
    throw new Error('Interac release claim is missing or corrupt; manual reconciliation required.');
  if (current.phase === 'released') return { state: 'released', claim: current };
  if (Date.parse(current.leaseUntil) > now) return { state: 'busy', claim: current };

  const recovered: InteracReleaseClaim = {
    ...current,
    ownerToken: crypto.randomUUID(),
    updatedAt: new Date(now).toISOString(),
    leaseUntil: new Date(now + INTERAC_RELEASE_LEASE_MS).toISOString(),
    recoveredAt: new Date(now).toISOString(),
  };
  if (!await repo.replaceKvIf(key, current, recovered)) {
    const winner = await repo.getKv<unknown>(key);
    if (!validClaim(winner) || winner.orderId !== orderId)
      throw new Error('Interac release claim changed unexpectedly; manual reconciliation required.');
    return winner.phase === 'released'
      ? { state: 'released', claim: winner }
      : { state: 'busy', claim: winner };
  }
  return { state: 'resume', claim: recovered, previousPhase: current.phase };
}

export async function advanceInteracRelease(
  claim: InteracReleaseClaim,
  phase: InteracReleasePhase,
  extra: Pick<Partial<InteracReleaseClaim>, 'sendingAt' | 'posOrderId' | 'merchantId'> = {},
  now = Date.now(),
  repo: ClaimRepo = getRepo(),
): Promise<InteracReleaseClaim | null> {
  const next: InteracReleaseClaim = {
    ...claim,
    ...extra,
    phase,
    updatedAt: new Date(now).toISOString(),
    leaseUntil: new Date(now + INTERAC_RELEASE_LEASE_MS).toISOString(),
  };
  const ok = await repo.replaceKvIf(interacReleaseClaimKey(claim.orderId), claim, next);
  return ok ? next : null;
}

export async function readInteracRelease(
  orderId: string,
  repo: ClaimRepo = getRepo(),
): Promise<InteracReleaseClaim | null> {
  const value = await repo.getKv<unknown>(interacReleaseClaimKey(orderId));
  if (value === null) return null;
  if (!validClaim(value) || value.orderId !== orderId)
    throw new Error('Interac release claim is missing or corrupt; manual reconciliation required.');
  return value;
}
