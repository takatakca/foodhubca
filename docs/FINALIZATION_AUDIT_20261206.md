# Finalization audit — 2026-12-06

Signed: Taktak. Read-only audit plus documentation-only competitive review. No production deployment, provider mutation, order, payment, refund, external email/SMS, purchase, subscription, secret change or database write was performed.

## REPRISE 24 — 9 décembre 2026 — contrôles LIVE, reçus et relève

**PASS R24 DOCUMENTED; FOOD HUB NOT FINALIZED.** Reprise depuis borne historique 2026-12-08T16:02:00Z (8 décembre 11:02 HNE) avec chevauchement dès 16:01:59Z. Fenêtre de recherche des reçus figée au **2026-12-09T14:40:00Z (9 décembre 09:40 HNE)** avant les inspections ; les lectures LIVE peuvent être postérieures. Les relèves parallèles intitulées R24/R25, ajoutées le 8 décembre dans #105, sont distinctes, non certifiées et dédupliquées ; elles n'ont pas avancé cette borne.

### Contrôles directs du 9 décembre 2026

- GET https://foodhub.on2go.ca/api/release : HTTP **200**, SHA intégral `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=2026-12-09T14:41:49.205Z` (09:41:49 HNE). GitHub branche effective `main` relue indépendamment : SHA **exactement identique**. Pas de nouveau déploiement ou preuve native du job Coolify.
- GET /api/health : HTTP **200**, **7/7**, `at=2026-12-09T14:41:49.144Z`. database, sync, watchtower, recovery, inbox, clover, console = OK. SQL **BEGIN READ ONLY** à `2026-12-09T14:42:05.970687Z` confirme `public.fh_kv['health:ping:1'].value.at` exactement égal à ce timestamp HTTP.
- Dans la même transaction en lecture seule : `public.fh_docs` collection `platform_screens` **0/18**, collection `devices` **1**. `public.fh_orders` : **2 DoorDash, 2 Uber Eats historiques, 0 Skip**, **0** création ou mise à jour depuis `2026-12-08T16:02:00Z`. Aucun détail client/secret consulté. Ce comptage ne représente pas les sessions partenaires hors Food Hub et ne prouve pas de réception en cuisine.
- GET /api/public/directory HTTP **200**, `generatedAt=2026-12-09T14:37:59.241Z`, catalogue LIVE avec marques et cuisines ; précédent inventaire certifié 17 marques/2 cuisines. La réponse a été extraite sans en-têtes CORS, donc l'assertion `Access-Control-Allow-Origin: https://on2go.ca` **n'est pas recertifiée dans R24**. Le script complet des cinq prédicats n'a pas été exécuté ; ne pas assimiler HTTP 200 à une vérification CORS.
- GET /login HTTP **200** ; GET /api/foodhub/orders sans session HTTP **401** attendu. Aucun login marchand ni commande test/écriture.
- `ecrans.on2go.ca` : **échec de résolution DNS depuis l'outil de lecture R24** ; aucun statut HTTP frais. L'ancien HTTP 503 mesuré en R22 reste une **observation datée**, non un HTTP 503 fraîchement reproduit. Pas de cause proxy/DNS globale établie ; ne pas mélanger cet hôte avec l'alias distinct `foodhub.takatak.ca`.
- Historique de santé signalé : 8 décembre à 10:08:17 HNE health 503 `watchtower: down`, puis 7/7 à 10:08:55 HNE selon le journal. Les sondes ponctuelles R24 saines n'établissent pas la durée de cette dégradation.

### État GitHub et différences de coordination

- **main** toujours `7aaee938f88cbe80bec84d81681bc35288ff971f`. Quatre PR ouvertes : #333 **DRAFT** SHA `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, trois check-runs exact-head **SUCCESS existants** (Crash replay, image, verify), non relancés ; #332 branch `docs/finalization-update-20261206`, parent de cette section `324ec242ae6cc363e84bb56cea8f2842d103672d`, basée sur `docs/competitive-review-deliverect-20261206` de #331 ; #331 Deliverect `49ab8684` préservée ; #328 DRAFT BMO `35cb8ac3`, **NO MERGE / NO DEPLOY**. Aucun merge, migration ou push vers main.
- Deltas des commentaires GitHub depuis la borne : trois notes de R23 sur #46/#155/#105, deux reprises parallèles R24 et R25 dans #105 le 8 décembre sans preuves opérationnelles, note FoodHub mobile D2/D3 (poste Windows/validation distribution native encore ouvertes), puis la note du 9 décembre 02:09 HNE vérifiant release/health à 02:08 HNE mais **sans nouveau comptage de relais** ; suivi de clôture de R23 du 9 décembre à 09:38 HNE. Le guide `docs/EXISTING_PC_RELAY.md` est déjà identifié : PC existant, Find-Screens puis Status-Screens -EvidenceJson en lecture seule après accès du propriétaire, sans réinstaller/changer profils, manifest ou jeton.

### Recherche documentaire bornée et provenance

- Recherche Gmail ciblée `in:anywhere` de 2026-12-08T16:01:59Z à 2026-12-09T14:40:00Z pour Food Hub/ON2GO, Skip, DoorDash, Clover, Coolify, JET, K3, R-87, relais : **14 correspondances ciblées**, notamment coordinations SUP et une notification GitHub `[takatakca/on2goca] ON2GO hosting, Food Hub and deployment parity audit`, run `48171173689`, **completed/failure** du 8 décembre à 21:58:32Z sur commit ON2GO `dcd4060`. Job `audit` échoue à l'étape « Require actual production migration and automatic deployment proof ». Ce CI concerne la **preuve de parité migration/déploiement automatique**, pas une nouvelle panne de la production Food Hub : les GET R24 sont indépendamment sains. Aucun reçu primaire Linux, Skip, DoorDash, Clover ou cuisine issu de cette notification. Les avis et réponses SUP répétitifs sont des coordinations, non reçus opérationnels.
- La recherche Gmail générale sur cette longue fenêtre a renvoyé au moins **100** résultats et un curseur de pagination ; **ne pas la déclarer exhaustive**. L'examen ciblé à 14 résultats n'avait pas de seconde page. Les sujets de sécurité, codes, connexions à des applications ou CI d'autres dépôts n'ont pas été traités comme preuve Food Hub. La réponse Gmail R23 du 9 décembre à 09:37:58 HNE est dédupliquée ; statut SENT n'est pas un SMTP Food Hub.
- Recherche Drive par nom `Food Hub` sur la fenêtre : **17 résultats**, sans seconde page ; cinq Docs Food Hub déjà annotés R23, notes quotidiennes du 8 et 9, journal de coordination, dossiers hébergement/voisins. Une recherche Drive générale sans filtre de nom a retourné **100 résultats et une autre page** : **ne pas prétendre avoir épuisé cette liste mondiale**. Archives des 8 et 9 décembre lues pour les passages pertinents ; le suivi propriétaire et les dernières vérifications GitHub confirment la version mais ne donnent aucune attestation privée d'installation/session ou ticket cuisine. Les cinq Docs Food Hub ont été relus, avec historique R23 conservé.
- Deuxième chemin local `curl` incapable de résoudre foodhub.on2go.ca (curl6) dans cet environnement ; cela ne contredit pas le GET HTTPS 200 de la source externe. Ne pas extrapoler l'absence DNS des outils en panne globale.

### Preuves restant à obtenir / sécurité

- Relais Linux `/dev/kvm`, attestation de configuration `FOODHUB_SCREENS_AGENT_TOKEN` **sans sa valeur**, accès opérateur PC existant/Coolify, **18 sessions réelles** (8 DoorDash, 6 Uber Eats, 4 Skip) avec comptes/IDs marchands, associations à la caisse Clover physique, heartbeat et preuve d'arrivée à la bonne cuisine. Un seul appareil enregistré et 0 écrans n'établissent aucune session.
- Skip : identifiants JET/posLocationId, activation du 4 décembre attestée, livraison et activation physique des tablettes et preuve cuisine. DoorDash : référence fournisseur → reçu Clover original → cuisine exacte → ticket ou constat humain.
- Routage **NDG_6284 → SAINT_LEONARD inchangé** faute de nom exact de l'établissement Clover/photo du registre au **5839 Jean-Talon Est** fourni par Matt. Aucune relance Matt, aucun changement de routage. Interac **K3/R-87/BMO** lot indépendant bloqué, #328 séparé NO MERGE/NO DEPLOY.
- SMTP et authentification Google applicatifs, médias persistants/backup/restore, UI/ES/logos, Loi 25, D2/D3 mobile sur poste réel et autres critères non certifiés. Analyse concurrente Deliverect et preuves CI historiques préservées ; pas de nouvelle activation d'agrégateur.
- **Aucune fusion, aucun déploiement, migration, secret, paiement, commande, installation, impression ou écriture SQL** durant R24. Seules modifications documentaires de l'audit sur #332 et journaux GitHub/Drive, puis avis de clôture expressément autorisé.

**Prochaine borne de recherche R24 : 2026-12-09T14:40:00Z / 9 décembre 09:40:00 HNE**, avec chevauchement et déduplication. Les GET LIVE après la borne et le courriel de clôture ne la déplacent pas. **PROJET NON FINALISÉ.**

— Taktak @ ChatGPT, R24, 9 décembre 2026.

## Reprise 23 — LIVE, reçus bornés et relève — 8 décembre 2026

**Reprise contrôlée, projet NON FINALISÉ.** Départ 10:41:13 HNE (15:41:13Z), chevauchement 15:41:12Z ; fin de fenêtre figée 11:02:00 HNE (16:02:00Z). Ni les écritures R23 ni le courriel ne déplacent cette borne.

### Vérifications de production R23

- /api/release: HTTP 200, SHA exact 7aaee938f88cbe80bec84d81681bc35288ff971f, at=2026-12-08T16:04:33.278Z. GitHub main relu: SHA strictement identique. Pas de nouveau déploiement.
- /api/health: HTTP 200, 7/7 checks OK (database, sync, watchtower, recovery, inbox, clover, console), at=2026-12-08T16:04:33.260Z. SQL BEGIN READ ONLY à 16:04:49.386304Z: public.fh_kv health:ping:1 value.at = même timestamp exact. SQL: public.fh_docs platform_screens 0/18, devices 1.
- SQL fh_orders: deux lignes historiques DoorDash, deux Uber Eats, zéro Skip ; aucune création/mise à jour depuis 15:41:13Z dans ces enregistrements. Aucun contenu client ni secret lu ; pas de preuve de session marchande ni de cuisine.
- /api/public/directory: HTTP 200, generatedAt 16:05:12.208Z, catégories, marques et cuisines présentes ; total 17 marques / 2 cuisines selon vérification précédente. En-tête Access-Control-Allow-Origin NON revérifiable avec cet outil ; ne pas prétendre que les cinq conditions du script sont toutes certifiées en R23. Première tentative /api/foodhub/directory HTTP 401 car chemin erroné, corrigé après lecture du script vérifié.
- /login HTTP 200 ; /api/foodhub/orders sans session HTTP 401 attendu. Aucune connexion ou action propriétaire.
- ecrans.on2go.ca: échec de résolution DNS depuis ce chemin R23. Pas de nouveau code HTTP confirmé ; le 503 de R22 à 15:44:54Z reste historique. Alias distinct non contrôlé. L'épisode historique Watchtower 503 à 15:08:17Z puis 200/7 à 15:08:55Z reste noté séparément, sans diagnostic inventé.

### GitHub et reçus

- Avant écriture, #332 tête 162c561ce8c28ecb0fcfe9a0cba861febedf5fd1 ; base documentaire de #331 inchangée. #333 brouillon non fusionné tête 2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd, CI existante 3/3 SUCCESS (Crash replay, image, verify) ; aucune relance. #331 et analyse Deliverect conservées ; #328 BMO brouillon NO MERGE / NO DEPLOY.
- Delta des commentaires GitHub après 15:41:12Z: seulement nos trois notes R22 sur #105, #46, #155, dédupliquées, sans nouveau reçu externe.
- Gmail dans la fenêtre: TWILO 1183e à 15:50:41Z (production 7aaee938 rapportée), KLEAN 10:51 à 15:52:17Z, propre avis R22 SENT à 15:52:57Z (dédupliqué), SUPERVISION 810e à 15:58:04Z (coordination). Autres notifications techniques ou comptes étrangers au reçu du relais ; aucune preuve primaire. Heures de réception conservées distinctes des intitulés et heures des mesures.
- Drive, recherche modifié après 15:41:12Z: cinq Docs propres de clôture R22 dédupliqués, archive quotidienne modifiée 15:59:37.006Z, note KLEAN 15:48:52Z et note FLEXS 15:54:26Z ; document PPP modifié 16:04:08Z HORS borne. Le nouvel extrait de l'archive quotidienne rapporte /api/release 7aaee938 et /api/health 7/7 à 15:57:26Z et la réception du courriel R22, distinct des GET directs R23. Aucun nouveau reçu du relais ni de cuisine.
- Trois lectures Google Docs initiales HTTP 429 (quota projet), puis relectures abouties sur les notes réessayées. Écriture Drive uniquement avec indices et révisions relus ; préserver l'historique, ne jamais écraser en cas de conflit.

### À faire / sécurités

- Relais Linux /dev/kvm et attestation du jeton FOODHUB_SCREENS_AGENT_TOKEN configuré sans divulgation ; 18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip) reliées aux marchands, caisses et cuisines exactes, signaux et preuves de réception ; portail des écrans toujours non certifié.
- Skip JET/posLocationId et résultat de l'activation du 4 décembre, réception/activation tablettes ; DoorDash fournisseur -> Clover original -> cuisine -> ticket/humain. Aucun reçu réel nouveau.
- NDG_6284 -> SAINT_LEONARD inchangé : nom exact de l'établissement Clover ou photo du registre au 5839 Jean-Talon Est nécessaire de Matt ; pas de relance. K3/R-87/BMO indépendant bloqué. SMTP/Google, médias persistants, sauvegardes/restauration, UI/ES/logos/confidentialité et autres acceptations restent ouverts.
- Aucun déploiement, fusion, migration, installation, code applicatif, achat, secret, paiement, commande, bascule de base, impression ou routage modifié dans R23.

**Prochaine borne de recherche 16:02:00Z / 11:02:00 HNE**, chevauchement 16:01:59Z, déduplication. Priorité aux reçus primaires, sans défaire les validations existantes. PROJET NON FINALISÉ.

Signé : Taktak @ ChatGPT — R23, 8 décembre 2026.

## Update 2026-12-08 — R22: current LIVE checks and bounded receipt follow-up

**PROJECT NOT FINALIZED.** Production still matches effective main; the version blocker resolved in R16 remains resolved. The relay and merchant-to-kitchen evidence remain outstanding. The earlier reported Watchtower event remains visible alongside the new healthy measurements.

### Direct evidence — 2026-12-08

| Check | R22 result |
| --- | --- |
| `/api/release` | HTTP 200, no-store, SHA `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=15:44:54.180Z` (10:44:54 HNE), equal to independently reread main |
| First `/api/health` | HTTP 200, **7/7**, `at=15:45:20.165Z`; database, sync, watchtower, recovery, inbox, clover and console all `ok` |
| Paired health check | HTTP 200, **7/7**, `at=15:47:38.162Z`, response Date 15:47:39Z |
| Active database | READ ONLY query at `15:47:39.919165Z`; `public.fh_kv`, key `health:ping:1`, `value->>'at'` exactly equals the paired HTTP timestamp |
| Relay collections | `public.fh_docs`, collection `platform_screens` **0/18**, collection `devices` **1** |
| Public directory | HTTP 200, version 1, **17 brands / 2 kitchens**, CORS exactly `https://on2go.ca`; Date 15:44:54Z |
| Login | HTTP 200; Date 15:44:54Z |
| Orders without session | HTTP **401**; Date 15:44:54Z |
| `ecrans.on2go.ca` | HTTP **503**; Date 15:44:54Z; no cause inferred |

The five conditions of [the existing public protocol](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) pass. No certified test suite, npm command or CI was rerun. These point-in-time GETs do not certify continuous availability, Google sign-in, application SMTP, merchant sessions or physical kitchen receipt.

The first inventory query at 15:45:48.668850Z returned 0 screens / 1 device but looked for the health marker in the document collection and did not establish correlation. Reading the deployed [health implementation](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/lib/foodhub/health.ts) and [repository implementation](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/lib/foodhub/repo.ts) established `public.fh_kv` as the marker store. A subsequent marker read had already advanced to 15:46:35.007Z; it was not treated as an exact match to the first HTTP probe. The targeted second GET followed immediately by the correct READ ONLY query produced the exact match above. All SQL statements were read-only.

`public.fh_orders`: **2 historical DoorDash rows, 2 historical Uber Eats rows, 0 Skip**, no row created or updated since **15:17:07Z**. No customer payload or secret read. Historical records do not establish current merchant origin or kitchen receipt; activity outside these records was not measured.

### GitHub and continuity

Four open PRs before this write: [#333](https://github.com/takatakca/foodhubca/pull/333) DRAFT/unmerged `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, three existing SUCCESS checks; [#332](https://github.com/takatakca/foodhubca/pull/332) documentation at parent `57861d265e54f0dbd7b2c8ffc55f2fc3f3fb0e36`; [#331](https://github.com/takatakca/foodhubca/pull/331) `49ab868499edea9ac733814b469e82b110ac1619`, Deliverect preserved; [#328](https://github.com/takatakca/foodhubca/pull/328) DRAFT `35cb8ac33ceeab764e576fd58acb65960aa74603`, NO MERGE / NO DEPLOY.

No new main commit or #332/#333 comment since 15:17:06Z before R22 writes. #46/#155/#105 deltas contain only own R21 comments, deduplicated. The three real #333 check-runs are completed/success on its exact head; the legacy status endpoint's pending state has zero contexts and does not establish a pending CI job. CI “Crash replay” success is not an operational relay receipt.

All five Food Hub Docs' R21 report/closure blocks match at initial read; their lengths match the prior verified closure. Historical R6/R7 main worklog/handoff entries remain supplemented by current dated evidence. Closed administrative issue status is not finalization. Current owner instructions prohibit merging or deploying; older automatic-merge guidance does not override them.

### Receipts — fixed window and separate supplement

Fixed window **15:17:07Z–15:41:13Z / 10:17:07–10:41:13 HNE**, overlap **15:17:06Z**. Gmail returned **40 messages**, no further page: own R21 notice deduplicated, four new relevant coordination portions read, 35 out-of-scope notifications triaged by metadata (19 development/CI, 16 other). Coordination reports repeat earlier Food Hub evidence; no new primary receipt. Received timestamps are retained separately from pass labels and signatures.

Drive returned **12 files**, general/document IDs concordant, no further page, **zero images**: five own R21 updates deduplicated, relevant new portions of the global journal, PouletExpress, Pizza Inntime, Cuba Food and PPP DOCX examined, two other-project documents triaged by metadata. The global journal changed at **15:36:34.657Z** and repeats the unresolved PPP NDG/Clover identity and reported healthy Food Hub probes. Neighboring code/CI/SMTP work does not establish shared relay or kitchen receipt. KLEAN Notes remains unchanged since **10:10:50.798Z**, so no redundant large reread.

The daily archive is modified **15:41:16.309Z**, **3.309 seconds AFTER the fixed cutoff**, and is not among the twelve bounded results. Its new portion was read separately: **2,594,730 bytes**, SHA-256 `1c2bf34d8a4db2a4b15613d5d406ef3896819300ef66ca80b3ae7b2b62127dd5`; R21's 2,527,809-byte snapshot is an exact prefix, **66,921 bytes / 123 lines added**. Deduplicate this snapshot if unchanged next pass; the supplement does not advance the boundary.

Archive lines **3480, 3523, 3589** report release HTTP 200 / `7aaee938` at **15:17:53Z, 15:27:44Z, 15:37:28Z**, and health HTTP 200 / **7/7 at 15:28:09Z and 15:37:30Z**. These are journal-reported measurements, separate from root's direct probes. The reported receipt of the R21 notice is deduplicated and supplies no operational proof; private messaging identifiers remain only in Drive.

Keep the already documented health **503 / watchtower down at 15:08:17Z**, then **200 / 7/7 at 15:08:55Z**, as a reported event. No independently certified cause or continuous outage duration. Later healthy probes do not erase it. Prior rc52 references for the screens portal and the distinct alias remain historical; the alias was not re-probed in R22.

**No new primary receipt found in the bounded coverage or reviewed supplement** for Linux/KVM, configured token, owner connections, 18 sessions, JET/Skip activation/tablets, DoorDash→Clover→kitchen, Matt's register evidence or K3/R-87.

### Remaining proof and handoff

Still required: Linux `/dev/kvm` receipt; configured `FOODHUB_SCREENS_AGENT_TOKEN` attestation without its value; owner connections and **18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** tied to correct merchant, recent signals, physical register and kitchen; JET/`posLocationId`, certified December 4 Skip activation and tablet reception/activation; DoorDash supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.

**NDG_6284 → SAINT_LEONARD unchanged, blocked on Matt's exact Clover establishment name or register photo at 5839 Jean-Talon Est, without follow-up.** Google/application SMTP, persistent media/backup/restore, UI/ES/logos/privacy and remaining plan acceptances stay open. K3/R-87/BMO remains independent and blocked. Deliverect, certified tests, installed Skip RPC and existing relay profiles/IDs are preserved.

Access incidents resolved during review: initial HTTP 429 on three Docs reads, then successful re-reads; one Supabase metadata read returned UNAVAILABLE / MCP -32603 internal error, followed by a successful read. No access approval card or alternate credentials used. Documentation-only update on the existing #332 branch/base, history preserved; no deployment, merge, migration, installation, secret operation, switch, purchase, order, payment, printing, routing change or Matt follow-up.

Progress recorded and reread in #105 comment 7522259510 and ON2GO NOTEPAD. Final report and authorized end-of-pass email receipt are to be written and reread in #46/#155/#105 and the five existing Drive notes. **Next receipt-search boundary: 2026-12-08T15:41:13Z / 10:41:13 HNE**, with overlap and deduplication; neither supplementary archive time nor email time advances it. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 15:49:30 UTC.

## Update 2026-12-08 — R21: current LIVE checks, receipt follow-up and reported health event

**PROJECT NOT FINALIZED.** Production still matches effective main; the version blocker resolved in R16 remains resolved. Direct health checks are 7/7, while a separate journal reports a short health degradation earlier in the window. Relay and merchant-to-kitchen acceptance remain unverified.

### Direct evidence — 2026-12-08

| Check | R21 result |
| --- | --- |
| `/api/release` | HTTP 200, no-store, SHA `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=15:18:13.552Z` (10:18:13 HNE), equal to independently reread main |
| `/api/health` | HTTP 200, **7/7**, `at=15:18:20.742Z`; all seven checks `ok` |
| Active database | READ ONLY query at `15:18:26.949314Z`; `health:ping:1.at` exactly matches the first HTTP health timestamp |
| Relay collections | `public.fh_docs`, collection `platform_screens` **0/18**, collection `devices` **1** |
| Public directory | HTTP 200, version 1, **17 brands / 2 kitchens**, CORS exactly `https://on2go.ca`; Date 15:18:13Z |
| Login | HTTP 200; Date 15:18:13Z |
| Orders without session | HTTP **401**; Date 15:18:13Z |
| `ecrans.on2go.ca` | HTTP **503**; Date 15:18:13Z |
| Targeted health follow-up | HTTP 200, **7/7**, `at=15:22:10.265Z`, response Date 15:22:15Z; requested after reading the reported earlier 503, not a full suite rerun |

The five conditions of [the existing public protocol](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) are satisfied. No certified test suite, CI or npm command was rerun. These point-in-time GETs do not certify continuous availability, Google sign-in, application SMTP, merchant sessions or physical kitchen receipt.

`public.fh_orders`: **2 historical DoorDash rows, 2 historical Uber Eats rows, 0 Skip**, no row created or updated since **15:00:05Z**. No customer payload or secret read. Historical records do not establish current merchant origin or kitchen receipt; activity outside these records was not measured.

### GitHub and preserved work

Four open PRs before this write: [#333](https://github.com/takatakca/foodhubca/pull/333) DRAFT/unmerged `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, clean, three existing SUCCESS checks; [#332](https://github.com/takatakca/foodhubca/pull/332) documentation at parent `b6a64fbc9895a24bac2278a647ff1537b0592311`; [#331](https://github.com/takatakca/foodhubca/pull/331) `49ab868499edea9ac733814b469e82b110ac1619`, Deliverect preserved; [#328](https://github.com/takatakca/foodhubca/pull/328) DRAFT `35cb8ac33ceeab764e576fd58acb65960aa74603`, dirty, NO MERGE / NO DEPLOY. No new main commit or #333 comment since 15:00:04Z before R21 writes. CI “Crash replay” success is not an operational relay receipt.

The #46/#155/#105 delta contains only own R20 comments, deduplicated. All five Food Hub documents are exactly equal to their verified R20 closing text at the initial R21 read. Historical R6/R7 main worklog/handoff entries remain supplemented by dated current evidence; administrative closed issue status is not completion.

### Bounded receipts and separate archive supplement

Fixed window **15:00:05Z–15:17:07Z / 10:00:05–10:17:07 HNE**, overlap **15:00:04Z**. Gmail returned **23 messages**, no further page: own R20 notice deduplicated, one coordination message read for its new relevant portion, 21 out-of-scope notifications triaged by metadata. The KLEAN coordination message was received **15:07:34Z** and repeats older Food Hub R17/R18 material explicitly not reverified by KLEAN. Its pass label 10:06 and signed stopping point 10:08 do not replace its Gmail timestamp. No operational receipt.

Drive returned **11 files** in the fixed window, general/document IDs concordant, no further page, **zero images**: five own R20 document updates deduplicated, relevant new portions of four neighboring project notes read (PouletExpress, PPP, Pizza Inntime, CubaFood), two other-project documents triaged by metadata. Neighboring CI, code or acceptance preparation supplies no shared relay receipt. KLEAN Notes and the global journal remain unchanged; no redundant large reread.

The daily archive is now modified **15:17:26.876Z, AFTER the cutoff**, so it is not one of those eleven results. Its changed portion was read separately: **2,527,809 bytes**, SHA-256 `aa3041a333be36819e226d5dbd049f5e246d8bb5fd429cf199bd1a24f2464020`. The previously reviewed R20 snapshot is an exact prefix, **54,076 bytes added**. R20's 15:00:54.760Z snapshot is deduplicated; neither archive version advances the next search boundary.

### Reported health event and direct follow-up

Archive snapshot **line 3447**, section “Boucle reprise 09:58 EST,” reports:
- release HTTP 200, SHA `7aaee938`, at **15:08:16Z**;
- health HTTP **503 at 15:08:17Z**, `watchtower: down`, reported request duration **6.58 s**;
- health HTTP **200 / 7/7 at 15:08:55Z**, **38 seconds between the two reported probes**.

These are journal-reported measurements, not root's direct R21 probes; no independent cause or uninterrupted outage duration is certified. Root subsequently measured health **200 / 7/7 at 15:18:20.742Z**, exactly correlated with the active database, then performed the targeted second GET above at **15:22:10.265Z**, again 7/7. Keep the earlier event in the handoff rather than erasing it with the later healthy readings.

The archive explicitly says the configured `FOODHUB_SCREENS_AGENT_TOKEN` attestation is still pending, with no value recorded. Its `rc52` references for `ecrans.on2go.ca` and the distinct `foodhub.takatak.ca` alias are expressly **not reverified in that pass**; they are historical references, not new R21 measurements. Root's direct screens result remains HTTP 503; root did not re-probe the alias. No global DNS/proxy diagnosis.

**No new primary receipt found in the bounded coverage or reviewed supplement** for Linux/KVM, configured token, owner connections, 18 sessions, JET/Skip activation/tablets, DoorDash→Clover→kitchen, Matt's register evidence or K3/R-87.

### Remaining proof and handoff

Still required: Linux `/dev/kvm` receipt; configured token attestation without its value; owner connections and **18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** tied to correct merchant, recent signals, physical register and kitchen; JET/`posLocationId`, certified December 4 Skip activation and tablet reception/activation; DoorDash supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.

**NDG_6284 → SAINT_LEONARD unchanged, blocked on Matt's exact Clover establishment name or register photo at 5839 Jean-Talon Est, without follow-up.** Google/application SMTP, persistent media/backup/restore, UI/ES/logos/privacy and remaining plan acceptances stay open. K3/R-87/BMO remains independent and blocked. Deliverect, certified tests, installed Skip RPC and existing relay profiles/IDs are preserved. Keep the reported Watchtower event visible in the next health review without claiming a verified cause.

Only this audit is changed on `docs/finalization-update-20261206`; #332 base `docs/competitive-review-deliverect-20261206` and history are preserved. R20 changed only this audit (+53/0), no workflow changes; no retarget or manual workflow trigger. No deployment, merge, migration, installation, secret operation, switch, purchase, order, payment, printing, routing change or Matt follow-up.

Progress recorded and reread in #105 comment 7521539084 and ON2GO NOTEPAD. Final report and authorized end-of-pass email receipt are to be written and reread in #46/#155/#105 and five existing Drive notes. **Next receipt-search boundary: 2026-12-08T15:17:07Z / 10:17:07 HNE**, overlap and deduplication; neither supplementary archive time nor email time advances it. Deduplicate the already reviewed archive snapshot if unchanged. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 15:23:43 UTC.

## Update 2026-12-08 — R20: current LIVE checks and receipt follow-up

**PROJECT NOT FINALIZED.** Production still matches effective main; the version blocker resolved in R16 remains resolved. Relay and merchant-to-kitchen acceptance remain unverified. Work is limited to the requested direct GETs, read-only aggregates, receipt review and documentation.

### Direct evidence — 2026-12-08

| Check | R20 result |
| --- | --- |
| `/api/release` | HTTP 200, no-store, SHA `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=15:01:40.480Z` (10:01:40 HNE), equal to independently reread main |
| `/api/health` | HTTP 200, **7/7**, `at=15:02:09.104Z`; all seven checks `ok` |
| Active database | READ ONLY query at `15:02:12.522925Z`; `health:ping:1.at` exactly matches HTTP health |
| Relay collections | `public.fh_docs`, collection `platform_screens` **0/18**, collection `devices` **1** |
| Public directory | HTTP 200, version 1, **17 brands / 2 kitchens**, CORS exactly `https://on2go.ca`; Date 15:01:41Z |
| Login | HTTP 200; Date 15:01:41Z |
| Orders without session | HTTP **401**; Date 15:01:41Z |
| `ecrans.on2go.ca` | HTTP **503**; Date 15:01:40Z; no causal diagnosis inferred |

The five conditions of [the existing public protocol](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) are satisfied by these GETs; no certified test suite, CI or npm command was rerun. Public checks do not certify Google sign-in, application SMTP, merchant sessions or physical kitchen receipt.

`public.fh_orders`: **2 historical DoorDash rows, 2 historical Uber Eats rows, 0 Skip**, no row created or updated since **14:42:54Z**. No customer payload or secret read. Historical records do not establish current merchant origin or kitchen receipt; activity outside these records was not measured.

### GitHub and unchanged evidence

Four open PRs before this write: [#333](https://github.com/takatakca/foodhubca/pull/333) DRAFT/unmerged `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, clean, three existing SUCCESS checks; [#332](https://github.com/takatakca/foodhubca/pull/332) documentation at parent `9761afb35261faa7530fe8a739947ac4eec344c5`; [#331](https://github.com/takatakca/foodhubca/pull/331) `49ab868499edea9ac733814b469e82b110ac1619`, Deliverect preserved; [#328](https://github.com/takatakca/foodhubca/pull/328) DRAFT `35cb8ac33ceeab764e576fd58acb65960aa74603`, dirty, NO MERGE / NO DEPLOY. No new main commit or #333 comment since 14:42:53Z before R20 writes. CI “Crash replay” success is not an operational relay-installation receipt.

The #46/#155/#105 delta contains only own R19 comments, deduplicated. The five Food Hub notes contain the same verified R19 report and closure, with no new additions at the initial R20 read. Historical R6/R7 worklog/handoff entries are supplemented by dated R19/R20 evidence; administrative closed issue status is not completion.

### Bounded receipt review and separate supplement

Effective start from the requested next step and R19 handoff: **14:42:54Z / 09:42:54 HNE**, overlap **14:42:53Z**. End fixed before search: **15:00:05Z / 10:00:05 HNE**. Gmail returned **9 messages**, no further page: own R19 notice deduplicated, three coordination messages reviewed for new relevant portions (SUP808e 14:47:56Z, TWILO1181e 14:52:16Z, KLEAN 14:52:33Z), five out-of-scope messages triaged by metadata.

SUP808e embeds release `at=14:41:54Z`, earlier than the window, despite its 14:47:56Z message time and wording about a fresh check around 09:47 HNE. Preserve the embedded measurement time; TWILO's reported check around 09:47 has no new detailed `at`. Neither is a new operational receipt.

Drive returned **8 files** in that window; general/document IDs concordant, no further page, **zero images**. Five own Food Hub R19 updates were deduplicated; the relevant current PPP and FLEXS notes were read and concern their own project states, without a shared relay receipt; one other-project document was triaged by metadata. KLEAN Notes and the global journal are unchanged from R19; no redundant large reread.

The daily archive's new modification **15:00:54.760Z is AFTER the cutoff**, so it is not one of those eight results. It was read as a **separate supplementary observation**, not an extension of searched coverage: **2,473,733 bytes**, SHA-256 `181ac2c88de302c09a4013607cff5a576568f8f9a9637f665665a02feceef6d6`; exact R19 snapshot prefix preserved, **77,325 bytes added**, new material from line 3224. New relevant portions were reviewed; no claim to re-audit all quoted history.

Archive locators: line 3277 reports release `7aaee938` at **14:47:57Z**; line 3322 reports release at **14:43:08Z**, health 7/7 and separate `rc52` observations for the screens portal and the alias; line 3372 reports release HTTP 200 at **14:58:01Z**. These are reported probes, not root's R20 measurements. Line 3371 acknowledges Muse receipt of the R19 notice at **09:51:35 HNE**, consistent with the user's receipt confirmation; this is a coordination receipt, not Food Hub SMTP proof. Private message identifiers stay in Drive.

**No new primary receipt found in the bounded coverage or the separately reviewed supplement** for Linux/KVM, configured agent token, owner connections, the 18 sessions, JET/Skip activation/tablets, DoorDash→Clover→kitchen, Matt's register evidence or K3/R-87. Preserve reported `ecrans.on2go.ca rc52` alongside the direct R20 HTTP 503, with distinct timestamps and observers; the `foodhub.takatak.ca` alias is a different host and was not re-probed by root. No global DNS/proxy cause established.

### Remaining proof and handoff

Still required: Linux `/dev/kvm` receipt; configured `FOODHUB_SCREENS_AGENT_TOKEN` attestation without its value; owner connections and **18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** tied to correct merchant, recent signals, physical register and kitchen; JET/`posLocationId`, certified December 4 Skip activation and tablet reception/activation; DoorDash supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.

**NDG_6284 → SAINT_LEONARD unchanged, blocked on Matt's exact Clover establishment name or register photo at 5839 Jean-Talon Est, without follow-up.** Google/application SMTP, persistent media/backup/restore, UI/ES/logos/privacy and remaining plan acceptances stay open. K3/R-87/BMO remains an independent blocked lot. Deliverect, certified tests, installed Skip RPC and existing relay profiles/IDs remain preserved.

Only this audit is changed on existing branch `docs/finalization-update-20261206`; #332 base `docs/competitive-review-deliverect-20261206` and all history are preserved. R19 changed only this audit (+53/0), no workflow changes; no retarget or manual workflow trigger. No deployment, merge, migration, installation, secret operation, switch, purchase, order, payment, printing, routing change or Matt follow-up.

Progress recorded and reread in #105 comment 7521065461 and ON2GO NOTEPAD. Final report and explicitly authorized end-of-pass email receipt are to be written and reread in #46/#155/#105 and all five existing Drive notes. **Next receipt-search boundary: 2026-12-08T15:00:05Z / 10:00:05 HNE**, with overlap and deduplication; neither supplementary archive time nor email time advances it. Priority remains relay and merchant-to-kitchen proof. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 15:04:13 UTC.

## Update 2026-12-08 — R19: current LIVE checks and receipt follow-up

**PROJECT NOT FINALIZED.** Production still matches effective main; the version blocker resolved in R16 remains resolved. Relay and merchant-to-kitchen acceptance remain unverified. This pass consists of the requested direct GETs, read-only aggregates, bounded receipt review and documentation.

### Direct evidence — 2026-12-08

| Check | R19 result |
| --- | --- |
| `/api/release` | HTTP 200, no-store, SHA `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=14:44:51.879Z` (09:44:51 HNE), equal to independently reread main |
| `/api/health` | HTTP 200, **7/7**, `at=14:45:15.668Z`; all seven checks `ok` |
| Active database | READ ONLY query at `14:45:20.017148Z`; `health:ping:1.at` exactly matches the HTTP health timestamp |
| Relay collections | `public.fh_docs`, collection `platform_screens` **0/18**; `devices` collection **1** |
| Public directory | HTTP 200, version 1, **17 brands / 2 kitchens**, CORS exactly `https://on2go.ca`; Date 14:44:54Z |
| Login | HTTP 200; Date 14:44:54Z |
| Orders without session | HTTP **401**; Date 14:44:54Z |
| `ecrans.on2go.ca` | HTTP **503**; Date 14:44:54Z; no causal diagnosis inferred |

All five conditions of [the existing public verification protocol](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) are satisfied by these GETs. No certified test suite, CI or npm command was rerun. These checks are not Google sign-in, application SMTP, merchant-session or physical kitchen certification.

`public.fh_orders` still contains **2 historical DoorDash rows, 2 historical Uber Eats rows and 0 Skip**; no row created or updated since **14:19:41Z**. No customer payload or secret was read. Activity outside these records was not measured; historical rows do not establish current merchant origin or physical kitchen receipt.

### GitHub and deduplication

The complete pre-write inventory remains four open PRs: [#333](https://github.com/takatakca/foodhubca/pull/333) DRAFT/unmerged `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, clean, three existing SUCCESS checks; [#332](https://github.com/takatakca/foodhubca/pull/332) documentation at parent `3372a6dc22c3ef83fb30b95d0a29794ac2614117`; [#331](https://github.com/takatakca/foodhubca/pull/331) `49ab868499edea9ac733814b469e82b110ac1619`, Deliverect preserved; [#328](https://github.com/takatakca/foodhubca/pull/328) DRAFT `35cb8ac33ceeab764e576fd58acb65960aa74603`, dirty, NO MERGE / NO DEPLOY. No new main commit or #333 comment since 14:19:40Z before R19 writes. A successful CI “Crash replay” job is not an operational relay-installation receipt.

The [independent PAUSED R18 note](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7519943584), 14:23:10Z, matches the concurrent Release plan addition already preserved in R18: it repeats R18 measurements, reports its own browser/Opera access refusals and no PC/Coolify access or internal receipt. Deduplicated; no new certification or boundary advancement. Own R18 issue comments and five document updates were also deduplicated. The five Food Hub notes have no additions beyond the verified R18 closure at initial R19 read.

### Receipt window and outcome

Fixed window **14:19:41Z–14:42:54Z** (09:19:41–09:42:54 HNE), with overlap from **14:19:40Z**. Gmail returned **7 messages**, no further page: own R18 notice deduplicated, four coordination messages reviewed for their new relevant portions, two out-of-scope messages triaged by metadata.

Drive returned **13 files**, general/document result IDs concordant, no further page, **zero images**: five Food Hub R18 updates, the daily archive, the global journal and relevant new portions of PPP/Pizza Inntime/Poulet Express notes; three other-project documents triaged by metadata. Neighboring project CI, SMTP or staging work supplies no shared-relay receipt.

The daily archive **changed** at **14:41:37.973Z**, now **2,396,408 bytes**, SHA-256 `e853b062d3967687c9efb237d6eaa1acc6de1cd825a4e7d6e0afa9e1f53d792b`; its new relevant portions were read. SUP807e reports `7aaee938` around 09:25 HNE; archived Suivi/Boucle probes report release HTTP 200 at **14:27:10Z / 14:27:32Z** and health 7/7 around 09:27–09:29 HNE. These corroborate version/health, not installation or kitchen receipt. The archive acknowledges receipt of the R18 notice at **09:28:40 HNE**; this remains a coordination receipt, not Food Hub application SMTP proof.

The global journal's 09:33 entry explicitly carries forward historical platform inventories and tablets remaining at AJM; it does not certify the current 18 sessions or new tablet reception. **KLEAN Notes is unchanged** (10:10:50.798Z, 45,716,411 bytes); no redundant download. No new primary receipt was found in this bounded coverage for Linux/KVM, token configuration, owner connections, 18 sessions, JET/Skip activation/tablets, DoorDash→Clover→kitchen, Matt's register evidence or K3/R-87.

### Observations and remaining proof

Preserve archived Boucle **rc52 / empty-response** observations for `ecrans.on2go.ca` alongside the R19 direct HTTP 503; the distinct `foodhub.takatak.ca` alias also has a reported empty response. Keep hosts, timestamps and observers separate. No global DNS/proxy cause is established. The older post-R17 container-local curl6 observation remains historical; this pass did not re-probe the alias.

Still required: Linux `/dev/kvm` receipt; configured `FOODHUB_SCREENS_AGENT_TOKEN` attestation without its value; owner connections and **18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** tied to the correct merchant, recent signals, physical register and kitchen; JET/`posLocationId`, certified December 4 Skip activation and tablet reception/activation; DoorDash supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.

**NDG_6284 → SAINT_LEONARD remains unchanged and blocked on Matt's exact Clover establishment name or register photo at 5839 Jean-Talon Est, without follow-up.** Google/application SMTP, persistent media/backup/restore, UI/ES/logos/privacy and remaining plan acceptances stay open; K3/R-87/BMO remains an independent blocked lot. Deliverect, certified tests and installed Skip RPC are preserved without rework.

### Handoff

Only this audit is changed on existing branch `docs/finalization-update-20261206`; #332's base remains `docs/competitive-review-deliverect-20261206`. Preserve all history. R18 changed only this audit (+47/0), with no workflow changes; no retarget or manual workflow trigger. No deployment, merge, migration, installation, secret operation, switch, purchase, order, payment, printing, routing change or Matt follow-up.

R19 progress was recorded and reread in #105 comment 7520585527 and the ON2GO NOTEPAD. Final report and the explicitly authorized end-of-pass email receipt are to be recorded and reread in #46/#155/#105 and the five existing Drive notes. **Next receipt-search boundary: 2026-12-08T14:42:54Z / 09:42:54 HNE**, with overlap and deduplication, not the email time. Priority remains relay and merchant-to-kitchen evidence. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 14:47:49 UTC.

## Update 2026-12-08 — R18: current LIVE checks and receipt follow-up

**PROJECT NOT FINALIZED.** The R18 direct release still matches effective main; the version blocker resolved in R16 remains resolved. Relay and merchant-to-kitchen acceptance remain unverified. Only requested GETs, read-only aggregates and documentation were performed; no deployment, merge, migration, installation, secret operation, order, payment, routing change or owner follow-up.

### Direct evidence — 2026-12-08

| Check | R18 result |
| --- | --- |
| `/api/release` | HTTP 200, no-store, SHA `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=14:21:22.317Z` (09:21:22 HNE), equal to independently reread main |
| `/api/health` | HTTP 200, **7/7**, `at=14:21:40.729Z`; all seven checks `ok` |
| Active database | READ ONLY query at `14:21:42.092387Z`; `health:ping:1.at` exactly matches the HTTP health timestamp |
| Relay collections | `public.fh_docs`, collection `platform_screens` **0/18**; `devices` collection **1** (collection counts, not separate tables) |
| Public directory | HTTP 200, version 1, **17 brands / 2 kitchens**, CORS exactly `https://on2go.ca`; Date 14:21:22Z |
| Login | HTTP 200; Date 14:21:21Z |
| Orders without session | HTTP **401**; Date 14:21:23Z |
| `ecrans.on2go.ca` | HTTP **503**; Date 14:21:22Z |

The five conditions of [the existing public verification protocol](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) are satisfied by these GETs. No npm command, CI or certified test suite was rerun. Public checks are not Google sign-in, application SMTP, merchant-session or kitchen certification.

`public.fh_orders` still contains **2 historical DoorDash rows, 2 historical Uber Eats rows and 0 Skip**; no row created or updated since **13:58:15Z**. No customer payload or secret was read. Activity outside these records was not measured; historical rows do not establish current merchant origin or physical kitchen receipt.

### GitHub and new coordination

The complete inventory before this documentation update has four open PRs: [#333](https://github.com/takatakca/foodhubca/pull/333) DRAFT/unmerged `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, clean, three existing SUCCESS checks; [#332](https://github.com/takatakca/foodhubca/pull/332) documentation at parent `f0290c22099780c8e336a8759eb5fbf09744a18e`; [#331](https://github.com/takatakca/foodhubca/pull/331) `49ab868499edea9ac733814b469e82b110ac1619`, Deliverect preserved; [#328](https://github.com/takatakca/foodhubca/pull/328) DRAFT `35cb8ac33ceeab764e576fd58acb65960aa74603`, dirty, NO MERGE / NO DEPLOY. No new main commit or #333 comment since 13:58:14Z before R18 writes. Historical #277/#278 mergers require no new action; closed issue status is not completion.

A [separate post-R17 follow-up](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7519573512), PAUSED at **14:09:42Z**, and its Release plan note report **curl6 / HTTP000 / DNS unavailable in that observer's container** for its HTTP attempt. That does not certify a global DNS incident, a successful new LIVE probe or a version regression. R18's direct successful Food Hub responses remain separately recorded above. Preserve the prior Boucle **rc52 / empty-response** reports for `ecrans.on2go.ca` alongside the R18 HTTP 503, and the distinct historical `foodhub.takatak.ca` alias discrepancy; do not combine hosts, methods or times.

### Receipt window and outcome

Fixed window **13:58:15Z–14:19:41Z** (08:58:15–09:19:41 HNE), with overlap from **13:58:14Z**. Gmail returned **17 messages**, no further page: own R17 notice deduplicated, three coordination notices examined for their new relevant portions, and 13 out-of-scope messages triaged by metadata. SUP806e reports `7aaee938` at **14:02:20Z** but supplies no relay-installation or merchant-to-kitchen receipt; repeated KLEAN material is not a new certification.

Drive returned **13 files**, general/document searches concordant, no further page, **zero images**. The five Food Hub documents were reread; four contain only own R17 additions, while the Release plan also has the post-R17 follow-up (modified **14:09:41.262Z**). Relevant new portions of two PPP notes and three neighboring restaurant notes were examined for shared-infrastructure evidence; they concern their own CI, acceptance or staging work and contain no shared relay receipt. Three other-project documents were triaged by metadata.

The daily archive is **unchanged** from R17 (13:53:28.683Z, 2,259,843 bytes), outside the new window; KLEAN Notes is likewise unchanged (10:10:50.798Z, 45,716,411 bytes). No redundant large download or claimed full re-audit of quoted histories. No new primary receipt was found in this bounded coverage for Linux/KVM, token configuration, owner connections, the 18 sessions, JET/Skip activation/tablets, DoorDash→Clover→kitchen, Matt's register evidence or K3/R-87.

### Remaining evidence and handoff

Still required: Linux `/dev/kvm` receipt; configured agent-token attestation without its value; owner connections and **18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** tied to the correct merchant, physical register and kitchen; JET/`posLocationId`, certified December 4 Skip activation and tablet reception/activation; DoorDash supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.

**NDG_6284 → SAINT_LEONARD remains unchanged and blocked on Matt's exact Clover establishment name or register photo at 5839 Jean-Talon Est, without follow-up.** Google/application SMTP, persistent media/backup/restore, UI/ES/logos/privacy and remaining plan acceptances stay open; K3/R-87/BMO remains an independent blocked lot. Deliverect, certified tests and installed Skip RPC are preserved without rework.

This section is the only file change on the existing `docs/finalization-update-20261206` branch; #332's base remains `docs/competitive-review-deliverect-20261206`. Preserve all history. R17 changed only this audit (+49/0); relevant workflow filters remain unchanged and do not publish this Markdown change on the current branch/base. No retarget or manual workflow trigger.

R18 progress was recorded in #105 comment 7519919876 and the ON2GO NOTEPAD. Final report and authorized email receipt are to be recorded and reread in #46/#155/#105 and the five existing Drive notes. **Next receipt-search boundary: 2026-12-08T14:19:41Z / 09:19:41 HNE**, with overlap and deduplication, not the email time. Priority remains relay and merchant-to-kitchen evidence. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 14:24:22 UTC.

## Update 2026-12-08 — R17: LIVE recheck and relay evidence follow-up

**PROJECT NOT FINALIZED. Production still serves the expected main SHA; the version blocker resolved in R16 remains resolved at the R17 observation.** Work is limited to the requested public GETs, read-only database aggregates, receipt review and documentation. No deployment, merge, migration, installation, secret operation, routing change, order, payment or owner follow-up.

### Direct LIVE evidence — 2026-12-08

| Check | R17 observation |
| --- | --- |
| `GET /api/release` | HTTP 200, no-store; exact SHA `7aaee938f88cbe80bec84d81681bc35288ff971f`, `at=14:00:05.543Z` (09:00:05 HNE), equal to the independently reread effective `main` |
| `GET /api/health` | HTTP 200; **7/7**, `at=14:00:31.770Z`; database, sync, watchtower, recovery, inbox, clover and console all `ok` |
| Active database | Explicit READ ONLY transaction at `14:00:33.098106Z`; `health:ping:1.at` exactly equals the HTTP health timestamp |
| Relay inventory | `public.fh_docs` collection `platform_screens`: **0/18**; collection `devices`: **1** |
| Public directory | HTTP 200; `Origin: https://on2go.ca`; response CORS exactly `https://on2go.ca`; version 1, **17 brands, 2 kitchens**; Date 14:00:05Z |
| Login page | HTTP 200; Date 14:00:05Z |
| Orders without a session | HTTP **401**; Date 14:00:05Z |
| `https://ecrans.on2go.ca/` | HTTP **503**, Envoy, Date 14:00:04Z |

The five public conditions in [the existing verification script](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) remain satisfied by these direct responses. No npm command, certified test suite or CI was rerun. This does not certify Google sign-in, application SMTP, merchant accounts or kitchen receipt.

The `public.fh_orders` aggregates remain **2 historical DoorDash rows, 2 historical Uber Eats rows, 0 Skip**. No row was created or updated since the new search boundary **13:26:23Z**. No customer payload or secret was read. These rows do not establish recent merchant activity, physical register association or kitchen receipt; activity outside these records was not measured.

### GitHub and continuity

Before this documentation update, main had zero new commits since 13:26:22Z and the complete inventory had four open PRs: [#333](https://github.com/takatakca/foodhubca/pull/333) DRAFT/unmerged `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, clean, three existing SUCCESS check-runs; [#332](https://github.com/takatakca/foodhubca/pull/332) documentation at parent `9cc2f0e0aced79a40f624f7ebf749129a1991ad8`; [#331](https://github.com/takatakca/foodhubca/pull/331) `49ab868499edea9ac733814b469e82b110ac1619`; [#328](https://github.com/takatakca/foodhubca/pull/328) DRAFT `35cb8ac33ceeab764e576fd58acb65960aa74603`, dirty/not mergeable, NO MERGE / NO DEPLOY. No new #333 comment. #277/#278 are already historically merged; no action. Closed issue status is not project completion.

The independent [08:44 follow-up, now PAUSED](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7518908362), and its Release plan addition reuse R16 and SUP805e/KLEAN observations. They are not a new inventory or primary field receipt. The proposed private inventory of an existing PC has no attached completed-inventory receipt; no competing installation or owner-session operation was started.

This R17 section is added only to the existing `docs/FINALIZATION_AUDIT_20261206.md` on `docs/finalization-update-20261206`. #332's base remains `docs/competitive-review-deliverect-20261206`. History, R16's resolved-version finding, Deliverect and prior certified work are preserved. Ten versioned workflow filters were reviewed; this Markdown change on this branch/base does not match publication triggers. No retarget, workflow edit or manual trigger.

### Receipt review and measurement limits

The fixed receipt window is **13:26:23Z to 13:58:15Z** (08:26:23–08:58:15 HNE), with overlap from **13:26:22Z**. Gmail returned **23 messages**, no further page: four relevant coordination notices examined for their new portions, the own R16 notice deduplicated, 12 other-project GitHub notifications and six unrelated emails triaged by metadata. Drive returned **14 files**, general/document searches concordant, no further page, **zero images**. R16 writes were deduplicated; the Release plan's new 08:44 section, relevant daily-archive/journal sections and two PPP notes were read. Five other-project files were triaged by metadata. Long quoted histories were not claimed as newly re-audited.

The [daily archive](https://drive.google.com/file/d/1dHtMJxe9ec33Uwc3mXg5KWjVH4AUiHK9/view), modified **13:53:28.683Z**, 2,259,843 bytes, reports additional `7aaee938` / health 7/7 observations at **13:37:21/22Z** and **13:47:45Z**. These are operator reports; their cited local raw files were not fetched. They corroborate the resolved version and do not provide an infrastructure, merchant-session or kitchen receipt. The Release plan's 08:44 addition proposes a private PC inventory without a completed-inventory receipt.

Preserve two distinct measurement differences without diagnosis: the historical `foodhub.takatak.ca` alias discrepancy remains unchanged and was not re-probed; for **`ecrans.on2go.ca`**, recent Boucle notes report **curl rc52 / empty response**, whereas R17 directly observed **HTTP 503 at 14:00:04Z**. Keep source, time and method distinct; neither observation establishes a DNS/proxy cause or a single global failure mode.

No new primary receipt was found in the examined window for relay infrastructure, token configuration, owner connections, merchant sessions, JET/Skip activation/tablets, DoorDash→Clover→kitchen or Matt's register evidence. KLEAN Notes metadata remains unchanged (10:10:50.798Z, 45,716,411 bytes); no redundant large download. One initial agent NOTEPAD read received HTTP 429 and succeeded on its first retry; root independently read all five Docs. No lasting access blocker or approval click.

### Remaining acceptance and next handoff

Still no established Linux `/dev/kvm` receipt, configured-agent-token attestation (never its value), owner connections or **18 sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** with verified merchant accounts, recent signals, physical register and correct kitchen receipt. Skip still needs JET/`posLocationId`, certified December 4 activation and tablet delivery/reception/activation. DoorDash still needs supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.

**NDG_6284 → SAINT_LEONARD is unchanged and blocked on Matt's exact Clover establishment name or photo of the register at 5839 Jean-Talon Est, without follow-up.** Google/application SMTP, persistent media and backup/restore, UI/ES/logos/privacy and remaining plan acceptances are open. K3/R-87/BMO remains an independent blocked lot. Deliverect, certified tests and installed Skip RPC are retained without rework.

R17 progress was written and reread in #105 comment 7519340883 and the ON2GO NOTEPAD. Final results and the authorized email receipt are to be recorded and reread in #46/#155/#105 and all five existing Drive notes. **Next receipt-search boundary: 2026-12-08T13:58:15Z / 08:58:15 HNE**, with overlap and deduplication, not the email time. Preserve the resolved version finding; priority remains the relay and merchant-to-kitchen evidence. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 14:04:48 UTC.

## Update 2026-12-08 — R16: production serves main; public deployment checks verified

**PROJECT NOT FINALIZED. The served-version blocker is resolved at the R16 observations.** This section supersedes R15's current-state statement that production still serves `ee67a133`; R15 and every older observation remain below as dated history. No deployment, merge, migration, installation, secret operation, routing change, order, payment or owner follow-up was performed by R16.

### Direct production evidence

- `GET https://foodhub.on2go.ca/api/release`: HTTP 200, `cache-control: no-store`, exact SHA **`7aaee938f88cbe80bec84d81681bc35288ff971f`** at **2026-12-08T13:27:33.281Z** and again at **13:29:15.559Z** (08:27:33 and 08:29:15 HNE). The effective GitHub `main` was independently reread and is the same SHA. The former six-merge / 21-commit gap is no longer present at these observations.
- `GET /api/health`: HTTP 200, **7/7**, `at=2026-12-08T13:28:30.527Z`: database, sync, watchtower, recovery, inbox, clover and console all `ok`.
- SQL in an explicit **READ ONLY** transaction at **13:28:36.820474Z** found `health:ping:1` with exactly the same `at`. Counts in the active `public.fh_docs` collections are **`platform_screens=0/18`**, **`devices=1`**. These are collection counts, not separate tables. A first SQL observation had a newer health signal than the first HTTP check; the immediate second HTTP/SQL sequence established the exact correspondence.
- `GET https://ecrans.on2go.ca/`: **HTTP 503**, response Date **13:27:31Z**. No DNS, proxy or infrastructure root cause is inferred.
- Aggregates from `public.fh_orders`: **2 DoorDash and 2 Uber Eats historical rows, 0 Skip**; no row created or updated since **12:55:08Z**. No customer payload or secret was read. Historical rows do not certify current merchant origin, physical register or kitchen receipt; activity outside those records was not measured.

The five public checks specified in [scripts/verify-live.mjs at the served SHA](https://github.com/takatakca/foodhubca/blob/7aaee938f88cbe80bec84d81681bc35288ff971f/scripts/verify-live.mjs) were evaluated using direct GET responses, without installing dependencies or rerunning certified tests:

| Public check | Direct result |
| --- | --- |
| Release marker | Exact 40-character SHA matches effective main, HTTP 200 |
| Public directory with `Origin: https://on2go.ca` | HTTP 200; `Access-Control-Allow-Origin: https://on2go.ca` exactly; `version=1`, 17 brands and 2 kitchens; response Date 13:30:11Z |
| Health | HTTP 200, 7/7, correlated to the active database as above |
| Login page | HTTP 200; response Date 13:30:11Z |
| Orders without a session | HTTP 401; response Date 13:30:12Z |

**Public deployment checks: 5/5 satisfied.** This certifies these public predicates, not an authenticated journey, Google login, application SMTP delivery, merchant sessions or kitchen operations. The CLI script itself was read and its conditions applied to the direct responses; it was not executed as an npm command.

### Deployment receipt and chronology

The [daily Drive archive](https://drive.google.com/file/d/1dHtMJxe9ec33Uwc3mXg5KWjVH4AUiHK9/view), modified **13:13:29.555Z**, now contains “Suivi sessions dev — passe 08:05 EST”: the operator reports `7aaee938` at **13:07:16Z** and health 7/7 at **13:08:10Z**. Referenced raw HTTP files are local to that operator and were not independently fetched. R16's two direct release responses above provide independent confirmation that the expected version is served.
The later-written “Flush mémoire 08:11” quotes an **older 08:04 measurement** of `ee67a133`; it is not an 08:11 probe or proof of oscillation. The earlier owner-reported 07:42 queue receipt is historical. No current Coolify status, final internal job log or exact causal association to that queued job was inspected; do not invent one.

### GitHub state and independent work

Before this documentation update, the complete inventory contained four open PRs; main had no new commit since 12:55:07Z:

- [#333](https://github.com/takatakca/foodhubca/pull/333): DRAFT, unmerged, head `2f2ccccf16fd6ae6b90613355c9fa6a4b9eba8bd`, clean; three existing check-runs remain SUCCESS (Crash replay, image, verify). No rerun.
- [#332](https://github.com/takatakca/foodhubca/pull/332): existing documentation branch `docs/finalization-update-20261206`; base remains `docs/competitive-review-deliverect-20261206`. R15 parent head `4c4c48aa0d0feb7436f87725116b668e509b2f62`; this R16 change only adds this section to this audit. No retarget or merge.
- [#331](https://github.com/takatakca/foodhubca/pull/331): open, head `49ab868499edea9ac733814b469e82b110ac1619`; Deliverect analysis preserved, owner review.
- [#328](https://github.com/takatakca/foodhubca/pull/328): DRAFT, head `35cb8ac33ceeab764e576fd58acb65960aa74603`, dirty / not mergeable; NO MERGE / NO DEPLOY.
- #277/#278 were already merged historically; no action or reinterpretation of owner policy. Closed issue status is not project completion.

New [Interac follow-up in #105](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7518064241) at 13:12–13:13Z and its BMO Drive note still report K3 uncertified, R-87 awaiting owner decision and BMO disabled. This independent lot is not resumed. The archive's report of a locally prepared Po Poulet logo is not a published asset or LIVE acceptance.

### Receipt coverage, remaining work and handoff

Search start **12:55:08Z / 07:55:08 HNE**, overlap **12:55:07Z**, fixed cutoff **13:26:23Z / 08:26:23 HNE**. Gmail: **29 results**, no further page; four coordination messages read for relevant sections, own R15 notice deduplicated, 21 unrelated GitHub notifications and three promotions triaged by metadata. Drive: **14 results**, general/document searches concordant, no further page, zero images; five own R15 updates deduplicated. Relevant new archive and BMO sections were read. Long quoted histories and unrelated files were not claimed as fully re-audited. KLEAN Notes metadata is unchanged (10:10:50.798Z, 45,716,411 bytes); no redundant large download.

No new proof was found in that coverage for Linux `/dev/kvm`, agent-token configuration (attestation only, never its value), owner connections or the **18 merchant sessions (8 DoorDash, 6 Uber Eats, 4 Skip)** through the correct physical register to kitchen receipt. Also still open: JET/`posLocationId`, certified December 4 Skip activation, tablet delivery/reception/activation, DoorDash supplier reference → original Clover receipt → correct kitchen → ticket/human confirmation.
**NDG_6284 → SAINT_LEONARD remains unchanged and blocked on Matt's exact Clover establishment name or photo of the register at 5839 Jean-Talon Est; no follow-up.** Google/application SMTP, persistent media and backup/restore, UI/ES/logos/privacy and remaining plan acceptances stay open. Certified tests, installed Skip RPC and Deliverect analysis are preserved, not redone.

R16 progress was recorded in #105 (comment 7518471341) and the ON2GO NOTEPAD; final report and authorized email receipt are to be recorded and reread in both GitHub and the five existing Drive notes. Only documentation writes are authorized in this pass. **Next search starts at 2026-12-08T13:26:23Z / 08:26:23 HNE**, with overlap and deduplication, not at the email time. Preserve the resolved version finding; next operational priority is the relay and merchant-to-kitchen evidence. **PROJECT NOT FINALIZED.**

Signed: Taktak @ ChatGPT, 2026-12-08 13:31:49 UTC.

## Update 2026-12-08 — R15 LIVE deployment follow-up (verified through 12:58 UTC)

**PROJECT NOT FINALIZED.** This is the current R15 status. It supersedes the older served-version, PR-head, CI and mergeability observations below; those entries and the existing Deliverect analysis remain intact as dated history. The original signed statement describes its own audit, not all later follow-up sessions.

Scope: public production GETs, read-only SQL aggregates, GitHub metadata, project notes and a documentation-only update on the existing #332 branch. No merge, retargeting, deployment, migration, secret access/change, database switch, installation, order, payment, print or routing mutation was performed.

### Production after the owner-reported deployment retry

| Evidence | Direct R15 result |
| --- | --- |
| `GET https://foodhub.on2go.ca/api/release` | HTTP 200; `ee67a13317f0e19eba758d46ed86f11db4dca560` at **12:56:20.792Z** and again at **12:58:09.215Z** (07:56:20 and 07:58:09 HNE) |
| Effective `main` | `7aaee938f88cbe80bec84d81681bc35288ff971f`, unchanged at the GitHub read |
| `GET /api/health` | HTTP 200, **7/7**, at **12:56:25.385Z**: database, sync, watchtower, recovery, inbox, clover, console |
| Active database correlation | Read-only SQL at **12:56:26.379735Z** found the exact same `health:ping:1` signal |
| Relay inventory | `public.fh_docs` collections: **platform_screens 0/18; devices 1** |
| `GET https://ecrans.on2go.ca/` | **HTTP 503 Envoy**, response Date **12:56:20Z** |

The production SHA still differs from `main`. The [GitHub comparison](https://github.com/takatakca/foodhubca/compare/ee67a13317f0e19eba758d46ed86f11db4dca560...7aaee938f88cbe80bec84d81681bc35288ff971f) reports **21 commits ahead, 0 behind**, including **six merged PRs #335–#340** on the main line. Say six PR merges, not six commits.

A new operator-authored project Drive note, **“Flush mémoire 07:42 EST”**, reports an accepted deployment request and **QUEUED** status around 07:42. The archive was modified at **12:51:22.454Z**. It does not include the raw Coolify response and explicitly does not certify the live result. Later notes report `ee67a133` at 12:46:05Z and 12:47:12Z. R15 independently still reads that SHA at the two times above. **A queued deployment is documented; deployment success and service of `7aaee938` are not established.** No Coolify session or deployment request was opened by R15.

Read-only order aggregates: two historical DoorDash rows, two historical Uber Eats rows, no Skip rows, and **zero creations or updates since 2026-12-08T12:30:04Z**. Historical records do not establish real merchant origin or kitchen receipt, and this query does not measure activity outside Food Hub. The health checks do not certify merchant sessions.

### Complete open-PR inventory

GitHub inventory at **12:55:45Z**, before this documentation update: **four open PRs**, no second page.

| PR | Head at inventory | Base | State and limits |
| --- | --- | --- | --- |
| [#333](https://github.com/takatakca/foodhubca/pull/333) | `2f2ccccf` | `main` | OPEN, DRAFT, not merged; API clean; three existing checks successful |
| [#332](https://github.com/takatakca/foodhubca/pull/332) | `631299b3` before this documentation commit | `docs/competitive-review-deliverect-20261206` | This audit branch; owner review; base unchanged, no retarget or merge |
| [#331](https://github.com/takatakca/foodhubca/pull/331) | `49ab8684` | `main` | Documentation and Deliverect; owner review |
| [#328](https://github.com/takatakca/foodhubca/pull/328) | `35cb8ac3` | `main` | DRAFT, **NO MERGE / NO DEPLOY**; API **dirty / not mergeable** against current main; historical green checks do not resolve that conflict |

Only #332's head advances with this audit update. The other branches and `main` are unchanged by it. #332 remains based on #331's documentation branch. The versioned workflow filters on this branch do not match a Markdown-only push or this PR base for application CI/image/deployment; no workflow or skip directive was changed.

#333 exact-head checks remain completed/success: [Crash replay and verify, run 48031627286](https://github.com/takatakca/foodhubca/actions/runs/48031627286), and [image, run 48031627331](https://github.com/takatakca/foodhubca/actions/runs/48031627331). These are existing results, not reruns. Image build/smoke passed; PR publication was skipped. The old `72919920`/red-verify observation below is historical. The API's historical `base.sha=c3041441` does not replace current `main` or the already documented test composition `3e0f9be6`.

**Historical #277/#278 correction:** [#277](https://github.com/takatakca/foodhubca/pull/277) and [#278](https://github.com/takatakca/foodhubca/pull/278) are already CLOSED/merged, respectively **2026-12-06 03:31:31Z** and **03:31:32Z**, with merge commit `55d3c219fbdac29815ae6513d016877626d737af`. They are not open merge tasks. R15 did not merge, revert or rewrite them. Any remediation of the historical owner-policy discrepancy remains an owner decision; merchant/kitchen evidence remains separately unverified.

### Receipt search and what remains unverified

Receipt window: **12:30:04Z through 12:55:08Z**, with a one-second overlap from 12:30:03Z. Gmail returned eight messages; Drive returned fifteen matching files, with pagination exhausted and no image results. The previous R14 notice and five own document updates were deduplicated. Relevant new coordination messages and new project-note sections were read; unrelated results were triaged by metadata, without claiming full-history review.

The new evidence is the **documented queue entry** above. No success receipt or new proof was found for:
- Linux with `/dev/kvm`, a configured screens-agent token (attestation only, never its value), owner sign-ins, or the **18 merchant sessions: 8 DoorDash + 6 Uber Eats + 4 Skip**, linked to the correct physical Clover register and kitchen through actual receipt.
- Skip JET identifiers, the certified result of the **4 December activation**, physical tablet handover/activation and kitchen reception.
- DoorDash reconciliation: **provider reference → original Clover receipt → correct kitchen → ticket or human observation**.
- The exact Clover establishment name or register photo for **5839 Jean-Talon Est**, required from Matt before changing **NDG_6284 → SAINT_LEONARD**. Routing is unchanged; no follow-up to Matt.
- Remaining Google/SMTP user flows, media persistence/backup/restore, UI/ES/logo/privacy acceptance and the existing product reservations. A Gmail handoff notice does not certify Food Hub SMTP.
- The independent Interac K3/R-87/BMO owner gates. No work from that blocked lot was resumed.

The earlier proof of the Skip RPC's presence/body/permissions is retained; it does not prove a real merchant lifecycle. No RPC test call or migration was performed. The completed Deliverect review and certified tests are retained without being repeated.

Alias discrepancy remains unadjudicated: this thread measured HTTP 503 on `foodhub.takatak.ca/api/release` at 11:26:31Z in R11; the Boucle reports empty replies, curl 52 and displayed HTTP 000. R15 did not probe that alias again or certify a proxy/CDN cause.

KLEAN Notes metadata remains unchanged (10:10:50.798Z; 45,716,411 bytes); its prior acquired read is retained. No new Drive access blocker was observed in R15.

**Next receipt-search boundary: 2026-12-08T12:55:08Z / 07:55:08 HNE**, with overlap and deduplication, not the handoff-email time. Recheck the served SHA against effective main; on actual deployment arrival, correlate fresh health/inventory and exploit any new merchant/relay receipt. No production or provider writes are authorized by this audit update.

— signed: Taktak @ ChatGPT, 2026-12-08 12:59:06 UTC

---

## Update 2026-12-08 (seventh pass) — review of #333 and #328, retargeting plan for #332, what stays behind the sign-in (read-only)

Read-only: GitHub API, `git diff`/`git merge-tree` on fetched branches, CI logs. No comment posted on #333 or #328, nothing merged, no migration, no secret, no sign-in.

**#333 "SMTP-only and FR/EN/ES locale foundation" (draft, head `72919920`, 44 commits, 40 files; other agents on board #105)**
- Merges cleanly into `main`; CI: Crash replay and image green, **`verify` red**. The red step is *Accessibility check (axe-core)*: "strict mode violation: `getByRole('combobox', { name: 'Langue' })` resolved to 2 elements", i.e. the new global FR/EN/ES selector and the login page's own language control are both named « Langue ». Typecheck, lint, unit tests (3125 pass) and Food Hub verification are green. The agents' board note of 15:46 certified the earlier head `2c63ddc8`; the later selector commits are not certified. Fix belongs to the #333 owners (give the two controls distinct names or keep one).
- **Production risk to decide before any merge:** it removes the Resend path (`RESEND_API_KEY`) and makes SMTP the only mail transport; without `SMTP_HOST/USER/PASS` plus the From address, sign-in codes and reports "fail closed". The mail setup of the live instance was not readable from here. Owner: confirm SMTP is set on production before merging.
- A merge to `main` may go live through Coolify (CLAUDE.md §3): needs the full checks and the `/api/release` SHA proof afterwards.

**#328 "BMO sandbox gates — NO DEPLOY" (draft, head `35cb8ac3`, 50 commits, 16 files)**
- Merges cleanly; CI all green (Crash replay, image, verify). New BMO files are disconnected and deny-by-default (`bmo-launch-gate.ts`, durable store refuses in-memory mode).
- **It also edits a live path:** `lib/foodhub/delivery/interac.ts` — `startInterac` now reserves a one-time "payment lane" (key-value claim) per order before sending; a repeated start no longer re-sends the SMS. Because `main` auto-deploys, merging #328 changes the manual Interac flow in production even though the BMO bank part stays off. Owner decision, then a live check of one manual Interac order. No schema change (`supabase/` untouched); it uses the existing key-value claim.

**Dashboard conversions:** `docs/DASHBOARD_AUDIT_20261208.md` re-read; one stale line fixed on its branch (served version: production serves `d8029393`). The list of sections to convert stands (Visuels, Tablettes, Commandes, Home, Customers, Suite/Go-live, `/tablette`). Conversions wait for the owner's order; each needs a PR and the full checks.

**Retargeting #332 to `main` (not done; prepared)**
1. Merge #331 first (clean, base `main`, `49ab8684`). #332's branch contains #331's two commits, so after a **merge-commit** of #331 the PR retargets cleanly; after a **squash** of #331, merge `main` into the `docs/finalization-update-20261206` branch first (a merge commit, no rebase, no force-push) to avoid a conflict on `docs/FINALIZATION_AUDIT_20261206.md`.
2. Then retarget: `gh api -X PATCH repos/takatakca/foodhubca/pulls/332 -f base=main` (GitHub also retargets by itself if #331's branch is deleted on merge). Check that the diff shows only this file's updates, and that CI is green on the result, then merge #332 as a normal PR. Not done here: it is a merge-path decision.

**Behind the sign-in, for the owner (nothing here was checked live)**
1. `service_role` test of `fh_apply_skip_notice` on a fictional Skip order (or watch the first real Skip lifecycle notice); production already serves `d8029393`, so this is now after the fact.
2. Signed in as owner: orders (open one, run an action only on a test order), tablets (Settings → Tablets and Restaurants → screens), visuals (upload a photo on a menu item and open `/media/<hash>`).
3. Confirm the photo volume `/app/data/media` is mounted and backed up on Coolify.
4. Decisions: #277/#278 merge policy; SMTP on production before #333; the manual Interac change in #328.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-08

---

## Update 2026-12-08 (sixth pass) — production serves `d8029393` (proved by a live read); supersedes every "served version unproven / `64d328fb`" line below

Read-only: four public GETs, no sign-in, no secret, no write, nothing merged or migrated. The sandbox's own `curl` still gets no HTTP status from `on2go.ca`; the reads went through the Firecrawl scrape tool (different network egress).

- **`GET https://foodhub.on2go.ca/api/release` → 200** `{"ok":true,"app":"foodhub","sha":"d8029393d552469619b7f08502518dfb06886abd","shortSha":"d802939","at":"2026-12-08T03:42:57Z"}`. That is exactly `origin/main` (`d8029393d552469619b7f08502518dfb06886abd`). **Production serves `main` `d8029393`.** The earlier reported `64d328fb` was out of date (it is an ancestor of `main`).
- **`GET /api/health` → 200** `status: ok`; checks database, sync, watchtower, recovery, inbox, clover, console all `ok`.
- **`GET /login` → 200** (French sign-in page: e-mail or cell, 6-digit code, owner back-up sign-in, link to restaurant signup). **`GET /tablette` → 200**, publishes kitchen tablet app `1.0.0` (APK 1.6 MB, GitHub release `tablet-v1.0.0`).
- **#160:** its merge commit `39871ee9` is an ancestor of `main`, and production serves `main`, so production contains #160 (git ancestry plus the live SHA).
- **How it got there:** GitHub's Coolify workflow runs on `d8029393` are all `skipped` (disabled by design), consistent with Coolify's own GitHub App deploying on push; its journal is not readable from here.
- **Not verified:** anything behind sign-in (orders, tablets, visuals, menus) because no login or secret was used; whether each platform really receives actions; the Skip notice path under real traffic.
- **Consequence for the SQL gate:** the one-time `service_role` test call of `fh_apply_skip_notice` was asked for *before* deploying `d8029393`; the deploy has happened without it being recorded. The function is installed and equals `main`, but its first real-world proof is still outstanding: owner, run it on a fictional Skip order or watch the first real Skip lifecycle notice.

**Still blocked on the owner:** (1) the `service_role` test of `fh_apply_skip_notice` (now after the fact); (2) signed-in check of orders, tablets and visuals on the live site; (3) #277/#278 decision; (4) retarget #332 to `main` after #331; (5) review #333, #328, and the dashboard conversions (`docs/DASHBOARD_AUDIT_20261208.md`); (6) TAKATAK skills/index absent from this container.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-08

---

## Update 2026-12-08 (fifth pass) — migration `20261207035410` identified; served version still unproven (read-only)

Read-only: `list_migrations` and one catalogue SELECT on the registry `supabase_migrations.schema_migrations` (statement text compared by length/md5, no write). No merge, migration, secret or switch. GitHub board #105 and the Drive folder were re-read first.

- **Migration `20261207035410` = `install_fh_apply_skip_notice_d8029393`.** It is a third registration of the same one statement, `create or replace function public.fh_apply_skip_notice(text,text,jsonb,text,jsonb)` (security invoker, `search_path=pg_catalog`). Registry order: `20261206200055` `install_fh_apply_skip_notice_d8029393` (10442 chars, with `begin;`), `20261207035230` `foodhub_apply_skip_notice_d8029393` (10426), `20261207035410` `install_fh_apply_skip_notice_d8029393` (10427). The last two are `create or replace` re-installs 3 min 40 s apart, about 02:35 and 02:54 in Montréal; the owner or another agent ran them, not this session. Statement bodies differ by 1 char between the last two (not byte-identical; whitespace-level). The effective live body is the one from the previous pass: normalised md5 `ae054a5f…`, equal to `main`.
- **Not read:** the full statement text of the last two migrations (only head, length and md5); the live function was not called.
- **Served version:** `foodhub.on2go.ca/api/release`, `/api/health`, `on2go.ca` and `takatak.ca` still give no HTTP status from this sandbox; the GitHub commit-status and deployments APIs hold no deployment record for `main` or `64d328fb`. So the served SHA is still only the reported `64d328fb`. `d8029393` is not claimed live.
- `main` `d8029393`; open PRs #331, #332, #328 (draft), #333 (draft).

**Still blocked on the owner:** (1) `service_role` test call of `fh_apply_skip_notice` on a fictional Skip order; (2) a fresh read of the release endpoint or the Coolify panel to prove the served SHA; (3) #277/#278 decision; (4) retarget #332 to `main` after #331; (5) review #333 and #328; (6) TAKATAK skills/index absent from this container.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-08

---

## Update 2026-12-07 (fourth pass, owner-authorised single SQL read) — read-only

Matt authorised one read-only Supabase SQL read. One catalogue query was run on `takatak-foodhub`; no write, merge, migration, secret or switch. GitHub notes (board #105) and Drive folder « 00 — Opérations TAKATAK » were re-read first; the Drive rules (LIVE only, no purchase, no external send, a SHA is announced only with proof it is served) were applied.

- **`main`** still `d8029393`; CI green (Crash replay, image, verify); "Deploy and verify Food Hub live" skipped (deliberately disabled).
- **Open PRs (4):** #331 (docs, base `main`), #332 (this file, base = #331 branch), #328 (draft BMO, head `35cb8ac3`, NO DEPLOY), **#333** (draft, "SMTP-only and FR/EN/ES locale foundation", head `72919920`; owned by other agents on board #105, not reviewed or touched here).
- **Production DB, the one read:** the three Skip functions are unchanged. `fh_apply_skip_lifecycle` 6-arg md5 `806681f4…`; 5-arg and `fh_apply_skip_notice` md5 `ae054a5f9dc183614644c9a323c305b5` (equal to `main`); EXECUTE `service_role` only. **New fact:** the latest registered migration version is `20261207035410`, newer than `20261206200055` (`install_fh_apply_skip_notice_d8029393`). Its name and content were not read (only one read was authorised); it did not change the Skip functions. Owner: confirm what it is.
- **Served version:** `foodhub.on2go.ca/api/release` and `/api/health` still no HTTP status from this sandbox; still the reported `64d328fb` (contains #160 by git history). `d8029393` is not claimed live.

**Still blocked on the owner:** (1) `service_role` test call of `fh_apply_skip_notice` on a fictional Skip order before deploying `d8029393`; (2) confirm the served version; (3) #277/#278 decision; (4) retarget #332 to `main` after #331; (5) identify migration `20261207035410`; (6) review #333 and #328; (7) TAKATAK skills/index absent from this container.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-07

---

## Update 2026-12-07 (third pass) — inventory re-verified; owner blockers restated (read-only)

Read-only. Nothing was merged, migrated, deployed or switched by this agent, and no secret was read or written.

- **`main`** is still `d8029393`. CI on that commit: Crash replay ×2, image and verify green; "Deploy and verify Food Hub live" skipped ×14 (workflow deliberately disabled; Coolify is the sole production writer).
- **Open PRs (3):** #331 (documentation, base `main`, head `49ab8684`); #332 (this file's update, base = #331 branch, so the diff is only this update); #328 (draft, BMO sandbox gates, head `353dac4f`, NO DEPLOY). #277 and #278 are not open; they are already recorded as merged on GitHub, and no revert or history rewrite is authorised.
- **Production database (catalogue only):** three Skip functions in `public`, each EXECUTE for `service_role` only (`anon`, `authenticated` false). `fh_apply_skip_lifecycle(text,text,jsonb,boolean,text,jsonb)` body md5 `806681f4…`; `fh_apply_skip_lifecycle(text,text,jsonb,text,jsonb)` and `fh_apply_skip_notice(text,text,jsonb,text,jsonb)` both `ae054a5f9dc183614644c9a323c305b5`, the latter equal to `main`. (The md5 values in the section below used a different normalisation and are not comparable.)
- **Served version:** `foodhub.on2go.ca/api/release` and `/api/health` still return no HTTP status from this sandbox. Reported as `64d328fb`, which contains #160 (merge commit `39871ee9`) by git history. `d8029393` is not claimed live.

**Still blocked on the owner**
1. One `service_role` call of `fh_apply_skip_notice` on a fictional Skip order, before deploying `d8029393`.
2. Confirm the served version (release endpoint or Coolify panel).
3. Decision on the #277/#278 merge policy.
4. Review #331, #332 and #328; retarget #332 to `main` after #331 merges.
5. The TAKATAK skills and their index are not present in this cloud container; provide them if they must be applied.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-07

---

## Update 2026-12-07 01:55 UTC — `fh_apply_skip_notice` is now installed; deployment still pending (read-only)

Supersedes the "open gate" paragraph of the update below. Nothing was merged, migrated, deployed or switched by this agent, and no secret was read or written.

- **Installed.** Migration `install_fh_apply_skip_notice_d8029393` (version 20261206200055) is registered in the FoodHub cloud project `takatak-foodhub`, installed by the owner. `public.fh_apply_skip_notice(text,text,jsonb,text,jsonb)` exists: `security invoker`, `search_path=pg_catalog`, EXECUTE for `service_role` only (`anon`, `authenticated` and `public` false).
- **Same code as the repo.** The installed function body, whitespace-normalised, has md5 `ae054a5f9dc183614644c9a323c305b5` (8904 characters), identical to the body in `supabase/foodhub.sql` and `supabase/INSTALL_ALL.sql` on `main` `d8029393`. The five-argument and six-argument `fh_apply_skip_lifecycle` remain untouched (md5 `33b2f178…` and `ace17e7f…`).
- **Still not proven:** an actual call with `service_role` (it writes, and needs the key; an agent did not do it). The owner should run it once on a fictional Skip order before the deploy.
- **Deployment:** production is reported to serve `64d328fb` (PR #327 merge, 2026-12-05 22:31 -0500), which is an ancestor of `main`; `main` is six commits ahead (#329, #330 and the workflow add/remove). `foodhub.on2go.ca`, `on2go.ca` and `takatak.ca` were unreachable from this session (no HTTP status), so the served release could not be read here. Do not claim `d8029393` is live.
- **PR #160** ("Appeler la cuisine pour les alertes des écrans de plateformes") merged 2026-11-26 05:34 UTC, merge commit `39871ee9`; that commit is an ancestor of `64d328fb` and of `main`. If production serves `64d328fb`, it contains #160; this follows from git history and the reported release SHA, not from a live read.
- **Open PRs:** #328 (draft, BMO, NO DEPLOY) and #331 (documentation). Nothing else. #277 and #278 remain an owner decision.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-07 01:55 UTC

---

## Update 2026-12-06 19:33 UTC — supersedes the stale statements below (read-only)

Read-only reconciliation requested by the owner. Nothing was merged, migrated, deployed, switched or configured, and no secret was read or written.

**GitHub (verified by API at this time)**
- `main` is `d8029393` (merge of #330 at 2026-12-06 19:06:56 UTC), after `cb41f1c1`, `5520dd15` (#329 one-shot workflow removed) and `d8a4c448` (#329).
- #325 is MERGED (2026-12-05 22:12:53 UTC). #329 is MERGED (18:20:27 UTC). **#330 is MERGED** (19:06:56 UTC); the "#330 is open" and "main is 5520dd15" statements below are out of date. #310 is closed, not merged.
- Open PRs: #328 (draft, BMO sandbox gates, NO DEPLOY) and #331 (documentation only). Nothing else is open.
- Food Hub CI and image are green on `d8029393`. The "Deploy Food Hub to Coolify" workflow runs are `skipped` for the recent `main` pushes, which matches the deliberately disabled job; the Coolify GitHub App remains the sole production writer and its journal is not readable from this session.
- #329's one-shot workflow only edited code, install SQL and the handoff on branches; it never touched a database.

**Database gate (FoodHub cloud project `takatak-foodhub`, catalogue reads only, no function called)**
- Migration `foodhub_skip_lifecycle_five_arguments_20261205` (version 20261205215908) is registered. `public.fh_apply_skip_lifecycle(text,text,jsonb,text,jsonb)` (five arguments, definition md5 `33b2f1783573b7783882447a871a6f0e`) now exists next to the untouched six-argument variant (md5 `ace17e7f51cc9312e208d2e9156c98cd`). Both: `security invoker`, `search_path=pg_catalog`, EXECUTE for `service_role` only (`anon` and `authenticated` false).
- **Open gate:** `main` (`d8029393`) now calls `db.rpc('fh_apply_skip_notice', ...)` (`lib/foodhub/repo.ts`), and its SQL defines `public.fh_apply_skip_notice(text,text,jsonb,text,jsonb)`. That function is **not installed** in the production database at this time (no `fh_apply_skip_notice` in `pg_proc`; latest migration is the one above). The five-argument `fh_apply_skip_lifecycle` that exists is no longer what the code calls.
- Consequence: any build of `main` at or after `d8029393` that serves Skip cancellation or provider-fallback notices before `fh_apply_skip_notice` is installed would fail those RPC calls. Install it (owner, from `supabase/foodhub.sql` @ `d8029393`, additive, six-argument function untouched) and run the `service_role` test **before** the deploy of this commit. The `service_role` call test has not been done by an agent: it writes to the database and needs the key.
- Not verified: which release production serves now. `foodhub.on2go.ca` was not reachable from this session, so no release SHA or health was read. Do not claim `d8029393` is live.

**Owner decisions still needed:** install `fh_apply_skip_notice` and run the `service_role` test before deploying `d8029393`; decide whether the now-unused five-argument `fh_apply_skip_lifecycle` stays or is dropped (not dropped here); the #277/#278 merge-policy conflict listed below; all owner-only dependencies below.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-06 19:33 UTC

---

## Current GitHub state observed

- Repository: `takatakca/foodhubca`; default branch `main`.
- Current main at audit time: `5520dd15a5f6fcb0867b9b4c93c0f35532f212ff`.
- Main's latest commit removes the temporary self-applying Skip RPC workflow. Its push has no matching Food Hub CI run; the related workflow_run deployment records are `skipped`.
- The GitHub Actions Coolify deploy workflow is deliberately disabled by an unconditional `false && ...` job condition. The workflow comments say the existing Coolify GitHub App is the sole production writer. Its native deployment journal was not accessible from this session.
- #327 is merged. #310 is closed without merge. #277 and #278 are already marked merged in GitHub; #327's merge history includes their changes. This conflicts with the owner's standing instruction that #277 and #278 must never be merged. Do not rewrite history or revert blindly; owner decision is required for any remediation.
- #329 is merged and its one-shot workflow was removed from main.
- #330 is open and mergeable, with Food Hub CI and image workflows successful on head `cb41f1c10f64112b289b084d72d23ed935f2cc6f`. It is a narrow production-compatibility correction: the five-argument notice worker calls `fh_apply_skip_notice`, while the six-argument `fh_apply_skip_lifecycle` contract is preserved.
- Important exact-head finding: current main's `lib/foodhub/repo.ts` still calls the five-argument `fh_apply_skip_lifecycle`; current main's SQL still defines that five-argument name. The #330 branch changes both to `fh_apply_skip_notice`. Therefore #330 is not yet delivered to main and must remain a pre-deploy gate. Do not merge it from this agent: the shared agent board says only the owner touches main.
- #331 is this documentation-only competitive review and finalization handoff; owner review required.

## Production and integration evidence

The newest direct production evidence available in the existing GitHub/Drive record is dated 2026-12-05, not a fresh read in this session:
- The last recorded release marker served `0101cf2d04b3653a492f856873603a93b9f4e9c8`; health was 7/7 and HTTP 200.
- That evidence predates current main `5520dd15`. A fresh HTTP read of `https://foodhub.on2go.ca/api/release` and `/api/health` could not be obtained from this session; public web retrieval was inaccessible and no connected authenticated browser/Coolify session was available. Do not claim the current main SHA is live.
- Latest production merchant audit in issue #46 (2026-12-05) recorded seven Uber links, all failing OAuth with `invalid_scope` for `eats.store`; zero direct DoorDash links; zero Skip links, JET sessions or pending JET requests; no explicit Clover destination for Saint-Léonard; one enrolled kitchen tablet with no authenticated heartbeat. Historical Uber order reports were not matched to a Food Hub order, Clover receipt or kitchen ticket.
- Drive's 2026-12-05 records report the PostgreSQL Coolify endpoint `rest.foodhub.on2go.ca` was still HTTP 503 at the latest recorded check. The migration from the existing cloud database to self-hosted PostgreSQL Coolify has not been approved by the owner. The current live runtime's database target and backup/restore proof need a fresh owner-authorized read.
- Clover App Market status was recorded as Pending, with no verified production OAuth installation. Six Skip tablet contracts/shipments are not proof of physical receipt, JET authorization or kitchen delivery.
- The latest integration status explicitly says no real end-to-end platform order is certified. Do not turn on `LIVE_CONNECTORS_GLOBAL_ENABLED` or claim 100% live completion without partner authorization and independently observed natural merchant traffic, kitchen receipt and POS evidence.

## Owner-only dependencies — isolate, do not bypass

1. Choose and authorize the canonical database target. Do not migrate or write production data until the owner approves the target and the service has a proven backup/restore path.
2. Provide/obtain Uber Eats production scope `eats.store` and verify each real store identity and destination Clover merchant before changing mappings.
3. Obtain DoorDash production credentials/webhook authorization and reconcile the real store IDs to locations, tills and tablets.
4. Obtain Skip JET API credentials and each real restaurant ID, tablet assignment and activation evidence.
5. Resolve Clover App Market review, production OAuth installation and merchant consent.
6. Identify the physical Saint-Léonard Clover merchant/register/printer and confirm all real kitchen device assignments.
7. Resolve tablet certificate compatibility without uninstalling or erasing existing enrolled devices.
8. Obtain the Contabo/Coolify incident cause, native deployment journal, current release SHA, current health and external backup/restore evidence.
9. Keep BMO #328 separate and NO DEPLOY until the official BMO contract, approval, OAuth/consent and owner decision are present.
10. The owner must resolve the historical #277/#278 merge-policy conflict. No branch rewrite/revert is authorized here.

## Work that can proceed without owner credentials

- Review #330 exact diff and CI; keep it narrow and preserve both RPC contracts. Do not deploy the SQL change until the owner-authorized database is identified and the pre-deploy read-only catalog check is complete.
- Continue static code/security review, docs, FR/EN accessibility/performance checks, API contract validation, deterministic recovery tooling and partner onboarding documentation.
- Keep the Deliverect competitor review and Revenue Recovery Evidence Workbench proposal in #331. The proposal is a native, no-subscription, draft-only evidence assembler using existing Disputes/Money/Watchtower records. It must never invent evidence or submit claims/refunds/messages automatically. This is a proposed feature, not implemented or live-validated.

## Competitor: Deliverect Canada

Deliverect's official Canada product pages describe centralized orders and menus, cross-channel stock/86, multi-location analytics, an operational Delivery Manager App, 1,000+ advertised integrations, and broader APIs/modules for ordering, payments, loyalty, CRM, dispatch, KDS, coupons, gift cards and upsells. It also markets Sentinel revenue-protection features such as guest-sentiment analysis and intelligent refund-dispute handling.

Food Hub already has core order management, menus/86, Watchtower, insights, Money, reconciliation, disputes and multi-location workspaces. The most useful additive gap is not another order board: it is a provenance-preserving Revenue Recovery Evidence Workbench that turns existing event/receipt/ticket/contact records into a bilingual, auditable draft evidence packet for a human to review.

First-party competitor sources:
- https://www.deliverect.com/en-ca/deliverect-restaurants
- https://www.deliverect.com/en-ca/delivery-manager-app
- https://www.deliverect.com/en-ca
- https://developers.deliverect.com/

## Completion statement

**Not complete at 100%.** This audit verifies GitHub metadata, current source files, PR state and prior dated production records. It does not verify the current live release, the current database endpoint, partner authorizations, real order flow, physical tablet heartbeat, kitchen print, Clover receipt, production backup/restore or the owner-only approvals above.

— signé : Taktak · 2026-12-06
