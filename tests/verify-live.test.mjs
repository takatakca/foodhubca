import { describe, expect, it } from 'vitest';
import { parseOptions, verifyLiveDeployment } from '../scripts/verify-live.mjs';

const SHA = 'a'.repeat(40);
function mockFetch({ sha = SHA, publicStatus = 200, privateStatus = 401, healthStatus = 200, database = 'ok', cors = true } = {}) {
  return async (url, options) => {
    const path = new URL(url).pathname;
    expect(options.method).toBe('GET');
    expect(options.redirect).toBe('manual');
    if (path === '/api/release') {
      return Response.json({ ok: true, app: 'foodhub', sha });
    }
    if (path === '/api/public/directory') {
      expect(options.headers.Origin).toBe('https://on2go.ca');
      return new Response(JSON.stringify({ version: 1, brands: [{ id: 'test' }], kitchens: [{ id: 'test' }] }), {
        status: publicStatus,
        headers: cors ? { 'access-control-allow-origin': 'https://on2go.ca' } : {},
      });
    }
    if (path === '/api/health') {
      return Response.json({ ok: healthStatus === 200, status: healthStatus === 200 ? 'ok' : 'down', checks: { database } }, { status: healthStatus });
    }
    if (path === '/login') return new Response('login', { status: 200 });
    if (path === '/api/foodhub/orders') return Response.json({ ok: false }, { status: privateStatus });
    throw new Error('Unexpected request: ' + path);
  };
}

describe('Food Hub live release verification (no network)', () => {
  it('verifies version, directory, health, login and protected orders', async () => {
    const report = await verifyLiveDeployment({
      url: 'https://foodhub.on2go.ca/',
      sha: SHA,
      fetchImpl: mockFetch(),
    });
    expect(report.sha).toBe(SHA);
    expect(report.checks).toHaveLength(5);
  });

  it('fails closed when the expected revision is missing, before any HTTP request', async () => {
    let networkCalls = 0;
    const fetchImpl = async () => {
      networkCalls += 1;
      throw new Error('No request should happen');
    };
    await expect(verifyLiveDeployment({
      url: 'https://foodhub.on2go.ca/', fetchImpl,
    })).rejects.toThrow(/Expected SHA is required/);
    await expect(verifyLiveDeployment({
      url: 'https://foodhub.on2go.ca/', sha: '', fetchImpl,
    })).rejects.toThrow(/Expected SHA is required/);
    expect(networkCalls).toBe(0);
  });

  it('fails when a different commit is deployed', async () => {
    await expect(verifyLiveDeployment({
      url: 'https://foodhub.on2go.ca/',
      sha: 'b'.repeat(40),
      fetchImpl: mockFetch(),
    })).rejects.toThrow(/different SHA/);
  });

  it('fails closed if anonymous orders become accessible', async () => {
    await expect(verifyLiveDeployment({
      url: 'https://foodhub.on2go.ca/',
      sha: SHA,
      fetchImpl: mockFetch({ privateStatus: 200 }),
    })).rejects.toThrow(/expected 401/);
  });

  it('rejects failed health, broken directory or missing CORS', async () => {
    const params = { url: 'https://foodhub.on2go.ca/', sha: SHA };
    await expect(verifyLiveDeployment({ ...params, fetchImpl: mockFetch({ healthStatus: 503, database: 'down' }) })).rejects.toThrow(/api\/health returned HTTP 503, expected 200 \(database=down\)/);
    await expect(verifyLiveDeployment({ ...params, fetchImpl: mockFetch({ publicStatus: 503 }) })).rejects.toThrow(/api\/public\/directory/);
    await expect(verifyLiveDeployment({ ...params, fetchImpl: mockFetch({ cors: false }) })).rejects.toThrow(/ON2GO origin/);
  });

  it('rejects unsafe hosts, credentials, unpinned malformed SHA and subpaths', async () => {
    for (const url of ['http://foodhub.on2go.ca/', 'https://admin:password@foodhub.on2go.ca/',
      'https://foodhub.on2go.ca/not-root', 'https://foodhub.on2go.ca/?debug=1']) {
      await expect(verifyLiveDeployment({ url, fetchImpl: mockFetch() })).rejects.toThrow(/HTTPS origin/);
    }
    await expect(verifyLiveDeployment({ url: 'https://foodhub.on2go.ca/', sha: 'abc', fetchImpl: mockFetch() })).rejects.toThrow(/40-character/);
  });

  it('uses explicit CLI args ahead of environment without requiring credentials', () => {
    expect(parseOptions(['--url', 'https://foodhub.on2go.ca/', '--sha', SHA], {
      FOODHUB_HTTPS_URL: 'https://elsewhere.example/',
      EXPECTED_SHA: 'b'.repeat(40),
    })).toEqual({ url: 'https://foodhub.on2go.ca/', sha: SHA });
  });

  it('rejects memory-mode production and never permits database-free smoke over a public URL', async () => {
    await expect(verifyLiveDeployment({ url: 'https://foodhub.on2go.ca/', sha: SHA,
      fetchImpl: mockFetch({ database: 'down' }) })).rejects.toThrow(/not healthy/);
    await expect(verifyLiveDeployment({ url: 'https://foodhub.on2go.ca/', sha: SHA, buildSmoke: true,
      fetchImpl: mockFetch({ healthStatus: 503, database: 'down' }) })).rejects.toThrow(/expected 200/);
  });

  it('restricts the database-free build probe to explicitly allowed IPv4 loopback', async () => {
    const local = { url: 'http://127.0.0.1:18092/', sha: SHA, allowLoopback: true, buildSmoke: true,
      fetchImpl: mockFetch({ healthStatus: 503, database: 'down' }) };
    expect((await verifyLiveDeployment(local)).sha).toBe(SHA);
    await expect(verifyLiveDeployment({ ...local, buildSmoke: false })).rejects.toThrow(/expected 200/);
    await expect(verifyLiveDeployment({ ...local, url: 'http://example.com/' })).rejects.toThrow(/HTTPS origin/);
    await expect(verifyLiveDeployment({ ...local, url: 'http://127.0.0.1:18092/', allowLoopback: false })).rejects.toThrow(/HTTPS origin/);
  });
});

describe('read-only release evidence', () => {
  const params = parseOptions(['--url', 'https://foodhub.on2go.ca/', '--sha', SHA, '--read-only'], {});
  it('pins the release around the route checks and never calls the database probe', async () => {
    const calls = [];
    const report = await verifyLiveDeployment({ ...params, fetchImpl: (u, opts) => {
      calls.push(u.pathname);
      return mockFetch()(u, opts);
    } });
    expect(calls).toEqual(['/api/release', '/api/public/directory', '/login', '/api/foodhub/orders', '/api/release']);
    expect(report.checks).toHaveLength(4);
    expect(report.checks.join(' ')).not.toContain('health');
  });

  it('rejects a revision change and cannot weaken the runtime gate', async () => {
    let releases = 0;
    await expect(verifyLiveDeployment({ ...params, fetchImpl: (u, opts) => {
      if (u.pathname === '/api/release') releases++;
      return mockFetch({ sha: releases > 1 ? 'b'.repeat(40) : SHA })(u, opts);
    } })).rejects.toThrow(/different SHA/);
    await expect(verifyLiveDeployment({ ...params, buildSmoke: true, fetchImpl: mockFetch() })).rejects.toThrow(/require the health probe/);
    await expect(verifyLiveDeployment({ ...params, fetchImpl: mockFetch({ privateStatus: 200 }) })).rejects.toThrow(/expected 401/);
  });

  it('rejects unknown health states and does not print arbitrary diagnostic fields', async () => {
    const verify = (body, status) => verifyLiveDeployment({ ...params, readOnly: false, fetchImpl: (u, opts) =>
      u.pathname === '/api/health' ? Response.json(body, { status }) : mockFetch()(u, opts) });
    await expect(verify({ ok: true, status: 'unknown', checks: { database: 'ok' } }, 200)).rejects.toThrow(/not healthy/);
    await expect(verify({ checks: { database: 'down', console: 'private-data', unexpected: 'ok' } }, 503))
      .rejects.toThrow(/^.*expected 200 \(database=down\)$/);
    const report = await verify({ ok: true, status: 'degraded', checks: { database: 'ok' } }, 200);
    expect(report.checks).toContain('/api/health: degraded');
  });
});
