# ÉCRAN1 — Mission note Q — 2026-12-21 05:35 UTC (00:35 EST) — GitHub inventory (24 repos)

Orders recorded: Matt's 00:25 EST correction (never idle, GitHub back in order, full inventory, merge only safe+green, merged ≠ live, TAKTAK_DONE new id in GitHub AND Drive when finished). Hard bans unchanged (no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change). FoodHub HOLD #418/#419/#420; orders NO-GO; single register NDG [NDG register id withheld], never [read-only merchant id withheld].

## Inventory, read live 05:26Z (repo | main | main CI | open PRs)
4CCOUNTING 27434285 success 0 · ACADEMYTAKATAK ec3bf67e failure(verify, 2026-12-16) 1 (#14 draft) · C4ISSE 8adbcc03 no checks 0 · CH4T bfb2c965 success 0 · Facturations e0947186 12 success + 1 failure (public-https-and-readiness, 12-19) 0 · foodhubca 74c113c8 see below 3 (#418/#419/#420 drafts) · knowledgeAI (private) 6485b1c2 failure 0 · LOY4LTY 19e948f9 success 0 · M4RKETING 5d1950d4 success 0 · mimt ed26ea2d success 0 · mimtcaapp 42d6b731 success 0 · QCMEV.CA 888b5876 success 0 · qmaps 439fb2e2 success 1 (#500 draft) · REW4RD cd8f9f9c success 0 · SEOTAKATAK 6219e05a success 0 · ST4FF a45ebd46 success 0 · T4CTILE d1d4c0c9 success 0 · takatak 7155e775 no checks 0 · TAKATAK-APP 1ce61044 no checks 0 · takatak-automate 05d33e57 success 0 (archived) · takatak-v1 39128d93 success 1 (#678 draft) · takatakbackend 56173411 success 0 · TAKATAKREVIEW 65e2f1f1 no checks 0 · TR4CKER 2a82abb2 success 0.
Total open PRs in the 24 repos: 6 = foodhubca #418/#419/#420, qmaps #500, academytakatak #14, takatak-v1 #678 — all drafts, none merged/closed by me. Open issues: takatak-v1 16, foodhubca 6, qmaps 3, others 0–2.

## Failures on main, diagnosed
- knowledgeAI main "Public catalog unit tests": the failed job had 0 steps, no runner, 6 s (2026-12-20 18:34:26–18:34:32Z): the runner never started (Actions budget block already recorded by other agents: "CI échouée sans exécuteur (budget Actions)"). I ran every workflow step locally on origin/main 6485b1c: 14 unit tests OK, node --check OK, 9/9 API tests pass, catalog --check "Catalog OK: 82 public curated Markdown files". Live https://knowledgeai-nu.vercel.app/api/health = ok, 82 records, revision 6485b1c2 = main. Code is green; the red is infrastructure. No code change needed.
- foodhubca main 74c113c8: the red "verify" entries at 03:06/03:47/05:22Z are "Verify Food Hub production release" (live probe) failing because the site is unreachable (000). Deploy workflow runs skipped (native Coolify deploys). Merged ≠ live: #417 not live.
- ACADEMYTAKATAK main verify failure dates 2026-12-16 (before today's recovery work); Facturations public-https-and-readiness failure 2026-12-19 (live probe). Neither touched.

## Merge decisions (this pass)
None merged. No open PR is both safe and allowed: #418/#419/#420 HOLD (CI green: verify/Crash replay/image success; public-release-proof red only for site down); #500 public-probes red; #14 closed-unmerged base, owner decision; #678 "NE PAS FUSIONNER avant le reçu #675".

## Live (05:20Z): foodhub.on2go.ca, flexs.ca, qmaps.ca = 000 after ~4.7 s (VPS2); takatak.ca/mimt.ca/r2nette.ca = 200.

## TAKTAK_DONE
Not written (not finished).

## Blockers word for word
- "Restore host headroom before rollout."
- "An authorized operator is needed for both and for merchant verification."
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."
- "This GitHub API path is not available: sessions are bound to their configured repositories."

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-21 05:36 UTC
