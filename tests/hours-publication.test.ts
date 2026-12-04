import { describe, expect, it } from 'vitest';
import type { ChannelResult } from '@/lib/foodhub/types';
import { hoursPublishNotice } from '@/lib/ui/hours-publication';

const fr = (text: string) => text;
const en = (_fr: string, text: string) => text;
const rows = (brand: string, ...statuses: ChannelResult['status'][]) => ({
  brand,
  results: statuses.map((status) => ({ channel: 'skip', brandName: brand, result: { status, ok: ['done', 'queued', 'skipped'].includes(status), message: status } })),
});

describe('hours publication notices', () => {
  it('warns when protected stores were skipped even though the route returns ok', () => {
    const attempts = [rows('Alpha', 'skipped')];
    expect(hoursPublishNotice(fr, attempts, 1)).toMatchObject({ kind: 'warn', title: 'Publication incomplète', body: expect.stringContaining('1 magasin sans envoi') });
    expect(hoursPublishNotice(en, attempts, 1)).toMatchObject({ kind: 'warn', title: 'Publication incomplete', body: expect.stringContaining('1 store skipped') });
  });

  it('calls accepted queued results pending in both languages', () => {
    const attempts = [rows('Alpha', 'queued', 'queued')];
    expect(hoursPublishNotice(fr, attempts, 1)).toEqual({ kind: 'warn', title: 'Publication en attente de confirmation', body: '2 magasins en attente de confirmation' });
    expect(hoursPublishNotice(en, attempts, 1)).toEqual({ kind: 'warn', title: 'Publication awaiting confirmation', body: '2 stores awaiting confirmation' });
  });

  it('reports success for all confirmed stores across brands', () => {
    const attempts = [rows('Alpha', 'done', 'done'), rows('Beta', 'done')];
    expect(hoursPublishNotice(fr, attempts, 2)).toEqual({ kind: 'success', title: 'Publication confirmée pour 2 marques', body: '3 magasins confirmés' });
    expect(hoursPublishNotice(en, attempts, 2)).toEqual({ kind: 'success', title: 'Publication confirmed for 2 brands', body: '3 stores confirmed' });
  });

  it('preserves every category, including partial success and a brand without a store result', () => {
    const attempts = [rows('Alpha', 'done', 'queued', 'skipped', 'blocked'), rows('Beta', 'error', 'done'), rows('Gamma')];
    const notice = hoursPublishNotice(en, attempts, 3);
    expect(notice).toMatchObject({ kind: 'warn', title: 'Publication incomplete' });
    expect(notice.body.split('\n')[0]).toBe('2 stores confirmed · 1 store awaiting confirmation · 1 store skipped · 1 store blocked · 1 store with an error · 1 brand with no store result');
    expect(notice.body).toContain('Gamma');
  });

  it('distinguishes a rejected request from an empty result', () => {
    const notice = hoursPublishNotice(fr, [{ brand: 'Alpha', error: 'Invalid hours' }, rows('Beta')], 2);
    expect(notice).toMatchObject({ kind: 'error', title: 'Publication incomplète' });
    expect(notice.body).toContain('1 marque sans résultat · 1 marque en erreur');
    expect(notice.body).toContain('Alpha — Invalid hours');
  });

  it('keeps confirmed store results and reports that cancellation stopped the remaining brands', () => {
    const attempts = [rows('Alpha', 'done')];
    expect(hoursPublishNotice(en, attempts, 3)).toEqual({ kind: 'warn', title: 'Publication stopped', body: '1 store confirmed · 2 brands left unprocessed' });
  });
});
