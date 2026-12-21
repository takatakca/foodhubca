# ÉCRAN1 — Mission note L — 2026-12-21 03:10 UTC

Orders recorded: Matt's "continue without stopping / Allow always / FoodHub HOLD until memory root cause proven" order. Hard bans unchanged (no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change).

## FoodHub (re-probed 03:09:46Z and again ~03:11Z)
/api/release, /api/health, /hub: HTTP 000 (connection closed mid-exchange, ~4.7 s), 3/3 repeats. Site DOWN. Not stable; HOLD. I did not merge or deploy anything.

## Changes since note K
- foodhubca #416 MERGED 01:15:42Z by the owner account (merge c2c4a1bf4056a0900c88a482ea32557699826503); its CI on head 73782075 was all green (verify, Crash replay, image, public-release-proof). Codex reports a manual cached deploy 20:26–20:27 EST and 28/28 public 200s afterwards (#411, 01:35Z). Orders remain NO-GO.
- foodhubca #417 ("Block stale kitchens on six capture screens and isolate Uber store reads") MERGED 03:05:08Z by the owner account despite Codex's "HOLD by Matt at 21:42 EST" note; main is now 74c113c898a1c5c39a9b67c297f927e3944c35f7. "Verify Food Hub production release" failed at 03:06:11Z (site unreachable). Merged ≠ live: no deploy proven for 74c113c8.
- foodhubca open PRs: 0.

## Memory root cause: evidence (read from #411; I have no VPS2 access)
- Kernel confirms global OOM kills of the Chromium screens: s15 19:45:19 EST, s16 19:55:40, s16 20:39:28, s01 21:26:24, s02 21:35:04 (container restart count 0).
- 21:28:20 EST: 55 MiB available of 11,960 MiB, no swap, load 177.70, memory pressure avg60 65.10; 91 MiB / 56.86% full pressure at 21:38:38. App, gateway and control plane 503 at 21:26:24; 60 of 64 public checks 503.
- Relay logs: missing s15 tab, failed heartbeats; app/gateway/proxy zero restarts.
Assessment: host memory exhaustion on VPS2 from the six headless Chromium capture screens is the best-supported cause, but it is NOT proven as the sole root cause: the proof owed is an operator-side measurement (per-container RSS, Chromium cap/limits, swap) with out-of-band VPS2 access, which this session lacks. Quote (#411, 02:49Z): "Both Coolify terminals lost thei[r]…"; (#411 02:34Z) "Restore host headroom before rollout." Hold stays until that proof exists.

## Other open PRs (re-checked live 03:09Z)
- qmaps #500 (draft, head 118768c6): public-probes failure; others success. Not merged (needs API deploy of qmaps main first).
- academytakatak #14 (draft, head 9c439933): verify success; stacked on closed-unmerged #13; owner decision; no Coolify proof. Not merged.
- takatak-v1 #678 (draft, head 64eb087a, new): title "NE PAS FUSIONNER avant le reçu #675 — dossier coordinateur 2026-12-20 + approbation de la migration workspace_plugins". Do-not-merge. Not merged.
Total open: 3 (#500, #14, #678). Others 0. Merged by me: 0; closed by me: 0.

## Programs
takatak.ca 272 behind, deploy needs #675 receipt ("Sauvegarde Supabase vérifiée et restauration testée : NON." at last check); review.takatak.ca no DNS; TAK Auth decision package final, nothing activated; Rapide: "GitHub access to this repository is not enabled for this session."

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-21 03:12 UTC
