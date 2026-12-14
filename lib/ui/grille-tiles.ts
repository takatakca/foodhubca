// Grille tablettes virtuelles — logique pure (aucun secret, aucune donnée inventée).
// Source vivante : GET /api/foodhub/screens (main 52999cb7) — écrans relais s01…sNN,
// viewUrl = https://ecrans.on2go.ca/sNN/, statut par heartbeat agent (20 s).
// Repli quand l'API ou le relais ne répond pas : l'état connu rapporté le 2026-12-12
// (Uber 8 ouverts, DoorDash 9+9 activations, Skip bloqué côté app) — affiché comme
// « état connu », jamais comme état vivant.

export type GrillePlatform = 'ubereats' | 'doordash' | 'skip' | 'other';
export type GrilleStatus = 'online' | 'login_required' | 'error' | 'offline' | 'never' | 'known' | 'blocked';

export interface GrilleTile {
  id: string;
  name: string;
  platform: GrillePlatform;
  locationCode: string;
  viewUrl: string;
  status: GrilleStatus;
  /** true = tuile de repli (état connu du 2026-12-12), pas un écran vivant confirmé. */
  knownOnly: boolean;
}

export const PLATFORM_LABEL: Record<GrillePlatform, string> = {
  ubereats: 'Uber Eats',
  doordash: 'DoorDash',
  skip: 'SkipTheDishes',
  other: 'Autre',
};

export const STATUS_LABEL: Record<GrilleStatus, string> = {
  online: 'En ligne — session active',
  login_required: 'Connexion requise dans l’écran',
  error: 'Erreur relais',
  offline: 'Pas de signal du relais',
  never: 'En attente du serveur relais',
  known: 'Écran relais confirmé 2026-12-14 — connexion à confirmer',
  blocked: 'Bloqué côté app Skip',
};

const RELAY_BASE = 'https://ecrans.on2go.ca';

/** Tuiles de repli : uniquement les écrans relais confirmés en direct le
 *  2026-12-14 (401 passerelle) — DoorDash s01/s02, Uber s09/s10, Skip s15/s16.
 *  Ne jamais inventer les écrans restants : ils répondent 404 tant que le
 *  setup relais ne les a pas créés et connectés. */
export function knownTiles(): GrilleTile[] {
  const tiles: GrilleTile[] = [];
  const push = (n: number, platform: GrillePlatform) => {
    const id = `s${String(n).padStart(2, '0')}`;
    tiles.push({
      id,
      name: `${PLATFORM_LABEL[platform]} ${id.toUpperCase()}`,
      platform,
      locationCode: '',
      viewUrl: `${RELAY_BASE}/${id}/`,
      status: 'known',
      knownOnly: true,
    });
  };
  push(1, 'doordash'); push(2, 'doordash');
  push(9, 'ubereats'); push(10, 'ubereats');
  push(15, 'skip'); push(16, 'skip');
  return tiles;
}

interface ApiScreen {
  id?: unknown; name?: unknown; platform?: unknown; locationCode?: unknown;
  viewUrl?: unknown; status?: unknown;
}

const LIVE_STATUSES: GrilleStatus[] = ['online', 'login_required', 'error', 'offline', 'never'];

/** Normalise la réponse /api/foodhub/screens ; [] si forme inattendue. */
export function tilesFromApi(payload: unknown): GrilleTile[] {
  const screens = (payload as { screens?: unknown })?.screens;
  if (!Array.isArray(screens)) return [];
  const out: GrilleTile[] = [];
  for (const raw of screens as ApiScreen[]) {
    if (!raw || typeof raw.id !== 'string' || typeof raw.viewUrl !== 'string' || !raw.viewUrl) continue;
    const platform = (['ubereats', 'doordash', 'skip'] as const).includes(raw.platform as never)
      ? (raw.platform as GrillePlatform) : 'other';
    const status = LIVE_STATUSES.includes(raw.status as GrilleStatus)
      ? (raw.status as GrilleStatus) : 'never';
    out.push({
      id: raw.id,
      name: typeof raw.name === 'string' && raw.name ? raw.name : raw.id.toUpperCase(),
      platform,
      locationCode: typeof raw.locationCode === 'string' ? raw.locationCode : '',
      viewUrl: raw.viewUrl,
      status,
      knownOnly: false,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

export interface GrilleCounts { total: number; online: number; byPlatform: Record<GrillePlatform, number> }

export function countTiles(tiles: GrilleTile[]): GrilleCounts {
  const byPlatform: Record<GrillePlatform, number> = { ubereats: 0, doordash: 0, skip: 0, other: 0 };
  let online = 0;
  for (const t of tiles) { byPlatform[t.platform]++; if (t.status === 'online') online++; }
  return { total: tiles.length, online, byPlatform };
}

export function filterTiles(tiles: GrilleTile[], platform: GrillePlatform | 'all', onlyActive: boolean): GrilleTile[] {
  return tiles.filter((t) =>
    (platform === 'all' || t.platform === platform) &&
    (!onlyActive || t.status === 'online' || t.status === 'known'));
}
