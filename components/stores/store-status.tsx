'use client';

import { Badge, StatusDot, type Tone } from '@/components/ui/badge';
import { statusDetailText } from './status-detail';
import { useI18n } from '@/lib/i18n/client';
import type { T } from '@/lib/i18n';
import type { PlatformState } from '@/lib/foodhub/types';
import type { StoreStatusEvidence, StoreStatusReport } from '@/lib/foodhub/store-availability/status-evidence';

const TONE: Record<PlatformState, Tone> = { online: 'go', paused: 'wait', closed: 'neutral', deactivated: 'stop', unknown: 'neutral' };

export function storeStatusText(t: T, state: PlatformState, plural = false) {
  const labels: Record<PlatformState, [string, string]> = {
    online: ['En ligne', 'Online'],
    paused: ['En pause', 'Paused'],
    closed: [plural ? 'Fermés sur la plateforme' : 'Fermé sur la plateforme', 'Closed on platform'],
    deactivated: [plural ? 'Désactivés' : 'Désactivé', 'Deactivated'],
    unknown: ['Statut à vérifier', 'Status unverified'],
  };
  return t(...labels[state]);
}

export function savedStoreStatusText(t: T, state: NonNullable<StoreStatusEvidence['savedState']>) {
  return t('État enregistré', 'Saved state') + ' · ' + (state === 'closed' ? t('Fermé', 'Closed') : storeStatusText(t, state));
}

export function StoreStatusCapture({ report, timeZone }: { report: StoreStatusReport; timeZone?: string }) {
  const { t, loc } = useI18n();
  const stamp = new Date(report.at).toLocaleString(loc, { dateStyle: 'short', timeStyle: 'short', ...(timeZone ? { timeZone } : {}) });
  const source = report.source === 'sync' ? t('lecture fournisseur', 'provider read') : t('avis fournisseur', 'provider notice');
  return <span className="block text-small text-ink-3">{t('Dernier relevé', 'Last reported')} · {source} · <time dateTime={report.at}>{stamp}</time></span>;
}

export function StoreStatus({ status, dot = false, details = false }: { status: StoreStatusEvidence; dot?: boolean; details?: boolean }) {
  const { t } = useI18n();
  const description = details ? statusDetailText(t, status.detail) : null;
  return (
    <span className="min-w-0">
      {dot ? <span className="flex items-center gap-1.5 font-semibold"><StatusDot tone={TONE[status.state]} />{storeStatusText(t, status.state)}</span>
        : <Badge tone={TONE[status.state]}>{storeStatusText(t, status.state)}</Badge>}
      {status.report ? <StoreStatusCapture report={status.report} /> : status.savedState && (
        <span className="block text-small text-ink-3">{savedStoreStatusText(t, status.savedState)}</span>
      )}
      {details && status.readError && <span className="block text-small text-ink-3">{t('Lecture fournisseur impossible', 'Provider read failed')}</span>}
      {description && <span className="block text-small text-ink-3">{description}</span>}
    </span>
  );
}
