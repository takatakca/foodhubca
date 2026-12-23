# ÉCRAN1 — Mission note AA — 2026-12-23 15:13 UTC — merge chain STOPPED: FoodHub/VPS2 down after first deploy

Order recorded: Matt 2026-12-23 09:35 EST — hold lifted, merge all in safe order one at a time with verification windows; if a merge/deploy fails or live checks go red, STOP the chain, report exactly, no force-push. No email, no reset, no disconnect, no environment change.

## What I did (exact)
1. Found why #417 (main 74c113c8) was never served: the Dockerfile (line 20) runs `npm run audit:prod` (high+) during the image build, and new advisories on domutils <=4.0.2 (mailparser > html-to-text > htmlparser2) make it fail, so a Coolify build of main cannot succeed. (CI image check passes only on the PR branches that ... ; main's audit fails.)
2. Opened fix PR [#426](https://github.com/takatakca/foodhubca/pull/426) (branch claude/fix-prod-audit-domutils-20261223, package.json + lock only, npm override domutils 4.1.2). Local proof: audit:prod exit 0; tsc clean; npm test 3685 passed/59 skipped; mail tests 86/86. GitHub CI on its head 45a36a9: verify, Crash replay, audit, image success (public-release-proof red = structural, served sha != base).
3. Merged #426 (squash) at 15:02:02Z -> main 4c228e32. This triggers the native Coolify deploy of main (which now also carries #417).

## Result: LIVE CHECKS RED — chain stopped
- From 15:02:08Z: foodhub.on2go.ca /api/release, /api/health, /hub = HTTP 000 (12 s timeout); flexs.ca 000; qmaps.ca 000 (VPS2 symptom, same as the 12-20/21 outage). takatak.ca/api/health/ready stays 200 (different host).
- Still 000 at 15:12Z (10 min). Last served version before: c2c4a1bf.
- Likely mechanism (NOT proven): the Coolify image build/rollout on the memory-starved VPS2 (11.9 GB, no swap, no Chromium cap yet) exhausts the host while it builds, taking foodhub, flexs and qmaps down together — exactly the risk Matt flagged. Alternative: new container failing health during rolling update. Cannot tell without VPS2/Coolify access (agents NO-GO there).
- I did NOT merge any other PR. No force-push, no revert, no restart, no Coolify action. 

## State of PRs
Merged by me: #426 only. Open, untouched: foodhubca #418, #419, #420, #421, #422, #423, #424, #425 (note #421 audit fix is now on main via #426; #421 will need a rebase/update by its owner); qmaps #500; academytakatak #14; takatak-v1 #678 (#675 receipt still required: "Sauvegarde Supabase vérifiée et restauration testée : NON"); cake-concierge #7/#6 (no CI runner). 

## Needed now (operator/Matt — not me)
1. Operator opens Coolify deployment history for app 1ijktzayh4dbcnn37igo8ktv: is the 4c228e32 build still running, failed, or crash-looping? Check VPS2 `free -m`, `docker ps`, OOM kills (dmesg). If the host is wedged, restart/rollback to image foodhub-rollback per docs/DEPLOYMENT.md (Matt's/operator's call; Contabo console).
2. When foodhub.on2go.ca answers 200 with sha 4c228e32 (or the rollback sha), I run verify:live on the served sha and the read-only series, then resume the chain ONLY with Matt's go.
3. Recommendation for the rest of the chain: merge #418 (memory cap) FIRST after recovery, and only #418–#425 one at a time after a stable window; but note #418 only changes deploy/screens (VPS2 compose), it does not protect the Coolify build itself.

## TAKTAK_DONE
NOT written. PR zero not reached.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-23 15:13 UTC
