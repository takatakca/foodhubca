import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules(); // Each scenario imports the agent with a fresh, isolated timer.
});

const origin = 'https://merchant-portal.doordash.com';
const hub = 'https://fixture.invalid';
const stalledReport = { state: 'crashed', capture: 'off', title: null, url: null };

async function start() {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const [key, value] of Object.entries({
    FOODHUB_URL: hub, FOODHUB_SCREENS_AGENT_TOKEN: 'offline', SCREEN_ID: 's01',
    SCREEN_PLATFORM: 'doordash', SCREEN_START_URL: origin + '/', HEARTBEAT_SECONDS: '20',
    SCREEN_ORDER_RULES: '', SCREEN_CALIBRATE: '0',
  })) vi.stubEnv(key, value);

  const title = vi.fn(async () => 'Orders');
  const navigate = vi.fn();
  const context = { newCDPSession: vi.fn() };
  const page = { title, on: vi.fn(), context: () => context, isClosed: () => false, opener: async () => null,
    url: () => origin + '/merchant/orders/active', reload: navigate, goto: navigate };
  const tabs: object[] = [page];
  // Resolve the same Playwright installation as the agent, including a separate relay install in CI.
  const { chromium } = createRequire(resolve('deploy/screens/agent/agent.mjs'))('playwright-core');
  vi.spyOn(chromium, 'connectOverCDP').mockResolvedValue({
    isConnected: () => true, contexts: () => [{ pages: () => tabs, newPage: navigate }],
  });
  const control = { unavailable: false, open: false };
  const reports: Array<{ state: string; capture: string; title: string | null }> = [];
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    reports.push(...JSON.parse(String(init.body)).screens);
    return control.unavailable ? new Response(null, { status: 503 }) : Response.json({
      commands: control.open ? [{ id: 's01', kind: 'open', url: origin + '/' }] : [],
      unknown: [], assignment: { id: 's01', platform: 'doordash', origin, bindingRevision: null },
    });
  });
  vi.stubGlobal('fetch', request);
  // @ts-expect-error The standalone relay is an untyped ES module.
  await import('../deploy/screens/agent/agent.mjs');
  expect(reports).toMatchObject([{ state: 'ok', title: 'Orders' }]);
  const checkNoActions = () => {
    expect(navigate).not.toHaveBeenCalled();
    // An ambiguous but responsive tab would suppress the Hub's failure alert.
    for (const beat of reports) {
      expect(beat).not.toHaveProperty('foregroundUncertain', true);
      expect(beat).not.toHaveProperty('inspectionPending');
    }
    expect(request.mock.calls.every(([url]) => url === hub + '/api/foodhub/screens/heartbeat')).toBe(true);
  };
  return { page, tabs, context, control, reports, checkNoActions };
}

it('bounds a stalled title probe across failed heartbeats and discards its late reply', async () => {
  const { page, control, reports, checkNoActions } = await start();
  // Each resolver represents a callback retained until Chromium replies.
  const pending: Array<(value: string) => void> = [];
  page.title.mockImplementation(() => new Promise<string>(done => pending.push(done)));
  control.unavailable = true;
  await vi.advanceTimersByTimeAsync(20_000 * 30 + 8_000);
  expect(reports).toHaveLength(31);
  expect(pending).toHaveLength(1);
  control.unavailable = false;
  control.open = true;
  await vi.advanceTimersByTimeAsync(20_000);
  expect(pending).toHaveLength(1);
  expect(reports).toHaveLength(32);
  for (const seen of reports.slice(1)) expect(seen).toMatchObject(stalledReport);

  control.open = false;
  page.title.mockResolvedValue('Orders');
  pending.pop()!('(9) Orders');
  await vi.advanceTimersByTimeAsync(0);
  expect(reports).toHaveLength(32);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(page.title).toHaveBeenCalledTimes(3);
  expect(reports).toHaveLength(33);
  expect(reports.at(-1)).toMatchObject({ state: 'ok', title: 'Orders' });
  checkNoActions();
});

it.each(['resolve', 'reject'])('holds a stalled login popup focus check through late %s', async outcome => {
  const { page, tabs, context, control, reports, checkNoActions } = await start();
  const child = { ...page, url: () => origin + '/login', opener: async () => page, title: vi.fn(async () => 'Sign in') };
  tabs.push(child);
  let stalled = true;
  let settle!: () => void;
  const detached = vi.fn(async () => {});
  const childProbe = vi.fn(() => new Promise((done, reject) => {
    settle = () => outcome === 'resolve' ? done({ result: { value: true } }) : reject(new Error('stale focus'));
  }));
  context.newCDPSession.mockImplementation(async tab => ({
    send: async (method: string) => {
      if (method !== 'Runtime.evaluate') return {};
      if (tab === child && stalled) return childProbe();
      return { result: { value: tab === page && !stalled } };
    },
    detach: tab === child ? detached : async () => {},
  }));

  control.open = true;
  await vi.advanceTimersByTimeAsync(20_000 + 8_000);
  expect(reports[1]).toMatchObject(stalledReport);
  checkNoActions();
  control.open = false;
  await vi.advanceTimersByTimeAsync(20_000 * 10);
  expect(reports).toHaveLength(12);
  for (const report of reports.slice(1)) expect(report).toMatchObject(stalledReport);
  expect(childProbe).toHaveBeenCalledTimes(1);
  expect(detached).not.toHaveBeenCalled();

  stalled = false;
  settle();
  await vi.advanceTimersByTimeAsync(0);
  expect(detached).toHaveBeenCalledTimes(1);
  expect(reports).toHaveLength(12);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(detached).toHaveBeenCalledTimes(2);
  expect(reports).toHaveLength(13);
  expect(reports.at(-1)).toMatchObject({ state: 'ok', title: 'Orders' });
  expect(reports.at(-1)).not.toHaveProperty('foregroundUncertain', true);
  expect(child.title).not.toHaveBeenCalled();
  checkNoActions();
});
