import type { T } from '@/lib/i18n';
import type { ReconCase } from '@/lib/foodhub/recon/engine';

/** Source identifiers as printed on the platform statement, separate from the assigned Food Hub location. */
export type StatementCaseEvidence = Pick<ReconCase, 'ref' | 'statementLineId' | 'alternateRef' | 'storeRef' | 'storeUuid'>;

function Detail({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-xs text-ink-3">{label}</dt><dd className="break-all font-mono text-xs text-ink">{value}</dd></div>;
}

export function StatementOrder({ entry, t }: { entry: StatementCaseEvidence; t: T }) {
  return <dl className="space-y-1">
    <Detail label={t('Référence de commande du relevé', 'Order reference on statement')} value={entry.ref} />
    {entry.alternateRef && entry.alternateRef !== entry.ref &&
      <Detail label={t('Autre référence de commande', 'Other order reference')} value={entry.alternateRef} />}
  </dl>;
}

export function StatementStore({ entry, t }: { entry: StatementCaseEvidence; t: T }) {
  return <dl className="space-y-1">
    {entry.storeRef && entry.storeRef.toLowerCase() !== entry.storeUuid?.toLowerCase() &&
      <Detail label={t('Magasin du relevé', 'Store on statement')} value={entry.storeRef} />}
    {entry.storeUuid && <Detail label={t('UUID du magasin sur le relevé', 'Store UUID on statement')} value={entry.storeUuid} />}
    {!entry.storeRef && !entry.storeUuid && <div>
      <dt className="text-xs text-ink-3">{t('Magasin du relevé', 'Store on statement')}</dt>
      <dd>{entry.statementLineId ? t('Non indiqué', 'Not provided') : t('Ligne d’origine non identifiée', 'Original statement entry unidentified')}</dd>
    </div>}
  </dl>;
}
