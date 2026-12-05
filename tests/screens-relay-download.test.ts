import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/foodhub/screens/windows-locator/route';
import { GET as accountsDownload } from '../app/api/foodhub/screens/windows-accounts/route';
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

  it('offers only a published Windows accounts application from the official repository', async () => {
    const name = 'FoodHub-Comptes-Windows.zip';
    const tag = 'windows-comptes-v1.0.0';
    const href = `https://github.com/takatakca/foodhubca/releases/download/${tag}/${name}`;
    const release = { tag_name: tag, draft: false, prerelease: false, assets: [{ name, browser_download_url: href }] };
    const remote = vi.spyOn(globalThis, 'fetch');
    const endpoint = url.replace('windows-locator', 'windows-accounts');
    const headers = { Authorization: 'Basic ' + Buffer.from('locator-manager:' + password).toString('base64') };
    const request = () => accountsDownload(new Request(endpoint, { headers }), {});
    try {
      expect((await accountsDownload(new Request(endpoint), {})).status).toBe(401);
      expect(remote).not.toHaveBeenCalled();
      for (const other of [{ ...release, draft: true }, { ...release, prerelease: true },
        { ...release, assets: [{ name, browser_download_url: 'https://example.invalid/other.zip' }] }]) {
        remote.mockResolvedValueOnce(Response.json(other));
        expect((await (await request()).json()).url).toBeNull();
      }
      remote.mockResolvedValueOnce(new Response(null, { status: 404 }));
      expect((await (await request()).json()).url).toBeNull();
      remote.mockResolvedValueOnce(new Response(null, { status: 502 }));
      expect((await request()).status).toBe(503);
      remote.mockResolvedValueOnce(Response.json(release));
      expect((await (await request()).json()).url).toBe(href);
    } finally { remote.mockRestore(); }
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
