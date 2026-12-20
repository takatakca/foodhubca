import { execFileSync } from 'node:child_process';
import { it } from 'vitest';

// The relay starts its timer at import. Keep its fake clock, browser adapter and hub in a fresh process.
it('guards the first and subsequent responses across six synthetic web relay slots', () => {
  execFileSync(process.execPath, ['tests/fixtures/screen-agent-recovery.mjs'], {
    env: {}, timeout: 10000, stdio: ['ignore', 'pipe', 'inherit'],
  });
}, 12000);
