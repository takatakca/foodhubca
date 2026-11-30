import { requestSkipStatus } from '../adapters/skip';
import { result } from '../config';
import { timeoutMs } from '../env-utils';
import { isDoNotTouch } from '../menu/lock';
import { localDay, resumeHoldOf } from '../order-tools/kitchen-status';
import { getRepo } from '../repo';
import type { ChannelResult, ChannelStore } from '../types';
import { skipNoticeOnline, skipNoticeTime, skipStatusBinding, skipStatusObservation, skipStatusHttpRefused, skipStatusRequest, type SkipStatusRequest } from './skip-status-request';

const wait = (message: string) => result('skip', 'blocked', message);
const matches = (current: ChannelStore, initial: ChannelStore) => skipStatusBinding(current) === skipStatusBinding(initial);

/** Reapply a small Skip metadata update without replacing a newer availability request. */
export async function patchSkipStoreMeta(initial: ChannelStore, patch: (current: ChannelStore) => Record<string, unknown>): Promise<boolean> {
  const repo = getRepo();
  for (let retry = 0; retry < 3; retry++) {
    const current = await repo.getStore(initial.id);
    if (!current || !matches(current, initial)) return false;
    if (await repo.updateStore(current.id, { meta: { ...current.meta, ...patch(current) } }, current)) return true;
  }
  throw new Error('Skip store metadata could not be saved after concurrent changes');
}

export interface ManualStoreStatus {
  locations: string[];
  minutes: number;
  fromKitchen?: true;
}

export async function manualSkipStatus(initial: ChannelStore, online: boolean, untilMs: number | undefined, manual: ManualStoreStatus): Promise<ChannelResult & { reused?: true }> {
  const repo = getRepo();
  const { locations, minutes } = manual;
  if (!Number.isFinite(minutes) || (untilMs !== undefined && !Number.isFinite(new Date(untilMs).getTime()))) return wait('Invalid Skip pause duration.');
  for (let retry = 0; retry < 3; retry++) {
    const current = await repo.getStore(initial.id);
    if (!current || !matches(current, initial) || (locations.length && !locations.includes(current.locationCode))) {
      return wait('The Skip store mapping changed. Refresh before sending a request.');
    }
    if (manual.fromKitchen && (isDoNotTouch(current) || (online && resumeHoldOf(current, localDay())))) {
      return wait('Kitchen controls cannot change this protected Skip store.');
    }
    const requestedAt = Date.now();
    const previous = skipStatusRequest(current);
    if (previous?.phase === 'sending' && requestedAt < previous.sendDeadline) return wait('A Skip status request is already being sent.');
    if (previous && previous.online === online && previous.observedAt === undefined
      && (skipNoticeTime(current.meta.skipOfflineNotice) ?? 0) <= previous.requestedAt) {
      if (previous.minutes !== minutes) return wait('A different Skip pause duration is already pending. Check the current Skip status before changing it.');
      return previous.phase === 'queued'
        ? { ...result('skip', 'queued', 'Skip already accepted this action; its current state is still unconfirmed.'), reused: true }
        : wait('The last Skip request could not be verified. Check the current Skip status before repeating it.');
    }
    const intent: SkipStatusRequest = {
      id: crypto.randomUUID(), binding: skipStatusBinding(current), online, untilMs: untilMs ?? null, minutes,
      requestedAt, sendDeadline: requestedAt + timeoutMs(), phase: 'sending',
    };
    if (!await repo.updateStore(current.id, { meta: { ...current.meta, skipStatusRequest: intent } }, current)) continue;
    const outcome = await requestSkipStatus(current, online, untilMs, intent.sendDeadline);
    return settleSkipStatus(current, intent, previous, outcome);
  }
  return wait('The Skip store changed while preparing the request. Refresh before trying again.');
}

async function settleSkipStatus(initial: ChannelStore, intent: SkipStatusRequest, previous: SkipStatusRequest | undefined, outcome: ChannelResult) {
  const repo = getRepo();
  const refused = outcome.status === 'blocked' || skipStatusHttpRefused(outcome.httpStatus);
  const phase = outcome.status === 'queued' ? 'queued' : 'review';
  for (let retry = 0; retry < 3; retry++) {
    const current = await repo.getStore(initial.id);
    if (!current || !matches(current, initial) || skipStatusRequest(current)?.id !== intent.id) break;
    const meta = { ...current.meta };
    if (!refused) meta.skipStatusRequest = { ...intent, phase };
    else if (previous) meta.skipStatusRequest = previous;
    else delete meta.skipStatusRequest;
    const observed = current.lastStatusSource === 'skip:platform' && skipNoticeOnline(meta.skipOfflineNotice) === current.online
      ? skipStatusObservation({ ...current, meta }, current.online, skipNoticeTime(meta.skipOfflineNotice)) : {};
    if (await repo.updateStore(current.id, { meta, ...observed }, current)) return outcome;
  }
  return { ...outcome, message: `${outcome.message} Check the current store mapping and the status in Skip.` };
}
