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

## Reprise du 5 décembre, 22 h 48 HNE — preuves CI et statut LIVE

- **État source vérifié** : GitHub `main` a avancé à `64d328fb84d2b4bf557090f3d8a3e63a5df4a2fb` avec une autre PR; notre PR #328 est toujours DRAFT et non fusionnée. Ce lot n'est **pas en production**. Le code manual Interac actuel de `main` reste indépendant.
- **CI vraie sur ancien HEAD** `da23bdbe8eb43ddbd11d4735a6ae3595bfe9810a` : Food Hub CI [47593356556](https://github.com/takatakca/foodhubca/actions/runs/47593356556) **SUCCESS** (verify + PostgreSQL crash replay); Docker/image [47593356544](https://github.com/takatakca/foodhubca/actions/runs/47593356544) **SUCCESS**. Ce sont des **tests sur GitHub**, pas une transaction bancaire LIVE.
- **Contrôle du statut LIVE** : tentative de lecture seule de `https://foodhub.on2go.ca/api/release` et `/api/health` depuis cet environnement; navigateur/web inaccessible, puis DNS du conteneur indisponible. **Aucune preuve LIVE directe obtenue dans cette session** et aucune opération client/banque envoyée. Ne pas déduire le SHA réellement servi à partir du `main` GitHub.
- **Tenancy et identité immuable** : `BmoOrderFingerprint` requiert désormais le `tenantKey`. Les `messageId` de deux tenants différents ne peuvent plus être identiques pour un même merchant/order/amount, et le contrat de `BmoFlowStore` impose une lecture/réservation par tenant + marchand + commande. Cela reste un contrat de stockage injectable : **la contrainte SQL réelle n'existe pas dans cette PR**.
- **Correctif bancaire supplémentaire** : un code de statut complété n'est maintenant reconnu que sous le littéral exact `ACCC` (pas `accc`, espaces ou retour ligne); l'identifiant transactionnel de banque est borné, sans caractères de contrôle ni espace marginal. Ajout de cas de refus adversariaux. Ce contrôle n'authentifie pas à lui seul la banque et ne remplace pas le consentement de chaque société.
- **Consigne actualisée du propriétaire** : aucun achat; **aucun envoi externe sans approbation explicite de Matt pour chaque item**; sources GitHub + Drive; **preuves LIVE uniquement pour les revendications de production**. Aucun message email sortant, aucune requête fournisseur BMO/Twilio/Clover, aucune activation, aucune fusion ni déploiement dans cette reprise.

### Blocages à maintenir ouverts (P0)

1. **BMO** : pas de preuve d'inscription approuvée, OAuth/consentement validés pour chaque entité, documentation OpenAPI et URL de production autorisées. Ne pas inventer une passerelle « LIVE ».
2. **Identité marchande/tenancy** : **corrigé dans le contrat de développement** : `tenantKey` est maintenant obligatoire dans le fingerprint, la clé de réservation et l'identifiant de message bancaire. Un test assure deux commandes identiques dans des tenants différents. **Encore bloqué en LIVE** : fournir une vraie base SQL atomique avec unicité `(tenantKey, merchantKey, orderId)` et lier chaque demande de banque à l'identifiant opaque du compte bénéficiaire approuvé. Ne pas considérer un mock comme un verrou bancaire réel.
3. **Autorisation et persistance** : le contrôle `evaluateBmoCheckout` demeure une fonction pure de simulation; aucune route d'activation n'existe. Les éléments `featureEnabled`, `approvedByBank`, `atomicStoreReady` et les identifiants marchands ne sont PAS des preuves autorisées tant qu'ils ne proviennent pas du serveur avec IAM/RBAC, transaction SQL atomique, audit immuable et validation du consentement. Le verrou manual `lock.ts` n'est exact qu'en mono-processus.
4. **R-87** : le maître Drive n'a pas encore reçu le choix propriétaire de la copie officielle Interac (PPP vs Food Hub). Cette PR n'effectue pas ce choix.
5. **LIVE et assurance** : relire le vrai SHA de production et l'état de l'API **en lecture seule**, avec un accès réseau autorisé; faire la revue indépendante et les essais sur BMO officiel sous autorisation séparée de Matt. Les CI GitHub ne valent ni certification bancaire ni preuve LIVE.
6. **Processus** : PR #328 maintenue en brouillon; tout nouveau commit doit avoir sa **propre CI au HEAD exact** avant la relève suivante.

— signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-05
