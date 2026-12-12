import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/foodhub/auth';
import { fail, readJson } from '@/lib/foodhub/http';
import { clientKey, lockedFor, noteFailure, noteSuccess } from '@/lib/foodhub/identity/pin';
import { redeemPairCode } from '@/lib/foodhub/identity/pairing';
import { DEVICE_COOKIE } from '@/lib/foodhub/session';

export const dynamic = 'force-dynamic';

// Tablet side of native-app pairing (public route, see proxy.ts): { code } → this tablet is
// enrolled, same signed device cookie as a browser tablet, also returned as deviceToken so a
// native app can store it without a cookie jar. Wrong codes are throttled like PIN tries.
export async function POST(req: Request) {
  try {
    const who = clientKey(req, 'tablet-pairing');
    const wait = lockedFor(who);
    if (wait) return fail(`Trop d’essais. Réessayez dans ${Math.ceil(wait / 60)} min. / Too many tries.`, 429, { locked: wait });
    const b = await readJson(req);
    const redeemed = await redeemPairCode(b.code);
    if (!redeemed) {
      noteFailure(who);
      return fail('Code invalide, expiré ou déjà utilisé. / Invalid, expired or already-used code.', 401);
    }
    noteSuccess(who);
    const token = decodeURIComponent(redeemed.cookie.split(';')[0].slice(DEVICE_COOKIE.length + 1));
    const res = NextResponse.json({
      ok: true,
      device: { id: redeemed.device.id, name: redeemed.device.name, locationCode: redeemed.device.locationCode },
      deviceToken: token,
    });
    res.headers.append('Set-Cookie', redeemed.cookie);
    return res;
  } catch (error) {
    return errorResponse(error, 'POST /api/foodhub/devices/pair');
  }
}
