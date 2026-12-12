# Competitive review — Deliverect Canada — 2026-12-06

Status: verified from public first-party Deliverect pages on 2026-12-06. This is a product comparison, not a claim that Deliverect's marketing performance figures have been independently validated.

## Competitor selected

[Deliverect Canada — Restaurants](https://www.deliverect.com/en-ca/deliverect-restaurants) is a direct competitor in restaurant order aggregation, menu management and multi-location operations.

Additional first-party references:
- [Deliverect Canada — Delivery Manager App](https://www.deliverect.com/en-ca/delivery-manager-app)
- [Deliverect Canada — digital ordering](https://www.deliverect.com/en-ca)
- [Deliverect Developer Hub](https://developers.deliverect.com/)

## Capabilities publicly described by Deliverect

1. Centralized order aggregation from first- and third-party channels, with real-time POS injection and status synchronization.
2. Centralized menu management, including publish-once updates, item snoozing/86, channel/location-specific variations and stock controls.
3. Consolidated sales analytics and comparisons by location, brand and channel.
4. Delivery Manager App for emergency store closure/reopening, stock changes, prep-time changes, busy mode, workstations and operational metrics.
5. A broad partner ecosystem: Deliverect advertises 1,000+ integrations.
6. Commerce APIs and ecosystem modules for ordering, payments, loyalty, CRM, dispatch, KDS, coupons, gift cards, upsells and reporting.
7. Revenue-protection/Sentinel positioning: storefront automation, guest-sentiment analysis and intelligent refund-dispute handling.

The numerical claims above (integration count, injection rate, revenue/error improvements) are vendor-published claims and are not treated here as independently proven results.

## Food Hub parity already present in the repository

The current README and implementation documentation describe:
- Direct platform connections for Uber Eats, DoorDash, SkipTheDishes, Too Good To Go and Clover.
- Central order board, kitchen display, alerts/Watchtower, store controls, menus and 86.
- Sales/operations insights, money, reconciliation, disputes and internal ledger.
- Multi-location workspaces and brand/location-scoped operations.
- API/webhook processing, order recovery and Clover receipt/ticket handling.
- French/English console and a manager-controlled action model.

Important distinction: code presence and CI do not prove live partner authorization, actual order receipt, physical kitchen receipt or successful merchant deployment. The current production integration blockers remain tracked separately in GitHub issue #46 and the 2026-12-05 Drive handoff.

## Gaps to close — evidence-based

| Area | Deliverect public capability | Food Hub current evidence | Assessment |
|---|---|---|---|
| Partner breadth | 1,000+ integrations advertised; API ecosystem spans POS, payments, loyalty, CRM, dispatch and KDS | Five direct channel/POS adapters documented; actual production authorizations remain incomplete | Strategic gap: expand through a documented partner API/adapter contract, not an unverified connector-count claim |
| Menu/stock operations | Publish across channels, channel/location variants, stock snoozing | Menu publishing, 86 and store controls exist | Likely parity at core level; verify per-channel real sync before claiming parity |
| Analytics | Consolidated sales and comparisons across brands, locations and channels | Insights, reports and finance/reconciliation exist | Verify source coverage and consistent cross-channel dimensions; no duplicate dashboard needed |
| Store operations app | Emergency close/reopen, stock, prep time, busy mode, workstation controls | Console, stores, tablet controls and Watchtower exist | Core parity likely; physical tablet and merchant proof remain missing |
| Loyalty/CRM/upsell | Loyalty, CRM, coupons, gift cards and upsell APIs/modules | Loyalty/gift-card adapters are documented as stubs in the current status/queue | Real product gap; do not market as connected |
| Revenue protection | Sentinel describes guest sentiment and intelligent refund disputes | Food Hub already has disputes, ledger, Watchtower and recovery alerts; no verified end-to-end AI evidence-packet workflow | Highest-value additive feature that can reuse existing data without buying a third-party subscription |

## Recommended additive feature: Revenue Recovery Evidence Workbench

Build this as a native, no-subscription Food Hub module on top of the existing Money / Disputes / Watchtower records.

Minimum useful scope:
1. Assemble a dispute evidence packet from existing order, platform event, Clover receipt, kitchen ticket/print, courier and customer-contact timeline records.
2. Show evidence provenance, timestamps, missing evidence and conflicts. Never fabricate missing evidence or infer delivery/receipt.
3. Provide a per-case completeness checklist and a human-readable chronology in French and English.
4. Generate an exportable draft packet for operator review. Do not submit, email, text, refund, charge or contact a marketplace automatically.
5. Keep immutable audit events for packet generation, edits, approvals and export; enforce current merchant/location permissions.
6. Use existing PostgreSQL persistence and existing application audit conventions. No MongoDB, paid add-on, new subscription or external AI requirement. Optional AI may summarize only after deterministic evidence assembly and must not create evidence or decide the dispute.

Acceptance gates:
- Unit and integration coverage for missing, contradictory, late and duplicate evidence.
- Tenant/location authorization tests.
- PostgreSQL concurrency/restart tests for evidence snapshots and audit trail.
- Export is a draft only; no external send or financial action.
- A live merchant case is not required to build the feature, but the feature must not be described as live-validated until an authorized real case has been independently reconciled.

## Do not build duplicate functionality

Do not add another order aggregator, menu editor, 86 board, KDS, store pause panel, analytics dashboard or generic dispute list. Those foundations already exist. The recommended work is the evidence-assembly layer that connects the existing records into a defensible, auditable recovery packet.

## Source-of-truth and release safety

- Keep this review separate from PR #330, which is a narrow Skip RPC compatibility correction.
- Do not merge or alter PR #277 or #278; their historical merge state is recorded in GitHub and is not to be rewritten.
- Do not enable live connectors, perform a real order, issue a refund, send an external message or alter a provider mapping as part of this competitive review.
- Production completion remains blocked on verified release SHA, database/runtime health, partner approvals and real merchant/kitchen evidence documented in #46.

— signé : Taktak · 2026-12-06
