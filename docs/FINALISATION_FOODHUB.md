# Finalisation Food Hub : audit du 2026-12-01

Audit seulement : aucun code modifié, aucune PR fusionnée, aucune migration ni aucun secret touché.
Les PR nº 277 et nº 278 attendent la décision du propriétaire et n'ont pas été touchées.
Données relevées le 2026-12-01 entre 22 h 45 et 23 h 00 UTC (17 h 45 à 18 h 00 à Montréal).

## 0. État courant : revue des 30 PR du 2026-12-04, de 05 h 04 à 06 h 15 UTC. Elle remplace toutes les sections plus bas.

Lecture seule, méthode `docs/taktak-skills/verification_deploiement.md`. Aucune fusion, migration ou action sur un
secret ou sur la bascule. **#277 et #278 restent ouvertes et interdites à la fusion sans Matt.**

### État vérifié
- **Tête de `main`** : `83a0a747cbee13b7fac12188784d0422d9f94f33` (2026-12-04 à 04 h 19 UTC, fusion #319).
- **Fusions depuis la revue du 2026-12-03**, toutes par le propriétaire :
  - #315 (succursales du gérant), le 12-03 à 08 h 22 UTC ;
  - #318 (lot marchand : #293, #295, #306, #307, #312 et #314), le 12-04 à 02 h 35 UTC ;
  - #317 et #319 (commande Clover après paiement tardif), le 12-04 à 04 h 20 UTC.
- **Révision servie** : `/api/release` a renvoyé `83a0a747…` trois fois, à 20 s d'intervalle (05 h 04 à 05 h 05 UTC).
  `/api/health` est `ok` sur database, sync, watchtower, recovery, inbox, clover et console. Le site n'envoie pas
  d'en-tête `X-Takatak-Release` : c'est `/api/release` qui fait foi.
- **Actions sur `83a0a747`** : Food Hub CI réussie (deux fois) et Food Hub image réussie. Le déploiement Coolify a été
  ignoré dans Actions, donc la publication est manuelle (propriétaire). La production sert exactement la tête de `main`.
- **Contenu servi** (05 h 05 UTC) : les 13 URL du sitemap répondent 200 (50 à 118 ko), de même que
  `/hub/inscription`, `/en/hub/signup` et `/login`. Les deux pages d'inscription sont toujours absentes du sitemap.
- **La PR nº 160 est servie : oui.** `39871ee9` est un ancêtre de `83a0a747`, qui a 149 commits de plus.
- **30 PR ouvertes** : nº 277 à 316. Les PR 279, 293, 295, 306, 307, 309, 312, 313, 314, 315, 317, 318 et 319 sont toutes
  fusionnées (vérifié une par une). #316 est la seule nouvelle depuis le 12-03.

### Ce que la revue a établi
- **CI** : verte sur les 30 têtes. **Mais chaque tête a 81 à 89 commits de retard sur `main`.** Ce vert date donc
  d'avant le lot #318. Après remise à niveau, il faut relancer la CI de chaque PR : on ne peut pas réutiliser ce vert.
- **État GitHub** : 28 PR sont `dirty` et 2 sont `clean` (#285, qui est un brouillon, et #278, réservée au propriétaire).
  Aucune PR que l'agent a le droit de fusionner n'est donc fusionnable telle quelle.
- **Conflits avec `main`** :
  - 19 PR ont des conflits de code ;
  - 9 n'ont de conflits que dans les journaux `WORKLOG.md` et `docs/AGENT_HANDOFF.md` ;
  - 2 n'ont aucun conflit.
  Le lot #318 a fait passer en conflit de code #308, #304 et #303 (`repo.ts`, `engine.ts`, `ci.yml`), ainsi que la
  pile 288 à 291 et plusieurs brouillons (`platform-mock.mjs`, `clover-website-orders.test.ts`, `a11y-check.mjs`).
- **Conflits de code entre PR** : 29 paires, journaux exclus (63 le 12-03). #296 en concentre 11 (`a11y-check.mjs`)
  et #310 en concentre 7.
- **Aucune revue de code n'a eu lieu.** Les revues claude[bot] ont été ignorées faute de crédit sur 11 PR, dont la
  nouvelle #316 (le 12-03 à 10 h 31 UTC). Il n'y a ni revue humaine, ni Copilot, ni fil de revue.
- **Pile** : #288 ⊂ #289 ⊂ #290 ⊂ #291, inchangée.
- **Aucune PR n'est déjà dans `main`** : `git cherry` ne trouve aucun commit déjà présent sur les 30 PR.
- **Migrations** : seule #310 en ajoute une. Elle ajoute `public.fh_apply_skip_lifecycle` (173 lignes dans chacun des
  deux fichiers SQL, voir B7). #316 ne touche à aucun SQL. Les deux scripts SQL de #286 sont en lecture seule.
- **#316** (Uber : lier la commande à la cuisine et à la caisse Clover vérifiées à la réception) n'est pas un
  brouillon. Sa CI est verte et elle compte 12 fichiers. Elle entre en conflit de code avec `main` dans `inbox.ts`,
  `pipeline.ts`, `clover.ts` et la route inbox, et avec #284, #296, #303 et #310.
- **Branche d'assemblage** `test/merchant-tablet-readiness-20261130` @ `8a679c9c` : elle n'est pas dans `main`. Le
  propriétaire a fusionné par le lot #318 à la place.

### Les 30 PR
| PR | Titre | Avec `main` 83a0a747 | Retard sur `main` | Verdict | En conflit de code avec | Remarques |
|---|---|---|---|---|---|---|
| 316 | Bind Uber orders to the kitchen and Clover register verified at receipt | code (`route.ts`, `inbox.ts`, `pipeline.ts`, `clover.ts`) | 81 | À reconcilier (code) | 284, 296, 303, 310 |  |
| 311 | Make the RC10 invalid-session fixture deterministic | journaux seulement | 89 | **Prête après remise à niveau (journaux)** | aucun |  |
| 310 | Distinguer la relève Skip de la réception sur la tablette | code (`page.tsx`, `orders-view.tsx`, `order-card.tsx`, `order-drawer.tsx`, `inbox.ts`, `pipeline.ts`, `repo.ts`, `types.ts`, `webhook-utils.ts`, `foodhub-crash-e2e.mjs`) | 83 | **Bloquée (B7)** : fonction SQL ; conflit de code avec `main` | 282, 284, 296, 303, 304, 308, 316 | fichiers sensibles : `INSTALL_ALL.sql`, `foodhub.sql` (fonction SQL) |
| 308 | Preserve kitchen assignments in team settings | code (`repo.ts`) | 89 | À reconcilier (code) | 310 |  |
| 305 | Refonte du parcours marchand ON2GO Hub, de la vitrine au service | journaux seulement | 81 | **Prête après remise à niveau (journaux)** | 292, 296 |  |
| 304 | Rapprocher les versements avec la commande du bon magasin | code (`ci.yml`, `engine.ts`, `repo.ts`) | 81 | À reconcilier (code) | 282, 296, 303, 310 | fichiers sensibles : `ci.yml` |
| 303 | Attendre le premier signal des tablettes de cuisine | code (`hours.ts`, `repo.ts`, `downtime-guard.ts`, `engine.ts`, `downtime-guard.test.ts`) | 83 | À reconcilier (code) | 277, 292, 296, 299, 304, 310, 316 |  |
| 302 | Reprendre la page de cuisine Android après une erreur HTTP temporaire | journaux seulement | 81 | Brouillon (journaux) | 296 |  |
| 301 | Distinguer les demandes de pause et de réouverture Skip du statut observé | code (`availability-view.tsx`, `route.ts`, `ops.ts`, `repo.ts`, `downtime-guard.ts`, `history.ts`) | 89 | Brouillon, conflit de code avec `main` | 278, 292 |  |
| 300 | Distinguer les résultats de publication des horaires | journaux seulement | 89 | Brouillon (journaux) | aucun |  |
| 299 | Rendre lisible l’état du relais pour chaque écran | code (`page.tsx`, `a11y-check.mjs`) | 89 | Brouillon, conflit de code avec `main` | 297, 303 |  |
| 298 | Reprendre un billet Android après un accusé illisible | journaux seulement | 83 | **Prête après remise à niveau (journaux)** | 287, 296 |  |
| 297 | Ouvrir le billet de la bonne commande dans ON2GO Hub Desktop | code (`a11y-check.mjs`) | 89 | Brouillon, conflit de code avec `main` | 299 | fichiers sensibles : `desktop.yml` |
| 296 | Annoncer les chiffres du code de connexion dans la langue choisie | code (`a11y-check.mjs`) | 89 | Brouillon, conflit de code avec `main` | 277, 286, 287, 292, 298, 302, 303, 304, 305, 310, 316 |  |
| 294 | Rapprocher les écrans du PC relais avec les tablettes observées | code (`Status-Screens.ps1`, `screens-relay-windows.test.ts`) | 89 | Brouillon, conflit de code avec `main` | aucun | fichiers sensibles : `windows-relay.yml`, `deploy/screens/…` |
| 292 | Distinguer les statuts marchands et tablettes non vérifiés | journaux seulement | 83 | Brouillon (journaux) | 296, 301, 303, 305 |  |
| 291 | Borner le délai complet de lecture du miroir web Clover | code (`platform-mock.mjs`, `clover-website-orders.test.ts`) | 89 | Brouillon, conflit de code avec `main` | aucun | pile : contient 288, 289, 290 |
| 290 | Reprendre les notifications Clover après une lecture de catalogue manquée | code (`platform-mock.mjs`, `clover-website-orders.test.ts`) | 89 | Brouillon, conflit de code avec `main` | aucun | pile : contenue dans 291 |
| 289 | Reprendre la lecture des commandes web Clover après une page pleine | code (`platform-mock.mjs`, `clover-website-orders.test.ts`) | 89 | Brouillon, conflit de code avec `main` | aucun | pile : contenue dans 290, 291 |
| 288 | Préserver les commandes web après une lecture Clover incomplète | code (`clover-website-orders.test.ts`) | 89 | Brouillon, conflit de code avec `main` | aucun | pile : contenue dans 289, 290, 291 |
| 287 | Relire la commande avant de confirmer un ticket Android | journaux seulement | 81 | **Prête après remise à niveau (journaux)** | 296, 298 |  |
| 286 | Documenter le parcours de publication Coolify natif | journaux seulement | 83 | Brouillon (journaux) | 296 | fichiers sensibles : `ci.yml`, 2 scripts SQL en lecture seule |
| 285 | Distinguer la demande d’étiquettes Clover du ticket en cuisine | propre | 89 | Brouillon (propre) | aucun |  |
| 284 | Protéger le résultat d’une reprise de webhook | code (`route.ts`, `inbox.ts`, `repo.ts`) | 89 | Brouillon, conflit de code avec `main` | 310, 316 |  |
| 283 | Distinguer la demande Clover du ticket dans deux parcours | code (`screen-entry.ts`) | 89 | Brouillon, conflit de code avec `main` | aucun |  |
| 282 | Sélectionner les relances Clover dues avant la limite | code (`repo.ts`) | 89 | Brouillon, conflit de code avec `main` | 304, 310 |  |
| 281 | Stabiliser les scénarios Food Hub au changement de jour | code (`platform-mock.mjs`) | 89 | Brouillon, conflit de code avec `main` | aucun |  |
| 280 | Make platform routing readable on narrow screens | code (`page.tsx`, `a11y-check.mjs`) | 89 | Brouillon, conflit de code avec `main` | aucun |  |
| 278 | Accept JET store status notices and retain the latest state | propre | 89 | **Propriétaire : interdite sans Matt** | 301 |  |
| 277 | Retry the first screen call after a lost database acknowledgement | journaux seulement | 83 | **Propriétaire : interdite sans Matt** | 296, 303 |  |

Brouillons (19) : 280 à 302, sauf 287, 293, 295 et 298. Les PR ouvertes à la revue (11) sont 277, 278, 287, 298, 303,
304, 305, 308, 310, 311 et 316.

### Ce qui bloque
- **B7, #310** : la PR ajoute `public.fh_apply_skip_lifecycle` à `supabase/INSTALL_ALL.sql` et `supabase/foodhub.sql`.
  Le code l'appelle (`db.rpc`), et ce SQL doit être installé **avant** de publier. Comme la bascule de Supabase vers
  PostgreSQL Coolify n'est pas terminée, le propriétaire doit choisir la base cible. La PR est aussi en conflit de code
  avec `main` dans 10 fichiers.
- **#277 et #278** : la décision revient à Matt. #278 est la seule PR ouverte à la revue qui soit `clean` ; elle entre
  en conflit avec #301. #277 entre en conflit avec #296 et #303.
- **Aucune revue de code** sur les 30 PR.
- **CI périmée** : les verts ont été obtenus sur des têtes antérieures au lot #318. Il faut relancer chaque CI après
  remise à niveau.
- **19 brouillons**, dont 14 en conflit de code avec `main`.

### Ordre de fusion proposé (une fois levés les blocages qui les concernent)
1. **Prêtes après remise à niveau des journaux** : 311, 287, 298, 305. Fusionner 287 avant 298 : elles partagent un
   conflit de code.
2. **À reconcilier sur `main`, puis CI verte** : 308, 304, 316, 303. Elles touchent toutes `repo.ts` ou `inbox.ts`.
   Après chaque fusion, reconcilier la suivante.
3. **Brouillons, après revue** : pile 288 → 291, puis 280 à 286, 292, 294, 297, 299 à 302. Reconcilier 296 sur `main`
   en dernier, puisque `a11y-check.mjs` est en conflit avec 11 PR.
4. **#310** après installation de la fonction sur la base choisie par le propriétaire.
5. **#277 et #278** seulement sur décision de Matt.

### Gestes du propriétaire (liste courte)
1. #310 : dire sur quelle base installer `fh_apply_skip_lifecycle` (Supabase ou PostgreSQL Coolify), et quand.
2. #277 et #278 : fusionner, garder ou fermer.
3. Revue : activer Copilot sur les 4 PR prêtes et les 4 PR à reconcilier, ou désigner un relecteur. Rétablir le crédit
   de claude[bot] si ces revues sont voulues.
4. Brouillons : dire lesquels des 19 restent vivants (14 sont en conflit de code avec `main`).
5. Sitemap : décider s'il faut y ajouter `/hub/inscription` et `/en/hub/signup`.

## Historique : revue des 35 PR du 2026-12-03 à 08 h 15 UTC (dépassée par la section 0)

Lecture seule, méthode `docs/taktak-skills/verification_deploiement.md`. Aucune fusion, migration ou action sur un
secret ou sur la bascule. **#277 et #278 sont ouvertes et interdites à la fusion sans Matt.**

### État vérifié
- **Tête de `main`** : `5d2ff67f766706598a4cbdd6def443952b1a0e86`, inchangée depuis le 2026-12-01 à 23 h 46 UTC.
- **Révision servie** : `/api/release` a renvoyé `5d2ff67f…` à chaque relevé (07 h 54 et 07 h 59 UTC, deux fois
  chacun). `/api/health` répond 200. Le site n'envoie pas d'en-tête `X-Takatak-Release`.
- **Contenu servi** (relevé du 2026-12-02 à 04 h 10 UTC, même révision) : les 13 URL du sitemap répondent 200, de même
  que `/hub/inscription` et `/en/hub/signup` (#275), qui sont absentes du sitemap.
- **La PR nº 160 est servie : oui.** `39871ee9` est un ancêtre de `5d2ff67`, qui a 66 commits de plus.
- **35 PR ouvertes** : nº 277 à 314, sauf 279, 309 et 313 (fusionnées).

### Ce que la revue a établi
- **CI** : verte sur 34 têtes. Sur #303 (nouvelle tête `fcce23c`), `verify` et `image` étaient en cours. Le job
  `verify` exécute `npm audit`, typecheck, lint, tests, build, `verify:a11y` et `verify:foodhub`, soit les contrôles
  de `CLAUDE.md` §3. `Crash replay` rejoue des pannes sur un vrai PostgreSQL.
- **Aucune revue de code n'a eu lieu.** Les revues claude[bot] ont toutes été ignorées faute de crédit (13 PR). Il n'y
  a ni revue humaine, ni Copilot, ni fil de revue ouvert. L'ordre 6 de `CLAUDE.md` permet d'activer Copilot.
- **Pile de PR** : #288 ⊂ #289 ⊂ #290 ⊂ #291 (lectures web Clover). Chacune contient la précédente. Fusionner #291
  apporte les quatre. Il faut soit les fusionner dans l'ordre 288 → 291, soit ne garder que #291.
- **Aucune PR n'est déjà dans `main`** : toutes ont au moins un commit absent de `main` (`git cherry`).
- **Migrations** : seule #310 en ajoute une (fonction `public.fh_apply_skip_lifecycle`, voir B7). Les scripts SQL de
  #286 sont en lecture seule.
- **Conflits de code entre PR** : 63 paires, journaux exclus. Elles se concentrent dans `lib/foodhub/repo.ts` et
  `scripts/a11y-check.mjs`.
- **Assemblage** `test/merchant-tablet-readiness-20261130` @ `eddebde` : il contient `main` et 18 têtes. `Crash replay`
  y est vert, mais `verify` était **encore en cours** à 07 h 59 UTC : non vérifié.

### Les 35 PR

| PR | Titre | Avec `main` 5d2ff67 | CI | Verdict | En conflit de code avec | Remarques |
|---|---|---|---|---|---|---|
| 314 | Conserver la cuisine et la caisse de la première réception DoorDash | propre | verte | **Prête seule** | 284, 296, 303, 304, 306, 307, 310 |  |
| 312 | Exiger la marque et la cuisine avant d’ajouter un magasin | propre | verte | **Prête seule** | 280, 282, 296, 301, 304, 306, 308, 310 |  |
| 311 | Make the RC10 invalid-session fixture deterministic | journaux seulement | verte | À remettre à niveau (journaux) | aucun |  |
| 310 | Distinguer la relève Skip de la réception sur la tablette | propre | verte | **Bloquée (B7)** : fonction SQL à installer avant publication | 282, 284, 295, 296, 303, 304, 306, 308, 312, 314 | fichiers sensibles : `INSTALL_ALL.sql`, `foodhub.sql` |
| 308 | Preserve kitchen assignments in team settings | journaux seulement | verte | À remettre à niveau (journaux) | 310, 312 |  |
| 307 | Afficher la relève par cuisine et corriger les alertes de réception de commandes | propre | verte | **Prête seule** | 296, 303, 304, 306, 314 |  |
| 306 | Retrouver le relais existant et préserver la connexion des tablettes Android | propre | verte | **Prête seule** | 280, 282, 283, 294, 296, 297, 299, 303, 304, 307, 310, 312, 314 | fichiers sensibles : `Dockerfile`, `Dockerfile.android`, `ci.yml`, `docker-compose.yml`, `windows-relay-locator.yml`, `windows-restaurant-accounts.yml` |
| 305 | Refonte du parcours marchand ON2GO Hub, de la vitrine au service | journaux seulement | verte | À remettre à niveau (journaux) | 292, 296 |  |
| 304 | Rapprocher les versements avec la commande du bon magasin | journaux seulement | verte | À remettre à niveau (journaux) | 282, 293, 295, 303, 306, 307, 310, 312, 314 | fichiers sensibles : `ci.yml` |
| 303 | Attendre le premier signal des tablettes de cuisine | propre | en cours | Brouillon, CI en cours | 277, 292, 293, 295, 296, 299, 304, 306, 307, 310, 314 |  |
| 302 | Reprendre la page de cuisine Android après une erreur HTTP temporaire | journaux seulement | verte | Brouillon (à remettre à niveau) | aucun |  |
| 301 | Distinguer les demandes de pause et de réouverture Skip du statut observé | journaux seulement | verte | Brouillon (à remettre à niveau) | 278, 292, 293, 312 |  |
| 300 | Distinguer les résultats de publication des horaires | journaux seulement | verte | Brouillon (à remettre à niveau) | aucun |  |
| 299 | Rendre lisible l’état du relais pour chaque écran | journaux seulement | verte | Brouillon (à remettre à niveau) | 297, 303, 306 |  |
| 298 | Reprendre un billet Android après un accusé illisible | propre | verte | Brouillon (propre) | 287, 296 |  |
| 297 | Ouvrir le billet de la bonne commande dans ON2GO Hub Desktop | journaux seulement | verte | Brouillon (à remettre à niveau) | 299, 306 | fichiers sensibles : `desktop.yml` |
| 296 | Annoncer les chiffres du code de connexion dans la langue choisie | code (`scripts/a11y-check.mjs`) | verte | Brouillon, conflit de code avec `main` | 286, 292, 293, 295, 298, 303, 305, 306, 307, 310, 312, 314 |  |
| 295 | Distinguer les essais et les preuves des commandes Clover | propre | verte | **Prête seule** | 284, 288, 289, 290, 291, 296, 303, 304, 310 |  |
| 294 | Rapprocher les écrans du PC relais avec les tablettes observées | journaux seulement | verte | Brouillon (à remettre à niveau) | 306 | fichiers sensibles : `windows-relay.yml` |
| 293 | Conserver les pauses de cuisine après une panne de lecture de la garde tablette | propre | verte | **Prête seule** | 296, 301, 303, 304 | fichiers sensibles : `ci.yml` |
| 292 | Distinguer les statuts marchands et tablettes non vérifiés | propre | verte | Brouillon (propre) | 296, 301, 303, 305 |  |
| 291 | Borner le délai complet de lecture du miroir web Clover | journaux seulement | verte | Brouillon (à remettre à niveau) | 295 | pile : contient 288, 289, 290 |
| 290 | Reprendre les notifications Clover après une lecture de catalogue manquée | journaux seulement | verte | Brouillon (à remettre à niveau) | 295 | pile : contenue dans 291 |
| 289 | Reprendre la lecture des commandes web Clover après une page pleine | journaux seulement | verte | Brouillon (à remettre à niveau) | 295 | pile : contenue dans 290, 291 |
| 288 | Préserver les commandes web après une lecture Clover incomplète | propre | verte | Brouillon (propre) | 295 | pile : contenue dans 289, 290, 291 |
| 287 | Relire la commande avant de confirmer un ticket Android | propre | verte | Brouillon (propre) | 298 |  |
| 286 | Documenter le parcours de publication Coolify natif | propre | verte | Brouillon (propre) | 296 | fichiers sensibles : `ci.yml`, `preflight-device-heartbeat-rollback.sql`, `preflight-tablet-first-call.sql` |
| 285 | Distinguer la demande d’étiquettes Clover du ticket en cuisine | propre | verte | Brouillon (propre) | aucun |  |
| 284 | Protéger le résultat d’une reprise de webhook | propre | verte | Brouillon (propre) | 295, 310, 314 |  |
| 283 | Distinguer la demande Clover du ticket dans deux parcours | propre | verte | Brouillon (propre) | 306 |  |
| 282 | Sélectionner les relances Clover dues avant la limite | propre | verte | Brouillon (propre) | 304, 306, 310, 312 |  |
| 281 | Stabiliser les scénarios Food Hub au changement de jour | propre | verte | Brouillon (propre) | aucun |  |
| 280 | Make platform routing readable on narrow screens | propre | verte | Brouillon (propre) | 306, 312 |  |
| 278 | Accept JET store status notices and retain the latest state | propre | verte | **Propriétaire : interdite sans Matt** | 301 |  |
| 277 | Retry the first screen call after a lost database acknowledgement | journaux seulement | verte | **Propriétaire : interdite sans Matt** | 303 |  |

### Ce qui bloque
- **B7, #310** : la PR ajoute `public.fh_apply_skip_lifecycle` à `supabase/INSTALL_ALL.sql` et `supabase/foodhub.sql`.
  Le code l'appelle (`db.rpc`), et la description demande d'installer ce SQL **avant** de publier. Comme la bascule de
  Supabase vers PostgreSQL Coolify n'est pas terminée, il faut la décision du propriétaire sur la base cible.
- **#277 et #278** : la décision revient à Matt. #278 entre en conflit avec #301, et #277 avec #303.
- **Aucune revue de code** sur 35 PR (voir plus haut).
- **22 brouillons** : de 280 à 303, sauf 293 et 295.
- **#296** : seul conflit de code avec `main` (`scripts/a11y-check.mjs`).
- **#306** : 13 conflits avec d'autres PR. Elle touche aussi aux Dockerfile et au docker-compose du relais, et à trois
  workflows. Le propriétaire doit la relire. Sa tête passe seule `locate` et `windows`, mais elle reste en conflit avec
  #294 sur le localisateur Windows (B2).

### Ordre de fusion proposé (une fois levés les blocages qui les concernent)
1. **PR prêtes**, de la moins conflictuelle à la plus conflictuelle. Chaque PR marquée « (journaux) » doit d'abord
   être remise à niveau sur `main`. Ordre : 311 (journaux), 293, 295, 308 (journaux), 314, 312, 307, 305 (journaux),
   304 (journaux), puis 306 en dernier. Après chaque fusion, reconcilier les PR suivantes qui partagent
   `lib/foodhub/repo.ts`, et attendre leur CI verte.
2. **Brouillons, après revue** : la pile 288 → 289 → 290 → 291, puis 280 à 287, 292, 297 à 303 et 294 (après 306).
   296 se reconcilie sur `main` en dernier.
3. **#310** après installation de la fonction sur la base choisie par le propriétaire.
4. **#277 et #278** seulement sur décision de Matt.

### Gestes du propriétaire (liste courte)
1. #310 : dire sur quelle base installer `fh_apply_skip_lifecycle` (Supabase ou PostgreSQL Coolify), et quand.
2. #277 et #278 : fusionner, garder ou fermer.
3. Méthode de fusion : PR d'assemblage (`eddebde` une fois sa CI verte), ou fusions une par une selon l'ordre ci-dessus.
4. Revue : activer Copilot sur les PR prêtes, ou désigner un relecteur. Décider du sort des 22 brouillons.

## Historique : mise à jour du 2026-12-02, vers 03 h 45 UTC (dépassée par la section 0)

**Production = `main` = `5d2ff67f766706598a4cbdd6def443952b1a0e86`.**
- `GET /api/release` renvoie `"sha":"5d2ff67f…"` (relevé du 2026-12-02 à 03 h 43 UTC), et `/api/health` répond 200.
- **La PR nº 160 est servie : oui.** `39871ee9` est un ancêtre de `5d2ff67`, qui a 66 commits de plus.
- L'écart d'hier (B6) est donc fermé. #275, #276, #309 et #313 sont en ligne.

**Fusions depuis l'audit d'hier** (faites par le compte du propriétaire, aucune par cette session) :
- #309 « Vérifier l'inventaire Uber et la cuisine proposée », le 2026-12-01 à 23 h 16 UTC (`ba2d90cd`) ;
- #313 « security: cap the website-order webhook body at 128 KiB », le 2026-12-01 à 23 h 46 UTC (`5d2ff67f`).

Sur `5d2ff67`, `Food Hub CI` et `Food Hub image` sont au vert. Les workflows `Deploy Food Hub to Coolify` et
`Verify Food Hub production release` ont été ignorés. La mise en ligne n'est donc pas passée par GitHub Actions :
selon l'agent busy-cannon (tableau nº 105), c'est le propriétaire qui publie.

**34 PR ouvertes** (35 moins #309). Aucune tête n'a bougé depuis hier. Chaque PR a 6 commits de retard sur `main`, et
sa CI date d'avant les fusions #309 et #313.

| Avec `main` 5d2ff67 | PR |
|---|---|
| Fusion propre (GitHub `clean`) | 278, 280, 281, 282, 283, 284, 285, 287, 288 |
| Conflit dans les journaux seulement (`WORKLOG.md`, `docs/AGENT_HANDOFF.md`) | 277, 286, 289, 290, 291, 293, 294, 295, 297, 298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 310, 311 |
| **Conflit de code** avec `main` | **312** et **292** (`app/(console)/stores/mapping/mapping-view.tsx`, apporté par #309), **296** (`scripts/a11y-check.mjs`) |

Les conflits de code entre PR (section 3) ne changent pas, puisque les têtes sont les mêmes. Seule la paire 309 × 292
disparaît : la nº 292 est maintenant en conflit avec `main`.

**B2, nuance importante.** L'assemblage `test/merchant-tablet-readiness-20261130` est maintenant en `d78a910`, et
`verify`, `locate` et `Crash replay` sont au vert. Mais la correction des tests du localisateur Windows
(`tests/screens-relay-locator.test.ts`, `tests/screens-relay-windows.test.ts`, `scripts/a11y-check.mjs`) se trouve
**seulement dans le commit d'assemblage** « Integrate verified Uber kitchen evidence and relay locator tests ». Elle
n'est ni dans la tête de #294 ni dans celle de #306. Fusionner ces deux PR une par une demanderait de reporter cette
correction. Cet assemblage contient `ba2d90c`, mais pas encore #313.

**Ordre de fusion révisé** (sections 5 et 6 toujours valables, #309 retirée) :
1. PR propres et prêtes après passage en « prêt » : 280 à 285, 287 et 288. Toutes sont en brouillon.
2. Mettre à jour les 22 autres branches sur `5d2ff67` (journaux), et reconcilier 312, 292 et 296 sur le code.
3. Préférer une PR d'assemblage tirée de `d78a910` après une remise à niveau sur `5d2ff67`, plutôt que des fusions
   une par une de #294 et #306.
4. #277 (journal seulement) et #278 (propre) : toujours la **décision du propriétaire**. Ni l'une ni l'autre n'a été
   touchée.

**Contrôle du 2026-12-02 à 04 h 10 UTC** (méthode `docs/taktak-skills/verification_deploiement.md` : tête de
`main`, révision servie et contenu servi vérifiés séparément).
- **Tête de `main`** : `5d2ff67f766706598a4cbdd6def443952b1a0e86`.
- **Révision servie** : `/api/release` a renvoyé `5d2ff67f…` trois fois de suite, à 20 s d'intervalle (04 h 09 à
  04 h 10 UTC). Le site n'envoie pas d'en-tête `X-Takatak-Release` ; c'est donc `/api/release` qui fait foi.
- **Contenu servi** : les 13 URL du `sitemap.xml` (FR et EN) répondent 200 avec une page complète (50 à 118 ko). Les
  pages d'inscription de la nº 275, `/hub/inscription` (« Inscrire votre restaurant ») et `/en/hub/signup` (« Sign up
  your restaurant »), répondent 200, et l'accueil `/hub` y renvoie. **Constat :** ces deux pages ne sont pas dans le
  `sitemap.xml`.
- **PR ouvertes** : toujours 34. Numéros, brouillons et têtes sont identiques à 03 h 45 UTC. Aucune fusion ni
  fermeture depuis #313.

## 1. Ce que demandent les issues nº 105 et nº 155

**Nº 105, tableau des agents.** Fermée depuis le 2026-11-14 et toujours épinglée. Les agents s'en servent encore
(1 479 commentaires, le dernier date du 2026-12-01 à 22 h 03 UTC). Elle ne demande pas de livrable. Elle impose une
règle de coordination à tous les agents de tous les dépôts TAKATAK :
1. lire les derniers commentaires avant de commencer une tâche ;
2. ne pas reprendre une tâche réclamée ou mise à jour depuis moins de 24 h ;
3. publier `CLAIM`, puis `UPDATE` environ toutes les 20 minutes, puis `PAUSED` ou `DONE` ;
4. écrire une ligne par commentaire au format `STATUS | agent | dépôt · branche → PR | tâche | prochaine étape` ;
5. ne publier aucun secret, puisque le tableau est public.

Le corps de l'issue dit encore « seul le propriétaire touche `main` ». `CLAUDE.md` l'a remplacé le 2026-10-29 : chaque
agent fusionne sa propre PR quand les vérifications sont vertes.

**Nº 155, liste maîtresse ON2GO Hub.** Elle est liée à la nº 105, puisque les agents y renvoient leurs preuves. Fermée
le 2026-11-29, elle compte 170 commentaires et reçoit encore des rapports. Elle demande six lots, chacun fermé avec un
SHA, un parcours, un environnement et une preuve observable :

| Lot | Contenu | État indiqué dans l'issue |
|---|---|---|
| 1 | Vitrine web FR/EN | refonte (#153) et navigation mobile (#154) faites. **Reste** : parcours publics, clavier, vidéos, performances mobiles |
| 2 | Fonctions et intégrations | inventaire des options et plugins de la console, cas marchands et certification (#46), demandes #101 et #119 |
| 3 | Application desktop Windows (#156) | paquet portable généré. **Reste** : poste marchand réel, signature, canaux de distribution |
| 4 | Marketplace | parcours marchand, Clover App Market, essais en sandbox avant soumission |
| 5 | Mobile natif Android et iOS | après la validation du desktop |
| 6 | Clôture | revérifier les versions publiques, mesurer le référencement et les performances, lister les dépendances externes |

## 2. (Historique du 2026-12-01) La production sert-elle la PR nº 160 (commit 39871ee9) ? **Oui.**

Preuves :
- `GET https://foodhub.on2go.ca/api/release` a répondu HTTP 200 avec
  `"sha":"42ab0a4e477c99bf4ae53a3cfa1dc496f97ca439"` (relevé du 2026-12-01 à 22 h 50 UTC).
- La PR nº 160 (« Appeler la cuisine pour les alertes des écrans de plateformes ») a été fusionnée le 2026-11-26 en
  `39871ee9b87882f0c99e8a6cb6945962da090369`.
- `git merge-base --is-ancestor 39871ee9 42ab0a4e` réussit : 39871ee9 est un ancêtre de la version servie, qui a
  46 commits de plus. Le commit servi est la PR nº 279 (« Use the store scope for scheduled Uber status reads »).
- `GET /api/health` a répondu HTTP 200, statut `ok`. Les contrôles database, sync, watchtower, recovery, inbox,
  clover et console sont tous à `ok`.

**Écart à connaître :** `main` est à `711b4339`, avec 14 commits de plus que la production (PR nº 275, inscription
marchande bilingue, et PR nº 276, droits de fichiers du relais). Ces deux PR ne sont **pas déployées**. Le rapport du
2026-11-30 dans #155 indique que les deux exécutions du déploiement Coolify de ce SHA ont été ignorées.

## 3. (Historique du 2026-12-01) Inventaire des 35 PR ouvertes

Méthode : l'API GitHub donne `mergeable` / `mergeable_state` et les check-runs du SHA de tête. `git merge-tree` simule
les fusions localement, contre `main` puis paire par paire. Toutes les têtes contiennent `main` `711b4339`, et `main` n'a
pas bougé depuis le 2026-11-30. Les CI reflètent donc l'état actuel.

**Résultat commun aux 35 PR :**
- **CI** : verte partout (`verify`, `image`, `Crash replay (real Postgres)`, plus `windows`, `locate` ou `relay`
  quand la PR les déclenche). Les seuls statuts non verts sont « Cursor Approval Agent » (neutre) et `release`
  (ignoré, sur #306).
- **Conflit avec `main`** : aucun. GitHub les marque toutes `mergeable: clean`.
- **Migrations et schéma** : aucune migration, aucun `CREATE`/`ALTER TABLE` dans le code. #286 ajoute
  `scripts/preflight-device-heartbeat-rollback.sql`, une requête **en lecture seule** destinée au propriétaire.
- **Les 35 PR modifient `WORKLOG.md` et `docs/AGENT_HANDOFF.md`.** Après chaque fusion, la suivante entrera donc en
  conflit sur ces deux journaux. Il faudra les mettre à jour et relancer leur CI, une par une.

| PR | Titre | Brouillon | CI | Conflit avec main | Conflit de code avec une autre PR (journaux exclus) | Prête à fusionner ? |
|---|---|---|---|---|---|---|
| 312 | Exiger la marque et la cuisine avant d'ajouter un magasin | non | verte | non | 280, 282, 301, 304, 306, 308 | oui seule ; après les PR en conflit, à reconcilier |
| 311 | Make the RC10 invalid-session fixture deterministic | non | verte | non | aucun | **oui** |
| 310 | Distinguer la relève Skip de la réception sur la tablette | non | verte | non | 282, 284, 295, 303 | oui seule ; à reconcilier |
| 309 | Distinguer une liste marchande Uber incomplète d'un compte vide | non | verte | non | 292 | oui seule ; à reconcilier |
| 308 | Preserve kitchen assignments in team settings | non | verte | non | 312 | **oui** |
| 307 | Afficher la relève par cuisine et corriger les alertes de réception | non | verte | non | 304, 306 | oui seule ; à reconcilier |
| 306 | Retrouver le relais existant et préserver la connexion des tablettes Android | non | verte | non | 280, 282, 283, 294, 297, 299, 303, 304, 307, 312 | **non** : voir le blocage B2 ; touche aussi aux Dockerfile et au docker-compose du relais |
| 305 | Refonte du parcours marchand ON2GO Hub | non | verte | non | 292, 296 | oui seule ; à reconcilier |
| 304 | Rapprocher les versements avec la commande du bon magasin | non | verte | non | 282, 295, 306, 307, 312 | oui seule ; à reconcilier |
| 303 | Attendre le premier signal des tablettes de cuisine | **oui** | verte | non | 292, 293, 306, 310 | non : brouillon |
| 302 | Reprendre la page de cuisine Android après une erreur HTTP | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 301 | Distinguer les demandes de pause et de réouverture Skip | **oui** | verte | non | 278, 292, 293, 312 | non : brouillon ; en conflit avec #278 |
| 300 | Distinguer les résultats de publication des horaires | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 299 | Rendre lisible l'état du relais pour chaque écran | **oui** | verte | non | 297, 306 | non : brouillon |
| 298 | Reprendre un billet Android après un accusé illisible | **oui** | verte | non | 287 | non : brouillon |
| 297 | Ouvrir le billet de la bonne commande dans ON2GO Hub Desktop | **oui** | verte | non | 299, 306 | non : brouillon |
| 296 | Annoncer les chiffres du code de connexion dans la langue choisie | **oui** | verte | non | 305 | non : brouillon |
| 295 | Distinguer les essais et les preuves des commandes Clover | **oui** | verte | non | 284, 304, 310 | non : brouillon |
| 294 | Rapprocher les écrans du PC relais avec les tablettes observées | **oui** | verte | non | 306 | non : brouillon, et blocage B2 |
| 293 | Conserver les pauses de cuisine après une panne de lecture | **oui** | verte | non | 301, 303 | non : brouillon |
| 292 | Distinguer les statuts marchands et tablettes non vérifiés | **oui** | verte | non | 301, 303, 305, 309 | non : brouillon |
| 291 | Borner le délai complet de lecture du miroir web Clover | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 290 | Reprendre les notifications Clover après une lecture manquée | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 289 | Reprendre la lecture des commandes web Clover après une page pleine | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 288 | Préserver les commandes web après une lecture Clover incomplète | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 287 | Relire la commande avant de confirmer un ticket Android | **oui** | verte | non | 298 | non : brouillon |
| 286 | Documenter le parcours de publication Coolify natif | **oui** | verte | non | aucun | non : brouillon ; touche à `ci.yml` et à la doc de publication |
| 285 | Distinguer la demande d'étiquettes Clover du ticket en cuisine | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 284 | Protéger le résultat d'une reprise de webhook | **oui** | verte | non | 295, 310 | non : brouillon |
| 283 | Distinguer la demande Clover du ticket dans deux parcours | **oui** | verte | non | 306 | non : brouillon |
| 282 | Sélectionner les relances Clover dues avant la limite | **oui** | verte | non | 304, 306, 310, 312 | non : brouillon |
| 281 | Stabiliser les scénarios Food Hub au changement de jour | **oui** | verte | non | aucun | non : brouillon (sinon prête) |
| 280 | Make platform routing readable on narrow screens | **oui** | verte | non | 306, 312 | non : brouillon |
| 278 | Accept JET store status notices and retain the latest state | non | verte | non | 301 | **décision du propriétaire en attente : ne pas fusionner** |
| 277 | Retry the first screen call after a lost database acknowledgement | non | verte | non | aucun | **décision du propriétaire en attente : ne pas fusionner** |

Les fichiers de code le plus souvent en conflit sont `lib/foodhub/repo.ts` (13 paires), `scripts/a11y-check.mjs`,
`app/(console)/stores/screens/page.tsx` et les fichiers de la file d'impression Android. Le détail paire par paire est
reproductible avec `git merge-tree --write-tree --name-only origin/<A> origin/<B>`.

## 4. (Historique du 2026-12-01) Ce qui bloque

- **B1. Journaux partagés.** Chaque PR réécrit `WORKLOG.md` et `docs/AGENT_HANDOFF.md`. Fusionner les PR une par une
  oblige à mettre à jour 34 branches à la main, avec 34 nouvelles CI. Il vaut mieux décider d'une règle de résolution
  (garder les deux versions, ordre chronologique) ou passer par une PR d'assemblage.
- **B2. L'assemblage le plus récent est rouge.** `test/merchant-tablet-readiness-20261130` en `a7880ec`, qui contient
  `main` et les têtes de 14 PR (292, 294, 296, 299, 303 à 312), échoue :
  - `verify` → `Unit tests` : 3 échecs dans `tests/screens-relay-locator.test.ts` (instantané local du kit portable) ;
  - `locate` → 4 échecs dans le même fichier (dont le lanceur portable : `expected undefined to be 'doordash'`).

  Le conflit vient de #294 et #306, qui modifient tous les deux `Status-Screens.ps1` et
  `tests/screens-relay-windows.test.ts`. L'assemblage précédent, `7fe4f74` (sans #294 ni #309), était vert. Ne pas
  fusionner #294 et #306 ensemble avant d'avoir corrigé ce point.
- **B3. 24 PR sont en brouillon**, de #280 à #303 (toutes celles de cette plage). Leur auteur ou le propriétaire doit les passer en revue
  avant toute fusion.
- **B4. #277 et #278 attendent la décision du propriétaire.** #278 entre en conflit avec #301
  (`app/api/foodhub/webhooks/skip/offline/route.ts`). La décision sur #278 fixe donc l'ordre de #301.
- **B5. Fusionner peut déclencher une mise en ligne.** Coolify peut déployer `main` à chaque push
  (`docs/DEPLOYMENT.md` §3). Or la bascule de Supabase vers PostgreSQL Coolify n'est pas terminée, selon le contexte
  donné par le propriétaire (pas vérifiée dans cet audit). Tant qu'elle n'est pas finie, une fusion pourrait mettre en
  ligne du code sur une base en transition.
- **B6. `main` n'est pas en production.** #275 et #276 sont fusionnées mais pas déployées (production `42ab0a4`,
  `main` `711b4339`). Il faut d'abord décider si ce SHA part en production avant ou après la bascule.

## 5. (Historique du 2026-12-01) Ordre de fusion proposé (une fois B1, B2 et B5 levés)

Principe : les PR sans conflit de code d'abord. Ensuite, la plus petite PR de chaque paire en conflit passe avant la
plus grosse, qui sera reconciliée une seule fois. #306 passe en dernier, puisqu'elle entre en conflit avec dix autres.

1. **Lot A, sans conflit de code :** 311, 281, 285, 288, 289, 290, 291, 300, 302, puis 286 (doc et `ci.yml`, à relire
   par le propriétaire).
2. **Lot B, petites PR dont d'autres dépendent :** 282, 283, 280, 296, 299, 287, 284, 293, 292.
3. **Lot C, PR moyennes, après reconciliation :** 295 (après 284), 303 (après 292 et 293), 298 (après 287), 297 (après
   299), puis 301 (après 292 et 293, et **après la décision sur #278**).
4. **Lot D, lot marchand du 2026-12-01 (déjà assemblé en test) :** 308, 309, 307, 304, 312, 310, 305, puis 294 et 306
   **seulement après la correction de B2**.
5. **Lot E :** 277 et 278, seulement sur décision du propriétaire. #277 n'a aucun conflit de code. #278 doit être
   placée avant ou après #301 selon la décision.

Avant chaque fusion de code (règle `CLAUDE.md` §3) : `npm run typecheck`, `npm run lint`, `npm test`. Pour les
commandes, webhooks, menus et Clover, ajouter `rm -rf .next && npx next build --webpack` puis `npm run verify:foodhub`.

## 6. (Historique du 2026-12-01) Gestes du propriétaire

1. Dire si une fusion sur `main` peut partir en production **avant** la fin de la bascule vers PostgreSQL Coolify, ou
   geler le déploiement automatique d'ici là.
2. Décider pour #277 et #278 (fusionner, garder ou fermer).
3. Décider si `711b4339` (#275, #276) part en production maintenant ou avec le prochain lot.
4. Choisir la méthode : fusions une par une avec reconciliation des journaux, ou une PR d'assemblage unique après la
   correction de B2.
5. Passer en revue les 24 brouillons, ou autoriser un agent à les passer en « prêt » lot par lot.
6. Relire #286 (`ci.yml`, doc de publication) et #306 (Dockerfile et docker-compose du relais) avant leur fusion.

— signé : Claude (vibrant-hypatia) @ Claude Code cloud · 2026-12-01 23:00 UTC
— mise à jour signée : Claude (vibrant-hypatia) @ Claude Code cloud · 2026-12-02 03:50 UTC
— contrôle signé : Claude (vibrant-hypatia) @ Claude Code cloud · 2026-12-02 04:22 UTC
— mise à jour signée : Claude (vibrant-hypatia) @ Claude Code cloud · 2026-12-03 08:00 UTC
— revue signée : Claude (vibrant-hypatia) @ Claude Code cloud · 2026-12-03 08:15 UTC
— revue signée : Claude (vibrant-hypatia) @ Claude Code cloud · 2026-12-04 06:20 UTC
