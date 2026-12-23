// While someone watches a page through the debugging port, two things pile up on the relay host, which runs one browser
// per screen. This agent reads at most a few order lists, the moment they arrive (order-capture.mjs), so it keeps less.
//   - Chromium keeps what the page downloads, in case the watcher asks for it: up to 200 MB for each page and each of its
//     workers. A portal that asks its server for news all day gets there. A tenth is plenty.
//   - Playwright keeps the last 10,000 requests it announces, with their answers: about 200 MB in the agent. It announces
//     them only while order capture is on (agent.mjs).
import { createRequire } from 'node:module';
import path from 'node:path';

export const KEEP = { maxTotalBufferSize: 20_000_000, maxResourceBufferSize: 10_000_000 };
/** An answer is read within seconds. A page would need more than a hundred requests a second to push one out too soon. */
export const REMEMBER = 2_000;

/**
 * Playwright has no setting for either. The size is added to its own command, and finished requests are forgotten sooner.
 * One still waiting for its answer is never dropped for that. Call it before connecting. False when this Playwright is
 * built differently: the agent then works as before, only heavier.
 */
export function keepLess(keep = KEEP, remember = REMEMBER) {
  try {
    const require = createRequire(import.meta.url);
    const inside = (file) => require(path.join(path.dirname(require.resolve('playwright-core/package.json')), 'lib/server', file));
    const { CRSession } = inside('chromium/crConnection.js');
    const { DispatcherConnection } = inside('dispatchers/dispatcher.js');
    const { send } = CRSession.prototype;
    const { maybeDisposeStaleDispatchers } = DispatcherConnection.prototype;
    CRSession.prototype.send = function (method, params) {
      return send.call(this, method, method === 'Network.enable' ? { ...keep, ...params } : params);
    };
    // Called for each new request. The list is in order of arrival, and is looked at once per hundred.
    DispatcherConnection.prototype.maybeDisposeStaleDispatchers = function (kind) {
      const requests = kind === 'Request' && this._dispatchersByBucket.get(kind);
      if (requests?.size > remember && requests.size % 100 === 0) {
        for (const id of [...requests].slice(0, -remember)) {
          const request = this._dispatcherByGuid.get(id);
          const { _responseEndTiming: ended, _failureText: failure } = request?._object ?? {};
          if (ended >= 0 || typeof failure === 'string') request._dispose('gc');
        }
      }
      return maybeDisposeStaleDispatchers.call(this, kind);
    };
    return true;
  } catch { return false; }
}
