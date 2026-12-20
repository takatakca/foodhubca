import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetUberTokenMemory, isUberScopeRefusal, uberAccessToken, uberConfiguredOrderScopes, UBER_DEFAULT_ORDER_SCOPES } from '../lib/foodhub/adapters/uber-eats';

const AUTH = 'https://auth.uber.example.test';
const FULL = 'eats.order eats.store eats.store.status.write';
const fetchMock = vi.fn<typeof fetch>();
let asked: string[];
let granted: Set<string>;
let wholeListGranted: boolean;

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('UBER_AUTH_URL', `${AUTH}/oauth/v2/token`);
  vi.stubEnv('UBER_CLIENT_ID', 'synthetic-client');
  vi.stubEnv('UBER_CLIENT_SECRET', 'synthetic-secret');
  vi.stubEnv('UBER_OAUTH_SCOPE', undefined);
  vi.stubEnv('UBER_ACCESS_TOKEN', undefined);
  vi.stubGlobal('__foodhubMem', undefined);
  forgetUberTokenMemory();
  asked = [];
  granted = new Set();
  wholeListGranted = false;
  fetchMock.mockReset().mockImplementation(async (_input, init) => {
    const scope = new URLSearchParams(String(init?.body)).get('scope') ?? '';
    asked.push(scope);
    const parts = scope.split(' ');
    const ok = (wholeListGranted && scope === FULL) || parts.every((one) => granted.has(one));
    return ok ? Response.json({ access_token: `token:${scope}`, expires_in: 2592000 })
      : Response.json({ error: 'invalid_scope', error_description: 'Synthetic provider detail' }, { status: 400 });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => { forgetUberTokenMemory(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('Uber order token scope fallback', () => {
  it('defaults to the three order scopes and treats UBER_OAUTH_SCOPE as an allow-list', () => {
    expect(UBER_DEFAULT_ORDER_SCOPES).toBe(FULL);
    expect(uberConfiguredOrderScopes()).toEqual(FULL.split(' '));
    vi.stubEnv('UBER_OAUTH_SCOPE', 'eats.order  eats.order eats.store');
    expect(uberConfiguredOrderScopes()).toEqual(['eats.order', 'eats.store']);
  });

  it('uses the full list when Uber grants it, with one token call', async () => {
    wholeListGranted = true;
    expect(await uberAccessToken()).toBe(`token:${FULL}`);
    expect(asked).toEqual([FULL]);
  });

  it('drops eats.store.status.write when only that scope is refused, and keeps orders flowing', async () => {
    granted = new Set(['eats.order', 'eats.store']);
    expect(await uberAccessToken()).toBe('token:eats.order eats.store');
    expect(asked).toEqual([FULL, 'eats.order eats.store']);
  });

  it('keeps just eats.order when Uber grants nothing else', async () => {
    granted = new Set(['eats.order']);
    expect(await uberAccessToken()).toBe('token:eats.order');
    expect(asked[0]).toBe(FULL);
    expect(asked).toContain('eats.order');
  });

  it('never asks beyond the configured list', async () => {
    vi.stubEnv('UBER_OAUTH_SCOPE', 'eats.order');
    granted = new Set(['eats.order']);
    await uberAccessToken();
    expect(asked).toEqual(['eats.order']);
  });

  it('refuses with a configuration error, then does not ask Uber again for 10 minutes', async () => {
    granted = new Set(['eats.store']);
    const first = await uberAccessToken().catch((error) => error);
    expect(isUberScopeRefusal(first)).toBe(true);
    expect(String(first.message)).toContain('UBER_OAUTH_SCOPE');
    expect(String(first.message)).toContain('granted: eats.store; refused: eats.order, eats.store.status.write');
    const callsAfterFirst = fetchMock.mock.calls.length;
    const second = await uberAccessToken().catch((error) => error);
    expect(isUberScopeRefusal(second)).toBe(true);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
  });
});
