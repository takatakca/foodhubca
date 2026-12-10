# Runbook LIVE — 18 sessions marchandes et preuve Clover/cuisine
2026-12-10 — protocole documentaire, aucune exécution LIVE. Objectif 8 DoorDash + 6 Uber Eats + 4 Skip. Les codes ci-dessous sont des identifiants de contrôle, PAS des IDs de production ni des affectations inventées.

## Préconditions et arrêt
MATT-01 : reçu Re-apply sur ON2GO Hub existant, puis preuve écrite d'autorisation Marketplace pour le chemin concerné. MATT-02 : Opera connecté, Allow AI connection. MATT-03 : accès au PC Windows existant, sans réinstallation. Coolify et Clover : session autorisée en lecture seule requise. Ne jamais contourner un accès, cliquer une approbation, modifier une affectation, activer la capture, créer une commande, rejouer un événement ou provoquer du trafic. Attendre une commande commerciale naturelle sur un chemin déjà autorisé. Si aucune commande, laisser E6–E8 en attente. Ne jamais utiliser Po Poulet NDG DoorDash 27982486 comme test; conserver NDG_6284 → SAINT_LEONARD. Si un compte protégé figure dans le périmètre, observer uniquement les preuves existantes autorisées, sinon bloqué. Pas de double chemin Clover. Aucun secret, cookie, données client, adresse privée, reçu brut ou identifiant marchand réel dans GitHub public.

## Phase A — inventaire et release
1. Sur le PC existant, même compte Windows, utiliser le checkout approuvé; exécuter Find-Screens.ps1 -AsJson. Si not_found/inconclusive ou plusieurs racines ambiguës, arrêter sans installer. Résoudre la racine réelle et kit.json; lire uniquement la liste des slots, screensFile, provider et état des processus, conserver profils et ports. Consigner heure UTC, version outil, racine masquée et nombre réel.
2. Lire le reçu Coolify de la ressource existante : identifiant privé, SHA complet, état, heure, image et volumes existants; comparer GET /api/release et /api/health au SHA attendu, vérifier hub et vue relais. Aucun redéploiement. Si SHA divergent ou état non sain, ne pas certifier LIVE.
3. Observer physiquement chaque association PC slot / FoodHub screen / tablette (thisDevice dans GET /api/foodhub/devices depuis tablette authentifiée). Créer pairs.json privé avec pcScreenId, screenId, deviceId, witnessedAt ISO 8601. Ne pas supposer que 18 comptes = 18 tablettes physiques; si plusieurs comptes par tablette ou nombre différent, documenter la topologie réelle et ne pas fabriquer des associations.
4. Exporter GET /api/foodhub/screens et /api/foodhub/devices depuis console autorisée immédiatement avant capture PC, fichiers privés screens.json/devices.json. Exécuter sur PC :
```powershell
& (Join-Path $checkout 'deploy/screens/windows/Find-Screens.ps1') -AsJson
$capture = & (Join-Path $checkout 'deploy/screens/windows/Status-Screens.ps1') -Root $screenRoot -EvidenceJson
if ($LASTEXITCODE -ne 0) { throw 'PC capture unavailable' }
$capture | Set-Content -LiteralPath pc.json -Encoding UTF8
node (Join-Path $checkout 'deploy/screens/verify-pairs.mjs') --pc pc.json --screens screens.json --devices devices.json --pairs pairs.json --expected 18
```
Utiliser --expected 18 seulement si 18 associations distinctes effectivement observées; sinon utiliser le nombre réel de paires autorisées et garder la certification des 18 comptes séparée. Le flag existe dans le code main; défaut 16. Exit 0 = associations vérifiées uniquement; 1 = écarts; 2 = entrée invalide. PC observation et heartbeat relais <=120 s, tablette <=90 s; après réaffectation toutes observations postérieures à confirmation. Horloges synchronisées. Aucun clic de confirmation dans ce mandat.

## Phase B — registre des 18 lignes
| Contrôle | Fournisseur | Slot / screen / device réels (privé) | Compte / store / cuisine / Clover (privé) | Preuves | État |
|---|---|---|---|---|---|
| DD-01 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-02 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-03 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-04 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-05 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-06 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-07 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| DD-08 | DoorDash | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| UE-01 | Uber Eats | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| UE-02 | Uber Eats | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| UE-03 | Uber Eats | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| UE-04 | Uber Eats | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| UE-05 | Uber Eats | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| UE-06 | Uber Eats | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| SK-01 | SkipTheDishes | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| SK-02 | SkipTheDishes | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| SK-03 | SkipTheDishes | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |
| SK-04 | SkipTheDishes | À relever | À relever | E1–E8 propres à cette ligne | BLOQUÉ / 0 |

Affecter chaque ligne une seule fois après inventaire, sans renommer ni déplacer les profils. Compte/store distinct selon périmètre approuvé; doublon ou identité ambiguë = HOLD. Pour chaque ligne créer un dossier privé portant son code et les huit pièces ci-dessous; les preuves d'une autre ligne ne comptent pas.

## Phase C — E1 à E8, à répéter pour CHAQUE ligne
| Pièce | Capture exacte (privée, expurgée) | Critère PASS |
|---|---|---|
| E1 | Extrait kit.json et manifeste, slot/provider, config locale, version outil, UTC | slot existant, unique, provider attendu, profil conservé |
| E2 | pc.json ligne correspondante, observedPlatform/observedAt, browser/agent/port booléens | trois booléens vrais, provider observé concordant, <=120 s |
| E3 | captures portail marchand déjà connecté montrant compte/store et adresse commerciale, UTC; autorisation fournisseur documentée | bon compte, bon store, pas login_required, autorisation du chemin; aucune approbation cliquée |
| E4 | screens.json/devices.json, pairs.json, résultat comparateur, affectation et bindingRevision si disponible | association unique, heartbeat relais <=120 s/tablette <=90 s, aucune confirmation en attente, mapping actuel concordant |
| E5 | vue autorisée mapping store→brand→kitchen→Clover merchant/register, preuve connexion Clover et chemin unique | identité exacte, tenant isolé, destination correcte, aucun double chemin, aucun changement |
| E6 | commande naturelle déjà reçue : référence pseudonymisée stable, horodatages portail et FoodHub, statut et événements corrélés | même commande, même store, réception réelle FoodHub, pas de capture activée pour le test |
| E7 | reçu Clover existant en lecture seule, référence pseudonymisée corrélée, merchant/register, lignes et totaux rapprochés, recherche doublon | exactement une commande Clover sur destination prévue, aucun doublon ou paiement déclenché par test |
| E8 | preuve ticket physique de cette commande dans cuisine prévue, heure, acquittement opérateur autorisé | impression réellement observée et corrélée, pas simple statut logiciel |

Pour DoorDash vérifier autorisation Marketplace existante et statut de réapplication; Uber vérifier compte restaurant et portail commandes; Skip vérifier compte restaurant et vue commandes active (JET/activation si applicable, sans créer de compte). Si Android ou saisie manuelle, identifier le chemin réel; ne pas présenter une saisie manuelle comme capture automatique. Aucun accès ou autorisation = BLOCKED; preuve absente = PENDING; contradiction = FAIL/HOLD; PASS seulement E1–E8 + release cohérente. Une session connectée sans commande réelle est SESSION OBSERVÉE, pas LIVE certifiée. Ne pas forcer rechargement, redémarrage, commande, impression ou paiement. Si reçu incertain, ne pas rejouer; conserver références et escalader.

## Phase D — clôture
Pour chaque ligne : opérateur, UTC, SHA release, E1–E8 PASS/PENDING/FAIL/BLOCKED, références privées, raison et prochaine action. Vérifier compte unique et aucune réutilisation de preuve d'une autre commande. Compter uniquement lignes entièrement PASS par fournisseur. GitHub public : codes anonymes, compteurs, SHA, états et blocages; Drive privé : références expurgées avec droits restreints, jamais secrets. 18/18 seulement si 8+6+4 PASS, preuve Clover/cuisine individuelle et release cohérente. Sinon NON FINALISÉ. Revue humaine avant toute activation ultérieure. 
