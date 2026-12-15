'use client';

// /grille — tablettes virtuelles en tuiles (ordre Matt 2026-12-12).
// Chaque tuile = un écran relais (ecrans.on2go.ca/sNN/) en iframe : clic = travailler
// dedans (mode focus plein cadre). Seul un relevé frais et autorisé alimente les
// tuiles vivantes. Une erreur conserve le repli historique, explicitement non connecté.
// Aucun mot de passe n'est demandé ni gardé ici : la connexion se fait dans l'écran
// relais lui-même, une fois, et la session persiste côté relais.
// Ne PAS ajouter /grille aux PUBLIC_PATHS de proxy.ts : la grille reste derrière login.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RelayFrame } from '@/components/live/relay-frame';
import { api } from '@/lib/ui/api';
import { initialScreenObservation, observeScreens, type ScreenObservation } from '@/lib/ui/screens-observation';
import { relayView } from '@/lib/ui/relay-view';
import {
  PLATFORM_LABEL, STATUS_LABEL, countTiles, filterTiles, knownTiles, liveTilesFromApi,
  type GrillePlatform, type GrilleTile,
} from '@/lib/ui/grille-tiles';

const STATUS_COLOR: Record<GrilleTile['status'], string> = {
  online: '#16a34a', login_required: '#d97706', error: '#dc2626', offline: '#6b7280',
  never: '#6b7280', known: '#2563eb', blocked: '#9333ea',
};

function frameKey(t: GrilleTile) {
  return JSON.stringify([t.id, t.platform, t.locationCode, t.bindingRevision, relayView(t.viewUrl).address]);
}

type GrilleState = {
  observation: ScreenObservation<GrilleTile[]>;
  lastLiveTiles: GrilleTile[];
  focusId: string | null;
};

export default function GrillePage() {
  const [state, setState] = useState<GrilleState>(() => ({
    observation: initialScreenObservation<GrilleTile[]>(),
    lastLiveTiles: [],
    focusId: null,
  }));
  const [platform, setPlatform] = useState<GrillePlatform | 'all'>('all');
  const [onlyActive, setOnlyActive] = useState(false);
  const readerRef = useRef<ReturnType<typeof observeScreens<GrilleTile[]>> | null>(null);

  const publishObservation = useCallback((next: ScreenObservation<GrilleTile[]>) => {
    setState((current) => {
      if (next.state !== 'current') {
        // Stale, timed-out or unauthorized inventory must never leave a live frame mounted.
        return { observation: next, lastLiveTiles: [], focusId: null };
      }

      // Keep a focused frame only while the same screen-to-kitchen assignment is current.
      let focusId = current.focusId;
      if (focusId) {
        const before = current.lastLiveTiles.find((tile) => tile.id === focusId);
        const after = next.data?.find((tile) => tile.id === focusId);
        if (!before || !after || frameKey(before) !== frameKey(after)) focusId = null;
      }
      return { observation: next, lastLiveTiles: next.data ?? [], focusId };
    });
  }, []);

  useEffect(() => {
    // A new reader belongs to this effect lifetime. It is never reused after dispose()
    // (including React Strict Mode's setup → cleanup → setup development replay).
    const reader = observeScreens<GrilleTile[]>(
      async (signal) => {
        const payload = await api<{ screens?: unknown }>('/api/foodhub/screens', { signal, reloadOnUnauthorized: false });
        // [] is a valid, authorized empty inventory; a malformed response is a failed read.
        return liveTilesFromApi(payload);
      },
      publishObservation,
    );
    readerRef.current = reader;
    void reader.refresh();
    const timer = setInterval(() => { void reader.refresh(); }, 20_000); // same cadence as relay heartbeat
    const onOffline = () => reader.offline();
    const onOnline = () => { void reader.refresh(); };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      reader.dispose();
      if (readerRef.current === reader) readerRef.current = null;
    };
  }, [publishObservation]);

  const chooseFocus = useCallback((id: string | null) => {
    setState((current) => ({ ...current, focusId: id }));
  }, []);

  const { observation, focusId } = state;
  const live = observation.state === 'current';
  const tiles = useMemo(() => live ? (observation.data ?? []) : knownTiles(), [live, observation.data]);
  const counts = useMemo(() => countTiles(tiles), [tiles]);
  const visible = useMemo(() => filterTiles(tiles, platform, live && onlyActive), [tiles, platform, live, onlyActive]);
  const focus = live ? tiles.find((tile) => tile.id === focusId && tile.viewUrl.length > 0) ?? null : null;

  const warning = observation.state === 'forbidden'
    ? 'Accès refusé à l’inventaire des écrans. Les tuiles ci-dessous sont une référence historique, pas des connexions autorisées.'
    : observation.state === 'expired'
      ? 'La session a expiré. Les tuiles ci-dessous sont une référence historique, pas des connexions actuelles.'
      : observation.state === 'stale'
        ? 'La lecture du relais est périmée ou indisponible. Aucun statut d’écran affiché ci-dessous ne doit être considéré comme actuel.'
        : 'Lecture de l’inventaire des écrans en cours. Les tuiles ci-dessous sont une référence historique uniquement.';

  if (focus) {
    return (
      <main style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#0b1220', color: '#fff' }}>
        <header style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px' }}>
          <button onClick={() => chooseFocus(null)} style={{ padding: '8px 14px', borderRadius: 10, fontWeight: 700 }}>
            ← Retour à la grille
          </button>
          <strong>{focus.name}</strong>
          <span>{PLATFORM_LABEL[focus.platform]} · {STATUS_LABEL[focus.status]}</span>
          <a href={focus.viewUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#7dd3fc', marginLeft: 'auto' }}>
            Ouvrir seul ↗
          </a>
        </header>
        <RelayFrame key={frameKey(focus)}
          title={`${PLATFORM_LABEL[focus.platform]} — ${focus.name}`}
          src={focus.viewUrl}
          referrerPolicy="no-referrer"
          allow="clipboard-read; clipboard-write; fullscreen; autoplay"
          style={{ flex: 1, width: '100%', border: 0, background: '#fff' }}
        />
      </main>
    );
  }

  return (
    <main style={{ minHeight: '100dvh', background: '#0b1220', color: '#f8fafc', padding: 16, fontFamily: 'system-ui, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'baseline' }}>
        <h1 style={{ fontSize: 26, margin: 0 }}>Tablettes virtuelles — grille des magasins</h1>
        <span>
          {live
            ? `${counts.total} tuiles · Uber ${counts.byPlatform.ubereats} · DoorDash ${counts.byPlatform.doordash} · Skip ${counts.byPlatform.skip} · en ligne confirmé : ${counts.online}`
            : 'Inventaire courant non confirmé — affichage de référence historique seulement.'}
        </span>
      </header>
      {!live && (
        <p role="alert" style={{ background: '#7c2d12', borderRadius: 12, padding: '10px 14px' }}>
          {warning} Référence du 2026-12-14 : seuls les 6 écrans relais confirmés (s01, s02, s09, s10, s15, s16) sont affichés; les autres restent à créer et connecter. Aucun heartbeat ni état actuel n’est déduit de ces tuiles.
        </p>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '12px 0' }}>
        {(['all', 'ubereats', 'doordash', 'skip'] as const).map((p) => (
          <button key={p} onClick={() => setPlatform(p)} aria-pressed={platform === p}
            style={{ padding: '8px 14px', borderRadius: 999, fontWeight: 700, opacity: platform === p ? 1 : 0.55 }}>
            {p === 'all' ? 'Toutes' : PLATFORM_LABEL[p]}
          </button>
        ))}
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={onlyActive} disabled={!live} onChange={(e) => setOnlyActive(e.target.checked)} />
          Actifs seulement
        </label>
        <button onClick={() => { void readerRef.current?.refresh(); }} style={{ padding: '8px 14px', borderRadius: 999, fontWeight: 700 }}>Rafraîchir</button>
      </div>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
        {visible.map((t) => (
          <article key={t.id} style={{ background: '#111c33', borderRadius: 16, overflow: 'hidden', border: '1px solid #1e3a5f' }}>
            <button disabled={!live || t.knownOnly || !t.viewUrl} onClick={() => chooseFocus(t.id)} title={t.knownOnly || !live ? 'État historique' : !t.viewUrl ? 'Vue masquée — vérification par un responsable' : 'Travailler dans cet écran'}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }}>
              <div style={{ position: 'relative', aspectRatio: '4/3', background: '#020617' }}>
                {live && t.viewUrl && t.status !== 'never' && t.status !== 'offline' ? (
                  <RelayFrame key={frameKey(t)} title={`${PLATFORM_LABEL[t.platform]} — ${t.name}`} src={t.viewUrl} loading="lazy"
                    referrerPolicy="no-referrer" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, pointerEvents: 'none' }} />
                ) : (
                  <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 12, textAlign: 'center' }}>
                    <span>{STATUS_LABEL[t.status]}</span>
                  </div>
                )}
              </div>
              <div style={{ padding: '10px 12px' }}>
                <strong>{t.name}</strong>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4 }}>
                  <span aria-hidden style={{ width: 10, height: 10, borderRadius: 999, background: STATUS_COLOR[t.status], display: 'inline-block' }} />
                  <span>{PLATFORM_LABEL[t.platform]} · {STATUS_LABEL[t.status]}</span>
                </div>
                <div style={{ opacity: 0.75, marginTop: 4 }}>{t.knownOnly ? 'État historique · connexion non vérifiée' : !live ? 'Connexion non confirmée' : !t.viewUrl ? 'Vue masquée · responsable requis' : 'Clic = travailler dedans'}</div>
              </div>
            </button>
          </article>
        ))}
      </section>
      {live && visible.length === 0 && <p>Aucune tuile dans l’inventaire autorisé.</p>}
    </main>
  );
}
