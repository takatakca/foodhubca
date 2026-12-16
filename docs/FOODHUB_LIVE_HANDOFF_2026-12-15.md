# FoodHub — exact-SHA production recheck and successor handoff

**Date:** 15 December 2026, approximately 13:01 EST (America/Toronto)
**Repository:** https://github.com/takatakca/foodhubca
**Decision:** **NO-GO — main is not currently certified LIVE.**

## Current Git source

- main = 61838ef0569486e26251a9a242e64ba63e940a73 (merge PR #391).
- Main CI #1684 passed: https://github.com/takatakca/foodhubca/actions/runs/49485300086. The current issue #46 evidence records 3,316 tests passed / 20 skipped, 660 integration checks, and PostgreSQL crash replay 37/37.
- Main image #1300 succeeded and was published as sha256:306b3db79b23cf6ac9bee977e701be2058e262754fd0c708f7850ba50f1395ae: https://github.com/takatakca/foodhubca/actions/runs/49485300157. Image publication does not identify the running production container.

## Exact public release evidence

- Manual production verification #132 expected 61838ef... and failed at 08:15:24 EST with the exact output: /api/release is on a different SHA: de9488c. https://github.com/takatakca/foodhubca/actions/runs/49548647305.
- Verification #133 passed only when expected SHA was the older de9488c8276d1807fc52c70dc5aad5756dd0ad68. https://github.com/takatakca/foodhubca/actions/runs/49549243396.
- Deploy workflow #1258 was skipped by design. .github/workflows/coolify-deploy.yml sets the old Actions deploy job to if: false; the existing native Coolify GitHub App is the only production writer. Do not re-enable the retired controller or trigger another deploy.
- Scheduled production verify #134 was skipped because opt-in variable FOODHUB_PRODUCTION_VERIFY_ENABLED was not true.
- Existing operator notes put Coolify jobs 4671 (webhook) and 4672 (manual) in the queue but do not establish their final result. The Coolify tracking API previously returned 401 without an authenticated session. See https://github.com/takatakca/foodhubca/issues/46#issuecomment-7741085599 and https://github.com/takatakca/foodhubca/issues/46#issuecomment-7744743990.
- Latest public read-only series on #46 recorded /hub, /api/release, /api/health, /login, /commander and directory HTTP 200; /api/foodhub/orders anonymous HTTP 401; health 7/7; relay /healthz 200. The served SHA remained de9488c..., so the exact-main release gate remains failed. The last noted screen-agent state was 0/6 operational (four crashed, two blank). https://github.com/takatakca/foodhubca/issues/46#issuecomment-7740836741.

## Exact next action

1. An already-authorised operator opens the existing Coolify session and reads the final state of jobs 4671 and 4672, plus the currently active container/image digest and source SHA. Do not retry, redeploy or send another webhook until this state and absence of a duplicate are proved.
2. If an existing job has already published 61838ef..., run external read-only GETs with fresh UTC timestamps: /api/release HTTP 200 with the full exact SHA; /api/health 200/all checks OK; /hub 200; /login 200; /api/public/directory 200 with expected CORS; anonymous /api/foodhub/orders 401; relay /healthz 200; verify current tablet/relay status.
3. If the current image does not match main, the authorised operator follows the native Coolify release procedure only after confirming no duplicate deployment is active and reviewing backup/restore/rollback. This session has no authenticated Coolify/VPS1 access and did not deploy.
4. Keep partner authorization, Clover sandbox and actual kitchen acceptance as separate open gates. No real orders/payments were tested or sent here.

## Constraints and recordkeeping

- GitHub append-only note prepared on a documentation branch; no change to main and no merge.
- Google Drive release tracker could not be reached via an available Drive connector in this session. No Drive update is claimed. The authorized Drive operator must append this result and read it back.
- No email, payment, purchase, upgrade, credit, reset, logout, account addition, code entry, production write, DB/DNS/secret change, merge or deployment performed.

Handoff: start from repo takatakca/foodhubca / main 61838ef0569486e26251a9a242e64ba63e940a73; first check jobs 4671/4672 and active image read-only. Current disposition remains NO-GO.

---

# Re-sonde 13 h 46–13 h 47 HNE — 15 décembre 2026

## Verdict

**NO-GO inchangé.** Le dernier GET public consigné par un autre agent (13:43:28 HNE) sert toujours `de9488c8276d1807fc52c70dc5aad5756dd0ad68`, tandis que main reste `61838ef0569486e26251a9a242e64ba63e940a73`. La différence de SHA est confirmée par le relevé #358 du 15 décembre à 13:44:10 HNE : https://github.com/takatakca/foodhubca/issues/358#issuecomment-7745783807.

## Mes nouvelles tentatives directes

Sept GET non authentifiés ont été démarrés à 13:46:29 HNE. Tous se sont arrêtés avant réponse HTTP (HTTP 000, curl exit 6, `Could not resolve host`) : `/api/release`, `/api/health`, `/hub`, `/login`, `/api/public/directory`, `/api/foodhub/orders` et `ecrans.on2go.ca/healthz`. Les horodatages de départ exacts et les résultats sont dans `docs/AGENT_HANDOFF.md`, section « Vérification de 13:46–13:47 HNE depuis cette session ».

À 13:47:28 HNE, résolution externe Cloudflare DoH tentée directement via IP 1.1.1.1 : échec de connexion, HTTP 000 / curl exit 7. La lecture Web a aussi refusé les sept URLs. Aucun statut HTTP courant ne peut être prétendu de ces essais; ces échecs ne prouvent pas une panne du domaine public.

## Coolify et écrans

4671/4672 restent sans reçu terminal dans les traces consultées; ils étaient en file derrière 4669 à 02:08 HNE. L'API Coolify renvoie 401 et le portail montre la connexion. Pas de session opérateur/VPS1 accessible. Le relevé #358 à 13:44:10 HNE confirme 0/6 écran utilisable malgré des heartbeats frais, aucun magasin affecté et capture désactivée.

## PR #393

OPEN / DRAFT / non fusionnée. CI #1690 SUCCESS; image #1304 build+smoke SUCCESS, étapes push/registre SKIPPED en raison du contexte PR. Run CI : https://github.com/takatakca/foodhubca/actions/runs/49611212647. Run image : https://github.com/takatakca/foodhubca/actions/runs/49611212630. Aucun effet sur la production.

## Action suivante

Opérateur Coolify autorisé : examiner 4669, 4671, 4672, la file entière, UUID, SHA, statut terminal, première erreur, rollback et digest réellement chargé par replica, strictement sans Retry/Deploy. Après preuve de disponibilité/libération de la file et validation sauvegarde/rollback, une unique publication native pourrait être considérée si nécessaire. Puis refaire les sept GET depuis un réseau externe et vérifier le SHA exact `61838ef0569486e26251a9a242e64ba63e940a73`.

Drive non modifié; aucun accès au connecteur Drive. Aucun reset/logout, ajout/changement de compte, code/mot de passe, email, envoi externe, paiement, achat, upgrade, crédit, merge, déploiement, retry ou redémarrage effectué. `TAKATAK_DONE` demeure interdit.

---

# Re-certification 15:19 HNE — 15 décembre 2026

**Verdict NO-GO maintenu.** Main confirmé : `61838ef0569486e26251a9a242e64ba63e940a73`. La dernière preuve de prod encore exploitable est le GET externe du 13:43:28 HNE, qui servait `de9488c8276d1807fc52c70dc5aad5756dd0ad68` (commentaire #358 7745783807). Aucune réponse HTTP plus récente n'a pu être obtenue dans cette passe.

## Probes

Sept GET anonymes à 15:19:18–15:19:34 HNE, sur release, health, hub, login, directory, commandes anonymes et relais `/healthz`, ont tous échoué avant HTTP : curl exit 6, HTTP 000, résolution DNS impossible. Le lecteur Web a refusé les sept URL. Il s'agit d'une limite de ce chemin de sonde, pas d'une preuve d'indisponibilité publique.

## GitHub / PR #393

- PR toujours OPEN / DRAFT / non fusionnée, base main `61838ef...`, tête exacte avant cet append `b849e2e218f98a849e544933d582284ed806a8b2`.
- CI #1692 sur cette tête : completed SUCCESS, vérification et replay PostgreSQL compris.
- Image #1306 : completed SUCCESS, build et smoke-test SUCCESS; digest local OCI `sha256:f4d579d1cc361c10600ed694484b9b11c66bfb63b066a7102a3a1425d7f67829`. GHCR login, push et vérification registre SKIPPED (`PUBLISH=false`, pull_request); pas de digest image active attesté.
- Deploy Actions #1261 / run `49620976338` pour main `61838ef...` : SKIPPED, ne prouve aucune livraison.

## Coolify / écrans / Drive

4669/4671/4672 : aucun reçu terminal, statut de file, rollback ou digest par replica vérifié. La dernière note opérateur de 14:10 HNE confirme l'absence de reçu et bloque sur Coolify authentifié/VPS1. Dernière grille documentée : 0/6 utilisables (quatre `crashed`, deux `blank`); aucune lecture plus récente. Google Drive : plugin `DISABLED_BY_ADMIN` / `NOT_AVAILABLE`; aucune écriture Drive revendiquée ou tentative de contournement.

## Suite

Maintenir NO-GO. Opérateur autorisé doit lire Coolify jobs 4669/4671/4672, file complète, images/digests et rollback dans la session déjà authentifiée — sans Retry/Deploy. Puis refaire sept GET depuis réseau externe fonctionnel et confirmer SHA exact, santé, relais et 6/6 écrans. Aucune action opérationnelle, admin, mail, paiement ou mutation de production effectuée ici; seule cette note append-only sur la branche PR est modifiée. `TAKATAK_DONE` interdit.


---

# Reprise de certification LIVE — 20 h 31 HNE, 15 décembre 2026

**NO-GO maintenu; ne pas émettre TAKATAK_DONE.** Main `61838ef0569486e26251a9a242e64ba63e940a73`, PR #393 OPEN/DRAFT/non fusionnée, head avant cet append `4d5811fb1a2d97bb2329ef38c4825c9ee34d1964`.

## CI / image / deploy

- CI #1694 sur la tête exacte : SUCCESS; logs = 3 284 tests unitaires passés / 52 ignorés, 660 validations intégration passées / 0 échec, replay PostgreSQL 37/37.
- Image #1308 : SUCCESS; build OCI local digest `sha256:b225c64a7f69b48aa157692daf99c838ff5557fd14e1f7c4a6c56ee6fbab85ff`, `docker.io/library/foodhub:ci`; `PUBLISH=false`, GHCR login/push/check SKIPPED. Le health smoke isolé a répondu 503 sans DB live, accepté par la procédure d'image; pas une preuve santé de production.
- Deploy #1263 run `49640097829` main : SKIPPED. Neuf runs de déploiement connus sur main sont SKIPPED; workflow neutralisé par conception, Coolify GitHub App reste writer.

## Probes à 20 h 31 HNE

Les sept GET anonymes demandés (release, health, hub, login, directory, commandes sans auth et relay healthz) ont tous échoué avant HTTP à 20:31:31–20:31:46 HNE : curl exit 6 / HTTP 000 / DNS impossible. Le lecteur Web a également refusé les sept URLs. Ce sont des échecs du chemin de sonde, pas des statuts d'origine. Dernière preuve externe exploitable retrouvée : 19 h 02–19 h 06 HNE, SHA servi `de9488c...`, main `61838ef...`, santé 7/7 et relais 200.

## Coolify / écrans / logs

4669/4671/4672 : dernier statut connu, 4671 et 4672 en file derrière 4669 à 02 h 08 HNE; aucune fin, aucun reçu UUID/SHA, aucune image/digest actif, rollback ou file actuelle confirmés. Coolify 401/login; navigateur d'origine indisponible; aucun accès VPS1. Dernier relevé écran 16 h 29 HNE = 0/6 (5 crashed, s15 blank), six incidents critiques ouverts; aucune mesure plus récente.

## Drive et suite

Google Drive reste `DISABLED_BY_ADMIN` / `NOT_AVAILABLE`; aucune lecture ou écriture Drive revendiquée. Prochaine action : opérateur déjà autorisé lit en Coolify les fins 4669/4671/4672, UUID/SHA/statuts/erreurs/rollback, la file et chaque image/digest actif et de retour, sans Retry/Deploy; collecte ensuite logs expurgés VPS1 des six paires + relais. Puis seulement : sondes externes fonctionnelles, exact SHA et 6/6 portails validés.

Aucune mutation production, deploy/retry/rerun/merge/webhook, reset, upgrade, achat, paiement, crédit, logout, compte/permission admin, code, email ou envoi externe. Append documentaire seulement.

— GPT-6 @ ChatGPT, 2026-12-15 20:31 HNE


---

## Relance successeur 23:06 HNE — 15 décembre 2026

**Verdict : NOT DONE — HOLD / NO-GO LIVE.** Cette reprise n'autorise ni retry, ni webhook, ni déploiement, ni merge. Aucun TAKATAK_DONE.

### GitHub / livraison
- Main relu : `61838ef0569486e26251a9a242e64ba63e940a73`; PR #393 reste OPEN / DRAFT, branche `docs/foodhub-live-handoff-20261215`, head `cd883eca1af8916ab44de89520a85e10e00845f5`, base main inchangée.
- CI PR #393 : run `49693829759` SUCCESS; image PR : `49693829669` SUCCESS. Ce sont des validations de branche PR, pas une publication production.
- Déploiements main `49695077088`, `49693841045`, `49640097829` : tous COMPLETED / SKIPPED. Le workflow `.github/workflows/coolify-deploy.yml` contient toujours `if: false && ...`; Coolify natif reste l'unique writer. Aucun workflow de déploiement réactivé.
- L'API GitHub annonce `main.protected=false`; query des rulesets retourne `[]`. L'endpoint de protection de branche a renvoyé 403 « Resource not accessible by integration » : aucune preuve positive de protection requise n'a pu être obtenue.
- Claim sur le board #105 impossible : GitHub renvoie 403 « Commenting is disabled on issues with more than 2500 comments ». Cette reprise est documentée dans le PR #393 à la place; aucune claim concurrente FoodHub plus récente que la passe Screen 8 clôturée par #7754084474 n'a été trouvée.

### Coolify / accès opérateur
- Les reçus terminaux des jobs Coolify 4669, 4671 et 4672 restent non obtenus : UUID, SHA source, statut terminal, première erreur expurgée, ordre de file, digest OCI actif et fallback par replica, routage et rollback ne sont pas corrélés.
- Tentative de lecture des onglets via Browser : échec exact « Browser access requires the originating browser context. Open ChatGPT in the browser with the connected extension and try again. » Aucun contexte navigateur d'origine ni session Coolify/VPS1 authentifiée accessible. L'ancienne API Coolify avait retourné 401; aucune authentification, Retry ou Deploy tentée.
- Les sept GET publics (release, health, hub, login, directory, commandes anonymes, relay healthz) ont été refusés par le lecteur Web avant réponse HTTP. Aucun statut HTTP/SHA courant n'est inféré de ces refus. Dernière preuve publique antérieure exploitable : 19:02–19:04 HNE, SHA servi `de9488c8276d1807fc52c70dc5aad5756dd0ad68`, différent de main.

### PostgreSQL / supervision — SELECT uniquement
Projet Supabase `takatak-foodhub`, ref `uwowuktwcsxbvnfjjpwh`, statut `ACTIVE_HEALTHY`.
- `public.fh_docs` contient six `platform_screens`. Dernier snapshot retourné autour de 04:11 UTC : s01 DoorDash crashed (956 reloads), s02 DoorDash crashed (956), s09 Uber Eats crashed (968), s10 Uber Eats crashed (966), s15 Skip blank (0), s16 Skip crashed (0). Six agents `agent-1.8.0` signalent encore leur présence, mais les six n'ont aucun pageHost, aucune affectation de magasin et `captureReader=off`.
- `public.fh_docs` / incidents : six incidents `screen_down` severity critical et status open; un `platform_silent` Uber Eats warning open; un `device_offline` tablette PPP PIZZERIA critical open. Aucun écran utilisable : 0/6.
- `fh_activity` : six événements `screen_down` à 21:00:34–35 UTC; aucun `screen_open` ni `screen_reload` dans la fenêtre 21:00–21:14 UTC. Ces événements ne prouvent pas le début de panne ni l'activité des onglets.
- Logs Supabase de cette fenêtre : appels REST `fh_docs` / `fh_kv` observés en HTTP 200; PostgreSQL n'a retourné que `LOG` / SQLSTATE `00000`, aucun ERROR. La fenêtre 04:00–04:12 UTC montre également les GET/POST/PATCH observés sur ces tables en 200 et seulement des entrées PostgreSQL LOG. Cela réduit la piste d'une panne générale PostgREST/PostgreSQL, mais ne remplace pas les journaux navigateur/agent VPS1.
- `fh_channel_stores` : sept lignes Uber Eats, online=true; aucune ligne DoorDash/Skip dans cette table. `fh_orders` : quatre commandes historiques terminées seulement (deux DoorDash, deux Uber Eats), dernière DoorDash le 27 novembre et dernière Uber Eats le 16 octobre UTC. Aucun test de commande ou paiement n'a été envoyé.

**Note d'horloge :** les dernières lignes Supabase sont estampillées vers 04:11 UTC (23:11 HNE), soit environ cinq minutes après l'heure locale de cette reprise (23:06 HNE). Conserver les horodatages source et ne pas les présenter comme une horloge synchronisée.

### Blocage exact / prochaine action
**BLOCKED ON OWNER-OPERATOR CONTEXT.** Le propriétaire/opérateur doit ouvrir ChatGPT dans le navigateur d'origine avec l'extension connectée et la session Coolify/VPS1 déjà authentifiée, puis fournir/autoriser une lecture seule des reçus 4669/4671/4672, de la file native, des digests actifs/fallback par replica, du routage/rollback et des logs expurgés des six paires navigateur-agent + passerelle pour 2026-12-15 21:00–21:15 UTC. Ensuite seulement, refaire les sept GET depuis un réseau externe fonctionnel et certifier les six portails. Les validations Clover, fournisseurs, commandes et paiements restent indépendantes et non prouvées.

Aucune donnée Supabase modifiée; aucune commande réelle, transaction, email, paiement, achat, reset, logout, changement de compte, secret, merge, retry, webhook ou déploiement effectué.

---

## Contrôle GitHub indépendant — 16 décembre 2026 — reprise P0 sans publication

**Statut : NO-GO LIVE, aucune certification de production.** Contrôle effectué par ChatGPT GPT-6 le 16 décembre, sans accès à la session Coolify et sans tentative d'écriture en production.

- `main` actuel lu depuis l'API GitHub : `61838ef0569486e26251a9a242e64ba63e940a73` ; sa CI [49485300086](https://github.com/takatakca/foodhubca/actions/runs/49485300086) et son image [49485300157](https://github.com/takatakca/foodhubca/actions/runs/49485300157) indiquent `completed/success`, sans certifier le conteneur actif.
- CI [49716600708](https://github.com/takatakca/foodhubca/actions/runs/49716600708) et image [49716600736](https://github.com/takatakca/foodhubca/actions/runs/49716600736) de la PR documentaire #393, tête `f890db08883927397ccc82d2cc85fae04f9c0f32` avant ce contrôle : `completed/success`. Nouvel append non encore testé au moment de sa rédaction.
- Le [run de vérification stricte 49548647305](https://github.com/takatakca/foodhubca/actions/runs/49548647305) est `failure` sur le SHA main ; la preuve décrite dans cette PR indique que le serveur exposait `de9488c8276d1807fc52c70dc5aad5756dd0ad68`. Cette mesure est historique et ne vaut pas lecture du LIVE aujourd'hui.
- Le run planifié de vérification [49755538928](https://github.com/takatakca/foodhubca/actions/runs/49755538928), ainsi que les récents runs de livraison GitHub, sont `skipped`. La livraison native Coolify est le seul contrôleur prévu : ne pas activer l'ancien workflow ni créer de second writer.
- Inventaire actuel de l'API GitHub : **34 PR ouvertes** et **2 issues ouvertes** (#367 intégrité commande/menu et #358 écrans relais); la coordination #105 et l'issue historique #46 sont fermées et ne doivent pas être présentées comme issues ouvertes. Il reste notamment les PR #374, #376, #377, #380, #381, #389 et #390 à réconcilier/valider, sans les fusionner séparément à l'aveugle. #378 est empilée sur #362.
- Le guide `AGENTS.md`, le `WORKLOG.md` entier (248 lignes) et `README.md` ont été lus. La PR #393 existe déjà pour cette relève : ne pas créer une seconde PR documentaire concurrente. La politique de coordination #105 impose un claim, mais son historique consigne un refus de commentaire au plafond de 2500; cette relève reste sur la PR existante.

### Ordre de travail recommandé et contrôle de sortie

1. **Geste opérateur personnel (lecture seule)** : dans la session Coolify/VPS1 authentifiée existante, relever le statut terminal et l'UUID des jobs 4669/4671/4672, l'ordre de file, l'image/digest et le SHA réellement actifs par replica, le rollback, et les premières erreurs expurgées. Ne pas cliquer sur Retry/Deploy, ne pas ouvrir de deuxième application.
2. **Preuve HTTP indépendante** : depuis un réseau externe, exécuter le script `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 61838ef0569486e26251a9a242e64ba63e940a73` sans identifiants; attendre release exact, santé avec base OK, annuaire/CORS, login 200 et commandes anonymes 401. Documenter les résultats et non seulement le code final du workflow.
3. **Geste propriétaire** : ouvrir les six portails de plateforme par leurs sessions autorisées; gérer soi-même les MFA/codes et vérifier un à un les rattachements marchand/cuisine. Dernier relevé antérieur : 0/6 utilisables; ne pas prétendre que ce chiffre est une lecture nouvelle.
4. **Après seulement**, revoir les candidats de durcissement de commande et leur ordre de composition; faire tourner CI + image sur chaque SHA, puis obtenir une autorisation distincte de fusion/publication. Garder connecteurs live désactivés jusqu'à recette Clover/fournisseurs, sans commandes réelles ni achats dans cette mission.

Aucun fichier d'application, workflow, configuration, base, secret, DNS, compte, session de portail, commande ni paiement n'a été modifié. **Ne pas fusionner cette PR ni aucune autre sans le oui explicite du propriétaire pour cette opération.**

— signé : ChatGPT GPT-6 @ Chat · 2026-12-16
