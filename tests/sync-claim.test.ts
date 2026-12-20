import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRepo } from '../lib/foodhub/repo';
import { claimSync, finishSync } from '../lib/foodhub/sync-claim';
import { runSync } from '../lib/foodhub/sync';

describe('two FoodHub sync workers', () => {
  beforeEach(() => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    vi.stubEnv('FOODHUB_SYNC_MIN_INTERVAL_S', '60');
    (globalThis as any).__foodhubMem = undefined;
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T06:24:48Z'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    (globalThis as any).__foodhubMem = undefined;
  });

  it('allows one first claim and one replacement of the completed claim', async () => {
    const repo = getRepo();
    expect(repo.mode).toBe('memory');
    for (let round = 0; round < 2; round++) {
      const candidates = await Promise.all([claimSync(repo), claimSync(repo)]);
      const winners = candidates.filter(c => c !== null);
      expect(winners).toHaveLength(1);
      expect(await claimSync(repo)).toBeNull();
      expect(await finishSync(repo, winners[0]!)).toBe(true);
    }
  });

  it('keeps a successor when the previous worker completes late', async () => {
    const repo = getRepo();
    const slow = await claimSync(repo);
    vi.advanceTimersByTime(90_001);
    const successor = await claimSync(repo);
    expect(successor).not.toBeNull();
    expect(await finishSync(repo, slow!)).toBe(false);
    expect(await repo.getKv('sync:lock')).toEqual(successor);
  });

  it('does not start work when shared storage is unavailable', async () => {
    const repo = getRepo();
    const broken = vi.spyOn(repo, 'claimKv').mockRejectedValueOnce(new Error('offline'));
    await expect(claimSync(repo)).rejects.toThrow('offline');
    expect(broken).toHaveBeenCalledOnce();
    await repo.setKv('sync:lock', { id: 'bad', at: 'unreadable' });
    await expect(claimSync(repo)).rejects.toThrow('Invalid sync lock');
  });

  it.each(['timer', 'cron', 'dashboard-auto'])('applies the cooldown to %s 28 seconds later, even with a legacy force flag', async (trigger) => {
    const repo = getRepo();
    expect(repo.mode).toBe('memory');
    await repo.setKv('sync:last', { at: new Date().toISOString(), trigger: 'timer' });
    vi.advanceTimersByTime(28_000);
    expect(await runSync({ trigger, force: true })).toMatchObject({ ran: false, reason: 'Last sync 28 s ago' });
    expect(await repo.getKv('sync:lock')).toBeNull();
  });
});
