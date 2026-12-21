# ÉCRAN1 — Mission note M — 2026-12-21 03:20 UTC

Orders recorded: Matt's 22:14 "do not stop / do not disconnect" order. Hard bans unchanged (no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change). FoodHub HOLD kept: no merge/deploy by me.

## Re-check 03:15:14Z (live, not stale)
- FoodHub /api/release, /api/health, /hub: HTTP 000 (~4.7–4.9 s, connection closed mid-exchange), unchanged. main = 74c113c8 (no newer commit). No deploy proof for 74c113c8.
- Open PRs: qmaps #500 (draft, 118768c6, unchanged), academytakatak #14 (draft, 9c439933, unchanged), takatak-v1 #678 (draft, 64eb087a, do-not-merge until #675 receipt). foodhubca 0; other 20 repos 0. Merged/closed by me: 0.
- Latest #411 comment is still 02:34Z (Codex): "Restore host headroom before rollout." No operator measurement posted.

## Memory root cause: new code-level evidence (read-only, main 74c113c8)
- deploy/screens/docker-compose.yml: each of the six Chromium containers sets `shm_size: "1gb"` and `security_opt: seccomp:unconfined`; there is NO `mem_limit`, `memswap_limit`, `deploy.resources` or `--max-old-space` anywhere in deploy/ or docs. So nothing caps one Chromium; a runaway page can take the whole host, which fits the kernel GLOBAL (not cgroup) OOM kills reported on #411.
- docs/RELAIS_ECRANS_VPS2_2026-12-19.md §3.1: "Le guide compte 2 vCPU / 4 Go pour 3 à 4 écrans web … pour 6 écrans, au moins 4 vCPU / 8 Go **libres**, en plus de Food Hub." Observed host: 11,960 MiB total shared by Food Hub + six Chromium + Coolify; 55 MiB available at 21:28:20 EST.
- Same doc: "Cause probable … un hôte saturé … Non prouvé sans les journaux du relais."
Conclusion: PROVEN from repo: the design has no per-container memory ceiling and requires ≥8 GiB free beyond Food Hub on an 11.96 GiB host. PROVEN from #411 (Codex): kernel OOM kills of Chromium s15/s16/s01/s02 and 55 MiB available. NOT PROVEN (needs operator): which container's RSS grew and why (page leak vs six-screen baseline), swap/limits actually applied on VPS2, and whether the current 000 is memory exhaustion or another ingress fault. Proposed fix (not applied, FoodHub hold + no PR asked): add per-screen `mem_limit` (e.g. 1.2–1.5 GiB), a host swap/earlyoom policy and reduce concurrent screens until headroom is measured; Codex's branch 27e0b90 (11 offline capacity tests) is the place for it.

## Blockers word for word
- "An authorized operator is needed for both and for merchant verification."
- "Restore host headroom before rollout."
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-21 03:20 UTC
