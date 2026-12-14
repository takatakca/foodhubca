# INTER-ACT — comparaison LIVE du marché : Clik2pay ↔ TAKATAK Food Hub / BMO

**Date d'analyse : 2026-12-06** — sources publiques officielles relues en direct. **Portée : réception de paiements Interac**, pas les fonctionnalités Uber, DoorDash ou Clover. Cette analyse ne constitue ni une vérification de transactions BMO ni une autorisation de se brancher à un fournisseur.

## Concurrent direct vérifié : Clik2pay

Sources publiques, consultées le 2026-12-06 :
- https://docs.clik2pay.com/docs/overview
- https://docs.clik2pay.com/docs/integration-steps
- https://clik2pay.com/business-faq/
- Documentation du fournisseur bancaire souhaité : https://developer.bmo.com/api/commercial/doc/payments

Clik2pay documente une API de demande d'argent Interac, un **lien de paiement et un code QR** livrables au client, une référence transactionnelle personnalisée pour le rapprochement, des changements de statut via **webhook HTTPS + interrogation de statut**, ainsi que l'annulation des demandes non payées et le remboursement des paiements terminés. Il documente aussi des demandes flexibles et planifiées/récurrentes; pour une commande de restaurant à montant final fixe, ces deux dernières caractéristiques ne doivent **pas** être copiées par défaut.

| Capacité Clik2pay | État vérifié du code TAKATAK Food Hub | Ce qui est fait / manquant |
|---|---|---|
| Demande Interac avec lien bancaire réel | La voie Interac manuelle `lib/foodhub/delivery/interac.ts` est dans main; la voie BMO PR #328 n'est importée par aucune route LIVE | BMO API, OAuth, consentement et domaine bancaire de paiement officiel sont requis; aucun faux lien |
| Lien cliquable ou code QR | BMO contient un validateur de lien HTTPS, mais **aucune présentation QR LIVE** | Afficher le lien réel ou générer le QR **localement** seulement après validation du lien BMO; ne jamais transmettre le lien à un service QR tiers |
| Statut et rapprochement | BMO : états et vérification stricte du code `ACCC` dans le module isolé | **Ajout 2026-12-06 :** `bmo-durable-store.ts` utilisant l'unicité `fh_docs(collection,id)`, le CAS PostgreSQL versionné et l'historique de transition écrit avec la même révision. Non importé en LIVE |
| Demandes en double / isolations marchandes | Politique `bmo-launch-gate.ts` refusant le mode manuel en cours et une seconde demande; ID par tenant/marchand/liaison bénéficiaire/commande/montant | **Ajout :** réservations de commande durables et immuabilité de la liaison bénéficiaire. La transaction entre `direct_orders` manuelle et BMO devra devenir commune, avant activation |
| Annulation et remboursement | Interac manuel possède ses propres cas d'expiration/annulation avec confirmation humaine; la PR BMO ne sait pas annuler/rembourser chez BMO | Ajouter uniquement depuis le contrat BMO approuvé, validation de l'état bancaire réel et droits d'opérateur; ne pas inventer d'endpoint ni de remboursement |
| Demandes flexibles et récurrentes | Non présentes dans la voie bancaire | **Non retenues pour la restauration** : accroîtraient les écarts de montant, les annulations tardives et les risques de paiement double |
| Comptes bénéficiaires par entité | `settlementBindingId` opaque dans les modèles et la vérification de lancement | Le propriétaire et BMO doivent confirmer la vraie personne morale et le compte bénéficiaire. TAKATAK n'encaisse pas par défaut pour les entreprises clientes |

## Modifications sous le contrôle d'INTER-ACT

1. `lib/foodhub/delivery/bmo-durable-store.ts` : insertion PostgreSQL unique (par tenant/marchand/commande), `getDocSnapshot` et `replaceDocIfVersion` atomiques, journal d'états enregistré dans le même document. **Mode mémoire interdit** pour cette couche.
2. `BmoOrderFingerprint` : le `tenantKey` et le `settlementBindingId` sont indispensables à la demande et au message ID déterministe; impossible de changer de bénéficiaire sur une demande déjà réservée.
3. Vérifications de sécurité dans la branche de PR : refus des états `ACCC` mal formés, du changement de montants, des preuves bancaires inexactes et de la réouverture d'un paiement terminé.
4. Aucun service externe interrogé, aucun client notifié, aucune opération bancaire. Le code est proposé en PR brouillon, pas LIVE.

## Blocages P0 de finalisation à consigner — propriétaires distincts

**Matt / BMO** : validation du contrat et de l'accès API BMO, autorisation OAuth et consentement de chaque commerçant, mappage réel des comptes, décision Drive R-87 de la voie Interac officielle, approbation séparée de chaque opération financière. Sans ces éléments, **la production BMO ne peut pas être déclarée fonctionnelle**.

**Développement** : intégrer l'unique demande de paiement à l'état réel des commandes, notamment une exclusion réciproque atomique entre Interac manuel et BMO; droits d'approbation avec MFA, audit indépendant, consultation authentifiée du statut bancaire, expiration, annulation/remboursement uniquement avec contrat BMO exact. Suivre le travail de Claude sur le flux manuel, ne pas toucher à son code en parallèle.

**Preuve LIVE** : vérifier le SHA réellement servi par Food Hub, l'approbation et les permissions bancaires, les notifications, une confirmation bancarisée et la libération exactement une fois de la commande — uniquement après approbation expresse et sans déclencher de transfert non autorisé. Un test GitHub ou une réponse mock **ne sont pas une preuve LIVE**.

## État honnête

Le concurrent possède actuellement des fonctions de paiement automatisées qu'INTER-ACT ne peut pas prétendre avoir livrées en LIVE. Le stockage transactionnel et la sécurité du backend progressent, mais la passerelle ne peut pas être annoncée « 100 % terminée » tant que les blocs précédents demeurent ouverts. **Aucun mode démo/mémoire n'est autorisé à tenir lieu de traitement bancaire LIVE.**

— signé : **INTER-ACT** (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-06


## Addendum officiel — 2026-12-13

Sources publiques relues à nouveau :
- Clik2pay — Overview : https://docs.clik2pay.com/docs/overview
- Clik2pay — Integration steps : https://docs.clik2pay.com/docs/integration-steps
- Clik2pay — Webhooks : https://docs.clik2pay.com/docs/webhooks
- Clik2pay — Payment status : https://docs.clik2pay.com/docs/payment-status
- Clik2pay — Refund API : https://docs.clik2pay.com/docs/refunds
- BMO — Commercial Payments FAQ : https://developer.bmo.com/api/commercial/doc/payments

### Détails opérationnels confirmés
- Clik2pay fournit une demande de paiement avec lien et QR; son guide de statut distingue `PAID` de `SETTLED`. Le retour du navigateur n'est pas une preuve de paiement : le backend doit consommer une notification authentifiée et/ou interroger le statut.
- Webhooks Clik2pay : HTTPS, port 443, Basic Authentication; la documentation indique trois tentatives de livraison, puis l'arrêt des nouvelles tentatives. Une implémentation robuste doit donc conserver un identifiant d'événement idempotent, interroger le statut comme filet de sécurité et produire une file de rapprochement manuel après échec durable.
- Remboursements Clik2pay : demande seulement après paiement `PAID` ou `SETTLED`; le solde quotidien doit suffire, une fenêtre configurée s'applique (1 jour à 2 ans dans la documentation consultée), et le fournisseur limite le remboursement par demande. Les remboursements partiels/entiers doivent être plafonnés au montant réellement encaissé et protégés contre les doublons.
- BMO : l'accès aux API commerciales est lié à BMO Online Banking for Business et aux habilitations/consentements du compte. BMO indique que Sandbox et Preproduction sont gratuits; le prix de production est à discuter directement. `ACCC` est le statut final/irrévocable pour Interac; ne pas assimiler un statut intermédiaire à un encaissement final.

### Recommandations retenues pour Food Hub
1. Garder un montant final fixe par commande; ne pas activer les demandes flexibles, planifiées ou récurrentes de Clik2pay pour la commande restaurant.
2. Présenter le lien bancaire officiel et, si utile, un QR généré localement; pas d'iframe ni de service QR tiers. Si popup bloquée, proposer un lien de secours.
3. Ne jamais libérer la cuisine sur le retour navigateur, un SMS, un email ou un webhook non authentifié. Exiger la preuve serveur corrélée à l'identité, au montant CAD en cents et à la commande; prévoir le polling de statut et la file d'incidents.
4. Traiter annulation et remboursement comme deux actions distinctes; aucune restitution automatique d'un crédit tardif, approbation humaine, plafond cumulé inférieur ou égal au montant encaissé vérifié et idempotence obligatoire.
5. Conserver l'identité/compte de règlement par société; aucun compte bénéficiaire partagé ou supposé.

### Limites de comparaison
Les sources consultées ne fournissent pas de tarif public complet permettant d'affirmer que Clik2pay est moins cher ou plus cher que BMO. Le comparatif porte sur les capacités et contrôles documentés, pas sur des prix non publiés, des taux de conversion ou des résultats financiers. Aucun fournisseur n'a été contacté et aucune intégration n'a été activée.

— INTER-ACT · addendum du 2026-12-13
