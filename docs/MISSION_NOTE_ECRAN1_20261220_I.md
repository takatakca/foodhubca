# Mission note I — 2026-12-21 (ÉCRAN1 successor, 00:42–00:50 UTC)

## 1. FoodHub — live still = main 2c2b819e
Probes 2026-12-21: 00:42:18Z / 307 -> /hub; 00:42:19Z /api/health 200 (database, sync, watchtower, recovery, inbox, clover, console all "ok"); 00:42:19Z /api/release 200 sha 2c2b819eaa55bb59f698c1c7eeda07275f4ab075 = foodhubca main head (includes #415; merged AND live by SHA). Re-check 00:45:49Z health 200, 00:45:50Z release 200.
verify:live read-only on that exact SHA, 00:42:37Z: PASS x6; anonymous /api/foodhub/orders 401 at 00:42:38Z.
Simulated orders E2E (local mocks; no real order/charge/notification) re-run on a worktree of exactly 2c2b819: 671 passed, 0 failed.
INTERMITTENCY (important): another agent (Codex FoodHub s01, #411 comment 00:45:04Z) recorded app and relay HTTP 503 with upstream timeouts at 00:43:24Z, 00:44:00Z and 00:44:43Z, control plane root 503 on the third pass, all six screen heartbeats stale at 00:44:52Z, and asks the VPS2 operator to inspect proxy, app and relay availability and the deployment queue read-only. My probes in the same window: 00:42:19Z 200 (before), 00:45:49Z 200 (after), and 18 further probes 00:46:14Z-00:46:59Z (/api/health, /api/release, /hub x6 rounds) all 200 in 0.19-0.80 s, release SHA unchanged 2c2b819e at 00:47:07Z. Conclusion: ingress is flapping; "stable" is NOT claimed. Screen heartbeats (six logins, zero captures) remain the real-order blocker. Hold s01 / no overlapping rollout, as that agent requests.
Operator staff test order (packet §A): NOT done. Latest #411 status (Codex FoodHub s01, 00:37Z) concerns #416 only; no Clover order ID, kitchen ring or taking-orders ON evidence exists. Limit, word for word (#411): "An authorized operator is needed for both and for merchant verification."

## 2. PR zero
Audits 18:30Z 10 -> ... -> 00:13Z 3 -> 00:42Z 3. Now: academytakatak 1 (#14), foodhubca 1 (#416), qmaps 1 (#500), other 21 = 0. I merged/closed nothing. Earlier merged/closed by others: https://github.com/takatakca/foodhubca/pull/415 (merged), https://github.com/takatakca/academytakatak/pull/12 and /13 (closed unmerged), mimtcaapp #207/#215/#220, seotakatak #14/#15/#17 (merged).
- foodhubca #416: now ready-for-review (not draft), head 14933ddc (was f7b32967 then cad0772). A review found a duplicate team-chat alert on retry after a post-send save failure; fix 14933dd in progress. CI at 00:45Z: Crash replay success, public-release-proof success, verify and image IN PROGRESS, state unstable; automated Claude review did not run (usage balance). NOT green, not merged. Owed (packet §H + addendum): exact-head green CI, human review of 14933dd, operator synthetic-alert proof, then verify:live on the new SHA. It changes live Clover/Watchtower behaviour.
- qmaps #500: production unchanged (00:42Z qmaps.ca/api/v1/collections 404; API release 8e6ffa9...; main 439fb2e2). Sequence unchanged (§B).
- academytakatak #14: unchanged (clean). Sequence unchanged (§C).
No PR closed: none is a duplicate or provably obsolete.

## 3. Programs
(a) TAK Auth/KnowledgeAI: decision package final https://github.com/takatakca/knowledgeAI/blob/claude/keen-maxwell-y5kjme/docs/TAK-AUTH-DECISION-PACKAGE-20261220.md (4f87813e). #675 receipt: still absent; latest status note (00:13:49Z) "Sauvegarde Supabase vérifiée et restauration testée : NON." Mechanics in packet §D. Nothing activated.
(b) TAKATAK.CA: live release 02f32d79fd9ba5d6e1c8658783be8ec97e5477f4 (00:42Z); takatak-v1 main 39128d93 (272 ahead; unchanged); deploy workflow last run cancelled 18:41Z. No safe non-visual defect; /llms.txt 404 and no-store stay owner decisions. Packet §D.
(c) review.takatak.ca = 000 at 00:42Z, no DNS; packet §E unchanged.
(d) Rapide = R2F: "GitHub access to this repository is not enabled for this session." Packet §F.
Packet: https://github.com/takatakca/foodhubca/blob/claude/keen-maxwell-y5kjme/docs/OPERATOR_PACKET_ECRAN1_20261221.md

## 4. Remaining blockers (word for word)
- "An authorized operator is needed for both and for merchant verification."
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."
- #416 CI not green and review finding open; qmaps API 511 behind main; takatak.ca 272 behind; review.takatak.ca no DNS; academy #14 owner decision.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-20
