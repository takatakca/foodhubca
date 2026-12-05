'use client';

// "All the brands of a kitchen in one list, one tap opens one brand": the console's brand list (home and Restaurants).
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Badge, PlatformMark, platformOf } from '@/components/ui/badge';
import { StoreStatusCapture, storeStatusText } from '@/components/stores/store-status';
import { BrandMark } from '@/components/ui/brand-mark';
import { shortLoc, useViewer } from '@/components/shell/viewer';
import type { BrandOpenState, BrandRow, CellPresentation } from '@/lib/foodhub/scope';
import { brandVars } from '@/lib/foodhub/brand-kit';
import { money } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { countEn, countFr } from '@/lib/ui/count-label';
import type { T } from '@/lib/i18n';
import { cn } from '@/lib/ui/cn';

export const PLATFORM_ORDER = ['uber_eats', 'doordash', 'skip', 'tgtg'] as const;

const MISSING = { kind: 'missing' } as const;
const DOT: Record<CellPresentation['kind'], string> = {
  reported: 'bg-info', unverified: 'bg-ink-3', archive: 'border border-ink-3 bg-transparent', missing: 'bg-transparent',
};

const MISSING_MARK = 'border border-dashed border-ink-3 bg-surface text-ink-2';

export function openStateText(t: T, s: BrandOpenState) {
  return {
    open: t('Ouvert au dernier relevé', 'Open when last reported'),
    paused: t('En pause au dernier relevé', 'Paused when last reported'),
    closed: t('Fermé au dernier relevé', 'Closed when last reported'),
    deactivated: t('Désactivé au dernier relevé', 'Deactivated when last reported'),
    unverified: storeStatusText(t, 'unknown'),
    archived: t('Archive DoorDash', 'DoorDash archive'),
    not_connected: t('Pas branché', 'Not connected'),
  }[s];
}

function cellText(t: T, cell: CellPresentation) {
  if (cell.kind === 'reported') return `${t('Dernier relevé', 'Last reported')} · ${storeStatusText(t, cell.state)}`;
  if (cell.kind === 'archive') return t('Archive DoorDash · capture d’écran', 'DoorDash archive · screenshot');
  if (cell.kind === 'missing') return openStateText(t, 'not_connected');
  return storeStatusText(t, 'unknown');
}

function lastReport(cell: CellPresentation) {
  return cell.kind === 'reported' ? cell : cell.kind === 'unverified' ? cell.lastReported : undefined;
}

/** A source marker beside the platform mark. Its color describes the evidence, not current availability. */
export function PlatformStateDot({ channel, cell = MISSING }: { channel: string; cell?: CellPresentation }) {
  const { t, loc } = useI18n();
  const last = lastReport(cell);
  const source = last?.report.source === 'sync' ? t('lecture fournisseur', 'provider read') : t('avis fournisseur', 'provider notice');
  const stamp = last && new Date(last.report.at).toLocaleString(loc, { dateStyle: 'short', timeStyle: 'short' });
  const summary = [
    platformOf(channel).label, cellText(t, cell),
    cell.kind === 'unverified' && cell.readError ? t('Lecture fournisseur impossible', 'Provider read failed') : undefined,
    cell.kind === 'unverified' && last ? storeStatusText(t, last.state) : undefined,
    last ? source : undefined, stamp,
  ].filter(Boolean).join(' · ');
  return (
    <span className="inline-flex items-center gap-1" title={summary} aria-label={summary} role="img">
      <PlatformMark channel={channel} size="xs" className={cn(cell.kind === 'missing' && MISSING_MARK, cell.kind === 'archive' && 'grayscale')} />
      <span className={cn('size-1.5 shrink-0 rounded-full', DOT[cell.kind])} aria-hidden />
    </span>
  );
}

export function PlatformCellDetail({ cell = MISSING }: { cell?: CellPresentation }) {
  const { t } = useI18n();
  const last = lastReport(cell);
  return (
    <span className="block min-w-0 text-small text-ink-3">
      <span className="block">{cell.kind === 'reported' ? storeStatusText(t, cell.state) : cellText(t, cell)}</span>
      {cell.kind === 'unverified' && cell.readError && <span className="block">{t('Lecture fournisseur impossible', 'Provider read failed')}</span>}
      {cell.kind === 'unverified' && last && <span className="block">{t('État au dernier relevé', 'State when last reported')} · {storeStatusText(t, last.state)}</span>}
      {last && <StoreStatusCapture report={last.report} />}
    </span>
  );
}

export function BrandListRow({ row, onOpen, showKitchen }: { row: BrandRow; onOpen: () => void; showKitchen?: boolean }) {
  const { t, loc } = useI18n();
  const { locName, brandKit } = useViewer();
  const quiet = (row.state === 'not_connected' || row.state === 'deactivated' || row.state === 'closed' || row.state === 'archived' || row.state === 'unverified') && !row.sales && !row.orders;
  const evidence = Object.values(row.cells);
  const showArchive = row.state !== 'archived' && evidence.some((cell) => cell.kind === 'archive');
  const showUnverified = row.state !== 'unverified' && evidence.some((cell) => cell.kind === 'unverified');
  const reports = Object.entries(row.cells).flatMap(([channel, cell]) => {
    const last = lastReport(cell);
    return last ? [{ channel, ...last }] : [];
  });
  // Brand kit (docs/BRAND_KIT.md): a stripe in the brand's colour on the row's left edge; the mark shows its logo or colour.
  const kit = brandKit(row.brandName);
  return (
    <button type="button" onClick={onOpen} style={brandVars(kit)}
      className={cn('group flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-raised sm:gap-4 sm:px-5', kit?.accent && 'brand-stripe-inset')}>
      <BrandMark name={row.brandName} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-bold text-ink">{row.brandName}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-3">
          <Badge tone={row.state === 'archived' ? 'info' : 'neutral'}>{openStateText(t, row.state)}</Badge>
          {showArchive && <span className="sm:hidden">{openStateText(t, 'archived')}</span>}
          {showUnverified && <span className="sm:hidden">{openStateText(t, 'unverified')}</span>}
          {showKitchen && <span className="truncate">{shortLoc(locName(row.locationCode))}</span>}
          {row.open > 0 && <span className="font-semibold text-brand">{t(`${row.open} en cours`, `${row.open} in progress`)}</span>}
        </span>
        {reports.length > 0 && (
          <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
            {reports.map(({ channel, report }) => <span className="inline-flex min-w-0 flex-wrap gap-x-1 text-small text-ink-3" key={channel}>{platformOf(channel).label} · <StoreStatusCapture report={report} /></span>)}
          </span>
        )}
      </span>
      <span className="hidden items-center gap-2.5 sm:flex" aria-label={t('Plateformes', 'Platforms')}>
        {/* With a platform picked, a row carries that platform only. */}
        {PLATFORM_ORDER.filter((ch) => ch in row.cells || Object.keys(row.cells).length > 1).map((ch) => <PlatformStateDot key={ch} channel={ch} cell={row.cells[ch]} />)}
      </span>
      {/* A brand that is off or not connected and sold nothing shows no "0,00 $ · 0": the column stays for alignment. */}
      <span className="w-24 text-right">
        {quiet ? <span className="sr-only">{t('Aucune vente aujourd’hui', 'No sales today')}</span> : <>
          <span className="num text-body block font-extrabold text-ink">{money(row.sales, loc)}</span>
          <span className="text-small block text-ink-3">{t(countFr(row.orders, 'commande'), countEn(row.orders, 'order'))}</span>
        </>}
      </span>
      <ChevronRight className="size-4 shrink-0 text-ink-4 transition-transform group-hover:translate-x-0.5 group-hover:text-ink-2" />
    </button>
  );
}

export function BrandList({ rows, onOpen, showKitchen, empty }: { rows: BrandRow[]; onOpen: (r: BrandRow) => void; showKitchen?: boolean; empty?: ReactNode }) {
  if (!rows.length) return <>{empty ?? null}</>;
  return <div className="divide-y divide-line">{rows.map((r) => <BrandListRow key={`${r.brandName}|${r.locationCode}`} row={r} showKitchen={showKitchen} onOpen={() => onOpen(r)} />)}</div>;
}

/** The legend under a brand list: what the dots mean. */
export function PlatformLegend() {
  const { t } = useI18n();
  const items: Array<[string, string]> = [[DOT.reported, t('dernier relevé', 'last reported')], [DOT.unverified, t('statut à vérifier', 'status unverified')], [DOT.archive, t('archive DoorDash', 'DoorDash archive')]];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-ink-3">
      {items.map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span className={cn('size-2.5 rounded-full', c)} />{l}</span>)}
      <span className="flex items-center gap-1.5"><PlatformMark channel="uber_eats" size="xs" className={MISSING_MARK} />{openStateText(t, 'not_connected')}</span>
    </div>
  );
}
