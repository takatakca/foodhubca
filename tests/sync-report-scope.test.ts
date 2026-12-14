import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  locations: [] as string[],
  report: { at: '2026-12-14T05:00:00Z', stores: [{ locationCode: 'NDG_MAIN' }, { locationCode: 'SAINT_LEONARD' }], clover: [{ merchantId: 'FIXTURE-B', net: 50 }] },
  lastSyncReport: vi.fn(),
  runSync: vi.fn(),
}));
vi.mock('@/lib/foodhub/auth', () => ({ withPerm: (_perm: string, handler: (req: Request, ctx: unknown, actor: unknown) => Promise<Response>) =>
  (req: Request, ctx: unknown) => handler(req, ctx, { locations: fixture.locations, role: 'manager' }) }));
vi.mock('@/lib/foodhub/sync', () => ({ lastSyncReport: fixture.lastSyncReport, runSync: fixture.runSync }));

import { GET, POST } from '../app/api/foodhub/sync/route';

describe('raw sync report scope', () => {
  const req = () => new Request('https://example.invalid/api/foodhub/sync');
  const post = () => new Request('https://example.invalid/api/foodhub/sync', { method: 'POST', body: JSON.stringify({ trigger: 'auto' }), headers: { 'Content-Type': 'application/json' } });
  beforeEach(() => {
    fixture.locations = [];
    fixture.lastSyncReport.mockReset().mockResolvedValue(fixture.report);
    fixture.runSync.mockReset().mockResolvedValue({ ran: true, report: fixture.report });
  });
  it('keeps the full report for an all-location session', async () => {
    expect(await (await GET(req(), {})).json()).toMatchObject({ report: fixture.report });
    expect(await (await POST(post(), {})).json()).toMatchObject({ ran: true, report: fixture.report });
  });
  it.each(['NDG_MAIN', 'SAINT_LEONARD'])('does not return group-wide data for %s', async (location) => {
    fixture.locations = [location];
    expect(await (await GET(req(), {})).json()).toMatchObject({ report: null, reportScope: 'selection' });
    expect(fixture.lastSyncReport).not.toHaveBeenCalled();
    const response = await (await POST(post(), {})).json();
    expect(response).toMatchObject({ ran: true, report: null, reportScope: 'selection' });
    expect(JSON.stringify(response)).not.toContain('FIXTURE-B');
    expect(fixture.runSync).toHaveBeenCalledTimes(1);
  });
});
