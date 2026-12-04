import { errorResponse } from '@/lib/foodhub/auth';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { deviceFromRequest, getDevice } from '@/lib/foodhub/identity/devices';
import { DEVICE_COOKIE, readCookie } from '@/lib/foodhub/session';
import { claimTabletPrint, resolvePrintCaller, validDeviceId, type PrintCaller } from '@/lib/foodhub/kitchen/print-queue';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ orderId: string }> };

// The tablet app claims a ticket BEFORE printing it: { deviceId, source?: 'platform'|'direct', kind?: 'order'|'cancel' }.
// An optional cancellation attemptId lets the same signed authority and installation confirm a lost acknowledgement.
// An acknowledgement permits the client to queue the ticket. It says nothing about the printer's paper output.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function cancellationAuthority(req: Request, caller: PrintCaller): Promise<string | null> {
  const enrolledId = caller.actor?.deviceId;
  const hasDeviceCookie = Boolean(readCookie(req.headers.get('cookie'), DEVICE_COOKIE));
  if (hasDeviceCookie || enrolledId) {
    const device = hasDeviceCookie ? await deviceFromRequest(req) : enrolledId ? await getDevice(enrolledId) : null;
    return device && !device.revoked && device.locationCode === caller.location && (!enrolledId || enrolledId === device.id)
      ? `enrolled:${device.id}` : null;
  }
  return caller.actor ? `staff:${caller.actor.username}` : null;
}

export async function POST(req: Request, ctx: Ctx) {
  try {
    const b = await readJson(req);
    const caller = await resolvePrintCaller(req, typeof b.location === 'string' ? b.location : null);
    if (caller instanceof Response) return caller;
    if (!validDeviceId(b.deviceId)) return fail('deviceId is required (8–64 letters, digits, - or _).', 400);
    const { orderId } = await ctx.params;
    let id = String(orderId || '').trim();
    try { id = decodeURIComponent(id); } catch { /* already plain */ }
    if (!id || id.length > 120) return fail('Order id missing.', 400);
    const source = b.source === 'platform' || b.source === 'direct' ? b.source : null;
    const kind = b.kind === 'cancel' ? 'cancel' : 'order';
    if (b.attemptId !== undefined && (kind !== 'cancel' || source === null || typeof b.attemptId !== 'string' || !UUID_V4.test(b.attemptId))) {
      return fail('attemptId must be a UUID v4 for a cancellation with an explicit source.', 400);
    }
    const attemptId = typeof b.attemptId === 'string' ? b.attemptId.toLowerCase() : null;
    const authority = attemptId ? await cancellationAuthority(req, caller) : null;
    if (attemptId && !authority) return fail('This enrollment cannot confirm a cancellation claim for this kitchen.', 403);
    const cancelAttempt = attemptId && authority ? {
      id: attemptId,
      authority,
      isCurrent: async () => {
        const current = await resolvePrintCaller(req, caller.location);
        return !(current instanceof Response) && await cancellationAuthority(req, current) === authority;
      },
    } : undefined;
    const result = await claimTabletPrint({ orderId: id, deviceId: b.deviceId, location: caller.location, by: caller.label, source, kind, cancelAttempt });
    if (!result.claimed && (result.reason === 'not_found' || result.reason === 'other_kitchen')) return fail('Order not found in this kitchen.', 404, { claimed: false, reason: result.reason });
    if (!result.claimed && result.reason === 'conflict') return fail('Print reservation changed. Refresh the queue and retry.', 503, result);
    return ok({ ...result });
  } catch (error) {
    return errorResponse(error, 'POST /api/foodhub/kitchen/print-queue/[orderId]/printed');
  }
}
