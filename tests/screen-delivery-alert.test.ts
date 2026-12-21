import { afterEach, expect, it, vi } from 'vitest';
import { runDry, type DryRun } from '../lib/foodhub/dry-run';
import { saveLocation } from '../lib/foodhub/catalog';
import { listOutbox, maskContact, OUTBOX } from '../lib/foodhub/notify';
import { DEFAULT_RULES } from '../lib/foodhub/watch/types';
import { getRepo } from '../lib/foodhub/repo';
import { actOnIncident, getIncident, listIncidents, runWatch, saveWatchSettings } from '../lib/foodhub/watch/engine';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each(['stalled', 'blank', 'overdue', 'manual'] as const)('handles %s screen delivery and clears on receipt without resending', async (scenario) => {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('ALERT_WEBHOOK_URL', undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline test')));
  await saveWatchSettings({ enabled: true, postToChat: false, aiExplain: false, autoTextLateCustomers: false },
    { username: 'owner', name: 'Owner', source: 'dashboard' });
  const start = Date.now();
  const repo = getRepo();
  const { order } = await repo.insertOrderIfNew({
    channel: 'doordash', marketplace: 'doordash', externalOrderId: 'stalled-screen', viaHub: 'screen',
    channelStoreId: 'test-only', fulfillment: 'delivery', locationCode: 'TEST', placedAt: new Date(start).toISOString(),
    createdAt: new Date(start).toISOString(), currency: 'CAD', subtotal: 10, tax: 0, total: 10, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: { source: scenario === 'manual' ? 'screen_entry' : 'screen_capture' },
  });
  if (scenario === 'blank') await repo.updateOrder(order.id, { posOrderId: ' ' });
  if (scenario === 'overdue') await repo.patchOrder(order.id, { posRetry: { attempts: 1, nextAt: new Date(start + 5000).toISOString() } }, { posError: 'Check register' });
  const check = async (seconds: number) => {
    await runWatch({ force: true, now: start + seconds * 1000 });
    return (await listIncidents({ status: ['open'] })).filter(i => i.kind === 'pos_failed' && i.orderId === order.id);
  };
  if (scenario === 'manual') { expect(await check(100)).toHaveLength(0); return; }
  if (scenario !== 'overdue') expect(await check(30)).toHaveLength(0);
  expect(await check(100)).toMatchObject([{ severity: 'critical' }]);
  expect((await repo.getOrder(order.id))?.posOrderId?.trim()).toBeFalsy();
  await repo.updateOrder(order.id, { posOrderId: 'receipt' });
  expect(await check(120)).toHaveLength(0);
});

const owner = { username: 'owner', name: 'Owner', source: 'dashboard' as const };

async function retryFixture(postToChat = true) {
  vi.stubGlobal('__foodhubMem', undefined);
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('ALERT_WEBHOOK_URL', undefined);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline test')));
  await saveWatchSettings({
    enabled: true, postToChat, aiExplain: false, autoTextLateCustomers: false, unacceptedAfterSec: 600,
    rules: { ...DEFAULT_RULES, pos_failed: { enabled: true, escalate: false } },
  }, owner);
  const start = Date.now();
  const repo = getRepo();
  const { order } = await repo.insertOrderIfNew({
    channel: 'doordash', marketplace: 'doordash', externalOrderId: 'PRIVATE-ORDER', viaHub: 'screen',
    channelStoreId: 'sandbox', fulfillment: 'delivery', locationCode: 'TEST', brandName: 'PRIVATE-BRAND',
    placedAt: new Date(start).toISOString(), createdAt: new Date(start).toISOString(), currency: 'CAD',
    subtotal: 0, tax: 0, total: 0, deliveryFee: 0, tip: 0, discount: 0, lines: [], raw: { source: 'screen_capture' },
  });
  const retry = { attempts: 1, nextAt: new Date(start + 5000).toISOString() };
  await repo.patchOrder(order.id, { posRetry: retry }, { posError: 'PRIVATE-ERROR' });
  const dry: DryRun = { sent: [] };
  const tick = (ms: number) => runDry(dry, () => runWatch({ force: true, now: start + ms }));
  const incident = async () => (await listIncidents()).find(i => i.kind === 'pos_failed' && i.orderId === order.id)!;
  const messages = () => dry.sent.filter(m => m.channel === 'chat' && m.body.includes('Clover'));
  const activity = async () => (await repo.listActivity()).filter(a => a.action === 'pos_failed' && a.orderId === order.id);
  return { repo, order, tick, incident, messages, activity, retry, start, dry };
}

it.each(['deadline', 'give up', 'acknowledged'] as const)('alerts once on Clover retry escalation (%s)', async scenario => {
  const { repo, order, tick, incident, messages, activity, retry, start } = await retryFixture();
  const first = await tick(1000);
  const info = await incident();
  expect(info.severity).toBe('info');
  if (scenario === 'acknowledged') await actOnIncident(info.id, 'ack', owner);
  await tick(94_999);
  expect(messages()).toHaveLength(0);
  expect(await activity()).toHaveLength(0);
  if (scenario === 'give up') {
    await repo.patchOrder(order.id, { posRetry: { ...retry, nextAt: new Date(start + 150_000).toISOString(), gaveUpAt: new Date(start + 95_000).toISOString() } });
  }
  const report = await tick(95_000);
  expect(report.opened).toBe(0);
  expect(report.open).toBe(first.open);
  expect(await incident()).toMatchObject({ id: info.id, severity: 'critical', status: 'open' });
  expect(messages()).toHaveLength(1);
  expect(messages()[0].body).toContain('/alerts?i=' + info.id);
  expect(messages()[0].body).toContain('billet');
  expect(messages()[0].body).not.toContain('PRIVATE');
  await tick(120_000);
  expect((await incident()).steps.filter(s => s.kind === 'chat' && s.ok)).toHaveLength(1);
  expect(await activity()).toHaveLength(1);
  expect((await repo.getOrder(order.id))?.posOrderId).toBeFalsy();
  await repo.updateOrder(order.id, { posOrderId: 'matched-receipt' });
  await tick(130_000);
  expect((await getIncident(info.id))?.status).toBe('resolved');
  expect(messages()).toHaveLength(1);
});

it('keeps a snoozed retry silent until the next active critical detection', async () => {
  const { tick, incident, messages } = await retryFixture();
  await tick(1000);
  await actOnIncident((await incident()).id, 'snooze', owner, { minutes: 5 });
  await tick(95_000);
  expect((await incident()).status).toBe('snoozed');
  expect(messages()).toHaveLength(0);
  await tick(310_000);
  await tick(330_000);
  expect(messages()).toHaveLength(1);
});

it.each(['disabled', 'receipt', 'snoozed receipt'] as const)('keeps chat quiet for %s', async scenario => {
  const { repo, order, tick, incident, messages } = await retryFixture(scenario !== 'disabled');
  await tick(1000);
  if (scenario === 'snoozed receipt') {
    await actOnIncident((await incident()).id, 'snooze', owner, { minutes: 5 });
    await tick(95_000);
  }
  if (scenario !== 'disabled') await repo.updateOrder(order.id, { posOrderId: 'receipt' });
  await tick(100_000);
  await tick(310_000);
  expect(messages()).toHaveLength(0);
  expect((await incident()).status).toBe(scenario === 'disabled' ? 'open' : 'resolved');
});

it('uses neutral receipt guidance and keeps raw order details out of fresh critical chat', async () => {
  const { tick, incident, messages } = await retryFixture();
  await tick(96_000);
  await tick(110_000);
  expect(messages()).toHaveLength(1);
  expect(messages()[0].body).not.toContain('PRIVATE');
  expect((await incident()).suggestions?.[0]).toContain('billet');
  expect((await incident()).detail).not.toContain('PRIVATE-ERROR');
});

it.each([59_999, 60_001])('keeps one new Clover alert when a forced tick overlaps by %i ms', async delay => {
  const { repo, order, tick, messages } = await retryFixture();
  const list = repo.listDocs.bind(repo);
  let paused = false;
  let overlapRan: boolean | undefined;
  vi.spyOn(repo, 'listDocs').mockImplementation(async (collection, filter) => {
    const rows = await list(collection, filter);
    // The first tick has an empty snapshot but hasn't stored its new incident yet.
    if (!paused && collection === 'incidents' && filter?.since) {
      paused = true;
      overlapRan = (await tick(96_000 + delay)).ran;
    }
    return rows;
  });
  expect((await tick(96_000)).ran).toBe(true);
  const alerts = (await listIncidents()).filter(i => i.kind === 'pos_failed' && i.orderId === order.id);
  expect({ overlapRan, incidents: alerts.length, posts: messages().length })
    .toEqual({ overlapRan: false, incidents: 1, posts: 1 });
  expect((await tick(96_001 + delay)).ran).toBe(true);
  expect(messages()).toHaveLength(1);
});

it('defers a snoozed alert through a rescheduled retry until the receipt is critical again', async () => {
  const { repo, order, start, tick, incident, messages, dry } = await retryFixture();
  const phone = '+15145550108';
  vi.stubEnv('TWILIO_ACCOUNT_SID', 'fixture');
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'fixture');
  vi.stubEnv('TWILIO_FROM', '+15145550109');
  await saveLocation({ code: 'TEST', name: 'Test kitchen', address: '', active: true, phone });
  await saveWatchSettings({ rules: { ...DEFAULT_RULES, pos_failed: { enabled: true, escalate: true } },
    smsAfterMin: 1, callAfterMin: 60, ownerAfterMin: 90 }, owner);
  const calls = () => dry.sent.filter(m => m.channel === 'call' && m.purpose === 'alert_kitchen');
  await tick(1000);
  await actOnIncident((await incident()).id, 'snooze', owner, { minutes: 5 });
  await tick(95_000);
  await repo.patchOrder(order.id, { posRetry: { attempts: 2, nextAt: new Date(start + 350_000).toISOString() } });
  await tick(150_000);
  await tick(310_000);
  expect(messages()).toHaveLength(0);
  expect(calls()).toHaveLength(0);
  expect(await incident()).toMatchObject({ status: 'open', severity: 'critical', level: 0 });
  await tick(440_000);
  await tick(450_000);
  expect(messages()).toHaveLength(1);
  expect(calls()).toMatchObject([{ to: maskContact(phone) }]);
  expect((await incident()).steps.filter(s => s.kind === 'call')).toMatchObject([{ at: new Date(start + 440_000).toISOString() }]);
});

it.each(['accepted', 'lost reply', 'receipt unavailable'] as const)('does not post a promoted alert twice after losing the incident save (%s)', async scenario => {
  const { repo, tick, start, incident } = await retryFixture();
  await tick(1000);
  const original = await incident();
  expect(original.severity).toBe('info');
  // Production reads return detached rows. A failed save must leave storage unchanged.
  const list = repo.listDocs.bind(repo);
  vi.spyOn(repo, 'listDocs').mockImplementation(async (...args) => structuredClone(await list(...args)));
  vi.stubEnv('ALERT_WEBHOOK_URL', 'https://chat.invalid/test');
  const post = vi.fn(async () => {
    if (scenario === 'lost reply') throw new Error('Fixture reply lost');
    return new Response('', { status: 200 });
  });
  vi.stubGlobal('fetch', post);
  const put = repo.putDocs.bind(repo);
  const failure = vi.spyOn(repo, 'putDocs').mockImplementation(async (collection, docs) => {
    if (collection === OUTBOX && scenario === 'receipt unavailable') throw new Error('Fixture outbox unavailable');
    if (collection === 'incidents' && docs.some(d => d.id === original.id) && post.mock.calls.length) {
      throw new Error('Fixture incident save lost after chat');
    }
    return put(collection, docs);
  });
  await expect(runWatch({ force: true, now: start + 96_000 })).rejects.toThrow('Fixture incident save lost after chat');
  expect(post).toHaveBeenCalledTimes(1);
  expect((await incident()).severity).toBe('info');
  failure.mockRestore();
  await runWatch({ force: true, now: start + 120_000 });
  await runWatch({ force: true, now: start + 150_000 });
  expect(post).toHaveBeenCalledTimes(1);
  const receipts = (await listOutbox()).filter(e => e.channel === 'chat' && e.incidentId === original.id);
  expect(receipts).toHaveLength(scenario === 'receipt unavailable' ? 0 : 1);
  const recovered = await incident();
  expect(recovered).toMatchObject({ id: original.id, severity: 'critical' });
  const steps = recovered.steps.filter(s => s.kind === 'chat');
  expect(steps).toHaveLength(1);
  expect(steps[0].ok).toBe(scenario === 'accepted');
  if (scenario !== 'accepted') expect(steps[0].uncertain).toBe(true);
});

it('retries a failed promotion reservation only while the same critical incident is active', async () => {
  const { repo, tick, incident, messages } = await retryFixture();
  await tick(1000);
  const { id } = await incident();
  const reserve = repo.claimKv.bind(repo);
  const attempt = vi.spyOn(repo, 'claimKv').mockImplementationOnce(async (key, claim) => {
    await reserve(key, claim);
    throw new Error('Fixture reservation reply lost');
  });
  await tick(96_000);
  expect(attempt).toHaveBeenCalledWith('watch:pos-chat:' + id, expect.anything());
  expect(await incident()).toMatchObject({ id, posChatPending: true });
  expect(messages()).toHaveLength(0);
  expect(await repo.getKv('watch:pos-chat:' + id)).toBeNull();
  await tick(120_000);
  await tick(150_000);
  expect(messages()).toHaveLength(1);
  expect((await incident()).posChatPending).toBeUndefined();
});

it('records a rejected chat post without retrying the order or claiming alert delivery', async () => {
  const { repo, order, tick, incident } = await retryFixture();
  await tick(1000);
  vi.stubEnv('ALERT_WEBHOOK_URL', 'https://chat.invalid/test');
  const post = vi.fn().mockResolvedValue(new Response('', { status: 503 }));
  vi.stubGlobal('fetch', post);
  await runWatch({ force: true, now: Date.now() + 100_000 });
  await runWatch({ force: true, now: Date.now() + 120_000 });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][1].body).not.toContain('PRIVATE');
  expect((await incident()).steps.filter(s => s.kind === 'chat')).toMatchObject([{ ok: false }]);
  expect((await repo.getOrder(order.id))?.posOrderId).toBeFalsy();
});
