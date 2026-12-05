// One processing attempt owns a webhook receipt at a time (#284). The Uber handler is replaced by a controllable
// stand-in: these tests are about the inbox's ownership of an attempt, not about Uber order processing.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveUberWebhook } from '../lib/foodhub/adapters/uber-inbox';
import { getInboxEntry, INBOX, receiveWebhook, refuseInboxEntry, replayInboxEntry, runInboxEntry, sweepInbox } from '../lib/foodhub/inbox';
import { getRepo } from '../lib/foodhub/repo';

const { handleUberWebhook } = vi.hoisted(() => ({ handleUberWebhook: vi.fn() }));
vi.mock('../lib/foodhub/webhooks/uber', () => ({ handleUberWebhook }));

const actor = { name: 'Synthetic owner', username: 'synthetic-owner', source: 'dashboard' as const };
const ref = 'synthetic-uber-inbox-race';
const body = { event_type: 'orders.notification', meta: { resource_id: ref, user_id: 'synthetic-store' } };

beforeEach(() => {
  vi.stubEnv('FOODHUB_FORCE_MEMORY', 'true');
  vi.stubEnv('LIVE_CONNECTORS_GLOBAL_ENABLED', 'false');
  vi.stubEnv('FOODHUB_RETRY_TIMER', 'off');
  (globalThis as { __foodhubMem?: unknown }).__foodhubMem = undefined;
  // Nothing here may reach a provider.
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unexpected network call'); }));
  handleUberWebhook.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function barrier() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

/** The handler's n-th call (1-based) runs `run(n)`. */
function handler(run: (call: number) => Promise<'success' | 'failure'>) {
  let calls = 0;
  handleUberWebhook.mockImplementation(async () => {
    const call = ++calls;
    if (await run(call) === 'failure') throw new Error('synthetic failure');
    return { result: `processed by call ${call}`, orderId: `synthetic-order-${call}` };
  });
}

it('allows only one fresh attempt when two authorized owners replay the same receipt', async () => {
  const releaseWinner = barrier();
  const releaseLoser = barrier();
  const secondDispatched = barrier();
  handler(async (call) => {
    if (call === 1) {
      await releaseWinner.promise;
      return 'success';
    }
    secondDispatched.resolve();
    await releaseLoser.promise;
    return 'failure';
  });
  const entry = await receiveWebhook({ channel: 'uber_eats', kind: 'uber', body });
  const a = replayInboxEntry(entry.id, actor);
  const b = replayInboxEntry(entry.id, actor);
  try {
    const early = await Promise.race([a, b, secondDispatched.promise]);
    releaseWinner.resolve();
    if (!early) await Promise.race([a, b]);
    releaseLoser.resolve();
    const results = await Promise.all([a, b]);
    const done = results.find((r) => r?.status === 'done');
    expect(handleUberWebhook).toHaveBeenCalledTimes(1);
    expect(done).toMatchObject({ status: 'done', attempts: 1, orderId: 'synthetic-order-1' });
    expect(early).toMatchObject({ status: 'processing', attempts: 1 });
    expect(await getInboxEntry(entry.id)).toMatchObject({ status: 'done', attempts: 1, orderId: 'synthetic-order-1' });
  } finally {
    releaseWinner.resolve();
    releaseLoser.resolve();
  }
});

it('keeps the newer terminal receipt when an earlier interrupted attempt returns late', async () => {
  const firstStarted = barrier();
  const releaseOld = barrier();
  handler(async (call) => {
    if (call === 2) return 'success';
    firstStarted.resolve();
    await releaseOld.promise;
    return 'failure';
  });
  const entry = await receiveWebhook({ channel: 'uber_eats', kind: 'uber', body, reference: ref });
  const first = runInboxEntry(entry.id);
  try {
    await firstStarted.promise;
    const now = Date.parse((await getInboxEntry(entry.id))!.updatedAt);
    const newer = await runInboxEntry(entry.id, { now: now + 121_000 });
    expect(newer).toMatchObject({ status: 'done', attempts: 2, orderId: 'synthetic-order-2' });
    releaseOld.resolve();
    expect(await first).toMatchObject({ status: 'done', orderId: 'synthetic-order-2' });
    expect(await getInboxEntry(entry.id)).toMatchObject({ status: 'done', attempts: 2, orderId: 'synthetic-order-2', lastError: null });
    expect(handleUberWebhook).toHaveBeenCalledTimes(2);
  } finally {
    releaseOld.resolve();
  }
});

it('does not start a second attempt while a fresh one is processing', async () => {
  const started = barrier();
  const release = barrier();
  handler(async () => {
    started.resolve();
    await release.promise;
    return 'success';
  });
  const entry = await receiveWebhook({ channel: 'uber_eats', kind: 'uber', body, reference: ref });
  const first = runInboxEntry(entry.id);
  try {
    await started.promise;
    expect(await runInboxEntry(entry.id)).toMatchObject({ status: 'processing', attempts: 1 });
    release.resolve();
    expect(await first).toMatchObject({ status: 'done', attempts: 1 });
    expect(handleUberWebhook).toHaveBeenCalledTimes(1);
  } finally {
    release.resolve();
  }
});

it('inserts a same-ID Uber receipt once and fences the older refusal from an active attempt', async () => {
  const event = { ...body, event_id: 'synthetic-racing-delivery' };
  const raw = JSON.stringify(event);
  const now = Date.now();
  const acknowledgements = await Promise.all([saveUberWebhook(event, raw, now), saveUberWebhook(event, raw, now)]);
  expect(acknowledgements.filter((entry) => !entry.duplicate)).toHaveLength(1);
  const id = acknowledgements[0].id;
  const saved = (await getInboxEntry(id))!;
  expect(saved.deliveryId).toBeTruthy();

  const dispatch = barrier();
  const release = barrier();
  handler(async () => {
    dispatch.resolve();
    await release.promise;
    return 'success';
  });
  const worker = runInboxEntry(id);
  try {
    await dispatch.promise;
    await refuseInboxEntry(id, saved.receivedAt, 'synthetic late unacknowledged write', saved.deliveryId);
    expect(await getInboxEntry(id)).toMatchObject({ status: 'processing', deliveryId: saved.deliveryId });
    release.resolve();
    expect(await worker).toMatchObject({ status: 'done' });
  } finally {
    release.resolve();
  }
});

it('a refusal only marks the delivery that wrote the receipt', async () => {
  const event = { ...body, event_id: 'synthetic-other-delivery' };
  await saveUberWebhook(event, JSON.stringify(event));
  const saved = (await getInboxEntry(event.event_id))!;
  await refuseInboxEntry(event.event_id, saved.receivedAt, 'synthetic other delivery', 'another-delivery');
  expect(await getInboxEntry(event.event_id)).toMatchObject({ status: 'received', deliveryId: saved.deliveryId });
  await refuseInboxEntry(event.event_id, saved.receivedAt, 'synthetic lost answer', saved.deliveryId);
  expect(await getInboxEntry(event.event_id)).toMatchObject({ status: 'refused', deliveryId: saved.deliveryId });
});

it('does not acknowledge a competing same-ID receipt that is already refused', async () => {
  const repo = getRepo();
  const insert = repo.insertDocIfNew.bind(repo);
  let raced = false;
  vi.spyOn(repo, 'insertDocIfNew').mockImplementation(async (collection, doc) => {
    if (collection !== INBOX || raced) return insert(collection, doc);
    raced = true;
    // Another delivery of the same event landed first and was refused before this one could insert.
    await insert(collection, { ...doc, key: 'refused', data: { ...(doc.data as object), status: 'refused', deliveryId: 'unacknowledged-other-delivery' } });
    return false;
  });
  const event = { ...body, event_id: 'synthetic-refused-race' };
  await expect(saveUberWebhook(event, JSON.stringify(event))).rejects.toThrow('competing webhook receipt was refused');
  expect(await getInboxEntry(event.event_id)).toMatchObject({ status: 'refused', deliveryId: 'unacknowledged-other-delivery' });
});

it('leaves an old receipt intact when Replay starts after the housekeeping snapshot', async () => {
  const repo = getRepo();
  const entry = await receiveWebhook({
    channel: 'uber_eats', kind: 'uber', body,
    receivedAt: new Date(Date.now() - 15 * 86400_000).toISOString(),
  });
  const started = barrier();
  const release = barrier();
  handler(async (call) => {
    if (call === 2) {
      started.resolve();
      await release.promise;
    }
    return 'success';
  });
  const done = await replayInboxEntry(entry.id, actor);
  expect(done?.status).toBe('done');
  const sweepRead = repo.listDocs.bind(repo);
  let replay: ReturnType<typeof replayInboxEntry> | undefined;
  vi.spyOn(repo, 'listDocs').mockImplementation(async (collection, filter) => {
    const page = await sweepRead(collection, filter);
    if (filter?.until && collection === INBOX && !replay) {
      replay = replayInboxEntry(entry.id, actor);
      await started.promise;
    }
    return page;
  });
  try {
    await sweepInbox();
    expect(await getInboxEntry(entry.id)).toMatchObject({ status: 'processing', attempts: 2 });
    release.resolve();
    expect(await replay).toMatchObject({ status: 'done', attempts: 2 });
  } finally {
    release.resolve();
  }
});
