import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getCallReceipts } from '../app/api/foodhub/messages/call-receipts/route';
import { GET as getCallStatus } from '../app/api/foodhub/messages/call-status/route';
import { GET as getMessageHistory } from '../app/api/foodhub/messages/route';
import { hashPassword, sessionCookieFor } from '../lib/foodhub/auth';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import { OUTBOX, type OutboxEntry } from '../lib/foodhub/notify';
import { getRepo } from '../lib/foodhub/repo';
import { INCIDENTS } from '../lib/foodhub/watch/engine';
import type { Incident } from '../lib/foodhub/watch/types';

const incidentId = '405d7552-025b-8417-915f-2cea49cec634';
const otherIncidentId = 'ba7bc1b3-9021-835a-b02a-f686ab991a89';
const oldReceiptId = '00000000-0000-4000-8000-000000000001';
const oldTime = '2026-11-28T21:02:14.000Z';
const password = 'fixture-watchtower-receipt-password';
const account = `AC${'1'.repeat(32)}`;
const sid = `CA${'a'.repeat(32)}`;
const otherSid = `CA${'b'.repeat(32)}`;
const twilio = 'https://twilio.example.test';
const fetchMock = vi.fn<typeof fetch>();

const basic = (username: string) => ({ authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` });
const request = (path: string, headers: HeadersInit = basic('owner')) => new Request(`https://hub.example.test/api/foodhub/messages${path}`, { headers });
const receiptsRequest = (headers?: HeadersInit, query = `?incidentId=${incidentId}`) => getCallReceipts(request(`/call-receipts${query}`, headers), undefined);

function callReceipt(id: string, key: string, patch: Partial<OutboxEntry> = {}) {
  const data: OutboxEntry = {
    id, at: oldTime, channel: 'call', to: '+15145550124', purpose: 'alert_kitchen', ok: true,
    message: 'Private provider message', preview: 'Private voice script', ref: sid, incidentId, ...patch,
  };
  return { id, key, at: data.at, data };
}

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('DASHBOARD_PASSWORD', password);
  vi.stubEnv('SESSION_SECRET', 'fixture-watchtower-receipt-session-secret');
  vi.stubEnv('TWILIO_ACCOUNT_SID', account);
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'fixture-twilio-token');
  vi.stubEnv('TWILIO_BASE_URL', twilio);
  vi.stubGlobal('__foodhubMem', undefined);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('finds the exact incident receipt beyond the global history and only reads its provider result on demand', async () => {
  const repo = getRepo();
  await repo.putDocs(OUTBOX, [
    callReceipt(oldReceiptId, incidentId),
    ...Array.from({ length: 301 }, () => callReceipt(crypto.randomUUID(), otherIncidentId, {
      at: '2026-11-28T22:00:00.000Z', ref: otherSid, incidentId: otherIncidentId,
    })),
    callReceipt(crypto.randomUUID(), incidentId, { incidentId: otherIncidentId }),
    callReceipt(crypto.randomUUID(), otherIncidentId),
    callReceipt(crypto.randomUUID(), incidentId, { channel: 'sms' }),
    callReceipt(crypto.randomUUID(), incidentId, { purpose: 'test' }),
    callReceipt(crypto.randomUUID(), incidentId, { ref: 'simulated' }),
    callReceipt(crypto.randomUUID(), incidentId, { uncertain: true }),
    callReceipt(crypto.randomUUID(), incidentId, { ok: false }),
  ]);

  const globalHistory = await (await getMessageHistory(request(''), undefined)).json();
  expect(globalHistory.messages).toHaveLength(300);
  expect(globalHistory.messages.every((row: OutboxEntry) => row.id !== oldReceiptId)).toBe(true);

  const response = await receiptsRequest();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ ok: true, receipts: [{ id: oldReceiptId, at: oldTime, to: '+1••••••0124' }] });
  expect(fetchMock).not.toHaveBeenCalled();

  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'no-answer', to: '+15145550124' }));
  const status = await getCallStatus(request(`/call-status?id=${oldReceiptId}`), undefined);
  expect(await status.json()).toEqual({ ok: true, status: 'no-answer' });
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${twilio}/2010-04-01/Accounts/${account}/Calls/${sid}.json`, expect.objectContaining({ method: 'GET' }));

  vi.stubEnv('TWILIO_AUTH_TOKEN', undefined);
  expect(await (await receiptsRequest()).json()).toEqual({ ok: true, receipts: [{
    id: oldReceiptId, at: oldTime, to: '+1••••••0124',
    outcome: { status: 'no-answer', verifiedAt: expect.any(String) },
  }] });
  expect(await (await getCallStatus(request(`/call-status?id=${oldReceiptId}`), undefined)).json()).toEqual({ ok: true, status: 'no-answer' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('keeps pending replies live and stores one terminal observation for concurrent checks', async () => {
  const repo = getRepo();
  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, incidentId)]);
  const check = () => getCallStatus(request(`/call-status?id=${oldReceiptId}`), undefined);
  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'ringing' }));
  expect(await (await check()).json()).toEqual({ ok: true, status: 'ringing' });
  expect(await (await receiptsRequest()).json()).toEqual({ ok: true, receipts: [{ id: oldReceiptId, at: oldTime, to: '+1••••••0124' }] });

  fetchMock.mockImplementation(async () => Response.json({ sid, status: 'completed' }));
  const checks = await Promise.all([check(), check()]);
  for (const response of checks) expect(await response.json()).toEqual({ ok: true, status: 'completed' });
  const history = await (await receiptsRequest()).json();
  expect(history.receipts).toEqual([{ id: oldReceiptId, at: oldTime, to: '+1••••••0124', outcome: {
    status: 'completed', verifiedAt: expect.any(String),
  } }]);
  const proofs = await repo.listDocs('watchtower_call_outcomes');
  expect(proofs.map(({ data }) => data)).toEqual([history.receipts[0].outcome]);
  const count = fetchMock.mock.calls.length;
  expect(await (await check()).json()).toEqual({ ok: true, status: 'completed' });
  expect(await (await receiptsRequest()).json()).toEqual(history);
  expect(fetchMock).toHaveBeenCalledTimes(count);
});

it('does not attach a terminal reply to a receipt that changed during or after verification', async () => {
  const repo = getRepo();
  const original = callReceipt(oldReceiptId, incidentId);
  const replacement = callReceipt(oldReceiptId, incidentId, { ref: otherSid, to: '+15145550125' });
  await repo.putDocs(OUTBOX, [original]);
  const check = () => getCallStatus(request(`/call-status?id=${oldReceiptId}`), undefined);
  fetchMock.mockImplementationOnce(async () => {
    await repo.putDocs(OUTBOX, [replacement]);
    return Response.json({ sid, status: 'no-answer' });
  });
  expect((await check()).status).toBe(502);
  expect((await (await receiptsRequest()).json()).receipts[0]).not.toHaveProperty('outcome');

  fetchMock.mockResolvedValueOnce(Response.json({ sid: otherSid, status: 'busy' }));
  expect(await (await check()).json()).toEqual({ ok: true, status: 'busy' });
  expect((await (await receiptsRequest()).json()).receipts[0].outcome.status).toBe('busy');
  await repo.putDocs(OUTBOX, [original]);
  expect((await (await receiptsRequest()).json()).receipts[0]).not.toHaveProperty('outcome');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('can reread terminal proof after a lost write response', async () => {
  const repo = getRepo();
  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, incidentId)]);
  const insert = repo.insertDocIfNew.bind(repo);
  vi.spyOn(repo, 'insertDocIfNew').mockImplementationOnce(async (collection, proof) => {
    await insert(collection, proof);
    throw new Error('Fixture interrupted proof write response');
  });
  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'failed' }));
  const check = () => getCallStatus(request(`/call-status?id=${oldReceiptId}`), undefined);
  expect(await (await check()).json()).toEqual({ ok: true, status: 'failed' });
  expect(await (await check()).json()).toEqual({ ok: true, status: 'failed' });
  expect((await (await receiptsRequest()).json()).receipts[0].outcome.status).toBe('failed');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('reports a confirmed provider answer without a saved timestamp when the proof cannot be written', async () => {
  const repo = getRepo();
  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, incidentId)]);
  vi.spyOn(repo, 'insertDocIfNew').mockRejectedValueOnce(new Error('Fixture proof store unavailable'));
  const check = () => getCallStatus(request(`/call-status?id=${oldReceiptId}&includeOutcome=1`), undefined);
  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'completed' }));
  expect(await (await check()).json()).toEqual({ ok: true, status: 'completed' });
  expect((await (await receiptsRequest()).json()).receipts[0]).not.toHaveProperty('outcome');
  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'completed' }));
  const verified = await (await check()).json();
  expect(verified.outcome).toEqual({ status: 'completed', verifiedAt: expect.any(String) });
  expect((await (await receiptsRequest()).json()).receipts[0].outcome).toEqual(verified.outcome);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('restricts an incident-specific check and returns only its exact durable observation on request', async () => {
  const repo = getRepo();
  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, incidentId)]);
  const check = (incident: string) => getCallStatus(request(`/call-status?id=${oldReceiptId}&incidentId=${incident}&includeOutcome=1`), undefined);
  expect((await check(otherIncidentId)).status).toBe(404);
  expect((await check('invalid')).status).toBe(400);
  expect(fetchMock).not.toHaveBeenCalled();

  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'busy' }));
  const verified = await (await check(incidentId)).json();
  expect(verified).toEqual({ ok: true, status: 'busy', outcome: { status: 'busy', verifiedAt: expect.any(String) } });
  expect((await (await receiptsRequest()).json()).receipts[0].outcome).toEqual(verified.outcome);
  const globalHistory = await (await getMessageHistory(request('?includeOutcome=1'), undefined)).json();
  expect(globalHistory.messages[0].outcome).toEqual(verified.outcome);

  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, otherIncidentId, { incidentId: otherIncidentId })]);
  expect((await check(incidentId)).status).toBe(404);
  expect((await (await receiptsRequest()).json()).receipts).toEqual([]);
  expect((await (await receiptsRequest(undefined, `?incidentId=${otherIncidentId}`)).json()).receipts[0]).not.toHaveProperty('outcome');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('denies anonymous, manager, scoped owner and tablet sessions before reading receipts', async () => {
  const repo = getRepo();
  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, incidentId)]);
  const passwordHash = hashPassword(password);
  await repo.saveUser({ username: 'manager', name: 'Manager', role: 'manager', locations: [], active: true, passwordHash });
  await repo.saveUser({ username: 'scoped-owner', name: 'Scoped owner', role: 'owner', locations: ['FIXTURE'], active: true, passwordHash });
  const owner = await repo.saveUser({ username: 'tablet-owner', name: 'Tablet owner', role: 'owner', locations: [], active: true, passwordHash });
  const { device } = await enrollDevice({ name: 'Fixture tablet', locationCode: 'FIXTURE' }, { username: 'owner', name: 'Owner', source: 'dashboard' });
  const cookie = (await sessionCookieFor(owner, 'pin', device.id)).split(';')[0];
  const listDocs = vi.spyOn(repo, 'listDocs');

  for (const [headers, expected] of [[{}, 401], [basic('manager'), 403], [basic('scoped-owner'), 403], [{ cookie }, 403]] as const) {
    const response = await receiptsRequest(headers);
    expect(response.status).toBe(expected);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).not.toHaveProperty('receipts');
  }
  expect(listDocs).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('rejects invalid incident identifiers and returns an empty list when no call receipt matches', async () => {
  expect((await receiptsRequest(undefined, `?sid=${sid}`)).status).toBe(400);
  expect((await receiptsRequest(undefined, '?incidentId=invalid')).status).toBe(400);
  expect(await (await receiptsRequest()).json()).toEqual({ ok: true, receipts: [] });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('shows the same terminal proof immediately and when the owner reopens message history', async () => {
  const repo = getRepo();
  const secondId = '00000000-0000-4000-8000-000000000002';
  await repo.putDocs(OUTBOX, [
    callReceipt(oldReceiptId, incidentId),
    callReceipt(secondId, otherIncidentId, { incidentId: otherIncidentId, ref: otherSid }),
  ]);
  const check = () => getCallStatus(request(`/call-status?id=${oldReceiptId}&includeOutcome=1`), undefined);
  const history = (headers?: HeadersInit) => getMessageHistory(request('?includeOutcome=1', headers), undefined).then((response) => response.json());

  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'ringing' }));
  expect(await (await check()).json()).toEqual({ ok: true, status: 'ringing' });
  expect((await history()).messages[0]).not.toHaveProperty('outcome');

  fetchMock.mockResolvedValueOnce(Response.json({ sid, status: 'no-answer' }));
  const proof = { status: 'no-answer', verifiedAt: expect.any(String) };
  const observed = await (await check()).json();
  expect(observed).toEqual({ ok: true, status: 'no-answer', outcome: proof });
  const entries = (await history()).messages;
  const saved = entries.find((entry: OutboxEntry) => entry.id === oldReceiptId);
  expect(entries.find((entry: OutboxEntry) => entry.id === secondId)).not.toHaveProperty('outcome');
  expect(saved).toMatchObject({ id: oldReceiptId, to: '+1••••••0124', outcome: observed.outcome });
  expect((await (await getMessageHistory(request(''), undefined)).json()).messages[0]).not.toHaveProperty('outcome');
  expect(await (await check()).json()).toEqual(observed);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  const passwordHash = hashPassword(password);
  await repo.saveUser({ username: 'manager', name: 'Manager', role: 'manager', locations: [], active: true, passwordHash });
  await repo.saveUser({ username: 'scoped-owner', name: 'Scoped owner', role: 'owner', locations: ['FIXTURE'], active: true, passwordHash });
  const owner = await repo.saveUser({ username: 'tablet-owner', name: 'Tablet owner', role: 'owner', locations: [], active: true, passwordHash });
  const { device } = await enrollDevice({ name: 'Fixture tablet', locationCode: 'FIXTURE' }, { username: 'owner', name: 'Owner', source: 'dashboard' });
  const cookie = (await sessionCookieFor(owner, 'pin', device.id)).split(';')[0];
  await repo.putDocs(INCIDENTS, [{ id: incidentId, at: oldTime, data: { locationCode: 'FIXTURE' } }]);
  const reads = vi.spyOn(repo, 'listDocs');
  for (const headers of [basic('manager'), basic('scoped-owner'), { cookie }]) {
    const { messages } = await history(headers);
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.every((entry: OutboxEntry) => !('outcome' in entry))).toBe(true);
  }
  expect(reads.mock.calls.some(([collection]) => collection === 'watchtower_call_outcomes')).toBe(false);

  await repo.putDocs(OUTBOX, [callReceipt(oldReceiptId, incidentId, { ref: otherSid })]);
  expect((await history()).messages[0]).not.toHaveProperty('outcome');
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

describe('private comparison of the first screen call destination', () => {
  const shared = '+14165550124';
  const kitchen = '+15145550124'; // Same visible mask as the shared line.
  const location = 'FIXTURE_KITCHEN';
  const query = `/call-status?receiptId=${oldReceiptId}&incidentId=${incidentId}&compareDestination=1`;
  const compare = (headers?: HeadersInit) => getCallStatus(request(query, headers), undefined);
  const receipt = (patch: Partial<OutboxEntry> = {}) => callReceipt(oldReceiptId, incidentId, { to: '+1••••••0124', ...patch });
  const providerCall = (to?: unknown, patch: Record<string, unknown> = {}) => Response.json({
    sid, account_sid: account, direction: 'outbound-api', status: 'completed', to, from: '+15145550199', ...patch,
  });
  const settings = (screenAlertPhone: string | null) => getRepo().setKv('watch:settings', { screenAlertPhone });
  const catalog = (phone: string | null, active = true) => getRepo().setKv('catalog', { locations: [
    { code: location, name: 'Fixture kitchen', address: '', active, phone },
    { code: 'OTHER_FIXTURE', name: 'Other kitchen', address: '', active: true, phone: shared },
  ] });

  async function incident(patch: Partial<Incident> = {}) {
    const data: Incident = {
      id: incidentId, key: 'device_offline:fixture-tablet', kind: 'device_offline', severity: 'critical', status: 'resolved',
      locationCode: location, openedAt: oldTime, updatedAt: oldTime, lastSeenAt: oldTime, level: 1, count: 1,
      title: 'Fixture alert', titleEn: 'Fixture alert', steps: [{ at: oldTime, kind: 'opened' }], ...patch,
    };
    await getRepo().putDocs(INCIDENTS, [{ id: incidentId, key: data.key, at: data.openedAt, data }]);
  }

  beforeEach(async () => {
    await incident();
    await catalog(kitchen);
    await settings(shared);
    await getRepo().putDocs(OUTBOX, [receipt()]);
  });

  async function checkResult(response: Response, result: string, source: string | null) {
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const json = await response.json();
    expect(json).toEqual({ ok: true, destination: { result, source, checkedAt: expect.any(String) } });
    expect(Number.isFinite(Date.parse(json.destination.checkedAt))).toBe(true);
  }

  it.each([
    { kind: 'device_offline', purpose: 'alert_kitchen', configured: shared, to: shared, result: 'matches', source: 'shared' },
    { kind: 'screen_down', purpose: 'alert_shared_screen', configured: shared, to: kitchen, result: 'differs', source: 'shared' },
    { kind: 'screen_waiting', purpose: 'alert_kitchen', configured: null, to: kitchen, result: 'matches', source: 'kitchen' },
    { kind: 'screen_down', purpose: 'alert_shared_screen', configured: null, to: shared, result: 'differs', source: 'kitchen' },
  ] as const)('compares the complete number with the current $source line for $kind ($result)', async (fixture) => {
    const repo = getRepo();
    await incident({ kind: fixture.kind, key: fixture.kind + ':fixture' });
    await repo.putDocs(OUTBOX, [receipt({ purpose: fixture.purpose })]);
    await settings(fixture.configured);
    const write = vi.spyOn(repo, 'putDocs');
    const insert = vi.spyOn(repo, 'insertDocIfNew');
    const save = vi.spyOn(repo, 'setKv');
    const log = vi.spyOn(repo, 'addActivity');
    fetchMock.mockResolvedValueOnce(providerCall(fixture.to));
    await checkResult(await compare(), fixture.result, fixture.source);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${twilio}/2010-04-01/Accounts/${account}/Calls/${sid}.json`,
      expect.objectContaining({ method: 'GET', redirect: 'error' }));
    for (const writer of [write, insert, save, log]) expect(writer).not.toHaveBeenCalled();
    expect(await repo.listDocs(OUTBOX)).toEqual([receipt({ purpose: fixture.purpose })]);
    expect(await repo.listDocs('watchtower_call_outcomes')).toEqual([]);
  });

  it('requires its incident ID and checks account-wide owner access before any provider read', async () => {
    const repo = getRepo();
    const passwordHash = hashPassword(password);
    await repo.saveUser({ username: 'scoped', name: 'Scoped', role: 'owner', locations: [location], active: true, passwordHash });
    await repo.saveUser({ username: 'manager', name: 'Manager', role: 'manager', locations: [], active: true, passwordHash });
    const owner = await repo.saveUser({ username: 'tablet', name: 'Tablet', role: 'owner', locations: [], active: true, passwordHash });
    const { device } = await enrollDevice({ name: 'Fixture tablet', locationCode: location }, { username: 'owner', name: 'Owner', source: 'dashboard' });
    const cookie = (await sessionCookieFor(owner, 'pin', device.id)).split(';')[0];
    for (const [headers, code] of [[{}, 401], [basic('scoped'), 403], [basic('manager'), 403], [{ cookie }, 403]] as const) {
      expect((await compare(headers)).status).toBe(code);
    }
    expect((await getCallStatus(request(`/call-status?receiptId=${oldReceiptId}&compareDestination=1`), undefined)).status).toBe(400);
    expect((await getCallStatus(request(query.replace(incidentId, otherIncidentId)), undefined)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps comparison requests and the older status route from accepting one another’s identifiers', async () => {
    const repo = getRepo();
    const read = vi.spyOn(repo, 'getDoc');
    const insert = vi.spyOn(repo, 'insertDocIfNew');
    for (const path of [
      query.replace('&compareDestination=1', ''),
      query.replace('receiptId=', 'id='),
      query + `&id=${oldReceiptId}`,
    ]) {
      expect((await getCallStatus(request(path), undefined)).status).toBe(400);
    }
    expect(read).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('excludes later recipients, unrelated orders, uncertain calls and mismatched stored incident IDs before any provider read', async () => {
    const repo = getRepo();
    for (const patch of [{ purpose: 'alert_owner' }, { purpose: 'alert_support' }, { purpose: 'alert' }, { ok: false }, { uncertain: true }, { ref: 'simulated' }]) {
      await repo.putDocs(OUTBOX, [receipt(patch)]);
      expect((await compare()).status).toBe(404);
    }
    await repo.putDocs(OUTBOX, [receipt()]);
    await incident({ kind: 'order_unaccepted', key: 'order_unaccepted:fixture' });
    expect((await compare()).status).toBe(404);
    await incident({ id: otherIncidentId });
    expect((await compare()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not substitute a different kitchen when the configured destination is absent or invalid', async () => {
    await settings(null);
    for (const missing of [null, 'not-a-number']) {
      await catalog(missing);
      await checkResult(await compare(), 'unavailable', null);
    }
    await catalog(kitchen, false);
    await checkResult(await compare(), 'unavailable', null);
    await catalog(kitchen);
    await settings('sip:14165550124@example.test');
    await checkResult(await compare(), 'unavailable', null);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['watch:settings', 'catalog'] as const)('does not compare or select a fallback after a failed %s read', async (key) => {
    const repo = getRepo();
    const read = repo.getKv.bind(repo);
    vi.spyOn(repo, 'getKv').mockImplementation(async (requested) => {
      if (requested === key) throw new Error('Private fixture data ' + kitchen);
      return read(requested);
    });
    const response = await compare();
    expect(response.status).toBe(502);
    const json = await response.json();
    expect(json).toMatchObject({ ok: false });
    expect(json).not.toHaveProperty('destination');
    expect(JSON.stringify(json)).not.toContain(kitchen);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not infer a destination from a redacted, missing or non-telephone provider To', async () => {
    for (const to of [undefined, '+1••••••0124', 'client:fixture', 'sip:14165550124@example.test']) {
      fetchMock.mockResolvedValueOnce(providerCall(to));
      await checkResult(await compare(), 'unavailable', 'shared');
    }
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET', 'GET', 'GET']);
  });

  it.each(['shared configuration', 'kitchen fallback', 'source with the same number', 'receipt', 'incident'] as const)('discards a result if the %s changes during the provider read', async (change) => {
    if (change === 'kitchen fallback') await settings(null);
    if (change === 'source with the same number') await catalog(shared);
    fetchMock.mockImplementationOnce(async () => {
      if (change === 'shared configuration') await settings(kitchen);
      if (change === 'kitchen fallback') await catalog(shared);
      if (change === 'source with the same number') await settings(null);
      if (change === 'receipt') await getRepo().putDocs(OUTBOX, [receipt({ ref: otherSid })]);
      if (change === 'incident') await incident({ locationCode: 'OTHER_FIXTURE' });
      return providerCall(shared);
    });
    const response = await compare();
    expect(response.status).toBe(502);
    const json = await response.json();
    expect(json).toMatchObject({ ok: false });
    expect(json).not.toHaveProperty('destination');
    expect(await getRepo().listDocs('watchtower_call_outcomes')).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the destination on demand even with a cached terminal status and preserves the normal route response', async () => {
    const repo = getRepo();
    const status = () => getCallStatus(request(`/call-status?id=${oldReceiptId}&incidentId=${incidentId}`), undefined);
    fetchMock.mockResolvedValueOnce(providerCall(shared));
    expect(await (await status()).json()).toEqual({ ok: true, status: 'completed' });
    const before = await repo.listDocs('watchtower_call_outcomes');
    expect(before).toHaveLength(1);
    fetchMock.mockResolvedValueOnce(providerCall(kitchen));
    await checkResult(await compare(), 'differs', 'shared');
    expect(await (await status()).json()).toEqual({ ok: true, status: 'completed' });
    expect(await repo.listDocs('watchtower_call_outcomes')).toEqual(before);
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'GET']);
  });

  it('gives a generic failure when Twilio cannot establish the recorded call without storing details', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ message: shared }, { status: 503 }))
      .mockResolvedValueOnce(providerCall(shared, { sid: otherSid }))
      .mockResolvedValueOnce(providerCall(shared, { account_sid: `AC${'2'.repeat(32)}` }))
      .mockResolvedValueOnce(providerCall(shared, { direction: 'inbound' }))
      .mockRejectedValueOnce(new Error('Fixture timeout for ' + shared));
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await compare();
      expect(response.status).toBe(502);
      const json = await response.json();
      expect(json).toMatchObject({ ok: false });
      expect(json).not.toHaveProperty('destination');
      expect(JSON.stringify(json)).not.toContain(shared);
    }
    expect(await getRepo().listDocs('watchtower_call_outcomes')).toEqual([]);
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(Array(5).fill('GET'));
  });
});
