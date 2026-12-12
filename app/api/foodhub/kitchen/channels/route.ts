import { errorResponse } from '@/lib/foodhub/auth';
import { CHANNEL_LABELS } from '@/lib/foodhub/config';
import { ok } from '@/lib/foodhub/http';
import { resolvePrintCaller } from '@/lib/foodhub/kitchen/print-queue';
import { getRepo } from '@/lib/foodhub/repo';
import type { ChannelKey } from '@/lib/foodhub/types';

export const dynamic = 'force-dynamic';

const KEYS: ChannelKey[] = ['uber_eats', 'doordash', 'skip', 'tgtg'];

// Live channel state for one kitchen, for the native tablet app's Channels screen.
// Same caller rule as the print queue: staff session (view, in scope) or enrolled tablet
// (its own location only). Store names + online/paused + last order per channel — no secrets,
// no customer data (that is why this exists next to the manager-only /api/foodhub/channels).
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const caller = await resolvePrintCaller(req, q.get('location'));
    if (caller instanceof Response) return caller;
    const repo = getRepo();
    const [stores, recent] = await Promise.all([
      repo.listStores(),
      repo.listOrders({
        since: new Date(Date.now() - 7 * 24 * 3600_000).toISOString(),
        locationCodes: [caller.location],
        limit: 500,
        excludeCloverOperatorTests: true,
      }),
    ]);
    const mine = stores.filter((s) => s.locationCode === caller.location);
    const channels = KEYS.map((key) => {
      const rows = mine.filter((s) => s.channel === key);
      const lastOrderAt = recent
        .filter((o) => o.channel === key)
        .map((o) => o.createdAt)
        .sort()
        .at(-1) ?? null;
      return {
        key,
        label: CHANNEL_LABELS[key],
        stores: rows.length,
        online: rows.filter((s) => s.online && !(s.pausedUntil && Date.parse(s.pausedUntil) > Date.now())).length,
        lastOrderAt,
        receiving: Boolean(lastOrderAt),
        brands: rows.map((s) => ({
          brandName: s.brandName,
          online: s.online,
          pausedUntil: s.pausedUntil ?? null,
        })),
      };
    });
    return ok({ location: caller.location, channels, serverTime: new Date().toISOString() });
  } catch (error) {
    return errorResponse(error, 'GET /api/foodhub/kitchen/channels');
  }
}
