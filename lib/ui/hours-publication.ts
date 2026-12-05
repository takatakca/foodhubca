import { notChangedLines, outcomeOf, type ResultRow } from '@/lib/foodhub/order-tools/outcome';
import { countEn, countFr } from '@/lib/ui/count-label';
import type { T } from '@/lib/i18n';

export type HoursPublishAttempt = { brand: string; results: ResultRow[] } | { brand: string; error: string };

export function hoursPublishNotice(t: T, attempts: HoursPublishAttempt[], brandCount: number): { kind: 'success' | 'warn' | 'error'; title: string; body: string } {
  const outcome = outcomeOf(attempts.flatMap((attempt) => 'results' in attempt ? attempt.results : []));
  const confirmed = outcome.changed.filter((row) => row.result.status === 'done').length;
  const queued = outcome.changed.length - confirmed;
  const skipped = outcome.skipped.length;
  const blocked = outcome.blocked.length;
  const failed = outcome.failed.length;
  const empty = attempts.filter((attempt) => 'results' in attempt && attempt.results.length === 0);
  const errors = attempts.flatMap((attempt) => 'error' in attempt ? [`${attempt.brand} — ${attempt.error}`] : []);
  const unprocessed = brandCount - attempts.length;

  const counts = [
    confirmed && t(countFr(confirmed, 'magasin confirmé', 'magasins confirmés'), countEn(confirmed, 'store confirmed', 'stores confirmed')),
    queued && t(`${countFr(queued, 'magasin')} en attente de confirmation`, `${countEn(queued, 'store')} awaiting confirmation`),
    skipped && t(`${countFr(skipped, 'magasin')} sans envoi`, `${countEn(skipped, 'store')} skipped`),
    blocked && t(countFr(blocked, 'magasin bloqué', 'magasins bloqués'), countEn(blocked, 'store blocked', 'stores blocked')),
    failed && t(`${countFr(failed, 'magasin')} en erreur`, `${countEn(failed, 'store')} with an error`),
    empty.length && t(`${countFr(empty.length, 'marque')} sans résultat`, `${countEn(empty.length, 'brand')} with no store result`),
    errors.length && t(`${countFr(errors.length, 'marque')} en erreur`, `${countEn(errors.length, 'brand')} with a request error`),
    unprocessed && t(countFr(unprocessed, 'marque non traitée', 'marques non traitées'), countEn(unprocessed, 'brand left unprocessed', 'brands left unprocessed')),
  ].filter(Boolean).join(' · ');
  const detail = [...errors, ...empty.map((attempt) => attempt.brand), ...notChangedLines(outcome)].slice(0, 4);
  const body = [counts, ...detail].filter(Boolean).join('\n');
  const hasErrors = blocked > 0 || failed > 0 || errors.length > 0;
  if (unprocessed) return { kind: 'warn', title: t('Publication interrompue', 'Publication stopped'), body };
  if (hasErrors || skipped || empty.length) return { kind: !confirmed && !queued && hasErrors ? 'error' : 'warn', title: t('Publication incomplète', 'Publication incomplete'), body };
  if (queued) return { kind: 'warn', title: t('Publication en attente de confirmation', 'Publication awaiting confirmation'), body };
  return { kind: 'success', title: t(`Publication confirmée pour ${countFr(brandCount, 'marque')}`, `Publication confirmed for ${countEn(brandCount, 'brand')}`), body };
}
