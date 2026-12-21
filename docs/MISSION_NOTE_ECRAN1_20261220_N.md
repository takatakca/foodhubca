# ÉCRAN1 — Mission note N — 2026-12-21 03:33 UTC

Orders recorded: Matt's 22:26 "let's go, keep working, do not stop" order. Hard bans unchanged (no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change). FoodHub HOLD kept: PR below is DRAFT, not merged, not deployed.

## Live re-check 03:27Z and 03:32Z
FoodHub /api/release, /api/health, /hub: HTTP 000 (unchanged). main 74c113c8. #411 latest comment still 02:34Z (Codex): "Restore host headroom before rollout." No operator measurement.

## Work done: foodhubca PR #418 (draft) — https://github.com/takatakca/foodhubca/pull/418
Branch claude/foodhub-screen-memory-cap-20261221 (from main 74c113c8): `mem_limit: 1536m` + `memswap_limit: 1536m` on every web Chromium screen, in deploy/screens/generate-lib.mjs (exported CHROMIUM_MEM_LIMIT) and the committed docker-compose.yml, plus a test that keeps both in step. Local: typecheck clean; npm test 3686 passed / 59 skipped; generate test 19/19. GitHub CI at 03:32Z: verify, Crash replay, image in progress; public-release-proof FAILED because the live site is unreachable (000), not because of the change. Not merged, not deployed (hold; CI not finished).
Still unproven (operator on VPS2): which container grew and why; swap/limits actually applied; whether the current outage is memory or ingress; whether 1536m suffices for a signed-in portal session (6 x 1.5 GiB = 9 GiB worst case on an 11.96 GiB host). Overlap with Codex branch 27e0b90 to reconcile.

## Other open PRs (live)
qmaps #500 (draft, 118768c6, public-probes failure), academytakatak #14 (draft, 9c439933), takatak-v1 #678 (draft, do-not-merge until #675 receipt). Other repos 0. Merged/closed by me: 0. takatak.ca 272 behind; review.takatak.ca no DNS; TAK Auth final, nothing activated.

## Blockers word for word
- "An authorized operator is needed for both and for merchant verification."
- "Restore host headroom before rollout."
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-21 03:34 UTC
