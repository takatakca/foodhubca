import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync } from 'fflate';
import { withPerm } from '@/lib/foodhub/auth';
import filenames from '@/deploy/screens/windows/locator-files.json';
import { fail } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';

export const GET = withPerm('stores:map', async () => {
  try {
    const root = path.join(process.cwd(), 'deploy/screens/windows');
    const files = await Promise.all(filenames.map(async name => [name, await readFile(path.join(root, name))] as const));
    const archive = zipSync(Object.fromEntries(files));
    return new Response(Uint8Array.from(archive), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="FoodHub-Find-Screens.zip"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return fail('L’outil Windows est temporairement indisponible. / The Windows tool is temporarily unavailable.', 503);
  }
});
