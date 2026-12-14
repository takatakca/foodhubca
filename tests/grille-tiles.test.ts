import { describe, expect, it } from 'vitest';
import { countTiles, filterTiles, knownTiles, tilesFromApi } from '../lib/ui/grille-tiles';

describe('knownTiles (repli écrans confirmés 2026-12-14)', () => {
  it('2 DoorDash, 2 Uber, 2 Skip — seuls les écrans relais existants', () => {
    const c = countTiles(knownTiles());
    expect(c.byPlatform).toEqual({ ubereats: 2, doordash: 2, skip: 2, other: 0 });
    expect(c.online).toBe(0); // jamais « en ligne » sans heartbeat vivant
  });
  it('ids exacts s01/s02/s09/s10/s15/s16; viewUrl relais', () => {
    const tiles = knownTiles();
    expect(new Set(tiles.map((t) => t.id)).size).toBe(tiles.length);
    expect(tiles.map((t) => t.id)).toEqual(['s01', 's02', 's09', 's10', 's15', 's16']);
    for (const t of tiles) expect(t.viewUrl).toBe(`https://ecrans.on2go.ca/${t.id}/`);
    expect(filterTiles(tiles, 'skip', true)).toHaveLength(2);
    expect(filterTiles(tiles, 'all', true)).toHaveLength(6);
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
