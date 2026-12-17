// Native tablet app pairing: one-time code → enrolled device (same cookie as a browser tablet),
// plus the tablet-safe live channels view. Memory repo (tests run without Supabase).
import { describe, expect, it } from 'vitest';
import { POST as pair } from '../app/api/foodhub/devices/pair/route';
import { GET as kitchenChannels } from '../app/api/foodhub/kitchen/channels/route';
import { getDevice } from '../lib/foodhub/identity/devices';
import { createPairCode, normalizePairCode, PAIR_CODE_LENGTH, redeemPairCode } from '../lib/foodhub/identity/pairing';
import { getRepo } from '../lib/foodhub/repo';

const actor = { username: 'owner', name: 'Fixture owner', source: 'dashboard' as const };
const location = 'NDG_MAIN';

function pairRequest(code: string) {
  return new Request('http://127.0.0.1/api/foodhub/devices/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}

describe('tablet pairing codes', () => {
  it('normalizes what a person types', () => {
    expect(normalizePairCode(' ab3d-ef7g ')).toBe('AB3DEF7G');
    expect(normalizePairCode(null)).toBe('');
  });

  it('redeems once, enrols the tablet, then refuses the same code', async () => {
    const { code } = await createPairCode({ name: 'Tablette native test', locationCode: location }, actor);
    expect(code).toHaveLength(PAIR_CODE_LENGTH);
    const first = await redeemPairCode(code.toLowerCase());
    expect(first?.device.locationCode).toBe(location);
    expect(first?.cookie).toContain('takatak_device=');
    expect((await getDevice(first!.device.id))?.name).toBe('Tablette native test');
    expect(await redeemPairCode(code)).toBeNull();
  });

  it('refuses unknown and expired codes', async () => {
    expect(await redeemPairCode('ZZZZZZZZ')).toBeNull();
    const past = Date.now() - 16 * 60_000;
    const { code } = await createPairCode({ name: 'Expirée', locationCode: location }, actor, past);
    expect(await redeemPairCode(code)).toBeNull();
  });

  it('the pair route returns the device token for the native app, 401 on a bad code', async () => {
    const { code } = await createPairCode({ name: 'Route test', locationCode: location }, actor);
    const res = await pair(pairRequest(code));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.device.locationCode).toBe(location);
    expect(typeof body.deviceToken).toBe('string');
    expect(body.deviceToken.length).toBeGreaterThan(20);
    expect(res.headers.get('set-cookie')).toContain('takatak_device=');
    const again = await pair(pairRequest(code));
    expect(again.status).toBe(401);
  });

  it('kitchen channels: enrolled tablet sees its kitchen only, anonymous gets 401', async () => {
    await getRepo().upsertStore({
      channel: 'uber_eats', channelStoreId: 'pairing-test-uber', brandName: 'Marque Test',
      locationCode: location, autoAccept: true, online: true, meta: {},
    });
    const { code } = await createPairCode({ name: 'Channels test', locationCode: location }, actor);
    const redeemed = await redeemPairCode(code);
    const cookie = redeemed!.cookie.split(';')[0];
    const res = await kitchenChannels(new Request('http://127.0.0.1/api/foodhub/kitchen/channels', { headers: { cookie } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.location).toBe(location);
    const uber = body.channels.find((c: { key: string }) => c.key === 'uber_eats');
    expect(uber.stores).toBeGreaterThanOrEqual(1);
    expect(uber.online).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(body)).not.toMatch(/secret|token|password/i);
    const anon = await kitchenChannels(new Request('http://127.0.0.1/api/foodhub/kitchen/channels'));
    expect(anon.status).toBe(401);
  });
});
