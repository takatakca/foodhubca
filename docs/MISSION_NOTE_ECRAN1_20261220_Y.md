# ÉCRAN1 — Mission note Y — 2026-12-23 14:20 UTC — DEPLOY HOLD + PR status

Order recorded: Matt 2026-12-23 09:18 EST — finish PRs, but NO FoodHub/Coolify deployment, NO server restart, NO environment change, NO deploy of 74c113c8 until Matt explicitly says so. The earlier operator authorization (note X) is SUSPENDED for deployment. No email, no reset, no disconnect.

## Key finding: merging = deploying in these repos
- foodhubca: main deploys on push through the native Coolify GitHub App (docs/DEPLOYMENT.md §3). Any merge of #418–#425 would deploy. Note: #417 on main is still not served; the next push would also bring it live. HOLD: merge none.
- qmaps: qmaps-ssh-deploy.yml runs after CI on main. A merge of #500 could deploy.
- takatak-v1: coolify-production-deploy.yml deploys automatically after green CI on a main push. A merge of #678 (already "do not merge before #675 receipt") could deploy.
- academytakatak: deploy-coolify.yml runs after CI on main; #14 targets a fleet branch, not main, and is owner-decision.
- cake-concierge: no deploy on merge (releases manual-only); #7 is the only PR whose merge would not deploy — but its CI cannot run (0 steps, no runner), so it stays unmerged without Matt's CI waiver.
Result: no PR can be merged now without either a deploy or a CI waiver. I merged/closed nothing.

## PR status (14:19Z)
- foodhubca #418 (3 files, +21): verify, Crash replay, image success; public-release-proof failure (live probe vs served sha). Ready on code, HOLD (merge = deploy).
- #422 (5 files), #423 (2), #424 (5), #425 (8): verify, Crash replay, image success; public-release-proof failure. Same HOLD. #419/#420 titled HOLD; their notes say do not merge or deploy.
- #421 (21 files, +2677): verify, audit, image FAILURE — step "Production dependency audit (high+)" fails: a high-severity production dependency advisory. Needs a dependency fix by its author/owner, not a merge; I did not change it.
- qmaps #500: public-probes failure (production API still old), other 5 checks success. Needs qmaps deploy first (deploy = held).
- academytakatak #14: verify success; base is fleet branch; owner decision.
- takatak-v1 #678: CI success; "NE PAS FUSIONNER avant le reçu #675".
- cake-concierge #7: build + migrations jobs no-runner failures; #6 draft, same.
- 19 other suite repos: 0 open PRs.

## Work I can do without deploying (offered)
Review code of #418–#420/#422–#425 (read-only), draft the dependency-audit analysis for #421, keep re-probing live state. Nothing needs a restart.

## Decisions needed from Matt
1. Confirm the hold stays until you say "deploy" (I will not act on the operator authorization before that).
2. When ready to unhold: merge order (after #417 is live and stable) and which PR first; since merging deploys, one at a time with a stable window between.
3. cake-concierge #7: waive CI (the only no-deploy merge) or wait for a runner.
4. #421: who fixes the high-severity audit failure.
5. Delete forever the four trashed Drive originals (P–S): yes/no.

## Remaining note T handoff
VPS2 memory measurements + second write source; #417 live (HELD); Skip/Uber/DoorDash apps + Clover binding (single NDG register); qmaps deploy (HELD); academy #14; #675 receipt then takatak.ca deploy (HELD); review.takatak.ca DNS; org repos beyond the 24. TAKTAK_DONE NOT written.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-23 14:20 UTC
