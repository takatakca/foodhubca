# Mission note G — 2026-12-20/21 (ÉCRAN1 successor, 00:01–00:10 UTC)

## 1. FoodHub — live still = main 2c2b819e
Probes 2026-12-21: 00:01:01Z / 307 -> /hub; 00:01:01Z /api/health 200 (database, sync, watchtower, recovery, inbox, clover, console all "ok"); 00:01:02Z /api/release 200 sha 2c2b819eaa55bb59f698c1c7eeda07275f4ab075 = foodhubca main head (includes #415 16-store routing; merged AND live by SHA). Re-check 00:04:32Z health 200 / release 200 (same SHA).
verify:live read-only on that exact SHA, 00:01:21Z: PASS ×6 (exact SHA, public directory + CORS, health, /login, anonymous /api/foodhub/orders denied = 401 at 00:01:22Z).
Simulated orders E2E (local mocks Uber/DoorDash/Skip/Clover; no real order/charge/notification) re-run on a worktree of exactly 2c2b819: build + verify:foodhub = 671 passed, 0 failed.
Open real-world proof: staff test order via a merchant app. Operator packet ready: docs/OPERATOR_PACKET_ECRAN1_20261221.md §A (7 steps, ~10 min). Latest agent status (#416 note, 18:49 EST): "Live ... remains #415 2c2b819e 7/7, six logins and zero captures." Limit, word for word (#411): "An authorized operator is needed for both and for merchant verification."

## 2. PR zero
Audits: 18:30Z 10 -> 21:19Z 5 -> 22:11Z 5 -> 22:52Z 3 -> 23:17Z 2 -> 23:32Z 2 -> 00:01Z 3. Now: academytakatak 1 (#14), foodhubca 1 (#416, NEW draft by another agent: Clover-retry alert, CI green per its note; "No deploy or activation"; it touches live Clover/Watchtower behaviour with human-alert proof still owed per #46, so NOT merged), qmaps 1 (#500), other 21 = 0. I merged/closed nothing.
Merged/closed earlier by others: https://github.com/takatakca/foodhubca/pull/415 (merged), https://github.com/takatakca/academytakatak/pull/12 and /13 (closed unmerged), mimtcaapp #207/#215/#220, seotakatak #14/#15/#17 (merged).
Exact sequences prepared (operator packet §B, §C): qmaps = deploy main 439fb2e2 to the API, confirm /release SHA on 4 bases, re-run public-probes (collections still 404 at 00:01Z; live API 8e6ffa9, 511 commits behind); academytakatak = owner decides whether stack #12–#14 is wanted; if yes one reviewed PR vs main + Coolify UUID/SHA/ready proof. No PR is closed as duplicate/obsolete: none qualifies with evidence.

## 3. Four programs — state
(a) Boss + TAK Auth + Knowledge AI: decision package final (no activation): https://github.com/takatakca/knowledgeAI/blob/claude/keen-maxwell-y5kjme/docs/TAK-AUTH-DECISION-PACKAGE-20261220.md (commit 4f87813e92323c99f13ae12d3c011551a1648404). Receipt format (from takatak-v1 scripts/production-migration-normalization.mjs): a comment URL https://github.com/takatakca/takatak-v1/issues/675#issuecomment-<n>; no such receipt exists; needs production DB access + a person who may sign. Limit: not producible by this session.
(b) TAKATAK.CA: live release 02f32d79fd9ba5d6e1c8658783be8ec97e5477f4; takatak-v1 main 39128d93 (272 ahead). New finding: the automatic deploy workflow "TAKATAK Coolify production deploy" last run 2026-12-20 18:41Z = cancelled; earlier run failed at "Read Coolify history and refuse ambiguous or concurrent deployment"; main CI run pending/none since. coolify.takatak.ca / lab.takatak.ca are not reachable from this session (proxy not allowed; I did not change settings); #675 14:21Z note says lab 503, Coolify no response. No safe non-visual defect to fix; /llms.txt 404 and no-store stay owner decisions. Deploy packet: operator packet §D.
(c) review.takatak.ca = 000 (no DNS). Operator packet §E (DNS record, Coolify domain+HTTPS, verify); depends on §D (routing code must be live).
(d) Rapide = R2F: "GitHub access to this repository is not enabled for this session." Packet §F.

## 4. Remaining blockers (word for word)
- "An authorized operator is needed for both and for merchant verification."
- "GitHub access to this repository is not enabled for this session."
- #675 signed backup/restore receipt: absent.
- Coolify (takatak) deploy history blocks the automatic deploy; takatak.ca 272 commits behind.
- qmaps API 511 commits behind main; review.takatak.ca no DNS.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-20
