# Mission note D — 2026-12-20 (ÉCRAN1 successor, 22:52–23:00 UTC)

## 1. FoodHub — BACK UP (first answer all day)
Fresh probes 2026-12-20: / HTTP 307 -> /hub at 22:52:15Z; /api/health HTTP 200 at 22:52:16Z {"ok":true,"status":"ok", checks database/sync/watchtower/recovery/inbox/clover/console all "ok"}; /api/release HTTP 200 at 22:52:16Z sha a931ee4ec82ebe2bac869586205ef61ab0762cbe (Merge #403, 2026-12-20T01:14Z). Last 000 probe: 22:12:43Z. Who restored it is unknown to me (no operator evidence in GitHub); I did nothing to cause it.
LIVE != main: main is 86c058162ed9eb2fbd184f195665556fd2bf9138 (23 commits ahead, incl. #409/#413/#414). Merged is NOT live for those. (ÉCRAN 13 verifier run 50686989753 at 22:13Z recorded the same live SHA.)
Proof run (read-only, GET only), 22:52:30Z: npm run verify:live --sha a931ee4e...: PASS /api/release exact SHA; PASS /api/public/directory (brands, kitchens, ON2GO CORS); PASS /api/health ok; PASS /login; PASS /api/foodhub/orders anonymous denied (401 application/json 22:52:32Z). /hub 200, /commander 200.
Orders flow, safe data only: simulated E2E on the exact live SHA a931ee4 (isolated worktree, local mocks of Uber/DoorDash/Skip/Clover, no real order/charge/notification): next build + npm run verify:foodhub = 671 passed, 0 failed. NOT done: a real provider-to-Clover-to-kitchen order on production; that needs the owner's merchant apps. Limit, word for word (#411): "An authorized operator is needed for both and for merchant verification." No real production order was placed or verified by me.

## 2. PR zero (24 repos)
Audits: 18:30Z 10 -> 21:19Z 5 -> 22:11Z 5 -> 22:52Z 3. Now: academytakatak 1 (#14), foodhubca 1 (#415), qmaps 1 (#500), others 0.
Closed/merged since last note, by others (not me): academytakatak #12 and #13 CLOSED UNMERGED at 22:15:57Z and 22:15:59Z (https://github.com/takatakca/academytakatak/pull/12 , /13; reason not stated in PR; stacked review-only). I merged/closed nothing.
Left open:
- foodhubca #415: live order-routing change for 16 stores; public-release-proof FAILED (live a931ee4 != PR base 86c0581); verify, Crash replay, image green. Merging deploys 23+ unproven commits that change routing; own text: "Never activate a merchant based solely on a successful mapping." #411 NO-GO. Not merged.
- qmaps #500: public-probes FAILED; draft; needs live API deploy.
- academytakatak #14: draft, stacked on fleet/academy-recovery-fencing-20261219 (not main), "Review only"; repo rule: no deploy claim without "actual Coolify deployment UUID, matching SHA and ready response". Owner review.

## 3. Four projects (22:52Z)
- Boss + TAK Auth + Knowledge AI: knowledgeAI /api/health 200, 82 records, revision 6485b1c2 = main. Private backend/TAK Auth blocked in prod (issuer/JWKS + approved private PostgreSQL). takatak-v1 main 39128d93, no open PR; next: signed backup/restore receipt, exact CI, migrations #519/#544.
- TAKATAK.CA redesign: takatak.ca and www 200 (22:52:55Z); takatak main 7155e775; next: re-audit with live evidence.
- TAKATAK.CA knowledge AI: same service; review.takatak.ca 000 at 22:52:55Z.
- Rapide: R2F RAPIDE2FIX only; takatakca/r2fca outside session scope; needs access + owner confirmation.
No code changes by me.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-20
