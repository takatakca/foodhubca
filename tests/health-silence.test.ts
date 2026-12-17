// Public and authenticated health evidence, plus local order activity during scheduled hours.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as healthRoute } from '../app/api/health/route';
import { allDayWeek, saveHours } from '../lib/foodhub/hours';
import { buildHealth } from '../lib/foodhub/health';
import * as watchAi from '../lib/foodhub/watch/ai';
import { noteLastOrder } from '../lib/foodhub/order-retry';
import { getRepo } from '../lib/foodhub/repo';
import { actOnIncident, getIncident, INCIDENTS, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';
import { WATCH_BACKGROUND_COMPLETION_KEY, type Incident } from '../lib/foodhub/watch/types';

const saved: Record<string, string | undefined> = {};
const ENV: Record<string, string | undefined> = {
  ANTHROPIC_API_KEY: undefined, FOODHUB_FORCE_MEMORY: 'true', FOODHUB_TIMEZONE: 'America/Toronto', CRON_SECRET: 'cron-test', UBER_CLIENT_ID: 'uber-id', UBER_CLIENT_SECRET: 'uber-secret',
  CLOVER_MERCHANT_ID: undefined, CLOVER_ACCESS_TOKEN: undefined, CLOVER_CLIENT_ID: undefined, DASHBOARD_PASSWORD: 'Owner-pass-123',
};
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  (globalThis as any).__foodhubMem = undefined;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

describe('/api/health', () => {
  it('isolates overlapping checks and reuses their keys once the reads finish', async () => {
    const writes = vi.spyOn(getRepo(), 'setKv');
    const now = Date.now();
    const reports = await Promise.all([
      buildHealth({ now }), buildHealth({ now: now + 1, includeWatchBackgroundCompletion: true }),
    ]);
    expect(reports.map(h => h.checks.database.status)).toEqual(['warn', 'warn']);
    const keys = () => writes.mock.calls.map(([key]) => key).filter(key => key.startsWith('health:ping:'));
    expect(new Set(keys()).size).toBe(2);
    expect(keys()).not.toContain(`health:ping:${process.pid}`);
    await buildHealth({ now: now + 2 });
    expect(keys()).toHaveLength(3);
    expect(new Set(keys()).size).toBe(2);
  });

  it('continues to report a failed read-back or write as down', async () => {
    const repo = getRepo();
    vi.spyOn(repo, 'getKv').mockResolvedValueOnce({ at: 'stale' });
    expect((await buildHealth()).checks.database.status).toBe('down');
    vi.spyOn(repo, 'setKv').mockRejectedValueOnce(new Error('offline'));
    expect((await buildHealth()).checks.database.status).toBe('down');
    expect((await buildHealth()).checks.database.status).toBe('warn');
  });

  it('keeps a timed-out key reserved until the underlying write settles', async () => {
    vi.useFakeTimers();
    const repo = getRepo();
    let resume!: () => void;
    const blocked = new Promise<void>(resolve => { resume = resolve; });
    const writes = vi.spyOn(repo, 'setKv').mockImplementationOnce(() => blocked);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = buildHealth();
    try {
      await vi.advanceTimersByTimeAsync(4_000);
      expect((await first).checks.database.status).toBe('down');
      expect(log).toHaveBeenCalledWith('[foodhub] health: database check failed',
        expect.objectContaining({ phase: 'write', reason: 'timeout', limitMs: 4_000 }));
      expect((await buildHealth()).checks.database.status).toBe('warn');
      const keys = writes.mock.calls.map(([key]) => key).filter(key => key.startsWith('health:ping:'));
      expect(new Set(keys).size).toBe(2);
    } finally {
      resume();
    }
  });

  it('marks skipped checks when a saved ping cannot be read back before the deadline', async () => {
    vi.useFakeTimers();
    process.env.CLOVER_MERCHANT_ID = 'M1';
    process.env.CLOVER_ACCESS_TOKEN = 'test';
    const repo = getRepo();
    const mode = repo.mode;
    const now = Date.now();
    const at = new Date(now).toISOString();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const orders = vi.spyOn(repo, 'listOrders');
    const stores = vi.spyOn(repo, 'listStores');
    const writes = vi.spyOn(repo, 'setKv');
    let finish!: () => void;
    const late = new Promise<void>(resolve => { finish = resolve; });
    const reads = vi.spyOn(repo, 'getKv').mockImplementationOnce(async () => { await late; return { at }; });
    try {
      // The in-memory adapter exercises the production fallback without any remote requests.
      repo.mode = 'supabase';
      const pending = buildHealth({ now, uptimeSec: 7_200, includeWatchBackgroundCompletion: true });
      await vi.advanceTimersByTimeAsync(4_000);
      const h = await pending;
      expect(writes).toHaveBeenCalledWith(expect.stringMatching(/^health:ping:/), { at });
      expect(reads).toHaveBeenCalledTimes(1);
      expect(stores).not.toHaveBeenCalled();
      expect(orders).not.toHaveBeenCalled();
      expect(h.status).toBe('down');
      expect(h.checks.database.status).toBe('down');
      expect(h.checks.watchtower.status).toBe('down');
      expect(h.checks.clover.status).toBe('warn');
      for (const name of ['sync', 'watchtower', 'recovery', 'inbox', 'clover'] as const) {
        expect(h.checks[name].detail).toContain('Not checked');
        expect(h.checks[name].detailFr).toContain('Contrôle omis');
      }
      expect(log).toHaveBeenCalledWith('[foodhub] health: database check failed',
        { at, phase: 'read-back', reason: 'timeout', elapsedMs: 4_000, limitMs: 4_000 });
      expect(JSON.stringify(h)).not.toContain('elapsedMs');
    } finally {
      repo.mode = mode;
      finish();
    }
  });

  it('logs the failing stage without disclosing exception messages or stale values', async () => {
    const repo = getRepo();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(repo, 'setKv').mockRejectedValueOnce(new Error('private write details'));
    expect((await buildHealth()).checks.database.status).toBe('down');
    const reads = vi.spyOn(repo, 'getKv').mockRejectedValueOnce(new Error('private read details'));
    expect((await buildHealth()).checks.database.status).toBe('down');
    // The memory adapter can perform other reads during a check. Arm the next ping only now.
    reads.mockResolvedValueOnce({ at: 'private stale data' });
    expect((await buildHealth()).checks.database.status).toBe('down');
    const failures = log.mock.calls.filter(([msg]) => msg === '[foodhub] health: database check failed');
    expect(failures.map(([, event]) => [event.phase, event.reason])).toEqual([
      ['write', 'error'], ['read-back', 'error'], ['read-back', 'mismatch'],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it.each(['timeout', 'error'] as const)('distinguishes a secondary %s from a scheduler that never ran', async reason => {
    vi.useFakeTimers();
    const repo = getRepo();
    const original = repo.getKv.bind(repo);
    const now = Date.now();
    const at = new Date(now - 60_000).toISOString();
    await repo.setKv('sync:at', { at, cloverDown: 0 });
    await repo.setKv('recovery:last', { at });
    await repo.setKv('watch:last', { at });
    process.env.CLOVER_MERCHANT_ID = 'M1';
    process.env.CLOVER_ACCESS_TOKEN = 'test';
    vi.stubEnv('FOODHUB_HEALTH_SYNC_MAX_MIN', '20');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mode = repo.mode;
    let resume!: () => void;
    const blocked = new Promise<void>(resolve => { resume = resolve; });
    const reads = vi.spyOn(repo, 'getKv').mockImplementation(async key => {
      if (key === 'sync:at' || key === 'recovery:last') {
        if (reason === 'error') throw new Error('private backend message');
        await blocked;
      }
      return original(key);
    });
    try {
      repo.mode = 'supabase';
      const pending = buildHealth({ now, uptimeSec: 7200 });
      await vi.advanceTimersByTimeAsync(4000);
      const h = await pending;
      expect(h.status).toBe('down');
      expect(h.checks.database.status).toBe('ok');
      expect(h.checks.watchtower.status).toBe('ok');
      expect(h.checks.sync.status).toBe('down');
      expect(h.checks.recovery.status).toBe('warn');
      expect(h.checks.clover.status).toBe('warn');
      for (const name of ['sync', 'recovery'] as const) {
        expect(h.checks[name].detail).toMatch(/timed out|could not be read/);
        expect(h.checks[name].detailFr).toMatch(/délai|Lecture impossible/);
        expect(log).toHaveBeenCalledWith('[foodhub] health: read failed', {
          at: h.at, check: name, reason, limitMs: 4000,
        });
      }
      expect(JSON.stringify([h, log.mock.calls])).not.toContain('private backend message');
      reads.mockRestore();
      resume();
      const next = await buildHealth({ now, uptimeSec: 7200 });
      expect(next.checks.sync.status).toBe('ok');
      expect(next.checks.clover.status).toBe('ok');
    } finally {
      repo.mode = mode;
      resume();
      vi.unstubAllEnvs();
    }
  });

  it('distinguishes an absent watch signal from an unreadable order list', async () => {
    process.env.CLOVER_MERCHANT_ID = 'M1';
    process.env.CLOVER_ACCESS_TOKEN = 'test';
    const repo = getRepo();
    const initial = await buildHealth({ uptimeSec: 7200 });
    expect(initial.checks.watchtower.detail).toMatch(/never ran/);
    vi.spyOn(repo, 'listOrders').mockRejectedValueOnce(new Error('unavailable'));
    const h = await buildHealth({ uptimeSec: 7200 });
    expect(h.checks.clover.status).toBe('warn');
    expect(h.checks.clover.detail).toContain('could not be read');
    expect(h.checks.clover.detailFr).toContain('Lecture impossible');
  });

  it('nothing has run yet: the Watchtower is "down" (nobody would be alerted) → 503; memory mode is a warning', async () => {
    const h = await buildHealth();
    expect(h.status).toBe('down');
    expect(h.checks.watchtower.status).toBe('down');
    expect(h.checks.database.status).toBe('warn');
    expect(h.checks.clover.status).toBe('warn');
    const res = await healthRoute(new Request('http://hub.local/api/health'));
    expect(res.status).toBe(503);
    const body = await res.json();
    // The public answer names each check's status, nothing else.
    expect(Object.keys(body).sort()).toEqual(['at', 'checks', 'ok', 'status']);
    expect(body.checks.watchtower).toBe('down');
  });

  it('once the Watchtower, the sync and the recovery run: degraded only for the warnings; details with the cron secret', async () => {
    const repo = getRepo();
    const now = Date.now();
    await repo.setKv('watch:last', { at: new Date(now - 30_000).toISOString() });
    await repo.setKv('recovery:last', { at: new Date(now - 20_000).toISOString() });
    await repo.setKv('sync:last', { at: new Date(now - 60_000).toISOString(), clover: [], stores: [] });
    await noteLastOrder('uber_eats', new Date(now - 3600_000).toISOString());
    const h = await buildHealth({ now });
    expect(h.status).toBe('degraded'); // memory mode + no Clover in this test
    expect([h.checks.watchtower.status, h.checks.sync.status, h.checks.recovery.status, h.checks.inbox.status]).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(h.platforms.find((p) => p.channel === 'uber_eats')).toMatchObject({ mode: 'direct', lastOrderAt: new Date(now - 3600_000).toISOString() });
    const res = await healthRoute(new Request('http://hub.local/api/health', { headers: { authorization: 'Bearer cron-test' } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.platforms).toHaveLength(4);
    expect(body.checks.sync.detail).toMatch(/Last sync/);
  });

  it('an open order Clover never got (automatic retries used up) makes it "down"', async () => {
    process.env.CLOVER_MERCHANT_ID = 'M1'; process.env.CLOVER_ACCESS_TOKEN = 't';
    const repo = getRepo();
    await repo.setKv('watch:last', { at: new Date().toISOString() });
    const { order } = await repo.insertOrderIfNew({ channel: 'uber_eats', marketplace: 'uber_eats', externalOrderId: 'u-1', channelStoreId: 's', fulfillment: 'delivery', placedAt: new Date().toISOString(), currency: 'CAD', subtotal: 1, tax: 0, deliveryFee: 0, tip: 0, discount: 0, total: 1, lines: [], raw: {} });
    await repo.updateOrder(order.id, { posError: 'Clover returned HTTP 503', timeline: { posRetry: { attempts: 2, nextAt: null, gaveUpAt: new Date().toISOString() } } });
    const h = await buildHealth();
    expect(h.checks.clover.status).toBe('down');
    expect(h.status).toBe('down');
    const original = repo.getKv.bind(repo);
    vi.spyOn(repo, 'getKv').mockImplementation(async key => {
      if (key === 'sync:at') throw new Error('unavailable');
      return original(key);
    });
    const partial = await buildHealth();
    expect(partial.checks.sync.detail).toContain('could not be read');
    expect(partial.checks.clover.status).toBe('down');
    expect(partial.checks.clover.detail).toContain('did not receive');
  });

  it('shows allowlisted background completion only in the authenticated health detail', async () => {
    const repo = getRepo();
    const at = new Date().toISOString();
    const request = (authorization?: string) => healthRoute(new Request('http://hub.local/api/health', { headers: authorization ? { authorization } : undefined }));
    const admin = `Basic ${Buffer.from('owner:Owner-pass-123').toString('base64')}`;
    expect((await (await request(admin)).json()).checks.watchtower.lastBackgroundCompletion).toBeNull();
    await repo.setKv(WATCH_BACKGROUND_COMPLETION_KEY, { at, trigger: 'timer', internal: 'should not be returned' });
    const getKv = vi.spyOn(repo, 'getKv');
    const publicHealth = await (await request()).json();
    expect(Object.keys(publicHealth).sort()).toEqual(['at', 'checks', 'ok', 'status']);
    expect(typeof publicHealth.checks.watchtower).toBe('string');
    expect(getKv).not.toHaveBeenCalledWith(WATCH_BACKGROUND_COMPLETION_KEY);
    for (const authorization of [admin, 'Bearer cron-test']) {
      const response = await request(authorization);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const body = await response.json();
      expect(body.checks.watchtower.lastBackgroundCompletion).toEqual({ at, trigger: 'timer' });
    }
    await repo.setKv(WATCH_BACKGROUND_COMPLETION_KEY, { at, trigger: 'pulse' });
    expect((await (await request(admin)).json()).checks.watchtower.lastBackgroundCompletion).toBeNull();
  });
});

describe('Watchtower background completion', () => {
  const start = Date.parse('2026-11-26T17:00:00.000Z');
  const stamp = (offset: number) => new Date(start + offset).toISOString();
  const completion = () => getRepo().getKv(WATCH_BACKGROUND_COMPLETION_KEY);
  const runAt = (trigger: string, offset: number) => {
    vi.setSystemTime(start + offset);
    return runWatch({ trigger });
  };

  it('keeps the completion marker separate from manual and pulse heartbeats and throttle skips', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    expect((await runAt('manual', 0)).ran).toBe(true);
    expect(await completion()).toBeNull();
    expect((await runAt('timer', 30_000)).ran).toBe(true);
    expect(await completion()).toEqual({ at: stamp(30_000), trigger: 'timer' });
    expect((await runAt('cron', 40_000)).ran).toBe(false);
    expect((await runAt('pulse', 60_000)).ran).toBe(true);
    expect(await getRepo().getKv('watch:last')).toEqual({ at: stamp(60_000) });
    expect(await completion()).toEqual({ at: stamp(30_000), trigger: 'timer' });

    vi.spyOn(getRepo(), 'listUsers').mockImplementationOnce(async () => {
      vi.setSystemTime(start + 92_000);
      return [];
    });
    expect((await runAt('cron', 90_000)).ran).toBe(true);
    expect(await getRepo().getKv('watch:last')).toEqual({ at: stamp(90_000) });
    expect(await completion()).toEqual({ at: stamp(92_000), trigger: 'cron' });
  });

  it('retains previous completion if a background run fails or Watchtower is disabled', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    expect((await runAt('timer', 0)).ran).toBe(true);
    vi.spyOn(getRepo(), 'listUsers').mockRejectedValueOnce(new Error('test incident handling error'));
    await expect(runAt('cron', 30_000)).rejects.toThrow('test incident handling error');
    expect(await getRepo().getKv('watch:last')).toEqual({ at: stamp(30_000) });
    expect(await completion()).toEqual({ at: stamp(0), trigger: 'timer' });
    await saveWatchSettings({ enabled: false }, { username: 'test-owner', name: 'Test owner', source: 'dashboard' });
    expect((await runAt('timer', 60_000)).ran).toBe(false);
    expect(await completion()).toEqual({ at: stamp(0), trigger: 'timer' });
  });
});

describe('silence alarm', () => {
  async function setup(opts: { lastOrderMinAgo: number; paused?: boolean; hours?: boolean }) {
    const repo = getRepo();
    if (opts.hours !== false) await saveHours({ locations: { NDG_6284: allDayWeek() }, brands: {}, holidays: [] });
    await repo.upsertStore({ channel: 'uber_eats', channelStoreId: 'ue-1', brandName: 'Po Poulet', locationCode: 'NDG_6284', autoAccept: true, online: !opts.paused, meta: opts.paused ? { platformStatus: { state: 'paused', checkedAt: new Date().toISOString(), source: 'sync' } } : {} });
    await noteLastOrder('uber_eats', new Date(Date.now() - opts.lastOrderMinAgo * 60_000).toISOString());
    await runWatch({ force: true });
    return (await listIncidents({ status: ['open'] })).filter((i) => i.kind === 'platform_silent');
  }

  it('describes a historical local timestamp and scheduled hours in French and English when provider status is unknown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T18:20:00Z'));
    const found = await setup({ lastOrderMinAgo: 240 });
    expect(found).toHaveLength(1);
    const [incident] = found;
    expect(incident).toMatchObject({ key: 'platform_silent:uber_eats', severity: 'warning', channel: 'uber_eats' });
    expect(incident.title).toContain('Vérifier la réception des commandes Uber Eats');
    expect(incident.titleEn).toContain('Check Uber Eats order intake');
    expect(incident.detail).toContain('2026-11-30 09:20:00 (America/Toronto), source non vérifiée');
    expect(incident.detailEn).toContain('2026-11-30 09:20:00 (America/Toronto), source unverified');
    expect(incident.detail).toMatch(/4 h 0 min d’ouverture.*1 magasin devrait être ouvert selon l’horaire/);
    expect(incident.detailEn).toMatch(/4 h 0 min of opening time.*1 store is scheduled to be open now/);
    expect(incident.explanation).toMatch(/import Clover ou d’un essai.*portail marchand/s);
    expect(incident.explanation).toMatch(/Clover import or a test.*merchant portal/s);
  });

  it('retains the bilingual evidence when AI explanations are enabled for other alerts', async () => {
    process.env.ANTHROPIC_API_KEY = 'fixture';
    const explain = vi.spyOn(watchAi, 'explainIncident').mockResolvedValue('Generated explanation');
    const [incident] = await setup({ lastOrderMinAgo: 240 });
    expect(explain).toHaveBeenCalled();
    expect(explain.mock.calls.map(([i]) => i.kind)).not.toContain('platform_silent');
    expect(incident.explanation).toMatch(/portail marchand.*merchant portal/s);
  });

  it.each(['open', 'acknowledged'] as const)('refreshes a legacy %s incident in place without repeating its calls', async (status) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T18:20:00Z'));
    const [created] = await setup({ lastOrderMinAgo: 1097 * 60 });
    const existing = status === 'acknowledged'
      ? (await actOnIncident(created.id, 'ack', { username: 'operator', name: 'Operator', source: 'dashboard' }))!
      : created;
    const legacy: Incident = {
      ...existing, level: 2, title: 'Aucune commande depuis des heures', titleEn: 'No orders for hours',
      detail: '7 magasins ouverts', detailEn: '7 stores open', explanation: 'Ancienne hypothèse / Old diagnosis',
      suggestions: ['Old instruction'], steps: [...existing.steps, { kind: 'call', at: existing.openedAt, ok: true }],
    };
    const repo = getRepo();
    const archive = { ...legacy, id: 'old-incident', status: 'resolved' as const, resolvedAt: legacy.openedAt, resolvedBy: 'operator' };
    await repo.putDocs(INCIDENTS, [legacy, archive].map((data) => ({ id: data.id, key: data.key, at: data.openedAt, data })));
    const before = structuredClone(legacy);
    vi.setSystemTime(Date.now() + 60_000);
    const report = await runWatch({ trigger: 'timer' });
    expect(report).toMatchObject({ ran: true, opened: 0, escalated: 0 });
    const current = await getIncident(legacy.id);
    expect(current).toMatchObject({
      key: before.key, status, openedAt: before.openedAt, level: before.level, count: before.count, steps: before.steps,
      title: created.title, titleEn: created.titleEn, explanation: created.explanation, suggestions: created.suggestions,
    });
    expect(current?.ackBy).toBe(before.ackBy);
    expect(current?.ackAt).toBe(before.ackAt);
    expect(current?.detail).toContain('source non vérifiée');
    expect(current?.detailEn).toContain('source unverified');
    expect((await getIncident(archive.id))?.explanation).toBe(archive.explanation);
    const matching = (await listIncidents({ status: ['open', 'acknowledged'] })).filter((i) => i.key === legacy.key);
    expect(matching.map((i) => i.id)).toEqual([legacy.id]);
  });

  it('quiet for less than the threshold, the stores paused, or no hours known → no alarm', async () => {
    expect(await setup({ lastOrderMinAgo: 60 })).toHaveLength(0);
    (globalThis as any).__foodhubMem = undefined;
    expect(await setup({ lastOrderMinAgo: 300, paused: true })).toHaveLength(0);
    (globalThis as any).__foodhubMem = undefined;
    expect(await setup({ lastOrderMinAgo: 300, hours: false })).toHaveLength(0);
  });
});
