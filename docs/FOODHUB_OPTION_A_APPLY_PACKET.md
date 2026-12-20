# FoodHub order routing for the single NDG register

## Destination decision on 20 December 2026 at 16:46 EST

All 16 approved Uber Eats store IDs must route to kitchen `NDG_6284` and Clover merchant `YJ4W50YPJQSQ1`. Never route an order to the dormant `RNVTBYMCKXEJ1` register. This decision supersedes the earlier two-register plan.

The seven Saint-Léonard records and nine NDG_MAIN records describe the original provider inventory. Preserve that provenance in `platform-stores-uber.json` and `option-a-references.json`. The generator checks the source group, provider ID, displayed label and unique catalog brand for each entry before assigning the single destination. Distinct provider IDs can share a brand. Never infer a store ID from a brand name.

## Review the packet privately

1. Use `FOODHUB_CLOVER_NDG_6284_ID` for this invocation with the approved register ID. The previous split-register inputs are rejected even when the new variable is also supplied.
2. Run `node scripts/build-foodhub-option-a-payload.mjs` privately. The tool only prints a JSON review packet. It makes no network calls or database writes. Do not publish the packet or use the synthetic template as a live inventory.
3. Require 16 unique approved IDs, one kitchen and one register. Every proposal sets `autoAccept` to false. Preserve manual control over existing active stores. Neither the generator nor the local online flag establishes provider availability.

## Apply and check only authorized changes

1. Confirm the live application revision on VPS2 and the active merchant at the kitchen. Verify the register against Clover and stop on any identity conflict. Preserve the authenticated `GET /api/foodhub/stores` result as the rollback baseline. Include row IDs, provider IDs, destinations and acceptance settings.
2. Compare every proposal with the current row. Leave matching routes alone. Reconcile differences individually through the authorized `POST /api/foodhub/stores` path. Recheck the affected row before the next change. Do not replace existing mappings with new rows. Never invoke provider activation to repair a mapping.
3. For an owner-authorized data repair when the console is locked, use authenticated production inventory reads, match all 16 exact provider IDs and catalog brands, and insert only verified missing records in one guarded transaction. Leave their online and automatic acceptance flags off. Preserve existing rows and compare the stored result with the full inventory. Never use a screen count or a provider label as the identifier.
4. Repeat the authenticated GET and compare all 16 provider IDs, names, brands, destination and register. DoorDash and Skip require their own verified merchant IDs and assignments. These Uber IDs cannot supply those bindings.
5. Follow the [single-screen recovery procedure](RUNBOOK_FOODHUB_DEPLOY_S01_20261220.md#one-screen-recovery-on-the-verified-vps2-host). Verify merchant identity and the active orders view in each isolated profile. An authorized operator completes authentication there. Require explicit bindings, confirmed revisions and two advancing healthy heartbeats at least 120 seconds apart. Check shared channel permissions before enabling readers, including any existing direct Clover integration. Skip requires a supported line-item source. Its portal and an Android count alone cannot deliver order details.
6. For a genuine incoming order, reconcile provider acceptance, authenticated capture and one FoodHub record with exactly one receipt on the approved register and a witnessed kitchen ticket. Check the order ID, lines, quantities, totals and times. Review ambiguous results at the original register before any retry.

## Rollback and evidence

Stop on conflicting mappings or an incomplete inventory. Restore a changed row only if it still matches the state written by this operation and its earlier destination remains authorized. Preserve concurrent edits and seek reconciliation for created rows or any prior destination that conflicts with the current order policy.

The synthetic template and isolated fixtures in `tests/screens-webhook-proof.test.ts` exercise simulated orders only. No customer order should be placed for a test. A green build or a review packet cannot prove live delivery.
