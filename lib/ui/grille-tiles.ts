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
  bindingRevision?: string;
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
  known: 'État connu 2026-12-12 — à confirmer en direct',
  blocked: 'Bloqué côté app Skip',
};

const RELAY_BASE = 'https://ecrans.on2go.ca';

/** Tuiles de repli : comptes rapportés, numérotation alignée sur fh_screens.py
 *  (DoorDash dès s01, Uber dès s09, Skip dès s15 — lots de setup du 2026-12-12). */
export function knownTiles(): GrilleTile[] {
  const tiles: GrilleTile[] = [];
  const push = (n: number, platform: GrillePlatform, status: GrilleStatus) => {
    const id = `s${String(n).padStart(2, '0')}`;
    tiles.push({
      id,
      name: `${PLATFORM_LABEL[platform]} ${id.toUpperCase()}`,
      platform,
      locationCode: '',
      viewUrl: `${RELAY_BASE}/${id}/`,
      status,
      knownOnly: true,
    });
  };
  // DoorDash : 9 + 9 activations rapportées.
  for (let i = 0; i < 18; i++) push(1 + i, 'doordash', 'known');
  // Uber Eats : 8 ouverts rapportés (lot setup dès s09 dans fh_screens.py ; au-delà
  // de s18 la numérotation continue, le setup réel tranchera).
  // 3 comptes magasin fournis par Matt 2026-12-12, connexions en cours côté parent :
  // tuiles nommées, jamais « en ligne » sans preuve.
  const uberStores = ['Bolon Café NDG', 'Mythos & Go Saint-Léonard', 'Po Poulet Somerled'];
  for (let i = 0; i < 8; i++) {
    push(19 + i, 'ubereats', 'known');
    if (uberStores[i]) tiles[tiles.length - 1].name = `Uber Eats — ${uberStores[i]}`;
  }
  // Skip : bloqué côté app — tuiles visibles mais marquées bloquées, jamais « en ligne ».
  for (let i = 0; i < 2; i++) push(27 + i, 'skip', 'blocked');
  return tiles;
}

interface ApiScreen {
  id?: unknown; name?: unknown; platform?: unknown; locationCode?: unknown;
  viewUrl?: unknown; status?: unknown; bindingRevision?: unknown;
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
      bindingRevision: typeof raw.bindingRevision === 'string' ? raw.bindingRevision : undefined,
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


/**
 * Validate the public screen inventory before using it as an authoritative snapshot.
 * An explicit { screens: [] } is a valid empty inventory; a missing/malformed list
 * must be treated as a failed read so it cannot silently look like "zero screens".
 */
export function liveTilesFromApi(payload: unknown): GrilleTile[] {
  const screens = (payload as { screens?: unknown } | null)?.screens;
  if (!Array.isArray(screens)) throw new Error('Invalid screen inventory response');
  const tiles = tilesFromApi(payload);
  if (tiles.length !== screens.length) throw new Error('Screen inventory contains invalid entries');
  return tiles;
}
