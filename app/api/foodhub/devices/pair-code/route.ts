import { approvalGate, inScope, withPerm } from '@/lib/foodhub/auth';
import { getCatalog } from '@/lib/foodhub/catalog';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { createPairCode } from '@/lib/foodhub/identity/pairing';

export const dynamic = 'force-dynamic';

// Manager side of native-app pairing: { name, locationCode } → a one-time code (15 min)
// to type into the FoodHub tablet app (Réglages → Code tablette). Same permission and
// approval gate as enrolling a browser tablet (app/api/foodhub/devices/route.ts).
export const POST = withPerm('stores:map', async (req, _ctx, actor) => {
  const b = await readJson(req);
  const code = String(b.locationCode || '');
  const catalog = await getCatalog();
  if (!catalog.locations.some((l) => l.code === code && l.active)) return fail('Choisissez une succursale. / Choose a location.');
  if (!inScope(actor, code)) return fail('Not one of your locations.', 403);
  const gate = await approvalGate(req, actor, 'team.manage', code, `pair tablet ${b.name || ''}`);
  if (gate) return gate;
  const pair = await createPairCode({ name: String(b.name || ''), locationCode: code }, actor);
  return ok({ code: pair.code, expiresAt: pair.expiresAt, locationCode: code });
});
