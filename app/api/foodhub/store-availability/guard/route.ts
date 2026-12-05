import { inScope, withPerm } from '@/lib/foodhub/auth';
import { getCatalog } from '@/lib/foodhub/catalog';
import { fail, ok, readJson } from '@/lib/foodhub/http';
import { BilingualError } from '@/lib/foodhub/store-availability/common';
import { DEFAULT_GUARD, getGuardConfigs, getGuardState, saveGuardConfig } from '@/lib/foodhub/store-availability/downtime-guard';
import { foodhubTimeZone } from '@/lib/foodhub/time';

export const dynamic = 'force-dynamic';

// "Garde tablette éteinte": per-kitchen settings (OFF by default) and what it has paused right now.
export const GET = withPerm('view', async (_req, _ctx, actor) => {
  try {
    const [catalog, configs, state] = await Promise.all([getCatalog(), getGuardConfigs({ strict: true }), getGuardState({ strict: true })]);
    const locs = catalog.locations.filter((l) => l.active && inScope(actor, l.code)).map((l) => l.code);
    return ok({
      guard: Object.fromEntries(locs.map((c) => [c, configs[c] ?? { ...DEFAULT_GUARD }])),
      state: Object.fromEntries(Object.entries(state).filter(([c]) => locs.includes(c)).map(([code, episode]) => {
        const { storeIds, attemptedIds, pendingIds, pausedAt, extendedAt, untilMs, blocked, failed, unconfirmed, resume, holds } = episode;
        return [code, { storeIds, attemptedIds, pendingIds, pausedAt, extendedAt, untilMs, blocked, failed, unconfirmed,
          ...(!resume && holds && { heldReopenCount: Object.values(holds).filter((hold) => hold.action === 'resume').length }),
          ...(resume && { resume: { retryCount: resume.retryIds.length, heldCount: resume.heldIds.length, nextAt: resume.nextAt } }),
        }];
      })),
      timeZone: foodhubTimeZone(),
    });
  } catch {
    return fail('Could not load the tablet guard settings.', 503, { errorFr: 'Impossible de charger les réglages de la garde tablette.' });
  }
});

// { locationCode, config: { enabled, graceMin 3–30, pauseMin 15–120, channels } }
export const PUT = withPerm('stores:map', async (req, _ctx, actor) => {
  const b = await readJson(req);
  const loc = String(b.locationCode || '');
  if (!loc) return fail('locationCode is required', 400, { errorFr: 'Choisissez une cuisine' });
  if (!inScope(actor, loc)) return fail('Not one of your locations.', 403, { errorFr: 'Ce n’est pas une de vos cuisines.' });
  try {
    if (!(await getCatalog()).locations.some((l) => l.code === loc)) return fail('Unknown location', 400, { errorFr: 'Cuisine inconnue' });
    return ok({ locationCode: loc, guard: await saveGuardConfig(loc, b.config, actor) });
  } catch (e) {
    if (e instanceof BilingualError) return fail(e.message, 400, { errorFr: e.messageFr });
    return fail('Could not confirm that the tablet guard settings were saved. Try again.', 503, {
      errorFr: 'Impossible de confirmer l’enregistrement des réglages de la garde tablette. Réessayez.',
    });
  }
});
