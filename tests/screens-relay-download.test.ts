import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/foodhub/screens/windows-locator/route';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo } from '../lib/foodhub/repo';

const url = 'http://localhost/api/foodhub/screens/windows-locator';
const password = 'local-locator-test-only';
const filenames = ['Check-Screens.cmd', 'Check-Screens.ps1', 'Find-Screens.cmd', 'Find-Screens.ps1', 'Screens-Common.ps1', 'Status-Screens.ps1'];

function download(username?: string) {
  const headers = username ? { Authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64') } : undefined;
  return GET(new Request(url, { headers }), {});
}

describe('Windows locator download on the tablet wall', () => {
  beforeAll(async () => {
    vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
    const passwordHash = hashPassword(password);
    for (const role of ['manager', 'operator'] as const) {
      await getRepo().saveUser({ username: 'locator-' + role, name: 'Fixture', role, active: true, locations: ['FIXTURE'], passwordHash });
    }
  });
  afterAll(() => vi.unstubAllEnvs());

  it('downloads the complete portable locator and local snapshot kit for an authorized manager', async () => {
    const response = await download('locator-manager');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="FoodHub-Find-Screens.zip"');
    expect(response.headers.get('cache-control')).toContain('no-store');
    const entries = unzipSync(new Uint8Array(await response.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual(filenames);
    for (const name of filenames) {
      expect(Buffer.from(entries[name])).toEqual(await readFile(path.join(__dirname, '../deploy/screens/windows', name)));
    }
  });

  it('requires a session with the screen management permission', async () => {
    expect((await download()).status).toBe(401);
    expect((await download('locator-operator')).status).toBe(403);
  });

  it('returns an actionable error without sending a partial kit or server paths', async () => {
    const missing = vi.spyOn(process, 'cwd').mockReturnValue(path.join(__dirname, 'missing-kit'));
    try {
      const response = await download('locator-manager');
      expect(response.status).toBe(503);
      expect(response.headers.get('content-disposition')).toBeNull();
      expect((await response.json()).error).toMatch(/^L’outil Windows.*The Windows tool/);
    } finally { missing.mockRestore(); }
  });
});
