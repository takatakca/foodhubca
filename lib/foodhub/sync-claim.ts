// All automatic workers share the existing sync:lock row, including during a host migration.
// A read or write failure must stop the job before it can touch a store or Clover.
import type { FoodHubRepo } from './repo';

type Storage = Pick<FoodHubRepo, 'getKv' | 'claimKv' | 'replaceKvIf'>;
type SyncLock = { at: string; id: string; done?: boolean };
const KEY = 'sync:lock';
const TTL = 90_000;

export async function claimSync(repo: Storage): Promise<SyncLock | null> {
  const previous = await repo.getKv<SyncLock>(KEY);
  const now = Date.now();
  if (previous !== null) {
    if (!previous.id || !Number.isFinite(Date.parse(previous.at))) throw new Error('Invalid sync lock');
    if (previous.done !== true && now - Date.parse(previous.at) < TTL) return null;
  }
  const mine = { at: new Date(now).toISOString(), id: crypto.randomUUID() };
  const acquired = previous === null
    ? await repo.claimKv(KEY, mine)
    : await repo.replaceKvIf(KEY, previous, mine);
  return acquired ? mine : null;
}

// Recheck ownership at phase boundaries and before publishing. If the lease expired and
// another host took over, stop rather than overwriting its report or running another phase.
export async function renewSync(repo: Storage, mine: SyncLock): Promise<SyncLock> {
  const next = { ...mine, at: new Date().toISOString() };
  if (!await repo.replaceKvIf(KEY, mine, next)) throw new Error('Sync lock ownership lost');
  return next;
}

export function finishSync(repo: Storage, mine: SyncLock) {
  // A slow runner must not overwrite a successor that reclaimed an expired lock.
  return repo.replaceKvIf(KEY, mine, { ...mine, at: new Date().toISOString(), done: true });
}
