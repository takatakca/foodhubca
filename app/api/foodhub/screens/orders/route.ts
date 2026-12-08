import { fail, ok, readJson } from '@/lib/foodhub/http';
import { captureChannels, captureScreenOrders } from '@/lib/foodhub/screen-capture';
import { agentAuthorized, agentToken } from '@/lib/foodhub/screens';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Orders captured by a screen's relay agent (lib/foodhub/screen-capture.ts): { screenId, orders: [...] } → each one
// becomes a Clover order (paid with the platform tender, ticket requested), once. Off until the owner lists platforms
// in FOODHUB_SCREEN_CAPTURE_CHANNELS. Public route (see proxy.ts): Bearer FOODHUB_SCREENS_AGENT_TOKEN is the credential.
export async function POST(req: Request) {
  if (!agentToken()) return fail('Screen relay is off: FOODHUB_SCREENS_AGENT_TOKEN is not set (24+ characters).', 503);
  if (!agentAuthorized(req)) return fail('Unauthorized', 401);
  if (!captureChannels().length) return fail('Screen capture is off: FOODHUB_SCREEN_CAPTURE_CHANNELS is empty.', 503);
  const r = await captureScreenOrders(await readJson(req));
  return r.ok ? ok({ results: r.results }) : fail(r.error, r.status);
}

// The agent asks once at start whether capture is on for its platform (nothing is read from the screen when it is off).
export async function GET(req: Request) {
  if (!agentToken()) return fail('Screen relay is off.', 503);
  if (!agentAuthorized(req)) return fail('Unauthorized', 401);
  return ok({ channels: captureChannels() });
}
