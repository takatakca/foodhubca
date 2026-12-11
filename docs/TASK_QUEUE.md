## Reprise prioritaire 2026-12-10/11 — état vérifié après #347 (remplace les statuts LIVE historiques ci-dessous)

- **FH-003 / FH-005 : NOT CERTIFIED actuellement.** L'ancien statut DONE daté du 2026-11-13 est historique et ne prouve pas la livraison du main courant. Main = `5c1881560171c4d0fdaa6cba7ab6eba2aaad091a` après fusion #347. Les contrôles exact-head de #347 sont verts, mais CI/image push de main `48682151441` / `48682151507` étaient encore en cours. Le dernier relevé opérateur #46 du 10 décembre indique `/api/release` sur l'ancien SHA `7aaee938`, health 7/7 mais vérification complète en échec/503 ; les sondes de cette session ne passent pas DNS avant HTTP.
- **FH-006 / FH-007 : BLOCKED.** Aucun reçu Clover/cuisine réel. Uber `eats.store` refusé ; Skip JET/posLocationId non confirmés ; DoorDash re-apply réservé à Matt.
- **FH-023 : BLOCKED (propriétaire).** Dernier inventaire connu 0/18 ; accès au PC Windows/Opera existant et preuves des sessions requis.
- **#349 : REVIEW / CI en cours.** Réconcilier la branche avec main après résultats exacts des jobs, préserver #347, puis CI/image sur la composition finale.
- **#341 / #342 : DRAFT.** Toujours à réconcilier avec le main courant ; ne pas rebase/merge à l'aveugle.
- **Drive : non mis à jour** (aucun connecteur Drive disponible dans cette session).

Prochaine action : obtenir le résultat des workflows main et #349, puis réconcilier #349 sans fusion prématurée ; exécuter `verify:live` au SHA complet de main depuis un réseau autorisé ; obtenir 18/18 + reçus Clover réels. Aucun achat, paiement, commande, re-apply DoorDash ou déploiement manuel.

— GPT-6 @ ChatGPT mode Chat · 10 décembre 2026 19:35 HNE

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
