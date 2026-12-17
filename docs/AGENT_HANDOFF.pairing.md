# PR #362 — Jumelage de la tablette Android

2026-12-17 | Codex | PR #362 | Les correctifs de grille de #383 et #385 restent en place. Les entrées historiques des deux journaux sont conservées ci-dessous. Recette physique en attente.

## WORKLOG.md

- 2026-12-12 | Codex FoodHub soir @ Work | fix/native-tablet-manager-pairing-20261212 → PR #362 | en revue | suite #361, échec CI s16 reproduit puis corrigé, iframe stable entre deux statuts, repli historique sans ouverture | attendre la CI, vérifier les tuiles dans la session du gérant après publication. — signé : Codex FoodHub soir @ Work · 2026-12-12 19:45 HNE
- 2026-12-12 | Codex FoodHub soir @ Work | fix/native-tablet-manager-pairing-20261212 → PR #362 | en revue | jumelage Android par cuisine, distinction avec le NIP, 662 vérifications en simulation et parcours FR/EN | vérifier la CI, puis le premier signal et la réception en cuisine après publication. — signé : Codex FoodHub soir @ Work · 2026-12-12 19:40 HNE

## docs/AGENT_HANDOFF.md

## 12 décembre 2026 — Stabilité de la grille et contrôle CI après #361

Le [contrôle de main](https://github.com/takatakca/foodhubca/actions/runs/49045720334) a dépassé 30 secondes en recherchant une URL qui se terminait par /s16/. Le lien de vue contient désormais des paramètres. La PR #362 repère chaque écran par son identifiant et vérifie séparément les 16 chemins, les descriptions accessibles et la sélection au clavier dans les deux langues.

La vue active garde sa destination pendant les relevés de statut. À l’expiration ou si l’affectation change, la nouvelle vue prend le relais. La commande « Ouvrir seul » utilise toujours le lien courant. Les tuiles historiques restent inactives. Vérifié en Chromium local sur données simulées, y compris la perte de données en mode plein écran. Aucune fusion ni modification de la passerelle.

— signé : Codex FoodHub soir @ Work · 2026-12-12 19:45 HNE

## 12 décembre 2026 — Jumelage de l’application Android depuis la console

Après #359, la route gérant existait sans commande dans la console. Dans Réglages → Tablettes de cuisine, « Jumeler l’application Android » reprend la cuisine de la section choisie. Vérifier son adresse et son code, nommer la tablette et saisir le code à usage unique dans l’application. Le navigateur du gérant conserve son rôle. L’enregistrement d’un écran web reste une action distincte.

Après publication, vérifier le premier signal de la tablette, le son et le billet de la bonne cuisine. La création du code et les essais simulés ne prouvent pas la réception d’une commande réelle. Ne publier aucun code ni donnée marchande dans le suivi.

La PR #362 distingue le code de jumelage de 8 caractères du NIP de l’écran WebView. Une panne temporaire de lecture conserve le code déjà affiché et suspend la création. Une perte de droits ferme le dialogue. Build, 662 contrôles simulés, parcours Chromium FR/EN et deux analyses axe de la page /tablette réussis.

— signé : Codex FoodHub soir @ Work · 2026-12-12 19:40 HNE


