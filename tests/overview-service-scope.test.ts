import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Overview } from '@/app/(console)/overview';
import { I18nProvider } from '@/lib/i18n/client';
import type { Lang } from '@/lib/i18n';

const fixture = vi.hoisted(() => ({
  site: { kitchen: 'FIXTURE_EAST', brand: 'Fixture restaurant', channel: 'skip' },
  keys: [] as string[],
  unavailable: false,
}));

vi.mock('@/components/live/pulse', () => ({
  usePulse: () => ({ pulse: null, site: fixture.site, scope: [fixture.site.kitchen], brands: [fixture.site.brand], channels: [fixture.site.channel] }),
  useScopeHref: () => (path: string) => path,
  useRefreshOn: () => undefined,
}));
vi.mock('@/components/shell/viewer', () => ({
  shortLoc: (name: string) => name,
  useBrandKit: () => null,
  useViewer: () => ({
    viewer: { name: 'Fixture manager', device: null }, locations: [{ code: fixture.site.kitchen }], full: false,
    locName: (code: string) => code, can: () => true,
  }),
}));
vi.mock('@/components/shell/scope-switcher', () => ({ useScopeLabel: () => ({ title: 'Fixture restaurant', words: 'Fixture East · Skip' }) }));
vi.mock('@/components/expansion/overview-tiles', () => ({ ExpansionTiles: () => null }));
vi.mock('@/lib/ui/use-finance-read', () => ({
  useFinanceRead: (key: string) => {
    fixture.keys.push(key);
    if (fixture.unavailable) return { data: null, err: 'fixture 503', load() {} };
    return { data: key.startsWith('status=') ? { incidents: [
      { id: 'mine', severity: 'warning', status: 'open', locationCode: 'FIXTURE_EAST', title: 'Alerte cuisine fixture', titleEn: 'Fixture kitchen alert' },
      { id: 'wrong-platform', severity: 'critical', status: 'open', locationCode: 'FIXTURE_EAST', channel: 'uber_eats', title: 'Masqué plateforme', titleEn: 'Other platform' },
      { id: 'wrong-kitchen', severity: 'critical', status: 'open', locationCode: 'FIXTURE_WEST', title: 'Masqué cuisine', titleEn: 'Other kitchen' },
    ] } : null, err: '', load() {} };
  },
}));

function render(lang: Lang) {
  const props = { lang, children: createElement(Overview, {}) };
  return renderToStaticMarkup(createElement(I18nProvider, props));
}

describe('Today service overview', () => {
  beforeEach(() => { fixture.keys = []; fixture.unavailable = false; });

  it.each([
    ['fr', 'Alerte cuisine fixture', 'Ouvrir l’écran cuisine'],
    ['en', 'Fixture kitchen alert', 'Open kitchen screen'],
  ] as const)('keeps the kitchen-level alert and gives the kitchen link only the location in %s', (lang, alert, cta) => {
    const html = render(lang);
    expect(html).toContain(alert);
    expect(html).toContain(cta);
    expect(html).toContain('href="/kitchen?kitchen=FIXTURE_EAST"');
    expect(html).not.toMatch(/Other platform|Other kitchen|Masqué plateforme|Masqué cuisine/);
    const [serviceRead, alertRead] = fixture.keys.map((key) => new URLSearchParams(key));
    expect(Object.fromEntries(serviceRead)).toEqual({ locations: 'FIXTURE_EAST', brands: 'Fixture restaurant', channels: 'skip' });
    expect(Object.fromEntries(alertRead)).toEqual({ status: 'open,acknowledged', days: '3', locations: 'FIXTURE_EAST' });
  });

  it('shows unavailable data rather than a successful empty service after a failed read', () => {
    fixture.unavailable = true;
    const html = render('en');
    expect(html).toContain('Service data is unavailable');
    expect(html).toContain('Alerts are unavailable');
    expect(html).not.toMatch(/No active alerts|No orders in progress/);
  });
});
