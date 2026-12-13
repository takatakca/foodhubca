'use client';

// /grille — tablettes virtuelles en tuiles (ordre Matt 2026-12-12).
// Chaque tuile = un écran relais (ecrans.on2go.ca/sNN/) en iframe : clic = travailler
// dedans (mode focus plein cadre). Données vivantes : GET /api/foodhub/screens
// (statut par heartbeat). Si l'API ne répond pas ou ne liste rien, repli explicite
// sur l'état connu du 2026-12-12 (voir lib/ui/grille-tiles.ts) — jamais présenté
// comme vivant. Aucun mot de passe n'est demandé ni gardé ici : la connexion se fait
// dans l'écran relais lui-même, une fois, et la session persiste côté relais.
// Drop-in pour takatakca/foodhubca main : copier app/grille/ + lib/ui/grille-tiles.ts.
// Ne PAS ajouter /grille aux PUBLIC_PATHS de proxy.ts : la grille reste derrière login.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RelayFrame } from '@/components/live/relay-frame';
import { relayView } from '@/lib/ui/relay-view';
import {
  PLATFORM_LABEL, STATUS_LABEL, countTiles, filterTiles, knownTiles, tilesFromApi,
  type GrillePlatform, type GrilleTile,
} from '@/lib/ui/grille-tiles';

const STATUS_COLOR: Record<GrilleTile['status'], string> = {
  online: '#16a34a', login_required: '#d97706', error: '#dc2626', offline: '#6b7280',
  never: '#6b7280', known: '#2563eb', blocked: '#9333ea',
};

function frameKey(t: GrilleTile) {
  return JSON.stringify([t.id, t.platform, t.locationCode, t.bindingRevision, relayView(t.viewUrl).address]);
}

export default function GrillePage() {
  const [tiles, setTiles] = useState<GrilleTile[]>([]);
  const [live, setLive] = useState<boolean | null>(null);
  const [platform, setPlatform] = useState<GrillePlatform | 'all'>('all');
  const [onlyActive, setOnlyActive] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/foodhub/screens', { credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      const fromApi = tilesFromApi(await r.json());
      if (fromApi.length === 0) throw new Error('empty');
      setTiles(fromApi); setLive(true);
    } catch {
      setFocusId(null); setTiles(knownTiles()); setLive(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 20_000); // même cadence que le heartbeat relais
    return () => clearInterval(t);
  }, [load]);

  const counts = useMemo(() => countTiles(tiles), [tiles]);
  const visible = useMemo(() => filterTiles(tiles, platform, onlyActive), [tiles, platform, onlyActive]);
  const focus = tiles.find((t) => t.id === focusId) ?? null;

  if (focus) {
    return (
      <main style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: '#0b1220', color: '#fff' }}>
        <header style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '10px 14px' }}>
          <button onClick={() => setFocusId(null)} style={{ padding: '8px 14px', borderRadius: 10, fontWeight: 700 }}>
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
          {counts.total} tuiles · Uber {counts.byPlatform.ubereats} · DoorDash {counts.byPlatform.doordash} ·
          Skip {counts.byPlatform.skip} · en ligne confirmé : {counts.online}
        </span>
      </header>
      {live === false && (
        <p role="alert" style={{ background: '#7c2d12', borderRadius: 12, padding: '10px 14px' }}>
          Le relais écrans ne répond pas encore (ecrans.on2go.ca) : tuiles = état connu du 2026-12-12
          (Uber 8 ouverts, DoorDash 9+9 activations, Skip bloqué côté app). Dès que le relais tourne,
          cette page passe automatiquement aux écrans vivants et leurs sessions persistantes.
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
          <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
          Actifs seulement
        </label>
        <button onClick={load} style={{ padding: '8px 14px', borderRadius: 999, fontWeight: 700 }}>Rafraîchir</button>
      </div>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
        {visible.map((t) => (
          <article key={t.id} style={{ background: '#111c33', borderRadius: 16, overflow: 'hidden', border: '1px solid #1e3a5f' }}>
            <button disabled={t.knownOnly} onClick={() => setFocusId(t.id)} title={t.knownOnly ? 'État historique' : 'Travailler dans cet écran'}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }}>
              <div style={{ position: 'relative', aspectRatio: '4/3', background: '#020617' }}>
                {live && t.status !== 'never' && t.status !== 'offline' ? (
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
                <div style={{ opacity: 0.75, marginTop: 4 }}>{t.knownOnly ? 'État historique · connexion non vérifiée' : 'Clic = travailler dedans'}</div>
              </div>
            </button>
          </article>
        ))}
      </section>
      {visible.length === 0 && <p>Aucune tuile pour ce filtre.</p>}
    </main>
  );
}
