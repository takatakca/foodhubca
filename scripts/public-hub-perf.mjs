// Deterministic public-page payload baseline. This intentionally measures stable resource footprint, not wall-clock
// timing: CI host load must not turn a payload baseline into a flaky Core Web Vitals claim.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const PORT = Number(process.env.FOODHUB_PUBLIC_PERF_PORT) || 4818;
const APP = `http://127.0.0.1:${PORT}`;
const ROUTES = [
  '/hub', '/en/hub',
  '/hub/tarifs', '/en/hub/pricing',
  '/hub/inscription', '/en/hub/signup', '/es/hub/registro',
  '/legal/privacy', '/legal/terms', '/legal/support',
];

if (!fs.existsSync('.next/BUILD_ID')) {
  console.error('No production build found: run npm run build first.');
  process.exit(1);
}

const env = {
  ...process.env,
  NODE_ENV: 'production',
  NEXT_TELEMETRY_DISABLED: '1',
  PORT: String(PORT),
  FOODHUB_FORCE_MEMORY: 'true',
  FOODHUB_PUBLIC_URL: 'https://foodhub.on2go.ca',
  LIVE_CONNECTORS_GLOBAL_ENABLED: 'false',
};
const app = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT), '-H', '127.0.0.1'], {
  env, stdio: ['ignore', 'pipe', 'pipe'],
});
let appLog = '';
app.stdout.on('data', (d) => { appLog += d; });
app.stderr.on('data', (d) => { appLog += d; });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForApp() {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    try {
      const response = await fetch(APP + '/hub', { redirect: 'manual' });
      if (response.status === 200) return;
    } catch {}
    await sleep(150);
  }
  throw new Error('public performance server did not start');
}
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const unique = (values) => [...new Set(values)];

function resources(html) {
  const js = unique([...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]).filter((p) => p.startsWith('/_next/')));
  const css = unique([...html.matchAll(/<link\b[^>]*>/g)].flatMap((m) => {
    const tag = m[0];
    if (!/\brel="stylesheet"/.test(tag)) return [];
    const href = /\bhref="([^"]+)"/.exec(tag)?.[1];
    return href?.startsWith('/_next/') ? [href] : [];
  }));
  return { js: js.sort(), css: css.sort() };
}

async function bytes(path) {
  const response = await fetch(APP + path, { headers: { 'accept-encoding': 'identity' } });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer()).byteLength;
}

async function sample(route) {
  const response = await fetch(APP + route, { headers: { 'accept-encoding': 'identity' }, redirect: 'manual' });
  if (response.status !== 200) throw new Error(`${route}: expected HTTP 200, got ${response.status}`);
  const html = await response.text();
  const found = resources(html);
  if (!found.js.length) throw new Error(`${route}: no Next.js JavaScript resources found`);
  const js = await Promise.all(found.js.map(async (path) => ({ path, bytes: await bytes(path) })));
  const css = await Promise.all(found.css.map(async (path) => ({ path, bytes: await bytes(path) })));
  const signature = sha256(JSON.stringify({ js, css }));
  return {
    route,
    htmlBytes: Buffer.byteLength(html),
    jsCount: js.length,
    jsBytes: js.reduce((sum, item) => sum + item.bytes, 0),
    cssCount: css.length,
    cssBytes: css.reduce((sum, item) => sum + item.bytes, 0),
    signature,
  };
}

let exitCode = 0;
try {
  await waitForApp();
  const first = [];
  const second = [];
  for (const route of ROUTES) first.push(await sample(route));
  for (const route of ROUTES) second.push(await sample(route));

  console.log('Public Hub deterministic performance baseline (decoded first-party payload; timing intentionally excluded)');
  for (let i = 0; i < ROUTES.length; i++) {
    const a = first[i];
    const b = second[i];
    if (a.signature !== b.signature || a.jsBytes !== b.jsBytes || a.cssBytes !== b.cssBytes) {
      throw new Error(`${a.route}: resource footprint changed between identical samples (${a.signature} -> ${b.signature})`);
    }
    console.log(`  PASS ${a.route} html=${a.htmlBytes}B js=${a.jsCount}/${a.jsBytes}B css=${a.cssCount}/${a.cssBytes}B resources=${a.signature.slice(0, 16)}`);
  }
  console.log(`PASS ${ROUTES.length} public routes: identical first-party JS/CSS resource footprints across two samples`);
} catch (error) {
  exitCode = 1;
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  console.error(`--- app log ---\n${appLog.slice(-4000)}`);
} finally {
  app.kill('SIGTERM');
}
process.exit(exitCode);
