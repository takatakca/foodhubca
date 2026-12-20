# Runbook — FoodHub deploy and s01 live proof (owner steps, 2026-12-20)

Target commit: `655b62718f33ac05baa3eb23685ade398a61787e` (FoodHub combined recovery #409), or the newer `main` head. As of 18:40Z, `main` = `f43214ddd0c9e2a12dde7926b7411d893c1de1b6` (docs-only, #412); code is identical to 655b627 and `npm run verify:foodhub` passed 671/0 on it.

**Status at 18:40Z:** the production verifier (run 50664474611) could not fetch `https://foodhub.on2go.ca/api/release` from GitHub runners (`TypeError`), while the 17:23Z release check had reached it and returned a SHA mismatch. Production has changed since then. Check the host first (step A0).
Why owner: Coolify (app `1ijktzayh4dbcnn37igo8ktv`) and the merchant apps/Clover need the owner's sessions. Nothing here needs a secret typed into chat.

## Why this route (do not change it)
- Production has one writer: Coolify's native GitHub App, deploy on push to `main` (docs/DEPLOYMENT.md §3, docs/RELEASE_GHCR_COOLIFY.md).
- `Deploy Food Hub to Coolify` (Actions) is deliberately disabled. Do not re-enable it: it would create a second production writer.

## A0. Is production up? (Coolify + browser, 1 min)
Open `https://foodhub.on2go.ca/hub` in a browser. If it does not load, or Coolify shows the app unhealthy or stopped, the priority is restoring service (Coolify → application → Restart, then the rollback in docs/DEPLOYMENT.md) before any new deploy. Record what you saw.

## A. Deploy the target SHA (Coolify, ~5 min)
1. Open Coolify → application `1ijktzayh4dbcnn37igo8ktv`. Source: repo `takatakca/foodhubca`, branch `main`, GitHub App `g-r-o-u-p-e-t-a-k-a-t-a-k-github`, "Deploy on push" ON.
2. In GitHub → Settings → GitHub Apps → that app → Advanced → Recent deliveries: find the push delivery for `655b627` (17:23Z). If it failed or is missing, click Redeliver.
3. If no new deployment started, click Deploy on the app (source commit = `655b627…`). Record the deployment ID.
4. Wait until the container is healthy (Coolify health check `node /app/scripts/check-runtime.mjs`).

## B. Prove the release (any machine with the repo, read-only)
```
git fetch origin main && git switch --detach 655b62718f33ac05baa3eb23685ade398a61787e
npm ci
npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 655b62718f33ac05baa3eb23685ade398a61787e
```
Pass = `/api/release` returns this full SHA, directory and CORS OK, `/login` 200, anonymous `/api/foodhub/orders` 401.
Then re-run the `Verify Food Hub production release` workflow (manual, ref main). Pass = `public-release-proof` green.
If it fails: do not take orders; see the rollback in docs/DEPLOYMENT.md (image `foodhub-rollback:20261015-before-auto`, after the owner's approval).

## C. s01 live run (owner, ~15 min, only after B passes)
1. Settings → go-live: confirm the store mapping is correct (Option A, Matt-approved on 2026-12-20).
2. Open the virtual screen (`/screens`) on the kitchen display. Confirm the heartbeat tile shows a recent timestamp.
3. Open the official merchant app (Uber Manager, DoorDash or Skip). Place ONE test order, or have a staff member do it, on a store the owner chooses.
4. Watch FoodHub orders: the order must appear, with the webhook received (`/api/foodhub/webhooks/...` log entry).
5. Confirm the order reaches Clover (Clover order ID shown on the FoodHub order).
6. Confirm the audible ring on the kitchen device. Note the device and time.
7. Turn taking-orders ON for the store and confirm the public storefront shows "accepting orders".
8. Record each step with a time (ET) and a screenshot in the Drive note.

## Report back
Post the Coolify deployment ID, the `verify:live` output and the s01 results (steps 2–7) as a signed comment on foodhubca issue #411.
