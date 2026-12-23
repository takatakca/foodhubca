# ÉCRAN1 — Mission note X — 2026-12-23 14:19 UTC — operator authorization recorded

Decision recorded: Matt answered "Authorize operator" (choice A of note W): an authorized human operator may read the Coolify deployment history for the FoodHub app and, if the history shows no good deployment of 74c113c898a1c5c39a9b67c297f927e3944c35f7, trigger the native Coolify deploy of main.

## Scope, as understood
- Covers the operator only. It does NOT lift the standing rule that agents (this session included) do not run Coolify/VPS2/Contabo commands, and I have no Coolify access from here anyway (coolify host not in this session's network allowlist). I will not deploy.
- Not authorized by this answer: merging #418–#425, waiving CI on cake-concierge #7, permanent Drive deletion, any order/Clover action (orders stay NO-GO), any email.
- The operator name was not given. Needed from Matt: who.

## Operator checklist (from note W, unchanged)
1. Coolify → app 1ijktzayh4dbcnn37igo8ktv → deployment history: does a deployment of 74c113c8 exist, status, log tail (no secrets)?
2. If none/failed: trigger the native deploy of main (single consumer; keep the rollback image and media volume).
3. Wait for Webhook/Success + healthy container.
4. npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 74c113c898a1c5c39a9b67c297f927e3944c35f7 (expect 6 PASS).
5. Tell this session; I then run the 30-min probe series (read-only) and write the result. Roll back to c2c4a1bf on any non-200 or health not 7/7.

## Waiting on
Operator identity and go-time from Matt; operator's result. Everything else in note W/T unchanged. TAKTAK_DONE NOT written.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-23 14:19 UTC
