import { createHash, randomUUID } from 'node:crypto';
import { getAdapter } from '../adapters';
import { isViaClover } from '../adapters/via-clover';
import { isRelayStore } from '../adapters/relay';
import { result } from '../config';
import { getRepo } from '../repo';
import type { ChannelResult, ChannelStore, PlatformStatus } from '../types';
import { GUARD_REASON, isLockedStore, platformStatusOf } from './common';
import { skipStatusHeld, skipStatusHttpRefused } from './skip-status-request';

export interface GuardPauseSnapshot { identity: string; version: string }
export type GuardResumeOutcome = 'resumed' | 'released' | 'deferred' | 'retry' | 'held';

function fingerprint(parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export function guardPauseIdentity(s: ChannelStore) {
  return fingerprint([s.id, s.channel, s.channelStoreId, s.meta?.platformStoreId ?? null, s.brandName, s.locationCode, s.cloverMerchantId ?? null]);
}

function marker(s: ChannelStore) {
  return s.meta?.tabletGuardPause as { identity: string; token: string; checkedAt: string; until: string; episode?: string } | null | undefined;
}

function instant(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function sameInstant(a: unknown, b: unknown) {
  const first = instant(a);
  return first !== null && first === instant(b);
}

function pauseSource(s: ChannelStore) {
  const status = platformStatusOf(s);
  // Some earlier sync workers marked failed reads as source=sync while retaining the last good value.
  if (marker(s) && status?.error && status.source === 'sync' && status.detail === GUARD_REASON && s.lastStatusSource === 'foodhub') return 'dashboard';
  return status?.source;
}

function corroboratedAt(start: string, checked: unknown) {
  const first = instant(start), last = instant(checked);
  return first !== null && last !== null && last >= first;
}

export function guardPauseVersion(s: ChannelStore) {
  const status = platformStatusOf(s);
  const ownership = marker(s);
  // A store-status poll can corroborate the original pause at a later instant without creating a new pause.
  return fingerprint([ownership === null ? 'manual' : ownership?.token ?? 'legacy', instant(s.pausedUntil),
    instant(status?.until), instant(ownership?.checkedAt ?? status?.checkedAt), status?.state, status?.detail, pauseSource(s), s.lastStatusSource]);
}

export function guardPauseStamp(s: ChannelStore, checkedAt: string, until: string, token = randomUUID(), episode?: string) {
  return { identity: guardPauseIdentity(s), token, checkedAt, until, ...(episode ? { episode } : {}) };
}

/** An entry is recoverable even when a crash lost the kitchen-level list after the confirmed store write. */
export function guardConfirmedEpisode(s: ChannelStore): string | null {
  const m = marker(s);
  return m?.episode && m.identity === guardPauseIdentity(s) && samePausedTarget(s, s)
    && sameInstant(m.until, s.pausedUntil) && corroboratedAt(m.checkedAt, platformStatusOf(s)?.checkedAt) ? m.episode : null;
}

export function isGuardPause(s: ChannelStore) {
  return Boolean(marker(s)) || (marker(s) !== null && platformStatusOf(s)?.detail === GUARD_REASON);
}

export function isGuardRefusal(r: ChannelResult) {
  if (r.status === 'blocked') return true;
  if (r.status !== 'error') return false;
  return r.channel === 'skip' ? skipStatusHttpRefused(r.httpStatus) : [400, 401, 403, 404, 405, 415, 422, 429].includes(r.httpStatus ?? 0);
}

export function guardDone(r: ChannelResult) {
  return r.ok && r.status === 'done' && r.httpStatus !== 202;
}

function samePausedTarget(expected: ChannelStore, actual: ChannelStore) {
  const s = platformStatusOf(actual);
  return !actual.online && s?.state === 'paused' && s.detail === GUARD_REASON && pauseSource(actual) === 'dashboard'
    && actual.lastStatusSource === 'foodhub' && instant(s.checkedAt) !== null && sameInstant(s.until, actual.pausedUntil) && marker(actual) !== null
    && guardPauseIdentity(expected) === guardPauseIdentity(actual) && guardPauseVersion(expected) === guardPauseVersion(actual)
    && !isLockedStore(actual) && !isRelayStore(actual);
}

export async function hasGuardTargetCollision(store: ChannelStore) {
  const aliases = (s: ChannelStore) => [s.channelStoreId, s.meta?.platformStoreId].map((id) => String(id ?? '').trim()).filter(Boolean);
  const own = new Set(aliases(store));
  return !store.channelStoreId?.trim() || (await getRepo().listStores(store.channel))
    .some((s) => s.id !== store.id && aliases(s).some((id) => own.has(id)));
}

async function ownsPause(store: ChannelStore) {
  const own = marker(store);
  if (own !== undefined) {
    return Boolean(own && own.token && own.identity === guardPauseIdentity(store)
      && corroboratedAt(own.checkedAt, platformStatusOf(store)?.checkedAt) && sameInstant(own.until, store.pausedUntil));
  }
  // Prior releases left the guard's reason on the listing. Tie it to the saved episode and the same deadline.
  type OldGuard = { storeIds?: string[]; untilMs?: number; guardPauses?: Record<string, GuardPauseSnapshot>;
    resume?: { retryIds?: string[]; heldIds?: string[] } };
  const all = await getRepo().getKv<Record<string, OldGuard>>('downtime_guard_state_v1');
  const prior = all?.[store.locationCode];
  if (!prior) return false;
  const tracked = prior.storeIds?.includes(store.id) || prior.resume?.retryIds?.includes(store.id) || prior.resume?.heldIds?.includes(store.id);
  const snapshot = prior.guardPauses?.[store.id];
  if (snapshot) return Boolean(tracked && snapshot.identity === guardPauseIdentity(store) && snapshot.version === guardPauseVersion(store));
  return Boolean(prior.storeIds?.includes(store.id) && prior.untilMs === instant(store.pausedUntil));
}

function episodeKey(s: ChannelStore) {
  return 'tablet-guard:resume:' + fingerprint([guardPauseIdentity(s), guardPauseVersion(s)]);
}

type InitialReceipt = { version: string; checkedAt: string; until: string; token: ReturnType<typeof randomUUID> };
type InitialDecision = { key: string; attempt: number; receipt?: InitialReceipt; withheld?: ChannelResult; released?: true };
type InitialClaim = { state: 'sending' | 'confirmed' | 'retry' | 'held' | 'released'; nextAt?: number; receipt?: InitialReceipt };

/** A second tick can arrive before the kitchen episode has been saved. Reserve the provider request independently. */
export async function reserveInitialGuardPause(s: ChannelStore, episode: string | undefined, now: number): Promise<InitialDecision> {
  const repo = getRepo();
  const base = 'tablet-guard:pause:' + fingerprint([guardPauseIdentity(s), episode ?? guardPauseVersion(s)]);
  for (let attempt = 0; ; attempt++) {
    const key = base + ':' + attempt;
    const prior = await repo.getKv<InitialClaim>(key);
    if (prior?.state === 'confirmed' && prior.receipt) return { key, attempt, receipt: prior.receipt };
    if (prior?.state === 'released') return { key, attempt, released: true,
      withheld: result(s.channel, 'skipped', 'The original guard listing changed before the request. Nothing sent.') };
    if (prior?.state === 'retry' && attempt < BACKOFF.length) {
      if (now >= Number(prior.nextAt)) continue;
      return { key, attempt, withheld: result(s.channel, 'blocked', 'The previous pause was refused. Waiting for its retry window.') };
    }
    if (!prior && await repo.claimKv(key, { state: 'sending', at: now })) return { key, attempt };
    return { key, attempt, withheld: result(s.channel, 'skipped', 'A pause for this listing and outage has already been attempted. Check its recorded outcome.') };
  }
}

export async function finishInitialGuardPause(decision: InitialDecision, from: ChannelStore, r: ChannelResult, now: number, untilMs: number) {
  const confirmed = r.channel === from.channel && guardDone(r);
  const receipt: InitialReceipt | undefined = confirmed ? { version: guardPauseVersion(from), checkedAt: new Date().toISOString(),
    until: new Date(untilMs).toISOString(), token: randomUUID() } : undefined;
  const retry = r.channel === from.channel && isGuardRefusal(r) && decision.attempt < BACKOFF.length;
  await getRepo().setKv(decision.key, {
    state: confirmed ? 'confirmed' : retry ? 'retry' : 'held', at: now, providerStatus: r.status, httpStatus: r.httpStatus,
    reference: r.reference, receipt, ...(retry ? { nextAt: now + Math.max(BACKOFF[decision.attempt] * 60_000, r.retryAfterMs ?? 0) } : {}),
  });
  return receipt;
}

/** An extension and an early or timed reopen must not both act on the same confirmed pause. */
export async function reserveGuardExtension(store: ChannelStore): Promise<string | null> {
  if (!await ownsPause(store)) return null;
  const key = episodeKey(store) + ':action';
  return await getRepo().claimKv(key, { kind: 'extend', at: Date.now() }) ? key : null;
}

type Claim = { state: 'sending' | 'confirmed' | 'held' | 'retry' | 'released'; at: number; nextAt?: number;
  providerStatus?: ChannelResult['status']; httpStatus?: number; reference?: string };
const BACKOFF = [5, 15];
const PENDING_MS = 5 * 60_000;
function pendingOutcome(at: number | undefined, now: number): GuardResumeOutcome {
  return typeof at === 'number' && now - at < PENDING_MS ? 'deferred' : 'held';
}
export async function resumeGuardStore(expected: ChannelStore, now: number): Promise<{ outcome: GuardResumeOutcome; response?: ChannelResult }> {
  const repo = getRepo();
  const current = await repo.getStore(expected.id);
  if (!current || skipStatusHeld(current, now) || !samePausedTarget(expected, current)) return { outcome: 'released' };
  if (!await ownsPause(current) || await hasGuardTargetCollision(current)) return { outcome: 'held' };
  if (platformStatusOf(current)?.error) return { outcome: 'deferred' };
  const episode = episodeKey(current);
  const actionKey = episode + ':action';

  const confirm = async (at: number): Promise<GuardResumeOutcome> => {
    const latest = await repo.getStore(expected.id);
    if (!latest || skipStatusHeld(latest, now) || !samePausedTarget(expected, latest)) return 'released';
    const platformStatus: PlatformStatus = { state: 'online', until: null, checkedAt: new Date(at).toISOString(), source: 'dashboard' };
    const { tabletGuardPause: _pause, reopenAttempts: _attempts, reopenAttemptAt: _last, ...meta } = latest.meta;
    const saved = await repo.updateStore(latest.id, { online: true, pausedUntil: null, lastStatusSource: 'foodhub',
      meta: { ...meta, platformStatus } }, latest);
    // The acknowledgement survives a lost or conflicting write. Reconcile the same pause on the next pass.
    return saved ? 'resumed' : 'deferred';
  };

  for (let attempt = 0; attempt <= BACKOFF.length; attempt++) {
    const key = episode + ':' + attempt;
    const claim = await repo.getKv<Claim>(key);
    if (claim) {
      if (claim.state === 'confirmed') return { outcome: await confirm(claim.at) };
      if (claim.state === 'sending') return { outcome: pendingOutcome(claim.at, now) };
      if (claim.state === 'released') return { outcome: 'released' };
      if (claim.state !== 'retry' || attempt === BACKOFF.length) return { outcome: 'held' };
      if (!Number.isFinite(claim.nextAt) || now < claim.nextAt!) return { outcome: 'deferred' };
      continue;
    }
    if (!await repo.claimKv(actionKey, { kind: 'reopen', attempt, at: now })) {
      const action = await repo.getKv<{ held?: boolean; at?: number }>(actionKey);
      return { outcome: action?.held ? 'held' : pendingOutcome(action?.at, now) };
    }
    if (!await repo.claimKv(key, { state: 'sending', at: now } satisfies Claim)) {
      await repo.releaseKv(actionKey);
      return { outcome: 'deferred' };
    }
    // A manual operation or reassignment between selection and reservation takes precedence.
    let verified: ChannelStore | null;
    let collision: boolean;
    try {
      collision = await hasGuardTargetCollision(current);
      verified = await repo.getStore(expected.id);
    } catch {
      // This attempt never reached an adapter. The bounded retry survives failure of the kitchen-state write.
      const retry = attempt < BACKOFF.length;
      await repo.setKv(key, { state: retry ? 'retry' : 'held', at: now,
        nextAt: retry ? now + BACKOFF[attempt] * 60_000 : undefined } satisfies Claim);
      if (retry) await repo.releaseKv(actionKey);
      return { outcome: retry ? 'retry' : 'held' };
    }
    if (!verified || skipStatusHeld(verified, now) || !samePausedTarget(expected, verified)) {
      await repo.setKv(key, { state: 'released', at: now } satisfies Claim);
      return { outcome: 'released' };
    }
    if (platformStatusOf(verified)?.error || collision) {
      await repo.setKv(key, { state: 'held', at: now } satisfies Claim);
      return { outcome: 'held' };
    }
    let response: ChannelResult;
    try {
      response = isViaClover(verified.channel) ? result(verified.channel, 'blocked', 'This listing is managed through Clover. Nothing sent.')
        : await getAdapter(verified.channel).setStoreOnline(verified, true);
    } catch {
      response = result(verified.channel, 'error', 'The provider did not confirm the reopen request. Verify the listing before sending another.');
    }
    const confirmed = response.channel === verified.channel && guardDone(response);
    const retry = response.channel === verified.channel && isGuardRefusal(response) && attempt < BACKOFF.length;
    const next: Claim = confirmed ? { state: 'confirmed', at: now }
      : retry ? { state: 'retry', at: now, nextAt: now + Math.max(BACKOFF[attempt] * 60_000, response.retryAfterMs ?? 0) }
      : { state: 'held', at: now };
    await repo.setKv(key, { ...next, providerStatus: response.status, httpStatus: response.httpStatus, reference: response.reference } satisfies Claim);
    if (retry) await repo.releaseKv(actionKey);
    return { outcome: confirmed ? await confirm(now) : retry ? 'retry' : 'held', response };
  }
  return { outcome: 'held' };
}
