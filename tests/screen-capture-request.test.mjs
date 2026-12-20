import { describe, expect, it, vi } from 'vitest';
import { captureRequests } from '../deploy/screens/agent/capture-request.mjs';
import { loadRules } from '../deploy/screens/agent/order-capture.mjs';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const ORIGIN = 'https://merchant-portal.doordash.com';
const URL = `${ORIGIN}/api/orders`;
const rules = () => loadRules([{ platform: 'doordash', url: '/api/orders', fields: { code: 'code', storeId: 'storeId' }, lines: 'lines', line: { name: 'name', unitPrice: 'price' } }]).rules;
const state = (bindingRevision = A) => ({ bindingRevision, platform: 'doordash', origin: ORIGIN, rules: rules(), capture: true });
const order = (code = 'REQUEST001') => ({ code, storeId: 'fixture-store', lines: [{ name: 'Eggs', price: 10 }] });
const deferred = () => { let resolve; let reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
function response(reader, payload = [order()], url = URL) {
  const request = { url: () => url };
  reader.observe(request);
  return { request: () => request, url: () => url, ok: () => true, headers: () => ({ 'content-type': 'application/json' }), json: async () => payload };
}
function setup(post = vi.fn(async () => ({ ok: true, status: 200 }))) {
  const reader = captureRequests({ screenId: 'fixture-screen', post });
  reader.configure(state());
  return { reader, post };
}

describe('request-scoped capture under reassignment and delayed bodies', () => {
  it('sends the immutable request revision on every batch of at most twenty orders', async () => {
    const { reader, post } = setup();
    await reader.respond(response(reader, Array.from({ length: 25 }, (_, i) => order(`ORD${i}`))));
    expect(post.mock.calls.map(([body]) => [body.screenId, body.bindingRevision, body.orders.length])).toEqual([
      ['fixture-screen', A, 20], ['fixture-screen', A, 5],
    ]);
  });
  it('never adopts the current assignment for a request observed before reassignment', async () => {
    const { reader, post } = setup();
    const oldResponse = response(reader);
    reader.configure(state(B));
    await reader.respond(oldResponse);
    expect(post).not.toHaveBeenCalled();
  });
  it('drops an old response body that finishes after reassignment', async () => {
    const { reader, post } = setup();
    const body = deferred();
    const r = response(reader);
    r.json = () => body.promise;
    const pending = reader.respond(r);
    reader.configure(state(B));
    body.resolve([order()]);
    await pending;
    expect(post).not.toHaveBeenCalled();
    await reader.respond(response(reader));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].bindingRevision).toBe(B);
  });
  it('does not send a later batch after the assignment changed during the first POST', async () => {
    const first = deferred();
    const post = vi.fn(() => first.promise);
    const { reader } = setup(post);
    const pending = reader.respond(response(reader, Array.from({ length: 25 }, (_, i) => order(`ORD${i}`))));
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    reader.configure(state(B));
    first.resolve({ ok: true, status: 200 });
    await pending;
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('a delayed old receipt cannot mark the new assignment’s duplicate ledger', async () => {
    const first = deferred();
    const post = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue({ ok: true, status: 200 });
    const { reader } = setup(post);
    const pending = reader.respond(response(reader));
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    reader.configure(state(B));
    first.resolve({ ok: true, status: 200 });
    await pending;
    await reader.respond(response(reader));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.map(([body]) => body.bindingRevision)).toEqual([A, B]);
  });
  it('keeps duplicate claims within one assignment and releases them after a refused hand-over', async () => {
    const first = deferred();
    const post = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue({ ok: true, status: 200 });
    const { reader } = setup(post);
    const pending = reader.respond(response(reader));
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await reader.respond(response(reader));
    expect(post).toHaveBeenCalledTimes(1);
    first.resolve({ ok: false, status: 500 });
    await pending;
    await reader.respond(response(reader));
    await reader.respond(response(reader));
    expect(post).toHaveBeenCalledTimes(2);
  });
  it('ignores requests not observed by this assigned reader and refuses missing revision', async () => {
    const { reader, post } = setup();
    const r = response({ observe() {} });
    await reader.respond(r);
    reader.configure(state(null));
    const unbound = response(reader);
    const read = vi.fn(unbound.json);
    unbound.json = read;
    await reader.respond(unbound);
    expect(post).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it('keeps the rule chosen at request time despite mutation of the supplied rule object', async () => {
    const { reader, post } = setup();
    const configured = state();
    reader.configure(configured);
    const r = response(reader);
    configured.rules[0].fields.code = 'newCode';
    await reader.respond(r);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0].orders[0].code).toBe('REQUEST001');
  });
  it.each(['https://unrelated.example/api/orders', 'https://merchant-portal.doordash.com.evil.example/api/orders',
    'https://other.doordash.com/api/orders', 'https://merchants.ubereats.com/api/orders', 'http://merchant-portal.doordash.com/api/orders'])(
    'does not read a JSON response from an unassigned source: %s', async (url) => {
      const { reader, post } = setup();
      reader.configure({ ...state(), calibrate: true });
      const r = response(reader, [order()], url);
      const read = vi.fn(r.json); r.json = read;
      await reader.respond(r);
      expect(read).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });
  it('refuses a response redirected away from an allowed request source before reading its body', async () => {
    const { reader, post } = setup();
    const r = response(reader);
    r.url = () => 'https://unrelated.example/api/orders';
    const read = vi.fn(r.json); r.json = read;
    await reader.respond(r);
    expect(read).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it('supports an explicitly declared API origin on the same provider without authorizing another provider', async () => {
    const { reader, post } = setup();
    const configured = state();
    configured.rules[0].origins = ['https://api.doordash.com', 'https://unrelated.example', 'https://merchants.ubereats.com'];
    reader.configure(configured);
    await reader.respond(response(reader, [order()], 'https://api.doordash.com/api/orders'));
    await reader.respond(response(reader, [order('OTHER001')], 'https://unrelated.example/api/orders'));
    await reader.respond(response(reader, [order('OTHER002')], 'https://merchants.ubereats.com/api/orders'));
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('calibrates an explicit API origin with no extraction rule, then captures only after a real rule is supplied', async () => {
    const post = vi.fn(async () => ({ ok: true, status: 200 }));
    const onCalibration = vi.fn();
    const reader = captureRequests({ screenId: 'fixture-screen', post, onCalibration });
    reader.configure({ ...state(), rules: [], capture: false, calibrate: true, calibrationOrigins: ['https://api.doordash.com'] });
    await reader.respond(response(reader, [order()], 'https://api.doordash.com/api/orders'));
    expect(onCalibration).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    const configured = state();
    configured.rules[0].origins = ['https://api.doordash.com'];
    reader.configure(configured);
    await reader.respond(response(reader, [order()], 'https://api.doordash.com/api/orders'));
    expect(post).toHaveBeenCalledTimes(1);
  });
  it('a calibration origin never grants capture permission to an existing rule', async () => {
    const post = vi.fn(async () => ({ ok: true, status: 200 }));
    const onCalibration = vi.fn();
    const reader = captureRequests({ screenId: 'fixture-screen', post, onCalibration });
    reader.configure({ ...state(), calibrate: true, calibrationOrigins: ['https://api.doordash.com', 'https://merchants.ubereats.com'] });
    await reader.respond(response(reader, [order()], 'https://api.doordash.com/api/orders'));
    await reader.respond(response(reader, [order()], 'https://merchants.ubereats.com/api/orders'));
    expect(onCalibration).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('screen receipt evidence', () => {
  function fixture(json) {
    const post = vi.fn(async () => ({ ok: true, status: 200, json }));
    const onTaken = vi.fn();
    const reader = captureRequests({ screenId: 'fixture-screen', post, onTaken });
    reader.configure(state());
    return { reader, post, onTaken };
  }

  it('reports only matched counts, independently of transport success', async () => {
    const { reader, onTaken } = fixture(async () => ({ ok: true, results: [
      { code: 'ABC', status: 'entered', orderId: 'private-a', inClover: true },
      { code: 'DEF', status: 'entered', orderId: 'private-b', inClover: false },
      { code: 'GHI', status: 'duplicate' },
      { code: null, status: 'kept', reason: 'private-c' },
      { code: 'MISMATCH', status: 'entered', orderId: 'private-d', inClover: true },
      { code: 'MNO', status: 'entered', inClover: true },
      { code: 'PQR', status: 'entered', orderId: 'private-e', inClover: 'true' },
    ] }));
    await reader.respond(response(reader, ['#a bc', 'DEF', 'GHI', '!', 'JKL', 'MNO', 'PQR'].map(order)));
    expect(onTaken.mock.calls).toEqual([[{ cloverReported: 1, enteredWithoutClover: 1, duplicate: 1, kept: 1, unverified: 3 }]]);
  });

  it.each([
    async () => { throw new Error('invalid JSON'); },
    async () => ({ ok: true, results: [] }),
    async () => ({ ok: true, partial: true, results: [{ code: 'REQUEST001', status: 'entered', orderId: 'fixture', inClover: true }] }),
    async () => ({ ok: true, error: 'uncertain', results: [{ code: 'REQUEST001', status: 'entered', orderId: 'fixture', inClover: true }] }),
    async () => ({ ok: false, results: [{ code: 'REQUEST001', status: 'duplicate' }] }),
  ])('keeps an uncertain 2xx out of both success and automatic replay', async (json) => {
    const { reader, post, onTaken } = fixture(json);
    await reader.respond(response(reader));
    await reader.respond(response(reader));
    expect(post).toHaveBeenCalledTimes(1);
    expect(onTaken.mock.calls).toEqual([[{ cloverReported: 0, enteredWithoutClover: 0, duplicate: 0, kept: 0, unverified: 1 }]]);
  });

  it('does not attribute a delayed receipt to a different assignment', async () => {
    const body = deferred();
    const started = deferred();
    const { reader, onTaken } = fixture(() => { started.resolve(); return body.promise; });
    const pending = reader.respond(response(reader));
    await started.promise;
    reader.configure(state(B));
    body.resolve({ ok: true, results: [{ code: 'REQUEST001', status: 'duplicate' }] });
    await pending;
    expect(onTaken).not.toHaveBeenCalled();
  });
});
