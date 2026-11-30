import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { zipSync } from 'fflate';
import { withPerm } from '@/lib/foodhub/auth';
import { fail } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';

export const GET = withPerm('stores:map', async () => {
  try {
    const root = path.join(process.cwd(), 'deploy/screens/windows');
    const [launcher, locator, common] = await Promise.all([
      readFile(path.join(root, 'Find-Screens.cmd')),
      readFile(path.join(root, 'Find-Screens.ps1')),
      readFile(path.join(root, 'Screens-Common.ps1')),
    ]);
    const archive = zipSync({ 'Find-Screens.cmd': launcher, 'Find-Screens.ps1': locator, 'Screens-Common.ps1': common });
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
