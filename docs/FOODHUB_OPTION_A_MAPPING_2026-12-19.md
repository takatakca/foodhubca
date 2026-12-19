# Food Hub — Option A approved mapping (2026-12-19)

**Decision:** Matt explicitly approved Option A in the successor instruction on 2026-12-19.

- `SAINT_LEONARD` (5839 Rue Jean-Talon E): seven Uber Eats stores below, one dedicated kitchen and its own Clover merchant/register.
- `NDG_MAIN` (6280 Avenue Somerled): nine NDG Uber Eats stores below, one dedicated kitchen and its own confirmed NDG Clover merchant/register.
- `NDG_6284` (6284 Avenue Somerled): reserved to its own separate kitchen and Clover merchant/register. No automatic register sharing with either other kitchen.
- This approval authorizes the intended location assignments, but does not supply the actual Clover merchant IDs, tokens, device IDs, or physical register identifiers. Never infer these. No Clover credentials belong in GitHub.

## Store mapping — before / approved after

The "before" state below is the last signed operational observation in GitHub #358 / Drive: seven stores currently under `NDG_6284`; nine NDG stores absent from the Food Hub mapping. This is not a fresh database export. The approved target is exact; current live row IDs and Clover merchant IDs still require a fresh authenticated read.

| Brand / Uber store name | Uber store ID | Before (last signed state) | Approved target | Clover register |
|---|---|---|---|---|
| Pi pita (Hochelaga) | `b6b36ca0-bc57-50d0-a184-1d28bf74771f` | `NDG_6284` | `SAINT_LEONARD` | dedicated Saint-Léonard register — merchant ID pending |
| PPP Pizzeria (Hochelaga) | `627d09f0-8fb4-57f2-8ec1-6a71984ad267` | `NDG_6284` | `SAINT_LEONARD` | same dedicated Saint-Léonard register — merchant ID pending |
| Gâteaux Montreal (Hochelaga) | `d4e00c50-971f-5eb4-afa2-d48231f98a48` | `NDG_6284` | `SAINT_LEONARD` | same dedicated Saint-Léonard register — merchant ID pending |
| O'OEUFS Express (5839 Jean-Talon) | `c5585882-ab06-5a2f-bbc2-66fe5ec9179c` | `NDG_6284` | `SAINT_LEONARD` | same dedicated Saint-Léonard register — merchant ID pending |
| Nutri Shake (Hochelaga) | `8c0a69ee-1667-5aa7-a8e6-7fdb707095da` | `NDG_6284` | `SAINT_LEONARD` | same dedicated Saint-Léonard register — merchant ID pending |
| Bolon Café (Hochelaga) | `8179598e-a40f-509e-8b03-59ce49d57d77` | `NDG_6284` | `SAINT_LEONARD` | same dedicated Saint-Léonard register — merchant ID pending |
| BIN MOLLE & BIN DURE (Hochelaga) | `7656b055-48d1-5f46-a6a7-2a0d23668c0b` | `NDG_6284` | `SAINT_LEONARD` | same dedicated Saint-Léonard register — merchant ID pending |
| BIN MOLLE & BIN DURE (NDG) | `3ca49ac1-fb4c-562d-b066-0389875f24eb` | absent | `NDG_MAIN` | dedicated NDG_MAIN register — merchant ID pending |
| Bolon Café (NDG) | `8d911a03-247c-53a2-92da-593808f33592` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| Gâteaux Montreal (NDG) | `c20d55f1-661a-56d6-b1db-bd792423b777` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| Nutri Shake (NDG) | `58f2a0dd-a9da-5a27-a130-d858a52e18f9` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| O'OEUFS EXPRESS (NDG) | `6cbb374c-c3a2-5951-b88c-11142bd5121a` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| O'OEUFS Express (6280 Somerled Ave) | `b15edc79-c646-55a9-97e2-f8851ae79ff8` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| PPP Pizzeria (NDG) | `dc493fba-120f-529c-a508-caef6a926de9` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| Pi pita (NDG) | `c8390129-1c18-5c51-800e-d9be32a865a3` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |
| Pizza Algerie (Montréal) | `baa21fb9-e843-4667-895e-1fe7d3dbb0ce` | absent | `NDG_MAIN` | same dedicated NDG_MAIN register — merchant ID pending |

## Screen binding state and intended routing

Last signed state: six slots (s01/s02 DoorDash, s09/s10 Uber Eats, s15/s16 Skip) were waiting for Matt's personal sign-in; slots were assigned to NDG_MAIN and had no store/register confirmed. This pass has no fresh production DB/API read, no new merchant login, and no binding receipt.

After the store rows are created/updated through **Stores → Mapping** and Clover merchants are verified, assign screens only to the matching kitchen/store. Do not guess a split of the paired slots; verify the merchant name and address on each browser profile, then use "Confirm the restaurant displayed". Matt must personally complete all provider logins and 2FA. Skip web does not expose live orders; keep Skip out of web order capture and use the documented Android Partner Live Orders path.

## Exact documented API semantics

- `GET /api/foodhub/stores` lists currently mapped stores in the authenticated user's scope.
- `POST /api/foodhub/stores` calls `saveMapping(..., 'upsert')`; existing Uber rows are looked up by channel + platform store ID and can be updated by ID.
- Required fields include `channel=uber_eats`, `channelStoreId`, exact `brandName`, `locationCode`, and `cloverMerchantId` where a separate merchant is needed. The server validates brand/location catalog membership, user scope, and Clover merchant compatibility. This route is mutative and requires `stores:map` authorization.
- `POST /api/foodhub/stores/create` is create-only; it rejects existing mappings. Do not use it for the seven moves.
- `POST /api/foodhub/uber-connect/activate` changes Uber-side provisioning and is NOT the route for this approved remap; do not invoke it or reactivate stores as part of this mapping.
- The seven Saint-Léonard reference rows already have `location_code=SAINT_LEONARD` in `data/actual/platform-stores-uber.json`. The nine NDG rows in that file are explicitly reference-only and not read by Food Hub. This PR adds `location_code=NDG_MAIN` to those nine reference entries only; it does not create/update live DB mappings.

## Change included in this PR

- Updated `data/actual/platform-stores-uber.json`: all seven Saint-Léonard entries retain `SAINT_LEONARD`; all nine NDG reference entries now carry `NDG_MAIN`; the file note states the approved option and that the NDG rows remain reference-only until mapped through the authenticated console/API with the verified Clover merchant.
- Added this decision record with the full 16-store before/after table, screen state, API semantics, and rollback boundary.
- No application code, runtime seed loader, database, Clover connection, screen assignment, Uber activation, or production config changed. This PR is a reviewed reference/decision record, not a live mapping deployment.

## Rollback

Revert this PR to restore the NDG reference rows to the prior reference-only state without location_code and restore the previous note. Since this PR does not touch the live DB, rollback requires no database action. If a later authorized operator applies the live mappings, capture the pre-write GET export and use conditional per-store updates; rollback each row to its recorded prior location and merchant ID only if its current row still matches the post-write snapshot. Do not roll back a row changed by a later operator.

## Gates / exact remaining operator action

1. Authorized Food Hub owner/manager reads current `GET /api/foodhub/stores` and records the seven existing row IDs, current location codes, and current Clover merchant IDs before writes.
2. Owner/operator supplies or confirms the Clover merchant IDs for the distinct Saint-Léonard and NDG_MAIN registers (and identifies the separate NDG_6284 merchant). Do not store tokens.
3. Through the documented `POST /api/foodhub/stores` route, update the seven existing Uber rows to `SAINT_LEONARD` + the Saint-Léonard Clover merchant; create the nine missing rows for `NDG_MAIN` + the NDG Clover merchant using exact Uber IDs and verified brand names. Keep NDG_6284 separate.
4. GET again and record all 16 before/after row IDs, locationCode, cloverMerchantId, and API response receipts. Verify no store points to another kitchen's merchant.
5. Matt personally logs in to s01/s02, s09/s10, s15/s16; record heartbeat and visual confirmation per slot. Do not collect credentials or 2FA codes.
6. For isolated $0 proof, PR #403 adds the safe test harness and test route fixture. Do not run its real relay-host `--send` command until its behavior change is merged/deployed and a screen has confirmed store/register binding. Run its mocked route tests in CI/local memory mode now; this is not production proof.

## Verification record for the isolated $0 suite

Existing PR #403 head `81396c38eb30b9e4aac0d7c427ded03d5ec18e35` contains `tests/screens-webhook-proof.test.ts`. Its test fixture uses `FOODHUB_FORCE_MEMORY=true`, synthetic store and Clover merchant `TESTMERCH0001`, fake `api.clover.test`, one zero-priced TEST line, and asserts:
- Food Hub order total/subtotal/tax = 0;
- exactly one mocked Clover order and one mocked print_event request;
- zero `/payments` POST calls;
- replay returns duplicate and does not create another order;
- cancellation uses only the mock Clover host.
The CI run `50534520077` has verify job `155928362271` SUCCESS (unit tests, typecheck, lint, build, Food Hub verification); image job succeeds; public-release-proof fails because production release does not equal the PR base. A fresh rerun of verify job was requested in this successor; await the new attempt's terminal status before calling it a new pass. The test uses a fixed test clock and deterministic code `T02612191945`, not a fresh unique runtime run-id. No production webhook, real Clover, real printer, real order or payment was used by CI.

— signed: ChatGPT GPT-6.2 · FoodHub Option A successor · 2026-12-19


## CI checkpoint — 2026-12-20

Documentation-only checkpoint to trigger fresh exact-head CI and image verification; no mapping, runtime, configuration, database, or production behavior changed.


## CI recovery checkpoint — 2026-12-20 (successor)

Second documentation-only CI trigger after the PR close/reopen event did not create new workflow runs. No store mapping, Clover ID, screen assignment, runtime behavior, configuration, database, or production state changed. The exact PR head is advanced only by this dated audit note so GitHub can schedule fresh CI and image checks.
