# Écrans de commande sur un serveur : le guide du propriétaire (30 minutes)

_Lane B de « Order screens rescue » (`docs/ORDER_SCREENS_RESCUE.md`). Ce que Food Hub en fait (le mur d'écrans qui
sonne, l'alerte « commandes en attente ») est dans `docs/PLATFORM_SCREENS.md`. Version anglaise plus bas._

## Le problème qu'on règle

Une tablette DoorDash ou Uber Eats perd le Wi-Fi ou sa connexion. Les commandes sonnent dans le vide, la plateforme
ferme le magasin (« Temporairement fermé » en pleine journée), puis le désactive.

## La solution en une phrase

Chaque écran de commande tourne sur un **ordinateur qui ne s'éteint jamais** (un petit serveur, ou le PC du magasin),
reste connecté, et Food Hub le surveille toutes les 20 secondes. Un seul appareil sonne quand une commande attend.

Trois façons, du plus simple au plus complet :

| Façon | Pour qui | Ce qu'il faut |
|---|---|---|
| **A. Serveur Linux avec Docker** (recommandé) | tous les magasins, tous les comptes | un petit serveur ou VPS (2 vCPU / 4 Go pour 3–4 écrans), câblé, toujours allumé |
| **B. Le vrai appareil Android** (l'app DoorDash / Uber du Play Store) | quand la plateforme n'offre que son app | la façon A, plus un serveur Linux **avec KVM** |
| **C. Le PC Windows du magasin** | un magasin, sans serveur | un PC Windows 10/11 qui reste allumé, Node 22 |

**Ce que ça ne fait jamais :** personne, ni un robot ni un agent, ne tape votre mot de passe ni un code SMS. **Vous
vous connectez vous-même, une fois, dans chaque écran.** L'écran reste connecté. Les robots ne cliquent jamais sur une
commande et ne lisent jamais son contenu : ils regardent seulement si l'écran est allumé, s'il est connecté, et le
nombre de commandes en attente (le chiffre dans le titre de la page, ou le nombre de notifications de l'app).
Une seule exception, éteinte tant que le propriétaire ne l'allume pas : la **capture automatique** (plus bas), où
l'agent lit les commandes qu'un écran connecté charge pour les entrer dans Clover. Il ne clique toujours sur rien.

---

## Le plus simple : une seule commande (`setup.sh`)

Sur un serveur Linux avec Docker, dans `deploy/screens/` :

```bash
./setup.sh --screens 54 --domain ecrans.on2go.ca                    # les 54 écrans sur ce serveur
./setup.sh --screens 54 --only s19-s36 --domain ecrans2.on2go.ca    # ou : la part de ce serveur (2e de 3)
./setup.sh                                                          # 18 écrans (8 DoorDash, 6 Uber Eats, 4 Skip)
```

Le script :
- prend la liste (18 ou 54 écrans) et génère les écrans, la passerelle et, avec `--domain`, le **HTTPS** : le certificat
  arrive tout seul dès que le DNS du domaine pointe vers ce serveur et que les ports 80 et 443 sont libres ;
- si Coolify est sur le même serveur (son Traefik tient les ports 80/443), il ajoute **une route** dans le Traefik de
  Coolify (un fichier, comme l'installateur de Food Hub) et la passerelle écoute sur l'adresse Docker que Traefik
  atteint. Lancez-le alors avec `sudo`. Si un autre programme tient ces ports, il le dit ;
- demande **une fois** le jeton des écrans (`FOODHUB_SCREENS_AGENT_TOKEN` de Coolify), sans l'afficher, et crée un mot
  de passe de VUE au hasard. Il écrit le tout dans `.env`, lisible par vous seul. Relancé, il ne change rien ;
- vérifie la mémoire (environ 0,6 Go par écran), démarre tout, attend la passerelle ;
- **affiche quoi taper dans Food Hub** : « Préparer les écrans » avec les nombres par canal, le numéro de départ et
  l'adresse, puis `FOODHUB_SCREENS_VIEW_HOSTS`.

`--dry-run` vérifie et écrit les fichiers sans rien démarrer. `--foodhub https://…` si Food Hub a une autre adresse.
Il ne demande et ne garde **aucun mot de passe de plateforme** : vous vous connectez vous-même dans chaque écran.

### Capture automatique : écran → Food Hub → Clover (désactivée par défaut)

Une commande qui arrive dans un écran connecté peut entrer toute seule dans Clover, payée avec le mode de paiement de
la plateforme, une seule fois. L'agent **lit seulement** ce que la page de la plateforme charge : il ne clique pas,
n'accepte rien, ne tape rien. **Risque que le propriétaire accepte en l'activant :** lire les commandes d'un écran
marchand par logiciel peut contrevenir aux conditions de la plateforme (suspension du compte). Détail :
`docs/PLATFORM_SCREENS.md`, « Automatic capture ».

`./setup.sh` prépare tout, éteint : le dossier `capture/` (lu par chaque agent, en lecture seule) et deux lignes vides
dans `.env`. Trois interrupteurs, dans cet ordre :

| Où | Réglage | Effet |
|---|---|---|
| Coolify → Food Hub | `FOODHUB_SCREEN_CAPTURE_CHANNELS=doordash` (ou `doordash,ubereats,skip`) | la décision du propriétaire, plateforme par plateforme. Vide = rien n'est lu, nulle part. |
| serveur relais, `.env` | `SCREEN_CALIBRATE=1` | l'agent affiche la **forme** du JSON de la page connectée, jamais une valeur. Sert à écrire la règle. |
| serveur relais, `.env` | `SCREEN_CALIBRATION_ORIGINS=` | facultatif : origines HTTPS exactes d'API du même fournisseur, séparées par des virgules ; autorise seulement le calibrage, sans règle ni envoi de commande. |
| serveur relais, `.env` | `SCREEN_ORDER_RULES=/capture/rules.json` | l'agent capte les commandes que la règle désigne. |

1. **Permettre la plateforme** dans Coolify, puis redéployer Food Hub. L'agent relit ce réglage toutes les 5 minutes :
   le retirer arrête la lecture sans rien redémarrer sur le serveur relais.
2. **Relever la forme de la page** (une fois par plateforme, écran connecté et sur sa liste de commandes) :
   ```bash
   # dans deploy/screens : mettre SCREEN_CALIBRATE=1 dans .env, puis
   docker compose up -d
   docker compose logs -f s01-agent | grep 'Calibration:'
   ```
   Chaque ligne donne l'adresse d'une réponse (origine et chemin, les identifiants remplacés par `:id`, les **noms** des
   paramètres) et la forme de son contenu : noms des champs, types (`string`, `integer`, `string:date`…), longueur
   des listes. Exemple :
   `{"url":"https://…/api/orders","query":["status"],"shape":{"data":{"orders":[2,{"displayId":"string","items":[1,{"name":"string","qty":"integer","price":"integer"}]}]}}}`.
   Aucun nom de client, téléphone, adresse, montant ni numéro de commande n'y figure. Les noms de champs, eux, sont
   ceux de la plateforme : relisez le relevé avant de le partager. Remettez ensuite `SCREEN_CALIBRATE=` (vide).
   Depuis l'agent 1.6, la lecture se limite à l'origine HTTPS exacte de l'affectation Food Hub. Si la page appelle une
   API d'une autre origine du même fournisseur, relevez son origine exacte et déclarez-la dans
   `SCREEN_CALIBRATION_ORIGINS` pour cette étape, avec `SCREEN_ORDER_RULES` vide. Aucune fausse règle d'extraction
   n'est nécessaire. Cette liste ne permet jamais la capture ; après calibration, la vraie règle doit déclarer les
   origines d'API supplémentaires dans `origins: [...]`. Les origines tierces ou d'un autre fournisseur restent refusées.
3. **Écrire la règle** dans `capture/rules.json` (format et exemple en tête de
   `deploy/screens/agent/order-capture.mjs` ; `"platform"` vaut `doordash`, `uber` ou `skip`), puis :
   ```bash
   chmod 644 capture/rules.json                                   # l'agent tourne sous son propre utilisateur
   # dans .env : SCREEN_ORDER_RULES=/capture/rules.json
   docker compose up -d
   docker compose logs s01-agent | grep 'Order capture'           # « Order capture is ON for doordash (read-only). »
   ```
   Les prix en cents demandent `"cents": true` ; `"onlyWhen"` limite la capture aux commandes nouvelles.
4. **Vérifier dans Food Hub → Magasins → Écrans des plateformes** : chaque écran dit « Capture activée », « Capture
   permise, lecteur arrêté » (Food Hub permet, mais l'écran n'a pas de règle, ou son agent est trop ancien ou sans
   signal) ou « Capture désactivée », puis la dernière commande captée (numéro, heure) ou « Aucune commande captée ».
   Une commande que la capture n'a pas pu placer est gardée sous Canaux → Charges non analysées, avec la raison.

Écrans web seulement : l'app Android n'expose pas ses commandes à l'agent. Aucune règle n'est livrée avec le kit : elle
s'écrit à partir d'un vrai écran connecté, et se réécrit quand la plateforme change sa page.

## Le plus rapide : les 18 écrans numérotés de Food Hub (s01–s18)

Le mur d'écrans de Food Hub (Magasins → Écrans des plateformes) et ce serveur utilisent **les mêmes numéros** :
rien à copier à la main.

1. **Jeton** : comme l'étape 1 plus bas (`FOODHUB_SCREENS_AGENT_TOKEN` dans Coolify, même valeur dans `.env` ici).
2. **Food Hub → Écrans des plateformes → Préparer les écrans** :
   - choisissez combien de DoorDash, Uber Eats et Skip (ici 8 / 6 / 4 = 18 ; le formulaire propose 18 / 18 / 18 = 54) et
     la succursale ;
   - mettez l'adresse du serveur, p. ex. `https://ecrans.on2go.ca/`.

   Food Hub crée s01 à s18, chacun à `https://ecrans.on2go.ca/s01/`… et prêt à ouvrir la page de connexion de son canal.
3. **Sur le serveur**, dans `deploy/screens/` :
   ```bash
   cp screens.18.example.json screens.json   # s01–s08 DoorDash, s09–s14 Uber Eats, s15–s18 Skip
   node generate.mjs
   cp .env.example .env && nano .env         # FOODHUB_URL, FOODHUB_ORIGIN, le jeton, un utilisateur/mot de passe pour VOIR les écrans
   docker compose up -d --build
   ```
   Aucune ligne `SCREEN_ID_…` à remplir : chaque écran utilise son numéro.
4. **Une seule adresse pour les 18 : la passerelle.** `docker compose` démarre aussi une **passerelle** sur
   `127.0.0.1:3100`. Elle envoie `/s01/` vers l'écran s01, …, `/s18/` vers s18 (chemin gardé). Elle demande une seule
   fois le mot de passe de VUE (`SCREENS_VIEW_USER` / `SCREENS_VIEW_PASSWORD`) et laisse seulement Food Hub
   (`FOODHUB_ORIGIN`) afficher les écrans. Un seul domaine, `https://ecrans.on2go.ca`, mène à la passerelle :
   `./setup.sh --domain ecrans.on2go.ca` s'en occupe (HTTPS intégré, ou une route dans le Traefik de Coolify).
5. **Pour que les écrans s'affichent DANS Food Hub** :
   - le serveur doit être sur un **sous-domaine du domaine de Food Hub** : Food Hub sur `foodhub.on2go.ca`, écrans sur
     `ecrans.on2go.ca`. Sinon, Safari et Chrome bloquent la connexion à l'intérieur du cadre ;
   - `FOODHUB_ORIGIN=https://foodhub.on2go.ca` dans `.env` (la passerelle s'occupe des en-têtes) ;
   - dans Food Hub (Coolify) : `FOODHUB_SCREENS_VIEW_HOSTS=ecrans.on2go.ca` (un écran ne peut alors montrer que ce
     serveur).
6. **Connectez-vous une fois dans chaque écran**, dans Food Hub. Pour changer le canal d'un écran (DoorDash / Uber Eats /
   Skip), choisissez-le sur sa tuile : l'écran ouvre la page de connexion du nouveau canal.

**Skip :** ses commandes en direct sont peut-être seulement dans l'app **Skip Partner** (le portail Web sert aux menus et
à l'historique). Si un écran Skip Web ne montre pas les commandes, faites-le en Android (façon B).

## 54 comptes : 18 DoorDash, 18 Uber Eats, 18 Skip

- **Un écran par compte.** Chaque écran est un navigateur séparé, avec sa propre mémoire. Il se connecte avec **son
  propre courriel et son propre mot de passe**, tapés par vous dans l'écran, une seule fois. Aucun fichier, ni Food Hub,
  ni un agent ne garde de mot de passe.
- **Food Hub** : Écrans des plateformes → **Préparer les écrans**. Par défaut 18 / 18 / 18 = s01 à s54. Ensuite, la vue
  **Liste** permet de nommer chaque écran (le restaurant), de choisir sa succursale et ses numéros de magasin.
- **Taille** : compter environ 0,6 Go de mémoire et un demi-vCPU par écran. Avec un agent 1.9.3 ou plus ancien, une page
  qui interroge souvent son serveur peut ajouter 0,2 Go dans le navigateur, qui garde ses réponses, et autant dans l'agent,
  qui garde la trace de ses 10 000 dernières demandes. Maintenant le navigateur garde 20 Mo, et l'agent 2 000 demandes,
  environ 60 Mo, ou aucune tant que la capture est coupée (`agent/light-network.mjs`).
  - **Un gros serveur** (16 vCPU / 64 Go) : `cp screens.54.example.json screens.json && node generate.mjs`, une seule
    adresse `ecrans.on2go.ca`.
  - **Trois serveurs de 18** (8 vCPU / 16–24 Go chacun) :
    - sur le 1er : `node generate.mjs screens.json --only s01-s18` → `ecrans.on2go.ca` ;
    - sur le 2e : `--only s19-s36` → `ecrans2.on2go.ca` ;
    - sur le 3e : `--only s37-s54` → `ecrans3.on2go.ca`.

    Dans Food Hub, « Préparer les écrans » une fois par serveur, avec son adresse et son numéro de départ (1, 19, 37).
    Puis `FOODHUB_SCREENS_VIEW_HOSTS=ecrans.on2go.ca,ecrans2.on2go.ca,ecrans3.on2go.ca`.
- Les numéros et les ports ne changent jamais d'un serveur à l'autre (s19 = port 3119).

## A. Serveur Linux avec Docker (30 minutes)

### 1. Le jeton (5 min)
1. Sur le serveur : `openssl rand -hex 24` → copiez le résultat.
2. Dans Coolify → Food Hub → Environment Variables : ajoutez `FOODHUB_SCREENS_AGENT_TOKEN` = ce résultat, cochez
   **secret**, redéployez Food Hub.

### 2. Les écrans dans Food Hub (5 min)
Food Hub → **Magasins → Écrans des plateformes → Ajouter un écran**, une fois par compte de plateforme : plateforme,
nom, emplacement, et l'adresse https de l'écran (étape 5 ; vous pouvez la mettre après). Ouvrez chaque écran en
modification pour **copier son identifiant**.

### 3. La liste des écrans (5 min)
Sur le serveur, dans `deploy/screens/` :
```bash
cp screens.example.json screens.json
nano screens.json
```
Une ligne par écran : `id` (le même nom que dans `.env`, p. ex. `SCREEN_ID_UBER_1`), `platform` (`uber`, `doordash`,
`skip`), `name`, `startUrl` (l'adresse de la page des commandes), `mode` (`web`, ou `android` pour la façon B).

**Jamais** de nom d'utilisateur, de mot de passe ni de jeton dans ce fichier : le générateur refuse et s'arrête.

### 4. Générer et démarrer (5 min)
```bash
node generate.mjs                 # écrit docker-compose.yml et .env.example
cp .env.example .env && nano .env # FOODHUB_URL, le jeton de l'étape 1, un utilisateur/mot de passe pour VOIR les écrans, les identifiants de l'étape 2
docker compose up -d --build
```
Chaque écran = un navigateur Chromium avec sa propre mémoire (il reste connecté après un redémarrage) + un petit agent
qui parle à Food Hub.

### 5. Montrer les écrans dans Food Hub (5 min)
Chaque écran écoute sur `127.0.0.1:3101`, `3102`, … (dans l'ordre de la liste). Mettez-les derrière votre proxy https
(Coolify / Traefik / Cloudflare Tunnel), p. ex. `https://ecrans.votredomaine.ca/uber-1/` → `127.0.0.1:3101`, et
protégez-les (le mot de passe de `.env`, ou mieux Cloudflare Access). Mettez ces adresses dans Food Hub (étape 2).

### 6. Se connecter une fois dans chaque écran (5 min)
Ouvrez l'écran (dans Food Hub ou en plein écran), connectez-vous avec le courriel du compte, cochez « se souvenir de cet
appareil » si la plateforme le propose. En 20 s, le point vert et le titre de la page apparaissent dans Food Hub.

### Ajouter un écran plus tard
Ajoutez une ligne dans `screens.json`, `node generate.mjs`, ajoutez son identifiant dans `.env`,
`docker compose up -d --build`. Rien d'autre ne change.

---

## B. Le vrai appareil Android (l'app du Play Store)

Quand une plateforme n'offre que son application, l'écran est un **Android complet dans un conteneur**, avec le Play
Store. Il faut un serveur Linux **avec KVM** (la plupart des VPS « KVM » et tout serveur dédié ; pas un VPS « OpenVZ »).
Vérifiez : `ls /dev/kvm` doit exister.

1. **Une fois, construisez l'image Android avec Play Store** sur le serveur (les images Android publiques n'ont pas
   le Play Store). Avec les scripts officiels de Google, `github.com/google/android-emulator-container-scripts` :
   vous acceptez la licence du SDK Android, puis `emu-docker create <émulateur> <image système google_apis_playstore x86_64 33>`
   et `docker build -t foodhub/android-playstore:33 <dossier>`. Un autre nom d'image se passe avec
   `node generate.mjs --android-image <nom>`.
2. **Une clé adb** pour que l'agent parle à l'appareil : dans `deploy/screens/`, `adb keygen adbkey` (deux fichiers,
   ignorés par git ; ne les copiez nulle part).
3. Dans `screens.json`, la ligne de l'écran a `"mode": "android"` et `"package"` (le nom de l'app de commandes :
   DoorDash Order Manager, Uber Eats Order Manager, Skip Partner ; le générateur connaît déjà les trois).
4. `node generate.mjs`, puis `ADBKEY="$(cat adbkey)" docker compose --profile android up -d --build` (le profil
   `android` ne démarre que ces écrans ; les écrans web continuent comme avant). L'appareil garde ses données dans un
   volume nommé : les apps et la connexion survivent aux redémarrages.
5. Ouvrez la vue de l'écran (`127.0.0.1:6081`, `6082`, … derrière votre proxy), **vous-même** : ouvrez le Play Store,
   connectez-vous à un compte Google, installez l'app de la plateforme, ouvrez-la, connectez-vous au compte du
   magasin. Elle reste connectée.
6. L'agent Android ne fait que trois choses : vérifier que l'appareil répond, que l'app est devant, et **compter** ses
   notifications (le compte est fait sur l'appareil ; seul un chiffre en sort). « Recharger » depuis Food Hub remet
   l'app devant, rien d'autre. Il ne touche jamais l'écran.

Le Play Store, les comptes Google et les applications sont à vous ; aucun robot ne s'y connecte.

---

## C. Le PC Windows du magasin (sans serveur)

Un PC Windows qui reste allumé fait le même travail pour un magasin : un Chrome par écran, chacun avec sa mémoire, et
un agent par écran qui parle à Food Hub. Au démarrage de la session Windows, tout repart tout seul, et une fenêtre
fermée par erreur est rouverte en 30 s.

Le guide pas à pas est dans `deploy/screens/windows/README-WINDOWS.md`. En résumé :
1. Installez Node 22 (nodejs.org, LTS).
2. Copiez le dossier `deploy/screens/` sur le PC, remplissez `screens.json` et `.env` comme en A (étapes 3 et 4).
3. Dans PowerShell : `.\windows\Install-Screens.ps1` (une fois), puis `.\windows\Start-Screens.ps1`.
4. Connectez-vous une fois dans chaque fenêtre Chrome.
5. Pour voir les écrans depuis Food Hub, laissez les fenêtres visibles sur le PC, ou installez Apache Guacamole
   (bureau à distance → page web https).

---

## Quand ça ne marche pas

| Ce que vous voyez | Ce que ça veut dire | Quoi faire |
|---|---|---|
| Point gris « jamais vu » dans Food Hub | l'agent ne parle pas à Food Hub | `.env` : le jeton est-il le même que dans Coolify ? l'identifiant de l'écran est-il le bon ? `docker compose logs <écran>-agent` |
| « Connexion requise » | la plateforme a déconnecté le compte | ouvrez l'écran et reconnectez-vous vous-même |
| Rouge « erreur » plusieurs fois | la page plante, souvent parce que l'hôte manque de mémoire | l'agent recharge seul ; sinon « Recharger » dans Food Hub ; sinon `docker compose restart <écran>`. Avec un agent 1.9.3 ou plus ancien, une page tuée ne revient que par ce redémarrage |
| « Hors ligne » depuis 2 min | le serveur ou le conteneur est arrêté | `docker compose ps`, puis `docker compose up -d` |
| L'écran Android montre le bureau | l'app s'est fermée | « Recharger » dans Food Hub la remet devant ; si elle redemande le compte, reconnectez-vous |

**Po Poulet NDG (DoorDash 27982486)** : si un écran DoorDash montre ce magasin, personne n'y touche depuis Food Hub.

---
---

# Order screens on a server: the owner's guide (30 minutes)

_Lane B of the "Order screens rescue" (`docs/ORDER_SCREENS_RESCUE.md`). What Food Hub does with the screens (the wall
that rings, the "orders waiting" alert) is in `docs/PLATFORM_SCREENS.md`._

## The problem

A DoorDash or Uber Eats tablet drops its Wi-Fi or its sign-in. Orders ring on nothing, the platform pauses the store
("Temporarily closed" during opening hours), then deactivates it.

## The answer in one sentence

Every order screen runs on a **computer that never turns off** (a small server, or the store's PC), stays signed in,
and Food Hub watches it every 20 seconds. One device rings when an order is waiting.

| Way | For whom | What it takes |
|---|---|---|
| **A. Linux server with Docker** (recommended) | every store, every account | a small server or VPS (2 vCPU / 4 GB for 3–4 screens), wired, always on |
| **B. The real Android app** (DoorDash / Uber from the Play Store) | when the platform only offers its app | way A, plus a Linux server **with KVM** |
| **C. The store's Windows PC** | one store, no server | a Windows 10/11 PC that stays on, Node 22 |

**What it never does:** nobody, no robot and no agent, types your password or an SMS code. **You sign in yourself,
once, inside each screen.** It stays signed in. Robots never click an order and never read its content: they only
check that the screen is up, signed in, and how many orders are waiting (the number in the page title, or the count of
the app's notifications).

## Simplest: one command (`setup.sh`)
On a Linux server with Docker, in `deploy/screens/`: `./setup.sh --screens 54 --domain ecrans.on2go.ca` (all 54 here),
or `./setup.sh --screens 54 --only s19-s36 --domain ecrans2.on2go.ca` (this host's share), or `./setup.sh` (18 screens).
It generates the screens, the gateway and, with `--domain`, built-in **HTTPS** (Caddy; the certificate comes by itself
once the domain's DNS points here and ports 80/443 are free; with Coolify on the same server it adds one route file to
Coolify's Traefik, like Food Hub's installer, and the gateway listens on the Docker address Traefik reaches; run it with
`sudo` then). It asks the screens token once without echo, makes a random view password, writes
`.env` readable by you only (a second run changes nothing), checks memory (about 0.6 GB per screen), starts everything,
waits for the gateway, and **prints what to type in Food Hub** (Set up screens: counts per channel, start number,
address; then `FOODHUB_SCREENS_VIEW_HOSTS`). `--dry-run` writes the files and starts nothing. It never asks for or keeps
a platform password.

### Automatic capture: screen → Food Hub → Clover (off by default)
An order that lands on a signed-in screen can be entered in Clover by itself, paid with the platform tender, once. The
agent **only reads** what the platform's page loads: it never clicks, accepts or types. **Risk the owner accepts when he
turns it on:** reading orders off a merchant screen by software can break that platform's merchant terms (account
suspension). Details: `docs/PLATFORM_SCREENS.md`, "Automatic capture".

`./setup.sh` prepares everything, switched off: the `capture/` folder (read by every agent, read-only) and two empty
lines in `.env`. Three switches, in this order:

| Where | Setting | Effect |
|---|---|---|
| Coolify → Food Hub | `FOODHUB_SCREEN_CAPTURE_CHANNELS=doordash` (or `doordash,ubereats,skip`) | the owner's decision, platform by platform. Empty = nothing is read anywhere. |
| relay host, `.env` | `SCREEN_CALIBRATE=1` | the agent prints the **shape** of the signed-in page's JSON, never a value. Used to write the rule. |
| relay host, `.env` | `SCREEN_CALIBRATION_ORIGINS=` | optional comma-separated exact HTTPS API origins on the same provider; authorizes only calibration, with no rule or order hand-over. |
| relay host, `.env` | `SCREEN_ORDER_RULES=/capture/rules.json` | the agent captures the orders the rule names. |

1. **Allow the platform** in Coolify and redeploy Food Hub. The agent reads that setting again every 5 minutes: removing
   it stops the reading without restarting anything on the relay host.
2. **Record the page's shape** (once per platform, screen signed in and on its order list): set `SCREEN_CALIBRATE=1`
   in `.env`, `docker compose up -d`, then `docker compose logs -f s01-agent | grep 'Calibration:'`. Each line gives one
   answer's address (origin and path, ids replaced by `:id`, the **names** of the query parameters) and the shape of its
   payload: field names, types (`string`, `integer`, `string:date`…), list lengths, for example
   `{"url":"https://…/api/orders","query":["status"],"shape":{"data":{"orders":[2,{"displayId":"string","items":[1,{"name":"string","qty":"integer","price":"integer"}]}]}}}`.
   No customer name, phone, address, amount or order number is in it. Field names are the platform's own: read the log
   before sharing it. Then set `SCREEN_CALIBRATE=` back to empty.
   Agent 1.6 reads the exact HTTPS origin in Food Hub's assignment. For a different API origin on that same provider,
   declare its exact origin in `SCREEN_CALIBRATION_ORIGINS` for this step and keep `SCREEN_ORDER_RULES` empty. No
   placeholder extraction rule is needed. This list never enables capture; after calibration, the real rule must
   declare any additional API origins in `origins: [...]`. Third-party and other-provider origins remain refused.
3. **Write the rule** in `capture/rules.json` (format and example at the top of
   `deploy/screens/agent/order-capture.mjs`; `"platform"` is `doordash`, `uber` or `skip`), `chmod 644 capture/rules.json`
   (the agent runs as its own user), set `SCREEN_ORDER_RULES=/capture/rules.json` in `.env`, `docker compose up -d`, and
   check `docker compose logs s01-agent | grep 'Order capture'` says `Order capture is ON for doordash (read-only).`
   Prices in cents need `"cents": true`; `"onlyWhen"` keeps the capture to new orders.
4. **Check in Food Hub → Stores → Platform screens**: each screen says "Capture on", "Capture allowed, reader stopped"
   (Food Hub allows it, but the screen has no rule, or its agent is older than 1.6 or silent) or "Capture off", then the
   last captured order (number, time) or "No order captured". An order the capture could not place is kept under
   Channels → Unparsed payloads, with the reason.

Web screens only: an Android app does not expose its orders to the agent. No rule ships with the kit: a rule is written
from a real signed-in screen, and rewritten when the platform changes its page.

## Fastest: Food Hub's 18 numbered screens (s01–s18)
Food Hub's screens wall and this host use the same numbers, so nothing is copied by hand.
1. **Token** as in step 1 below.
2. Food Hub → Platform screens → **Set up screens**: how many DoorDash / Uber Eats / Skip (here 8 / 6 / 4), the
   location, the host's address (e.g. `https://screens.on2go.ca/`). It creates s01–s18 at `…/s01/` … `…/s18/`.
3. On the host: `cp screens.18.example.json screens.json && node generate.mjs`, fill `.env` (no `SCREEN_ID_…` lines
   needed), `docker compose up -d --build`.
4. One address for all 18, the **gateway** (started by the same `docker compose`, `127.0.0.1:3100`): it sends `/s01/` to
   screen s01 … `/s18/` to s18 (path kept), asks the view password once, and lets only Food Hub (`FOODHUB_ORIGIN`) frame
   the screens. One domain, `https://ecrans.on2go.ca`, leads to it: `./setup.sh --domain ecrans.on2go.ca` handles it
   (built-in HTTPS, or a route in Coolify's Traefik).
5. To show them **inside** Food Hub: a **sub-domain of Food Hub's domain** (browsers block the view's sign-in cookie in
   a frame from another site), `FOODHUB_ORIGIN=https://foodhub.on2go.ca` in `.env`, and in Food Hub
   `FOODHUB_SCREENS_VIEW_HOSTS=ecrans.on2go.ca`.
6. Sign in once in each screen. Switch a screen's channel on its tile in Food Hub: it opens that platform's sign-in page.

**Skip:** live orders may only be in the Skip Partner app (the web portal is for menus and history); if a Skip web
screen shows no orders, run it in Android (B).

## 54 accounts: 18 DoorDash, 18 Uber Eats, 18 Skip
- One screen per account: a separate browser with its own memory, signed in with **its own email and password**, typed by
  you inside the screen once. No file, no Food Hub, no agent keeps a password.
- Food Hub → Platform screens → **Set up screens** (default 18 / 18 / 18 = s01–s54); then the **List** view names each
  screen, its location and its store numbers.
- Size: about 0.6 GB of memory and half a vCPU per screen. With agent 1.9.3 or older, a page that often asks its
  server for news can add 0.2 GB in the browser, which keeps the answers, and as much in the agent, which keeps track of
  the last 10,000 requests. Now the browser keeps 20 MB, and the agent 2,000 requests, about 60 MB, or none while capture
  is off (`agent/light-network.mjs`). One big host (16 vCPU / 64 GB): `screens.54.example.json`,
  one address. Or three hosts of 18 (8 vCPU / 16–24 GB each): `node generate.mjs screens.json --only s01-s18` (then
  `s19-s36`, `s37-s54`), one address each (`ecrans`, `ecrans2`, `ecrans3.on2go.ca`); in Food Hub, Set up screens once
  per host with its address and start number (1, 19, 37), and list all three in `FOODHUB_SCREENS_VIEW_HOSTS`.

## A. Linux server with Docker
1. **Token:** `openssl rand -hex 24` → in Coolify → Food Hub → `FOODHUB_SCREENS_AGENT_TOKEN` (secret), redeploy.
2. **Screens in Food Hub:** Stores → Platform screens → Add a screen, once per platform account; edit each to copy its id.
3. **The list:** `cp screens.example.json screens.json`, one line per screen (`id`, `platform`, `name`, `startUrl`,
   `mode`). Never a user name, password or token in it: the generator refuses.
4. **Generate and start:** `node generate.mjs` → `cp .env.example .env` (fill it) → `docker compose up -d --build`.
5. **Show them in Food Hub:** each screen listens on `127.0.0.1:3101`, `3102`, …; put them behind your https proxy,
   protect them, and save those addresses in Food Hub.
6. **Sign in once in each screen.** The green dot appears within 20 s.

## B. The real Android app
Needs a Linux host **with KVM** (`ls /dev/kvm`). Once, build the Play Store image with Google's own scripts
(`github.com/google/android-emulator-container-scripts`: accept the Android SDK licence, `emu-docker create` with a
`google_apis_playstore` system image, `docker build -t foodhub/android-playstore:33`), and make an adb key
(`adb keygen adbkey`, git-ignored). In `screens.json` set `"mode": "android"` and `"package"` (the order apps: DoorDash
Order Manager, Uber Eats Order Manager, Skip Partner; the generator knows all three); `node generate.mjs`;
`ADBKEY="$(cat adbkey)" docker compose --profile android up -d --build`. The device keeps its data in a named volume.
Open the screen's view (`127.0.0.1:6081`, …) and, yourself: Play Store → Google account → install the platform app →
sign in to the store account. The Android agent only checks the device answers, the app is in front, and **counts** its
notifications (counted on the device; only a number comes out); "Reload" brings the app back to the front. It never
touches the screen.

## C. The store's Windows PC
One Chrome per screen with its own profile and an agent each, restarted at sign-in and watched every 30 s. Steps in
`deploy/screens/windows/README-WINDOWS.md`: install Node 22, copy `deploy/screens/`, fill `screens.json` and `.env`,
run `Install-Screens.ps1` then `Start-Screens.ps1`, sign in once in each Chrome window.

## When it does not work
| You see | It means | Do |
|---|---|---|
| Grey "never seen" | the agent does not reach Food Hub | same token as in Coolify? right screen id? `docker compose logs <screen>-agent` |
| "Sign-in required" | the platform signed the account out | open the screen and sign in yourself |
| Red "error" repeatedly | the page crashes, often because the host is short of memory | the agent reloads by itself; else "Reload" in Food Hub; else `docker compose restart <screen>`. With agent 1.9.3 or older, a killed page only comes back with that restart |
| "Offline" for 2 min | the server or container is down | `docker compose ps`, then `docker compose up -d` |
| Android screen shows the home screen | the app closed | "Reload" in Food Hub brings it back; if it asks for the account, sign in |

**Po Poulet NDG (DoorDash 27982486):** if a DoorDash screen shows that store, nobody acts on it from Food Hub.
