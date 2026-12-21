# Mission note J — 2026-12-21 (ÉCRAN1 successor, 00:51–01:05 UTC)

## 1. FoodHub — live SHA = main 2c2b819e, but INGRESS STILL FLAPS (NOT STABLE)
Series 2026-12-21 (every ~12 s; each cell = HTTP status/seconds; paths /api/health /api/release /hub):
```
00:51:10Z /api/health=200/0.756503 /api/release=200/0.382366 /hub=200/0.297540
00:51:23Z /api/health=200/0.270480 /api/release=200/0.187246 /hub=200/0.227103
00:51:36Z /api/health=200/0.872237 /api/release=200/0.181345 /hub=200/0.235077
00:51:49Z /api/health=200/0.652470 /api/release=200/0.248238 /hub=200/0.328860
00:52:03Z /api/health=200/0.751764 /api/release=200/0.210622 /hub=200/0.253479
00:52:16Z /api/health=200/0.720465 /api/release=200/0.372146 /hub=200/0.294634
00:52:29Z /api/health=200/0.205048 /api/release=200/0.418887 /hub=200/0.301434
00:52:42Z /api/health=200/0.691255 /api/release=200/0.256638 /hub=200/0.270684
00:52:56Z /api/health=200/0.873954 /api/release=200/0.217355 /hub=200/0.280159
00:53:09Z /api/health=200/0.762545 /api/release=200/0.295210 /hub=200/0.280107
00:53:22Z /api/health=200/0.826810 /api/release=200/0.395941 /hub=200/0.302334
00:53:36Z /api/health=200/0.749743 /api/release=200/0.376584 /hub=200/0.281366
00:53:49Z /api/health=200/0.664360 /api/release=200/0.226744 /hub=200/0.231537
00:54:02Z /api/health=200/0.274941 /api/release=200/0.199722 /hub=200/0.341373
00:54:15Z /api/health=200/0.799013 /api/release=200/0.265765 /hub=200/0.285026
00:54:29Z /api/health=200/0.750088 /api/release=200/0.423550 /hub=200/0.246687
00:54:42Z /api/health=000/14.565006 /api/release=000/14.714810 /hub=000/14.726361
00:55:38Z /api/health=200/3.236472 /api/release=200/0.434832 /hub=200/0.474137
00:55:54Z /api/health=200/0.724482 /api/release=200/0.160476 /hub=200/0.227580
00:56:07Z /api/health=000/15.001261 /api/release=000/14.746228 /hub=000/15.001968
00:57:04Z /api/health=000/14.725146 /api/release=000/14.730888 /hub=000/14.763131
00:58:01Z /api/health=000/14.732897 /api/release=000/14.728695 /hub=000/14.748328
00:58:57Z /api/health=200/0.893190 /api/release=200/0.360134 /hub=200/0.282621
00:59:10Z /api/health=200/0.902284 /api/release=200/0.191209 /hub=200/0.367813
```
Summary: 24 rounds, 72 requests; 60 returned 200 (0.16-0.90 s, one 3.24 s), 12 returned HTTP 000 after a 15 s timeout = 4 failed rounds (00:54:42Z, 00:56:07Z, 00:57:04Z, 00:58:01Z, i.e. about 3.5 minutes of outage between 00:54:42Z and 00:58:57Z). Recovered at 00:58:57Z. Release SHA unchanged at 00:59:33Z: 2c2b819eaa55bb59f698c1c7eeda07275f4ab075 (= foodhubca main, includes #415). Earlier same session: 00:42:19Z 200, 00:45:49Z 200, 00:46:14-00:47:07Z 18/18 200; another agent saw 503s at 00:43-00:44Z. So the site is intermittently unreachable; verify:live (00:51:29Z) happened to land in a good window: PASS x6 on the exact SHA.
Simulated orders E2E (local mocks; no real order, charge or notification) on a worktree of exactly 2c2b819: 671 passed, 0 failed.
Operator evidence: none new. No VPS2 operator inspection result is posted on #411 (latest comments are the Codex 00:37Z and 00:45Z updates). Staff test order (packet §A): NOT done. Limit, word for word (#411): "An authorized operator is needed for both and for merchant verification."
Rollout recommendation: HOLD. No deploy, restart or rollout while ingress flaps; operator checklist added as packet §I.

## 2. PR zero
Audits 18:30Z 10 -> ... -> 00:42Z 3 -> 00:51Z 3. Now: academytakatak 1 (#14), foodhubca 1 (#416), qmaps 1 (#500), other 21 = 0. I merged/closed nothing. Earlier merged/closed by others: https://github.com/takatakca/foodhubca/pull/415 (merged), https://github.com/takatakca/academytakatak/pull/12 and /13 (closed unmerged), mimtcaapp #207/#215/#220, seotakatak #14/#15/#17 (merged).
- foodhubca #416: head 14933ddc (unchanged since 00:42Z), ready for review, state unstable. Exact-head CI at 00:51Z: Crash replay success, public-release-proof success, image success, verify IN PROGRESS (not green). Automated review skipped: "your organization has no extra usage available to pay for this review." Scope is 15 files incl. engine.ts +142/-34 and shared auth.ts; I read its alert test suite (alerts once on retry escalation for deadline/give-up/acknowledged, silent while snoozed, quiet when chat disabled or receipt arrives, no raw order/brand/error text in chat): covers the stated behaviour with in-memory dry-run only. Not merged. Owed: green exact-head CI at merge time, human review of the head (engine.ts, auth.ts first), operator synthetic-alert proof with a real chat endpoint (no real order), verify:live on the new SHA. See packet §H addenda.
- qmaps #500: unchanged (qmaps.ca/api/v1/collections 404 at 00:51Z; API release 8e6ffa9...; main 439fb2e2). Sequence in packet §B.
- academytakatak #14: unchanged (clean). Sequence in packet §C.
No PR closed: none is a duplicate or provably obsolete.

## 3. Programs
(a) TAK Auth/KnowledgeAI: decision package final https://github.com/takatakca/knowledgeAI/blob/claude/keen-maxwell-y5kjme/docs/TAK-AUTH-DECISION-PACKAGE-20261220.md (4f87813e). #675: still no receipt comment; latest status note (00:42:44Z): "Sauvegarde Supabase vérifiée et restauration testée : NON." Mechanics in packet §D. Nothing activated.
(b) TAKATAK.CA: live release 02f32d79fd9ba5d6e1c8658783be8ec97e5477f4 (00:51Z); takatak-v1 main 39128d93 unchanged, 272 commits ahead; deploy workflow last run cancelled 18:41Z. No safe non-visual defect; /llms.txt 404 and homepage no-store stay owner decisions. Packet §D.
(c) review.takatak.ca = 000 at 00:51Z, no DNS; packet §E unchanged.
(d) Rapide = R2F: "GitHub access to this repository is not enabled for this session." Packet §F.
Packet: https://github.com/takatakca/foodhubca/blob/claude/keen-maxwell-y5kjme/docs/OPERATOR_PACKET_ECRAN1_20261221.md

## 4. Remaining blockers (word for word)
- "An authorized operator is needed for both and for merchant verification."
- "your organization has no extra usage available to pay for this review." (#416 automated review)
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."
- FoodHub ingress flapping (4 of 24 rounds fully down); #416 verify not green + human review owed; qmaps API 511 behind main; takatak.ca 272 behind; review.takatak.ca no DNS; academy #14 owner decision.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-20
