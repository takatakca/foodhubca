import { NextResponse, type NextRequest } from 'next/server';
import { skipAdapter } from '@/lib/foodhub/adapters/skip';
import { skipBackupReceipt } from '@/lib/foodhub/webhooks/skip';
import { background, keepUnparsed, parseJson, retryLater, saveThenProcess, unauthorized } from '@/lib/foodhub/webhook-utils';
import { readTextOr413 } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// JET Connect "Failed Order For Backup Flow": the order failed JET's validation (e.g. an unknown item
// reference). This notice identifies provider-side fallback routing; the kitchen verifies tablet receipt.
export async function POST(req: NextRequest) {
  const read = await readTextOr413(req);
  if ('response' in read) return read.response;
  const raw = read.text;
  if (!skipAdapter.verifyWebhook(req.headers, raw)) return unauthorized('skip');
  const body = parseJson(raw);
  const receipt = skipBackupReceipt(body);
  if (!receipt) {
    background('keep unparsed skip failed order', () => keepUnparsed('skip', body, 'Skip failed-order notice without order details'));
    return NextResponse.json({ ok: false, error: 'order.orderId missing' }, { status: 400 });
  }
  if (!(await saveThenProcess({ channel: 'skip', ...receipt }))) return retryLater('skip');
  return NextResponse.json(body, { status: 200 });
}
