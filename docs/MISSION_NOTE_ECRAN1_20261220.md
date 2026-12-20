# Mission note — 2026-12-20 (ÉCRAN1)

## 1. PR zero (24 repos, inventory at ~18:30 UTC)
Before: 10 open PRs (all draft). Repos with 0: 20. After: 10 (none merged/closed — each blocked, see below). Nothing unsafe was merged just to reach zero.
- academytakatak #12, #13, #14: stacked review-only drafts (base branches, not main); #14 and #13 verify=success; "Review only".
- mimtcaapp #220: OWNER-GATED, needs Matt's OIDC values. #215: incident diagnostic, "classify" check FAILED. #207: draft; marketing site auto-deploys after CI and Matt must approve visual changes.
- qmaps #500: public-probes check FAILED (it reports the live API still missing collections routes).
- seotakatak #14 (conflicts, dirty), #15 (stacked on #14), #17 ("DO NOT MERGE OR DEPLOY", production NO-GO).
Next action: owner decision on each (merge order for academy stack and seotakatak #14→#15→#17; OIDC values for #220).

## 2. FoodHub live — NOT working from this session
- foodhub.on2go.ca resolves to 209.145.49.63; TCP 443 open on 209.145.49.63 and 31.220.96.134, but TLS handshake is reset by the origin (curl exit 56 / HTTP 000), ~15 s, repeated 2026-12-20 18:34–18:40 UTC, also with --resolve to both IPs. Plain http also 000. / and /api/health both fail.
- Main CI run 50656244220 (17:23Z, SHA 655b627) failed only at "public-release-proof" (live site does not serve that SHA); verify + crash replay green; image build success. Coolify deploys natively on push; the Actions deploy is deliberately skipped.
- Blocker: no Coolify/server access from this session (and no manual deploy by repo rule). Single next action: owner follows docs/RUNBOOK_FOODHUB_DEPLOY_S01_20261220.md §A (check Coolify app 1ijktzayh4dbcnn37igo8ktv / Traefik proxy and container health, redeliver the push webhook), then §B verify:live.
- Safe orders evidence (simulated, no real order/charge/notification): main f43214d, npm run build + npm run verify:foodhub against mock Uber/DoorDash/Skip/Clover = 671 passed, 0 failed. This proves the code, NOT production.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-20
