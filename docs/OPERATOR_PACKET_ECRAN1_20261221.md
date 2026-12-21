# Operator packet — everything left that needs a person with access (2026-12-21 00:05Z)

No secrets here. Each block: who, what, exact proof to post. Nothing below was executed by ÉCRAN1.

## A. FoodHub — real staff test order (≈10 min) — owner/operator with merchant apps
Pre-check (any machine, read-only): `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 2c2b819eaa55bb59f698c1c7eeda07275f4ab075` must print PASS ×6 (it did at 00:01:21Z).
1. FoodHub Settings → go-live: confirm store mapping = Option A, all 16 stores -> NDG_6284 register (#415).
2. Open `/screens` on the kitchen display; heartbeat tile shows a recent time.
3. In ONE merchant app (Uber Manager, DoorDash or Skip) a staff member places ONE test order on a store you choose.
4. FoodHub orders: the order appears; webhook logged.
5. The FoodHub order shows a Clover order ID (reached the NDG register).
6. Kitchen device rings; note device + time.
7. Turn taking-orders ON for that store; public storefront shows accepting orders.
Post as a signed comment on foodhubca issue #411: times (ET), Clover order ID, screenshot refs. Current limit, word for word: "An authorized operator is needed for both and for merchant verification." Latest agent status (#416 note, 18:49 EST): "Live ... remains #415 2c2b819e 7/7, six logins and zero captures." i.e. six screen logins still need the merchant sign-ins.
Do not accept a real customer order until step 5 and 6 pass. #416 (draft, Clover-retry alert) is another agent's; leave until its own proof.

## B. qmaps #500 — deploy then re-probe — qmaps operator
Live API = 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396, 511 commits behind main 439fb2e2; /collections, /me/collections, /me/collection-names answer 404 (qmaps.ca/api/v1/collections 404 at 00:01Z).
1. Deploy qmaps `main` 439fb2e2 (or newer) to the API via the normal qmaps deploy path.
2. Confirm `https://<api>/release` shows the new SHA on all four bases (api.qmaps.ca, qmaps.ca, www.qmaps.ca, qmaps.takatak.ca).
3. Re-run workflow "QMAPS collections live read-only" (public-probes) on PR #500; expect all PASS.
4. Only then is #500 mergeable (workflow-only, non-visual): post the green run link on the PR.

## C. academytakatak #14 — owner decision then one PR — owner
Facts: head 32 commits ahead of main, 148 files; only 1 commit over its base fleet/academy-recovery-fencing-20261219 (that base's PR #13 was closed unmerged). Academy CI success 2026-12-20 04:00Z.
1. Decide: is the recovery-lab stack (#12-#14) wanted on main? If no: close #14 with that reason.
2. If yes: one reviewed PR from the stack head against `main`, CI green.
3. Deploy only with proof: "actual Coolify deployment UUID, matching SHA and ready response" (/api/ready). ACADEMY_AUTODEPLOY_ENABLED must be true to deploy.

## D. TAKATAK.CA — deploy decision (272 commits) — owner/operator
Live release 02f32d79fd9ba5d6e1c8658783be8ec97e5477f4 (00:01Z); takatak-v1 main 39128d93 is 272 commits ahead. The automatic workflow "TAKATAK Coolify production deploy" (after green CI of main) last run 2026-12-20 18:41Z = cancelled; an earlier run failed at the step "Read Coolify history and refuse ambiguous or concurrent deployment". Issue #675 (14:21Z note): lab.takatak.ca 503, coolify.takatak.ca no response.
1. Operator: open Coolify (app uuid in the workflow), check there is no stuck/concurrent deployment, restore Coolify/Lab hosts.
2. BEFORE any deploy that applies DB migrations: signed backup + isolated restore; post it as a comment on takatak-v1 issue #675; the reconcile workflow only accepts the URL form `https://github.com/takatakca/takatak-v1/issues/675#issuecomment-<n>` (workspace/R2F train, includes privacy-rights R2F #544: Quebec Law 25 review needed).
3. Run "Reconcile TAKATAK production migrations" with apply=false first (audit), then apply=true only with the receipt.
4. Deploy; verify `https://takatak.ca/api/release` = the new main SHA and `/api/health/ready` 200.
Product decisions, unchanged: /llms.txt 404; homepage Cache-Control no-store.

## E. review.takatak.ca — DNS + Coolify (≈15 min) — domain/Coolify operator
1. DNS: add the record for review.takatak.ca to the same target as takatak.ca (31.220.96.134 at last lookup; confirm in your DNS panel).
2. Coolify: add review.takatak.ca as a domain with HTTPS on the existing TAKATAK app. Code creates neither DNS nor certificate.
3. Verify: `https://review.takatak.ca/` serves the /reviews page, links to auth/dashboard go to takatak.ca, `/api/health/ready` 200, deployed SHA matches. Needs step D done first for the /reviews routing code to be live.

## F. Rapide (R2F) — owner
Confirm "Rapide" = R2F RAPIDE2FIX and grant access to takatakca/r2fca. Limit, word for word: "GitHub access to this repository is not enabled for this session." V1 R2F lead intake stays disabled and "not production verified" until D.2 receipt and the privacy/Law 25 review.

## G. TAK Auth / KnowledgeAI private backend — owner decisions
See https://github.com/takatakca/knowledgeAI/blob/claude/keen-maxwell-y5kjme/docs/TAK-AUTH-DECISION-PACKAGE-20261220.md : issuer, private PostgreSQL, signing key, grant reviewer, first sources. Nothing activated.

## H. foodhubca #416 (Clover-retry alert) — proof owed before merge (added 00:20Z)
Facts: draft, head f7b32967 (updated 00:13Z), base main, files 6. Earlier head 9815fde had green CI + image + 14 integration tests + 37 crash checks; the new head's verify/image/crash replay were still running at 00:13Z, public-release-proof success. The suite failed 7/14 against production source 2c2b819e and passed 14/14 on the PR.
It changes live Clover/Watchtower alerting (same incident promoted in place, one chat alert on promotion, snooze/recovery, redacted body). Its own text: "Owner review, merge, deployment and live-test gates remain in force." It must NOT merge until:
1. CI is green on the exact head (verify, Crash replay (real Postgres), image, public-release-proof) — re-read at merge time, the head moves.
2. Owner reviews the alert transition and the serial-processing assumption (no distributed exactly-once).
3. Operator human-alert proof after deploy (per #46/#155/#411): with a configured team chat target, a SYNTHETIC critical promotion produces exactly one chat alert with no provider error text, order details or brand names; snooze and recovery clear it. Needs an operator with the console and chat configuration; never a real customer order.
4. After merge: `verify:live --sha <new main>` must PASS, /api/release = new SHA, health 200.
Merge only then. Merged is not live; prove by SHA.

## D addendum — #675 receipt status (00:13:49Z)
Fresh status note on takatak-v1 #675 (another agent, 00:13:49Z): "Sauvegarde Supabase vérifiée et restauration testée : NON." No comment of the form issues/675#issuecomment-<n> carrying a signed backup + isolated restore receipt exists, so the reconcile workflow's apply=true is correctly refused.

## H addendum (00:46Z) — #416 moved again
#416 was marked ready for review (draft=false) and its head moved to 14933ddc (title now "Keep screen outages visible and protect Clover retry alerts and kitchen calls"). A review reported a duplicate team-chat alert on retry after a post-send save failure; the author's fix 14933dd reserves the send before posting. At 00:45Z: Crash replay (real Postgres) success, public-release-proof success, verify and image still in progress, mergeable_state unstable. The automated Claude review did not run (usage balance message on the PR). Still owed, unchanged: green exact-head CI at merge time, a completed owner/human review of the new head (re-run the lost-write case with an intercepted chat endpoint), then operator synthetic-alert proof, then verify:live on the new SHA. Merge is NOT safe yet; head will move again.

## I. Ingress incident — operator checklist (added 01:02Z; read-only first)
Evidence: a 24-round series 00:51:10Z-00:59:10Z (12 s apart; /api/health, /api/release, /hub) = 16 rounds all 200 (0.16-0.90 s), then HTTP 000 (15 s timeout) on all three paths at 00:54:42Z, again at 00:56:07Z, 00:57:04Z, 00:58:01Z (about 3 minutes), one slow 200 (3.2 s on /api/health at 00:55:38Z), recovered 00:58:57Z. Release SHA never changed (2c2b819e). Other agent: 503 upstream timeouts 00:43-00:44Z and stale heartbeats.
VPS2/Coolify operator, in order, read-only: (1) proxy (Traefik) logs for upstream timeout / 502 / 503 around those times; (2) app container restarts and health (`node /app/scripts/check-runtime.mjs`) and memory/CPU; (3) relay container and the single-consumer rule (no two order consumers); (4) Coolify deployment queue: any build running on the same host starves the app; (5) disk/RAM on the VPS. Do NOT roll out, restart or reset while orders may flow; no overlapping rollout (agent request on #411). Post findings on #411.
Rule for me and others: no claim of "stable" until a series of at least 30 minutes shows zero non-200.

## H addendum 2 (01:02Z) — #416 scope and review gap
Head 14933ddc, 15 files (+~480/-~50): engine.ts +142/-34, auth.ts +10, incidents and pulse routes, pulse.ts, types, ai.ts, notify/index.ts, scoped-incidents.ts, docs, 6 test files. The title now covers "screen outages ... and kitchen calls" (wider than the first "Clover retry alert"), so the earlier review no longer covers the head. The automated Claude review was skipped: "your organization has no extra usage available to pay for this review" (someone with write access can comment `@claude review` once usage is available). verify was still in progress at 00:51Z; Crash replay, image and public-release-proof success. A human reviewer should read engine.ts and auth.ts first (auth.ts is shared access control).

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-20
