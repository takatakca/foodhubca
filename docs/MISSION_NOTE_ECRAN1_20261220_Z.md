# ÉCRAN1 — Mission note Z — 2026-12-23 14:40 UTC — local proof per PR, #421 audit fix prepared

Order recorded: Matt 2026-12-23 09:29 EST — finish PRs with local proof; HOLDS stay: no deployment, no Coolify, no restart, no environment change, no merge of anything that deploys (foodhubca, qmaps, takatak-v1, academytakatak), no CI waiver for cake #7. No email.

## #421 audit failure — cause and prepared fix
- Failing step: "Production dependency audit (high+)". Cause: 4 new high advisories on `domutils <=4.0.2` (chain mailparser 3.14.1 → html-to-text 10.0.1 → htmlparser2 10.1.0 → domutils ^3). Not specific to #421: origin/main 74c113c8 fails the same audit (4 high + 1 moderate semver). #421's own head commit already fixes the moderate (sharp semver 7.8.6). Latest mailparser 3.15.9 / html-to-text 10.0.1 give no upstream fix.
- Prepared fix (NOT pushed to any PR branch): npm override `"domutils": "4.1.2"` (patch saved: docs/patches/domutils-override-for-main-74c113c8.patch, package.json + lock). Local proof on a clean origin/main worktree (Node 22.23.5): npm audit --omit=dev --audit-level=high → high = 0 (1 moderate semver remains on main; #421 already patches it); tsc --noEmit clean; full npm test 267 files passed / 3685 tests passed / 59 skipped; targeted tgtg-email + email-smtp + tgtg-deliverect 86/86; real mailparser simpleParser(html) sample → correct text ("HELLO / Order 12 / xy"). domutils 4.x is ESM-only (node >=20.19; Docker base is node:22, require(esm) works as shown).
- Risk: transitive major-version override of an HTML text extractor used only for TGTG email parsing. Needs the PR owner's review; apply on #421 (or a small fix PR into main) once merging is allowed. A merge to foodhubca main deploys → HELD.

## public-release-proof failure — structural, not a code bug
The check is "Read-only exact release proof for PR base": it requires /api/release to serve the PR base SHA (74c113c8). The site serves c2c4a1bf (#416) because #417 was never deployed, so this check fails on every foodhubca PR until 74c113c8 is deployed (or the proof is run against base c2c4a1bf). It cannot be fixed by code in these PRs without deploying; deploy is HELD. (On 12-21 it also failed with "fetch failed" while the site was down.)

## Local proof, PR by PR (worktrees, no deploy; typecheck tsc --noEmit clean for all)
- #418 (3 files): tests/screens-relay-generate 19/19. 
- #419 (HOLD title): screens-relay-probe-backlog 3/3. 
- #420 (HOLD title): screens-gateway-abandoned 3/3.
- #421: failing only on audit (above); fix prepared.
- #422: uber-poll-failures + uber-sync-scope-refusal 23/23.
- #423: watchtower-one-call-per-phone 8/8.
- #424: own-delivery 27/27.
- #425: screens-relay-killed-tab 9/9 with real Chromium (CHROME_PATH=/opt/pw-browsers/chromium, REQUIRE_RELAY_CHROMIUM=1, npm ci --prefix deploy/screens/agent); default run skips them (no Chromium).
GitHub CI on #418/#419/#420/#422–#425: verify, Crash replay, image success.

## Merge-ready vs blocked
- Code-ready, merge HELD (merge = Coolify deploy): #418, #419*, #420*, #422, #423, #424, #425 (*owner titled HOLD, memory cause not proven). Files #419/#420 overlap WORKLOG/AGENT_HANDOFF (resolve at merge).
- Blocked: #421 (audit fix needs owner apply); public-release-proof red on all until 74c113c8 is served.
- qmaps #500 (public-probes red until qmaps main deployed), takatak-v1 #678 (#675 receipt), academytakatak #14 (owner decision): blocked/held, not touched.
- cake-concierge #7: runner still absent (new run on main 52a9e1d2 at 14:32Z, Build + migrations jobs 0 steps, no runner). Not merged, CI not waived.
- Other 19 suite repos: 0 PRs. Merged/closed by me: 0.

## Decisions needed from Matt
1. Lift the hold when ready: merge order (suggest #418 → #419 → #420 → #425 → #422 → #423 → #424, one at a time, a stable window between, only after #417 is live and stable).
2. Allow the domutils override to be applied to #421 / a fix PR into main (needs owner review).
3. cake #7: keep waiting for a runner or waive CI.
4. Delete forever the four trashed Drive originals (P–S): yes/no.
5. Deploy go-ahead for 74c113c8 (still HELD).

## Remaining note T handoff
VPS2 memory measurements + second write source; #417 live (HELD); Skip/Uber/DoorDash apps + Clover binding (single NDG register); qmaps deploy (HELD); academy #14; #675 receipt then takatak.ca deploy (HELD); review.takatak.ca DNS; org repos beyond the 24. TAKTAK_DONE NOT written.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-23 14:40 UTC
