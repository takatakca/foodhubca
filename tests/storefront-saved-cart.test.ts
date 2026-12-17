import { describe, expect, it } from 'vitest';
import type { PublicItem } from '../lib/foodhub/storefront/catalog';
import { restoreCart } from '../lib/foodhub/storefront/saved-cart';

const pita: PublicItem = {
  ref: 'pita', name: 'Pita', tags: [], allergens: [], price: 10.06,
  groups: [{ ref: 'size', name: 'Size', min: 1, max: 1, upsell: false, options: [{ ref: 'sm', name: 'Small', price: 0 }] }],
};
const items = new Map([[pita.ref, pita]]);
const line = { key: 'k', ref: 'pita', qty: 2, picks: { size: { sm: 1 } }, notes: 'No onion' };

describe('restoring a browser cart against the current menu', () => {
  it('keeps valid lines and notes', () => {
    expect(restoreCart([line], items)).toEqual({ lines: [line], changed: false });
    expect(restoreCart(null, items)).toEqual({ lines: [], changed: false });
  });

  it('rejects stale and malformed whole lines and reports the change', () => {
    const bad = [null, 2, {}, ...[
      { ref: 'gone' }, { qty: 0 }, { qty: 1.5 }, { qty: 21 }, { notes: {} }, { picks: null },
      { picks: {} }, { picks: { size: { lg: 1 } } }, { picks: { size: { sm: 2 } } },
      { picks: { ...line.picks, removed: { sauce: 1 } } },
    ].map((extra, n) => ({ ...line, key: String(n), ...extra }))];
    expect(restoreCart([...bad, line, line], items)).toEqual({ lines: [line], changed: true });
  });

  it('keeps the first thirty lines without silently replacing the first', () => {
    const many = Array.from({ length: 31 }, (_, i) => ({ ...line, key: String(i) }));
    expect(restoreCart(many, items)).toEqual({ lines: many.slice(0, 30), changed: true });
  });
});
