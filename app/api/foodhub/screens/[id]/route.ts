import { inScope, withPerm } from '@/lib/foodhub/auth';
import { can } from '@/lib/foodhub/session';
import { getCatalog } from '@/lib/foodhub/catalog';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { confirmScreenBinding, getScreen, removeScreen, requestLoginFill, requestOpen, requestReload, updateScreen } from '@/lib/foodhub/screens';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

// { name?, platform?, locationCode?, viewUrl?, storeIds? } — edit a screen.
export const PATCH = withPerm<Ctx>('stores:map', async (req, ctx, actor) => {
  const { id } = await ctx.params;
  const s = await getScreen(id);
  if (!s || !inScope(actor, s.locationCode)) return fail('Screen not found', 404);
  const b = await readJson(req);
  if (b.action !== undefined) {
    if (b.action !== 'confirm_binding' || Object.keys(b).some(key => key !== 'action' && key !== 'bindingConfirmationId')) return fail('Invalid screen action');
    const result = await confirmScreenBinding(id, b.bindingConfirmationId, actor, (code) => inScope(actor, code));
    return !result ? fail('Screen not found', 404) : 'error' in result ? fail(result.error, 409) : ok({ screen: result });
  }
  const code = b.locationCode ? String(b.locationCode) : undefined;
  if (code) {
    const catalog = await getCatalog();
    if (!catalog.locations.some((l) => l.code === code && l.active)) return fail('Choisissez une succursale. / Choose a location.');
    if (!inScope(actor, code)) return fail('Not one of your locations.', 403);
  }
  const r = await updateScreen(id, { name: b.name, platform: b.platform, locationCode: code, viewUrl: b.viewUrl, storeIds: b.storeIds }, actor,
    (locationCode) => inScope(actor, locationCode));
  if (!r) return fail('Screen not found', 404);
  return 'error' in r ? fail(r.error) : ok({ screen: r });
});

// { action: 'reload' | 'open' } — on its next heartbeat the relay agent reloads the page, or opens the platform's start
// (sign-in) page. Anyone on the kitchen team may ask.
export const POST = withPerm<Ctx>('orders:act', async (req, ctx, actor) => {
  const { id } = await ctx.params;
  const s = await getScreen(id);
  if (!s || !inScope(actor, s.locationCode)) return fail('Screen not found', 404);
  const manage = can(actor.role, 'stores:map');
  if (s.bindingConfirmationId && !manage) return fail('A manager must confirm the restaurant first.', 403);
  const commandScope = (code: string, pending?: string | null) => inScope(actor, code) && (!pending || manage);
  const b = await readJson(req);
  if (b.action === 'reload') {
    const r = await requestReload(id, actor, commandScope);
    return r ? ok({ screen: r }) : fail('Screen not found', 404);
  }
  if (b.action === 'login-fill') {
    if (!manage) return fail('A manager must ask for sign-in.', 403);
    const r = await requestLoginFill(id, actor, commandScope);
    return !r ? fail('Screen not found', 404) : 'error' in r ? fail(r.error) : ok({ screen: r });
  }
  if (b.action === 'open') {
    const r = await requestOpen(id, actor, commandScope);
    return !r ? fail('Screen not found', 404) : 'error' in r ? fail(r.error) : ok({ screen: r });
  }
  return fail('Unknown action');
});

export const DELETE = withPerm<Ctx>('stores:map', async (_req, ctx, actor) => {
  const { id } = await ctx.params;
  const removed = await removeScreen(id, actor, (locationCode) => inScope(actor, locationCode));
  return removed ? ok() : fail('Screen not found', 404);
});
