import { withPerm } from '@/lib/foodhub/auth';
import { fail, ok } from '@/lib/foodhub/http';

export const dynamic = 'force-dynamic';

const repo = 'takatakca/foodhubca';
const tag = 'windows-comptes-v1.0.0';
const archive = 'FoodHub-Comptes-Windows.zip';
const releaseUrl = `https://github.com/${repo}/releases/download/${tag}/${archive}`;

/** Offer the reviewed version paired with this console, once the owner publishes the Windows release. */
export const GET = withPerm('stores:map', async () => {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, {
      headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(4000), next: { revalidate: 300 },
    });
    if (res.status === 404) return ok({ url: null });
    if (!res.ok) throw new Error('Release unavailable');
    const release = await res.json();
    const published = release.tag_name === tag && release.draft === false && release.prerelease === false
      && Array.isArray(release.assets) && release.assets.some((asset: { name?: string; browser_download_url?: string }) =>
        asset?.name === archive && asset.browser_download_url === releaseUrl);
    return ok({ url: published ? releaseUrl : null });
  } catch {
    return fail('Téléchargement indisponible pour le moment. / Download unavailable for now.', 503);
  }
});
