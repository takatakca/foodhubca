// Local transports only. A client goes away before the upstream answers.
import http from 'node:http';
import net from 'node:net';
import { PassThrough, Writable } from 'node:stream';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

let gateway;
const auth = 'Basic ' + Buffer.from('viewer:fixture').toString('base64');
function request() {
  return Object.assign(new PassThrough(), { url: '/s01/', headers: { authorization: auth }, method: 'GET',
    rawHeaders: [], httpVersion: '1.1' });
}

beforeAll(async () => {
  vi.stubEnv('SCREENS', 's01');
  vi.stubEnv('SCREENS_VIEW_USER', 'viewer');
  vi.stubEnv('SCREENS_VIEW_PASSWORD', 'fixture');
  vi.stubEnv('FOODHUB_SCREENS_AGENT_TOKEN', '');
  const listen = vi.spyOn(http.Server.prototype, 'listen').mockReturnThis();
  await import('../deploy/screens/gateway/gateway.mjs');
  gateway = listen.mock.contexts[0];
});
afterAll(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('releases only abandoned HTTP requests when a screen is not answering', () => {
  const upstream = [];
  vi.spyOn(http, 'request').mockImplementation(() => {
    const stream = new Writable({ autoDestroy: false, write(_data, _enc, cb) { cb(); } });
    upstream.push(stream);
    return stream;
  });
  const peers = Array.from({ length: 25 }, () => {
    const response = new PassThrough();
    const req = request();
    gateway.emit('request', req, response);
    req.end();
    return response;
  });
  expect(upstream).toHaveLength(25);
  for (const peer of peers.slice(1)) peer.emit('close');
  expect(upstream.filter(s => !s.destroyed)).toHaveLength(1);
  expect(upstream[0].destroyed).toBe(false);
  expect(peers[0].destroyed).toBe(false);
});

it('keeps the upstream alone on a normal completed response', () => {
  const upstream = new PassThrough();
  const destroy = vi.spyOn(upstream, 'destroy');
  vi.spyOn(http, 'request').mockReturnValue(upstream);
  const response = new PassThrough();
  Object.defineProperty(response, 'writableFinished', { value: true });
  gateway.emit('request', request(), response);
  response.emit('close');
  expect(destroy).not.toHaveBeenCalled();
});

it('releases only abandoned upgrades during a silent connect and ignores a late callback', () => {
  const pending = [];
  vi.spyOn(net, 'connect').mockImplementation((_port, _host, ready) => {
    const stream = new PassThrough();
    const write = vi.spyOn(stream, 'write');
    pending.push({ stream, ready, write });
    return stream;
  });
  const peers = Array.from({ length: 25 }, () => {
    const socket = new PassThrough();
    gateway.emit('upgrade', request(), socket, Buffer.alloc(0));
    return socket;
  });
  expect(pending).toHaveLength(25);
  for (const peer of peers.slice(1)) peer.emit('close');
  expect(pending.filter(p => !p.stream.destroyed)).toHaveLength(1);
  expect(pending[0].stream.destroyed).toBe(false);
  for (const p of pending.slice(1)) {
    p.ready();
    expect(p.write).not.toHaveBeenCalled();
  }
  expect(peers[0].destroyed).toBe(false);
});
