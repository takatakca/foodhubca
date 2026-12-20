# FoodHub Option A — apply packet and tonight's validation order

Status: **DRAFT / NOT APPLIED**. This packet is an offline preparation artifact. It does not call Food Hub, Uber, Clover, or any production endpoint.

## Exact target

- Seven Uber Eats stores at 5839 Rue Jean-Talon E → `SAINT_LEONARD` and one dedicated, independently verified Clover merchant/register.
- Nine Uber Eats stores at 6280 Avenue Somerled → `NDG_MAIN` and a different independently verified Clover merchant/register.
- `NDG_6284` remains separate. Never reuse historical `YJ4W50YPJQSQ1` or dormant `RNVTBYMCKXEJ1`.
- The template in `data/actual/option-a-live-apply-payload.template.json` contains **synthetic test stores only**. Discard any previously generated packet containing those IDs. The generator now checks the 16 provider records from `platform-stores-uber.json` against the screen routing index and the brand catalog. Missing, duplicated or inconsistent rows stop generation. Each proposed row sets `autoAccept` to false. The candidate stages new approved rows with local online and automatic acceptance flags off. Older releases may default new rows to online. Existing online flags are preserved. Do not assume that writing a mapping pauses a store or confirms its public availability.

## Generate the payload (offline only)

Verify both registers in Clover by merchant name and address. Supply `FOODHUB_CLOVER_SAINT_LEONARD_ID` and `FOODHUB_CLOVER_NDG_MAIN_ID` in the operator’s private environment. Run `node scripts/build-foodhub-option-a-payload.mjs` privately. Keep all output out of logs, Git, chat and CI. The tool validates format and routing consistency. Only Clover can establish register ownership.

The script only prints JSON. It has no network client, does not write to Supabase, does not POST to Food Hub, and has no apply mode. A generated payload is not authorization to apply it.

## Required live apply gates

1. Matt/operator personally signs into s01 DoorDash and completes MFA. Verify merchant identity visually and obtain two consecutive heartbeats at least two minutes apart; capture remains OFF.
2. Continue one screen at a time: s02 DoorDash, s09 then s10 Uber Eats, s15 then s16 Skip. For each, verify merchant name/address, page title, non-login state, no auth/error banner, and two heartbeats at least two minutes apart. Do not restart multiple screens together. Skip web is not a supported live-order capture source; keep Skip capture OFF and require a linked order-detail integration. The Android observer alone cannot supply line items.
3. Clover owner/manager independently confirms distinct IDs and register identities for SAINT_LEONARD and NDG_MAIN. Keep NDG_6284 separate. Never reuse the prohibited IDs.
4. A Food Hub owner/manager with explicit `stores:map` authorization takes a fresh authenticated `GET /api/foodhub/stores` snapshot and records all existing row IDs, location codes and Clover merchant IDs. Preserve this as the rollback baseline.
5. Only after all above gates, apply seven updates and nine creates through the documented `POST /api/foodhub/stores` upsert route, then repeat GET and compare all 16 records. Do not call `/api/foodhub/stores/create` for existing rows and do not call Uber activation.
6. Enable supported capture only after exact screen/store/merchant bindings are verified and independently read back. Keep capture OFF for any screen without a confirmed assignment.

## Rollback

Use the before-GET snapshot. Roll back a row only if its current value still matches the exact post-apply value written by this operation; restore its recorded prior location and Clover merchant ID. Never overwrite a later operator change. If no complete before snapshot exists, do not apply.

## Isolated $0 proof harness

Use the isolated Vitest harness in `tests/screens-webhook-proof.test.ts`. It forces memory, disables payment recording and retries, and replaces all fetch calls with a sandbox stub. The simulation uses synthetic stores and merchants. No provider traffic is required. The test verifies one mocked POS destination per row and rejects cross-kitchen attribution. Never send a production test. See [combined recovery steps](FOODHUB_COMBINED_RECOVERY.md).

## Scope boundary

Apply, release, production test orders and activation are separate decisions. No network write is part of generating this packet.
