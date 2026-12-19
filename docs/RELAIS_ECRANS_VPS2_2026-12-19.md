# Écrans virtuels sur vps2 : plan de reprise (2026-12-19)

Ordre de Matt, 2026-12-19 12:51 HNE : la route est **les écrans virtuels** (pas l'autorisation de l'API Uber) :
écran connecté par magasin / cuisine → capture des commandes → Food Hub → Clover → sonnerie prioritaire. Migration
vps1 → vps2 ordonnée : **ne plus charger vps1**. **Rien n'est réactivé** chez Uber / DoorDash / Skip avant la preuve.

Ce fichier dit ce qui est prouvé, ce qui a été corrigé, et la suite exacte. Guides existants, à ne pas réécrire :
`docs/PLATFORM_SCREENS_RELAY.md` (installation, capture), `docs/PLATFORM_SCREENS.md` (fonctionnement),
`docs/ORDER_SCREENS_RESCUE.md` (voie Android).

## 1. État prouvé (lecture seule, 2026-12-19 12:45–13:19 HNE)

| Fait | Preuve |
|---|---|
| 6 écrans web (s01/s02 DoorDash, s09/s10 Uber Eats, s15/s16 Skip), agent 1.8.0, aucun magasin affecté, lecteur de capture éteint | base de production (`platform_screens`), relevés #358 |
| DoorDash / Uber : alternent entre « connexion demandée » (hôte sain) et « planté » ; ~960 rechargements automatiques par écran en 2,3 jours | `docs/FOODHUB_LIVE_HANDOFF_2026-12-15.md`, relevés du 17 au 19 déc. |
| Skip : « vide », 0 rechargement, depuis le 12 déc. | idem |
| Skip envoie un écran déconnecté vers `api.skipthedishes.com/auth/realms/SkipTheDishes/…` (titre « Sign in to Skip », case « Verify you are human ») | navigateur, 12:58 HNE, depuis les deux adresses du portail |
| Les 4 commerces Uber suspendus sont 4 des **9 magasins NDG que Food Hub ne connaît pas** (§4) | `data/actual/platform-stores-uber.json` + base de production |
| Version servie = `main` `ed880e1d`, santé 7/7, relais `ecrans.on2go.ca/healthz` = `ok` | `/api/release`, `/api/health`, 13:19 HNE |
| Aucune commande n'est jamais entrée par une API de plateforme : les 4 commandes de la base viennent de Clover | `fh_orders` (4 lignes, `channel_store_id = clover:…`) |

## 2. Corrigé dans le code (agent relais 1.9.0, PR « relay self-heal »)

1. **Skip jamais reconnu.** L'agent ne connaissait pas la vraie page de connexion de Skip : l'écran restait « vide »,
   sans rechargement, et le remplissage de connexion était refusé. La page du domaine d'identité de Skip est
   maintenant une page de connexion (rien d'autre sur cet hôte n'est accepté).
2. **Aucune reprise sans onglet suivi.** Un agent redémarré, ou un navigateur parti avant le réseau (page d'erreur),
   ne rechargeait jamais rien (0 rechargement). Il reprend maintenant un onglet **vide** (ou en ouvre un) et retourne
   au portail affecté. Un onglet sur un autre site n'est jamais remplacé (le propriétaire y est peut-être en train de
   se connecter).
3. **Boucle de rechargement.** Une page qui échoue était rechargée toutes les 40 s, sans fin : sur un hôte lent cela
   l'entretenait, et des centaines de rechargements d'une page de connexion sont ce qu'une plateforme bloque. Délai
   maintenant 2, 4, 8, 16 puis 30 contrôles (10 min) ; remis à zéro après 5 minutes stables ou une commande de Food Hub.
4. **Cause dite dans le journal du relais**, une fois par changement (hôte seulement, jamais un chemin ni une commande) :
   `docker compose logs s15-agent` dit pourquoi l'écran est « vide » ou « planté ».
5. **Nom d'hôte fixe par navigateur** (`fh-s01`…) : après un redéploiement ou un déplacement des profils, Chromium
   reconnaît son propre verrou de profil au lieu d'attendre sur une fenêtre « profil utilisé par un autre ordinateur ».

Rien de cela ne lit, n'accepte ni ne clique une commande. La capture reste éteinte tant que le propriétaire ne
l'allume pas (§6).

## 3. vps2 : ordre des gestes (opérateur de l'hébergement)

1. **Capacité.** Le guide compte 2 vCPU / 4 Go pour 3 à 4 écrans web (`shm_size` 1 Go chacun) : pour 6 écrans, au
   moins 4 vCPU / 8 Go **libres**, en plus de Food Hub. Cause probable des « planté » sur vps1 : un hôte saturé (pages
   qui ne répondent plus en 8 s). Non prouvé sans les journaux du relais ; l'agent 1.9.0 écrit maintenant la cause.
2. **Un seul relais par numéro d'écran.** Arrêter le service `foodhub-ecrans-relais` de vps1 **avant** de démarrer
   celui de vps2 : deux agents avec le même `sNN` se contredisent toutes les 20 s.
3. **Profils.** Aucun des 6 écrans n'est connecté : ne rien copier, partir de profils neufs sur vps2.
4. **Démarrer** depuis `deploy/screens/` de la version qui contient l'agent 1.9.0 (`setup.sh`, ou
   `node generate.mjs` + `docker compose up -d --build`). Variables, **noms seulement**, valeurs reprises de vps1 dans
   Coolify, jamais dans GitHub ni dans une conversation : `FOODHUB_URL`, `FOODHUB_SCREENS_AGENT_TOKEN` (la même que
   Food Hub), `FOODHUB_ORIGIN`, `SCREENS_VIEW_USER`, `SCREENS_VIEW_PASSWORD`.
5. **DNS.** `ecrans.on2go.ca` (enregistrement A) → adresse de vps2. Food Hub garde
   `FOODHUB_SCREENS_VIEW_HOSTS=ecrans.on2go.ca`.
6. **Contrôle.** `https://ecrans.on2go.ca/healthz` répond `ok` ; dans Food Hub → Magasins → Écrans des plateformes, les
   6 tuiles passent à « connexion demandée » en moins d'une minute (plus « planté » ni « vide »).

**Android (app du Play Store dans un appareil virtuel).** Le kit le sait (`mode: "android"`), mais il faut `/dev/kvm`
sur l'hôte (`ls -l /dev/kvm`) et une image Android avec le Play Store à construire, puis une connexion Google du
propriétaire par appareil. Un VPS n'expose en général pas KVM. Et l'app Android ne donne à l'agent qu'un **nombre** de
notifications, jamais le contenu d'une commande : la capture vers Clover n'existe que pour les écrans web. L'écran web
« Uber Eats Orders » est le même gestionnaire de commandes que l'app, dans un navigateur : c'est la voie qui peut
marcher aujourd'hui. Android reste possible ensuite, sur un hôte avec KVM.

**Skip est le cas à part.** L'écran web de Skip est le portail de gestion du partenaire, pas les commandes en direct :
celles-ci n'existent que dans l'app Android « Partner Live Orders » (`docs/ORDER_SCREENS_RESCUE.md`). Pour Skip, la
tablette de la plateforme ou un appareil Android virtuel (KVM) reste donc nécessaire ; un écran web Skip connecté ne
montrera pas de commande. Uber Eats et DoorDash ont un vrai écran de commandes web.

## 4. Affectation des cuisines (après la migration, pas avant)

Les 7 magasins Uber enregistrés dans Food Hub sont ceux de **Saint-Léonard** (5839 Jean-Talon E), rangés à tort sous
`NDG_6284`. Les 9 magasins de **NDG** (6280 Somerled) ne sont pas enregistrés ; les 4 suspendus (★) en font partie.

| Cuisine | Magasin sur Uber | Identifiant Uber | Dans Food Hub aujourd'hui |
|---|---|---|---|
| Saint-Léonard | Pi pita (Hochelaga) | `b6b36ca0-bc57-50d0-a184-1d28bf74771f` | `NDG_6284` (faux) |
| Saint-Léonard | PPP Pizzeria (Hochelaga) | `627d09f0-8fb4-57f2-8ec1-6a71984ad267` | `NDG_6284` (faux) |
| Saint-Léonard | Gâteaux Montreal (Hochelaga) | `d4e00c50-971f-5eb4-afa2-d48231f98a48` | `NDG_6284` (faux) |
| Saint-Léonard | O'OEUFS Express (5839 Jean-Talon) | `c5585882-ab06-5a2f-bbc2-66fe5ec9179c` | `NDG_6284` (faux) |
| Saint-Léonard | Nutri Shake (Hochelaga) | `8c0a69ee-1667-5aa7-a8e6-7fdb707095da` | `NDG_6284` (faux) |
| Saint-Léonard | Bolon Café (Hochelaga) | `8179598e-a40f-509e-8b03-59ce49d57d77` | `NDG_6284` (faux) |
| Saint-Léonard | BIN MOLLE & BIN DURE (Hochelaga) | `7656b055-48d1-5f46-a6a7-2a0d23668c0b` | `NDG_6284` (faux) |
| NDG ★ | BIN MOLLE & BIN DURE (NDG) | `3ca49ac1-fb4c-562d-b066-0389875f24eb` | absent |
| NDG | Bolon Café (NDG) | `8d911a03-247c-53a2-92da-593808f33592` | absent |
| NDG | Gâteaux Montreal (NDG) | `c20d55f1-661a-56d6-b1db-bd792423b777` | absent |
| NDG | Nutri Shake (NDG) | `58f2a0dd-a9da-5a27-a130-d858a52e18f9` | absent |
| NDG ★ | O'OEUFS EXPRESS (NDG) | `6cbb374c-c3a2-5951-b88c-11142bd5121a` | absent |
| NDG | O'OEUFS Express (6280 Somerled Ave) | `b15edc79-c646-55a9-97e2-f8851ae79ff8` | absent |
| NDG ★ | PPP Pizzeria (NDG) | `dc493fba-120f-529c-a508-caef6a926de9` | absent |
| NDG | Pi pita (NDG) | `c8390129-1c18-5c51-800e-d9be32a865a3` | absent |
| NDG ★ | Pizza Algerie (Montréal) | `baa21fb9-e843-4667-895e-1fe7d3dbb0ce` | absent |

Gestes dans la console (Magasins → Branchements, puis Écrans des plateformes), une fois les écrans connectés :

1. Déplacer les 7 lignes de `NDG_6284` vers `SAINT_LEONARD` (bouton Déplacer ; la caisse Clover de destination est
   demandée).
2. Ajouter les 9 magasins NDG. **À trancher par Matt :** `NDG_MAIN` (6280) ou `NDG_6284` (6284), et la caisse Clover
   de chaque cuisine. Aujourd'hui une seule caisse Clover est branchée, celle de `NDG_6284`.
3. Affecter à chaque écran sa cuisine et ses magasins, ouvrir le portail, comparer le nom et l'adresse du restaurant,
   puis « Confirmer le restaurant affiché ». Sans cette confirmation aucune lecture n'est acceptée.

## 5. Connexions (propriétaire seulement)

Dans chaque tuile, le propriétaire tape lui-même courriel, mot de passe et code reçu. Aucun robot ne tape un mot de
passe ni un code. Skip demande en plus une case « Verify you are human » : à la main. Cocher « se souvenir de cet
appareil ». Le profil reste sur le disque du relais : la session survit aux redémarrages.

## 6. Capture → Food Hub → Clover (éteinte par défaut)

Deux interrupteurs, tous deux requis, plus une règle par plateforme écrite une fois depuis un vrai écran connecté
(`docs/PLATFORM_SCREENS_RELAY.md`, « Capture automatique ») :

1. Coolify → Food Hub : `FOODHUB_SCREEN_CAPTURE_CHANNELS=ubereats` (puis `doordash`, `skip`).
2. Relais : `SCREEN_CALIBRATE=1`, lire les lignes `Calibration:` (formes, jamais de valeurs), écrire
   `capture/rules.json`, puis `SCREEN_ORDER_RULES=/capture/rules.json` et `SCREEN_CALIBRATE=` vide.

Chaque commande captée devient une commande Clover payée avec le mode de paiement de la plateforme, avec son billet
sur l'imprimante de cuisine Clover ; le même numéro ne crée jamais une deuxième commande. Risque déjà accepté par le
propriétaire (directive du 2026-12-07) : lire les commandes d'un écran marchand par logiciel peut contrevenir aux
conditions de la plateforme.

**La sonnerie n'attend pas la capture.** Dès qu'un écran est connecté et sur sa liste de commandes, Écrans des
plateformes → « Sonner sur cet appareil » fait sonner une tablette ou un PC de la cuisine tant qu'une commande attend
(compteur du titre de la page, toutes les 10 s), et la Vigie escalade (bip → texto → appel) si personne ne répond.
Le personnel accepte dans l'écran, comme sur la tablette de la plateforme. La capture ajoute l'entrée automatique dans
Clover.

## 7. Preuve

| Preuve | État |
|---|---|
| Simulée, bout en bout : vrai agent + vrai Chromium + fausse page de plateforme → Food Hub → Clover simulé, une seule commande, pas de doublon après rechargement ou redémarrage (`tests/screens-relay-capture-e2e.test.ts`) | passe avec l'agent 1.9.0 |
| Écrans opérationnels sur vps2, agent 1.9.0 | **pas stable.** 14:32 HNE : 6/6 à « connexion demandée », Skip compris (le correctif Skip fonctionne). 14:39 HNE : 3/6 retombés à « planté », puis plus aucun battement ; l'application n'écrit plus dans sa base depuis 14:40 HNE. État vivant : issue #358 |
| Webhook réel à 0 $ : jeton du relais → Food Hub de production → caisse Clover → billet de cuisine (§7.1) | outil prêt, **non exécuté** |
| Commande réelle d'une plateforme reçue, sonnée, acceptée, entrée dans Clover | **non prouvé** |

**Food Hub n'est pas déclaré fonctionnel** tant que les deux dernières lignes ne sont pas prouvées en direct. Ensuite
seulement : réactiver les 4 commerces Uber.

### 7.1 Preuve du webhook avec une commande test à 0 $ (`deploy/screens/prove-webhook.mjs`)

Elle prend exactement le chemin d'une commande captée (`POST /api/foodhub/screens/orders`, jeton du relais, affectation
de l'écran) et crée **une** commande marquée TEST, une ligne à 0,00 $, taxe 0,00 $. Aucun paiement, aucun appel à
Uber, DoorDash ou Skip, et **aucune connexion de plateforme n'est nécessaire** : elle prouve webhook → Food Hub →
Clover → billet de cuisine sans attendre les connexions ni les règles de capture.

Avant (propriétaire) :

1. Food Hub en production contient cette version (la garde « 0,00 $ = aucun paiement »). Sans elle, et tant que
   l'enregistrement des paiements dans Clover est actif (il l'est par défaut), la commande test reçoit dans Clover une
   tentative de paiement de 0,00 $ : refusée, elle laisse une alerte « non payée » ; acceptée, la commande une fois
   annulée reste dans Clover comme vente payée à vérifier.
2. Coolify → Food Hub : `FOODHUB_SCREEN_CAPTURE_CHANNELS=ubereats`, puis redéployer. C'est l'interrupteur de capture :
   décision du propriétaire.
3. Écrans des plateformes : donner à un écran Uber (ex. `s09`) une cuisine qui a au moins un magasin Uber branché avec
   sa caisse Clover, puis « Confirmer le restaurant affiché ». Aujourd'hui les 6 écrans sont sur `NDG_MAIN`, qui n'a ni
   magasin ni caisse : l'envoi répondrait `NON PLACÉE`, aucun magasin Uber Eats sur la cuisine de l'écran.

Depuis le conteneur de l'agent de l'écran (tout relais, Coolify compris : il a déjà le jeton, l'adresse de Food Hub et
son numéro d'écran, et la requête part d'où partent celles de l'agent ; rien n'est affiché du jeton) :

```
A=$(docker ps --format '{{.Names}}' | grep -m1 's09-agent')     # l'agent de l'écran Uber choisi
docker cp prove-webhook.mjs "$A":/tmp/ && docker cp prove-webhook-lib.mjs "$A":/tmp/
# 1. Contrôle seulement : ne crée rien, ne change rien à l'écran, dit ce qui manque.
docker exec "$A" node /tmp/prove-webhook.mjs
# 2. Envoi d'UNE commande test à 0,00 $ : le restaurant est obligatoire (nom de la marque, ou --store <numéro>).
docker exec "$A" node /tmp/prove-webhook.mjs --store-name "PPP Pizzeria" --send
```

Sur un relais installé avec `setup.sh`, la même chose depuis `deploy/screens` avec son `.env` :
`docker run --rm --env-file .env -v "$PWD":/kit:ro node:22-alpine node /kit/prove-webhook.mjs --screen s09`.

Le contrôle voit le jeton, l'écran, l'interrupteur de capture et l'affectation confirmée. **Il ne voit pas** si la
cuisine de l'écran a un magasin avec sa caisse Clover (le jeton du relais n'y a pas accès) : il le dit, et c'est à
vérifier dans Food Hub avant `--send`.

Réponses de `--send` (code de sortie) : `PROUVÉ` (0 : dans Food Hub **et** dans Clover), `PARTIEL` (3 : dans Food Hub,
pas dans Clover ; la raison de Clover est sur la commande), `NON PLACÉE` (3 : raison dite, aucune commande créée, rien
dans Clover, l'essai est gardé sous Réglages → Plateformes → « Messages illisibles gardés »), `Déjà envoyée` (4 : le
même numéro ne crée jamais une deuxième commande), refus (5), **sans réponse** (6 : délai dépassé ou coupure ; la
commande existe peut-être : relancer avec le même numéro, `--code <numéro> --send`, comme le script l'écrit).

À constater en cuisine pour que la preuve compte : le billet « TEST 0 $ - NE PAS PREPARER » sort de l'imprimante
Clover et la commande s'affiche dans Food Hub. **À noter sur place, sans le présumer :** la tablette Food Hub de la
cuisine sonne-t-elle pour cette commande ? L'outil prouve l'entrée dans Food Hub et dans Clover, pas la sonnerie.
**Après : annuler la commande test dans Food Hub.** Rien n'est envoyé à la plateforme (le message « annulez-la aussi
dans l'écran » ne s'applique pas : la commande test n'existe sur aucune plateforme). Non payée, elle est supprimée de
la caisse Clover ; si Clover refuse la suppression elle est renommée « CANCELLED », et rien n'est touché dans Clover si
`FOODHUB_CLOVER_DELETE_CANCELLED=off`. Annuler avant de changer l'affectation de l'écran. Une commande à 0,00 $
n'enregistre aucun paiement dans Clover (`recordCloverPayment` : rien à payer, rien envoyé).

— signé : Taktak (Claude Fable 5.2) @ Claude cloud · 2026-12-19 13:20, §7 mis à jour 15:10
