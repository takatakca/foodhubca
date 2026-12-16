## Cycle 2 — file de tâches et critères de sortie — 2026-12-14T08:26:15.746Z

Contrôle exact après l'actualisation #375 cycle 1 :
- PR #362 demeure OPEN/DRAFT, SHA `3d11ef5cb8669334e95024666dda9f9bb3df4a30`; CI #49047419252 et image #49047419158 SUCCESS. Sa correction axe du mur d'écrans est candidate seulement; revue/fusion et livraison appartiennent au propriétaire.
- Main demeure `1e6c820bc150ada751f30e55f7ade855304d575e`. Le run main axe #49045720334 échoue sur `scripts/e2e/screens-wall-a11y.mjs:53` parce que `section:has(iframe[src$="/s16/"])` ne devient pas visible en 30 s. Le test intégration `verify:foodhub` est 660/660 PASS et PostgreSQL crash replay est PASS. #362 démontre qu'un test exact peut être vert sur une branche, pas que le SHA main soit corrigé.
- PR #375 est toujours DRAFT/OPEN sur le commit cycle 1 `7b5bf0b6975b7b635da54f424c9f8dac75eedf56`. Le CI antérieur #49237065223 a terminalement échoué à l'étape axe (timeout exact ci-dessus); son autre job Crash replay est SUCCESS. L'image #49237065304 a passé build + smoke, mais GHCR login/push et vérification anonyme sont SKIPPED. Le push documentaire cycle 1 a déclenché l'image #49243994682, QUEUED à 08:25:33Z; aucun nouveau CI exact n'était retourné au même instant. Suivre ce run sans le relancer.
- PR #371 est une validation distincte, détenue par l'agent actif : HEAD `a5d68c0ce8a7aeb1c5511272daa8101726f83c90`; CI #49243579767 et image #49243579801 encore IN_PROGRESS à 08:23Z. Ne pas toucher à la branche, ni réutiliser les résultats d'anciens commits annulés.
- Production: le run main `Deploy Food Hub to Coolify` #49243232094 est COMPLETED/SKIPPED; le workflow Actions legacy conserve `if: false`. Le contrôleur reste le GitHub App natif Coolify; le run skipped ne signifie ni deploy failed ni deployed. Sans accès opérateur, le SHA/digest du conteneur, les logs origine/proxy, la santé DB et la restaurabilité sont inconnus.

File de sortie indépendante, dans l'ordre : (1) propriétaire/opérateur fournit l'accès préexistant en lecture seule à Coolify/VPS1 et preuve expurgée du dernier Webhook/Success, image digest + commit du conteneur actif, proxy/origine/logs; (2) confirme l'attachement DB + `/api/health` et preuve de sauvegarde/restauration isolée/rollback; (3) exécuter GET `verify:live` avec le SHA 40 caractères réellement observé et vérifier `/api/release`, `/api/health`, annuaire/CORS, login et refus 401 API privée. Ensuite seulement, autorisation séparée pour toute réparation, publication ou opération propriétaire. Les portes fournisseur, les 18 écrans et la réception physique KDS restent à certifier séparément.

Aucun commande réelle, paiement, achat, reset, email/SMS, modification de secret/DNS/DB/configuration, merge ou action de production pendant ce cycle. Les éléments historiques ci-dessous ne changent pas de statut par inférence.

---

## 14 décembre 2026, 02 h 34 HNE — reprise FoodHub LIVE — NO-GO / NON CERTIFIÉ

### Dépôt, CI, image et contrôleur de production
- `main` actuel : `1e6c820bc150ada751f30e55f7ade855304d575e` (fusion #361). Le CI main [#49045720334](https://github.com/takatakca/foodhubca/actions/runs/49045720334) est **FAIL** au seul job `verify` sur `Accessibility check (axe-core, WCAG 2.1 AA)` ; le journal exact montre `locator.waitFor: Timeout 30000ms` en attendant `section:has(iframe[src$="/s16/"])` dans `scripts/e2e/screens-wall-a11y.mjs:53`. `Food Hub verification` termine **660/660 PASS**, `Crash replay (real Postgres)` **SUCCESS**, et audit dépendances/typecheck/lint/unit/build sont **SUCCESS**. C'est une panne du sélecteur de test devenu obsolète, pas une violation WCAG constatée par ce job.
- Image main [#49045720290](https://github.com/takatakca/foodhubca/actions/runs/49045720290) **SUCCESS** : build, smoke local, publication GHCR et accès anonyme vérifiés. Digest exact `sha256:95b46c709f5a97adffd74bb5177473bb64604362f364ce5e6aa30252cf242183`, tag `sha-1e6c820`. Le smoke test interne a démarré l'image avec SHA `1e6c820b…`; cette preuve d'artefact ne prouve pas que Coolify sert ce digest.
- Le dernier workflow main `Deploy Food Hub to Coolify` [#49235295254](https://github.com/takatakca/foodhubca/actions/runs/49235295254) est **SKIPPED** par le garde historique `if: false`. `docs/DEPLOYMENT.md` et `docs/RELEASE_GHCR_COOLIFY.md` indiquent que l'application native GitHub App Coolify est l'unique contrôleur de production. Ne pas réactiver Actions ni créer un deuxième writer.

### Candidate #362 : lien précis avec l'échec CI main
- PR #362, HEAD `3d11ef5cb8669334e95024666dda9f9bb3df4a30`, est OPEN/DRAFT/non fusionnée, base exacte `1e6c820b…`.
- Vérification du fichier exact `scripts/e2e/screens-wall-a11y.mjs` : main conserve `tileAt = section:has(iframe[src$="/${slot}/"])`; #362 remplace ceci par `section[data-screen-id="${slot}"]:has(iframe)` et ajoute `data-screen-id` au bloc de tuile. Cela adresse directement le sélecteur `s16` qui a expiré sur main.
- CI exacte #362 [#49047419252](https://github.com/takatakca/foodhubca/actions/runs/49047419252) **SUCCESS**, y compris l'étape axe-core/accessibility, verify et crash replay PostgreSQL. Image PR [#49047419158](https://github.com/takatakca/foodhubca/actions/runs/49047419158) build/smoke **SUCCESS** ; publication GHCR ignorée sur la PR. C'est un candidat qui corrige le défaut CI, pas une modification publiée sur main ou LIVE. Conserver le propriétaire/relecteur et la décision de merge.

### Autres branches ouvertes — checks exacts et limites de portée
- #371 `dda0bee4…`: CI #49219761275 et image #49219761365 **SUCCESS**; la revue du contrat d'autorisation reste ouverte (un actor `stores:toggle` scoped ne doit pas déclencher d'effet `runSync` global). Validation-only DRAFT; ne pas fusionner/dupliquer.
- #372 `df4dbde5…`: CI #49231208393 et image #49231208396 **SUCCESS**. La revue adversariale indépendante #155/#46 signale le scanner HTML à 3/10 cas synthétiques contre DOMParser Chromium à 10/10; les fausses acceptations/rejets doivent être corrigés avant de considérer ce préflight fiable. La suite intégrée/public-live n'est pas certifiée.
- #373 `69fc9a9a…`: CI #49231114077 et image #49231114071 **SUCCESS**; les tests de `dataCoverage` ne prouvent pas encore les chemins réels du loader/fallback hérités.
- #374 `1ff76811…`: CI #49233487932 et image #49233488011 **SUCCESS**, tests synthétiques de panier périmé seulement, pas de preuve marchand.
- #376 `4a8576c0…`: CI #49234075431 et image #49234075304 **SUCCESS**; exactement-once ne s'étend pas au client externe legacy tant qu'il n'envoie pas de `requestId` stable.
- #377 `e5b1d7fc…`: CI #49233503905 et image #49233503908 **SUCCESS**; correctif fail-closed cuisine inactive reste DRAFT, pas de changement de mapping réel.
- La présente PR documentaire #375 (`8ec8ba45…`) est DRAFT/base main actuelle; son image #49231566466 a réussi, mais CI #49231566502 a échoué au même contrôle axe/s16 hérité de main. La présente mise à jour est documentation-only.

### Preuve publique LIVE / réseau
- Le dernier run du vérificateur public officiel disponible [#48727127033, attempt 12 / job #150339862380](https://github.com/takatakca/foodhubca/actions/runs/48727127033) date du 11 décembre, compare encore l'ancien SHA attendu `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e` et voit `7aaee93`. Il ne constitue pas un test de la tête main actuelle `1e6c820b…`; ne pas le rerun avec une cible périmée.
- Le workflow manuel `verify-production.yml` supporte `workflow_dispatch` et utilise le SHA du ref sélectionné; le cron requiert `FOODHUB_PRODUCTION_VERIFY_ENABLED=true`. Aucun outil de dispatch workflow n'est exposé dans la connexion GitHub de cette session.
- GET directs vers `/api/release`, `/api/health`, `/api/public/directory`, `/login` et `ecrans.on2go.ca/healthz` : lecteur Web inaccessible. Tentative réseau locale fraîche `curl` : les trois hôtes `foodhub.on2go.ca`/`ecrans.on2go.ca` échouent à la résolution DNS (`curl exit 6`, HTTP `000`). Cela décrit le réseau de cette exécution; ne conclut pas que le service public est en panne, et ne fournit aucun SHA/TLS/HTTP du serveur.

### Données opérationnelles et critères restants (snapshot daté, non rééchantillonné ici)
La relève superviseur #46 [commentaire #7690623767](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7690623767) rapporte vers 05:30–05:42 UTC : 6/18 écrans enregistrés, 6 crashed, aucun heartbeat récent; 8 incidents ouverts / 7 critiques; Uber 0/7 scopes valides (`invalid_scope`); Clover incomplet (lecture unique; deux marchands, remboursements/KDS non certifiés); DoorDash/Skip non vérifiés; aucune preuve de commandes abouties vers le bon KDS, ticket/imprimante et retry. Les 5/20 critères (25 %) sont explicitement **historiques**, pas un nouveau pourcentage de cette reprise. Aucun nouveau critère LIVE n'est fermé.

### Blocage exact et prochaine étape opérateur
Le contexte navigateur d'origine et la session Coolify/VPS1 authentifiée ne sont pas disponibles à cette session. L'opérateur propriétaire doit ouvrir son contexte existant et inspecter en lecture seule : historique des déploiements du GitHub App natif; image/digest et `SOURCE_COMMIT` du conteneur actif; logs du conteneur, du proxy/origin; base attachée; existence et preuve des sauvegardes DB/médias/configuration, restauration isolée et rollback. Il doit distinguer panne proxy/origin, mauvais runtime/ancien conteneur, santé DB/worker et absence de reçu de déploiement. Ne pas redémarrer, redéployer, restaurer, muter DB/config/secret/DNS, ni fusionner un candidat de validation sans cette lecture et autorisation propriétaire. Après identification et action autorisée, déclencher `verify-production.yml` manuellement sur `main` courant `1e6c820b…` depuis un runner/réseau valable; vérifier SHA exact, health, directory, login, anonymous orders 401 et CORS. Puis fermer séparément les portes d'écran/provider/Clover/KDS/backup.

### Google Drive
Recherche Plugin Management refaite le 14 décembre : `google-drive` reste `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucune synchronisation ni écriture Drive n'est possible depuis cette session; aucune synchro n'est revendiquée.

Aucune mutation runtime/DB/fournisseur, fusion, déploiement, redémarrage, changement DNS/secret/credential, reset, achat, paiement, commande, email, SMS, appel ou partage de données personnelles n'a été effectué. **NO-GO — 100 % LIVE non certifié.**

— signé GPT-6 @ Chat Think Longer · 2026-12-14 02:34 HNE



## Relève 2026-11-13 — état réel du tableau (audit TAKATAK, vérifié en direct)

Le tableau du 2026-10-14 ci-dessous est **historique** ; voici l'état vérifié de chaque item au 2026-11-13 :

- **FH-001 DONE** — PR #48 fusionnée. **FH-002 DONE** — PR #49/#51 fusionnées. **FH-003 DONE** — DNS résolu : `foodhub.on2go.ca` en ligne, `/api/release` et `/api/health` répondent (vérifié 2026-11-13). **FH-004 DONE** — déploiement natif Coolify actif au push de `main`. **FH-005 DONE** — SHA servi == `main` vérifié le 2026-11-13 (`14039c5`, puis `d38ab8a` après PR #145).
- **FH-006 / FH-007 BLOCKED (inchangés)** — certification des commandes réelles : approbations production Uber/DoorDash et clé Skip JET toujours manquantes ; issue #46.
- **FH-008 DONE** — PR #45 dans `main`. **FH-009 DONE** — PR #43 dans `main`. **FH-010 NEXT** — surveillance de l'issue #46, inchangé. **FH-011 BLOCKED** — apps en révision chez Clover depuis le 2026-10-17. **FH-012 NEXT** — inchangé. **FH-013 PARTIEL** — on2go.ca en ligne ; la CI du dépôt `on2goca` échoue sur `main` (cause à établir). **FH-014 NEXT** — inchangé. **FH-015 DONE** — PR #51 fusionnée. **FH-016 DONE** — PR #52 fusionnée. **FH-PLATFORM-WORKSPACES DONE** — PR #142 fusionnée (workspaces + mur 54 tablettes dans `main`).
- **Nouveaux items (audit du 2026-11-13)** : **FH-017 DONE** — bug historique client « 500 commandes » corrigé (PR #145). **FH-018 NEXT** — kiosque/T4CTILE : construire le vrai parcours (le prototype HTML est simulé). **FH-019 NEXT** — fidélité/cartes-cadeaux : brancher les adaptateurs (stub `connected: false`). **FH-020 NEXT** — remboursement Clover : aucun appel API n'existe, documenter le manuel ou construire. **FH-021 NEXT** — paramètres d'argent à vérifier : fenêtre de contestation Skip « UNCERTAIN » (7 j), taux Skip/TGTG « Contract » à saisir, taxe parasite Clover 0,14975 %. **FH-022 NEXT** — facturation Clover : le mesurage 15 $/marque extra est codé mais éteint (`FOODHUB_CLOVER_METERED_ENABLED` + `CLOVER_METERED_EXTRA_BRAND_ID`) ; décision d'activation après dry-run. **FH-023 BLOCKED (propriétaire)** — relais `ecrans.on2go.ca` + connexions uniques des 18 écrans sur le PC existant. **FH-024 REVIEW** — verrous Clover multi-conteneurs : l'envoi d'une commande et le refresh des jetons (réclamations en mémoire d'un seul processus) passent en base via `claimKv` atomique (branche `fix/clover-locks-claimkv`, PR à ouvrir ; fusion = décision du propriétaire).

---

## 2026-11-04 — FH-PLATFORM-WORKSPACES / REVIEW

Source commit `2adf4147ee545991b7ac3954f4df2f74de8eef7d` on `feature/unified-platform-workspaces`: provider workspace navigation, scoped 54-tablet wall and finance, existing-session-aware preparation, Windows 99-slot capacity, safe statement provider/mapping checks. Verified: 2,072 unit tests passed (12 skipped), 644 simulated E2E checks, 15 browser checks, production build, and 9/9 sibling suite contracts. Owner reviews the branch; runtime next step is read-only status of the already-reported PC installation, preserving its existing profiles/IDs/configuration. See [EXISTING_PC_RELAY.md](EXISTING_PC_RELAY.md). Live PC/Drive unavailable in this cloud; do not restart from a new-host installation assumption.

— signé : Codex @ Codex cloud · 2026-11-04

# FOODHUB — file de tâches coordonnée

## 2026-10-16 — suite UX clavier, tâche indépendante

- **FH-014 / interface** : améliorer l'accessibilité des `Tabs` horizontaux via ArrowLeft/ArrowRight, Home/End et `tabIndex` roving. Branche `fix/console-tabs-keyboard-20261016` ; code et tests créés, CI/revue navigateur nécessaires, fusion uniquement par propriétaire. Distinct de [PR #62](https://github.com/takatakca/foodhubca/pull/62) qui sécurise modales/tiroirs.

**16 octobre 2026 : FH-016 — REVIEW / branche `fix/console-kitchen-a11y`, PR #52.** Phase 3 P0 interface cuisine : tokens sombres pour les dialogues portalisés/écran NIP, thème avant premier rendu, contraste, zone tactile 48px, réduction des animations OS, erreur/chargement au niveau de la console. Code et tests poussés ; attendre la CI de la dernière tête puis révision/fusion réservées au propriétaire. Reprise après fusion PR #53 : `main` `444e8f2e60dd73e5eaa90bc4e9f92d05489b38f3`. Les dossiers FH-006/FH-007 de commandes réelles restent **non certifiés**.


**État de mise en ligne 2026-10-15** : [PR #49](https://github.com/takatakca/foodhubca/pull/49) indique une publication Coolify native **Success**, SHA live `027b602a12da39b1244e17b813bc51a7496a0217` confirmé en HTTP et conteneur sain à 12:49 UTC. FH-002/003/004/005 : preuve de publication consignée, non une nouvelle vérification par cet agent ; la dernière condition de certification **réelle** des commandes / fournisseurs (FH-006/FH-007) demeure bloquante. PR #51 renforce la vérification de dérive de version et ajoute un contrôle automatisé opt-in.


**2026-10-15, nouvelle tâche FH-015 (branche `fix/foodhub-production-proof-strict-sha`)** : rendre impossible un PASS de `verify:live` sans SHA attendu ; ajouter un workflow GitHub Actions opt-in pour surveiller le SHA et les endpoints publics. [PR #51](https://github.com/takatakca/foodhubca/pull/51) ouverte ; CI de la tête de branche en cours, fusion/publication propriétaire à valider. La configuration Coolify native sur `main` est distincte, aucune action prod ici.

**Reprise autorisée 2026-10-15** : FH-002 à FH-005 sont prises sur la PR #49 pour terminer la livraison native GitHub App → Coolify et prouver le SHA public. Accès/source/backup/santé configurés ; tests locaux réussis (807 unitaires, 536 E2E). La livraison finale reste à constater après fusion. Aucun changement aux intégrations réelles FH-006/FH-007. Le tableau du 2026-10-14 ci-dessous conserve son contexte historique.

Mise à jour : 2026-10-14. Ce tableau public est une relève Git ; il **ne remplace pas** `private/TASKS.md` (tableau local git-ignoré) ni les branches actives des autres agents, conformément à `CLAUDE.md`.
Statuts : DONE = preuve GitHub ; REVIEW = branche/PR à valider ; BLOCKED = intervention externe ; NEXT = travail exécutable sans dépendance ; NOT CERTIFIED = manque la preuve live.

| Priorité | ID | Statut | Tâche et condition d'acceptation | Responsable / suite |
|---|---|---|---|---|
| P0 | FH-001 | REVIEW | PR #48 : sécurité de la route annuaire + lecture DB bornée ; CI et image vertes | Propriétaire : fusionner après révision |
| P0 | FH-002 | REVIEW | Vérificateur `npm run verify:live` avec tests, documentation et PR ; refuser un SHA erroné ou un endpoint commandes public | Branche `agent/foodhub-deployment-verifier` |
| P0 | FH-003 | BLOCKED | DNS A/AAAA de `foodhub.on2go.ca` vers le bon serveur, HTTPS valide ; GET /api/release et /api/health accessibles | Opérateur DNS/Contabo/Coolify ; capture et résultat horodatés |
| P0 | FH-004 | BLOCKED | Autoriser le déploiement contrôlé après preview épinglée, sauvegarde et rollback ; configurer les variables/secrets GitHub Actions dans l'UI | Propriétaire infrastructure ; voir `DEPLOYMENT.md` |
| P0 | FH-005 | NOT CERTIFIED | Déployer un SHA précis, `/api/release` = SHA attendu, `/api/health` 200, annuaire 200+CORS, login 200, commandes sans session 401 | Relancer `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha SHA40` |
| P0 | FH-006 | BLOCKED | Preuve Clover OAuth / commandes avec vraie sandbox et parcours réception → cuisine ; pas de ticket doublé | Accès Clover, propriétaire ; issue #46 |
| P0 | FH-007 | BLOCKED | Tests des commandes, annulations et erreurs avec Uber, DoorDash et Skip, une plateforme à la fois ; laisser les tablettes de secours | Approbations/clé plateformes et cuisines |
| P1 | FH-008 | REVIEW | PR #45 : valider correctifs Drive sans conflit ni action réelle non approuvée | Agent DoorDash/owner sur sa PR existante |
| P1 | FH-009 | REVIEW | PR #43 : vérifier les exports historiques et taxes GST/QST, préserver les fichiers privés | Agent finance/owner sur sa PR existante |
| P1 | FH-010 | NEXT | Surveiller l'issue #46 et enregistrer PASS/FAIL/BLOCKED par intégration + SHA + preuve | Agent de relève, sans inventer les accès |
| P1 | FH-011 | BLOCKED | Publication Clover App Market : statut de révision, permission/branding/logos, OAuth deux marchands | Propriétaire du portail Clover |
| P2 | FH-012 | NEXT | Contrats ON2GO Hub ↔ TAKATAK : C3 SSO, C4 droits, C5 événements d'usage, C6 agrégats, tests d'isolation | Nouvelle branche après inspection `docs/ON2GO_HUB_ECOSYSTEM.md` et des PR |
| P2 | FH-013 | BLOCKED | ON2GO.ca et QMAPS : consommation vérifiée du feed public, vrai lien de commande, déploiement du dépôt `on2goca` | Dépôt distinct, issue #46 (secrets SSH distincts) |
| P2 | FH-014 | NEXT | Revoir les fonctions marketing, fidélité, PWA, livraison maison et UX restantes sans recréer les branches existantes | Document `docs/ON2GO_HUB_ECOSYSTEM.md`, phases H2–H6 |

## Discipline

Avant de coder : vérifier `main`, PR, commits, `WORKLOG.md` et le tableau local s'il est accessible ; ne pas reprendre une tâche active sur une autre branche. Mettre à jour `docs/AGENT_HANDOFF.md` et `WORKLOG.md` avant de rendre la main. Fusion : depuis le 2026-10-29, chaque agent fusionne sa propre PR quand les vérifications sont vertes (`CLAUDE.md`, ordres du propriétaire) ; jamais de push direct sur `main`. Une fusion peut mettre en ligne (déploiement Coolify au push, `docs/DEPLOYMENT.md` §3) : vérifications complètes d'abord. Lire `docs/REGISTRE_TAKATAK.md` avant de commencer.
