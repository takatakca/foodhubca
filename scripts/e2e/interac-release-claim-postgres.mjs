import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const base = String(process.env.FOODHUB_CRASH_POSTGREST_URL || '').replace(/\/$/, '');
const serviceKey = String(process.env.FOODHUB_CRASH_SERVICE_KEY || '');
if (!base || !serviceKey) throw new Error('Crash PostgREST URL and service key are required.');

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Prefer: 'return=representation',
};

async function request(method, path, body) {
  const response = await fetch(`${base}/${path}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  return { status: response.status, data };
}

async function worker(mode, key, workerId) {
  if (mode === 'claim') {
    const at = new Date().toISOString();
    const value = {
      version: 1, orderId: 'synthetic-interac-crash-test', ownerToken: workerId,
      phase: 'sending', claimedAt: at, updatedAt: at,
      leaseUntil: new Date(Date.now() + 600_000).toISOString(),
      sendingAt: at, cloverMarker: 'FoodHub ref SYNTHETIC-CRASH-TEST',
    };
    const result = await request('POST', 'fh_kv', { key, value, updated_at: at });
    if (![201, 409].includes(result.status)) throw new Error(`Claim insert returned HTTP ${result.status}: ${JSON.stringify(result.data)}`);
    process.stdout.write(JSON.stringify({ claimed: result.status === 201, status: result.status, ownerToken: workerId }));
    return;
  }

  if (mode === 'recover') {
    const lookup = await request('GET', `fh_kv?key=eq.${encodeURIComponent(key)}&select=value`);
    if (lookup.status !== 200 || !Array.isArray(lookup.data) || lookup.data.length !== 1)
      throw new Error(`Persisted claim not found after worker exit: ${JSON.stringify(lookup)}`);
    const previous = lookup.data[0].value;
    if (previous.phase !== 'sending') throw new Error(`Expected sending phase after simulated crash, got ${previous.phase}`);
    // Simulate a successful lookup of the existing Clover order by its immutable marker; only then persist its id by CAS.
    const next = { ...previous, ownerToken: workerId, phase: 'pos_created', posOrderId: 'CLOVER-RECOVERED-SYNTHETIC', recoveredAt: new Date().toISOString() };
    const updated = await request('PATCH',
      `fh_kv?key=eq.${encodeURIComponent(key)}&value=eq.${encodeURIComponent(JSON.stringify(previous))}`,
      { value: next, updated_at: new Date().toISOString() });
    if (updated.status !== 200 || !Array.isArray(updated.data) || updated.data.length !== 1)
      throw new Error(`Compare-and-swap recovery failed: ${JSON.stringify(updated)}`);
    const stale = await request('PATCH',
      `fh_kv?key=eq.${encodeURIComponent(key)}&value=eq.${encodeURIComponent(JSON.stringify(previous))}`,
      { value: { ...next, phase: 'released' }, updated_at: new Date().toISOString() });
    if (stale.status !== 200 || !Array.isArray(stale.data) || stale.data.length !== 0)
      throw new Error('A stale worker was able to overwrite the recovered claim.');
    process.stdout.write(JSON.stringify({ recovered: true, phase: updated.data[0].value.phase, posOrderId: updated.data[0].value.posOrderId, staleCasRows: stale.data.length }));
    return;
  }

  throw new Error(`Unknown worker mode: ${mode}`);
}

async function runWorker(mode, key, workerId) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', mode, key, workerId], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (code !== 0) throw new Error(`Worker ${mode} exited ${code}: ${stderr}`);
  return JSON.parse(stdout);
}

if (process.argv[2] === '--worker') {
  await worker(process.argv[3], process.argv[4], process.argv[5]);
} else {
  const key = `interac-release-cas-e2e:${randomUUID()}`;
  try {
    const [a, b] = await Promise.all([
      runWorker('claim', key, 'worker-A-' + randomUUID()),
      runWorker('claim', key, 'worker-B-' + randomUUID()),
    ]);
    if ([a, b].filter((x) => x.claimed).length !== 1 || [a, b].filter((x) => !x.claimed).length !== 1)
      throw new Error(`Expected exactly one process to claim the release: ${JSON.stringify([a, b])}`);
    // Both claimant processes have exited. The next process proves the durable state survived the crash.
    const recovered = await runWorker('recover', key, 'worker-recovery-' + randomUUID());
    if (!recovered.recovered || recovered.phase !== 'pos_created' || recovered.staleCasRows !== 0)
      throw new Error(`Crash recovery did not preserve the single Clover order: ${JSON.stringify(recovered)}`);
    console.log('PASS: two independent OS processes contended for one PostgreSQL claim; exactly one won.');
    console.log('PASS: after the winning process exited, a new process persisted the simulated Clover lookup result by CAS.');
    console.log('PASS: the stale worker CAS was rejected; only the recovery worker can advance the release claim.');
  } finally {
    await request('DELETE', `fh_kv?key=eq.${encodeURIComponent(key)}`);
  }
}
