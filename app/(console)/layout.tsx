import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ConsoleShell } from '@/components/shell/console-shell';
import { ViewerProvider } from '@/components/shell/viewer';
import { getFeatures } from '@/lib/foodhub/expansion/features';
import { anyPageLive, getStorefrontSettings, STOREFRONT_FEATURE } from '@/lib/foodhub/storefront/settings';
import { getViewer, viewerCatalog } from '@/lib/foodhub/viewer';
import { effectiveViewMode, VIEW_COOKIE } from '@/lib/ui/view-mode';

export const dynamic = 'force-dynamic';

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const viewer = await getViewer();
  if (!viewer) redirect('/login');
  const catalog = await viewerCatalog(viewer);
  // Expansion screens (own delivery, phone, retail) appear only once the owner turned them on.
  const features: string[] = Object.values(await getFeatures().catch(() => ({}))).filter((f) => f.on).map((f) => f.key);
  // A live ordering page (/commander/<slug>) sends website orders into the direct-orders pipeline: its board must be
  // reachable even while own delivery and the phone line are off (otherwise those orders show on the kitchen screen only).
  if (await getStorefrontSettings().then(anyPageLive).catch(() => false)) features.push(STOREFRONT_FEATURE);
  // Simple view by default; owners and managers may keep the full view (cookie read here, so no menu flashes).
  const mode = effectiveViewMode((await cookies()).get(VIEW_COOKIE)?.value, viewer);
  return (
    <ViewerProvider viewer={viewer} catalog={catalog} features={features} mode={mode}>
      <ConsoleShell>{children}</ConsoleShell>
    </ViewerProvider>
  );
}
