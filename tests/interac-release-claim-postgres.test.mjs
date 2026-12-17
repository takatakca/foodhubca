import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { startRestProxy } from '../scripts/e2e/postgrest.mjs';
import { getRepo } from '../lib/foodhub/repo';
import {
  acquireInteracRelease,
  advanceInteracRelease,
  INTERAC_RELEASE_LEASE_MS,
  interacReleaseClaimKey,
  readInteracRelease,
} from '../lib/foodhub/delivery/interac-release-claim';

afterEach(() => {
  vi.unstubAllEnvs();
});

// The dedicated CI step supplies a throwaway local Postgres + PostgREST pair.
// This exercises the actual FoodHubRepo/Supabase adapter used by the application,
// in addition to the separate OS-process test of raw PostgREST uniqueness/CAS.
it.skipIf(process.env.FOODHUB_INTERAC_POSTGRES_E2E !== '1')(
  'uses the real FoodHubRepo adapter for durable Interac claim, recovery and stale-owner CAS on PostgreSQL',
  async () => {
    const target = new URL(process.env.FOODHUB_CRASH_POSTGREST_URL || '');
    expect(target.hostname).toBe('127.0.0.1');
    const serviceKey = process.env.FOODHUB_CRASH_SERVICE_KEY || '';
    expect(serviceKey).toBeTruthy();

    const proxy = await startRestProxy({ target: target.href, port: 0 });
    try {
      vi.stubEnv('SUPABASE_URL', proxy.url);
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', serviceKey);
      vi.stubEnv('FOODHUB_FORCE_MEMORY', 'false');

      const repo = getRepo();
      expect(repo.mode).toBe('supabase');

      const orderId = `synthetic-interac-postgres-${randomUUID()}`;
      const key = interacReleaseClaimKey(orderId);
      try {
        const t0 = Date.now();
        const [a, b] = await Promise.all([
          acquireInteracRelease(orderId, t0, repo),
          acquireInteracRelease(orderId, t0, repo),
        ]);
        expect([a.state, b.state].sort()).toEqual(['acquired', 'busy']);

        const winner = a.state === 'acquired' ? a : b;
        if (winner.state !== 'acquired') throw new Error('Expected one Interac release claimant.');
        const sending = await advanceInteracRelease(
          winner.claim,
          'sending',
          { sendingAt: new Date(t0).toISOString() },
          t0,
          repo,
        );
        expect(sending?.phase).toBe('sending');
        if (!sending) throw new Error('Could not persist the sending phase.');

        expect((await acquireInteracRelease(orderId, t0 + 1_000, repo)).state).toBe('busy');

        // Simulate the process dying after its durable "sending" claim, then a new owner recovering.
        const recovered = await acquireInteracRelease(orderId, t0 + INTERAC_RELEASE_LEASE_MS + 1, repo);
        expect(recovered.state).toBe('resume');
        if (recovered.state !== 'resume') throw new Error('Expected the expired Interac lease to resume.');
        expect(recovered.previousPhase).toBe('sending');

        // The old owner cannot overwrite the new owner's JSONB value through the real Supabase adapter.
        const stale = await advanceInteracRelease(
          sending,
          'pos_created',
          { posOrderId: 'STALE-CLOVER-SYNTHETIC' },
          t0 + INTERAC_RELEASE_LEASE_MS + 2,
          repo,
        );
        expect(stale).toBeNull();

        const posCreated = await advanceInteracRelease(
          recovered.claim,
          'pos_created',
          { posOrderId: 'CLOVER-RECOVERED-SYNTHETIC', merchantId: 'MID-SYNTHETIC' },
          t0 + INTERAC_RELEASE_LEASE_MS + 3,
          repo,
        );
        expect(posCreated).toMatchObject({
          phase: 'pos_created',
          posOrderId: 'CLOVER-RECOVERED-SYNTHETIC',
          merchantId: 'MID-SYNTHETIC',
        });
        if (!posCreated) throw new Error('Recovery owner could not persist the Clover result.');

        const finalizing = await advanceInteracRelease(
          posCreated,
          'finalizing',
          {},
          t0 + INTERAC_RELEASE_LEASE_MS + 4,
          repo,
        );
        expect(finalizing?.phase).toBe('finalizing');
        if (!finalizing) throw new Error('Could not persist finalizing phase.');

        const released = await advanceInteracRelease(
          finalizing,
          'released',
          {},
          t0 + INTERAC_RELEASE_LEASE_MS + 5,
          repo,
        );
        expect(released?.phase).toBe('released');
        expect((await acquireInteracRelease(orderId, t0 + INTERAC_RELEASE_LEASE_MS + 6, repo)).state).toBe('released');
        expect(await readInteracRelease(orderId, repo)).toMatchObject({
          phase: 'released',
          posOrderId: 'CLOVER-RECOVERED-SYNTHETIC',
          merchantId: 'MID-SYNTHETIC',
        });
      } finally {
        await repo.releaseKv(key);
      }
    } finally {
      await proxy.close();
    }
  },
);
