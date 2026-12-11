# FoodHub — reprise LIVE du 10/11 décembre 2026

## 10 décembre 2026, 19 h 35 HNE — reprise après #347, état main/Coolify

**État : NON FINALISÉ.** Main vérifié par le commit de fusion `5c1881560171c4d0fdaa6cba7ab6eba2aaad091a` (#347, 11 décembre 00:30:20 UTC). #347 est fusionnée. Ses contrôles exact-head sont SUCCESS : CI run `48676023355` (jobs `verify` et `Crash replay (real Postgres)`) et image run `48676023351` (job `image`). Le run push de main après la fusion, CI `48682151441` et image `48682151507`, étaient encore IN_PROGRESS au dernier contrôle ; ne pas extrapoler leur résultat.

**Complément #349.** PR ouverte sur `fix/health-timeout-evidence-20261210`, commit `6e4204247fe6f68de4bfc5b7f6efe749d33bf9db`, basée sur #347 avant sa fusion. Compare avec main : diverged, 1 ahead / 1 behind, merge-base `13c10bed`. CI `48682067681` et image `48682067754` étaient encore IN_PROGRESS. Le body de #349 demande explicitement d'attendre la fusion #347 puis de relire la base ; ne pas fusionner ni rebaser à l'aveugle. Son changement précise phase write/read-back, erreurs sans message privé, et contrôles omis après échec DB tout en gardant le délai 4 s et HTTP 503. Les tests locaux rapportés (25/25) ne remplacent pas la CI.

**Branche documentaire antérieure #346.** Son base est `62508bb3`, maintenant derrière 3 commits et divergente (4 commits ahead / 3 behind) par rapport à main `5c188156`. Ses modifications touchent WORKLOG, AGENT_HANDOFF et PROGRESS également modifiés depuis. Ne pas fusionner #346 directement ni réécrire son historique ; cette reprise repart de la nouvelle tête main sur une branche docs distincte.

**Sondes publiques de cette reprise.** Ouverture web de `/api/release`, `/api/health` et `ecrans.on2go.ca` : URL inaccessible via cet outil. `curl` depuis cet environnement échoue avant HTTP (exit 6, résolution DNS impossible) pour les trois hôtes. Aucun statut HTTP/SHA live n'est certifié par ces sondes. Ce défaut de résolution local ne prouve pas une panne DNS générale. Dernier relevé opérateur consulté dans #46 : le 10 décembre à 19 h 25 min 55 s HNE, `/api/release` servait encore `7aaee938f88cbe80bec84d81681bc35288ff971f` alors que la cible vérifiée était `62508bb3`; la santé avait répondu 7/7 à 19 h 25 min 35 s, mais la vérification complète a rencontré délai / réponse non JSON / 503. Le relais avait répondu 503 aux relevés précédents. Ces données sont des observations opérateur horodatées, pas une nouvelle mesure de cette session.

**Portes fonctionnelles.** Dernier inventaire documenté : 0/18 écrans (pas de nouvelle mesure de cette reprise). DoorDash : réapplication sur l'intégration existante réservée à Matt. Uber : `invalid_scope` / droit `eats.store` manquant pour les 7 liaisons au dernier relevé. Skip : JET Connect et `posLocationId` non confirmés. Clover : pas de reçu physique de cuisine. Aucune commande réelle, aucun achat/paiement, aucun changement de routage, secret, compte, profil, écran ou déploiement manuel. Drive : aucun connecteur Google Drive disponible dans cette session ; aucune écriture Drive effectuée.

**Prochaines actions vérifiables.**
1. Attendre la conclusion des workflows push de main `5c188156` et des workflows #349 ; lire les jobs exacts.
2. Après CI verte de #349, réconcilier son diff avec main `5c188156` en préservant les changements #347, puis relancer CI/image sur la composition exacte ; pas de fusion avant ce contrôle.
3. Dans un réseau autorisé, lancer `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 5c1881560171c4d0fdaa6cba7ab6eba2aaad091a` et obtenir release = SHA exact + santé 200 stable + parcours publics.
4. Après accès au PC existant, `Find-Screens` puis `Status-Screens -EvidenceJson` en lecture seule ; obtenir 18/18 et les preuves caisse/cuisine.
5. Garder #341/#342 en brouillon jusqu'à réconciliation et revue ; Matt seul pour DoorDash Re-apply. Ne pas envoyer le courriel de fin avant 100 % des preuves LIVE et cuisine.

— signé : GPT-6 @ ChatGPT mode Chat · 10 décembre 2026 19:35 HNE


## Complément vérifié — PR documentaire

La note est publiée dans [PR #350](https://github.com/takatakca/foodhubca/pull/350), brouillon documentaire basé sur `5c1881560171c4d0fdaa6cba7ab6eba2aaad091a`, 9 commits ahead / 0 behind et cinq fichiers modifiés. L'ancienne PR #346 a été fermée le 11 décembre à 00:33:49 UTC, sans fusion, avec commentaire de remplacement par #350. Aucun contenu runtime ni production modifié. — GPT-6 @ ChatGPT mode Chat · 10 décembre 2026 19:36 HNE
