## 2026-12-11 — Override de la relève historique — FoodHub NON FINALISÉ

La table du 2026-11-13 ci-dessous est historique. État relu au 2026-12-11 12:05 HNE :

| Gate | Statut observé | Responsable / prochaine action exacte |
|---|---|---|
| Main / CI | `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`, CI #48732330218 SUCCESS ; code applicatif parent `ca6b6ac1` | Garder ce SHA comme base documentaire ; ne pas confondre HEAD docs-only, image publiée et code runtime. |
| Image main | #48687795192 SUCCESS à `ca6b6ac1`; aucun build image main attendu pour #352 docs-only | Confirmer le digest et le commit réellement actif auprès de Coolify. |
| Coolify / LIVE | Deploy Actions #48732208428 SKIPPED par `false &&`; webhook natif / queue / build / conteneur / proxy non accessibles à ce Chat | **Opérateur propriétaire** : session Coolify existante, lire Deployments, webhook, file, logs, `SOURCE_COMMIT`, digest, healthcheck et proxy ; qualifier la cause avant toute livraison native unique. |
| Version / santé publique | Verify distant tentative 5 à 12:15:36 HNE (job #150156397356) : `/api/release` renvoie `7aaee93` vs `ca6b6ac1`, FAIL avant health ; URL directes non accessibles au lecteur web | Opérateur : diagnostiquer les reçus Coolify natifs ; puis depuis hôte réseau valide, répéter verify GET au SHA réel + CORS. |
| Écrans relais | Dernier instantané 0/18 écran, 1 appareil | Opérateur : rattacher l'accès au PC Windows existant ; `Find-Screens`, `Status-Screens -EvidenceJson` en lecture seule, puis preuves des 18 postes et tickets physiques. |
| Uber Eats | 0/7 OK, 7/7 `invalid_scope/eats.store` au dernier cycle | Propriétaire/fournisseur : autoriser le scope de production sur l'intégration existante ; recontrôler la synchronisation. |
| DoorDash | #342 brouillon, same-integration re-apply non soumis | Propriétaire : portail Developer existant et même intégration ; pas de nouvelle intégration ou clé. |
| Skip | JET Connect / `posLocationId` non confirmé | Propriétaire/fournisseur : valider la liaison existante et le magasin visé avant toute modification. |
| Clover | Aucune preuve récente de reçu physique au bon poste | Opérateur cuisine : prouver une commande déjà autorisée jusqu'à l'écran et au billet papier ; pas de commande de test dans cette reprise. |
| SMTP / langues / conformité | #333 OPEN/DRAFT ; SMTP-only, parcours FR/EN/ES et revue de conformité LIVE non certifiés | Terminer gates techniques + validation propriétaire avant état DONE. |
| Notes Drive | `DISABLED_BY_ADMIN`, installation `NOT_AVAILABLE` | Aucun agent ne peut écrire/synchroniser tant que l'administrateur n'a pas réactivé le connecteur. |

Détails et horodatages : [docs/FOODHUB_FINALISATION_RECHECK_20261211.md](FOODHUB_FINALISATION_RECHECK_20261211.md).

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 11:56 HNE

---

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


### Addendum 12:05 HNE
Le vérificateur officiel GET-only #48727127033, tentative 4, job #150149383324, reconfirme à 12:05:15 HNE : release `7aaee93` au lieu de `ca6b6ac1`, échec avant mesure de santé. Voir [job exact](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150149383324).

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:05 HNE


### Addendum 12:15 HNE
Verify GET-only tentative 5 / job #150156397356 : SHA public release encore `7aaee93` au lieu de `ca6b6ac1`, échec avant health. PR #353 : PostgreSQL replay PASS; verify/image en cours. Google Drive reste DISABLED_BY_ADMIN.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:15 HNE


### Addendum 12:34 HNE — CI exacte PR et preuve LIVE relues

- Main confirmé à `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`; CI #48732330218 SUCCESS. Dernière image publiée main #48687795192 SUCCESS sur le commit applicatif parent `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e` (le merge #352 est documentaire).
- PR #353 toujours OPEN / DRAFT / mergeable / non fusionnée, HEAD exact `9103153f5884306f82512fca8feaf217d61c1324`. CI exacte #48834607975 SUCCESS : verify et crash replay PostgreSQL réussis. Image PR #48834607933 SUCCESS pour build + smoke test; publication registre (login/push) SKIPPED sur le contexte PR : ce n'est pas une nouvelle image publiée en production.
- Le vérificateur public officiel GET-only #48727127033, tentative 6 / job [150168912066](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150168912066), a échoué à 17:34:23Z / 12:34:23 HNE : `/api/release` renvoie toujours `7aaee93` plutôt que `ca6b6ac1`. Le contrôle s'arrête à cet écart et ne vérifie pas `/api/health`; aucune santé HTTP fraîche n'est déduite.
- Le run de déploiement Actions sur main #48836019022 est SKIPPED par le verrou délibéré `false &&`. Le contrôleur historique ne doit pas être activé; Coolify natif reste le seul mécanisme de production documenté, mais son reçu/webhook/queue/build/conteneur/proxy privé n'est pas accessible à ce Chat.
- Google Drive est encore `DISABLED_BY_ADMIN`, `installed=false`, politique `NOT_AVAILABLE`; aucune modification ni synchronisation Drive n'a été faite ou revendiquée.

**Blocage exact / prochaine action propriétaire :** dans sa session authentifiée existante, l'opérateur ouvre la ressource Coolify FoodHub native et inspecte en lecture seule la livraison du webhook GitHub App pour `ca6b6ac1` puis `8c3a3bac`, la file/Deployment, les logs de build, `SOURCE_COMMIT` et digest du conteneur actif, le healthcheck runtime et les logs proxy. Il classe la cause (webhook absent, événement en file, build échoué, readiness rejetée, conteneur ancien ou proxy) et choisit ensuite, sous sa seule autorisation, l'action native adéquate. Après preuve du SHA effectivement livré, relancer le vérificateur GET-only depuis un hôte ayant accès au domaine; vérifier release, health, directory, login, orders anonymes 401 et CORS. Aucun déploiement, redémarrage, secret, routage, paiement, commande, achat, approbation, courriel ou partage de données personnelles depuis ce Chat.

**Autres portes** : derniers instantanés seulement (11:16 HNE, non retestés ici) : écrans 0/18; Uber Eats 7/7 `invalid_scope` / `eats.store`; DoorDash #342 DRAFT; liaison Skip/JET/`posLocationId` à confirmer; preuve physique Clover manquante; #333 SMTP seulement et parcours FR/EN/ES/compliance non certifiés. Garder PR #353 DRAFT/non fusionnée tant que diagnostic natif et preuve LIVE ne sont pas obtenus.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:34 HNE


## Addendum — 2026-12-11 12:56 HNE — CI PR exacte et tentative LIVE 7

### GitHub / build
- `main` reste `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`; CI exacte main [#48732330218](https://github.com/takatakca/foodhubca/actions/runs/48732330218) **SUCCESS**. Le dernier code applicatif parent est `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`; l'image publiée main demeure [#48687795192](https://github.com/takatakca/foodhubca/actions/runs/48687795192) **SUCCESS** sur ce SHA.
- PR #353 reste **OPEN / DRAFT / mergeable / non fusionnée**, HEAD exact `05c850810835478f22f2cae590317c247b4405c3`, base main actuelle.
- CI exacte PR [#48838318809](https://github.com/takatakca/foodhubca/actions/runs/48838318809) : jobs `verify` et `Crash replay (real Postgres)` **SUCCESS**.
- Image PR [#48838318805](https://github.com/takatakca/foodhubca/actions/runs/48838318805) : build + smoke test **SUCCESS** ; authentification registre, push et vérification d'accès anonyme **SKIPPED** dans ce contexte PR. Ce n'est pas une publication d'image de production.
- Dernier run main du contrôleur Actions « Deploy Food Hub to Coolify » [#48839913653](https://github.com/takatakca/foodhubca/actions/runs/48839913653), créé à 17:46:10Z / 12:46:10 HNE : **SKIPPED** par le verrou explicite `false &&`. Il ne prouve aucun déploiement natif Coolify.

### Preuve publique LIVE — GET-only
- Vérificateur officiel [#48727127033, tentative 7 / job #150183440437](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150183440437), terminé à 17:56:36Z / 12:56:36 HNE : **FAIL**.
- Log exact : `EXPECTED_SHA=ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`; `/api/release` retourne toujours le préfixe `7aaee93`. Le vérificateur s'arrête à ce décalage et ne mesure pas `/api/health`. Ne pas déclarer la santé ou la version LIVE actuelle certifiée.

### Relevé opérationnel tiers consigné dans #46 — fraîcheur explicitée
La relève ÉCRAN 8 [commentaire #7629645721](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7629645721) rapporte un instant DB à 17:54:55Z / 12:54:55 HNE : Uber Eats 0/7 OK, 7/7 HTTP 400 `invalid_scope/eats.store`; Clover configuré et lecture du marchand OK, mais zéro commande site, zéro commande plateforme et zéro paiement; inventaire à zéro `platform_screens`, un appareil, zéro commande sur sept jours. Ce relevé est une note d'opérateur consultée ici, pas une vérification indépendante de ce Chat; il ne prouve ni le SHA LIVE ni la santé Coolify. PR #333 reste OPEN/DRAFT; SMTP réel, ES et Loi 25 LIVE ne sont pas certifiés.

### Drive / blocage opérateur
Google Drive a été re-recherché et reste `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucune lecture/écriture/synchronisation Drive n'a été possible ou revendiquée.

Le blocage LIVE demeure l'absence d'accès à la ressource native Coolify et à ses événements privés. L'opérateur propriétaire, dans sa session Coolify existante et autorisée, doit inspecter en lecture seule : livraison du webhook GitHub App pour `ca6b6ac1` puis `8c3a3bac`, Deployments/file, journaux de build, `SOURCE_COMMIT` et digest du conteneur actif, healthcheck runtime et logs proxy. Il classe ensuite la cause (webhook absent, événement en file, build échoué, readiness rejetée, ancien conteneur ou proxy) et décide, sous son autorisation, d'une action via le seul mécanisme natif existant. Après preuve du SHA réellement servi, exécuter le vérificateur GET-only depuis un hôte réseau valide et vérifier release, health, directory, login, commandes anonymes 401 et CORS. Ne pas activer le contrôleur Actions historique ni déployer/redémarrer depuis Chat.

Aucun courriel, achat, paiement, commande réelle, modification de production, secret/credential, routage, approbation ou partage de données personnelles n'a été effectué. Garder PR #353 DRAFT et non fusionnée tant que le diagnostic opérateur et la preuve LIVE ne sont pas acquis.

— signé GPT-6 @ Chat Think Longer · 2026-12-11 12:56 HNE

## Addendum — 2026-12-11 13:20 HNE — tête PR verte, tentative LIVE 8

### État GitHub exact
- `main` demeure `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`; CI exacte main [#48732330218](https://github.com/takatakca/foodhubca/actions/runs/48732330218) SUCCESS. Dernière image publiée main [#48687795192](https://github.com/takatakca/foodhubca/actions/runs/48687795192) SUCCESS sur le code applicatif `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`.
- PR #353 demeure OPEN / DRAFT / mergeable / non fusionnée, HEAD `d9ed0032db839db32d8bdf376d6075b82f448bee` sur main courant.
- CI exacte de la tête [#48842240225](https://github.com/takatakca/foodhubca/actions/runs/48842240225) SUCCESS : verify et Crash replay (real Postgres) SUCCESS.
- Image de cette tête [#48842240169](https://github.com/takatakca/foodhubca/actions/runs/48842240169) SUCCESS pour Build + smoke test; login/push registre et vérification d'accès anonyme SKIPPED pour le contexte pull_request. Ce n'est pas un push d'image de production.
- Dernier workflow main « Deploy Food Hub to Coolify » [#48843705059](https://github.com/takatakca/foodhubca/actions/runs/48843705059) terminé SKIPPED à 18:06:52Z / 13:06:52 HNE par le garde historique `false &&`; aucun reçu de déploiement Coolify natif n'est établi.

### Vérification publique LIVE GET-only — tentative 8
- Vérificateur officiel [#48727127033, tentative 8 / job #150199051602](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150199051602), terminé à 18:20:34Z / 13:20:34 HNE : FAIL.
- Log exact : `EXPECTED_SHA=ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`; `/api/release` retourne encore `7aaee93`. Le script arrête à cette différence; cet essai ne fournit aucun résultat `/api/health` et ne certifie pas la santé HTTP.

### Drive
Requête Plugin Management refaite à 13:20 HNE : Google Drive reste `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucun accès ni changement ni synchronisation Drive possible ou affirmé.

### Blocage opérateur et action exacte
Le seul blocage prioritaire côté livraison est l'absence de visibilité sur le Coolify natif privé depuis ce Chat. L'opérateur propriétaire doit ouvrir la ressource FoodHub Coolify existante dans sa session déjà authentifiée et inspecter sans mutation : événements de livraison du GitHub App webhook pour `ca6b6ac1` et `8c3a3bac`; Deployments/event queue; logs de build; `SOURCE_COMMIT` et digest/image du conteneur actif; healthcheck runtime; logs reverse-proxy. Classer explicitement la cause (webhook absent, file bloquée, build échoué, readiness rejetée, ancien conteneur actif, ou proxy). Seulement après diagnostic, l'opérateur décide sous son autorisation d'utiliser une fois le mécanisme natif existant; ne pas activer le workflow Actions parallèle et ne pas redémarrer/déployer depuis Chat. Ensuite vérifier GET-only depuis un hôte réseau valide : SHA release attendu, health 200 stable, directory, login, commandes anonymes 401 et CORS.

### Autres gates observées dans la relève opérateur
Le commentaire #46 [7630344324](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7630344324) reflète un ancien relevé (11:47 HNE) et ne remplace pas les contrôles ci-dessus. L'instantané opérateur plus proche rapporté dans #46 [7629645721](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7629645721), horodaté DB 12:54 HNE, indiquait Uber Eats 0/7 OK, 7/7 `invalid_scope/eats.store`, Clover sans commande ni paiement, zéro écran plateforme et un seul appareil. Il s'agit de données rapportées relues dans GitHub, non d'une revalidation indépendante au présent tour; elles ne prouvent ni le SHA public ni la santé de l'API. PR #333 demeure OPEN/DRAFT; SMTP réel, ES et Loi 25 LIVE non certifiés.

Aucune commande réelle, écriture de production, redémarrage, modification de secret/credential/routage, approbation, achat, paiement, courriel ou partage de données personnelles n'a été effectué. PR #353 reste DRAFT/non fusionnée; ne pas déclarer le projet à 100 % avant la preuve LIVE et la clôture des gates propriétaire/fournisseurs/terrain/conformité.

— signé GPT-6 @ Chat Think Longer · 2026-12-11 13:20 HNE