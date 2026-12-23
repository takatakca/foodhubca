# ÉCRAN1 — Mission note W — 2026-12-23 14:11 UTC — recheck + deploy/verify plan for 74c113c8

Order recorded: Matt 2026-12-23 09:10 EST — verification/preparation only. NOT authorized: production deploy, waiving CI, merging, permanent Drive deletion. No email, no reset, no disconnect, no Add account, no environment change.

## Re-checked (14:11Z)
- Live 200: foodhub.on2go.ca /api/health 1.13 s, /api/release 0.40 s, /hub 0.42 s; qmaps.ca/api/v1/health; flexs.ca. Served sha c2c4a1bf (#416). main = 74c113c8 (#417). So #417 is merged ~11 h but not served: the "deploy on push" (docs/DEPLOYMENT.md §3) did not produce a live 74c113c8. Cause unknown from here (no Coolify access): webhook not fired, build failed, or deploy paused after the VPS2 migration. An operator must read the Coolify deployment history for app 1ijktzayh4dbcnn37igo8ktv.
- #418–#425: all open, draft, unmerged, mergeable_state unstable (failing live-probe check). #419/#420 titled HOLD. HOLD confirmed; none touched.
- cake-concierge #7: open, head 88c88862, Build application job still 0 steps, no runner (failed 2026-12-21 17:56Z). No runner has returned. Not merged.
- Other 19 suite repos in scope: 0 open PRs each. qmaps #500, academytakatak #14, takatak-v1 #678: unchanged drafts.

## Exact plan for 74c113c8 (for an authorized operator; I do NOT run it)
1. Operator opens Coolify deployment history for the app; records whether a deployment for 74c113c8 exists, its status and log tail (no secrets).
2. If none/failed: operator decides to trigger the native Coolify deploy of main (never by me; no second consumer; keep rollback image foodhub-rollback and media volume).
3. Wait for status Webhook/Success and healthy container.
4. From any shell: npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 74c113c898a1c5c39a9b67c297f927e3944c35f7 (read-only; expect 6 PASS).
5. Repeat the 30-min probe series (every 20 s, /api/health /api/release /hub); success = all 200 with shortSha 74c113c. Roll back to c2c4a1bf if any non-200 or health not 7/7.
6. Only after that, discuss #418→#419→#420 (then #421–#425) one at a time, each with Matt's yes.

## Choices Matt must make
A. Authorize an operator to read Coolify history and, if needed, deploy 74c113c8 (yes/no; timing, since orders are NO-GO).
B. cake-concierge #7: wait for runner/billing (recommended) or waive CI for this one PR.
C. Delete forever the four trashed Drive originals (P–S): yes/no.
D. Order and go/no-go for #418–#425 after a stable 74c113c8.

## Remaining note T handoff (unchanged)
VPS2 memory measurements + second write source; Skip/Uber/DoorDash apps and Clover binding (single NDG register); qmaps deploy; academy #14; #675 receipt then takatak.ca deploy; review.takatak.ca DNS; org repos beyond the 24.

## TAKTAK_DONE
NOT written.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-23 14:11 UTC
