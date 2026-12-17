# FoodHub — Order/menu integrity implementation package
Date: 2026-12-13 22:25 HNE
Repository: takatakca/foodhubca
Scope: public directory → storefront menu → cart/checkout → kitchen/Clover routing
Status: implementation-ready specification; data-dependent publication is blocked pending owner-authorized canonical source records.

## 1. Decision and priority

P0 — Establish one owner-authorized, location-specific source of truth for every public dish, modifier, price, tax rule, availability state, fulfillment rule and order destination before certifying or publishing any ordering path.

Why this is first: a visually correct storefront is not safe if a stale seed price, wrong modifier, shared-kitchen assumption or incorrect Clover/kitchen destination can create a mispriced or misrouted order. The open successor audit #367 explicitly identifies menu/storefront integrity and kitchen routing as uncertified. Production SHA, DNS, health, current menu, provider authorizations and an observed order receipt are not verified by the evidence available to this task.

This package deliberately does not invent menu values, prices, taxes, hours, addresses, store IDs, modifier choices or merchant mappings. It does not alter production data, call a provider, create an order, merge or deploy.

## 2. Verified baseline

### GitHub identity and current main
- Canonical repository: https://github.com/takatakca/foodhubca
- Default branch: main
- Main SHA recorded in the current #367 audit: 1e6c820bc150ada751f30e55f7ade855304d575e
- The previously assumed repository name takatakca/foodhub returned 404; it is not the project repository.
- Agent instructions and continuity documents were read: AGENTS.md, CLAUDE.md, docs/REGISTRE_TAKATAK.md, docs/AGENT_HANDOFF.md, docs/TASK_QUEUE.md, docs/PROGRESS.md, docs/MASTER_PLAN.md, plus the latest comments on #105.
- Another agent has active recent work on #365 and #366. This task is limited to #367 and does not modify those branches or PRs.

### Existing code that is verified on main
1. `lib/foodhub/public-directory.ts`
   - Public directory seed is `data/public/directory-seed.json`.
   - Its header says the seed was generated on 2026-10-09 from brand configuration and a Clover menu export dated 2026-10-07.
   - Database values can replace hours, dish name, price, photo and availability when the database has them.
   - `loadLive()` treats hours and menus as optional independent reads. It sets the global `source` to `live` when either hours exists OR at least one menu exists.
   - For a dish without a matching live Clover item, `buildPublicDirectory()` falls back to the seed name/price and defaults availability to true. The response has no per-dish source marker.
   - Consequence: a directory response marked `live` can still contain seed-derived dish data. This is a provenance/accuracy risk; it is not proof that any specific public price is wrong.

2. `lib/foodhub/storefront/catalog.ts`
   - Customer ordering menu is built from the current Food Hub master menu, modifiers and per-location availability.
   - Missing source menu becomes an empty menu, not an invented menu.
   - Hidden/unavailable items, alcohol, unpriced items and items with unsatisfied required choices are excluded.
   - `publicMenu()` only returns a page when the configured storefront page is live.

3. `lib/foodhub/storefront/cart.ts`
   - Cart prices are recalculated on the server from the menu; browser-supplied prices are ignored.
   - Item and modifier references must exist; item and option availability is checked; group min/max rules are enforced; optional meal upsell rules are enforced.
   - Tax totals are calculated server-side for the kitchen province.

4. `lib/foodhub/storefront/checkout.ts`
   - Checkout checks live/open/paused state, pickup/payment eligibility, customer validation, rate limits and unpaid-order caps.
   - Online orders are held pending Clover Hosted Checkout; failed link creation cancels the held order and does not silently change payment method.
   - Pickup orders enter the existing direct-order pipeline as website orders.

5. `app/api/public/directory/route.ts`
   - Public directory is intentionally resilient: a read failure falls back to the checked-in seed and the route remains HTTP 200. This protects directory availability but does not certify data freshness.

### Existing candidate work — not production certification
- PR #356 is OPEN/DRAFT and unmerged. It proposes FR/EN/ES language continuity across directory/menu/cart/payment/tracking. Its recorded test evidence belongs to that candidate SHA and is not evidence for current main or production.
- PR #348 is OPEN/DRAFT and reported non-mergeable. It proposes Pita Libanais-specific directory hours and link handling; the merchant hours and destination require confirmation before publication.
- PR #365 and #366 are being actively handled by another agent. They are outside this package.

### Live status — not verified
The #367 audit records that current production DNS/HTTP, served SHA, health, current menu, order route and order-to-Clover fulfillment were not verified in that audit. This package did not perform a new live production request or read the live database. No current production claim is made here.

## 3. Canonical data contract — one record per brand × kitchen × channel

Create an owner-approved source register before editing public menu data. A row is eligible for publication only when its source evidence is present and current.

Required fields:
- Identity: canonical brand ID, canonical Food Hub brand name, kitchen/location code, public directory kitchen ID, channel, channel store ID (private operational register only), Clover merchant/location reference (private operational register only).
- Menu identity: source system, source menu ID/version, source export timestamp, source file/link, source owner/approver and approval timestamp.
- Items: Clover item reference, Food Hub item reference, exact customer-facing name FR/EN (ES only after the separate language candidate is accepted), description, category, base price in integer cents, currency, tax classification, availability and effective timestamp.
- Modifiers: group reference, exact group name, required minimum, maximum, option references, option names, option prices in integer cents, option availability, and source-system mapping.
- Fulfillment: pickup/delivery eligibility, pickup cutoff, kitchen assignment, prep-time rule, order acceptance destination, Clover merchant destination, and fallback behavior.
- Hours: timezone, weekly intervals, overnight handling, holiday/special-day overrides, source and effective dates.
- Exceptions: 86/out-of-stock state, temporary pause, locked/Do-not-touch status, protected-store exclusion, start/end time and authorizing source.

Data rules:
1. Never use a brand-level default to fill a missing location-specific menu or destination.
2. Never treat a missing live item as available merely because it exists in the seed.
3. Never infer a price, modifier, tax, hour, channel store ID, Clover merchant or kitchen from a similarly named brand or shared kitchen.
4. Keep operational IDs, merchant IDs and credentials out of public directory payloads and public GitHub notes.
5. If any required field is missing, stale, contradictory or unapproved, mark that row BLOCKED and keep its order destination disabled.
6. A source export is evidence, not authorization by itself; owner approval is required for publication.
7. Po Poulet NDG DoorDash store 27982486 remains forbidden: never publish to it, pause it, 86 it, answer its menu request or contact support about it.

## 4. Proposed implementation change — provenance, not fabricated data

### Exact code/config change to prepare after contract review

File: `lib/foodhub/public-directory.ts`

Current shape:
```ts
export interface PublicDirectory {
  version: 1;
  generatedAt: string;
  source: 'live' | 'seed';
  // ...
}
```

Proposed additive shape:
```ts
export type DirectoryValueSource = 'live' | 'seed';

export interface PublicDirectory {
  version: 1;
  generatedAt: string;
  /** Aggregate source: live only when both current hours and menu reads are present. */
  source: 'live' | 'mixed' | 'seed';
  /** Explicit provenance for the independently loaded directory datasets. */
  dataCoverage: {
    hours: DirectoryValueSource;
    menu: DirectoryValueSource;
  };
  // existing fields unchanged
}
```

In `loadLive()`, replace the ambiguous single boolean with:
```ts
const hoursLive = hours !== null;
const menuLive = Boolean(menus && menus.length > 0);
const source = hoursLive && menuLive ? 'live' : hoursLive || menuLive ? 'mixed' : 'seed';
```

Pass:
```ts
source,
dataCoverage: {
  hours: hoursLive ? 'live' : 'seed',
  menu: menuLive ? 'live' : 'seed',
},
```

Implementation notes:
- Add `dataCoverage` to `BuildOptions` and `PublicDirectory`; keep `buildPublicDirectory()` pure and deterministic.
- For direct pure-builder tests, default coverage to seed/seed unless explicitly passed.
- Do not change the 5-minute cache, read deadlines, fallback availability, CORS, directory URL contract, checkout behavior or payment behavior in this provenance-only change.
- Before widening `source` to include `mixed`, search all repository consumers and contract tests; if a consumer exhaustively handles only live/seed, update it in the same PR or use the additive `dataCoverage` field while preserving the legacy `source` value. No silent breaking API change.
- Add tests proving: hours only => mixed; menu only => mixed; both => live; neither => seed; slow/rejected read => corresponding source marked seed; mixed feed does not falsely claim full live coverage.
- Do not claim that `menuLive` means every brand/item is reconciled. It means only that a menu read returned at least one record. The detailed coverage report below remains necessary.

This is a reviewed patch proposal, not an applied code change. Exact implementation must follow a repository-wide consumer search and fresh CI on the exact branch head.

## 5. Required reconciliation algorithm

For each approved brand × kitchen:
1. Load the owner-authorized current source menu and the current Food Hub master menu.
2. Match items by immutable Clover item reference, never by display name alone.
3. Emit one reconciliation row per source item and one per Food Hub item.
4. Classify each row:
   - MATCH: stable source identity, price/currency, category, availability and kitchen mapping agree.
   - MISSING_IN_FOODHUB: source item has no Food Hub mapping; do not expose as orderable.
   - MISSING_IN_SOURCE: Food Hub item has no current authorized source record; do not assume it remains sellable.
   - PRICE_MISMATCH: integer cents differ; block publication until resolved.
   - MODIFIER_MISMATCH: group/option mapping, min/max, price or availability differs; block the item.
   - LOCATION_MISMATCH: item or order destination maps to a different kitchen; block the item and route.
   - STALE_SOURCE: export/approval exceeds the owner-defined freshness window; block certification.
   - UNAPPROVED: source evidence exists but owner approval is absent; block publication.
5. Check for duplicate source IDs, duplicate Food Hub refs, duplicate mappings, orphan modifiers, invalid min/max, negative prices, zero/unpriced orderable items and currencies other than the authorized currency.
6. Reconcile tax jurisdiction from the kitchen location, not the visitor location or brand default.
7. Reconcile each storefront page slug to exactly one approved brand and kitchen.
8. Reconcile each channel store to exactly one approved brand, kitchen and merchant destination. Shared kitchen membership does not prove shared merchant authorization.
9. Verify protected IDs and Do-not-touch records are excluded from every read/write/publish path.
10. Export a report with counts by status, evidence links and exact source timestamps. No order write or provider call is part of this algorithm.

Release rule: zero unresolved critical mismatches for the approved store; every published field has a current source; every order route has one unambiguous destination.

## 6. Exact customer-facing copy — safe states

Use the following copy only when the matching state is true. Keep the language aligned with the actual page language. Do not present an unverified store as accepting orders.

### French
- Menu not yet verified: « Ce menu est en cours de vérification. La commande en ligne n’est pas disponible pour le moment. »
- Item unavailable: « Cet article n’est pas disponible pour le moment. »
- Price changed before checkout: « Le prix de cet article a changé. Vérifiez votre panier avant de continuer. »
- Store closed: « Cette cuisine n’accepte pas de commandes en ce moment. Consultez les heures affichées avant de réessayer. »
- Destination unavailable: « La commande en ligne est temporairement indisponible pour cette cuisine. Aucun paiement n’a été effectué. »
- Safe retry after a confirmed no-order result: « Aucune commande n’a été créée. Vous pouvez vérifier votre panier et réessayer. »

### English
- Menu not yet verified: “This menu is being verified. Online ordering is unavailable right now.”
- Item unavailable: “This item is unavailable right now.”
- Price changed before checkout: “The price of this item has changed. Review your cart before continuing.”
- Store closed: “This kitchen is not accepting orders right now. Check the listed hours before trying again.”
- Destination unavailable: “Online ordering is temporarily unavailable for this kitchen. No payment was taken.”
- Safe retry after a confirmed no-order result: “No order was created. You can review your cart and try again.”

Do not use the “No payment was taken” wording unless the system can prove that no payment was authorized or captured. If payment state is uncertain, use: “We could not confirm your payment or order status. Do not submit another order yet; contact the restaurant using its verified contact details.”

## 7. Step-by-step application plan

### Stage A — owner source authorization
1. Owner selects the first restaurant/store to certify.
2. Owner supplies or explicitly approves the authoritative menu export, current price list, modifier configuration, tax treatment, hours/holiday schedule, availability rules, pickup/delivery eligibility and destination mapping.
3. Owner confirms the source timestamp and freshness window.
4. Keep all values in the private operational register; public repo and public issue comments contain no merchant credentials or private contact details.
5. Do not use an old Drive export as current merely because it is accessible.

Exit: one approved brand × kitchen × channel package with complete evidence.

### Stage B — read-only reconciliation
1. Read current Food Hub master menu and modifier groups.
2. Read current location hours, holiday overrides, availability/86, brand/store mapping and merchant destination.
3. Run the reconciliation algorithm from §5 without writes.
4. Produce a mismatch report; resolve only from approved source evidence.
5. Verify the protected Po Poulet NDG exclusion.

Exit: zero critical mismatches; owner signs off the report.

### Stage C — implementation
1. Apply the provenance patch from §4 only after the consumer search and API contract review.
2. Add pure unit tests for coverage state transitions and seed fallback.
3. Add deterministic tests for item/modifier/price/location mismatch classification.
4. Add checkout regression tests for stale price, unavailable item, removed modifier, duplicate item refs, wrong kitchen, unknown merchant mapping and stale hours.
5. Preserve existing server-side price calculation and payment hold/cancel behavior.
6. Keep provider adapters, live connector flags, credentials, production database and store settings unchanged.

Exit: typecheck, lint, unit tests, production build, FoodHub E2E, PostgreSQL crash replay and accessibility pass on one exact HEAD.

### Stage D — sandbox-only fulfillment proof
1. Use synthetic data and provider sandbox only.
2. Verify the selected brand and kitchen are isolated from a second brand/kitchen.
3. Verify one accepted cart produces one order intent and one Clover sandbox ticket.
4. Replay the same webhook/event and verify no duplicate ticket or kitchen card.
5. Simulate timeout after payment initiation, payment decline, retry, stale menu and wrong destination.
6. Verify order tracking and cancellation/recovery state.
7. Never send a real payment or order without separate explicit owner authorization.

Exit: exact-SHA sandbox receipt and replay report; no production claim.

### Stage E — production gate
Production certification requires all of:
- Current DNS and HTTPS responses.
- `/api/release` exact full SHA == approved main SHA.
- `/api/health` HTTP 200 and database check healthy.
- Public directory payload and CORS validated.
- Selected storefront page and menu read from the approved current source.
- Backup, restore and rollback evidence for the actual production database/image.
- Current authorized provider/store permissions and screen/device health.
- One owner-witnessed, separately authorized real order receipt in the intended Clover/kitchen, with matching amount, tax and order identity.
- Cancellation/refund/reconciliation evidence as separately authorized.
- Owner release approval.

No item above is satisfied by a green CI run alone.

## 8. QA checklist — exact acceptance criteria

| ID | Test | Pass condition | Current status |
|---|---|---|---|
| M01 | Source freshness | Approved export timestamp within owner-defined window | BLOCKED: source not supplied/approved |
| M02 | Brand/location identity | Each menu belongs to one approved brand and kitchen | BLOCKED: mapping evidence required |
| M03 | Item identity | Every orderable item matches immutable source ID | BLOCKED: current source reconciliation absent |
| M04 | Base price | Integer cents match approved source | BLOCKED |
| M05 | Modifier groups | Group refs, min/max, options and prices match | BLOCKED |
| M06 | Availability/86 | Current state and effective timestamp agree | BLOCKED |
| M07 | Hours/holidays | Timezone, overnight and special days match approved schedule | BLOCKED |
| M08 | Taxes | Kitchen province and tax calculation match approved tax rules | BLOCKED |
| M09 | Storefront slug | One slug maps to one approved brand/location | CODE PATH EXISTS; current live mapping unverified |
| M10 | Clover destination | One approved merchant/location per order route | BLOCKED |
| M11 | Server repricing | Browser prices ignored; server recomputes exact total | IMPLEMENTED IN MAIN; regression still required |
| M12 | Duplicate prevention | Duplicate request/event cannot create second order/ticket | TEST REQUIRED on exact approved candidate |
| M13 | Wrong kitchen | Mismatch is rejected before order creation | TEST REQUIRED |
| M14 | Payment uncertainty | Ambiguous state never invites unsafe duplicate retry | TEST REQUIRED |
| M15 | Language continuity | FR/EN current main; ES candidate #356 remains unmerged | PARTIAL |
| M16 | Public directory provenance | Mixed/seed/live source accurately represented | GAP IDENTIFIED; patch proposed, not applied |
| M17 | Live release identity | Exact SHA and health verified on production | UNVERIFIED |
| M18 | Real fulfillment | Witnessed authorized receipt in intended Clover/kitchen | NOT CERTIFIED |

## 9. Exact commands for the implementation owner

Run from a clean worktree on the reviewed branch, never on main:

```bash
git fetch origin
git switch -c fix/order-menu-integrity-<date> origin/main
npm ci
npm run typecheck
npm run lint
npm test
rm -rf .next
npx next build --webpack
npm run verify:foodhub
npm run verify:crash
npm run verify:a11y
```

Before production verification, read the exact current full main SHA from GitHub and supply it explicitly:
```bash
npm run verify:live -- --url https://foodhub.on2go.ca/ --sha <FULL_40_CHARACTER_MAIN_SHA>
```

Do not run a real order, provider API call, migration, production write or deployment as part of these commands.

## 10. Remaining owner decisions and blockers

1. Select the first restaurant/store to certify.
2. Approve its current canonical menu, prices, modifier groups, tax, hours, availability and pickup/delivery rules.
3. Approve its exact kitchen and Clover merchant destination.
4. Resolve provider authorization independently; the audit records Uber OAuth scope refusals and does not authorize credential or scope changes.
5. Authorize a sandbox test identity and test window; production transactions remain separately gated.
6. Provide operator evidence for DNS, Coolify image/digest, production DB health, backup/restore/rollback and relay/screen status.
7. Review the provenance patch and any public API compatibility implications before code implementation.
8. Only after all gates pass, approve a release plan. This document itself authorizes no merge or deployment.

## 11. Verified done vs remaining

Verified done in source:
- Current canonical repository and main SHA recorded by #367.
- Server-side cart pricing and option validation exist.
- Storefront menu is built from Food Hub master menu and per-location state.
- Public directory intentionally degrades to seed data when optional reads fail.
- Public directory seed provenance is dated 2026-10-09 and can fall back per item.
- This task is claimed on #367; another agent's active #365/#366 work is left untouched.

Not done / not certified:
- Owner-authorized current menu and price dataset.
- Complete brand × kitchen × provider × Clover mapping reconciliation.
- Public directory provenance change and tests.
- Exact current-main browser and E2E revalidation for this package.
- Current production DNS, served SHA, health and DB verification.
- Backup/restore/rollback proof.
- Current provider authorizations, 18-screen relay state and a real authorized order-to-Clover receipt.
- Any production release or 100% LIVE certification.

— signé : GPT-6.2 @ Chat · 2026-12-13 22:25 HNE
