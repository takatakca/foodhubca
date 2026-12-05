import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetChallenge, readChallenge, rememberChallenge } from '../app/login/pending-challenge';
import { POST as start } from '../app/api/foodhub/auth/start/route';
import { POST as setup } from '../app/api/foodhub/auth/setup/route';
import { POST as verify } from '../app/api/foodhub/auth/verify/route';
import { CHALLENGES } from '../lib/foodhub/identity/otp';
import { getRepo } from '../lib/foodhub/repo';

const now = new Date('2026-12-01T03:00:00Z');
const pending = { challengeId: '21b05521-203e-4a7e-a00a-327429cf1d55', channel: 'email' as const, expiresAt: '2026-12-01T03:10:00.000Z' };
const memory = new Map<string, string>();
const session = {
  setItem: (k: string, v: string) => memory.set(k, v),
  getItem: (k: string) => memory.get(k) ?? null,
  removeItem: (k: string) => memory.delete(k),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  memory.clear();
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('history', {
    state: { navigation: 'existing entry' },
    replaceState(this: { state: object }, state: object) { this.state = state; },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('pending sign-in in this tab', () => {
  it('remembers only the reference, channel and expiry, and forgets a cancelled sign-in', () => {
    const response = { ...pending, devCode: '123456', devLink: '/private-link', contact: 'demo@example.test', sentTo: 'd***@example.test', next: '/orders?private=1' };
    rememberChallenge(response);
    expect([...memory.values()].map(v => JSON.parse(v))).toEqual([pending]);
    expect(readChallenge()).toEqual(pending);
    forgetChallenge();
    expect(readChallenge()).toBeNull();
    expect(history.state).toEqual({ navigation: 'existing entry' });
  });

  it('resumes the code only on its own entry when visiting two login destinations in the same tab', () => {
    rememberChallenge(pending);
    const firstEntry = history.state;
    history.replaceState({}, '');
    const second = { ...pending, challengeId: '230827bb-cb21-44ae-94ab-c8e229de2778' };
    rememberChallenge(second);
    const secondEntry = history.state;
    history.replaceState(firstEntry, '');
    expect(readChallenge()).toBeNull();
    history.replaceState(secondEntry, '');
    expect(readChallenge()).toEqual(second);
  });

  it('discards a challenge at its deadline and invalid stored data', () => {
    rememberChallenge(pending);
    const key = [...memory.keys()][0];
    vi.setSystemTime(new Date(pending.expiresAt));
    expect(readChallenge()).toBeNull();
    expect(memory.size).toBe(0);
    for (const bad of ['{', 'null', JSON.stringify({ ...pending, challengeId: 'a private link' }),
      JSON.stringify({ ...pending, expiresAt: '2999-01-01 (demo@example.test)' }),
      JSON.stringify({ ...pending, expiresAt: '2999-01-01T00:00:00.000Z', next: '/orders?demo' })]) {
      memory.set(key, bad);
      expect(readChallenge()).toBeNull();
      expect(memory.size).toBe(0);
    }
  });

  it('works when tab storage is blocked and when an older server omits the expiration', () => {
    rememberChallenge(pending);
    rememberChallenge({ ...pending, expiresAt: '' });
    expect(readChallenge()).toBeNull();
    vi.stubGlobal('sessionStorage', undefined);
    expect(() => rememberChallenge(pending)).not.toThrow();
    expect(readChallenge()).toBeNull();
    expect(() => forgetChallenge()).not.toThrow();
  });
});

function request(path: string, data: object) {
  return new Request('http://hub.test/api/foodhub/auth/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
  });
}

it('returns the server expiry for email and SMS and verifies the original destination after a reload', async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('FOODHUB_INSECURE_SHOW_CODES', 'true');
  vi.stubEnv('RESEND_API_KEY', undefined);
  vi.stubEnv('TWILIO_ACCOUNT_SID', undefined);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected provider call'); }));
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  const target = '/orders?tab=open';
  const owner = await setup(request('setup', { name: 'Demo Operator', email: 'demo@example.test', next: target }));
  expect(owner.status).toBe(200);
  const issued = await owner.json();
  expect(issued.expiresAt).toBe(pending.expiresAt);
  expect(await getRepo().getDoc(CHALLENGES, issued.challengeId)).toMatchObject({ data: { expiresAt: issued.expiresAt, next: target } });
  rememberChallenge(issued);
  const restored = readChallenge()!;
  const wrongCode = issued.devCode === '000000' ? '111111' : '000000';
  expect((await verify(request('verify', { challengeId: restored.challengeId, code: wrongCode }))).status).toBe(401);
  const signedIn = await verify(request('verify', { challengeId: restored.challengeId, code: issued.devCode, next: '/another-page' }));
  expect(signedIn.status).toBe(200);
  expect(await signedIn.json()).toMatchObject({ next: target });
  expect(signedIn.headers.get('set-cookie')).toBeTruthy();
  expect((await verify(request('verify', { challengeId: restored.challengeId, code: issued.devCode }))).status).toBe(410);
  const unknown = await start(request('start', { contact: '+15145550196' }));
  expect(unknown.status).toBe(200);
  expect(await unknown.json()).toMatchObject({ expiresAt: issued.expiresAt, channel: 'sms' });
  expect(fetch).not.toHaveBeenCalled();
});
