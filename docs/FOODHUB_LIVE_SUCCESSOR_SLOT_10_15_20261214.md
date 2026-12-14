# FoodHub LIVE — relève successeur 10/15 — 14 décembre 2026

**Statut : NON FINALISÉ / PAUSED — production NO-GO.**  
**Périmètre revendiqué (claim consigné) :** audit indépendant en lecture seule des routes publiques, sécurité applicative, SEO, accessibilité, performance observable et cohérence documentaire. Ce travail ne remplace pas les agents qui suivent #362, #371 ou #378; aucun code applicatif n'a été modifié.

## Identité et point de départ

- Dépôt exact : [takatakca/foodhubca](https://github.com/takatakca/foodhubca), public, non archivé, branche par défaut `main`; permissions du connecteur : admin/maintain/pull/push/triage.
- Le nom `takatakca/FoodHub` a renvoyé 404. Le dépôt correct est `takatakca/foodhubca`.
- `main` au début et à la fin de l'audit : `1e6c820bc150ada751f30e55f7ade855304d575e` (merge de #361).
- Branche de cette relève documentaire : `docs/foodhub-live-successor-10-15-20261214`, créée depuis ce SHA. Elle n'est pas `main`; aucune PR n'a été ouverte et aucune fusion/déploiement n'est demandé. Les changements sont uniquement notes.

## Cycles indépendants réalisés — preuves en lecture seule

1. **Récupération du dépôt** — métadonnées GitHub : dépôt public/non archivé, default branch `main`, SHA exact ci-dessus. Le premier nom de dépôt fourni était incorrect et a été abandonné après le 404.
2. **Référence Git** — lecture de `refs/heads/main` et historique récent : `1e6c820b…` fusionne #361 le 2026-12-13; #361 a ajouté les liens de visualisation signés pour les tuiles écran. Aucun changement de `main` observé pendant cette relève.
3. **Contexte documentaire** — lecture sur `main` de `AGENTS.md`, `WORKLOG.md`, `docs/PROGRESS.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/REGISTRE_TAKATAK.md`, `docs/INSTRUCTIONS-MATT.md`, `README.md`. Le WORKLOG (245 lignes; blob `e182490e…`) et PROGRESS (1219 lignes; blob `4080cde1…`) étaient arrêtés à des entrées du 12 décembre; HANDOFF (1036 lignes; blob `f06e113e…`) avait son dernier en-tête au 10 décembre. Le snapshot PROD 7aaee93 / santé 7/7 présent dans ces notes est historique et ne constitue pas l'état du 14 décembre.
4. **État des PR et SHAs** — lecture des métadonnées exactes :
   - #362 OPEN/DRAFT, head `3d11ef5cb8669334e95024666dda9f9bb3df4a30`, base main `1e6c820b…`.
   - #378 OPEN/DRAFT, empilée sur #362, head `0b13a0ff79835adbe299e7136e6ebecc705e65d5`, base `3d11ef5c…`.
   - #379 CLOSED / UNMERGED, validation uniquement, head `183a4c606bdd634fea6ae5ea83a1fc6f7c34b163`; ne pas réouvrir ni dupliquer.
   - #364 OPEN, non-draft, docs visibilité, head `55fd297f1e93150cda7257a8ddd4465f9889b20b`, base main.
   - #380 OPEN/DRAFT, head `23cc867ce1de7262e4e6a334f234159dc0733457`, base main.
5. **CI de #362** — les workflows exact-head #49047419252 (Food Hub CI) et #49047419158 (Food Hub image) ont été lus comme COMPLETED/SUCCESS sur `3d11ef5c…`. PR reste ouverte et non fusionnée.
6. **CI de #378** — l'exécution standard PR est filtrée car la base de #378 est `fix/*`. La branche miroir exacte déjà existante `claude/grille-generation-fence-20261214` a run push #49296118893 COMPLETED/SUCCESS sur le SHA exact `0b13a0ff…`. Jobs : `verify` SUCCESS (audit dépendances, typecheck, lint, tests, build, Playwright, vérification axe/WCAG et vérification Food Hub); sortie Food Hub `662 passed, 0 failed`; crash replay PostgreSQL jetable `37 passed, 0 failed`. Aucun run d'image exact trouvé pour ce SHA pendant l'audit. Pas de nouveau miroir créé.
7. **Validation historique #379** — ses runs #49292439020 (CI) et #49292438880 (image) sont en échec sur l'ancien SHA `183a4c…`. Le lint signale notamment `app/grille/page.tsx:68:5 Error: Cannot access refs during render`. Ne pas présenter ces runs comme le résultat du head actuel #378.
8. **CI de #380** — run #49297223098 : tests unitaires en échec (3274 pass / 1 fail / 52 skipped), la défaillance est dans `tests/interac-etransfer.test.ts`, scénario de reprise après POST Clover interrompu. Crash replay PostgreSQL a réussi, mais job verify échoue et l'image #49297223163 échoue au build (donc pas de publication/smoke/push). PR reste draft; ne pas merger.
9. **CI main et #364** — main run #49045720334 : verify échoue au contrôle accessibilité (axe/WCAG); crash replay PostgreSQL réussit. L'historique #364 explique le conflit du sélecteur d'écran après #361. #364 runs #49299222539 (CI) et #49299222574 (image) étaient encore IN_PROGRESS au dernier relevé; leur conclusion doit être relue au prochain passage. L'image #49045720290 de main avait historiquement réussi, mais ne rend pas main LIVE.
10. **Issues et coordination** — #367 OPEN (mise à jour 14 déc 12:23Z) décrit que l'intégrité des menus/commandes et les destinations de caisses ne sont pas certifiées; ses données d'ordres/écrans et constats de production sont des observations historiques rapportées dans l'issue. #358 OPEN (mise à jour 14 déc 03:38Z) consigne six écrans `login_required`, besoin de connexions humaines et DNS relais à traiter; ne pas utiliser ses anciens états comme contrôle frais. L'issue agent-board #105 a été lue (2500 derniers commentaires); un autre agent FoodHub suit déjà #371, couverture Clover / autorisation des sync, ce qui est hors de ce périmètre. Aucune réclamation publique nouvelle n'a été postée pour éviter de multiplier les claims #105.
11. **Sécurité statique** — lecture de `SECURITY.md`, `proxy.ts`, `next.config.mjs` et des handlers /api :
    - `proxy.ts` limite les routes publiques à une liste explicite; pas de permission générique pour `/api/public/*`; les consoles/APIs privées nécessitent session signée ou auth Basic selon route; si `LIVE_CONNECTORS_GLOBAL_ENABLED=true`, `DASHBOARD_PASSWORD` est obligatoire.
    - `SECURITY.md` documente rate-limit pour OTP/PIN, PIN hashés (scrypt), signatures webhooks (HMAC/token) et audit de dépendances prod high/critical.
    - `/api/release` renvoie seulement SHA/identifiant appli/horodatage; `/api/health` expose des statuts limités en public et détail seulement pour session/Bearer autorisé.
    - Cette passe n'a consulté aucun secret, environnement Coolify, compte marchand ni base de production; aucun audit d'exposition runtime n'est donc attesté.
12. **SEO / indexation** — lecture de `lib/foodhub/public-site.ts`, `lib/foodhub/public-hub.ts`, `lib/foodhub/storefront/seo.ts`, `app/robots.ts`, `docs/FOODHUB.md` et tests :
    - pages publiques annoncées : `/hub`, `/en/hub`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, visuels OG et favicon;
    - les pages de commande `/commander/<slug>` et sitemap sont indexables; tracking/token et QR ne le sont pas; chemins privés reçoivent `X-Robots-Tag: noindex`;
    - canonicals FR/EN/hreflang, OpenGraph/Twitter, JSON-LD Restaurant/Menu/OrderAction et heures calculées sans inventer les horaires inconnus; base canonique HTTPS `https://foodhub.on2go.ca`.
    - Tests unitaires source pour chemins, langages, canonical et métadonnées trouvés. Aucun de ces éléments ne prouve que les routes répondent actuellement en production.
13. **Accessibilité / performance** — `docs/ACCESSIBILITY.md` documente Playwright + axe WCAG 2.1 A/AA en mobile 375×812 et desktop 1280×800, contrôles serious/critical bloquants, reduced-motion. Pour le SHA exact #378, le CI axe est SUCCESS; ceci est un test de branche/candidate, pas un résultat du site LIVE. Le cache de la page Hub est défini à 5 min navigateur / 1 h CDN + stale-while-revalidate; les assets média à 1 jour + 7 jours stale. Aucun score Lighthouse/INP/LCP/CLS ni mesure de performance LIVE récente n'a été établie.
14. **Routes publiques et runtime — NO-GO** — deux vérifications GitHub Actions read-only exactes sur main `1e6c820b…` ont échoué : run #49291308392 et run #49292167281. Extrait exact du log #49292167281 :
   `FAIL Food Hub live verification: /api/release returned HTTP 503, expected 200`.
   Le diagnostic relayé par le commentaire #7700164680 sur #378 indique que la racine, `/api/release`, `/api/health`, `/api/public/directory`, `/login` et `/api/foodhub/orders` ont chacun répondu HTTP 503 avec le même HTML générique `Site not available`; le relay `ecrans.on2go.ca/healthz` a répondu 200 `ok` lors de cette sonde. Cela localise le problème à la disponibilité/routage public FoodHub et sépare le relais écran, mais ne prouve pas la cause. La cause peut relever du proxy, de l'upstream, du conteneur ou de son démarrage : seule une lecture opérateur des logs Coolify/VPS1 peut départager. Aucune action infrastructure n'a été faite.
15. **Résolution réseau de cet environnement** — les requêtes du conteneur et la lecture web n'ont pas pu résoudre/ouvrir le domaine FoodHub depuis cette session (erreur curl `Could not resolve host`, lecteur web inaccessible). Cela décrit seulement les limites de ces outils; ce n'est pas une deuxième preuve de panne DNS côté public. La sonde GitHub Actions #49292167281 est la preuve publique indépendante plus forte.

## Cohérence des notes / sources

- Les docs décrivent un déploiement natif Coolify via GitHub App et un contrôleur Actions historique désactivé; une image GHCR réussie ou CI verte ne prouve pas la révision réellement servie. Le `verify:live` exige SHA complet, release 200 exact, directory 200/CORS, health 200/database ok, login 200 et refus anonyme 401 sur orders.
- Les anciens snapshots de PROGRESS/HANDOFF sont historiques et doivent être distingués des runs GitHub du 14 décembre.
- Google Drive : tentative via recherche de la Bibliothèque sur les termes FoodHub/Food Hub sans résultats; aucun connecteur Google Drive n'est présent dans les outils connectés disponibles. Aucun sync ni write Drive n'est revendiqué.

## Ce qui est fait / non fait

**Fait et vérifié :** 14 cycles de vérification GitHub, CI par SHA, issues, notes, code sécurité/SEO, a11y/perf statique et preuve GET du 503; cette relève a été consignée sur une branche documentaire sans modifier main.

**Non vérifié / bloqué :**
- cause du HTTP 503 et état exact du service/conteneur Coolify;
- SHA et digest réellement servis, santé DB, backup/restore/rollback actuels;
- résultats finaux CI/image de #364 encore IN_PROGRESS au dernier relevé;
- image exacte pour #378, review indépendante complète, décision de fusion de #362/#378;
- accès LIVE sur hub public, catalogue, commande, routage Clover/providers et statut réel des écrans;
- audit performance métrique LIVE (Lighthouse/Core Web Vitals) et scan accessibilité du site public en production;
- DNS/connexions d'écran actuels; ne pas modifier ni s'authentifier.
Aucune conclusion 100 % LIVE / FINALIZED.

## File suivante — sans présumer la décision de Matt

1. Opérateur habilité : lecture seule dans le Coolify natif/VPS1 existant; relever nom/état ressource, événements récents et journaux proxy/containeur autour de 08:00–08:10 HNE / 13:00–13:10 UTC du 14 décembre; aucune modification, restart ou déploiement. Établir la source exacte du HTTP 503.
2. Après que le service public réponde normalement : relancer seulement le vérificateur existant `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 1e6c820bc150ada751f30e55f7ade855304d575e`; exiger release SHA exact, directory/CORS, health + DB, login et 401 orders. Conserver chaque réponse.
3. Relire les runs #49299222539 / #49299222574 de #364 et la CI/image exactes de #362/#378; ne pas créer de miroir supplémentaire; décider image exacte manquante uniquement avec le propriétaire du workflow/maintainer.
4. Décision de fusion / ordre des PR #362 puis #378 appartient à leur owner; #378 demeure stacked/draft jusqu'à cette décision. #364 est documentaire et attend CI terminale. #380 reste bloquée par son test échec et image build failure.
5. Continuer #367 depuis sa file existante : source de vérité autorisée sur menus/prix/horaires/disponibilité/mapping, puis parcours synthétiques; aucun vrai ordre/paiement ou appel fournisseur sans approbation explicite.
6. #358 : DNS du relay et connexion humaine aux écrans sont actions distinctes de Matt/opérateur; ne pas utiliser mot de passe/code, ne pas créer un second environnement.
7. Seulement après disponibilité runtime vérifiée : exécuter performance/Lighthouse public, accessibility mobile/desktop et vérification SEO/indexation HTTP; aucune conclusion runtime à déduire des tests candidats.

## Garde-fous appliqués

Aucun merge, commit applicatif, déploiement, redémarrage, modification Coolify/DNS/base/commande/fournisseur, suppression, lecture de secret, achat, paiement, email, SMS, connexion à un écran ou appel métier. Notes uniquement sur cette branche dédiée. Aucun email envoyé.

— signé : GPT-6 @ ChatGPT · FoodHub LIVE successor slot 10/15 · 2026-12-14 08:41 HNE
