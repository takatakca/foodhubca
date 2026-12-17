# Food Hub release, preview and rollback

## Owner-controlled production path

The owner approves releases and merges through a pull request to `main`. The documented path uses the existing native Coolify GitHub App for pushes to `main` in `takatakca/foodhubca`. Coolify builds `/Dockerfile` on Contabo for the approved source commit and runs the service on port 3000. Keep one production consumer for webhooks, scheduled sync and orders. [Native release procedure](DEPLOYMENT.md)

The GitHub workflows have separate roles.

- Food Hub CI checks the candidate revision, including simulated HTTP and disposable PostgreSQL crash replay. [CI workflow](../.github/workflows/ci.yml)
- Food Hub image builds and smoke-tests pull requests. It publishes GHCR artifacts from eligible `main` and `v*` runs. Use the full OCI revision label and immutable `sha256` digest to identify the image for a preview or rollback rehearsal. The running native Coolify image identity is recorded separately. [Image workflow](../.github/workflows/image.yml)
- Verify Food Hub production release compares the public service with an expected Git SHA. An operator can select `main` for a manual read-only check. Scheduled checks opt in through `FOODHUB_PRODUCTION_VERIFY_ENABLED=true`. [Verification workflow](../.github/workflows/verify-production.yml)
- Deploy Food Hub to Coolify is the retired Actions controller. Its job is explicitly disabled and records `skipped`. The October 2026 instructions to set deployment variables and tokens or switch production to the mutable GHCR `:main` tag applied to that historical proposal. Follow the native release path above for the current service. [Disabled workflow](../.github/workflows/coolify-deploy.yml), [original checklist](https://github.com/takatakca/foodhubca/issues/46)

## Prepare the preview and rollback

1. From authorized Coolify access, record the existing resource, service port, domain, deployment ID, source SHA, running image identity, health and restart settings, and the persistent `/app/data/media` mount. Record environment variable names only. Keep `SESSION_SECRET` stable on the current service.
2. Back up Supabase, the media volume and configuration before an owner-approved production cutover. Record the known-good running revision and the restore procedure. Rehearse recovery in an isolated environment. Confirm the current backup and restore evidence in the release checklist.
3. For a registry-backed preview, use the approved image digest and a protected hostname. Give the preview a disposable database and sandbox provider credentials. Set `FOODHUB_PUBLIC_URL` to the preview origin, `FOODHUB_INTERNAL_SYNC_MIN=0`, `FOODHUB_WATCH_INTERVAL_S=0` and `LIVE_CONNECTORS_GLOBAL_ENABLED=false`. Food Hub otherwise starts Watchtower and order recovery immediately and repeats them every 30 seconds. Keep incoming crons off the preview and restrict its outbound connections to the test services. Set `FOODHUB_TRUST_PROXY=true` only behind the trusted staging proxy. Keep production webhooks, payment endpoints and scheduled workers on the existing production resource.
4. Verify that the pinned preview serves its expected full SHA and that the restored fixture retains its data and access controls. Keep the provider tablet fallback available pending merchant certification.

Package visibility is independent of repository visibility. Test an anonymous pull from a clean client when public access is expected. For private pulls, the owner supplies registry access with `read:packages` through the approved credential store. Any visibility change belongs to the owner because a public package may be irreversible.

## Restore a backup to an empty target

1. In the isolated source, save a synthetic record and its operator note through Food Hub. Upload a menu image and record its URL and SHA-256. Record which kitchen a limited account can see and which actions the protected store denies.
2. Stop writes to the test fixture so its database and media represent the same point in time. Save a PostgreSQL custom-format dump, the app role definitions and grants, the media volume and the matching service configuration. Keep credentials in the approved private secret store. Record the capture time, source revision, mount path and checksums.
3. Take the source offline. Prepare an empty database and a fresh media volume with the preview settings above. Check the archive checksums against the capture record before restoring. Recreate the application roles and memberships before restoring the database so ownership, grants and row-level policies can be applied. Restore the media at the configured path with access for the runtime user. For a managed Supabase target, follow its supported recovery procedure for managed roles.
4. Start the known-good revision against the replacement database. Verify its full release SHA, the database check in `/api/health` and anonymous denial on the orders API. Record the HTTP status and individual check results. Disabled workers can leave the rehearsal’s Watchtower or recovery checks stale. Keep them disabled and investigate any database or read-back failure. Sign in to read the saved fixture and note, repeat the kitchen and protected-store checks, and download the image through its original media path. Compare the returned bytes to the saved SHA-256. Repeat the applicable checks after starting the candidate on the restored data.
5. Keep the source and target identities, elapsed recovery time, build identities and check results in the private release record. The production checklist also requires a current native Coolify deployment record, an approved backup of the live resources and an owner-controlled cutover. [Deployment procedure](DEPLOYMENT.md) · [Go-live checklist](https://github.com/takatakca/foodhubca/issues/46)

## Compare a tablet’s last incident before restarting Watchtower

Use the same consistent source snapshot and isolated restore as in the rehearsal above. The older Watchtower on `5d2ff67f` recorded the same automatic closure for the end of service and a tablet coming back online. If it closed an incident before the upgrade or during rollback, a later run may create another incident and call the kitchen again. The aggregate inventory below counts only open incidents. Include tablets whose last incident is already closed. [Observed service-hour cycles](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7336228119) · [Tablet recovery change](https://github.com/takatakca/foodhubca/pull/303)

In a private `psql -X` session on the source snapshot, run the check from the repository root with an authorized read-only connection that can see the relevant records. Enter the device ID from the private inventory and the incident ID from the release record. Use the same inputs on the isolated target while its workers and provider outputs are still stopped.

```psql
\set ON_ERROR_STOP on
\prompt 'Device ID from private inventory: ' device_id
\prompt 'Expected incident ID from source: ' expected_incident_id
\i scripts/preflight-tablet-first-call.sql
```

The check reads the most recent offline incident for that device, including a resolved incident. Supplying the expected ID checks whether that incident is still the latest. A mismatch can reveal a newer incident and a separate first-call reservation. Blank input, no result, a database permission error, or an ambiguous or inconsistent record leaves the comparison inconclusive. Use PostgreSQL 16 or later. [Read-only SQL](../scripts/preflight-tablet-first-call.sql)

Compare all columns on the two snapshots, keeping the fingerprints in the private release record. For a tablet still assigned to the same kitchen, look for `checkpoint = match` and `kitchen_match = same` on both sides. The fingerprints compare the recorded assignment and signal fields, the incident’s history, its first-call reservation and the attributed first-call receipts. A change to the heartbeat or the latest Watchtower tick can change this comparison on a running source. Take the two readings against the captured snapshot and its restore.

A `generic_auto` closure leaves physical recovery unproven. A reservation alone shows that Watchtower claimed an attempt. An accepted receipt identifies the route used at dispatch (`shared_line` or `kitchen_fallback`). Later escalation calls and SMS are recorded separately. A missing receipt after a reservation, multiple receipts, or inconsistent evidence needs private reconciliation before resuming calls. If the stored destination is masked, matching stored values still requires checking the configured destination, provider outcome and receipt at the kitchen. The owner decides when to resume the worker.

## Restoring 42ab0a4 with tablet data written before or after #303

Use this check when the owner considers restoring `42ab0a4e477c99bf4ae53a3cfa1dc496f97ca439` against a database that retains kitchen tablet registrations. This image can interpret a recent enrollment timestamp as a heartbeat and reopen a store that the tablet guard paused. It can also interpret a new registration with an empty `lastSeenAt` as indefinitely offline, open a critical incident and call when escalation is due. Both effects occurred against a simulated provider. [Two rollback cases](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7288335769)

1. **Inventory the snapshot.** Run the SQL below against a consistent backup using an authorized connection with full visibility of the three tables. Keep a private record of the device assignments, signed signals, guard episodes, store pause owners and expiry times, and open incidents with their call receipts. Include manual pauses and protected stores.

   ```bash
   psql -X -v ON_ERROR_STOP=1 -f scripts/preflight-device-heartbeat-rollback.sql
   ```

   Expect one row. An empty result or a permissions error means the role could not establish a complete inventory. The seven counts describe the stored state at the time of the query. Check the individual records and actual provider state when reconciling a kitchen. [Read-only inventory](../scripts/preflight-device-heartbeat-rollback.sql)

2. **Isolate the rollback target before startup.** Leave incoming orders with the existing consumer during rehearsal. Set `FOODHUB_WATCH_INTERVAL_S=0`, `FOODHUB_INTERNAL_SYNC_MIN=0` and `LIVE_CONNECTORS_GLOBAL_ENABLED=false`. Restrict outbound connections to the rehearsal services. Voice uses Twilio independently of the marketplace switch.

   Admit only the release, health and other verified read-only checks. Keep the cron watch, sync and reopen requests off the target. A signed-in console can poll `GET /api/foodhub/pulse` and send sync requests. The manual watch and test-notification actions also run work. Sync and timed reopen can release expired pauses independently of the guard. Drain in-flight work before comparing records. [Pulse](../app/api/foodhub/pulse/route.ts) · [Scheduled checks](../app/api/foodhub/cron/watch/route.ts)

3. **Compare the restored state.** Verify the full SHA, database check and saved data. Re-read the same pauses, episodes, incidents and receipts. On this image, disabling the guard, revoking its last tablet, or a failed configuration read can trigger a resume. Even a blocked provider write can leave the episode deleted. Preserve the snapshot and reconcile discrepancies before resuming workers.

4. **Reconcile each affected kitchen.** Confirm a signed heartbeat from its assigned physical tablet and compare the store status in the authorized merchant view. Preserve provider-tablet fallback coverage until the owner verifies a safe revision and authorizes reactivation. Resume with a single consumer and compare the first guard and Watchtower decisions with the captured records. If an escalation occurs, match the incident, kitchen and Twilio receipt to the approved shared destination in private. Check terminal delivery and human pickup separately.

## Verify the published service

Run the read-only check with the full approved Git SHA.

```bash
node scripts/verify-live.mjs --url https://foodhub.on2go.ca/ --sha FULL_40_CHARACTER_EXPECTED_GIT_SHA
```

The check requires the exact `/api/release` marker, HTTP 200 and a healthy database on `/api/health`, the public directory and its ON2GO CORS response, the login page, and HTTP 401 on anonymous order access. A database-free image build has a separate local smoke mode. [Verifier](../scripts/verify-live.mjs)

For the release record, include the UTC timestamp, approved Git SHA, native Coolify deployment status and running image identity, the public verifier result, and the backup or rollback evidence. Preserve the prior deployment in the release record. If the release fails, the owner restores the known-good deployment and saved data through the documented rollback and verifies the restored exact SHA. Keep one active webhook and sync consumer through the change. [Merchant go-live checklist](https://github.com/takatakca/foodhubca/issues/46)

Certify real provider authorization, durable order receipt, Clover and kitchen receipt, physical printing, signed tablet recovery, and phone escalation separately in the checklist. Use authorized sandbox exercises and the existing owner gate for production tests.

## Evidence observed on November 30, 2026

- The owner merged PR #279 as `42ab0a4e477c99bf4ae53a3cfa1dc496f97ca439`. CI and image publishing passed for that exact `main` commit. The published GHCR digest `sha256:f322ade1cf7a6671050d87fbb0b2afebe5eac47268a691a8e8573db76cc371a2` has that revision in its OCI label. [Owner merge](https://github.com/takatakca/foodhubca/pull/279), [CI](https://github.com/takatakca/foodhubca/actions/runs/46353009135), [Image](https://github.com/takatakca/foodhubca/actions/runs/46353009167)
- The public verifier passed at the exact commit at 06:37 UTC and `/api/health` returned HTTP 200 with all seven checks healthy. The retired Actions controller returned `skipped`. The native Coolify deployment record, current running image digest, and production backup and restore still need authorized confirmation. [Public release marker](https://foodhub.on2go.ca/api/release), [Skipped workflow](https://github.com/takatakca/foodhubca/actions/runs/46353679852)
- At 04:50 UTC, a disposable PostgreSQL rehearsal switched between the published `42ab0a4` image, the prior `cab173a07707598194cdd40926922226dc46e537` image at `sha256:90722e8b9aa20f035f6cebff4eec431ef55794ec40785395770d2ae16392270e`, and the published `42ab0a4` image again. The exact revision, health, access checks and protected test record remained verifiable at every step. [Rollback rehearsal evidence](https://github.com/takatakca/foodhubca/issues/155#issuecomment-7269138264)

- An isolated startup test exercised the tracked Node instrumentation on both `42ab0a4` and `cfaa2da` using a fake clock and local substitutes for workers. With sync and live connectors disabled, Watchtower and order recovery still ran at startup and at 30 seconds. Explicitly setting `FOODHUB_WATCH_INTERVAL_S=0` prevented both runs on both revisions. [Startup settings](../instrumentation.ts)

- Seven isolated rehearsals on the official `42ab0a4` image checked the two tablet data shapes above. With both timers at zero, a signed cron or authenticated console pulse could still issue a simulated store reopen and a simulated call. Blocking both sends prevented external requests while an active cron still deleted the guard episode. With both sends blocked and only read-only checks admitted for 34 seconds, the exact store pause and guard episode survived and no incident opened. A separate rehearsal confirmed that disabling the saved guard could release its pause at the next cron. [Scenario results and controls](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7289773634)

## Historical registry evidence

On October 9, 2026, PR #30 merged as `df9adb4263b29f3993d339b494ff52711b354ac3`. CI and image publishing passed, publishing `:main` and `:sha-df9adb4`. The image workflow's package-visibility request returned HTTP 404 at 12:45 UTC. That record establishes the original image publication and the unsuccessful visibility request. [PR #30](https://github.com/takatakca/foodhubca/pull/30), [CI](https://github.com/takatakca/foodhubca/actions/runs/37931778873), [Image](https://github.com/takatakca/foodhubca/actions/runs/37931778864)

## Standalone Docker Watchtower

The [standalone stack](../deploy/compose.watchtower.yml) is opt-in. Native Coolify continues to build the Dockerfile. Never start this stack with production settings while another instance processes orders. Docker Watchtower updates images. Food Hub’s public `checks.watchtower` measures its internal incident loop.

1. Verify that the digests for `ghcr.io/takatakca/foodhubca:latest`, `:main` and the approved `:sha-<short>` match. Save the prior digest for rollback before cleanup. Use a dedicated Docker host. Access to the Docker socket gives the updater control of that host. Only Food Hub carries the enable label in the selected Compose project.
2. Use Docker Compose 2.30 or newer. Set `FOODHUB_ENV_FILE` to an absolute path outside the checkout (raw key=value lines, no release SHA overrides) and `FOODHUB_MEDIA_VOLUME` to the existing media volume. Rehearse with isolated data and providers disabled. Check with `docker compose -f deploy/compose.watchtower.yml config --quiet`. Never publish expanded configuration.
3. On the selected standalone host, run `docker compose -f deploy/compose.watchtower.yml up -d --pull always`. Route the host proxy to loopback port 3000. Verify both services, the updater’s scan result, the running image digest and OCI revision, then compare `/api/release` and `/api/health` with the approved SHA and all seven checks. A registry push alone cannot prove an update.
4. For rollback, stop the updater first. Pin the previously verified digest in a local Compose override and recreate only Food Hub with the same volume and environment. Repeat the release and health checks before enabling automatic updates again.
