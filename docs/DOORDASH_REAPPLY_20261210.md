# DoorDash Developer — réapplication de l'intégration existante FoodHub

Date : 10 décembre 2026 (HNE)
Statut : BLOQUÉ — réapplication non soumise ; authentification et action propriétaire requises.
Périmètre : compte Developer existant, organisation « FoodHub By Takatak », intégration Marketplace affichée historiquement sous le nom « ON2GO Hub ». Ne pas créer de nouveau compte, d'organisation ou d'intégration. Ne pas changer l'architecture FoodHub → Clover.

## 1. Avis reçu et preuve
- Gmail : no-reply@doordash.com ; sujet « Your DoorDash integration has been set to Inactive » ; reçu le 2026-12-10 à 06:26:57 UTC (01:26:57 HNE), à ooeuf.ca@gmail.com ; message id 1a25ea235f66e13b.
- DoorDash indique : « Your DoorDash integration account has been set to Inactive due to inactivity and/or no record of previous approval from DoorDash. You can re-apply for the same integration at any time within your Developer Portal. If you believe this reset was made in error, please reach out to Support to escalate the issue. »
- Cela confirme INACTIVE et invite à réappliquer. Cela ne confirme ni rejet définitif ni réapplication.

## 2. Identification de l'existant — sources historiques croisées
- L'email « Welcome to DoorDash Developer » du 2026-10-07 a été envoyé à takatak.ca@gmail.com et confirme la création du compte Developer (message 1a115b6fa6caebfc).
- Le dossier DoorDash #774335185, reçu le 2026-10-16 sur takatak.ca@gmail.com, contient le Developer UUID a0fbcfe3-ff6d-4ffe-b771-eaee7fa1a9d1, l'organisation FoodHub By Takatak et précise que Marketplace (restaurants) doit être routé à l'équipe Marketplace. Ce ticket est Drive / Demo and Production Access et n'est pas une preuve d'approbation Marketplace.
- La demande Marketplace initiale est référencée dans les échanges comme case #773992195 (Integration Request / partner technical team) et #773996428 (FoodHub integration review).
- L'email du 2026-11-30 à DoorDash rappelle l'organisation FoodHub By Takatak, FoodHub, les commandes multi-marques et le routage vers Clover (message 1a22e42b67b54843).
- Le dépôt main 7aaee938f88cbe80bec84d81681bc35288ff971f contient l'intégration DoorDash Marketplace : lib/foodhub/adapters/doordash.ts, lib/foodhub/doordash/onboarding.ts, lib/foodhub/webhooks/doordash-sandbox.ts et les documents DOORDASH_SANDBOX.md, PARTNER_OUTREACH.md, DOORDASH_BULK_INTEGRATION.md, INTEGRATION_PLATFORM.md, GO_LIVE_CHECKLIST.md, CLOVER_BACKEND_FINAL.md.
- Les notes confirment un accès sandbox antérieur pour FoodHub By Takatak et une intégration de test nommée ON2GO Hub. Elles ne prouvent pas que la demande Marketplace est actuellement approuvée ni qu'un accès production existe.

## 3. Actions effectuées
1. Recherche Gmail dans les comptes connectés TAKATAK, MATT TAKATAK, compte personnel et OOEUF ; avis DoorDash exact trouvé dans OOEUF et lu.
2. Lecture des emails historiques DoorDash Developer, dossier #774335185 et fil support #773990954 / FoodHub.
3. Relecture des documents GitHub de partenariat, onboarding en lot, sandbox, architecture Clover et checklist go-live.
4. Vérification d'accès portail : aucun onglet Developer Portal déjà ouvert ; Opera Browser Connector retourne « Browser not connected ». Cette conversation ne fournit pas de contrôle navigateur interactif du portail.
5. Aucune soumission, aucun nouveau compte/intégration, aucune modification d'identifiants, clé, secret, code, architecture, déploiement, webhook ou commande réelle.

## 4. Procédure exacte dans le portail existant
URL : https://developer.doordash.com/
1. Se connecter au compte Developer existant (welcome email à takatak.ca@gmail.com), puis à l'organisation « FoodHub By Takatak ».
2. Retrouver l'entrée Marketplace Restaurant existante, historiquement nommée ON2GO Hub ; confirmer l'identité par organisation, nom et Developer UUID si affiché.
3. Utiliser Re-apply / Apply for access sur CETTE entrée existante. Ne pas créer de nouvelle application, compte, organisation ou intégration.
4. Reconfirmer Marketplace Restaurant (pas Drive, Retail ou Reporting) si demandé ; conserver ON2GO Hub et l'organisation existante.
5. Compléter seulement les champs obligatoires avec les informations documentées. Ne pas inventer activité, approbation, volume, certification ou accès production. Ne pas accepter de frais, contrats ou conditions juridiques sans validation propriétaire.
6. Soumettre et conserver la confirmation, état exact, horodatage, numéro de demande et actions requises.
7. Si l'entrée existante ne peut être réappliquée ou si le portail impose une nouvelle demande, arrêter et demander l'escalade Support en citant l'avis, l'organisation, le nom ON2GO Hub et les dossiers #773992195 / #773996428. Ne pas créer une deuxième intégration sans décision du propriétaire.

## 5. Contrôle anti-inactivité et approbation
- Suivi automatisé quotidien demandé : nouveaux emails DoorDash Developer / Marketplace, notifications de demande, demandes d'information, approbation et changements de statut ; alerter lorsqu'un changement ou une action propriétaire est nécessaire.
- Le suivi quotidien ne remplace pas une activité réelle dans le portail et ne peut pas réinitialiser le statut. Ne jamais générer de faux appels API, fausses commandes, fausse approbation ou trafic artificiel.
- Après soumission, consigner chaque preuve datée : demande soumise, numéro de dossier, activité authentique du portail, réponse DoorDash, demande de certification, approbation écrite, activation production et credentials délivrés.
- Prévoir une revue humaine hebdomadaire pendant l'attente ; demander au TAM la fréquence d'activité requise. Aucun identifiant ni secret dans GitHub, Drive, tickets ou chat.

## 6. Blocage propriétaire — une ligne
Matt doit se connecter au compte DoorDash Developer existant (welcome email takatak.ca@gmail.com), ouvrir « FoodHub By Takatak » et soumettre Re-apply sur l'entrée Marketplace / ON2GO Hub existante ; aucune action portail n'a été possible sans cette session propriétaire authentifiée.

## 7. État honnête
- Compte Developer existant identifié : oui, historiquement.
- Organisation FoodHub By Takatak identifiée : oui.
- Intégration historique ON2GO Hub identifiée : oui.
- Avis INACTIVE confirmé : oui.
- Réapplication soumise : non.
- Approbation DoorDash : non prouvée.
- Production / provider_type production : non prouvés.
- Architecture FoodHub → Clover : inchangée.
- Mission : NON TERMINÉE — en attente de la connexion et de la soumission propriétaire.

— signé : GPT-6.2 @ ChatGPT mode Chat · 2026-12-10

## Reprise 2026-12-10 07:06 HNE
Cinq boîtes Gmail vérifiées depuis l'avis 01:26:57 : aucune nouvelle réponse officielle DoorDash trouvée. #341 et #342 ouvertes, draft, non fusionnées, mergeable=true; CI non certifiée. #105 fermée, commentaires accessibles, checkpoint 7585399105. Drive mis à jour. Matt : Re-apply ON2GO Hub existant, reconnecter Opera, rendre accessible PC Windows relay existant. Puis Find-Screens, Status-Screens -EvidenceJson, manifeste/reçu Coolify, diagnostic portail, certification 18 sessions (0/8 DoorDash, 0/6 Uber, 0/4 Skip) et cuisine. Aucun déploiement, achat, trafic artificiel, commande ni nouvelle intégration. Projet NON FINALISÉ.


2026-12-10 07:58 HNE — reprise FOODHUBCA. Notes ciblées R28/R29/07:06 relues GitHub et Drive (pas intégralité du journal). GitHub et Drive accessibles. Gmail 5/5 requêtes from:doordash.com after:1796904360 (07:06 HNE) : zéro résultat. PR #341 HEAD b83ca991b5f627fd3f90f917ea9142d2f11b760d, #342 HEAD 6077db9e4a9c58c6834321a6ad7ddfcd94d39aea avant notes; ouvertes draft non fusionnées mergeable=true, base 7aaee938f88cbe80bec84d81681bc35288ff971f; CI non vérifiée. #105 fermée. Opera retest direct UNAVAILABLE Browser not connected; Browser list_tabs UNKNOWN originating browser context required. Recherche connecteurs Coolify/Hetzner/SSH/Windows : aucun pertinent trouvé, aucune session opérateur; pas de lecture serveur possible. Sondes web /api/release, /api/health, ecrans.on2go.ca et /hub : URL inaccessible via outil, aucun statut HTTP ni SHA; pas preuve de panne. Documentation EXISTING_PC_RELAY relue : Find-Screens -AsJson puis Status-Screens -Root racine réelle -EvidenceJson non exécutables sans PC existant; kit.json/manifeste, reçu Coolify, console authentifiée non vérifiés. 18/18 jalons marchands non certifiés (DD 0/8, Uber 0/6, Skip 0/4), aucune nouvelle preuve individuelle, Clover/kitchen non certifiés. Matt : Re-apply existant ON2GO Hub, réactiver Allow AI connection Opera, rattacher PC Windows existant. Aucun déploiement, achat, merge, trafic artificiel, changement architecture. Prochaine étape : obtenir accès existant, exécuter les deux scripts en lecture seule, rapprocher manifeste, screens/devices, reçu Coolify et preuves individuelles. NON FINALISÉ.
