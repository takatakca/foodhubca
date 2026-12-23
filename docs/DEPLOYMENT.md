# FOODHUB / ON2GO Hub — déploiement prouvable

## État vérifié les 21 et 22 décembre 2026 (console Coolify) — lire avant toute livraison

- **Production** : application Coolify `mnf5bnh0txpqlwwedg1odmyo` (« foodhubca-vps2 »), sur vps2. Elle suit `main`, mais sa source est « Public GitHub » : un push ne la déploie pas. Ses 10 dernières livraisons sont manuelles ou par API.
- **Ancienne application vps1** `1ijktzayh4dbcnn37igo8ktv` : **arrêtée** le 2026-12-21 à 19:34 EST, déploiement automatique coupé. Elle exécutait encore la synchronisation et le Watchtower, et écrivait dans la même base. **Ne pas la redémarrer ni la redéployer** : ce serait un deuxième écrivain. Son volume de médias est conservé.
- **Ne pas compiler sur vps2.** Les deux dernières compilations natives y ont échoué, après 23 minutes et 1 heure. Les trois livraisons réussies (#414, #415, #416) ont repris l'image publiée par le workflow « Food Hub image », en environ une minute.
- **Livraison par image publiée** : vérifier l'empreinte et la révision OCI de `ghcr.io/takatakca/foodhubca:sha-<7 caractères>`, la tirer sur vps2 par empreinte, l'étiqueter `mnf5bnh0txpqlwwedg1odmyo:<SHA complet>`, la protéger du nettoyage, puis lancer **un seul** déploiement manuel. Coolify trouve l'image et saute la compilation. Reçus : [#411](https://github.com/takatakca/foodhubca/issues/411).
- **Avant de livrer** : l'accord du propriétaire pour ce SHA, un seul écrivain, et une heure calme sur vps2. La commande ci-dessous mesure cette heure sans rien changer et sans appeler Docker. Elle s'arrête à la première mauvaise lecture et dit pourquoi : moins de 1 024 Mio disponibles, plus de 10 % de pression, un processus tué, ou le site en défaut.

  ```bash
  curl -fsSL https://raw.githubusercontent.com/takatakca/foodhubca/4ec9eae1d04bf0344758bec1f66b5a969bac81c1/scripts/release/watch-host.sh -o /tmp/watch-host.sh
  nohup bash /tmp/watch-host.sh > /tmp/watch-host.log 2>&1 &
  tail -1 /tmp/watch-host.log   # une heure plus tard : PASS attendu
  ```

- **Commandes exactes pour `74c113c8`**, sur vps2. Sans `--apply`, le script lit seulement et dit ce qui manque. Il refuse sous 1 024 Mio disponibles, au-dessus de 10 % de pression mémoire, ou si Docker ne répond pas en 30 secondes. Il refuse aussi si la version de retour n'est pas celle que le site sert, ou si `main` n'est plus à ce commit. Il vérifie ensuite la révision, puis protège du nettoyage la nouvelle image et celle du retour. Il ne déploie, n'arrête et ne supprime rien. Essayé aussi avec un vrai Docker et un registre local : les deux images protégées survivent au nettoyage que fait Coolify.

  ```bash
  curl -fsSL https://raw.githubusercontent.com/takatakca/foodhubca/4ec9eae1d04bf0344758bec1f66b5a969bac81c1/scripts/release/prepare-image.sh -o /tmp/prepare-image.sh
  bash /tmp/prepare-image.sh --app mnf5bnh0txpqlwwedg1odmyo \
    --sha 74c113c898a1c5c39a9b67c297f927e3944c35f7 --digest sha256:6f449b94298b40bd0e0688b73a2a54c741aaafd417d9427f334fa44e68681d1c \
    --rollback-sha c2c4a1bf4056a0900c88a482ea32557699826503 --rollback-digest sha256:211cf57488a4ac27776df7b22701727e815871ba03a3efa520eed95896ea5c14
  # Accord du propriétaire et hôte stable : la même commande avec --apply, puis un seul « Deploy » dans Coolify.
  ```

- **Le clic dans Coolify.** Règles lues dans le code public de la version 4.7.13, celle du serveur, le 22 décembre :
  - Coolify livre la tête de `main`, relue au moment du clic. Ne rien fusionner entre la préparation et la livraison : il chercherait l'image d'un autre commit, puis compilerait.
  - Cliquer « Deploy », jamais « Deploy (without cache) », qui compile toujours.
  - L'application doit être affichée « Running » : arrêtée, elle cache la mention jaune « Changes pending ». La page relit ce statut toute seule. Si la mention est là, l'ouvrir avant de cliquer. « A rebuild is necessary » veut dire que Coolify compilerait malgré l'image : ne pas livrer. Lu le 22 décembre à 04:21 EST dans les données de cette page : aucun réglage changé depuis la livraison de #416, aucune compilation nécessaire. L'application y était pourtant affichée « Exited » alors que le site répondait, une suite des gels de vps2.
  - Le journal doit dire « Build step skipped », puis « Rolling update started ». S'il dit « Building new image » ou « Rebuilding image », annuler tout de suite.
  - Si Coolify affiche vps2 « Unavailable » (vu le 22 décembre à 10:31 EST), il refuse la console et l'arrêt d'un service, même quand vps2 répond de nouveau. Il ne le revérifie que toutes les 3 minutes après trois échecs, 6 après six, 12 après douze. Recharger la page. « Deploy », lui, revérifie vps2 au moment du clic.
  - L'ancienne version reste en ligne tant que la nouvelle n'est pas saine. Si le contrôle de santé échoue, Coolify arrête la nouvelle et garde l'ancienne.
  - « Rollback » suit les mêmes règles, avec le commit choisi au lieu de la tête de `main`.
- **Rendre de la mémoire, puis tout préparer en une seule visite de la console**, seulement après l'accord écrit du propriétaire pour arrêter SUPABASE SELF-HOSTED. Ce bloc arrête la pile, attend 15 minutes, mesure l'heure calme, puis prépare les deux images. Il continue si la console se coupe et s'arrête à la première condition manquante. Un collage incomplet ne lance rien. Essayé hors ligne avec un faux Docker, jamais sur vps2. L'arrêt a aussi été essayé avec un vrai Docker, sur deux piles de 14 conteneurs : celle qui avait répondu à quelqu'un a été refusée, l'autre s'est arrêtée en deux secondes, et `docker start` l'a ramenée avec ses données.

  ```bash
  setsid nohup sh -c '
    cd /root && B=https://raw.githubusercontent.com/takatakca/foodhubca/4ec9eae1d04bf0344758bec1f66b5a969bac81c1/scripts/release
    for f in stop-idle-stack watch-host prepare-image; do curl -fsSL --retry 5 "$B/$f.sh" -o "$f.sh" || exit 1; done
    bash stop-idle-stack.sh --project wcm7rt9k3apjcssmaskigvdg --containers 14 --at-least 1000 --apply &&
    sleep 900 &&
    bash watch-host.sh &&
    bash prepare-image.sh --app mnf5bnh0txpqlwwedg1odmyo \
      --sha 74c113c898a1c5c39a9b67c297f927e3944c35f7 --digest sha256:6f449b94298b40bd0e0688b73a2a54c741aaafd417d9427f334fa44e68681d1c \
      --rollback-sha c2c4a1bf4056a0900c88a482ea32557699826503 --rollback-digest sha256:211cf57488a4ac27776df7b22701727e815871ba03a3efa520eed95896ea5c14 --apply
  ' > /root/foodhub-release.log 2>&1 &
  tail -3 /root/foodhub-release.log   # STOPPED en quelques minutes, READY environ 1 h 20 plus tard
  ```

  `stop-idle-stack.sh` refuse si la pile a déjà répondu avec succès à quelqu'un, si son journal est vide ou illisible, ou si elle n'a pas exactement 14 conteneurs en marche. Il ne supprime rien, et le journal donne la commande de retour. Coolify ne relance pas une pile arrêtée ainsi. Son nettoyage la laisse aussi en place : ses commandes exactes, essayées sur un vrai Docker, gardent le conteneur arrêté d'un service, ses volumes et ses données. Il peut avertir l'équipe pour chaque conteneur arrêté hors de lui, si ces avis sont activés dans ses réglages ; par défaut, ils ne le sont pas. Après READY, cliquer « Deploy » dans l'heure ; sinon, relancer d'abord `prepare-image.sh`, qui relit tout.

  Le journal nomme aussi, au début et à la fin de l'heure calme, les conteneurs qui tiennent le plus de mémoire (« Largest »), puis le total de chaque service de Coolify avec sa variation entre parenthèses (« Services »). Si l'un d'eux a beaucoup grossi en une heure, la mémoire rendue se remplira de nouveau : le dire au propriétaire avant de conclure.

  Relevé du 22 décembre à 10:32 EST, pour comparer, en Mio. Il restait 220 sur 11 960 :

  | Qui | Mémoire |
  |---|---|
  | Pile QMAPS `wgjuperw…`, en service, à garder | 2 298 |
  | Pile ALKAO, copie `pblualiu…` | 2 316 |
  | Pile SUPABASE SELF-HOSTED `wcm7rt9k…` | 2 288 |
  | Six navigateurs d'écran | 1 654 |
  | Leurs six agents, dont 473 pour ceux de Skip | 691 |
  | Autres applications, 23 conteneurs | 1 048 |
  | Docker et le système | 757 |
  | FoodHub | 272 |

  Dans chaque pile, `supabase-kong` prend 663 à 678 et `supabase-analytics` 531 à 539. Ce relevé compte toute la mémoire de chaque conteneur (`memory.current`). Les relevés plus anciens de cette page et de #411 n'étaient pas tous faits ainsi : ne pas en déduire que les piles grossissent. L'heure calme le dira.

  **Le propriétaire peut aussi retirer la pile lui-même dans Coolify**, sans console. Ce n'est pas la même chose que ce bloc : Coolify arrête les conteneurs, **puis les supprime**. Selon le code public de 4.7.13, « Stop » et « Force Cleanup Containers » lancent la même action, et seul « Stop » demande une confirmation. La définition du service et les volumes restent, mais revenir en arrière demande un « Deploy » complet de la pile, pas un simple `docker start`. Sans conteneur, plus rien ne protège ces volumes : si « Unused volumes » est réglé sur « Delete unused volumes » dans le nettoyage Docker du serveur, le prochain nettoyage les supprime. Vérifier ce réglage avant. Ces boutons n'ont pas été essayés.

  Pour le faire, ouvrir le service SUPABASE SELF-HOSTED et vérifier que l'adresse de la page contient `wcm7rt9k3apjcssmaskigvdg`. Le choix est derrière la flèche du bouton principal : « Force Cleanup Containers » si la pile est affichée « Exited », « Stop » si elle est affichée « Running ». Ne pas cliquer « Deploy », qui relancerait toute la pile. Retirer ensuite du bloc la ligne `stop-idle-stack.sh`, qui refuserait une pile déjà arrêtée.
- **Retour arrière** : révision `c2c4a1bf4056a0900c88a482ea32557699826503`, `ghcr.io/takatakca/foodhubca@sha256:211cf57488a4ac27776df7b22701727e815871ba03a3efa520eed95896ea5c14`. Lu sur vps2 le 22 décembre à 01:04 EST : c'est exactement l'image en service, et le registre public l'a toujours. Coolify ne garde aucune ancienne image sur vps2 (rétention désactivée au niveau du serveur) : sans la protection posée par le script, un nettoyage la supprime après la livraison. Le retour se fait par l'onglet « Rollback » de l'application, ou en retirant l'image du registre par son empreinte. Ce retour n'a pas été essayé. Entre les deux révisions, seule #417 change : trois fichiers d'exécution, aucune migration, dépendance ni variable nouvelle. Revenir en arrière ne touche donc pas à la base.
- **Preuve**, depuis ce dépôt. La première commande contrôle la version exacte, l'annuaire public, la santé, la page de connexion et le refus des commandes anonymes. La seconde exige les sept sondes au vert. Essayées le 22 décembre à 02:30 EST : elles passent sur la version servie et refusent `main`, qui n'est pas en ligne.

  ```bash
  npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 74c113c898a1c5c39a9b67c297f927e3944c35f7
  curl -fsS -m 30 https://foodhub.on2go.ca/api/health | jq -e '[.checks[]] | length == 7 and all(. == "ok")'
  ```

  Relancer ensuite les preuves publiques sur GitHub, **avant toute fusion**. Sur `main` et sur les brouillons, un seul contrôle est rouge, `public-release-proof`, et il attend `74c113c8` en production :

  ```bash
  gh run rerun 50718640518 --failed -R takatakca/foodhubca   # main
  for n in 420 419 418 421 422 423 424 425; do               # la dernière exécution de chaque PR
    sha=$(gh api "repos/takatakca/foodhubca/pulls/$n" --jq .head.sha)
    run=$(gh api "repos/takatakca/foodhubca/actions/runs?head_sha=$sha&event=pull_request" --jq '[.workflow_runs[] | select(.name == "Food Hub CI")][0].id')
    gh run rerun "$run" --failed -R takatakca/foodhubca
  done
  gh workflow run verify-production.yml --ref main -R takatakca/foodhubca
  ```

  #418 garde un contrôle rouge que rien ne peut verdir : l'exécution 50721764474, lancée par un push sur sa branche `claude/…`, exige que la production serve déjà le commit de la branche. Juger #418 sur l'exécution 50721768005.
- **Ne pas remettre `FOODHUB_RELEASE_SHA` dans Coolify.** L'image porte déjà sa version. Une valeur enregistrée passe avant elle, et `/api/release` annonce alors une version fausse. Cette variable a été désactivée le 20 décembre ([reçu](https://github.com/takatakca/foodhubca/issues/411#issuecomment-7892817103)).
- **Cinq écrans sur six ne reviendront pas seuls.** s01, s02, s09 et s10 n'ont plus montré de page depuis la nuit du 21 au 22 décembre, malgré 158 rechargements comptés à 10:07 EST. s15 est mort à son tour ce matin-là, entre 08:49 et 10:07. Une page tuée par le noyau ne revient jamais avec l'agent 1.9.3, même relancé. Une fois la mémoire stable et la livraison prouvée, il y a deux chemins : redémarrer le navigateur de chaque écran, un à la fois, ou livrer d'abord l'agent corrigé (#425), avec #419, par la commande plus bas. Ne pas le faire avant : une page qui revient reprend de la mémoire.
- **Livraison suivante.** Fusionner d'abord tout ce qui est accepté, attendre l'image de la nouvelle tête de `main`, puis faire une seule livraison avec les mêmes scripts. L'empreinte se lit sans rien télécharger, et la version alors en ligne devient celle du retour :

  ```bash
  docker buildx imagetools inspect ghcr.io/takatakca/foodhubca:sha-XXXXXXX --format '{{.Manifest.Digest}}'   # 7 caractères du SHA
  ```

- **Les écrans se livrent à part.** Fusionner #418, #419, #420 ou #425 ne change rien en production : le relais est un autre service Coolify, `jjqgapeykhg8u2qjvgjo4arp`. Lu sur vps2 le 22 décembre à 02:59 EST :
  - Les agents tournent depuis le dossier `agent-1.9.3-86c0581` du service, monté par `docker-compose.override.yml`. Selon le [reçu du 20 décembre](https://github.com/takatakca/foodhubca/issues/411#issuecomment-7892817103), la définition de base contient encore l'ancien agent. 
  - **Livrer l'agent de #419 et #425**, après la mise en ligne, la fusion des deux et l'accord du propriétaire. Un écran à la fois : s01, s02, s09 et s10, puis s15 et s16. `SHA` est le commit de `main` qui contient les deux.

    ```bash
    curl -fsSL https://raw.githubusercontent.com/takatakca/foodhubca/35cb5f5f32870a4b4ae2e10a11e17f36fd2b18ab/scripts/release/update-agent.sh -o /root/update-agent.sh
    A="bash /root/update-agent.sh --project jjqgapeykhg8u2qjvgjo4arp --screen s01"
    $A --commit SHA                                                        # contrôle seul, READY attendu
    setsid nohup $A --commit SHA --apply > /root/agent-s01.log 2>&1 &
    tail -1 /root/agent-s01.log                                            # DONE après une à trois minutes
    ```

    Pour revenir à l'agent précédent : la même commande avec `--back --apply` à la place de `--commit SHA --apply`.

    Le script pose le nouveau dossier à côté de l'ancien, change une seule ligne du fichier de montage et ne remplace que l'agent de cet écran. Il exige 1 024 Mio disponibles, car une page qui revient peut reprendre jusqu'à 400 Mio. L'agent, lui, s'allège : celui de #425 n'écoute plus les demandes de la page tant que la capture est coupée. Les deux écrans Skip sont montés plus haut, jusqu'à 1,1 Gio : pour s15 et s16, mettre `MIN_AVAILABLE_MIB=2048` devant la commande. Il refuse si l'agent en marche ne correspond plus aux fichiers de l'hôte, ou si un autre service changerait. Si la page n'est pas vivante après trois minutes, il remet l'ancien agent tout seul. Regarder l'écran dans FoodHub avant de passer au suivant.

    Essayé le 22 décembre sur un vrai relais de deux écrans, avec l'image réelle du navigateur, les vrais agents et Docker Compose, jamais sur vps2. Une page tuée est revenue en une minute, le retour a marché, et un agent défectueux a été retiré tout seul. Aucun autre conteneur n'a bougé.
  - Le code de la passerelle est inclus, encodé en base64, dans la définition de base. Livrer #420 demande de le remplacer là, puis de recréer ce seul conteneur.
  - Les plafonds de #418 demandent de recréer chaque Chromium, un à la fois. **Jamais avant l'agent de #425.** Essayé le 22 décembre avec l'image réelle du navigateur et le plafond exact de #418, 1 536 Mio : le noyau tue seulement la page. Le conteneur reste en marche, donc Docker ne le relance pas (`OOMKilled=true`, zéro redémarrage). Avec l'agent 1.9.3, l'écran reste « crashed ». Avec celui de #425, la page est revenue en une minute sous le même plafond.
  - **Ne pas relancer le service entier** : six Chromium qui démarrent ensemble ont saturé vps2 le 19 décembre ([reçu](https://github.com/takatakca/foodhubca/issues/358#issuecomment-7878690087)). Suivre [la procédure d'un écran](RUNBOOK_FOODHUB_DEPLOY_S01_20261220.md).
- Coolify tourne sur vps1, mais son adresse publique passe par vps2. Si vps2 se fige, la console devient injoignable aussi.

## Interface d'onglets — changement non déployé du 2026-10-16

La branche `fix/console-tabs-keyboard-20261016` modifie uniquement la navigation clavier des onglets de la console et des tests unitaires ; aucun API, fournisseur, secret, base ou commande. Contrôler CI et image Docker avant revue et fusion propriétaire. Aucune publication Coolify n'a été déclenchée depuis cette branche. Ne pas considérer un build d'image ou une ancienne Action de déploiement `skipped` comme preuve de livraison ; comparer ensuite le SHA exact avec `/api/release`.
## Changement non déployé — accessibilité des dialogues (2026-10-16)

La branche `fix/overlay-keyboard-focus-20261016` ne change ni données, ni webhooks, ni dépendances, ni variables d'environnement. Les nouvelles règles de Tab/Échap et de scroll imbriqué sont purement UI, et n'ajoutent aucun processus en parallèle. Valider CI/image et faire tester les boîtes de dialogue par le propriétaire avant fusion dans `main`. Coolify utilise son GitHub App natif ; ne pas réactiver le flux Actions parallèle. Après livraison, seul un contrôle public au SHA exact avec santé DB valide prouve la nouvelle version. Cette branche n'a pas été publiée pendant la présente session.


Environnement : Contabo VPS + Coolify, domaine canonique `https://foodhub.on2go.ca`, application Next.js sur port 3000. Depuis la reprise autorisée du 2026-10-15, la livraison retenue est le **GitHub App natif Coolify**, avec construction du `Dockerfile` sur Contabo. Le contrôleur Actions historique est désactivé pour éviter deux auteurs de production.
Lire aussi `docs/RELEASE_GHCR_COOLIFY.md` et [issue #46](https://github.com/takatakca/foodhubca/issues/46).

## 1. Préparer sans toucher aux commandes actives

1. Conserver l'instance qui traite actuellement les commandes ; relever la ressource Coolify, sa révision **réellement active**, ses domaines, volumes, log et politique de rollback, sans valeurs de secret.
2. Effectuer une sauvegarde de la base et des médias `/app/data/media` ; vérifier comment restaurer. Ne pas créer une seconde instance recevant les mêmes webhooks ou tâches planifiées.
3. Valider que l'image GitHub a été construite et publiée pour le SHA cible ; utiliser une image **épinglée** pour une preview sans connecteurs live. Le passage à `:main` auto-mutable n'est permis qu'après preview/rollback vérifiés.
4. Garder `SESSION_SECRET` stable et `LIVE_CONNECTORS_GLOBAL_ENABLED=false` pour la preview ; isoler sandbox et prod.

## 2. DNS, HTTPS, Coolify

- Dernier plan réseau noté dans `WORKLOG.md` : adresse IPv4 cible `31.220.96.134`, IPv6 `2605:a144:2362:1936::1`. **Ces valeurs historiques doivent être confirmées sur le serveur et la ressource Coolify avant toute modification DNS**. Vérifier les A/AAAA de `foodhub`, la configuration DNS pertinente de `www` et le certificat HTTPS.
- Le domaine de webhook `foodhub.on2go.ca` ne doit pas changer sans migration séquentielle de chaque fournisseur. `hub.on2go.ca` est une option de marque, pas un remplacement brutal des callbacks.
- Dans Coolify, vérifier service, conteneur, port 3000, volume média persistant, base Supabase Montréal, proxy, logs et réponse `/api/health` **200** (un 503 en production n'est pas une réussite).
- Tester ensuite `/api/release` et comparer le SHA complet à celui de l'image : HTTP 200 seul ne prouve pas la version.

## 3. GitHub → Coolify — contrôleur unique

> **Remplacé le 2026-12-21.** Le paragraphe suivant décrit l'ancienne application vps1, maintenant arrêtée. Suivre « État vérifié le 2026-12-21 » en haut de cette page.

Le propriétaire a explicitement demandé l'activation complète le 2026-10-15. Réutiliser l'application existante `1ijktzayh4dbcnn37igo8ktv`, dépôt `takatakca/foodhubca`, branche `main`, commit `HEAD`, Dockerfile `/Dockerfile`, port 3000. La source est maintenant liée au GitHub App déjà installé `g-r-o-u-p-e-t-a-k-a-t-a-k-github`, avec « Deploy on push (webhooks) » activé. Ne pas créer un deuxième consommateur de commandes.

Dans Advanced, garder les arguments gérés dans Dockerfile et `SOURCE_COMMIT` disponible pendant le build. Le Dockerfile refuse un SHA absent, exécute audit de production, typecheck/lint/tests unitaires, build, E2E simulé puis un démarrage de l'image finale après `npm prune`. Les commandes de test/build utilisent un environnement vidé : aucune clé de production ni commande réelle. Un échec empêche la publication. La facturation GitHub Actions est actuellement bloquée ; les mêmes contrôles s'exécutent sur Contabo. Les workflows CI/image restent utiles quand les runners sont disponibles, mais ne pilotent plus la production.

Le Docker HEALTHCHECK vérifie SHA, santé avec base `ok`, annuaire/CORS, login et refus des commandes anonymes. **Coolify 4.4.6 sur ce serveur remplace effectivement le HEALTHCHECK de l'image par celui de l'interface** : choisir « Container command » et `node /app/scripts/check-runtime.mjs`, intervalle 30 s, timeout 90 s, 3 essais, démarrage 60 s. Le contrôle HTTP générique a échoué le 2026-10-15 car `curl` et `wget` ne sont pas dans l'image. Le premier build Webhook `e7ce788a9432618ee93eb9ce3d6a6be7c64b3ca6` a réussi tous les contrôles (807 tests unitaires, 536 E2E et probe final) ; la commande Coolify explicite corrige ce blocage de readiness sans affaiblir les contrôles. Une réponse 503 est autorisée uniquement par le probe local isolé de construction, jamais en production. Une livraison n'est prouvée qu'après historique **Webhook / Success**, conteneur sain et vérificateur HTTPS au SHA de `main`.

Sauvegarde préalable sur le serveur, répertoire privé `/home/takatak/foodhub-deployment-backups/20261015-before-auto` : inspection de configuration privée et archive média validée. Image de rollback conservée sous `foodhub-rollback:20261015-before-auto`. Volume conservé : `1ijktzayh4dbcnn37igo8ktv-foodhub-media` → `/app/data/media`. Supabase et secrets de session restent existants ; aucune migration SQL ni nouvelle sauvegarde complète Supabase n'a été réalisée par cette reprise. Ne jamais afficher l'inspection privée ni la placer dans Git.

## 4. Vérifier une publication

Pour un contrôle sans écriture de diagnostic, préciser `--read-only`. Le script compare le SHA complet avant et après
la lecture de l’annuaire, de la page de connexion et du refus des commandes anonymes. Il ne consulte pas `/api/health`.
Une réponse de l’annuaire peut contenir les données de référence. Vérifier séparément les données du commerce.

```bash
git fetch origin main
npm run verify:live -- --read-only --url https://foodhub.on2go.ca/ --sha "$(git rev-parse origin/main)"
```

Pour le contrôle complet ci-dessous, `GET /api/health` peut écrire puis relire une sonde `health:ping:…` dans `fh_kv`.
Un résultat `degraded` mérite une enquête même si le serveur répond 200. La vérification du conteneur conserve cette
sonde obligatoire. Le contrôle sans écriture ne peut pas servir de validation du conteneur.

Sur un checkout contenant le script :

```bash
npm ci
npm run verify:live -- --url https://foodhub.on2go.ca/ --sha FULL_40_CHARACTER_DEPLOYED_COMMIT_SHA
```

Le script vérifie le SHA Git de `/api/release`, l'annuaire public avec CORS ON2GO, `/api/health` = 200, `/login` = 200 et **401** sur `/api/foodhub/orders` sans authentification. Il retourne un code d'échec en cas de différence. Aucune clé n'est nécessaire et aucun POST ni action marchand n'est effectué. Comparer le SHA à l'image effectivement choisie, pas simplement au dernier commit de la branche locale.

La CI d'image accepte volontairement `/api/health` 503 lorsque la base est absente dans un conteneur de test ; **la production doit répondre 200**. Les tests simulés et `verify:live` ne remplacent pas un vrai test de commande.

## 5. Contrôles fonctionnels et rollback

Faire valider, avec une personne habilitée : sign-in OTP, PIN gérant/tablette, commandes webhook signées, anti-doublons et réessais Clover, caisse/imprimante/KDS, menus/86/horaires, annulations, gestion de panne, suivi des livraisons, numéro Twilio, rapport de rapprochement et fonctionnement FR/EN sur mobile. Un fournisseur à la fois, en sandbox d'abord.

Ne jamais activer l'acceptation automatisée si Clover n'a pas confirmé la réception. Maintenir les tablettes fournisseur de secours jusqu'à certification. En cas d'échec de release/health ou de traitement de commandes, restaurer **la version et les données réellement sauvegardées**, en assurant l'absence de doubles webhooks/cron. Inscrire timestamp + SHA + résultat PASS/FAIL/BLOCKED + preuve dans [issue #46](https://github.com/takatakca/foodhubca/issues/46).

## 2026-10-16 — état de la livraison des corrections cuisine

La branche de travail `fix/console-kitchen-a11y` et la [PR #52](https://github.com/takatakca/foodhubca/pull/52) ne sont **pas en production**. Le déploiement natif Coolify réussi consigné dans la PR #49 correspond au commit antérieur `027b602a12da39b1244e17b813bc51a7496a0217`. L'actuel `main` `444e8f2e60dd73e5eaa90bc4e9f92d05489b38f3` est vert dans CI+image, mais pas confirmé sur `/api/release` depuis la vérification externe du 2026-10-16. La fusion et publication sont réservées au propriétaire. Pas de nouveau conteneur, cron, webhook, secret ni restauration exécuté dans cette reprise. Contrôle après publication : `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha SHA40`, santé HTTP 200/base `ok`, annuaire/CORS 200, authentification et commandes 401 sans session, puis contrôle manuel du thème sur tablette.

## Vérification périodique de la version publiée (opt-in)

Le workflow `.github/workflows/verify-production.yml` vérifie la version publique, la sonde de base et le refus des commandes anonymes. Dans **Actions → Verify Food Hub production release → Run workflow**, sélectionner `main` pour lancer immédiatement une vérification sans déployer. Les exécutions automatiques (toutes les 6 heures) sont désactivées par défaut : renseigner la variable de dépôt `FOODHUB_PRODUCTION_VERIFY_ENABLED=true` uniquement quand l'exploitation souhaite la surveillance. Aucun secret ni token Coolify n'est utilisé. Les runners GitHub peuvent rester bloqués par la facturation ; dans ce cas utiliser la commande locale.

```bash
npm run verify:live -- --url https://foodhub.on2go.ca/ --sha FULL_40_CHARACTER_EXPECTED_MAIN_SHA
```

**Le SHA attendu est obligatoire.** Une réponse `/api/release` valide mais provenant d'une ancienne version doit échouer. Une exécution planifiée compare à la tête de `main` et peut échouer pendant un déploiement en cours : vérifier l'historique Coolify, puis relancer après publication. La sonde peut écrire son horodatage. Le workflow ne déploie rien et ne crée aucune commande.

## Preuve de déploiement retrouvée — 2026-10-15 12:49 UTC

La [description actualisée de la PR #49](https://github.com/takatakca/foodhubca/pull/49) consigne une **publication native Coolify réussie** après la fusion : déploiement [aq1pgwnyhwlebyteeqyhrmlr](https://coolify.takatak.ca/project/ci7kj4c0vvthwhqpvebogolb/environment/theoc1ynrzvwglqhyowcikka/application/1ijktzayh4dbcnn37igo8ktv/deployment/aq1pgwnyhwlebyteeqyhrmlr), statut `Webhook / Success`, mise à jour glissante terminée à 12:47:48 UTC. SHA rapporté à `/api/release` : `027b602a12da39b1244e17b813bc51a7496a0217` (même que `main` relevé). Les contrôles HTTPS rapportent annuaire/CORS public OK, santé HTTP 200 + base OK, login 200, commandes anonymes 401. Docker : 807 tests unitaires réussis (2 ignorés) et 536 E2E simulés réussis ; rollback et médias conservés.

**Portée de la preuve :** ceci est le compte rendu GitHub du propriétaire / opérateur, non un nouvel accès direct au conteneur par cet agent. La certification de commandes, paiement, caisse, imprimante, Twilio et connecteurs live auprès des fournisseurs reste ouverte (issue #46). Les paragraphes historiques plus bas indiquant « déploiement non vérifié » décrivent l'état *avant* cette preuve et ne doivent pas supplanter ce relevé. Le réseau de cet agent est isolé du DNS externe et ne permet pas un nouveau contrôle HTTPS public.

