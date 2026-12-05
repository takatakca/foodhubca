import type { OutboxEntry } from './index';

const TERMINAL_CALL_STATUSES = ['completed', 'busy', 'failed', 'no-answer', 'canceled'] as const;
export const CALL_STATUSES = ['queued', 'ringing', 'in-progress', ...TERMINAL_CALL_STATUSES] as const;
export type CallStatus = typeof CALL_STATUSES[number];
export type WatchtowerCallOutcome = { status: typeof TERMINAL_CALL_STATUSES[number]; verifiedAt: string };
export type WatchtowerDestinationCheck = {
  result: 'matches' | 'differs' | 'unavailable';
  source: 'shared' | 'kitchen' | null;
  checkedAt: string;
};
export type WatchtowerCallReceipt = Pick<OutboxEntry, 'id' | 'at' | 'to'> & {
  outcome?: WatchtowerCallOutcome;
  canCompareDestination?: true;
};

export function canCompareWatchtowerDestination(kind: unknown, purpose: unknown): boolean {
  return (kind === 'device_offline' || kind === 'screen_down' || kind === 'screen_waiting')
    && (purpose === 'alert_shared_screen' || purpose === 'alert_kitchen');
}

export const CALL_HISTORY_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const WATCHTOWER_CALL_PURPOSES = new Set(['alert', 'alert_kitchen', 'alert_shared_screen', 'alert_owner', 'alert_support']);

export function isTwilioCallSid(value: unknown): value is string {
  return typeof value === 'string' && /^CA[0-9a-f]{32}$/i.test(value);
}

/** Accept only a provider reference recorded for a Watchtower call. */
export function watchtowerCallSid(entry: OutboxEntry): string | null {
  return entry.channel === 'call' && entry.ok && !entry.skipped && !entry.uncertain && entry.incidentId && WATCHTOWER_CALL_PURPOSES.has(entry.purpose)
    && isTwilioCallSid(entry.ref)
    ? entry.ref : null;
}

export function isCallStatus(value: unknown): value is CallStatus {
  return CALL_STATUSES.some((status) => status === value);
}

export function isTerminalCallStatus(value: unknown): value is WatchtowerCallOutcome['status'] {
  return TERMINAL_CALL_STATUSES.some((status) => status === value);
}
