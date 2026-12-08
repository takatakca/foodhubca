// Settings → Platforms & Clover: each platform's badge, checklist and next step come from facts (keys, webhook
// secret, live switch, linked stores, last order). Keys alone never read "Live"; what is missing is named; a platform
// marked "through Clover" without Clover is not shown as linked; the relay without its token says so.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as channels } from '../app/api/foodhub/channels/route';
import { hashPassword } from '../lib/foodhub/auth';
import { channelConnection, inboundSecretMissing, type ConnectionFacts } from '../lib/foodhub/channel-connection';
import { recordLastOrder } from '../lib/foodhub/order-retry';
import { getRepo } from '../lib/foodhub/repo';
import type { ChannelKey } from '../lib/foodhub/types';

const PASSWORD = 'channel-connection-test-password';
const PLATFORM_ENV = [
  'UBER_CLIENT_ID', 'UBER_CLIENT_SECRET', 'UBER_ACCESS_TOKEN', 'UBER_WEBHOOK_SIGNING_KEY', 'UBER_WEBHOOK_SIGNING_KEY_2', 'UBER_ENV',
  'DOORDASH_DEVELOPER_ID', 'DOORDASH_KEY_ID', 'DOORDASH_SIGNING_SECRET', 'DOORDASH_PROVIDER_TYPE', 'DOORDASH_WEBHOOK_SECRET', 'DOORDASH_SANDBOX_WEBHOOK_SECRET', 'DOORDASH_ENV',
  'SKIP_JET_API_KEY', 'SKIP_WEBHOOK_HMAC_SECRET', 'SKIP_WEBHOOK_API_KEY', 'SKIP_ONBOARDING_HMAC_SECRET',
  'TGTG_WEBHOOK_SECRET', 'TGTG_SPEC_CONFIRMED', 'DELIVERECT_CLIENT_ID', 'DELIVERECT_CLIENT_SECRET',
  'FOODHUB_VIA_CLOVER', 'FOODHUB_RELAY_SECRET', 'LIVE_CONNECTORS_GLOBAL_ENABLED',
  'CLOVER_MERCHANT_ID', 'CLOVER_ACCESS_TOKEN', 'CLOVER_CLIENT_ID', 'CLOVER_CLIENT_SECRET', 'CLOVER_MERCHANT_TOKENS',
];
const DOORDASH = { DOORDASH_DEVELOPER_ID: 'dd-dev', DOORDASH_KEY_ID: 'dd-key', DOORDASH_SIGNING_SECRET: 'ZGQtc2lnbmluZy1zZWNyZXQtZm9yLXRlc3RzLTMyYg==', DOORDASH_PROVIDER_TYPE: 'takatak_test', DOORDASH_WEBHOOK_SECRET: 'dd-hook-secret-not-shown' };
const UBER = { UBER_CLIENT_ID: 'uber-id', UBER_CLIENT_SECRET: 'uber-secret-not-shown' };
const SKIP = { SKIP_JET_API_KEY: 'jet-key-not-shown', SKIP_WEBHOOK_HMAC_SECRET: 'skip-hmac-not-shown' };

const env = (vars: Record<string, string>) => { for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v); };
const get = async (username = 'owner', query = '') => {
  const res = await channels(new Request(`http://hub.local/api/foodhub/channels${query}`, {
    headers: { authorization: `Basic ${Buffer.from(`${username}:${PASSWORD}`).toString('base64')}` },
  }), undefined);
  expect(res.status).toBe(200);
  return res.json();
};
type Card = { channel: ChannelKey; stores: number | null; connection: ReturnType<typeof channelConnection> | null; handoff: Array<{ envKey: string; set: boolean; generated: boolean; value?: string }> };
const card = (body: { channels: Card[] }, channel: ChannelKey) => body.channels.find((c) => c.channel === channel)!;
const store = (channel: ChannelKey, channelStoreId: string, locationCode = 'NDG') => getRepo().upsertStore({
  channel, channelStoreId, locationCode, brandName: 'Test brand', cloverMerchantId: 'TESTMERCH0001', autoAccept: true, online: true, meta: {},
});
const recent = () => new Date(Date.now() - 3600_000).toISOString();

beforeEach(() => {
  for (const k of PLATFORM_ENV) vi.stubEnv(k, undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubEnv('SESSION_SECRET', undefined);
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 })));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const facts = (over: Partial<ConnectionFacts> = {}): ConnectionFacts => ({
  channel: 'doordash', label: 'DoorDash', configured: true, canSend: true, missing: [], liveEnabled: true, inboundMissing: [],
  stores: 2, lastOrderAt: recent(), receiving: true, cloverConfigured: true, ...over,
});

describe('channelConnection: the badge follows the facts', () => {
  it('"Live" only when keys, webhook secret, live switch, a linked store and a recent order are all there', () => {
    const c = channelConnection(facts());
    expect(c).toMatchObject({ state: 'live', tone: 'go', labelEn: 'Live', nextEn: null, nextFr: null });
    expect(c.checks.map((k) => [k.key, k.ok])).toEqual([['keys', true], ['inbound', true], ['live', true], ['stores', true], ['orders', true]]);
  });

  it('each missing piece gives its own state, never "Live", and names what to do', () => {
    const cases: Array<[Partial<ConnectionFacts>, string, RegExp]> = [
      [{ configured: false, canSend: false, missing: ['DOORDASH_PROVIDER_TYPE'], receiving: false, lastOrderAt: null }, 'needs_setup', /DOORDASH_PROVIDER_TYPE/],
      [{ configured: false, canSend: false, missing: ['DOORDASH_KEY_ID'] }, 'receiving_only', /DOORDASH_KEY_ID/],
      [{ inboundMissing: ['DOORDASH_WEBHOOK_SECRET'] }, 'cannot_receive', /DOORDASH_WEBHOOK_SECRET/],
      [{ liveEnabled: false, canSend: false }, 'not_live', /LIVE_CONNECTORS_GLOBAL_ENABLED=true/],
      [{ canSend: false }, 'blocked', /note/],
      [{ stores: 0 }, 'no_store', /Add a store/],
      [{ lastOrderAt: null, receiving: false }, 'no_order_yet', /webhook address/],
      [{ receiving: false }, 'quiet', /webhook inbox/],
    ];
    for (const [over, state, next] of cases) {
      const c = channelConnection(facts(over));
      expect(c.state, state).toBe(state);
      expect(c.tone, state).not.toBe('go');
      expect(c.labelEn, state).not.toBe('Live');
      expect(c.nextEn, state).toMatch(next);
      expect(c.nextFr, state).toBeTruthy();
    }
  });

  it('Uber Eats with no store points at "Connect Uber Eats"', () => {
    const c = channelConnection(facts({ channel: 'uber_eats', label: 'Uber Eats', stores: 0 }));
    expect(c.nextEn).toContain('Connect Uber Eats');
    expect(c.nextFr).toContain('Brancher Uber Eats');
  });

  it('through Clover: linked only when Clover is connected', () => {
    const linked = channelConnection(facts({ viaClover: true, configured: true, canSend: false }));
    expect(linked).toMatchObject({ state: 'via_clover', tone: 'info', nextEn: null });
    const broken = channelConnection(facts({ viaClover: true, configured: true, canSend: false, cloverConfigured: false }));
    expect(broken).toMatchObject({ state: 'via_clover_no_clover', tone: 'stop' });
    expect(broken.nextEn).toContain('Connect Clover');
    expect(broken.checks.find((k) => k.key === 'clover')?.ok).toBe(false);
  });

  it('Too Good To Go stays optional / inbound only', () => {
    expect(channelConnection(facts({ channel: 'tgtg', label: 'Too Good To Go', configured: false, canSend: false })).state).toBe('optional');
    expect(channelConnection(facts({ channel: 'tgtg', label: 'Too Good To Go', canSend: false })).state).toBe('inbound_only');
  });

  it('each platform’s text names only itself', () => {
    const others: Record<string, RegExp> = { doordash: /Uber|Skip|Too Good/i, uber_eats: /DoorDash|Skip|Too Good/i, skip: /Uber|DoorDash|Too Good/i };
    const labels: Record<string, string> = { doordash: 'DoorDash', uber_eats: 'Uber Eats', skip: 'SkipTheDishes' };
    for (const channel of ['doordash', 'uber_eats', 'skip'] as const) {
      for (const over of [{}, { stores: 0 }, { lastOrderAt: null, receiving: false }, { receiving: false }, { configured: false, canSend: false, missing: ['X_KEY'] }, { inboundMissing: ['X_SECRET'] }, { viaClover: true }]) {
        const c = channelConnection(facts({ channel, label: labels[channel], ...over }));
        const text = [c.labelEn, c.labelFr, c.nextEn, c.nextFr, ...c.checks.flatMap((k) => [k.en, k.fr])].join(' ');
        expect(text, `${channel} ${JSON.stringify(over)}`).not.toMatch(others[channel]);
      }
    }
  });
});

describe('inboundSecretMissing: can the platform’s webhooks be checked?', () => {
  it('names the secret to add, and accepts any key the adapter checks with', () => {
    expect(inboundSecretMissing('doordash', {})).toEqual(['DOORDASH_WEBHOOK_SECRET']);
    expect(inboundSecretMissing('doordash', { DOORDASH_WEBHOOK_SECRET: 'x' })).toEqual([]);
    expect(inboundSecretMissing('uber_eats', {})).toEqual(['UBER_WEBHOOK_SIGNING_KEY']);
    expect(inboundSecretMissing('uber_eats', { UBER_CLIENT_SECRET: 'x' })).toEqual([]); // older Uber apps sign with the client secret
    expect(inboundSecretMissing('skip', {})).toEqual(['SKIP_WEBHOOK_HMAC_SECRET']);
    expect(inboundSecretMissing('skip', { SKIP_WEBHOOK_API_KEY: 'x' })).toEqual([]);
  });
});

describe('/api/foodhub/channels: connection per platform', () => {
  it('nothing set: every platform needs setup, with the missing settings named, and nothing reads "Live"', async () => {
    const body = await get();
    for (const channel of ['uber_eats', 'doordash', 'skip'] as const) {
      const c = card(body, channel);
      expect(c.connection?.state, channel).toBe('needs_setup');
      expect(c.stores, channel).toBe(0);
    }
    expect(card(body, 'doordash').connection?.checks[0].en).toContain('DOORDASH_DEVELOPER_ID');
    expect(card(body, 'uber_eats').connection?.nextEn).toContain('UBER_CLIENT_ID');
    expect(card(body, 'skip').connection?.nextEn).toContain('SKIP_JET_API_KEY');
    expect(card(body, 'tgtg').connection?.state).toBe('optional');
  });

  it('keys and live switch alone are not a connection: no store, then no order, then live', async () => {
    env({ ...DOORDASH, LIVE_CONNECTORS_GLOBAL_ENABLED: 'true' });
    expect(card(await get(), 'doordash').connection).toMatchObject({ state: 'no_store', tone: 'wait' });

    await store('doordash', 'dd-store-1');
    const waiting = card(await get(), 'doordash');
    expect(waiting.stores).toBe(1);
    expect(waiting.connection).toMatchObject({ state: 'no_order_yet', tone: 'info' });

    await recordLastOrder('doordash', recent());
    expect(card(await get(), 'doordash').connection).toMatchObject({ state: 'live', tone: 'go', nextEn: null });

    // Another platform's store or order never makes this one look connected.
    expect(card(await get(), 'uber_eats').connection?.state).toBe('needs_setup');
  });

  it('live switch off: "ready, not live" with the exact setting to change', async () => {
    env(SKIP);
    await store('skip', 'skip-store-1');
    const c = card(await get(), 'skip').connection;
    expect(c).toMatchObject({ state: 'not_live', tone: 'wait' });
    expect(c?.nextEn).toContain('LIVE_CONNECTORS_GLOBAL_ENABLED=true');
  });

  it('Uber Eats keys set, no store connected: the next step is "Connect Uber Eats"', async () => {
    env({ ...UBER, LIVE_CONNECTORS_GLOBAL_ENABLED: 'true' });
    const c = card(await get(), 'uber_eats').connection;
    expect(c?.state).toBe('no_store');
    expect(c?.nextEn).toContain('Connect Uber Eats');
  });

  it('marked "through Clover" while Clover is not connected: not shown as linked', async () => {
    env({ FOODHUB_VIA_CLOVER: 'doordash' });
    expect(card(await get(), 'doordash').connection).toMatchObject({ state: 'via_clover_no_clover', tone: 'stop' });
    env({ CLOVER_MERCHANT_ID: 'TESTMERCH0001', CLOVER_ACCESS_TOKEN: 'clover-token-not-shown' });
    expect(card(await get(), 'doordash').connection).toMatchObject({ state: 'via_clover', tone: 'info' });
  });

  it('a location manager counts only their own stores', async () => {
    env({ ...DOORDASH, LIVE_CONNECTORS_GLOBAL_ENABLED: 'true' });
    await getRepo().saveUser({ username: 'ndg-manager', name: 'Test manager', role: 'manager', locations: ['NDG'], active: true, passwordHash: hashPassword(PASSWORD) });
    await store('doordash', 'dd-mtl-1', 'MTL');
    expect(card(await get('ndg-manager'), 'doordash')).toMatchObject({ stores: 0, connection: { state: 'no_store' } });
    expect(card(await get('owner'), 'doordash').stores).toBe(1);
  });

  it('the store list cannot be read: no connection status at all, rather than "no store linked"', async () => {
    env({ ...DOORDASH, LIVE_CONNECTORS_GLOBAL_ENABLED: 'true' });
    const repo = getRepo();
    const spy = vi.spyOn(repo, 'listStores').mockRejectedValue(new Error('database unreachable'));
    try {
      const c = card(await get(), 'doordash');
      expect(c.stores).toBeNull();
      expect(c.connection).toBeNull();
    } finally { spy.mockRestore(); }
  });

  it('never returns a secret value in the connection text, and says which secrets Food Hub creates itself', async () => {
    env({ ...DOORDASH, ...UBER, ...SKIP, LIVE_CONNECTORS_GLOBAL_ENABLED: 'true' });
    const body = await get();
    const text = JSON.stringify(body.channels.map((c: Card) => c.connection));
    for (const secret of ['dd-hook-secret-not-shown', 'uber-secret-not-shown', 'jet-key-not-shown', 'skip-hmac-not-shown', DOORDASH.DOORDASH_SIGNING_SECRET]) expect(text).not.toContain(secret);
    const skip = card(body, 'skip').handoff;
    expect(skip.find((h) => h.envKey === 'SKIP_WEBHOOK_HMAC_SECRET')).toMatchObject({ set: true, generated: true });
    // Food Hub never creates this one: the page must not tell the owner to "run setup" for it.
    expect(skip.find((h) => h.envKey === 'SKIP_ONBOARDING_HMAC_SECRET')).toMatchObject({ set: false, generated: false });
    expect(skip.every((h) => h.value === undefined)).toBe(true);
  });
});

describe('/api/foodhub/channels: the order relay without its token', () => {
  it('says the token is missing instead of showing dots for a token that does not exist', async () => {
    const off = (await get()).relay;
    expect(off.webhookReady).toBe(false);
    expect(off.webhookUrl).toMatch(/\/api\/foodhub\/webhooks\/relay$/);
    expect((await get('owner', '?reveal=1')).relay.webhookUrl).not.toContain('token=');

    env({ FOODHUB_RELAY_SECRET: 'relay-secret-not-shown-by-default' });
    const on = (await get()).relay;
    expect(on.webhookReady).toBe(true);
    expect(on.webhookUrl).toContain('token=••••••••');
    expect((await get('owner', '?reveal=1')).relay.webhookUrl).toContain('token=relay-secret-not-shown-by-default');
  });
});
