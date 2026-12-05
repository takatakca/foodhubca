import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StoreStatus } from '@/components/stores/store-status';
import { storePauseDeadline, storeStatusEvidence } from '@/lib/foodhub/store-availability/status-evidence';
import { I18nProvider } from '@/lib/i18n/client';
import type { Lang } from '@/lib/i18n';

const now = Date.parse('2026-11-30T14:30:00Z');
const yesterday = '2026-11-29T12:00:00.000Z';
const tomorrow = '2026-12-01T16:00:00.000Z';
const snapshot = { state: 'online', source: 'sync', checkedAt: yesterday };
const storeOf = (platformStatus: unknown, pausedUntil = tomorrow) => ({ online: false, pausedUntil, meta: { platformStatus } });
const evidence = (platformStatus: unknown) => storeStatusEvidence(storeOf(platformStatus), now);
const render = (lang: Lang, status: ReturnType<typeof evidence>, dot = false) => renderToStaticMarkup(
  createElement(I18nProvider, { lang } as ComponentProps<typeof I18nProvider>, createElement(StoreStatus, { status, dot, details: true })),
);

describe('store status evidence', () => {
  it.each([
    undefined, false, ['online'],
    { ...snapshot, source: 'dashboard' },
    { ...snapshot, source: 'unsupported' },
    { ...snapshot, checkedAt: 'November 29, 2026' },
    { ...snapshot, checkedAt: '2026-11-31T14:30:00Z' },
    { ...snapshot, checkedAt: tomorrow },
    { ...snapshot, state: 'other' },
    { ...snapshot, state: 'unknown' },
    { ...snapshot, error: 'Read failed' },
  ])('never counts invalid, unsupported, local or failed snapshots as a provider observation (%j)', (platformStatus) => {
    expect(evidence(platformStatus)).toMatchObject({ state: 'unknown', report: null });
  });

  it('keeps a genuine older read as a dated report and a genuine notice as an independent source', () => {
    expect(evidence(snapshot)).toMatchObject({ state: 'online', report: { source: 'sync', at: yesterday } });
    expect(evidence({ ...snapshot, state: 'closed', source: 'webhook' })).toMatchObject({
      state: 'closed', report: { source: 'webhook', at: yesterday },
    });
    expect(evidence({ ...snapshot, state: 'closed', source: 'webhook', detail: 'store_closed' }).detail).toBe('store_closed');
  });

  it('does not promote ambiguous statuses inferred by legacy signed notice handlers', () => {
    const webhook = { ...snapshot, source: 'webhook' };
    const uber = { channel: 'uber_eats' as const, meta: { platformStatus: { ...webhook, state: 'paused', detail: 'Changed on Uber Eats' } } };
    expect(storeStatusEvidence(uber, now).state).toBe('unknown');
    expect(storeStatusEvidence({ ...uber, meta: { platformStatus: { ...uber.meta.platformStatus, detail: 'OFFLINE' } } }, now).state).toBe('paused');
    const skip = (skipOfflineNotice: unknown) => ({ channel: 'skip' as const, channelStoreId: 'fixture-skip', meta: { platformStatus: webhook, skipOfflineNotice } });
    expect(storeStatusEvidence(skip({ restaurantId: 'fixture-skip' }), now).state).toBe('unknown');
    expect(storeStatusEvidence(skip({ restaurantId: 'fixture-skip', delivery: { isOffline: 'false' } }), now).state).toBe('unknown');
    expect(storeStatusEvidence(skip({ restaurantId: 'fixture-skip', collection: { isOffline: false } }), now).state).toBe('online');
    const documented = { restaurantID: 'fixture-skip', status: 'online', happenedAt: yesterday, reason: { code: 'FIXTURE' } };
    expect(storeStatusEvidence(skip(documented), now).state).toBe('online');
    expect(storeStatusEvidence(skip({ ...documented, happenedAt: tomorrow }), now).state).toBe('unknown');
    expect(storeStatusEvidence(skip({ ...documented, restaurantID: 'other-fixture-skip' }), now).state).toBe('unknown');
  });

  it('uses future pause ends only from the provider report or valid local recorded schedule', () => {
    const local = storeOf({ ...snapshot, state: 'paused', source: 'dashboard' });
    const remote = storeOf({ ...snapshot, state: 'paused', source: 'webhook', until: tomorrow });
    const unrelatedDeadline = storeOf({ ...snapshot, state: 'paused' });
    const expired = storeOf({ ...snapshot, state: 'paused', source: 'webhook', until: yesterday });
    const closed = storeOf({ ...snapshot, state: 'closed', until: tomorrow });
    const failed = storeOf({ ...snapshot, state: 'paused', until: tomorrow, error: 'Could not read' });
    const plan = (store: ReturnType<typeof storeOf>) => storePauseDeadline(store, storeStatusEvidence(store, now), now);
    expect(plan(local)).toEqual({ at: tomorrow, source: 'local' });
    expect(plan(remote)).toEqual({ at: tomorrow, source: 'provider' });
    expect(plan(unrelatedDeadline)).toBeNull();
    expect(plan(expired)).toBeNull();
    expect(plan(closed)).toBeNull();
    expect(plan(failed)).toBeNull();
  });
});

describe('shared status presentation', () => {
  it('shows a provider closure rather than local hours and marks the actual dated capture', () => {
    const status = evidence({ ...snapshot, source: 'webhook', state: 'closed' });
    const fr = render('fr', status, true);
    const en = render('en', status);
    expect(fr).toContain('Fermé sur la plateforme');
    expect(fr).toContain('Dernier relevé');
    expect(fr).toContain('avis fournisseur');
    expect(en).toContain('Closed on platform');
    expect(en).toContain('Last reported');
    expect(en).toContain('provider notice');
    for (const html of [fr, en]) expect(html).toContain(`dateTime="${yesterday}"`);
    expect(en).not.toContain('outside hours');
  });

  it('shows a saved deactivation with no green state or probe time when the provider read failed', () => {
    const status = evidence({ ...snapshot, state: 'deactivated', error: 'Provider error' });
    const html = render('en', status);
    expect(html).toContain('Status unverified');
    expect(html).toContain('Saved state');
    expect(html).toContain('Deactivated');
    expect(html).toContain('Provider read failed');
    expect(html).not.toContain('Last reported');
    expect(html).not.toContain(yesterday);
    expect(html).not.toContain('bg-go');
  });
});
