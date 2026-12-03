import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as channels } from '../app/api/foodhub/channels/route';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo } from '../lib/foodhub/repo';

// Platforms → channels lists the latest platform jobs and the webhook payloads Food Hub could not read. A manager
// limited to some locations sees only their own stores' jobs, and never a raw payload: it cannot be tied to a store
// and can carry another location's customer (same rule as the webhook inbox, lib/foodhub/inbox.ts).

const PASSWORD = 'channels-scope-test-password';
const request = (username: string) => channels(new Request('http://hub.local/api/foodhub/channels', {
  headers: { authorization: `Basic ${Buffer.from(`${username}:${PASSWORD}`).toString('base64')}` },
}), undefined);
const store = (channelStoreId: string, locationCode: string) => getRepo().upsertStore({
  channel: 'uber_eats', channelStoreId, locationCode, brandName: 'Test brand', cloverMerchantId: 'TESTMERCH0001', autoAccept: true, online: true, meta: {},
});
const job = (kind: 'menu_push' | 'webhook_unparsed', request: Record<string, unknown>) => getRepo().addJob({
  kind, channel: 'uber_eats', reference: null, status: kind === 'webhook_unparsed' ? 'error' : 'done', request, result: { reason: 'test' },
});

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', PASSWORD);
  vi.stubEnv('SESSION_SECRET', undefined);
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 })));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('/api/foodhub/channels: jobs and kept payloads follow the location scope', () => {
  it('the owner sees every job and payload; a location manager sees only their stores’ jobs', async () => {
    await getRepo().saveUser({ username: 'ndg-manager', name: 'Test manager', role: 'manager', locations: ['NDG'], active: true, passwordHash: hashPassword(PASSWORD) });
    await store('ndg-store', 'NDG');
    await store('mtl-store', 'MTL');
    await job('menu_push', { channelStoreId: 'ndg-store', storeId: 'x1' });
    await job('menu_push', { channelStoreId: 'mtl-store', storeId: 'x2' });
    await job('menu_push', { note: 'no store on this job' });
    await job('webhook_unparsed', { body: { store_id: 'mtl-store', eater: { first_name: 'Synthetic', phone: '+15550000000' } } });

    const owner = await (await request('owner')).json();
    expect(owner.jobs).toHaveLength(3);
    expect(owner.unparsed).toHaveLength(1);

    const res = await request('ndg-manager');
    expect(res.status).toBe(200);
    const manager = await res.json();
    expect(manager.jobs.map((j: { request: { channelStoreId?: string } }) => j.request.channelStoreId)).toEqual(['ndg-store']);
    expect(manager.unparsed).toEqual([]);
    expect(JSON.stringify(manager)).not.toContain('+15550000000');
  });
});
