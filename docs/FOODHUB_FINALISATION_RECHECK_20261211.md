# FoodHub multicanal — relève de finalisation et preuve LIVE

**État au 2026-12-11 11:56 HNE : NON FINALISÉ à 100 %.** Cette note sépare les faits GitHub, la dernière preuve publique disponible et les interventions externes encore nécessaires. Aucun déploiement, redémarrage, changement de secret, de compte, de routage ou d'état marchand n'a été effectué pendant cette reprise.

## 1. Source, PR et CI

- Dépôt : `takatakca/foodhubca`; branche `main` : **`8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`**.
- PR [#352](https://github.com/takatakca/foodhubca/pull/352) est fusionnée et documentaire seulement : ajout de `docs/INSTRUCTIONS-MATT.md`. Son parent applicatif reste **`ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`**. Aucun code d'exécution n'a changé dans #352.
- CI exacte de la tête `8c3a3bac` : [run #48732330218](https://github.com/takatakca/foodhubca/actions/runs/48732330218), **SUCCESS**. Les jobs `verify` et `Crash replay (real Postgres)` ont réussi. Les étapes audit, typecheck, lint, tests, build, axe/accessibilité, `verify:foodhub`, garde tablette PostgreSQL et replay de concurrence/reprise ont réussi.
- Dernière image publiée par un push sur `main` : [run #48687795192](https://github.com/takatakca/foodhubca/actions/runs/48687795192), **SUCCESS** au code applicatif `ca6b6ac1`. C'est cohérent : `image.yml` ignore les changements exclusivement `docs/**` / Markdown. Le build d'image de PR #352 [#48731072665](https://github.com/takatakca/foodhubca/actions/runs/48731072665) était un build de pull request, pas une publication main.
- Le contrôleur Actions historique [#48732208428](https://github.com/takatakca/foodhubca/actions/runs/48732208428) est **SKIPPED** : le job contient explicitement `false &&`. `.github/workflows/coolify-deploy.yml` le décrit comme contrôleur historique désactivé parce que l'application GitHub native de Coolify est l'unique auteur de production. **Ne pas supprimer ce verrou ni lancer un second contrôleur en parallèle.**
- Le vérificateur programmé [#48812040825](https://github.com/takatakca/foodhubca/actions/runs/48812040825) est **SKIPPED** parce que l'opt-in `FOODHUB_PRODUCTION_VERIFY_ENABLED` n'est pas actif. La relance manuelle du vérificateur distant [#48727127033](https://github.com/takatakca/foodhubca/actions/runs/48727127033), tentative 3 / job `150115336898`, a échoué à 11:14:23 HNE : cible applicative attendue `ca6b6ac1...`, réponse `/api/release` = `7aaee93...`. Le script s'est arrêté sur le SHA différent avant de mesurer /api/health.
- PR documentaire #350 reste ouverte et brouillon, mais sa branche est maintenant divergente de main (13 commits ahead / 6 behind, merge-base `5c188156`). **Ne pas la fusionner telle quelle** ; cette relève part d'une branche fraîche basée sur le main actuel.

## 2. Dernière preuve publique disponible

La dernière lecture publique répétée consignée dans #46 / #105 a été faite le **11 décembre 2026, entre 11:15 et 11:16 HNE** (GET anonymes, sans mutation) :

| Route | Résultat observé |
| --- | --- |
| `GET /api/release` | HTTP 200 à trois reprises ; SHA complet `7aaee938f88cbe80bec84d81681bc35288ff971f` à chaque réponse |
| `GET /api/health` | HTTP 200 à trois reprises ; `ok=true`, `status=ok`, 7/7 contrôles |
| `GET /api/public/directory` | HTTP 200 ; version 1, source live, 17 marques, 2 cuisines, 13 catégories |
| `GET /login` | HTTP 200 |
| `GET /api/foodhub/orders` sans session | HTTP 401 attendu |
| CORS avec `Origin: https://on2go.ca` | **NON VÉRIFIÉ** : l'outil de mesure ne permettait pas d'ajouter cet en-tête |

**Interprétation exacte :** à cette mesure, le site répondait et ses contrôles de santé publics étaient verts, mais le runtime servait encore `7aaee938`, antérieur au dernier code applicatif de main (`ca6b6ac1`). Ce n'est donc pas une preuve de livraison du code courant. La santé publique 7/7 n'inclut pas les autorisations fournisseurs Uber ni les preuves physiques des cuisines.

Cette session n'a pas obtenu une nouvelle lecture HTTP indépendante : le lecteur web refuse les URL publiques de FoodHub et le navigateur connecté n'expose aucun onglet FoodHub/Coolify authentifié. Cela constitue une limite d'accès à la mesure, **pas une preuve de panne ou de rétablissement actuel**. La dernière observation 11:15–11:16 est historique, et aucun nouvel état public ne doit être extrapolé au-delà.

Références de coordination : [#46 — relevé 11:20 HNE](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7627040425), [#105 — état et relève](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7627042210).

## 3. Blocage opérateur exact : Coolify natif

Le dépôt indique que l'application native GitHub App de Coolify est le seul mécanisme de production. La session Chat ne voit ni son événement webhook, ni sa file, ni le build Contabo, ni les journaux du conteneur/proxy. Un GET anonyme antérieur sur la ressource aboutissait à l'écran de connexion ; aucune session n'a été modifiée.

**Prochaine action propriétaire/opérateur, dans la session Coolify déjà autorisée et authentifiée (Windows B / ÉCRAN 10) :**

1. Ouvrir en lecture seule la ressource FoodHub existante et inspecter `Deployments`, l'événement GitHub App après les commits `ca6b6ac1` / `8c3a3bac`, la file et les résultats de build.
2. Lire sans exposer de secrets le commit `SOURCE_COMMIT`, le digest/image et l'identité du conteneur actif, le résultat du healthcheck configuré (`node /app/scripts/check-runtime.mjs`) et les journaux du proxy.
3. Classer la cause avec preuve : webhook absent, job en attente, build échoué, readiness rejetée, ancien conteneur conservé ou problème proxy. La documentation historique du dépôt n'est pas une preuve de réglage actuel.
4. Après diagnostic, laisser l'opérateur propriétaire utiliser **le seul chemin natif existant** s'il faut terminer la livraison ; ne pas activer `coolify-deploy.yml` (le `false &&` est volontaire) et ne pas lancer de second déploiement concurrent.
5. Depuis un hôte ayant un accès réseau, lancer le vérificateur officiel en lecture seule contre le SHA d'application réellement construit. Réconcilier le marqueur `SOURCE_COMMIT` avec le commit de code `ca6b6ac1` et le commit documentaire `8c3a3bac` avant de fixer la cible. Exiger plusieurs lectures stables de release, health 200, annuaire 200 + CORS, login 200 et commandes anonymes 401. Consigner chaque heure, SHA et résultat.

## 4. Garde fonctionnelle et multicanale

Dernière photographie opérationnelle documentée à 11:16 HNE (11 décembre), en lecture seule :

- **Écrans / relais :** base = 0 enregistrement d'écran sur 18 attendus, 1 appareil. Aucun résultat physique ne certifie 18/18 sessions. L'opérateur doit joindre le PC relais Windows existant, inventorier les sessions en lecture seule (`Find-Screens`, puis `Status-Screens -EvidenceJson`) et fournir les preuves par écran. Ne pas recréer de profils ou sessions et ne pas activer la capture sans la procédure propriétaire.
- **Uber Eats :** 7 liaisons, 0/7 OK ; 7/7 en `invalid_scope` avec mention du droit `eats.store`. Action propriétaire/fournisseur : autoriser le scope de production sur l'intégration OAuth existante, puis recontrôler la synchronisation. Ne pas remplacer l'application ni partager de secret.
- **DoorDash :** PR [#342](https://github.com/takatakca/foodhubca/pull/342) est un handoff en brouillon. La réapplication doit se faire par le propriétaire dans le compte Developer existant, pour la même intégration ; elle n'a pas été soumise ni approuvée ici. Ne pas créer une seconde intégration ou de nouvelles clés.
- **Skip :** JET Connect et le rattachement `posLocationId` ne sont pas confirmés. Le propriétaire/fournisseur doit valider le rattachement de l'établissement et la liaison existante avant tout changement de routage.
- **Clover / cuisine :** la configuration ou une connexion API ne prouve pas un cycle réel. Aucun reçu physique récent n'établit qu'une commande autorisée a été imprimée au bon poste/cuisine. Ne pas créer de commande de test ni de paiement dans cette reprise.
- **SMTP / langues / conformité :** PR [#333](https://github.com/takatakca/foodhubca/pull/333) reste OPEN/DRAFT. SMTP-only, les parcours FR/EN/ES complets et la validation de conformité en production ne sont pas certifiés. Ne pas marquer cette porte DONE avant preuves sur le service effectivement livré.
- Les PR #341, #345 et #348 restent des brouillons avec leurs propres éléments de relève/confirmation propriétaire ; ne pas les fusionner par simple proximité avec cette finalisation.

## 5. Google Drive

Recherche du connecteur effectuée pendant cette reprise : **Google Drive = `DISABLED_BY_ADMIN`**, `installed=false`, `installation_policy=NOT_AVAILABLE`. La recherche de fichiers dans la bibliothèque n'a pas fourni de copie exploitable. Aucun accès Drive, aucune écriture et aucune synchronisation n'ont été possibles ; **cette note n'est pas synchronisée dans Drive**. Le statut ne peut pas être corrigé depuis cette session.

## 6. Actions réellement faites pendant cette reprise

- Relecture GitHub de `main`, PRs, runs exact-head, historique de déploiement Actions, workflow et journaux de jobs.
- Relecture des notes de continuité et commentaires #46 / #105 / #155.
- Vérification du statut administrateur Google Drive.
- Publication d'une mise à jour de coordination #105 et création de cette branche documentaire fraîche.
- Aucune modification du code applicatif, base, compte, secret, fournisseur, commande, paiement, routage, ressource Coolify ou session navigateur ; aucun reset, achat, courriel ou approbation.

## 7. Critère de clôture 100 %

FoodHub ne pourra être déclaré finalisé qu'après : (a) une preuve de publication native du dernier code applicatif et de son SHA/digest exact ; (b) plusieurs contrôles publics stables et CORS vérifié ; (c) 18/18 écrans prouvés sur le relais existant ; (d) autorisations et synchronisations fournisseurs vérifiées ; (e) preuve physique de réception/impression Clover au bon poste ; (f) SMTP-only, FR/EN/ES et les portes juridiques explicitement validés. À l'heure de cette note, ces conditions ne sont pas remplies.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 11:56 HNE


## Addendum — 2026-12-11 12:05 HNE — nouveau contrôle public distant

Après la relève initiale, le job de vérification strictement GET du workflow [#48727127033](https://github.com/takatakca/foodhubca/actions/runs/48727127033), tentative **4**, a été relancé en lecture seule. Job exact : [150149383324](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150149383324), démarré à 17:05:00Z et terminé à 17:05:17Z (12:05:17 HNE), **FAIL**.

Le job a seulement effectué checkout de la révision cible, configuration Node et lancement du script `scripts/verify-live.mjs --url https://foodhub.on2go.ca/ --sha ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`. À 17:05:15.629Z, réponse exacte : `FAIL Food Hub live verification: /api/release is on a different SHA: 7aaee93`. Le script s'arrête à cette première divergence et ne lance pas le contrôle `/api/health`.

**Conclusion fraîche :** à 12:05 HNE, la route release publique servait toujours l'ancienne révision `7aaee938...`, pas le code applicatif actuel `ca6b6ac1...`. Cela ne prouve ni un HTTP 503, ni un état de santé actuel; health non mesuré par ce job. Le précédent instantané HTTP 200 / santé 7/7 de 11:15–11:16 reste historique.

Action propriétaire inchangée : inspecter les reçus natifs Coolify (webhook, queue, build, conteneur/SOURCE_COMMIT/digest, healthcheck, proxy) depuis la session opérateur existante; qualifier la cause avant toute action de production. Ne pas activer le contrôleur Actions parallèle.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:05 HNE


## Addendum — 2026-12-11 12:15 HNE — tentative 5, vérificateur officiel GET-only

Le job du vérificateur public existant [#48727127033, tentative 5](https://github.com/takatakca/foodhubca/actions/runs/48727127033), job exact [150156397356](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150156397356), a terminé à 17:15:38Z / 12:15:38 HNE avec **FAIL**. Le journal donne `EXPECTED_SHA=ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e` et à 17:15:36.748Z : `FAIL Food Hub live verification: /api/release is on a different SHA: 7aaee93`. Les étapes du job sont checkout, configuration Node et « Verify deployed public revision and endpoints » ; cette dernière s'arrête au premier écart. Aucun GET health n'est effectué après le mismatch. Cinq tentatives du même vérificateur confirment maintenant le même SHA de release obsolète ; aucune ne prouve la santé HTTP actuelle.

Contrôle web indépendant de cette session : les ouvertures directes des quatre URL `/api/release`, `/api/health`, `/api/public/directory`, `/login` sont toutes déclarées « not accessible via this tool ». Elles ne fournissent aucun statut HTTP et ne contredisent ni ne remplacent les observations précédentes.

**CI PR #353** sur la tête `a28451f876486d7f55fc703e14d9412530c23272` : `Crash replay (real Postgres)` = **SUCCESS** ; jobs `verify` et `image` sont encore **IN_PROGRESS** au contrôle 12:15 HNE. Runs exacts [CI #48832593981](https://github.com/takatakca/foodhubca/actions/runs/48832593981) et [image #48832594020](https://github.com/takatakca/foodhubca/actions/runs/48832594020). Les exécutions intermédiaires de têtes remplacées ont été annulées; ne pas les compter comme des échecs de la tête finale.

Main reste `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`, CI exacte #48732330218 SUCCESS et image publiée #48687795192 SUCCESS sur le parent de code `ca6b6ac1`. Les événements #48832009480, #48832039733, #48832176085, #48832605803 et #48832620886 du contrôleur historique de déploiement sont tous **SKIPPED**, conformément à son verrou `false &&`; aucun nouveau reçu de déploiement natif Coolify n'est disponible ici.

Google Drive a été recherché de nouveau : `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucune synchronisation possible ou revendiquée.

Action exacte prioritaire : opérateur propriétaire, depuis sa session existante et autorisée Coolify, lire les événements webhook GitHub App, Deployments/queue, logs de build, `SOURCE_COMMIT`/digest du conteneur, healthcheck et proxy afin d'identifier pourquoi le code `ca6b6ac1` n'est pas servi. Puis lancer les vérifications GET depuis un hôte réseau valide ; ne pas créer de contrôleur ni déploiement parallèle.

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