import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('screen entry dialog auth expiry contract', () => {
  it('keeps the entry-options 401 observable instead of reloading first', () => {
    const src = readFileSync('app/(console)/stores/screens/page.tsx', 'utf8');
    expect(src).toContain(
      "api<{ blocked: string | null; stores: EntryStore[] }>(`/api/foodhub/screens/${screen.id}/entry`, { signal: request.signal, reloadOnUnauthorized: false })",
    );
  });
});
