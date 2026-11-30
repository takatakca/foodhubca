import type { T } from '@/lib/i18n';
import type { ResultRow } from '../order-tools/outcome';
import { skipStatusHttpRefused } from './skip-status-request';

export function storeStatusFeedback(t: T, rows: Array<ResultRow & { result: { httpStatus?: number } }>, missed: number, online: boolean) {
  const confirmed = rows.filter((row) => row.result.status === 'done').length;
  const queued = rows.filter((row) => row.result.status === 'queued').length;
  const refused = missed + rows.filter(({ channel, result }) => result.status === 'blocked' || result.status === 'skipped'
    || (channel === 'skip' ? skipStatusHttpRefused(result.httpStatus) : result.status === 'error')).length;
  const uncertain = rows.length + missed - confirmed - queued - refused;
  const result = [
    t(`Confirmés (${confirmed})`, `${confirmed} confirmed`),
    t(`En attente de confirmation (${queued})`, `${queued} waiting for confirmation`),
    t(`Refusés ou non envoyés (${refused})`, `${refused} refused or not sent`),
    ...(uncertain ? [t(`À vérifier (${uncertain})`, `${uncertain} to check`)] : []),
  ].join(' · ');
  const details = rows.filter((row) => row.result.status !== 'done' && row.result.status !== 'queued').map(({ channel, brandName, result }) =>
    `${[channel, brandName].filter(Boolean).join(' · ')}: ${result.message}`);
  if (confirmed && !queued && !refused && !uncertain) return {
    kind: 'success' as const, title: online ? t('Rouvert sur les plateformes', 'Reopened on the platforms') : t('En pause sur les plateformes', 'Paused on the platforms'), detail: result,
  };
  if (queued && !confirmed && !refused && !uncertain) return {
    kind: 'warn' as const, title: online ? t('Réouverture demandée', 'Reopening requested') : t('Pause demandée', 'Pause requested'), detail: [result, ...details].join('\n'),
  };
  return {
    kind: 'warn' as const, title: t('Résultat de la demande de statut', 'Store status request result'), detail: [result, ...details].join('\n'),
  };
}
