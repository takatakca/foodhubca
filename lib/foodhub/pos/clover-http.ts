// Every Clover API call goes through cloverFetch: Clover limits an app to 50 requests/s (16 per token) and 10
// concurrent requests (5 per token) and answers 429 beyond that (docs.clover.com → API usage and rate limits).
// A 429 means the request was NOT processed, so it is safe to send it again: wait for Retry-After when Clover gives
// one (capped at 5 s), otherwise 1 s then 2 s, at most twice. Any other status goes straight back to the caller.
import { readTimedResponse } from '../env-utils';
import { assertCloverDispatch } from './clover-dispatch';

const MAX_RETRIES = 2;
const MAX_WAIT_MS = 5_000;

function baseWaitMs(): number {
  const n = Number(process.env.FOODHUB_CLOVER_RETRY_MS ?? 1000);
  return Number.isFinite(n) && n >= 0 ? n : 1000;
}

/** Wait before retry `attempt` (0-based): Retry-After (seconds or HTTP date) when present, else exponential. */
export function cloverRetryDelayMs(retryAfter: string | null, attempt: number, base = baseWaitMs()): number {
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, MAX_WAIT_MS);
    const at = Date.parse(retryAfter);
    if (Number.isFinite(at)) return Math.min(Math.max(0, at - Date.now()), MAX_WAIT_MS);
  }
  return Math.min(base * 2 ** attempt, MAX_WAIT_MS);
}

/** For a caller with a time budget (the live-call entitlement check): a short timeout, no 429 retry. */
export interface CloverFetchOptions { timeoutMs?: number; retries?: number }

type CloverAttempt<T> = { kind: 'response'; value: T } | { kind: 'retry'; wait: number };

async function requestClover<T>(
  url: string,
  init: RequestInit,
  opts: CloverFetchOptions,
  read: (response: Response, signal: AbortSignal) => T | Promise<T>,
): Promise<T> {
  const retries = typeof opts.retries === 'number' && opts.retries >= 0 ? opts.retries : MAX_RETRIES;
  for (let attempt = 0; ; attempt++) {
    await assertCloverDispatch(url, init);
    const result = await readTimedResponse<CloverAttempt<T>>(url, init, opts, async (response, signal) => {
      if (response.status !== 429 || attempt >= retries) return { kind: 'response', value: await read(response, signal) };
      const wait = cloverRetryDelayMs(response.headers.get('retry-after'), attempt);
      discardBody(response);
      return { kind: 'retry', wait };
    });
    if (result.kind === 'response') return result.value;
    if (result.wait > 0) await new Promise((r) => setTimeout(r, result.wait));
  }
}

function discardBody(response: Response): void {
  // The status determines the outcome; the ignored body must not delay it.
  void response.body?.cancel().catch(() => undefined);
}

export function cloverFetch(url: string, init: RequestInit = {}, opts: CloverFetchOptions = {}): Promise<Response> {
  return requestClover(url, init, opts, (response) => response);
}

/** Read the full JSON response within Clover's per-attempt network deadline. */
export function cloverFetchJson(url: string, init: RequestInit, opts: CloverFetchOptions = {}): Promise<{ status: number; json: any }> {
  return requestClover(url, init, opts, async (response, signal) => {
    if (!response.ok) {
      discardBody(response);
      return { status: response.status, json: null };
    }
    const json = await response.json().catch(() => null);
    // A timed-out body is an unverified response, even when Clover sent successful headers.
    signal.throwIfAborted();
    return { status: response.status, json };
  });
}
