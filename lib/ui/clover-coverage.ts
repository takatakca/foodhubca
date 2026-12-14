import type { CloverSalesCoverage } from '../foodhub/pos/clover-sales-view';

export function cloverCoverageText(c: CloverSalesCoverage | undefined, locale: string, timeZone: string, t: (fr: string, en: string) => string): string {
  if (!c) return t('Couverture Clover non confirmée.', 'Clover coverage unconfirmed.');
  if (c.state === 'excluded') return '';
  if (c.state === 'unconfigured') return t('Clover non configuré : ventes en salle non incluses.', 'Clover not configured: in-store sales excluded.');
  const status = c.state === 'complete' ? t('Lectures Clover complètes', 'Clover reads complete')
    : c.state === 'stale' ? t('Données Clover anciennes', 'Stale Clover data')
      : c.state === 'unavailable' ? t('Données Clover indisponibles', 'Clover data unavailable')
        : t('Données Clover partielles', 'Partial Clover data');
  const count = c.expected === null
    ? t(`${c.verified} marchand(s) lu(s), couverture inconnue`, `${c.verified} merchant(s) read, coverage unknown`)
    : t(`${c.verified}/${c.expected} marchand(s) lu(s)`, `${c.verified}/${c.expected} merchant(s) read`);
  const at = c.asOf ? new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(new Date(c.asOf)) : null;
  return [status, count, at ? t(`Relevé : ${at}`, `Report: ${at}`) : null].filter(Boolean).join(' · ');
}
