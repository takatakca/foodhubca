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

## Historical registry evidence

On October 9, 2026, PR #30 merged as `df9adb4263b29f3993d339b494ff52711b354ac3`. CI and image publishing passed, publishing `:main` and `:sha-df9adb4`. The image workflow's package-visibility request returned HTTP 404 at 12:45 UTC. That record establishes the original image publication and the unsuccessful visibility request. [PR #30](https://github.com/takatakca/foodhubca/pull/30), [CI](https://github.com/takatakca/foodhubca/actions/runs/37931778873), [Image](https://github.com/takatakca/foodhubca/actions/runs/37931778864)
