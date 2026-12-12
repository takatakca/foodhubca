import { describe, expect, it } from 'vitest';
import { countTiles, filterTiles, knownTiles, tilesFromApi } from '../lib/ui/grille-tiles';

describe('knownTiles (repli état connu 2026-12-12)', () => {
  it('Uber 8, DoorDash 18 (9+9), Skip 2 bloqués', () => {
    const c = countTiles(knownTiles());
    expect(c.byPlatform).toEqual({ ubereats: 8, doordash: 18, skip: 2, other: 0 });
    expect(c.online).toBe(0); // jamais « en ligne » sans heartbeat vivant
  });
  it('Skip est bloqué, pas actif; ids uniques; viewUrl relais', () => {
    const tiles = knownTiles();
    expect(new Set(tiles.map((t) => t.id)).size).toBe(tiles.length);
    for (const t of tiles.filter((x) => x.platform === 'skip')) expect(t.status).toBe('blocked');
    for (const t of tiles) expect(t.viewUrl).toBe(`https://ecrans.on2go.ca/${t.id}/`);
    expect(filterTiles(tiles, 'skip', true)).toHaveLength(0);
    expect(filterTiles(tiles, 'all', true)).toHaveLength(26);
  });
});

describe('tilesFromApi', () => {
  it('normalise, trie, ignore les entrées invalides', () => {
    const tiles = tilesFromApi({ screens: [
      { id: 's10', name: 'Uber Eats 10', platform: 'ubereats', locationCode: 'X', viewUrl: 'https://ecrans.on2go.ca/s10/', status: 'online' },
      { id: 's02', platform: 'doordash', viewUrl: 'https://ecrans.on2go.ca/s02/', status: 'login_required' },
      { id: 's03', platform: 'skip', viewUrl: '', status: 'online' },
      { nope: true },
    ] });
    expect(tiles.map((t) => t.id)).toEqual(['s02', 's10']);
    expect(countTiles(tiles).online).toBe(1);
    expect(tiles[0].knownOnly).toBe(false);
  });
  it('forme inattendue → [] (déclenche le repli)', () => {
    expect(tilesFromApi(null)).toEqual([]);
    expect(tilesFromApi({})).toEqual([]);
    expect(tilesFromApi({ screens: 'x' })).toEqual([]);
  });
});
