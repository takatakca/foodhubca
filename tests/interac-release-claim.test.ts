import { describe, expect, it } from 'vitest';
import {
  acquireInteracRelease,
  advanceInteracRelease,
  INTERAC_RELEASE_LEASE_MS,
  interacReleaseClaimKey,
  readInteracRelease,
} from '../lib/foodhub/delivery/interac-release-claim';

function sharedRepos() {
  const rows = new Map<string, unknown>();
  const makeRepo = () => ({
    async claimKv(key: string, value: unknown) {
      if (rows.has(key)) return false;
      rows.set(key, structuredClone(value));
      return true;
    },
    async getKv<T>(key: string): Promise<T | null> {
      return (rows.get(key) as T | undefined) ?? null;
    },
    async replaceKvIf(key: string, expected: unknown, value: unknown) {
      if (JSON.stringify(rows.get(key)) !== JSON.stringify(expected)) return false;
      rows.set(key, structuredClone(value));
      return true;
    },
  });
  return { a: makeRepo(), b: makeRepo(), c: makeRepo(), rows };
}

describe('durable Interac release lease (shared-repository / separate-worker contract)', () => {
  it('admits one worker, refuses a concurrent worker, and invalidates the crashed owner after lease expiry', async () => {
    const repos = sharedRepos();
    const t0 = Date.parse('2026-12-14T15:00:00.000Z');
    const first = await acquireInteracRelease('dir_interac_cas_001', t0, repos.a);
    expect(first.state).toBe('acquired');
    if (first.state !== 'acquired') throw new Error('expected first worker to acquire');

    const sending = await advanceInteracRelease(first.claim, 'sending', { sendingAt: new Date(t0).toISOString() }, t0, repos.a);
    expect(sending?.phase).toBe('sending');

    const concurrent = await acquireInteracRelease('dir_interac_cas_001', t0 + 1000, repos.b);
    expect(concurrent.state).toBe('busy');

    // Worker A dies. No release() is called; the PostgreSQL-style record survives in the shared repository.
    const recovered = await acquireInteracRelease('dir_interac_cas_001', t0 + INTERAC_RELEASE_LEASE_MS + 1, repos.b);
    expect(recovered.state).toBe('resume');
    if (recovered.state !== 'resume') throw new Error('expected stale lease recovery');
    expect(recovered.previousPhase).toBe('sending');
    expect(recovered.claim.ownerToken).not.toBe(first.claim.ownerToken);

    // A delayed continuation from the old process cannot overwrite the recovery worker's state.
    expect(await advanceInteracRelease(sending!, 'pos_created', { posOrderId: 'STALE-POS' }, t0 + INTERAC_RELEASE_LEASE_MS + 2, repos.a)).toBeNull();

    const posCreated = await advanceInteracRelease(recovered.claim, 'pos_created', {
      posOrderId: 'CLOVER-RECOVERED-001', merchantId: 'MID-TEST',
    }, t0 + INTERAC_RELEASE_LEASE_MS + 3, repos.b);
    expect(posCreated).toMatchObject({ phase: 'pos_created', posOrderId: 'CLOVER-RECOVERED-001' });

    const finalizing = await advanceInteracRelease(posCreated!, 'finalizing', {}, t0 + INTERAC_RELEASE_LEASE_MS + 4, repos.b);
    const released = await advanceInteracRelease(finalizing!, 'released', {}, t0 + INTERAC_RELEASE_LEASE_MS + 5, repos.b);
    expect(released?.phase).toBe('released');

    const third = await acquireInteracRelease('dir_interac_cas_001', t0 + INTERAC_RELEASE_LEASE_MS + 6, repos.c);
    expect(third.state).toBe('released');
    expect(await readInteracRelease('dir_interac_cas_001', repos.c)).toMatchObject({
      phase: 'released', posOrderId: 'CLOVER-RECOVERED-001',
    });
  });

  it('uses a one-way hash for database keys and never places the raw order id in the key', () => {
    const orderId = 'dir_private_customer_order_123';
    const key = interacReleaseClaimKey(orderId);
    expect(key).toMatch(/^direct_interac_release:[a-f0-9]{40}$/);
    expect(key).not.toContain(orderId);
  });
});
