import { NextResponse, type NextRequest } from 'next/server';
import { parseSkipOnboardingNotice, verifySkipOnboardingSignature } from '@/lib/foodhub/adapters/skip-api';
import { recordSkipOnboarding } from '@/lib/foodhub/skip-ops';
import { background, keepUnparsed, parseJson, recordBackgroundFailure, unauthorized } from '@/lib/foodhub/webhook-utils';
import { readTextOr413 } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// JET Connect partner onboarding notification: { eventType, sessionId, stage, timestamp, referenceId, restaurantMetadata }.
// Signed: X-Webhook-Signature = sha256=<hex HMAC-SHA256(SKIP_ONBOARDING_HMAC_SECRET, X-Webhook-Timestamp + "\n" + body)>,
// and older than 5 minutes is refused. JET does not retry, so keep the notification before acknowledging it.
export async function POST(req: NextRequest) {
  const read = await readTextOr413(req);
  if ('response' in read) return read.response;
  const raw = read.text;
  if (!verifySkipOnboardingSignature(req.headers, raw)) return unauthorized('skip');
  const body = parseJson(raw);
  const notice = parseSkipOnboardingNotice(body);
  if (!notice) {
    background('keep unparsed skip onboarding', () => keepUnparsed('skip', body, 'Skip onboarding notification not recognized'));
    return NextResponse.json({ ok: false, error: 'Not an onboarding notification' }, { status: 400 });
  }
  try {
    await recordSkipOnboarding(notice);
  } catch (error) {
    const label = `skip onboarding ${notice.sessionId}`;
    console.error(`[foodhub] ${label} could not be saved:`, error);
    await recordBackgroundFailure(label, error, { channel: 'skip', body, reference: notice.sessionId, kind: 'settings' });
    return NextResponse.json({ ok: false, error: 'Food Hub could not save this Skip onboarding notification.' }, { status: 503 });
  }
  return NextResponse.json({ ok: true }, { status: 200 });
}
