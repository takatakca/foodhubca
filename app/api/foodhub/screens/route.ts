import { inScope, withPerm } from '@/lib/foodhub/auth';
import { can } from '@/lib/foodhub/session';
import { getCatalog } from '@/lib/foodhub/catalog';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { screenCaptureInfo } from '@/lib/foodhub/screen-capture';
import { addScreen, agentToken, listScreens, orderPaths, protectedStoreIds, screenStatus } from '@/lib/foodhub/screens';

export const dynamic = 'force-dynamic';

// Platform screens (Uber Eats / DoorDash order screens on the relay host): list with live status, add one.
// `orderPaths`: how each platform's orders reach Food Hub and Clover (the screens carry orders only where the owner
// switched automatic capture on). `capture` per screen: is capture on, and the last order it entered (real orders only;
// left out when the captures could not be read).
export const GET = withPerm('view', async (_req, _ctx, actor) => {
  const now = Date.now();
  const manage = can(actor.role, 'stores:map');
  const visible = (await listScreens()).filter((s) => inScope(actor, s.locationCode));
  const capture = await screenCaptureInfo(visible);
  const screens = visible.map((s) => ({
    ...s, status: screenStatus(s, now), protectedStoreIds: protectedStoreIds(s), ...(capture ? { capture: capture[s.id] } : {}),
    // The window may still show the former restaurant. Only an authorized manager needs it to check the assignment.
    ...(s.bindingConfirmationId && !manage ? { viewUrl: '', command: null } : {}),
  }));
  return ok({ screens, agentConfigured: !!agentToken(), orderPaths: await orderPaths() });
});

// { name, platform, locationCode, viewUrl, storeIds? }
export const POST = withPerm('stores:map', async (req, _ctx, actor) => {
  const b = await readJson(req);
  const code = String(b.locationCode || '');
  const catalog = await getCatalog();
  if (!catalog.locations.some((l) => l.code === code && l.active)) return fail('Choisissez une succursale. / Choose a location.');
  if (!inScope(actor, code)) return fail('Not one of your locations.', 403);
  const r = await addScreen({ name: b.name, platform: b.platform, locationCode: code, viewUrl: b.viewUrl, storeIds: b.storeIds }, actor);
  return 'error' in r ? fail(r.error) : ok({ screen: r });
});
