# FoodHub — contrôle de reprise LIVE du 10 décembre 2026, 18:46 HNE

Statut global : **NON FINALISÉ — déploiement LIVE et réception cuisine non certifiés**.

## Base et PR
- Base de cette note : `main` = `62508bb3a0d2a5d044a52cc61652af6068daae5a`.
- PR #343 fusionnée le 10 décembre à 22:03:29 UTC ; merge commit `18fc0d06e1f441f61dee80899d87bd75e1887081`. #344 a ensuite fait avancer `main` à `62508bb3`.
- CI `48666961387` et image `48666961356` sur le HEAD actuel `62508bb3` : SUCCESS. Jobs CI : `verify`, `Crash replay (real Postgres)`; image : `image`. Ce sont des preuves de validation du dépôt, pas de livraison Coolify.
- PR #341 reste DRAFT à `c1ec7536a661d64d1a3fa430f63dcf529693ba55`. Compare vers le main courant : `diverged`, 5 commits ahead / 7 behind ; GitHub `mergeable=false`. Runs `48558939532` et `48558938911` avaient réussi sur l'ancien contexte de base. Ne pas les présenter comme validation de la composition avec le main actuel.
- PR #342 reste DRAFT à `87f43ea2e6ee885dd42dbc49795f9dff44bae6af`. Compare vers le main courant : `diverged`, 5 commits ahead / 7 behind ; GitHub `mergeable=false`. Runs `48551311981` et `48551311824` avaient réussi sur l'ancien contexte de base.
- Aucune rebase, force-push, fusion ou réécriture de #341/#342 tentée.

## Vérification publique faite dans cette session
- Ouverture web des URL `/api/release`, `/api/health`, `/login`, `ecrans.on2go.ca/` et `/hub` : chacune inaccessible par l'outil web.
- `curl` depuis l'environnement de cette session vers release, health, login et ecrans : échec avant HTTP, code de sortie 6 (impossible de résoudre les noms d'hôte dans ce résolveur).
- Donc : aucun code HTTP de ces quatre sondes, aucun SHA servi et aucun état de santé actuel certifiés par cette session. L'échec de résolution dans cet environnement n'établit pas une panne DNS générale ou la cause d'une indisponibilité de production.

## Derniers constats opérateur consultés (distincts des sondes ci-dessus)
- Dans le suivi du 10 décembre, une mesure à 18:22 HNE rapporte encore `/api/release = 7aaee938` après des HTTP 503, relais 503 et dernier inventaire de 0/18 écrans. Ce n'est pas une mesure directe de cette session.
- D'autres entrées décrivent une santé intermittente : 503 JSON puis retour à 200, ainsi que des réponses 503 de la page Coolify autour de 17:49–17:50 HNE. Les causes n'étaient pas déterminées.
- Une prise en charge active dans la liste maîtresse #155 vient de revendiquer la vérification publique et la chaîne Coolify en lecture seule. Ne pas dupliquer cette collecte ; consommer son prochain reçu (logs proxy/conteneur, webhook, SHA actif, nouvelle sonde).

## Bloqueurs fonctionnels qui restent
- Relais : 0/18 reste le dernier chiffre documenté ; pas de mesure fraîche dans cette reprise. Le PC Windows existant et Opera Browser Connector ne sont pas accessibles ici.
- DoorDash : intégration Developer existante marquée inactive. La réapplication sur l'entrée existante doit être soumise par Matt ; aucune soumission n'a été faite.
- Uber Eats : refus `invalid_scope` et approbation de `eats.store` non confirmée dans les derniers relevés opérateur.
- Skip : identifiants JET Connect et `posLocationId` par restaurant non confirmés.
- Clover : aucun nouveau reçu physique de cuisine obtenu ; aucune commande réelle exécutée.
- Logos demandés : aucune nouvelle source authentifiée ni classification autorisée dans cette reprise.
- Google Drive : inaccessible sur le compte / forfait utilisé pour cette reprise ; aucune note Drive ne peut être ajoutée depuis cette session.

## Actions effectuées / non effectuées
- Commentaires de suivi publiés sur les PR #341, #342, #343 et l'issue Go-Live #46.
- Aucun changement de code applicatif, SQL, configuration de production, compte marchand, profil navigateur, jeton, webhook, destination, logo ou paramètre d'écran.
- Aucun achat, paiement, commande, test marchand, re-apply DoorDash, déploiement ou email de clôture.

## Prochaine étape exacte
1. Consulter le prochain résultat de la prise en charge active #155 sur Coolify (logs existants et webhook, sans redémarrer ni déployer).
2. Dès qu'un réseau autorisé permet la sonde, exécuter `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 62508bb3a0d2a5d044a52cc61652af6068daae5a` et conserver PASS/FAIL horodaté.
3. Réconcilier #341/#342 à partir du main actuel seulement après revue des fichiers divergents ; laisser DoorDash Re-apply à Matt.
4. Après accès au PC existant, utiliser `Find-Screens` puis `Status-Screens -EvidenceJson` en lecture seule ; rapprocher les 18 sessions, magasins, cuisines et caisses.
5. Ne déclarer terminé qu'après preuve stable release/health, 18/18 et reçu réel cuisine Clover par canal concerné.

— signé GPT-6 @ ChatGPT mode Chat · 2026-12-10 18:46 HNE
