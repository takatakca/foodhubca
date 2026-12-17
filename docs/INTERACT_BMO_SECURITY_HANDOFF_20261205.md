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

## Finalisation demandée par Matt — 2026-12-06 (preuves LIVE uniquement)

**Ordre nouveau du propriétaire** : finaliser 100 % des éléments dont les conditions sont acquises, sans livrer de « pilote », « essai » ou fonctionnalité fictivement LIVE. Tout élément qui exige une action, un contrat ou une autorisation bancaire du propriétaire est explicitement BLOQUÉ. Ne pas rebaptiser une suite CI une transaction Interac LIVE. Aucun achat ni message client/fournisseur sans approbation expresse par item. Cette directive ne constitue pas un consentement bancaire d'un tiers ni une autorisation d'effectuer un transfert.

### Complété dans le code de la branche de revue

- **Stockage bancaire durable réel (code)** : `lib/foodhub/delivery/bmo-durable-store.ts` exploite le vrai dépôt Food Hub (`fh_docs`, contrainte PostgreSQL unique `(collection,id)`, `getDocSnapshot`, `replaceDocIfVersion`) : réservation unique par **tenant + commerçant + commande**, mises à jour atomiques CAS, journal des états stocké dans le même document, rejet du mode mémoire. Nouvelles vérifications de conservation et de refus des états incohérents.
- **Bénéficiaire immuable** : `settlementBindingId` opaque exigé dans `BmoOrderFingerprint`, lié au `messageId` déterministe et immuable tout au long du traitement. Une autre entreprise ou un autre compte ne peut pas réutiliser silencieusement la demande préexistante.
- **Sécurité de statut** : code `ACCC` exact, ID transactionnel strict, montant en cents CAD, refus des transitions terminales anormales; aucun lien bancaire inventé.
- **Comparatif concurrent réel** : `docs/INTERACT_COMPETITOR_CLIK2PAY_20261206.md`, sources officielles Clik2pay du 6 décembre. Le concurrent possède le lien/QR de paiement, l'état webhook et la consultation, la planification, l'annulation et le remboursement. Pour la restauration, rapprochement, annulation réelle validée et affichage fiable d'un lien/QR sont utiles; les montants flexibles/récurrents ne sont pas activés par défaut.
- Aucun adaptateur bancaire ou route HTTP n'est branché dans Food Hub : les éléments précédents sont du **code non déployé**, pas une preuve de paiement LIVE.

### P0 — ce qui ne peut PAS être dit « 100 % LIVE »

1. **Propriétaire / BMO** : obtenir BMO Developer approuvé, la spécification OpenAPI, OAuth et le consentement par société, l'habilitation à émettre des demandes Interac, le compte de réception et les autorisations contractuelles. Aucun token, secret ou lien BMO réel ne doit être créé ou inventé ici.
2. **Propriétaire R-87** : choisir la copie Interac officielle (PPPMTL vs Food Hub) avant le raccordement final. Le maître Drive la marque toujours BLOQUÉ.
3. **Travaux techniques restant avant mise en service** : verrou atomique commun entre demande BMO et le paiement manuel `direct_orders`, validation des droits opérateur/MFA/consentement à chaque demande, audit indépendant, état réel signé vérifié côté serveur, URL QR de banque approuvée, annulation/remboursement seulement depuis le contrat officiel. Le nouveau ledger atomique *BMO* n'offre pas à lui seul l'exclusion mutuelle avec l'Interac manuel existant.
4. **Preuve LIVE** : vérification directe du SHA servi sur `foodhub.on2go.ca` échouée depuis cet environnement (requête web inaccessible puis `Temporary failure in name resolution` depuis le conteneur). Donc AUCUNE preuve bancaire ou de déploiement LIVE constatée directement ici; les observations d'autres agents sur #105 sont distinctes des vérifications de cette session.
5. **Permissions d'envoi** : aucun courriel, SMS client ou demande banque envoyé; aucune commande cuisine/transaction réelle créée, aucun achat, aucune fusion en production. Toute action externe requiert l'accord de Matt par item et, pour l'argent, l'habilitation BMO et celle de chaque commerçant.

**État** : travaux de sécurité réalisables sans tiers poussés dans **PR #328 (DRAFT)**. Produit de paiement **NON complété à 100 % d'après les notes**; état réel bloqué par les items ci-dessus. Les contrôles GitHub de la dernière tête doivent être vérifiés après tous les commits de cette passe.

— signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-06


## Correction vérifiée — 2026-12-07 — verrou atomique partagé livré sur PR #328

La mention précédente « verrou atomique commun restant à construire » est maintenant dépassée pour le code de la branche PR #328. Le commit exact `84e69e6ac1c88984be58a7be273278db8d95601d` ajoute `lib/foodhub/delivery/payment-lane.ts` et `tests/payment-lane.test.ts` + `tests/payment-lane-cross-path.test.ts`.

- Une clé hashée sur l'ID interne `DirectOrder.id` est partagée entre `manual_interac` et `bmo_request_money`.
- `FoodHubRepo.claimKv` utilise un INSERT dans `fh_kv`; la contrainte primaire unique tranche atomiquement entre processus/containers. Le perdant reçoit un conflit et aucune instruction/SMS ni requête BMO n'est envoyée.
- Le paiement manuel réclame la voie avant ses instructions; BMO valide la commande existante et réclame la même voie avant l'adaptateur. Les identités lane/commande/montant/devise et le bénéficiaire BMO sont immuables.
- Tests: les deux ordres de réservation et une course entre deux instances sont couverts; SMS et banque sont simulés dans les tests.

**CI exacte du HEAD 84e69e6 :** Food Hub #47705177256 SUCCESS (TypeScript, ESLint, unit tests, build, accessibilité, verify:foodhub, crash replay PostgreSQL réel); image #47705177335 SUCCESS (build + smoke; push registry SKIPPED). Cette validation est une preuve de code/CI, non une preuve bancaire ou LIVE.

**Reste BLOQUÉ :** décision propriétaire R-87; approbation BMO + contrat OpenAPI/OAuth + consentement/compte de règlement par entité; RBAC/MFA, audit inviolable, revue indépendante; vérification authentifiée du statut bancaire/webhook; QR, annulation/remboursement uniquement après contrat officiel; validation LIVE autorisée. Main est signalé à d8029393, tandis que la base PR est encore 64d328fb; réconciliation et revue propriétaire nécessaires. Pas de merge, deploy, SMS, courriel ou opération bancaire.

— INTER-ACT · 2026-12-07


## 2026-12-13 — reprise INTER-ACT : erratum, revue et banc PostgreSQL isolé

### Erratum de périmètre
Les phrases historiques de ce document indiquant que le flux manuel Interac est « unmodified » décrivent `main` au 2026-12-05. Elles sont fausses pour la branche de la PR #328 : cette branche modifie aussi `lib/foodhub/delivery/interac.ts` afin que démarrage, renvoi et confirmation manuelle réservent la voie commune de `lib/foodhub/delivery/payment-lane.ts` avant toute instruction ou libération. **Main n'a pas reçu ces changements** : PR #328 demeure DRAFT, non fusionnée et non LIVE. Ne pas confondre le candidat avec la production.

### État de reprise vérifié
- PR #328 : branche `security/interact-bmo-sandbox-gates-20261205`, HEAD de départ `d1174774875ce64854fbd038d1c9345d6a626f63`, base enregistrée `d8029393d552469619b7f08502518dfb06886abd`, `mergeable=false`, DRAFT.
- Main observé : `1e6c820bc150ada751f30e55f7ade855304d575e`.
- Avant le présent lot : zéro workflow push/PR sur le HEAD exact; main Food Hub CI avait un échec axe/WCAG, tandis que son job de rejeu PostgreSQL et l'image étaient réussis. Aucun déploiement ou envoi externe n'a été exécuté.
- BMO Request Money reste déconnecté des routes LIVE. La fonction `reconcileBmoCheckout` ne libère pas Clover/la cuisine; `verifiedPaid` n'est pas une commande préparée.

### Revue statique indépendante — écarts à garder bloquants
1. `bmo-flow.ts` : `RJCT` / `CANC` font évoluer le dossier sur le code de statut sans corrélation complète équivalente à `ACCC`. Une réponse négative non corrélée doit être mise en quarantaine; contrat BMO K2 requis pour préciser les champs.
2. `reconcileBmoCheckout` retourne tôt pour les états terminaux rejeté/annulé; un crédit tardif n'est donc pas automatiquement détecté. Ajouter une voie d'incident/rapprochement avant activation.
3. `bmo-durable-store.ts` empêche de réaffecter un `bankPaymentId` sur un même dossier, mais ne démontre pas son unicité entre plusieurs dossiers/commandes. Portée d'unicité à confirmer avec K2.
4. `lock.ts` est un verrou mémoire par processus. La libération manuelle exactement une fois entre plusieurs processus/containers n'est pas prouvée; ne pas présenter le verrou `fh_kv` comme une CAS de libération Clover.
5. L'identité de la voie commune est hashée sur l'ID interne global `DirectOrder.id`; l'identité tenant/marchand doit être résolue côté serveur et un ID d'une autre entité refusé. Ne pas substituer le numéro de commande public à l'ID interne.

La matrice C01–C14 reste une matrice d'acceptation, pas un résultat de test. Les 27/27 de l'ancien oracle Python restent historiques : le fichier exact et son hash n'ont pas pu être récupérés dans cette reprise; ils ne sont pas revendiqués comme réexécutés. Aucun réviseur tiers n'a encore signé la revue.

### Banc de certification — portée du présent ajout
- Le dépôt possède déjà un job CI `crash-replay` qui démarre un PostgreSQL 16 jetable, applique `supabase/INSTALL_ALL.sql`, puis expose PostgREST en boucle locale. Le nouveau test INTER-ACT est ajouté à ce job, sans nouveau projet Supabase ni migration de production.
- Couverture prévue/exécutée par le test : insertion unique réelle de `fh_kv` pour la réservation partagée, idempotence de réservations concurrentes, séparation des clés de dossiers BMO tenant-scoped et CAS `fh_docs` versionnée avec journal d'états.
- Le test utilise deux instances de store partageant le même objet repo et émettant des requêtes PostgREST concurrentes dans le même processus/runner. **Ce n'est pas encore le test de deux processus OS exigé par C02**, ni la preuve de la course `lock.ts` C09. Aucun adaptateur BMO, SMS, Clover, webhook, notification, client ou cuisine n'est appelé.
- Localement, aucun binaire PostgreSQL/psql ni Docker n'est installé. L'organisation Supabase connectée est `takatakca`, plan `pro`; aucun projet/branche Supabase n'a été créé ni utilisé, conformément à la règle « gratuit seulement ». Le job GitHub public utilise son PostgreSQL éphémère isolé; aucun déploiement ou push d'image n'est fait par le workflow PR.

### Concurrent direct — mise à jour des sources officielles
Clik2pay documente lien + QR, consultation de statut, webhook HTTPS sur port 443 avec Basic Auth et trois tentatives de livraison, puis arrêt des retries; son guide indique de ne pas satisfaire la commande avant l'état `PAID`. Son API de remboursement est conditionnée à un paiement `PAID`/ `SETTLED`, avec contrôle du solde, fenêtre configurée et idempotence à traiter. BMO indique que `ACCC` est final/irrévocable pour Interac, que Sandbox et Preproduction sont gratuits et que le tarif de production doit être discuté avec BMO. Les liens et recommandations détaillés sont ajoutés au comparatif Clik2pay.

### Blocages propriétaire / externe
- K1 / R-87 : Matt choisit PPPMTL ou ON2GO Hub comme copie officielle; aucune décision n'est prise par l'agent.
- K2 : BMO doit fournir l'approbation, le contrat OpenAPI/OAuth, le flux de consentement et le mapping du compte de règlement pour chaque entité.
- K3 : le comptable doit confirmer par écrit frais, taxes et total client.
- Après K1–K3 seulement : correction des risques de statut/crédit tardif/unicité/release, test multi-processus réel, revue indépendante, recette Sandbox autorisée, puis autorisation distincte LIVE.

Aucun courriel, SMS, achat, paiement, appel bancaire, envoi fournisseur, DDL production, merge ou déploiement n'a été effectué.

— INTER-ACT · reprise du 2026-12-13


## 2026-12-14 05:48 HNE — Successeur Interac : revue BMO officielle et audit exact-HEAD — PAUSED / NO-GO / NON LIVE

Périmètre : PR #328 / branche `security/interact-bmo-sandbox-gates-20261205` seulement. Travail documentaire et revue statique indépendants; aucun changement applicatif, de workflow, de base, de configuration ou de production.

État GitHub revalidé : main `1e6c820bc150ada751f30e55f7ade855304d575e`; PR #328 OPEN / DRAFT / non fusionnée / mergeable=false, code HEAD `9ec758d31eb7cfd89a06e1cc52007225558102a8`, base `d8029393d552469619b7f08502518dfb06886abd`; PR #141 CLOSED sans fusion. Sur le HEAD exact : zéro run Actions pour pull_request et push, zéro statut/check-run; le statut combiné ne retourne aucun statut vert. Aucune CI exacte n'est certifiée.

Recherche officielle BMO indépendante : le catalogue public nomme « Instant Payments - CA 4.3.1 » et six opérations : EMTRecipientPaymentOptions, EMTCustomerCreditTransferInitiation, EMTGetTransaction, EMTCreditorPaymentActivationRequest, EMTGetRequestForPaymentTransaction et Cancellation. BMO décrit l'envoi et la demande d'argent par Interac au Canada, comptes CAD seulement. FAQ officielle : compte d'organisation développeur soumis à approbation; OAuth 2.0 à trois parties; identifiants distincts Sandbox / Pre-Production / Production; consentement bancaire exact par compte; un échec de consentement au niveau du compte fait échouer le message Interac concerné. La FAQ indique que le même Message ID avec les mêmes détails ne traite pas deux fois le paiement et renvoie le statut initial; réutiliser le même ID avec des détails différents est rejeté. ACCC est le statut final propre à Interac; ACTC est l'acceptation technique initiale, ACSP reste en traitement; les virements Interac sont généralement définitifs et irrévocables. Le lien de Request Money peut être retourné directement au système et l'avis courriel peut être supprimé. Sources : https://developer.bmo.com/api/commercial/faq ; https://developer.bmo.com/api/commercial/doc/payments ; https://developer.bmo.com/api/commercial/taxonomy/term/2?page=3 .

Limite de la recherche : les noms d'opérations et la version 4.3.1 sont publics, mais le schéma OpenAPI complet, les champs obligatoires, les scopes/entitlements et le consentement propre à chaque personne morale ne sont pas disponibles dans les éléments publics consultés. BMO indique que les schémas détaillés sont accessibles par ses canaux de support/portail approuvé. Aucun courriel ou demande externe n'a été envoyé.

Revue statique du code candidat, sans exécution : 
- `lib/foodhub/delivery/payment-lane.ts` blob `f85564b8ae056c49d94f7bc96cb97125d7ca373c`, lignes 25–32 : tenantKey, merchantKey et settlementBindingId sont optionnels au type; lignes 89–92 : requis pour BMO mais explicitement interdits pour manual_interac; lignes 96–97 et 127–130 : clé/read partagés fondés uniquement sur hash(orderId).
- `lib/foodhub/delivery/interac.ts` blob `45654925b49c3f00c0d194cdd37cbc69256b978a` : la branche réserve la lane manuelle avant instructions/confirmation, mais conserve aussi `withOrderLock`/claim applicatif autour de la libération. Main `interac.ts` blob `5e28606e09db6f3a34225aa11a13f0a3c4075250` continue d'utiliser `claimFresh/withOrderLock` depuis `lock.ts`; aucun code candidat n'est LIVE.
- `tests/interac-postgres.integration.test.mjs` blob `2f5d04912164bbc4624d06cb66f19439043a7b13`, lignes 19 et 75–177 : cinq tests conditionnels, sautés si le flag/URL/clé ne sont pas fournis; deux instances de store dans le même processus Node, pas deux processus OS. Le test cross-tenant réserve le même ID avec un autre tuple, mais ne prouve pas la lecture négative tenant/marchand sur le même ID interne. Le retry idempotent porte sur manual_interac, pas sur BMO; l'arbitrage n'affirme pas que la claim renvoyée correspond exactement à la claim persistée. Pas de crash recovery jusqu'à l'effet Clover/ticket.

Suite aux limites, les critères d'acceptation indépendants à garder : identité serveur canonique tenant+marchand+commande; lecture négative cross-tenant/cross-merchant du même ID; mutations isolées amount/currency/tenant/merchant/settlementBindingId refusées sans altérer la claim durable; retry BMO identique idempotent; arbitrage manuel/BMO vérifiant la claim persistée et les détails du conflit; deux processus OS sur PostgreSQL 16 jetable; crash recovery entre confirmation, effet Clover et ticket cuisine avec exactement un effet; rapport exact-HEAD 5 PASS / 0 SKIP / 0 PENDING et logs/rapport expurgés/hashés.

BLOQUEURS EXACTS :
1. K1 / R-87 — décision écrite de Matt absente : choisir PPPMTL ou ON2GO Hub / Food Hub comme unique copie Interac canonique.
2. K2 — approbation BMO Developer, OpenAPI/OAuth, consentements exacts et comptes bénéficiaires autorisés par personne morale, accès Sandbox non fournis.
3. K3 — validation écrite du comptable sur les frais, taxes et total client absente.
4. Runner — aucun runner isolé jetable PostgreSQL 16 + PostgREST disponible ici; 0/5 tests PG16 certifiés dans cette passe. Node v22.16.0, npm 10.9.2 et git 2.47.3 présents; psql/postgres/initdb/pg_ctl/pg_isready/PostgREST/Docker/Podman absents; aucun checkout dans /mnt/data.
5. LIVE — dernier relevé indépendant du Release plan à 04:30 HNE : /api/release, /api/health, /api/public/directory et /login rapportés HTTP 503; relais /healthz rapporté HTTP 200. Les ouvertures directes de cette passe sont inaccessibles et ne retournent aucun HTTP/TLS/SHA nouveau; accès opérateur lecture seule Coolify/VPS1 absent. Le relevé 503 est historique à cette passe, ne prouve pas la cause racine et aucun SHA servi n'est attesté.

Prochain geste après décisions et accès : implémenter l'identité serveur canonique choisie, compléter la matrice ci-dessus et faire exécuter les tests par un runner jetable déjà équipé; ensuite revue indépendante, recette BMO Sandbox authentifiée et, séparément, autorisation + preuve LIVE. Interac manuel sur main reste intact; BMO demeure OFF / non connecté aux routes LIVE.

Aucune banque ou API fournisseur appelée; aucun SMS, courriel, achat, paiement, transfert, envoi tiers, reset, merge ou déploiement. Aucun changement sur inntime.ca ni Délices d'Aden.

— signé GPT-6.2 @ Chat · 2026-12-14 05:48 HNE


## 2026-12-14 07:21 HNE — reprise successorale Interac/BMO : identité serveur, corrélation et contrat BMO officiel — NO-GO / NON LIVE

Périmètre : PR #328 et ses notes seulement. Relecture fraîche GitHub + note Drive BMO, sans toucher à la production, aux routes, aux paiements, à la configuration ou aux autres PR.

### État GitHub exact
- Dépôt : `takatakca/foodhubca`; `main=1e6c820bc150ada751f30e55f7ade855304d575e`.
- PR #328 : OPEN / DRAFT / non fusionnée / `mergeable=false`; branche `security/interact-bmo-sandbox-gates-20261205`.
- HEAD de documentation avant cette relève : `6bfbbdeeb068951ad545fc00f02631fc2611a44b`; HEAD du code candidat inchangé : `9ec758d31eb7cfd89a06e1cc52007225558102a8`.
- Comparaison fraîche `main...branche` : DIVERGED, 61 commits ahead / 48 behind; merge-base `d8029393d552469619b7f08502518dfb06886abd`. Aucun rebase, merge ou déploiement entrepris.
- Sur les deux SHA exacts (code `9ec758d` et documentation `6bfbbde`) : zéro workflow run `pull_request`, zéro workflow run `push`, zéro statut combiné/check vert. Le workflow CI contient bien un job PostgreSQL 16 + PostgREST jetable et l'étape `tests/interac-postgres.integration.test.mjs`, mais aucun reçu d'exécution n'existe sur ces SHA. La PR reste non fusionnable; ne pas présenter un ancien succès comme CI de la tête actuelle.

### Nouveaux constats exact-HEAD / main
1. **Identité canonique absente de DirectOrder** : `lib/foodhub/delivery/types.ts` sur main (blob `98adddcb6824af81ae29149d1214f4c198b7cc8e`) définit `id`, `brandName`, `locationCode`, `posMerchantId`, etc., mais aucun `tenantKey` ni `merchantKey`. Recherche code sur main : zéro occurrence de `tenantKey` et de `merchantKey`. Ne pas déduire la personne morale ou le compte BMO de `brandName`, `locationCode` ou `posMerchantId`.
2. **La voie manuelle sur main est toujours l'ancienne** : `interac.ts` main blob `5e28606e09db6f3a34225aa11a13f0a3c4075250` appelle instructions SMS et libération avec `withOrderLock`; elle ne réserve pas `payment-lane`. Le verrou partagé existe seulement sur la branche candidate #328, non LIVE.
3. **La lane candidate n'est pas multi-tenant** : `payment-lane.ts` blob `f85564b8ae056c49d94f7bc96cb97125d7ca373c` construit sa clé persistante sur `hash(orderId)`; l'entrée `manual_interac` n'accepte pas `tenantKey`, `merchantKey` ou `settlementBindingId`. Les champs BMO sont requis seulement pour `bmo_request_money`. La collision/l'isolation cross-tenant sur un même ID interne n'est donc pas certifiée.
4. **BMO n'est pas relié à l'identité de la commande** : `beginBmoCheckout` vérifie l'existence de `DirectOrder.id`, l'état tenu, le total et CAD, mais ne résout pas/compare pas le tenant, le marchand légal et le settlement binding à partir d'un registre serveur autoritatif. `bmo-flow.ts` n'appelle pas `evaluateBmoCheckout`; le pur `bmo-launch-gate.ts` n'est pas une authentification et doit être appliqué par un futur contrôleur serveur après authentification et lecture d'approbations protégées.
5. **Destinataire SMS** : `sendBmoCheckoutSms` reçoit `customerPhone` et `customerLanguage` en paramètres séparés; la fonction valide le format E.164 mais ne les relit pas depuis le `DirectOrder.customer` ni ne vérifie leur correspondance. Le futur contrôleur doit lier le destinataire au client authentifié/commande persistée; aucune valeur client ne doit choisir librement le numéro destinataire.
6. **Statuts négatifs non corrélés** : `reconcileBmoCheckout` exige la corrélation complète `ACCC` avant de conclure payé, mais les transitions `RJCT`/`CANC` sont sélectionnées à partir du seul code de statut observé. Avant de rejeter/annuler un dossier, vérifier également le Message ID, la référence de commande, le montant, la devise et l'identifiant fournisseur selon le contrat approuvé; sinon mettre en quarantaine sans transition.
7. **BMO 4.3.1 encore absent** : aucun adaptateur OAuth/opération BMO, route serveur ou appel fournisseur n'est prouvé sur main; le candidat demeure une fondation injectable/mockable. Le fingerprint actuel inclut tenant, marchand, settlement binding, order et montant, mais le schéma BMO approuvé doit confirmer que tous les champs de la requête (notamment toute identité du destinataire) sont couverts par l'idempotence.

### Contrat BMO public relu le 2026-12-14
- Le catalogue BMO décrit Instant Payments comme envoi et demande d'argent au Canada par Interac e-Transfer, comptes CAD seulement.
- FAQ : OAuth 2.0 à trois parties; Sandbox, Pre-Production et Production ont des accès/identifiants distincts; Pre-Production et Production utilisent l'Authorize API pour les tokens. Le consentement compte doit correspondre exactement au compte autorisé; un échec de consentement au niveau compte fait échouer le message Interac complet. Durée indiquée : access token 15 minutes, refresh token 30 jours; une inactivité peut nécessiter une nouvelle autorisation/consentement.
- Statuts : `ACTC` validation technique initiale, `ACSP` en traitement, `ACCC` crédit final propre à Interac, `CANC` applicable à Interac, `RJCT` rejet. `ACSC` est la fin de traitement ACH/EFT/Wire, pas le statut final Interac. Le mapping candidat `ACSC → processing` reste fail-closed mais doit être inconnu/non pris en charge pour l'adaptateur Interac.
- Idempotence BMO : même Message ID + mêmes détails = pas de second traitement; même Message ID avec détails différents = rejet. Ne pas créer un nouvel ID après une soumission incertaine.
- FAQ liste `x-fapi-interaction-id` et `x-request-id` (ce dernier unique par requête), ainsi que `x-fapi-financial-id=001`; l'identifiant d'application Instant Payments `87679` est aussi listé comme facultatif. Le transport générique candidat envoie les deux IDs de trace, mais ne met pas encore `x-fapi-financial-id`/l'identifiant d'application et ne valide aucun schéma OpenAPI. Confirmer les obligations exactes dans le schéma approuvé avant d'écrire l'adaptateur.
- Les virements Interac sont généralement finaux/irrévocables; toute exception (mauvaise destination, fraude, AML) requiert une procédure humaine, pas un remboursement automatique. Le lien Request Money peut être renvoyé à l'application plutôt qu'envoyé par courriel; aucun email BMO ne doit être activé dans cette mission.
- Sources officielles : https://developer.bmo.com/api/commercial/faq ; https://developer.bmo.com/api/commercial/doc/payments ; https://developer.bmo.com/api/commercial/taxonomy/term/2?page=3 .

### LIVE / résultat de cette relève
- Ouverture Web fraîche des quatre URL publiques `/api/release`, `/api/health`, `/api/public/directory`, `/login` inaccessible dans cette session. Le dernier relevé distinct du Release plan à 04:30 HNE rapportait 503 sur certains endpoints; il est historique et n'est pas revalidé ici. Aucun HTTP/TLS/SHA servi, état BMO, Coolify, DB, backup/restore ou rollback certifié par cette relève.
- Verdict : NO-GO / NON LIVE. Interac manuel sur main reste distinct et non modifié par cette relève; BMO reste OFF, non autorisé et non relié aux routes LIVE.

### Blocages exacts et prochaine séquence sûre
- K1 / R-87 : décision écrite de Matt sur la copie Interac canonique PPPMTL vs ON2GO Hub/Food Hub.
- K2 : approbation BMO Developer, OpenAPI 4.3.1, OAuth/consentement, accès Sandbox/Pre-Production et mapping autorisé de chaque compte de règlement/personne morale.
- K3 : validation écrite du comptable sur frais, taxes et total client.
- Runner : PostgreSQL 16 + PostgREST jetable déjà équipé et isolé; suite exact-HEAD 5 PASS / 0 SKIP / 0 PENDING, rapport brut et provenance; ensuite mêmes-ID cross-tenant négatif, retry BMO, mutation isolée des champs, deux processus OS et crash/reprise jusqu'à l'effet Clover/ticket.
- Après K1–K3 et preuve PG seulement : corriger les contrats/contrôleurs/états, revue indépendante, recette Sandbox autorisée, puis autorisation LIVE séparée et preuve de SHA servi.
- Aucun appel banque/fournisseur, email, SMS, paiement, transfert, achat, reset, logout, merge ou déploiement effectué.

— signé GPT-6.2 @ Chat · 2026-12-14 07:21 HNE


### Complément de revue statique — libération manuelle même voie (post-checkpoint 07:37 HNE)

Sources exactes relues sur la branche candidate :
- `lock.ts` blob `727a504ef378455d68d46575e46e75701c6bb664` : `withOrderLock` utilise une `Map` attachée à `globalThis`, donc un verrou local au processus. Le commentaire du fichier précise lui-même que l'écriture/relecture de `releaseClaim` n'est pas un compare-and-set atomique entre processus et que l'exactement-une-fois ne tient qu'avec un seul processus Food Hub.
- `interac.ts` blob `45654925b49c3f00c0d194cdd37cbc69256b978a` : `markInteracReceived` appelle `reserveManualInteracLane(o)` mais ignore `created`, puis continue avec `withOrderLock`, écriture `releaseClaim`, relecture et `releaseInteracOrder`.
- `payment-lane.ts` blob `f85564b8ae056c49d94f7bc96cb97125d7ca373c` : une réservation identique de même voie retourne `created:false` et la claim existante; elle n'est pas un verrou exclusif par tentative de libération.
- `tests/payment-lane-cross-path.test.ts` blob `088fc3d4237f610870b51e1483f18f23e9bb587c` : le faux repo est une `Map` en mémoire et la course exercée oppose le démarrage manual Interac à BMO; elle ne couvre pas deux confirmations manuelles concurrentes, deux processus OS ou l'effet Clover exactement une fois.

**Conclusion :** la lane durable commune arbitre le choix du moyen de paiement (manual vs BMO), mais ne certifie pas deux libérations manuelles concurrentes du même ordre. Si deux processus passent chacun leur lecture après avoir écrit leur propre `releaseClaim`, le verrou `globalThis` ne les sérialise pas. L'étape Clover peut donc être appelée deux fois; le marqueur `cloverSentAt` et le contrôle humain après crash sont des protections de reprise, pas un CAS d'exclusion mutuelle.

**Critère P0 ajouté :** claim/lease durable atomique de libération par commande, transitions persistées et idempotentes, test deux processus OS sur PostgreSQL 16 jetable, interruption avant/après l'appel Clover, vérification du reçu/idempotency côté Clover et preuve d'un seul ticket/effet cuisine. Ne pas revendiquer l'exactement-une-fois multi-processus avant ce reçu.

Aucun code ni test n'a été modifié ou exécuté pendant cette revue; aucun appel Clover, SMS, banque, paiement, merge ou déploiement.

— INTER-ACT / GPT-6.2 · complément statique, 2026-12-14


## 2026-12-14 07:53 HNE — Successeur autonome BMO — PAUSED / NO-GO / NON LIVE

**Périmètre strict :** BMO Interac Request Money dans Food Hub seulement. Aucun audit RLS ni reprise du flux Interac manuel général. Aucun code applicatif, route, base, secret ou configuration de production modifié pendant cette passe.

### État GitHub fraîchement vérifié
- Dépôt `takatakca/foodhubca`; `main=1e6c820bc150ada751f30e55f7ade855304d575e`.
- Ancienne PR #141 : CLOSED, non fusionnée. PR #328 : OPEN / DRAFT / non fusionnée / `mergeable=false`; branche `security/interact-bmo-sandbox-gates-20261205`; HEAD documentaire/code observé avant cette mise à jour `a367323e4dc084251922e72c4b36281293a9ce45`; base `d8029393d552469619b7f08502518dfb06886abd`.
- Comparaison `main...branche` : DIVERGED, 64 commits ahead / 48 behind; 18 fichiers changés. Le diff inclut `lib/foodhub/delivery/interac.ts` et `payment-lane.ts`, donc touche aussi le flux manuel : ce n'est pas un changement BMO isolé. Ne pas fusionner ce diff sans revue explicite de cette portée.
- Sur le HEAD observé `a367323e` : zéro workflow run `pull_request` et aucun statut combiné publié. Aucun CI exact-head PASS. Les anciens succès CI d'autres SHA ne certifient pas ce HEAD.

### Revue statique BMO — constats non résolus
- `bmo-gateway.ts` blob `b3c4bba58acf819698739fd2c84ce5927b4a6f9f` mappe encore `ACSC` vers `processing`. La FAQ BMO réserve `ACSC` aux rails ACH/EFT/Wire; `ACCC` est le statut final propre à Interac. Le mapping ACSC doit devenir inconnu/non pris en charge avant l'adaptateur Interac.
- `bmo-flow.ts` blob `d64899057dfee8a631ce4acc1b9bc9fbd32afcaa` applique les transitions `RJCT` / `CANC` à partir du code seul; Message ID, référence, montant, devise et éventuel identifiant fournisseur ne sont pas tous corrélés avant la transition. Ne pas rejeter/annuler sur une observation non corrélée.
- `DirectOrder` sur main, blob `98adddcb6824af81ae29149d1214f4c198b7cc8e`, n'expose ni `tenantKey` ni `merchantKey`. Aucune source serveur canonique n'autorise à les déduire de `brandName`, `locationCode` ou `posMerchantId`. `beginBmoCheckout` ne charge pas les approbations protégées et n'applique pas `evaluateBmoCheckout`; le gate pur ne remplace pas l'authentification serveur.
- `sendBmoCheckoutSms` reçoit le téléphone et la langue comme paramètres séparés; le futur contrôleur doit les relier à la commande/client persistés et authentifiés. Aucun SMS ne doit être activé à ce stade.
- L'accès banque reste une interface injectée `requestMoney/getRequestStatus`; aucun adaptateur OAuth approuvé, schéma OpenAPI validé, route serveur ni transaction Sandbox réelle n'est démontré.

### Contrat BMO public et limite de cette mission
- FAQ officielle : https://developer.bmo.com/api/commercial/faq . BMO exige l'approbation du compte d'organisation pour accéder au Sandbox/Pre-Production, décrit OAuth 2.0 à trois parties et un consentement exact par compte. La FAQ indique que les schémas détaillés doivent être demandés au soutien API BMO. Aucun courriel ni demande externe ne sera envoyé dans cette mission.
- La FAQ confirme aussi que le lien Request Money peut être retourné à l'application sans courriel au répondant; aucun courriel BMO n'est nécessaire au flux envisagé.
- Statuts Interac : `ACCC` crédit final, `ACSP` en cours, `RJCT` rejet, `CANC` applicable; `ACSC` n'est pas le statut final Interac. Ne jamais considérer une capture d'écran ou un SMS client comme preuve de crédit.

### PostgreSQL et LIVE — preuves de cette passe
- La suite `tests/interac-postgres.integration.test.mjs` est conditionnelle; aucun runner PostgreSQL 16 + PostgREST jetable déjà équipé n'est disponible dans cette session. Résultat certifié : 0/5 tests PG; aucun test n'a été présenté comme PASS ou 0 SKIP.
- Lecture Web de `https://foodhub.on2go.ca/api/release`, `/api/health` et `/login` inaccessible. Sondes locales GET sur l'accueil et ces trois routes : `curl exit 6`, résolution DNS impossible, HTTP 000. Cela ne prouve pas une panne de l'origine et ne fournit aucun TLS ni SHA servi.
- BMO reste OFF, déconnecté des routes LIVE. Aucune transaction bancaire, requête BMO, consentement, SMS, courriel, paiement, transfert, achat, reset, logout, fusion ou déploiement effectué.

### Priorités exactes encore ouvertes
1. **K1 / R-87 :** décision écrite du propriétaire sur la copie Interac canonique (PPPMTL vs ON2GO Hub / Food Hub).
2. **K2 / BMO :** preuve d'approbation Developer, contrat/OpenAPI 4.3.1 et scopes, accès Sandbox/Pre-Production, OAuth, consentement et compte de règlement autorisé pour chaque personne morale. Non démontrés dans les sources consultées.
3. **K3 / comptable :** validation écrite des frais, taxes et total client avant engagement.
4. **Runner :** PostgreSQL 16 + PostgREST jetable isolé, puis exact-head 5 PASS / 0 SKIP / 0 PENDING, lectures négatives même-ID cross-tenant, retry BMO, mutations isolées des champs, deux processus OS et crash/reprise jusqu'à l'effet Clover/ticket.
5. **Après seulement :** établir l'identité serveur canonique, corréler tous les statuts, traiter les crédits tardifs par revue humaine, brancher l'adaptateur BMO officiel, revue indépendante, recette Sandbox autorisée, puis autorisation LIVE distincte et preuve directe du SHA servi.

**Décision de cette relève : PAUSED / NO-GO / NON LIVE.** Aucun correctif applicatif non testable n'a été poussé. La prochaine étape indépendante est bloquée par les prérequis K1/K2/K3 et le runner PG16; aucune déclaration de fin ou de LIVE n'est permise.

— GPT-6.2 @ Chat · 2026-12-14 07:53 HNE
