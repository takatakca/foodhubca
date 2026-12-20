#!/usr/bin/env node
// Proof of the screen webhook with ONE test order at 0.00 $: relay token → Food Hub → Clover order + kitchen ticket.
// Read prove-webhook-lib.mjs first. No dependency: Node 22 only.
//
//   From inside the screen's own agent container (any relay, Coolify included: it already has the token, the
//   address and its SCREEN_ID, and the request leaves from where the agent's requests leave):
//     docker cp prove-webhook.mjs <s09-agent>:/tmp/ && docker cp prove-webhook-lib.mjs <s09-agent>:/tmp/
//     docker exec <s09-agent> node /tmp/prove-webhook.mjs
//     docker exec <s09-agent> node /tmp/prove-webhook.mjs --store-name "PPP Pizzeria" --send
//   Or on a relay host installed with setup.sh, from deploy/screens (the .env the relay already uses):
//     docker run --rm --env-file .env -v "$PWD":/kit:ro node:22-alpine node /kit/prove-webhook.mjs --screen s09
//
// Without --send it only reads. With --send it creates one real order marked TEST (0.00 $) in Food Hub and on the
// Clover register of the screen's kitchen: the owner decides when, and cancels it in Food Hub afterwards.
import { EXIT, parseArgs, runProof, USAGE } from './prove-webhook-lib.mjs';

const parsed = parseArgs(process.argv.slice(2), { screen: process.env.SCREEN_ID });
if ('errors' in parsed) { console.error(parsed.errors.join('\n')); console.error(`\n${USAGE}`); process.exit(EXIT.usage); }
if (parsed.args.help) { console.log(USAGE); process.exit(0); }

const base = (process.env.FOODHUB_URL ?? '').trim().replace(/\/+$/, '');
const token = (process.env.FOODHUB_SCREENS_AGENT_TOKEN ?? '').trim();
if (!/^https:\/\/[^/\s]+$/.test(base) || !token) {
  console.error('FOODHUB_URL (https://…, sans chemin) et FOODHUB_SCREENS_AGENT_TOKEN sont requis : les mêmes que dans le .env du relais.');
  process.exit(EXIT.usage);
}

/** One request to Food Hub. Never follows a redirect (the token must not travel elsewhere), never throws. */
async function request(method, path, body) {
  try {
    const res = await fetch(`${base}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

const result = await runProof({ args: parsed.args, request });
for (const line of result.lines) console.log(line);
process.exit(result.exit);
