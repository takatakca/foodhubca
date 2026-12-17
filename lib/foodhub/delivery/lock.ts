// Process-local serialization for one direct order. The Interac release also uses the durable PostgreSQL
// lease/CAS in interac-release-claim.ts; this Map is only a same-process optimization for that path. Other direct
// payment-link/cancel transitions still rely on the single-instance deployment and need their own durable CAS before
// horizontal scaling. Never describe this Map itself as cross-process or exactly-once protection.
const locks = (): Map<string, Promise<unknown>> => {
  const g = globalThis as unknown as { __fhPaylinkLocks?: Map<string, Promise<unknown>> };
  g.__fhPaylinkLocks ??= new Map();
  return g.__fhPaylinkLocks;
};

export async function withOrderLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks().get(id) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks().set(id, run);
  try { return await run; } finally { if (locks().get(id) === run) locks().delete(id); }
}

/** How long a release claim blocks a cancel before it counts as a release that died half-way. */
export const CLAIM_STALE_MS = 2 * 60_000;

/** A release is running: its claim is younger than CLAIM_STALE_MS. */
export function claimFresh(block: { releaseClaim?: string; releaseClaimAt?: string } | undefined, now = Date.now()): boolean {
  return Boolean(block?.releaseClaim && block.releaseClaimAt && now - Date.parse(block.releaseClaimAt) < CLAIM_STALE_MS);
}
