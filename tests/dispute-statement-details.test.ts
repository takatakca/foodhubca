import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatementOrder, StatementStore, type StatementCaseEvidence } from '@/app/(console)/money/disputes/statement-details';
import { translator } from '@/lib/i18n';

describe.each(['fr', 'en'] as const)('source statement evidence in disputes (%s)', (lang) => {
  const t = translator(lang);
  const render = (entry: StatementCaseEvidence) =>
    renderToStaticMarkup(createElement(StatementOrder, { entry, t })) + renderToStaticMarkup(createElement(StatementStore, { entry, t }));

  it('distinguishes two entries sharing a short reference using only the evidence for that entry', () => {
    for (const [store, other] of [['North', 'South'], ['South', 'North']]) {
      const html = render({ ref: 'SAME1', alternateRef: 'order-' + store, storeRef: 'shop-' + store, storeUuid: 'uuid-' + store, statementLineId: 'entry-' + store });
      for (const value of ['SAME1', 'order-' + store, 'shop-' + store, 'uuid-' + store, t('Magasin du relevé', 'Store on statement')]) expect(html).toContain(value);
      expect(html).not.toContain(other);
    }
  });

  it('distinguishes a legacy case with no source entry from a present entry with no store', () => {
    expect(render({ ref: 'SAME1' })).toContain(t('Ligne d’origine non identifiée', 'Original statement entry unidentified'));
    const identified = render({ ref: 'SAME1', statementLineId: 'entry-1' });
    expect(identified).toContain(t('Non indiqué', 'Not provided'));
    expect(identified).not.toContain(t('Ligne d’origine non identifiée', 'Original statement entry unidentified'));
  });

  it('shows a duplicated merchant identifier or order reference once', () => {
    const html = render({ ref: 'ORDER1', alternateRef: 'ORDER1', storeRef: 'UUID-A', storeUuid: 'uuid-a' });
    expect(html.match(/uuid-a/gi)).toHaveLength(1);
    expect(html.match(/ORDER1/g)).toHaveLength(1);
    expect(html).toContain(t('UUID du magasin sur le relevé', 'Store UUID on statement'));
  });
});
