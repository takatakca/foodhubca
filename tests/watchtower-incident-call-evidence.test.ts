import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET as getCallReceipts } from '../app/api/foodhub/messages/call-receipts/route';
import { GET as getCallStatus } from '../app/api/foodhub/messages/call-status/route';
import { GET as getMessageHistory } from '../app/api/foodhub/messages/route';
import { hashPassword, sessionCookieFor } from '../lib/foodhub/auth';
import { enrollDevice } from '../lib/foodhub/identity/devices';
import { OUTBOX, type OutboxEntry } from '../lib/foodhub/notify';
import { getRepo } from '../lib/foodhub/repo';
import { INCIDENTS } from '../lib/foodhub/watch/engine';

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
