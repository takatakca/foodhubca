# FoodHub Option A — apply packet and tonight's validation order

Status: **DRAFT / NOT APPLIED**. This packet is an offline preparation artifact. It does not call Food Hub, Uber, Clover, or any production endpoint.

## Exact target

- Seven Uber Eats stores at 5839 Rue Jean-Talon E → `SAINT_LEONARD` and one dedicated, independently verified Clover merchant/register.
- Nine Uber Eats stores at 6280 Avenue Somerled → `NDG_MAIN` and a different independently verified Clover merchant/register.
- `NDG_6284` remains separate. Never reuse historical `YJ4W50YPJQSQ1` or dormant `RNVTBYMCKXEJ1`.
- The template is `data/actual/option-a-live-apply-payload.template.json`. Its Clover IDs are deliberately null. The generator refuses missing, equal, historical, or dormant IDs.

## Generate the payload (offline only)

After Matt/operator obtains the two merchant IDs directly from Clover and confirms the exact merchant names/addresses, set them only in the operator's local shell (do not paste them into chat or commit them):

```sh
FOODHUB_CLOVER_SAINT_LEONARD_ID='(verified Saint-Léonard merchant ID)' \\
FOODHUB_CLOVER_NDG_MAIN_ID='(verified NDG_MAIN merchant ID)' \\
node scripts/build-foodhub-option-a-payload.mjs
```

The script only prints JSON. It has no network client, does not write to Supabase, does not POST to Food Hub, and has no apply mode. A generated payload is not authorization to apply it.

## Required live apply gates

1. Matt/operator personally signs into s01 DoorDash and completes MFA. Verify merchant identity visually and obtain two consecutive heartbeats at least two minutes apart; capture remains OFF.
2. Continue one screen at a time: s02 DoorDash, s09 then s10 Uber Eats, s15 then s16 Skip. For each, verify merchant name/address, page title, non-login state, no auth/error banner, and two heartbeats at least two minutes apart. Do not restart multiple screens together. Skip web is not a supported live-order capture source; keep Skip capture OFF and use only the separately documented Android Partner Live Orders flow.
3. Clover owner/manager independently confirms distinct IDs and register identities for SAINT_LEONARD and NDG_MAIN. Keep NDG_6284 separate. Never reuse the prohibited IDs.
4. A Food Hub owner/manager with explicit `stores:map` authorization takes a fresh authenticated `GET /api/foodhub/stores` snapshot and records all existing row IDs, location codes and Clover merchant IDs. Preserve this as the rollback baseline.
5. Only after all above gates, apply seven updates and nine creates through the documented `POST /api/foodhub/stores` upsert route, then repeat GET and compare all 16 records. Do not call `/api/foodhub/stores/create` for existing rows and do not call Uber activation.
6. Enable supported capture only after exact screen/store/merchant bindings are verified and independently read back. Keep capture OFF for any screen without a confirmed assignment.

## Rollback

Use the before-GET snapshot. Roll back a row only if its current value still matches the exact post-apply value written by this operation; restore its recorded prior location and Clover merchant ID. Never overwrite a later operator change. If no complete before snapshot exists, do not apply.

## Isolated $0 proof harness

The main branch already contains `tests/screens-webhook-proof.test.ts` and `deploy/screens/prove-webhook.mjs`. The Vitest harness sets `FOODHUB_FORCE_MEMORY=true`, uses synthetic store/merchant IDs and a mocked `api.clover.test`, and asserts zero payment POSTs and duplicate suppression. This PR adds a payload-only validator test; CI is the authorized isolated/mock test path. Do not run the CLI `--send` path against a merchant or production screen. A $0 production test is still a real order and remains blocked pending separate explicit authorization and all gates.

## Scope boundary

No production mapping, merchant login, MFA, order, payment, email, build/deployment dispatch, screen restart, Clover mutation, reset, or disconnect is performed by this PR. The only actions here are offline payload construction and tests.
