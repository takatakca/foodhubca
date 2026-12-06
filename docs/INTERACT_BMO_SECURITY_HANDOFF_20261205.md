# INTER-ACT — BMO Request Money security continuation — 2026-12-05

## Status and evidence

**REVIEW-ONLY CODE. NO MERGE. NO DEPLOY. NO BANK REQUESTS. NO CUSTOMER SMS.**
This is a safe, non-production successor to **closed, unmerged PR #141** from 2026-11-29. Current-main starting commit: `0101cf2d04b3653a492f856873603a93b9f4e9c8` (2026-12-05). The prior BMO branch (head `d9e2b7e55912c6e5e4505cd8129fa2365d3d9faf`) was not merged; we did not reopen or force-push it.

This branch restores the **disconnected** bank-gateway and flow safety modules, and their 24 regression tests, from the prior branch *without enabling routes, production bank calls, orders, SMS or checkout*. It adds a new pure deny-by-default launch gate and 12 separate regression cases. **36 simulated test cases in total** in the three new BMO test suites; no real BMO Sandbox certification is claimed. Record exact-head CI results before any approval.

## Who owns which piece

- **INTER-ACT (ChatGPT)**: bank-side safety modules and policies, blocking production, mock verification, review documentation.
- **Claude Food Hub desktop/team**: existing manual Interac transfers, actual server/store/merchant/phone ordering integration, Twilio/Clover and end-to-end testing. **Do not change their current manual checkout as part of this branch.**
- **TAKATAK owner/BMO**: official developer account approval, bank-approved OpenAPI schema and allowed merchant settlement/consent mappings, decision on canonical Interac implementation (master work item **R-87**), and separate eventual launch authorization.

## Bank security requirements

1. **Default deny:** the new `bmo-launch-gate.ts` requires an exact tenant, merchant, opaque settlement binding, CAD positive integer cents, approved BMO API contract, current bank consent, server feature flag, audit readiness, SQL atomic-store readiness and authenticated bank status verification. Only sandbox/preproduction may be admitted; unknown or production runtime never passes. The policy record is not proof by itself: all values must be loaded from trusted protected server data, **never submitted by a client**.
2. **Never charge twice:** any manual transfer waiting, outstanding BMO request, uncertain response, existing paid record or cancellation blocks initiation of a second BMO request. Transaction reservation must still be atomic with a unique server database constraint; pure checks are only the first gate.
3. **No false settlement:** the previous bank module requires status `ACCC`, exact message/order/amount/currency and bank transaction identity; actual BMO entitlement and response authenticity still need the approved schema and API credential flow. No kitchen release is connected.
4. **Outbound/API safety:** sandbox transport needs pinned HTTPS BMO API origin; BMO payment-link domain must match an allowlist; JSON is size-bounded; invalid references and SMS phone numbers are rejected. Keep all OAuth tokens, passwords, bank account numbers and consents out of GitHub, Drive and Gmail.
5. **Manual-only fallback:** existing `lib/foodhub/delivery/interac.ts` is unmodified. Its `lock.ts` explicitly warns that exactly-once release currently relies on a **single process**; an atomic database claim and operator verification are prerequisites for multi-container release, and should be owned by Claude rather than patched in parallel here.
6. **Security assurance:** independent assessment, OWASP ASVS/API security controls, audit logs, RBAC and MFA for staff approvals, server rate limits, consent verification, transactional database storage, and real bank Sandbox / Preproduction tests are required **before** money moves. No absolute '100% secure' guarantee is possible.

## Hard blocked actions

- No merchant-account mapping from general TAKATAK identity; businesses settle to their own verified entities, not a shared default bank account.
- Never assume BMO has approved Request Money simply because its registration form was submitted.
- BMO API endpoints, request body, OAuth headers and URLs require the **official approved BMO contract**; old generic transport `x-api-key` is provisional.
- No merge to `main`, Coolify deployment or GitHub production workflow execution. Opening a draft PR starts CI on isolated GitHub runners only; checkout code remains unchanged.

## Sources / handoff

- Previous closed PR #141: https://github.com/takatakca/foodhubca/pull/141
- Current issue coordination: https://github.com/takatakca/foodhubca/issues/105
- Prior security review: `docs/BMO_SECURITY_REVIEW.md` in old BMO branch only
- Existing implementation: `lib/foodhub/delivery/interac.ts` (manual path) / `lib/foodhub/delivery/lock.ts` (single-process caveat)
- Google Drive historical handoff: https://docs.google.com/document/d/188sXJqiyz5rxVz92x5NkvfHurfV9evpXaZEB9gKsrtQ/edit
- Google Drive master R-87: owner's canonical-copy decision still recorded as pending. This disconnected draft does **not** decide it.

## Next safe work

Review exact-head CI including 36 new mock cases; Claude to confirm the canonical manual path and test atomic, multi-process release in an independent reviewed PR. When BMO issues the actual signed/approved API information, build a typed, server-only adapter and test bank sandbox statuses, retries, cancellations, idempotency, multiple merchant accounts and expiry before requesting an independent security review and owner deployment approval.

— signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-05
