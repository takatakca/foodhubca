// While someone watches a page through the debugging port, Chromium keeps what the page downloads in memory, in case the
// watcher asks for it: up to 200 MB for each page and each of its workers. A portal that asks its server for news all day
// gets there, and a relay host runs one browser per screen. This agent reads at most a few order lists, the moment they
// arrive (order-capture.mjs), so a tenth is plenty.
import { createRequire } from 'node:module';
import path from 'node:path';

export const KEEP = { maxTotalBufferSize: 20_000_000, maxResourceBufferSize: 10_000_000 };

/**
 * Playwright turns this recording on by itself for every page, frame and worker, and has no setting for its size: the
 * size is added to its own command. Call it before connecting. False when this Playwright is built differently: the
 * agent then works as before, only heavier.
 */
export function keepLess(keep = KEEP) {
  try {
    const require = createRequire(import.meta.url);
    const playwright = path.dirname(require.resolve('playwright-core/package.json'));
    const { CRSession } = require(path.join(playwright, 'lib/server/chromium/crConnection.js'));
    const { send } = CRSession.prototype;
    CRSession.prototype.send = function (method, params) {
      return send.call(this, method, method === 'Network.enable' ? { ...keep, ...params } : params);
    };
    return true;
  } catch { return false; }
}
