import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DeviceHeartbeat } from '../components/live/device-heartbeat';

const cleanups = vi.hoisted(() => [] as (() => void)[]);
vi.mock('react', () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  },
}));
vi.mock('@/lib/ui/sound', () => ({ audioReady: () => true }));

const post = vi.fn<typeof fetch>();
const battery = vi.fn<() => Promise<{ level: number; charging: boolean }>>();
const unmount = () => { for (const cleanup of cleanups.splice(0)) cleanup(); };
const samples = () => post.mock.calls.map(([url, request]) => {
  expect(url).toBe('/api/foodhub/devices/heartbeat');
  expect(request?.method).toBe('POST');
  return JSON.parse(String(request?.body));
});

beforeEach(() => {
  vi.useFakeTimers();
  battery.mockReset();
  post.mockReset().mockImplementation(async () => Response.json({ waiting: 0 }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', { getBattery: battery });
  vi.stubGlobal('fetch', post);
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([['console', 30000], ['lock', 10000]] as const)('reports the %s screen while its battery query remains pending', async (screen, period) => {
  battery.mockImplementation(() => new Promise(() => {}));
  DeviceHeartbeat({ screen });
  await vi.advanceTimersByTimeAsync(period);
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);
  expect(samples()).toEqual(Array(3).fill({ screen, visible: true, soundOn: true, battery: null, charging: null }));
  expect(battery).toHaveBeenCalledTimes(1);
});

it('a late battery response from the lock screen cannot report it after switching to the console', async () => {
  let finish!: (value: { level: number; charging: boolean }) => void;
  battery.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ level: 0.6, charging: false });
  DeviceHeartbeat({ screen: 'lock' });
  await vi.advanceTimersByTimeAsync(0);
  unmount();
  post.mockClear();
  DeviceHeartbeat({ screen: 'console' });
  await vi.advanceTimersByTimeAsync(0);
  finish({ level: 0.1, charging: true });
  await vi.advanceTimersByTimeAsync(30000);
  expect(samples().map(sample => sample.screen)).toEqual(['console', 'console']);
  expect(samples().at(-1)).toMatchObject({ battery: 0.6, charging: false });
});

it('continues sending and can report battery after a rejected browser query', async () => {
  const readings = { level: 0.4, charging: false };
  battery.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(readings);
  DeviceHeartbeat({ screen: 'lock' });
  await vi.advanceTimersByTimeAsync(20000);
  readings.level = 0.5;
  readings.charging = true;
  await vi.advanceTimersByTimeAsync(10000);
  expect(samples()).toHaveLength(4);
  expect(samples()[0]).toMatchObject({ battery: null, charging: null });
  expect(samples()[2]).toMatchObject({ battery: 0.4, charging: false });
  expect(samples()[3]).toMatchObject({ battery: 0.5, charging: true });
});
