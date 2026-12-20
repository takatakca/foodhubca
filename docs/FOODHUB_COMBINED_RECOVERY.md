# FoodHub combined recovery

Draft only · 2026-12-19 EST · Codex FoodHub · #358

## Candidate and scope

This candidate is a single change set against `ee47fbbc2e704f1d70864fa7f7232795fc30099f`. Use the reviewed head of the combined PR as a unit. Keep the individual drafts for provenance. Do not stack all four PRs or deploy a stale agent separately.

| Source | Reviewed revision | Included work |
| --- | --- | --- |
| #405 | `091e43b42a6e5898e2dae83a5bc37429256b6e47` | Offline Option A generator and tests, with additional duplicate and template checks |
| #407 | `7c5cc73a5d791e894a663d4065568e8651cc90da` | Matched webhook receipts, extended to an isolated proof protocol |
| #408 | `c6b8daa22f9442d4d336d442666cb45affdc7069` | First-response recovery, extended with authorization, assignment, view and interruption tests |

Both original handoff and log entries are retained. #400 has no remaining diff against this base. #406 is a separate OAuth fallback. It is not needed for the screen path. No production state, credentials, sign-in links, merchant secrets or private logs belong in the PR.

## Isolated verification

Use a clean disposable checkout without merchant configuration. Run `npm ci`, then the following checks. Network for package installation must be independent of production access.

```sh
node tests/fixtures/screen-agent-recovery.mjs
npx --no-install vitest run tests/option-a-apply-payload.test.ts tests/screens-webhook-proof.test.ts tests/screen-agent-recovery.test.mjs tests/screen-capture-request.test.mjs tests/screens-relay-capture-e2e.test.ts
```

The six-slot fixture uses simulated browser events. The Chromium relay integration uses a local provider fixture and fake POS HTTP. The proof suite exercises real request handlers in memory with intercepted Clover requests. It verifies 16 destinations, repeated order codes, a zero-price line, no payment writes, and a simulated ticket. Confirm the Chromium cases ran and record all skips. The combined CI must also cover TypeScript, lint, build, Postgres replay, tablet contracts and application checks. Report release parity separately. Never bypass the release check or trigger a production rollout to clear CI.

The updated proof CLI is read-only by default. Never execute an older copy to send a test. An old server rejects the new proof because the body has no ordinary orders array. Send mode only applies on an isolated hub with explicit in-memory storage, retry timer off, payment recording off and the Clover sandbox URL. Keep printing contained. Never point a production resource at a test register. The CLI cannot attest to a real provider login, independent register readback or a physical ticket. Use the test suite for rehearsal. No production test command is authorized here.

## Operator investigation before changes

1. Preserve profiles, current image digests, health history and restart counters. Record the deployed application SHA and the separate relay image/version. Inspect the FoodHub VPS2 environment only. Correlate 2026-12-20 03:08–03:20 UTC and 04:09–04:20 UTC across all six browser/agent containers, gateway, application and proxy.
2. Inspect container exit times and reasons, OOM flags, kernel memory pressure, CPU throttling, disk saturation, browser debugging connection failures, health transitions and proxy upstream timeouts. Compare them with successful database traffic. Record sanitized counts, first and last UTC observations and recurrence. Never export environment contents, page data, headers, order details or raw authentication logs.
3. Verify TLS and inbound routing from a second independent network. Compare the authenticated wall with fresh heartbeat timestamps. A 401 on anonymous slot access is a guard check only. Do not infer a host reboot from several simultaneous browser failures. Do not restart the fleet as a diagnostic.
4. Stop on a new timeout, crash, increasing reload counters, stale heartbeat, unknown screen, missing permissions or unconfirmed assignment. A refused command after reassignment requires a new operator decision. Confirm only one production relay owns each profile.

## People and release gates

- Matt and the provider owners use their existing authorized sessions personally. Start with s01, then s02, s09, s10, s15 and s16 one at a time. Remain offline for orders. Verify the exact merchant, active order view and kitchen twice at least two minutes apart. Never supply credentials or MFA codes to an agent. Never switch accounts. If the wrong merchant is open, stop.
- DoorDash needs verified provider store IDs for each eligible kitchen. Keep the protected store excluded. Uber Eats uses the active web order view here. The Skip web portal cannot supply order evidence. A supported Live Orders source with line details is required. The existing Android observer reports counts only. Keep Skip blocked until verified.
- Use the [Option A packet](FOODHUB_OPTION_A_APPLY_PACKET.md) for offline review only. Obtain distinct verified registers for SAINT_LEONARD and NDG_MAIN, leaving NDG_6284 separate. Compare all 16 IDs with a fresh authorized before snapshot. Confirm the two NDG OOeuf entries by different provider IDs. Never infer a register from a brand, address or global fallback.
- Matt must separately authorize integration, release and any production mapping mutation. After approval only, verify the approved app commit at /api/release and the intended agent release in each heartbeat. Keep the previous immutable versions available. Inspect health, gateway and all six slots again. The mapping operator must re-read each authorized change, verify scope, kitchen and register, and stop on drift. Do not re-open a store.
- Require an approved isolated order-detail event on the intended active view, authenticated delivery, one persisted FoodHub record, one corresponding test register record independently read back, duplicate suppression, and a witnessed kitchen alert and ticket for each slot. Confirm the kitchen device is visible, signed in and audible. Record only sanitized correlation evidence. On uncertainty, stop and reconcile. No blind resends.
- Activation and any production proof require their own explicit authorization. Do not enable channels or send a production order from this runbook. If a regression occurs, retain the incident evidence, stop the rollout and seek authorization to restore the pinned prior version. Never discard profiles or overwrite a newer mapping.
