import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../app/api/foodhub/users/route';
import { hashPassword } from '../lib/foodhub/auth';
import { getRepo, UserScopeChangedError } from '../lib/foodhub/repo';
import type { FoodHubUser } from '../lib/foodhub/types';

const north = 'TEST_NORTH';
const south = 'TEST_SOUTH';
const inactive = 'TEST_CLOSED';
const password = 'synthetic-team-route-test';
const passwordHash = hashPassword(password);
const member = { username: 'fixture.member', name: 'Fixture member', role: 'operator', locations: [north], active: true, email: 'fixture@example.test' } satisfies Partial<FoodHubUser>;

async function submit(body: Record<string, unknown>, actor = 'owner') {
  return POST(new Request('https://example.test/api/foodhub/users', { method: 'POST', headers: {
    'content-type': 'application/json', authorization: `Basic ${Buffer.from(`${actor}:${password}`).toString('base64')}`,
  }, body: JSON.stringify(body) }), {});
}

beforeEach(async () => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  await getRepo().setKv('catalog', { locations: [north, south, inactive].map(code => ({ code, name: code, address: '', active: code !== inactive })) });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('saving kitchen selections for the team', () => {
  it('keeps all explicit codes, preserves omitted assignments on edit and accepts an intentional all-kitchens selection', async () => {
    const created = await submit({ ...member, locations: [north, south, north] });
    expect(created.status).toBe(200);
    expect((await created.json()).user.locations).toEqual([north, south]);
    expect((await submit({ username: member.username, name: 'Updated member' })).status).toBe(200);
    expect(await getRepo().getUser(member.username)).toMatchObject({ name: 'Updated member', locations: [north, south] });
    expect((await submit({ username: member.username, locations: [] })).status).toBe(200);
    expect((await getRepo().getUser(member.username))?.locations).toEqual([]);
  });

  it('rejects a whole unavailable or malformed selection before creating or changing a person', async () => {
    const repo = getRepo();
    const saved = await repo.saveUser(member);
    const previousActivity = await repo.listActivity();
    for (const locations of [[north, 'UNKNOWN'], [inactive], [''], [42], [null], [{}], north, null, {}]) {
      const rejected = await submit({ username: member.username, name: 'Changed', active: false, locations });
      expect(rejected.status).toBe(400);
      expect((await rejected.json()).ok).toBe(false);
      expect(await repo.getUser(member.username)).toEqual(saved);
    }
    expect((await submit({ ...member, username: 'fixture.new', locations: ['UNKNOWN'] })).status).toBe(400);
    expect(await repo.getUser('fixture.new')).toBeNull();
    expect(await repo.listActivity()).toEqual(previousActivity);
  });

  it('preserves an old kitchen omitted on a profile edit and accepts its deliberate replacement', async () => {
    const repo = getRepo();
    await repo.saveUser({ ...member, locations: ['FORMER_KITCHEN'] });
    expect((await submit({ username: member.username, name: 'Renamed' })).status).toBe(200);
    expect((await repo.getUser(member.username))?.locations).toEqual(['FORMER_KITCHEN']);
    expect((await submit({ username: member.username, locations: [south] })).status).toBe(200);
    expect((await repo.getUser(member.username))?.locations).toEqual([south]);
  });

  it('keeps a limited manager’s defaults and accepts only members wholly in their kitchens', async () => {
    const repo = getRepo();
    const actor = 'fixture.manager';
    await repo.saveUser({ username: actor, name: 'Test manager', role: 'manager', active: true, locations: [north], passwordHash });
    for (const locations of [[north, south], [], [south]]) {
      const previous = await repo.saveUser({ ...member, locations });
      expect((await submit({ username: member.username, locations: [north], name: 'Edited' }, actor)).status).toBe(403);
      expect(await repo.getUser(member.username)).toEqual(previous);
    }
    await repo.saveUser(member);
    expect((await submit({ username: member.username, locations: [south] }, actor)).status).toBe(403);
    expect((await submit({ username: member.username, name: 'Edited' }, actor)).status).toBe(200);
    for (const [username, fields] of [['new.one', {}], ['new.two', { locations: [] }]] as const) {
      const response = await submit({ username, name: 'Fixture', email: `${username}@example.test`, role: 'operator', ...fields }, actor);
      expect(response.status).toBe(200);
      expect((await response.json()).user.locations).toEqual([north]);
    }
  });

  it('asks for a fresh record if the saved kitchens changed before the write', async () => {
    const repo = getRepo();
    const previous = await repo.saveUser(member);
    const moved = await repo.saveUser({ ...member, locations: [south] });
    await expect(repo.saveUser(previous, previous)).rejects.toBeInstanceOf(UserScopeChangedError);
    await expect(repo.saveUser(previous, null)).rejects.toBeInstanceOf(UserScopeChangedError);
    expect(await repo.getUser(member.username)).toEqual(moved);
    const saveUser = repo.saveUser.bind(repo);
    vi.spyOn(repo, 'saveUser').mockImplementationOnce(async (user, expected) => {
      await saveUser({ ...member, locations: [north, south] });
      return saveUser(user, expected);
    });
    const response = await submit({ username: member.username, name: 'Concurrent edit' });
    expect(response.status).toBe(409);
    expect(await repo.getUser(member.username)).toMatchObject({ name: member.name, locations: [north, south] });
  });
});
