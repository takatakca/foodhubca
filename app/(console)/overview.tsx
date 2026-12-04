'use client';

// The selected restaurants' service at a glance. Each section keeps its data tied to the active scope and
// distinguishes recorded order activity, locally configured links and observed technical status.
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Activity, ArrowRight, BellRing, CalendarDays, ChartNoAxesCombined, ChefHat, ChevronDown, ChevronRight, CircleCheck, Flame, MapPin, Receipt, RotateCw, Store, Timer, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { Badge, PlatformMark, StatusDot, type Tone } from '@/components/ui/badge';
import { Banner, Card, CardHeader, EmptyState, Skeleton } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { CompareLine, HBars, LineLegend, VIZ } from '@/components/charts/charts';
import { usePulse, useRefreshOn, useScopeHref } from '@/components/live/pulse';
import { ServicesStrip, type ServiceRow } from '@/components/live/services-strip';
import { PLATFORM_ORDER } from '@/components/live/brand-list';
import { ExpansionTiles } from '@/components/expansion/overview-tiles';
import { GettingStarted } from '@/components/home/getting-started';
import { BrandMark } from '@/components/ui/brand-mark';
import { brandsText, storesText, useScopeLabel } from '@/components/shell/scope-switcher';
import { plurals } from '@/components/live/words';
import { shortLoc, useViewer } from '@/components/shell/viewer';
import type { CommandCenter, MatrixCell } from '@/lib/foodhub/command';
import type { OnboardingStep } from '@/lib/foodhub/onboarding';
import { brandRows, channelName, countStores, scopedAlerts, scopeHref, type BrandRow } from '@/lib/foodhub/scope';
import type { Incident } from '@/lib/foodhub/watch/types';
import { api, money, moneyShort } from '@/lib/ui/api';
import { useFinanceRead } from '@/lib/ui/use-finance-read';
import { useI18n } from '@/lib/i18n/client';
import { cn } from '@/lib/ui/cn';

const CELL: Record<string, string> = { online: 'bg-go', closed: 'bg-ink-4', paused: 'bg-wait', deactivated: 'bg-stop', unknown: 'bg-line-2', not_synced: 'bg-info/60', missing: 'border-2 border-dashed border-line-2 bg-transparent' };
const QUEUE_TONE: Record<string, Tone> = { new: 'brand', accepted: 'wait', ready: 'go', dispatched: 'info' };
/** The server names orders from a store nobody linked "Unmapped store"; on screen it is said in plain words. */
const UNMAPPED = 'Unmapped store';

export function Overview({ steps }: { steps?: OnboardingStep[] | null }) {
  const { t, loc } = useI18n();
  const { viewer, locations, full, can } = useViewer();
  const { pulse, site, setSite, scope, brands, channels } = usePulse();
  const href = useScopeHref();
  const label = useScopeLabel();
  const [details, setDetails] = useState(false);
  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (scope.length) q.set('locations', scope.join(','));
    if (brands.length) q.set('brands', brands.join(','));
    if (channels.length) q.set('channels', channels.join(','));
    return q.toString();
  }, [scope, brands, channels]);
  const read = useCallback(() => api<CommandCenter>(`/api/foodhub/command${query ? `?${query}` : ''}`), [query]);
  // Results are keyed during render: a new platform cannot show the previous platform's numbers,
  // even before effects run, and late requests from that platform cannot replace the current response.
  const { data: cc, err, load } = useFinanceRead(query, read);
  const failed = Boolean(err);
  useEffect(() => { const i = setInterval(load, 20_000); return () => clearInterval(i); }, [load]);
  useRefreshOn(load);
  const sig = pulse ? `${pulse.orders.today}|${pulse.orders.cancelled}|${pulse.stores.online}|${pulse.orders.open}` : '';
  useEffect(() => { if (sig) load(); }, [sig, load]);

  const k = cc?.kpis;
  const narrowed = Boolean(cc?.brandScoped || cc?.channelScoped);
  const sales = k ? (narrowed ? k.deliverySales : k.combinedSales) : null;
  const vs = k && k.yesterdaySameTime ? Math.round(((k.deliverySales - k.yesterdaySameTime) / k.yesterdaySameTime) * 1000) / 10 : null;
  const target = site.kitchen ? cc?.kitchen.find((x) => x.locationCode === site.kitchen) : null;
  const rows = useMemo(() => (cc ? brandRows(cc.matrix, cc.byBrandLocation, site, locations.map((l) => l.code)) : []), [cc, site, locations]);
  const hours = (cc?.byHour ?? []).filter((h) => h.hour >= 6 || h.sales || h.yesterday).map((h) => ({ label: `${String(h.hour).padStart(2, '0')}h`, cur: h.sales, prev: h.yesterday }));
  const salesLabel = site.channel ? t(`Ventes (${channelName(site.channel)})`, `Sales (${channelName(site.channel)})`) : cc?.brandScoped ? t('Ventes (livraison)', 'Sales (delivery)') : t('Ventes', 'Sales');
  const brandLabel = (b: string) => (b === UNMAPPED ? t('Magasin non relié', 'Unlinked store') : b);

  return (
    <div className="space-y-5 sm:space-y-6">
      <ServiceHeader cc={cc} failed={failed} firstName={viewer.name.trim().split(/\s+/)[0]} />

      {failed && <Banner tone="stop" action={<Button variant="outline" size="sm" icon={<RotateCw className="size-4" />} onClick={() => void load()}>{t('Réessayer', 'Retry')}</Button>}>
        {t('Les données du service sont indisponibles. Food Hub réessaie toutes les 20 secondes.', 'Service data is unavailable. Food Hub retries every 20 seconds.')}
      </Banner>}

      <GettingStarted steps={steps} />

      <section aria-label={t('Chiffres du service', 'Service figures')} className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Kpi icon={<Wallet />} label={salesLabel} value={sales === null ? null : moneyShort(sales, loc)} exact={sales === null ? undefined : money(sales, loc)} href={href('/orders?view=history')} failed={failed}
          note={<>
            {vs !== null && <span className={cn('inline-flex flex-wrap items-center gap-1 font-semibold', vs >= 0 ? 'text-go-2' : 'text-stop-2')}>{vs >= 0 ? <TrendingUp className="size-4" aria-hidden /> : <TrendingDown className="size-4" aria-hidden />}{vs > 0 ? '+' : ''}{vs}% {t('en livraison vs hier', 'delivery vs yesterday')}</span>}
            {k && !narrowed && k.inStore > 0 && <span className="block">{t(`dont ${money(k.inStore, loc)} en salle (Clover)`, `incl. ${money(k.inStore, loc)} in store (Clover)`)}</span>}
          </>} />
        <Kpi icon={<Receipt />} label={t('Commandes', 'Orders')} value={k ? String(k.deliveryOrders) : null} href={href('/orders')} failed={failed}
          note={k ? (k.deliveryOrders ? t(`panier moyen ${money(k.avgTicket, loc)}`, `avg. order ${money(k.avgTicket, loc)}`) : t('aucune pour l’instant', 'none yet')) : null} />
        <Kpi icon={<Timer />} label={t('Préparation', 'Prep time')} value={k ? (k.avgPrepMin === null ? '—' : k.avgPrepMin < 1 ? '< 1 min' : `${k.avgPrepMin} min`) : null} href={href('/orders')} failed={failed}
          note={k ? (target ? t(`objectif ${target.minutes} min${target.isBusy ? ' en pointe' : ''}`, `${target.minutes} min target${target.isBusy ? ' during rush' : ''}`) : t('de l’acceptation à « Prête »', 'from acceptance to ready')) : null}
          tone={k && target && k.avgPrepMin !== null && k.avgPrepMin > target.minutes ? 'wait' : undefined} />
        <Kpi icon={<Store />} label={t('Magasins reliés', 'Mapped stores')} value={k ? String(k.storesMapped) : null} href={href('/stores/list')} failed={failed}
          note={k ? t('dans la sélection', 'in this selection') : null} />
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <ToDo />
        <LiveOrders cc={cc} failed={failed} />
      </div>

      <div className={cn('grid items-start gap-4', !site.channel && 'xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]')}>
        {locations.length === 0 ? (
          <Card><EmptyState icon={<MapPin />} title={t('Aucune succursale disponible', 'No locations available')} action={can('admin') ? <ButtonLink href={href('/settings/business')} variant="primary" size="lg">{t('Ajouter une succursale', 'Add a location')}</ButtonLink> : undefined} /></Card>
        ) : site.brand ? <BrandPlatforms cc={cc} brand={site.brand} failed={failed} />
          : site.kitchen ? <KitchenBrands rows={rows} title={label.title} loading={!cc} failed={failed} onOpen={(row) => setSite({ kitchen: row.locationCode, brand: row.brandName })} />
            : <Kitchens cc={cc} failed={failed} onOpen={(code) => setSite({ kitchen: code, brand: null })} />}
        {!site.channel && <PlatformActivity cc={cc} failed={failed} />}
      </div>

      {/* Expansion: own delivery, AI phone, grocery, alcohol — only the features that are on. */}
      <ExpansionTiles />

      <div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setDetails(!details)} aria-expanded={details} aria-controls={details ? 'service-figures-detail' : undefined}
            className="text-body flex min-h-11 items-center gap-2 rounded-md border border-line bg-surface px-4 font-semibold text-ink-2 shadow-card hover:border-line-2 hover:text-ink">
            <ChartNoAxesCombined className="size-4 text-brand" aria-hidden />{details ? t('Moins de chiffres', 'Fewer numbers') : t('Voir plus de chiffres', 'More numbers')}
            <ChevronDown aria-hidden className={cn('size-4 motion-safe:transition-transform', details && 'rotate-180')} />
          </button>
          {can('analytics:view') && <Link href={href('/insights')} className="text-small inline-flex min-h-11 items-center gap-2 rounded-md px-2 font-semibold text-brand hover:bg-brand-soft">{t('Ventes et tendances', 'Sales & trends')}<ArrowRight className="size-4" aria-hidden /></Link>}
        </div>
        {details && (
          <div id="service-figures-detail" className="mt-5 space-y-5">
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
              <Card padding="md">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-heading text-ink">{t('Ventes par heure', 'Sales by hour')}</h2><LineLegend items={[{ label: t('Aujourd’hui', 'Today'), color: VIZ.series }, { label: t('Hier', 'Yesterday'), color: VIZ.compare, dash: true }]} /></div>
                {failed ? <ReadStatus failed /> : cc && hours.every((h) => !h.cur && !h.prev) ? <div className="text-body flex h-52 items-center justify-center text-ink-3">{t('Pas encore de ventes aujourd’hui ni hier.', 'No sales yet today or yesterday.')}</div> : hours.length > 1 ? <CompareLine points={hours} curLabel={t('Aujourd’hui', 'Today')} prevLabel={t('Hier', 'Yesterday')} format={(n) => money(n, loc)} axisFormat={(n) => `${Math.round(n)} $`} height={220} /> : <Skeleton className="h-52" />}
              </Card>
              <Card padding="md">
                <h2 className="text-heading mb-3 text-ink">{site.brand ? t('Par plateforme', 'By platform') : t('Meilleures marques', 'Top brands')}</h2>
                {!cc ? <ReadStatus failed={failed} /> : site.brand
                  ? <HBars rows={cc.channels.filter((c) => c.orders).map((c) => ({ label: channelName(c.channel), value: c.sales, detail: `${c.orders} ${t('commandes', 'orders')}` }))} format={(n) => money(n, loc)} empty={t('Pas encore de ventes aujourd’hui.', 'No sales yet today.')} />
                  : <HBars rows={cc.byBrand.slice(0, 8).map((b) => ({ label: brandLabel(b.brandName), value: b.sales, detail: `${b.orders} ${t('commandes', 'orders')}` }))} format={(n) => money(n, loc)} empty={t('Pas encore de ventes aujourd’hui.', 'No sales yet today.')} />}
              </Card>
            </div>
            {full && <Connections />}
            {full && !site.brand && cc && <StoreHealth cc={cc} />}
            {full && can('admin') && cc && !cc.dashboardProtected && <p className="text-small text-ink-3"><Wallet className="mr-1 inline size-4" aria-hidden />{t('Astuce : définissez DASHBOARD_PASSWORD (connexion de secours) avant la mise en ligne.', 'Tip: set DASHBOARD_PASSWORD (recovery sign-in) before going live.')}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function ServiceHeader({ cc, failed, firstName }: { cc: CommandCenter | null; failed: boolean; firstName: string }) {
  const { t, loc } = useI18n();
  const { can, full } = useViewer();
  const { pulse, site } = usePulse();
  const label = useScopeLabel();
  const stamp = cc ? new Date(cc.generatedAt) : null;
  const date = stamp?.toLocaleDateString(loc, { timeZone: cc?.timezone, weekday: 'long', month: 'long', day: 'numeric' });
  const time = stamp?.toLocaleTimeString(loc, { timeZone: cc?.timezone, hour: 'numeric', minute: '2-digit' });
  const mode = cc?.liveEnabled ?? pulse?.live;
  return (
    <header className="relative isolate overflow-hidden rounded-xl border border-[#224579] bg-[#0b1830] text-white shadow-pop sm:rounded-2xl">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,#214f99,transparent_65%),linear-gradient(120deg,#0b1830_20%,#101f3c_70%,#123871)]" />
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-2/3 opacity-25 [background-image:radial-gradient(#7abfff_1px,transparent_1px)] [background-size:19px_19px] [mask-image:linear-gradient(to_right,transparent,#000)]" />
      <div className="relative grid gap-5 px-5 py-6 sm:px-8 sm:py-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div className="min-w-0">
          {date && <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#b1d3fb] first-letter:uppercase"><CalendarDays className="size-4 shrink-0" aria-hidden /><span className="capitalize">{date}</span></div>}
          <h1 className="text-[clamp(2.1rem,4vw,3.25rem)] leading-[1.07] font-extrabold tracking-tight">{t('Aujourd’hui', 'Today')}</h1>
          <p className="mt-2 text-sm font-medium text-[#dbeaff] sm:text-base">{firstName ? t(`Bonjour, ${firstName}.`, `Hello, ${firstName}.`) : null} {label.words}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 lg:justify-end">
          <div className="flex min-h-11 min-w-0 flex-col justify-center gap-1 text-xs font-medium text-[#b1d3fb]">
            {mode !== undefined && (mode || full) && <span className="flex items-center gap-2 font-semibold text-[#e8f2ff]"><span aria-hidden className={cn('size-2 rounded-full', mode ? 'bg-[#70e9bd]' : 'bg-[#f6c966]')} />{mode ? t('Envois aux plateformes activés', 'Platform updates enabled') : t('Envois aux plateformes désactivés', 'Platform updates disabled')}</span>}
            <span>{failed ? t('Lecture indisponible', 'Data unavailable') : time && cc ? <>{t('Dernière lecture', 'Last read')} <time dateTime={cc.generatedAt}>{time}</time></> : t('Lecture du service…', 'Loading service data…')}</span>
          </div>
          {can('orders:act') && <Link href={scopeHref('/kitchen', { kitchen: site.kitchen, brand: null })} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg bg-[#e9f4ff] px-3.5 text-sm font-bold text-[#12305b] shadow-sm transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a9d5ff] sm:px-4"><ChefHat className="size-4" aria-hidden />{t('Ouvrir l’écran cuisine', 'Open kitchen screen')}<ArrowRight className="size-4" aria-hidden /></Link>}
        </div>
      </div>
    </header>
  );
}

function ReadStatus({ failed }: { failed: boolean }) {
  const { t } = useI18n();
  if (failed) return <p className="px-5 py-5 text-sm text-ink-3">{t('Lecture indisponible.', 'Data unavailable.')}</p>;
  return <div className="space-y-2 p-5" role="status"><span className="sr-only">{t('Chargement…', 'Loading…')}</span><Skeleton className="h-9" /><Skeleton className="h-9" /></div>;
}

function NoBrandHere() {
  const { t } = useI18n();
  const href = useScopeHref();
  return <EmptyState icon={<Store className="size-6" />} title={t('Aucune marque n’est encore branchée ici.', 'No brand connected here yet.')} action={<ButtonLink href={href('/stores/list')} variant="outline" size="lg">{t('Voir les magasins', 'See the stores')}</ButtonLink>} />;
}

/**
 * One big number, the same card as every stat (20 px padding, 13 px label, 28 px value). `tone` colours the value only,
 * never the border. Amounts are short ("1,2 k$") so they fit a phone card; a long one wraps rather than spilling.
 * `exact`: the full amount (cents) when the number is rounded, for the tooltip and screen readers.
 */
function Kpi({ icon, label, value, exact, note, href, tone, failed }: { icon: ReactNode; label: string; value: string | null; exact?: string; note?: ReactNode; href: string; tone?: 'wait'; failed: boolean }) {
  const { t } = useI18n();
  const body = (
    <div className="h-full min-w-0 rounded-xl border border-line bg-surface p-3.5 shadow-card transition-colors hover:border-brand/45 sm:p-5" aria-busy={value === null && !failed || undefined}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&>svg]:size-4" aria-hidden>{icon}</span>
        <ArrowRight className="size-4 shrink-0 text-ink-4 transition-transform group-hover:translate-x-0.5 group-hover:text-brand" aria-hidden />
      </div>
      <div className="mt-2 text-small font-semibold text-ink-3 sm:mt-3">{label}</div>
      {value === null && !failed ? <Skeleton className="mt-2 h-8 w-2/3" />
        : <div title={exact} className={cn('num mt-1 min-w-0 text-[clamp(1.375rem,3vw,2rem)] leading-tight font-extrabold tracking-tight [overflow-wrap:anywhere]', tone === 'wait' ? 'text-wait-2' : 'text-ink')}>{value ?? '—'}{exact && exact !== value && <span className="sr-only"> ({exact})</span>}</div>}
      <div className="mt-1 min-h-5 text-small text-ink-3">{failed ? t('Indisponible', 'Unavailable') : note}</div>
    </div>
  );
  return <Link href={href} className="group block min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">{body}</Link>;
}

/** "À faire": the alerts of the scope (brand and platform filtered loosely: an alert for the whole location stays). */
function ToDo() {
  const { t, lang } = useI18n();
  const { viewer } = useViewer();
  const { site, pulse } = usePulse();
  const href = useScopeHref();
  const label = useScopeLabel();
  const query = new URLSearchParams({ status: 'open,acknowledged', days: '3', ...(site.kitchen ? { locations: site.kitchen } : {}) }).toString();
  const read = useCallback(() => api<{ incidents: Incident[] }>(`/api/foodhub/incidents?${query}`), [query]);
  const { data, err, load } = useFinanceRead(query, read);
  const alertCount = pulse ? `${pulse.incidents.open}|${pulse.incidents.critical}` : '';
  useEffect(() => { if (alertCount) void load(); }, [alertCount, load]);
  useEffect(() => { const id = setInterval(load, 30_000); return () => clearInterval(id); }, [load]);
  useRefreshOn(load);
  const list = data ? scopedAlerts(data.incidents, site) : null;
  const filtered = Boolean((site.kitchen && !viewer.device) || site.brand || site.channel);
  const critical = list?.some((i) => i.severity === 'critical' && i.status === 'open');
  return (
    <Card className="min-w-0 overflow-hidden rounded-xl">
      <CardHeader title={<span className="flex items-center gap-2">{t('À faire', 'To do')}{list && list.length > 0 && <Badge tone={critical ? 'stop' : 'neutral'}>{list.length}</Badge>}</span>}
        subtitle={filtered ? t(`Filtré : ${label.words}`, `Filtered: ${label.words}`) : undefined}
        icon={<BellRing />} right={<Link href={href('/alerts')} className="text-small flex min-h-11 items-center gap-1 rounded-md px-2 font-semibold text-brand hover:bg-brand-soft">{t('Toutes les alertes', 'All alerts')}<ArrowRight className="size-4" aria-hidden /></Link>} />
      <div className="divide-y divide-line border-t border-line">
        {(list ?? []).slice(0, 5).map((i) => (
          <Link key={i.id} href={href(i.orderId ? `/orders?open=${i.orderId}` : `/alerts?i=${i.id}`)} className="group flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand">
            <StatusDot tone={i.severity === 'critical' ? 'stop' : i.severity === 'warning' ? 'wait' : 'info'} />
            <span className="min-w-0 flex-1">
              <span className="block text-body font-semibold break-words text-ink">{lang === 'fr' ? i.title : i.titleEn}</span>
              <span className="block text-small text-ink-3">{i.status === 'acknowledged' ? t('Prise en charge', 'Acknowledged') : i.severity === 'critical' ? t('Priorité élevée', 'High priority') : i.severity === 'warning' ? t('À vérifier', 'Needs review') : t('Information', 'Information')}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-ink-4 group-hover:text-brand" aria-hidden />
          </Link>
        ))}
        {list && list.length === 0 && <div className="flex items-center gap-3 px-5 py-8 text-body text-ink-3"><CircleCheck className="size-5 shrink-0 text-go" aria-hidden />{t('Aucune alerte active dans cette sélection.', 'No active alerts in this selection.')}</div>}
        {err ? <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-body text-ink-3">{t('Les alertes sont indisponibles.', 'Alerts are unavailable.')}<Button variant="outline" size="sm" onClick={() => void load()}>{t('Réessayer', 'Retry')}</Button></div> : !list && <ReadStatus failed={false} />}
      </div>
    </Card>
  );
}

function minutesAgo(iso: string, now: number) {
  return Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
}

/** What is cooking right now in the scope (6 at most); the full board is one tap away. */
function LiveOrders({ cc, failed }: { cc: CommandCenter | null; failed: boolean }) {
  const { t, loc } = useI18n();
  const { locName } = useViewer();
  const { site } = usePulse();
  const href = useScopeHref();
  const queue = (cc?.queue ?? []).filter((o) => !o.waitingScheduled);
  const scheduled = (cc?.queue ?? []).length - queue.length;
  const now = cc ? Date.parse(cc.generatedAt) : 0;
  const qWords = plurals(queue.length, ['commande'], ['order']);
  const sWords = plurals(scheduled, ['commande planifiée', 'commandes planifiées'], ['scheduled order', 'scheduled orders']);
  const summary = [queue.length ? t(...qWords) : null, scheduled ? t(...sWords) : null].filter(Boolean).join(' · ');
  const preview = queue.length + scheduled === 40;
  const status = (s: string) => ({ new: t('Nouvelle', 'New'), accepted: t('En préparation', 'Preparing'), ready: t('Prête', 'Ready'), dispatched: t('Partie', 'Picked up') } as Record<string, string>)[s] ?? s;
  return (
    <Card className="min-w-0 overflow-hidden rounded-xl">
      <CardHeader title={t('En cours', 'In progress')} icon={<ChefHat />}
        subtitle={summary && (preview ? t(`Dans l’aperçu, ${summary}`, `In the preview, ${summary}`) : summary)}
        right={<Link href={href('/orders')} className="text-small flex min-h-11 items-center gap-1 rounded-md px-2 font-semibold text-brand hover:bg-brand-soft">{t('Toutes les commandes', 'All orders')}<ArrowRight className="size-4" aria-hidden /></Link>} />
      <div className="divide-y divide-line border-t border-line">
        {queue.slice(0, 6).map((o) => (
          <Link key={o.id} href={href(`/orders?open=${o.id}`)} className="flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand">
            <PlatformMark channel={o.channel} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span className="text-body font-extrabold text-ink">#{o.displayId}</span><Badge tone={QUEUE_TONE[o.status] ?? 'neutral'}>{status(o.status)}</Badge></span>
              <span className="block text-small text-ink-3">{[channelName(o.channel), site.brand ? null : o.brandName, site.kitchen ? null : o.locationCode ? shortLoc(locName(o.locationCode)) : null].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="text-right">
              <span className="num text-body block font-bold text-ink">{money(o.total, loc)}</span>
              <span className="num text-small block text-ink-3">{t(`il y a ${minutesAgo(o.createdAt, now)} min`, `${minutesAgo(o.createdAt, now)} min ago`)}</span>
            </span>
          </Link>
        ))}
        {cc && queue.length === 0 && <div className="flex items-center gap-3 px-5 py-8 text-body text-ink-3"><ChefHat className="size-5 shrink-0 text-brand" aria-hidden />{t('Aucune commande en cours dans cette sélection.', 'No orders in progress in this selection.')}</div>}
        {!cc && <ReadStatus failed={failed} />}
        {queue.length > 6 && <p className="px-5 py-2 text-small text-ink-3">{t('Les 6 premières commandes de la file.', 'The first 6 orders in the queue.')}</p>}
      </div>
    </Card>
  );
}

/** Retail locations in the selected workspace. One tap opens the location's brands. */
function Kitchens({ cc, failed, onOpen }: { cc: CommandCenter | null; failed: boolean; onOpen: (code: string) => void }) {
  const { t, loc } = useI18n();
  const { locations } = useViewer();
  const { pulse, site } = usePulse();
  const platforms = PLATFORM_ORDER.filter((ch) => !site.channel || ch === site.channel);
  return (
    <Card className="min-w-0 overflow-hidden rounded-xl">
      <CardHeader title={t('Vos succursales', 'Your locations')} subtitle={t('Marques reliées, tablettes jumelées et activité enregistrée.', 'Mapped brands, enrolled tablets and recorded activity.')} icon={<MapPin />} />
      <div className="divide-y divide-line border-t border-line">
        {!cc && <ReadStatus failed={failed} />}
        {cc && locations.map((l) => {
          const rows = cc.matrix.filter((r) => r.locationCode === l.code);
          const mapped = rows.filter((r) => platforms.some((ch) => r.cells[ch]?.storeIds.length)).length;
          const stats = cc.byLocation.find((x) => x.locationCode === l.code);
          const busy = cc.kitchen.find((x) => x.locationCode === l.code)?.isBusy;
          const tabs = pulse?.devices.list.filter((d) => d.locationCode === l.code) ?? [];
          const tabletCount = tabs.length ? t(`${tabs.length} tablette${tabs.length > 1 ? 's' : ''} jumelée${tabs.length > 1 ? 's' : ''}`, `${tabs.length} enrolled tablet${tabs.length === 1 ? '' : 's'}`) : null;
          return (
            <button key={l.code} type="button" onClick={() => onOpen(l.code)} className="group flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:gap-4 sm:px-5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand" aria-hidden><Store className="size-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2"><span className="text-body font-bold text-ink">{shortLoc(l.name)}</span>{busy && <Badge tone="wait" icon={<Flame className="size-3" />}>{t('En pointe', 'Rush mode')}</Badge>}</span>
                <span className="block text-small text-ink-3">{[mapped ? brandsText(t, mapped) : t('Aucune marque reliée', 'No mapped brands'), tabletCount].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="w-24 text-right sm:w-28">
                <span className="num text-body block font-extrabold text-ink">{money((stats?.sales ?? 0) + (stats?.inStore ?? 0), loc)}</span>
                <span className="text-small block text-ink-3">{(() => { const w = plurals(stats?.orders ?? 0, ['commande'], ['order']); return t(w[0], w[1]); })()}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-ink-4 group-hover:text-ink-2" aria-hidden />
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function KitchenBrands({ rows, title, loading, failed, onOpen }: { rows: BrandRow[]; title: string; loading: boolean; failed: boolean; onOpen: (row: BrandRow) => void }) {
  const { t, loc } = useI18n();
  return (
    <Card className="min-w-0 overflow-hidden rounded-xl">
      <CardHeader title={t(`Les marques de ${title}`, `${title} brands`)} icon={<Store />} />
      <div className="divide-y divide-line border-t border-line">
        {loading && <ReadStatus failed={failed} />}
        {!loading && !rows.length && <NoBrandHere />}
        {rows.map((row) => (
          <button key={`${row.locationCode}|${row.brandName}`} type="button" onClick={() => onOpen(row)} className="group flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand sm:px-5">
            <BrandMark name={row.brandName} />
            <span className="min-w-0 flex-1 font-bold text-ink">{row.brandName}</span>
            <span className="shrink-0 text-right">
              <span className="num block font-bold text-ink">{money(row.sales, loc)}</span>
              <span className="block text-small text-ink-3">{t(...plurals(row.orders, ['commande'], ['order']))}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-ink-4 group-hover:text-brand" aria-hidden />
          </button>
        ))}
      </div>
    </Card>
  );
}

/** A stored store mapping, a historical screenshot and an absent link are different states. */
function storeMapping(cell: MatrixCell | undefined, t: ReturnType<typeof useI18n>['t']) {
  if (cell?.source === 'screenshot') return t('Historique à vérifier', 'Historical record to verify');
  return cell?.storeIds.length ? t('Magasin relié', 'Store mapped') : t('Magasin à relier', 'Store to map');
}

function BrandPlatforms({ cc, brand, failed }: { cc: CommandCenter | null; brand: string; failed: boolean }) {
  const { t } = useI18n();
  const { locName } = useViewer();
  const { site } = usePulse();
  const href = useScopeHref();
  const rows = (cc?.matrix ?? []).filter((r) => r.brandName === brand);
  const platforms = PLATFORM_ORDER.filter((ch) => !site.channel || ch === site.channel);
  return (
    <Card className="min-w-0 overflow-hidden rounded-xl">
      <CardHeader title={<span className="flex items-center gap-2.5"><BrandMark name={brand} size="sm" />{site.channel ? t(`${brand} sur ${channelName(site.channel)}`, `${brand} on ${channelName(site.channel)}`) : t(`${brand} sur les plateformes`, `${brand} on the platforms`)}</span>}
        right={<Link href={href('/stores')} className="text-small flex min-h-11 items-center gap-1 rounded-md px-2 font-semibold text-brand hover:bg-brand-soft">{t('États et heures', 'Status and hours')}<ArrowRight className="size-4" aria-hidden /></Link>} />
      <div className="border-t border-line">
        {!cc && <ReadStatus failed={failed} />}
        {cc && rows.length === 0 && <NoBrandHere />}
        {rows.map((r) => (
          <div key={r.locationCode} className="border-b border-line last:border-b-0">
            {rows.length > 1 && <div className="eyebrow bg-raised px-5 py-2 text-ink-3">{shortLoc(locName(r.locationCode))}</div>}
            <div className={cn('grid grid-cols-1 gap-px bg-line', platforms.length > 1 && 'sm:grid-cols-2')}>
              {platforms.map((ch) => {
                const c = r.cells[ch];
                return (
                  <div key={ch} className="flex min-w-0 items-center gap-3 bg-surface px-5 py-3.5">
                    <PlatformMark channel={ch} size="sm" />
                    <span className="min-w-0">
                      <span className="text-body block font-bold text-ink">{channelName(ch)}</span>
                      <span className="text-small block text-ink-3">{storeMapping(c, t)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Order activity and saved mappings. A successful order is never inferred from connector configuration. */
function PlatformActivity({ cc, failed }: { cc: CommandCenter | null; failed: boolean }) {
  const { t, loc } = useI18n();
  const { stores } = useViewer();
  const { site, setSite } = usePulse();
  const rows = (cc?.channels ?? []).filter((c) => c.storesMapped || c.orders);
  const inStore = cc?.kpis.inStore ?? 0;
  return (
    <Card className="min-w-0 overflow-hidden rounded-xl" data-help="home.platforms">
      <CardHeader title={t('Par plateforme', 'By platform')} subtitle={t('Commandes enregistrées et magasins reliés.', 'Recorded orders and mapped stores.')} icon={<Activity />} />
      <div className="divide-y divide-line border-t border-line">
        {!cc && <ReadStatus failed={failed} />}
        {cc && !rows.length && !inStore && <p className="px-5 py-8 text-body text-ink-3">{t('Aucune activité ni liaison de plateforme dans cette sélection.', 'No platform activity or mappings in this selection.')}</p>}
        {rows.map((c) => {
          const pickable = countStores({ stores }, { kitchen: site.kitchen, brand: site.brand, channel: c.channel }) > 0;
          const body = <>
            <PlatformMark channel={c.channel} size="md" />
            <span className="min-w-0 flex-1"><span className="block font-bold text-ink">{channelName(c.channel)}</span><span className="block text-small text-ink-3">{c.storesMapped ? storesText(t, c.storesMapped) : t('Magasin à relier', 'Store to map')}</span></span>
            <span className="shrink-0 text-right"><span className="num block font-bold text-ink">{money(c.sales, loc)}</span><span className="block text-small text-ink-3">{t(...plurals(c.orders, ['commande'], ['order']))}</span></span>
          </>;
          const rowClass = 'flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left sm:px-5';
          return pickable ? <button key={c.channel} type="button" onClick={() => setSite({ channel: c.channel })} className={cn(rowClass, 'group hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand')}>{body}<ChevronRight className="size-4 shrink-0 text-ink-4 group-hover:text-brand" aria-hidden /></button>
            : <div key={c.channel} className={rowClass}>{body}<span className="size-4 shrink-0" aria-hidden /></div>;
        })}
        {inStore > 0 && <div className="flex min-h-16 items-center gap-3 px-4 py-3 sm:px-5"><PlatformMark channel="clover" size="md" /><span className="min-w-0 flex-1 font-bold text-ink">{t('En salle (Clover)', 'In store (Clover)')}</span><span className="num pr-7 text-right font-bold text-ink">{money(inStore, loc)}</span></div>}
      </div>
    </Card>
  );
}

type CheckStatus = 'ok' | 'warn' | 'down';
type Health = {
  status: 'ok' | 'degraded' | 'down'; at: string;
  checks: Record<string, { status: CheckStatus; detail: string; detailFr: string; at?: string | null }>;
  platforms: Array<{ channel: string; label: string; mode: 'direct' | 'via_clover' | 'inbound' | 'not_connected'; live: boolean; stores: number; lastOrderAt: string | null }>;
  /** E-mail, SMS, AI, screens relay, Too Good To Go mailbox (lib/foodhub/connections.ts); never part of the status. */
  services?: ServiceRow[];
};
const TONE: Record<CheckStatus, 'go' | 'wait' | 'stop'> = { ok: 'go', warn: 'wait', down: 'stop' };

/** "Is everything connected right now?" — the same answer an outside monitor gets from /api/health, with details. */
function Connections() {
  const { t, lang, loc } = useI18n();
  const [h, setH] = useState<Health | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await fetch('/api/health', { cache: 'no-store', signal: controller.signal });
        const report = await response.json() as Health;
        if (!report?.checks || !Array.isArray(report.platforms)) throw new Error('Health report unavailable');
        if (!controller.signal.aborted) { setH(report); setFailed(false); }
      } catch {
        if (!controller.signal.aborted) { setH(null); setFailed(true); }
      }
    };
    void load();
    const i = setInterval(load, 30_000);
    return () => { controller.abort(); clearInterval(i); };
  }, []);
  // Ages are measured against the report's own time (refreshed every 30 s), so rendering stays pure.
  const ago = (iso: string | null | undefined) => {
    if (!iso) return t('jamais', 'never');
    const m = Math.round((Date.parse(h?.at ?? iso) - Date.parse(iso)) / 60_000);
    return m < 1 ? t('à l’instant', 'just now') : m < 60 ? t(`il y a ${m} min`, `${m} min ago`) : m < 48 * 60 ? t(`il y a ${Math.round(m / 60)} h`, `${Math.round(m / 60)} h ago`) : new Date(iso).toLocaleDateString(loc, { day: 'numeric', month: 'short' });
  };
  const NAMES: Record<string, [string, string]> = { database: ['Base de données', 'Database'], sync: ['Synchro', 'Sync'], watchtower: ['Watchtower', 'Watchtower'], recovery: ['Reprise des commandes', 'Order recovery'], inbox: ['Webhooks', 'Webhooks'], clover: ['Clover', 'Clover'], console: ['Écrans et connexion', 'Screens & sign-in'] };
  const mode = (p: Health['platforms'][number]): [string, 'go' | 'wait' | 'stop' | 'info'] => p.mode === 'via_clover' ? [t('import Clover configuré', 'Clover import configured'), 'info']
    : p.mode === 'not_connected' ? [t('à brancher', 'to connect'), 'stop'] : p.mode === 'inbound' ? [t('réception configurée', 'inbound configured'), 'info'] : p.live ? [t('envois activés', 'outbound enabled'), 'go'] : [t('envois désactivés', 'outbound disabled'), 'wait'];
  const overall: [string, 'go' | 'wait' | 'stop'] = failed ? [t('Diagnostics indisponibles', 'Diagnostics unavailable'), 'wait']
    : !h ? [t('Vérification…', 'Checking…'), 'wait']
      : h.status === 'ok' ? [t('Contrôles techniques réussis', 'Technical checks passed'), 'go']
        : h.status === 'degraded' ? [t('À surveiller', 'Needs a look'), 'wait'] : [t('Incident technique', 'Technical incident'), 'stop'];
  return (
    <Card className="rounded-xl">
      <CardHeader title={t('Connexions et synchro', 'Connections & sync')} icon={<Activity className="size-5" />}
        subtitle={t('Plateformes, Clover, réception des commandes, surveillance, courriel, SMS et IA — mis à jour toutes les 30 s.', 'Platforms, Clover, order intake, supervision, e-mail, SMS and AI — refreshed every 30 s.')}
        right={<span className="text-small flex items-center gap-2 font-semibold"><StatusDot tone={overall[1]} pulse={overall[1] === 'stop'} />{overall[0]}</span>} />
      {/* min-w-0: the long check texts truncate instead of widening their column and squeezing the platform tiles. */}
      {failed ? <div className="border-t border-line"><ReadStatus failed /></div> : <div className="grid grid-cols-1 gap-0 border-t border-line lg:grid-cols-[1.25fr_1fr]">
        <div className="grid min-w-0 auto-rows-fr grid-cols-2 gap-px bg-line sm:grid-cols-4 lg:border-r lg:border-line">
          {(h?.platforms ?? []).map((p) => {
            const [m, tone] = mode(p);
            return (
              <div key={p.channel} className="bg-surface px-4 py-3">
                <div className="flex items-center gap-2"><PlatformMark channel={p.channel} size="sm" /><span className="text-body truncate font-bold">{p.label}</span></div>
                <div className="text-small mt-1.5 flex items-center gap-1.5 font-semibold"><StatusDot tone={tone === 'info' ? 'info' : tone} />{m}</div>
                <div className="text-small mt-0.5 text-ink-3">{(() => { const w = plurals(p.stores, ['magasin'], ['store']); return t(w[0], w[1]); })()} · {t('dernière commande', 'last order')} {ago(p.lastOrderAt)}</div>
              </div>
            );
          })}
          {!h && <div className="col-span-full bg-surface p-4"><Skeleton className="h-14" /></div>}
        </div>
        <ul className="min-w-0 divide-y divide-line border-t border-line lg:border-t-0">
          {Object.entries(h?.checks ?? {}).map(([k, c]) => (
            <li key={k} className="flex items-start gap-2.5 px-4 py-2" title={lang === 'fr' ? c.detailFr : c.detail}>
              <StatusDot tone={TONE[c.status]} pulse={c.status === 'down'} className="mt-1" />
              <span className="text-small w-36 shrink-0 font-semibold">{t(...(NAMES[k] ?? [k, k]))}</span>
              <span className="text-small min-w-0 flex-1 truncate text-ink-3">{lang === 'fr' ? c.detailFr : c.detail}</span>
            </li>
          ))}
          {!h && <li className="p-4"><Skeleton className="h-24" /></li>}
        </ul>
      </div>}
      <ServicesStrip services={h?.services ?? []} />
    </Card>
  );
}

const CH = ['uber_eats', 'doordash', 'skip', 'tgtg'] as const;

function StoreHealth({ cc }: { cc: CommandCenter | null }) {
  const { t } = useI18n();
  const { locName } = useViewer();
  const [onlyIssues, setOnlyIssues] = useState(false);
  const matrix = cc?.matrix ?? [];
  const locs = [...new Set((cc?.byLocation ?? []).map((l) => l.locationCode))];
  const brands = [...new Set(matrix.map((r) => r.brandName))].filter((b) => !onlyIssues || matrix.some((r) => r.brandName === b && r.issues > 0));
  const issues = matrix.filter((r) => r.issues > 0).length;
  const stateLabel = (s: string) => ({ online: t('en ligne', 'online'), closed: t('fermé (heures)', 'closed (hours)'), paused: t('en pause', 'paused'), deactivated: t('désactivé', 'deactivated'), missing: t('pas branché', 'not connected'), not_synced: t('pas encore lu', 'not read yet'), unknown: t('inconnu', 'unknown') } as Record<string, string>)[s] ?? s;
  return (
    <Card>
      <CardHeader title={t('Santé des magasins', 'Store health')} icon={<Store className="size-5" />}
        subtitle={t('Chaque marque, chaque succursale : Uber Eats · DoorDash · Skip (obligatoires) · TGTG.', 'Every brand, every location: Uber Eats · DoorDash · Skip (required) · TGTG.')}
        right={<>
          <div className="text-small hidden flex-wrap gap-3 text-ink-3 md:flex">{[['online', t('en ligne', 'online')], ['closed', t('fermé', 'closed')], ['paused', t('pause', 'paused')], ['deactivated', t('désactivé', 'deactivated')], ['missing', t('manquant', 'missing')]].map(([k, l]) => <span key={k} className="flex items-center gap-1.5"><span className={cn('size-3 rounded-[4px]', CELL[k])} />{l}</span>)}</div>
          <button type="button" onClick={() => setOnlyIssues(!onlyIssues)} aria-pressed={onlyIssues} className={cn('text-small h-11 rounded-full border px-3 font-semibold sm:h-9', onlyIssues ? 'border-ink bg-ink text-canvas' : 'border-line-2 text-ink-2')}>{t(`À corriger (${issues})`, `To fix (${issues})`)}</button>
        </>} />
      <div className="scrollbar-thin overflow-x-auto border-t border-line">
        <table className="text-body w-full">
          <thead><tr><th scope="col" className="text-small h-11 bg-raised px-5 text-left font-semibold text-ink-3">{t('Marque', 'Brand')}</th>{locs.map((l) => <th key={l} scope="col" className="text-small h-11 bg-raised px-3 text-left font-semibold text-ink-3">{shortLoc(locName(l))}</th>)}</tr></thead>
          <tbody>
            {brands.map((b) => (
              <tr key={b} className="border-t border-line hover:bg-raised/60">
                <td className="px-5 py-2.5 font-semibold whitespace-nowrap">{b}</td>
                {locs.map((l) => {
                  const r = matrix.find((x) => x.brandName === b && x.locationCode === l);
                  return (
                    <td key={l} className="px-3 py-2.5">
                      {r ? <div className="flex items-center gap-1">{CH.map((c) => <span key={c} title={`${c} · ${stateLabel(r.cells[c].state)}${r.cells[c].detail ? ` · ${r.cells[c].detail}` : ''}${r.cells[c].source === 'screenshot' ? ` · ${t('selon vos captures', 'from your screenshots')}` : ''}`} className={cn('size-4 rounded-[5px]', CELL[r.cells[c].state] ?? CELL.unknown, r.cells[c].source === 'screenshot' && 'opacity-55')} />)}{r.issues > 0 && <span className="text-micro ml-1 font-bold text-stop-2">{r.issues}</span>}</div> : <span className="text-ink-4">·</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!cc && <div className="p-5"><Skeleton className="h-40" /></div>}
        {cc && <div className="text-small border-t border-line px-5 py-2.5 text-ink-3">{t('Ordre des carrés : Uber Eats · DoorDash · Skip · TGTG. Pâle = selon vos captures d’écran, pas encore vérifié en direct.', 'Square order: Uber Eats · DoorDash · Skip · TGTG. Faded = from your screenshots, not verified live yet.')} <Link href="/stores" className="font-semibold text-ink underline-offset-4 hover:underline">{t('Gérer les magasins', 'Manage stores')} →</Link></div>}
      </div>
    </Card>
  );
}
