## 2026-11-29 — Confirmer le signal d’écran de la tablette dans sa cuisine

Tablettes et Mise en service exigent un signal récent signé pour confirmer une tablette en ligne dans sa cuisine actuelle. Le jumelage et une réaffectation attendent le signal suivant. La révision d’affectation protège aussi le retour à la cuisine de départ, y compris lorsqu’un signal de l’ancienne affectation est déjà en cours. La date héritée reste visible comme observation enregistrée sur les tablettes hors ligne.

La lecture ajoute uniquement l’horodatage confirmé à la réponse de consultation. Les données historiques, le seuil existant, les états d’alerte et l’impression suivent leurs règles actuelles. Les essais locaux utilisent des sessions signées et des tablettes de test. Le retour de la tablette physique reste suivi dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-29

## 2026-11-29 — Conserver la confirmation d’intégration Skip avant acquittement

Le callback signé attend l’enregistrement de l’état de la session avant de répondre HTTP 200. Si l’écriture est indisponible, il répond HTTP 503 et tente de conserver le diagnostic dans les charges utiles à examiner. L’état conservé reste consultable sous Plateformes → Skip pour les comptes déjà autorisés. Le callback enregistre une observation du fournisseur pour la session concernée. Le rapprochement marchand et la réception en cuisine restent suivis dans la checklist. [#46](https://github.com/takatakca/foodhubca/issues/46)

Deux régressions échouent sur `ae13695`. Les 128 essais ciblés passent avec le correctif. Ils bloquent l’écriture de la session pour contrôler l’ordre de l’acquittement, puis simulent une indisponibilité de cette écriture.

— signé Codex @ cloud · 2026-11-29

## 2026-11-29 — Retrouver l’issue vérifiée d’un appel Watchtower

Le contrôle explicite du reçu affiche immédiatement l’issue terminale enregistrée et son heure de vérification. Le journal Messages envoyés retrouve cette preuve liée au même reçu pour le propriétaire à périmètre global. L’historique relit la preuve enregistrée, avec le même périmètre que la consultation du reçu et sans lecture du fournisseur. Un statut transitoire permet de relancer la consultation. Le statut « Appel terminé » indique que la réponse humaine reste à confirmer.

Le scénario de régression couvre l’état transitoire, la relecture du reçu, les sessions à portée limitée et le remplacement de la référence fournisseur. La preuve marchande suit la checklist. [#46](https://github.com/takatakca/foodhubca/issues/46)

— signé Codex @ cloud · 2026-11-29

## 2026-11-29 — Conserver les fiches historiques DoorDash à rapprocher

Une liaison locale peut coexister avec plusieurs fiches historiques de la même marque et de la même cuisine. Le compteur les présente par provenance et le tableau de bord signale le nombre de fiches à rapprocher. Le total des magasins et la conduite opérationnelle continuent de s’appuyer sur la liaison enregistrée. Les fiches suivent les cuisines permises et la séparation des organisations.

Deux régressions échouent sur `32f6794` et les 85 essais ciblés passent avec le correctif. La correspondance avec les fiches marchandes actuelles reste dans la checklist. [#46](https://github.com/takatakca/foodhubca/issues/46)

— signé Codex @ cloud · 2026-11-29

## 2026-11-29 — Reprendre un appel d’écran avant envoi

Le Watchtower normalise le numéro commun et le numéro de cuisine avant de réserver le premier appel d’écran ou de tablette. Une ancienne valeur invalide garde l’appel en attente jusqu’à ce qu’un numéro valide soit disponible. Les réservations déjà enregistrées conservent leurs règles de déduplication.

Au palier propriétaire, une lecture de profil indisponible garde les autres contacts et le soutien admissibles. Si aucun envoi du palier n’a commencé, le Watchtower restitue sa réservation et peut reprendre au passage suivant. Une demande qui a commencé conserve sa réservation et son reçu. Quatre régressions reproduisent les deux écarts sur `58cbce3` avec fournisseurs simulés. La réception physique et l’issue d’un appel relèvent toujours de la checklist. [#46](https://github.com/takatakca/foodhubca/issues/46)

— signé Codex @ cloud · 2026-11-29

## 2026-11-29 — Couverture du relevé des commandes Uber manquées

Le relevé compte les listes `created-orders` entièrement lisibles, y compris une liste vide valide. Une réponse sans liste lisible ou avec des lignes sans identifiant exploitable entraîne un avertissement générique. Les commandes identifiables et les cuisines suivantes continuent d’être examinées. Un échec de lecture locale d’une commande est signalé sans redemander ses détails à Uber, puis le relevé reprend à la commande suivante. Le format du rapport, les règles d’autorisation et les conditions d’envoi restent les mêmes.

Cinq cas échouent sur `58cbce3`, puis les 91 essais ciblés passent avec le correctif. L’autorisation fournisseur et le parcours réel restent suivis dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-29

## 2026-11-28 — Rapprochement privé des cuisines Uber

La vue de rapprochement garde la cuisine du registre historique à côté de la liaison enregistrée et de l’adresse actuelle d’Uber. Le même dossier conserve son écart historique quand Uber refuse la lecture, renvoie une adresse non rapprochée ou confirme la cuisine enregistrée. L’adresse rapprochée garde sa règle de suggestion. La portée des cuisines, les autorisations et les mutations de liaison suivent leurs règles existantes. Le contrôle du gestionnaire et des webhooks demande toujours une commande de test pour établir la réception en cuisine.

Deux essais échouent sur `b1caea5`. Ils couvrent sept liaisons après un refus de lecture, une adresse Uber non rapprochée, un accord entre l’adresse Uber et la liaison courante et la portée d’un gestionnaire. Les 76 essais ciblés passent. Les données supplémentaires sont calculées à la lecture. Le parcours de production, les adresses marchandes et la réception restent ouverts dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Réunir la checklist #191 et les preuves de relève

L’assemblage reprend la tête exacte `b78410731c63b8a8cd7934ff0655835e4af119b6` de #191 sur `b1caea5`. Les liaisons directes, le relais et l’import Clover gardent leurs vérifications distinctes. La disponibilité des tablettes et les numéros de relève suivent les cuisines actives autorisées. La checklist conserve les avertissements de lecture Clover et reste visible quand la lecture des réglages d’alerte répond HTTP 503. Le nouveau diagnostic des appels des tablettes signale aussi la configuration indisponible dans ce cas. La normalisation des numéros garde la lecture de l’issue terminale Watchtower.

La tête de #191 conserve sa CI d’origine et signale un conflit avec la branche de publication dans GitHub. Les 300 essais ciblés de cette composition couvrent notamment les avertissements d’écran et de tablette lorsque les réglages d’appel sont indisponibles. TypeScript et le lint des fichiers modifiés réussissent. La réception physique d’une commande, d’un ticket ou d’un appel reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 23:37 Montréal

## 2026-11-28 — Vérifier la caisse avant l’impression DoorDash planifiée

Pour une réception DoorDash directe qui conserve une empreinte, le planificateur vérifie la cuisine du reçu et compare sa caisse enregistrée à la caisse effective de la liaison actuelle. L’empreinte vérifie aussi l’identité et la configuration de la liaison d’origine. Le contrôle se répète juste avant chaque requête d’impression après le chargement des accès Clover. Un changement de liaison libère la commande dans sa cuisine d’origine avec une erreur d’impression et un message de revue. Une commande ancienne sans empreinte garde sa règle d’impression à la caisse attestée après un changement de caisse dans la même cuisine.

Les essais locaux utilisent Clover simulé. Un retour à la version servie `cab173a` rétablit le planificateur qui compare seulement la cuisine pour les reçus déjà liés. Cette protection de l’impression planifiée est distincte du format de repli des reprises de création dans #265.

## 2026-11-28 — Relire la liaison avant activation des webhooks Uber

La demande explicite « Check with Uber » relit le magasin, la cuisine, la caisse et l’état de liaison avant chaque envoi d’activation, y compris après le renouvellement du jeton. Si cette preuve a changé ou ne peut être relue, la demande restante est bloquée. Une demande déjà acceptée par Uber reste signalée si la liaison change avant la confirmation. Une réponse refusée par Uber conserve son état d’échec. Les protections locales sont conservées à l’écriture. Après HTTP 401, le cache partagé ne retire que le jeton refusé et conserve la version qu’une autre instance a déjà renouvelée. La demande suivante utilise le jeton renouvelé. Le premier appel se termine même si un autre appel invalide le jeton pendant son enregistrement. L’inspection et le périmètre des commandes gardent leurs autorisations habituelles.

Cinq essais reproduisent le problème sur `45e9ada`. Les 206 essais ciblés du correctif simulent l’expiration du jeton, le déplacement et le débranchement de la liaison, le changement de caisse, une nouvelle observation Uber et une activation confirmée. Le contrôle de persistance reproduit la contrainte PostgreSQL sur la valeur du jeton et vérifie le renouvellement après HTTP 401 ainsi que la conservation d’un jeton plus récent. Un essai distinct reproduit l’invalidation pendant l’enregistrement. La réception marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Reprise de la première réception DoorDash

Après un refus Clover explicite, la reprise planifiée d’une commande signée exige la liaison et la caisse d’origine. La tentative suspend sa propre échéance avant la création. Un résultat ambigu est retenu, une liaison déplacée arrête la reprise et la confirmation relit la liaison avant chaque envoi.

Les nouvelles échéances gardées par ce contrôle sont enregistrées dans `posRetry.doorDashNextAt`, avec `posRetry.nextAt` vide. Le retour à `cab173a` laisse ces commandes à traiter manuellement. La version qui connaît l’échéance peut reprendre une commande encore ouverte sur sa caisse d’origine. Une cuisine désactivée, une liaison déplacée, une mise en revue ou une réception terminée peuvent retirer l’échéance. Les commandes sans liaison initiale enregistrée utilisent la file héritée. Le contrôle du repli concerne les nouvelles reprises automatiques. Les renvois manuels et la réception réelle ont leurs vérifications propres dans [#46](https://github.com/takatakca/foodhubca/issues/46).

Le premier enregistrement d’une commande directe DoorDash signée conserve une empreinte de sa liaison et de sa caisse. Une écriture conditionnelle précède la requête de création Clover. La reprise d’une commande interrompue exige la même empreinte et l’absence de tentative enregistrée. Une annulation reçue avant la commande reste prioritaire. Un changement de caisse dans la même cuisine, une tentative sans reçu local ou une ancienne commande sans empreinte reste à vérifier par le propriétaire. La reprise automatique écarte toute nouvelle création, impression ou confirmation dans ces cas.

Les essais locaux utilisent Clover et DoorDash simulés. Les champs additionnels utilisent le journal JSON existant. Le repli conserve ces champs, ainsi que l’état de reprise non planifiée que lisent déjà les versions précédentes. La reprise sûre d’une commande enregistrée sous ce correctif exige une version qui reconnaît l’empreinte. Les commandes inscrites par une ancienne version peuvent demander une vérification manuelle. Les actions manuelles autorisées et le traitement des reçus déjà liés conservent leurs garde-fous existants. La preuve marchande suit le parcours autorisé de [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Retrait d’une liaison de magasin

Le retrait d’une liaison compare dans la même écriture son identifiant de plateforme, sa cuisine, sa marque, son registre, ses métadonnées et sa révision. Si la liaison change, Food Hub conserve la ligne et applique la portée de cuisine et le verrou de menu sur la liaison actuelle. Un retrait répété réussit sans ajouter une deuxième entrée au journal.

Quatre essais reproduisent sur `45e9ada` le déplacement de cuisine, l’ajout d’un verrou permanent, le changement de registre et la double journalisation. Les 92 essais ciblés du correctif ont réussi avec des données d’essai. Le rejeu PostgreSQL isolé et la revue du propriétaire restent à consigner.

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Liaison de première réception DoorDash

Une commande DoorDash directe issue d’un avis signé garde la cuisine et la caisse choisies par sa liaison initiale. Food Hub relit cette liaison avant la création Clover, après l’enregistrement du reçu et avant chaque envoi de confirmation. Une liaison changée ou invérifiable met la commande à vérifier, retire la reprise Clover planifiée et garde le reçu déjà obtenu dans sa cuisine d’origine. Un avis de confirmation dont le résultat est connu reste enregistré. La liste et le rejeu de l’avis retenu respectent la portée de la cuisine enregistrée.

Sur `36b2587`, quatre essais reproduisent la création après déplacement, la confirmation ou l’impression après déplacement, la confirmation après désactivation et la répétition lors d’une réponse ambiguë. Les 249 essais ciblés sur le correctif utilisent des fournisseurs simulés. Le contrôle couvre cette première réception directe. La reprise héritée d’une interruption avant la mise à vérifier conserve son comportement. Le SHA servi précédent conserve la commande et le reçu. Son planificateur peut encore relancer l’impression d’un reçu planifié retenu après changement de caisse dans la même cuisine. La réception marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Signal en cuisine des commandes planifiées

Le signal de cuisine et le délai de l’alerte « commande non vue » repartent de l’heure de mise en préparation enregistrée. Une lecture bornée retrouve les commandes planifiées acceptées et mises en préparation dans les trois dernières heures, même si elles datent de plusieurs jours. Chaque cuisine retrouve sa propre file. L’heure de création reste dans le dossier. Les achats du jour et les autres alertes conservent leur fenêtre habituelle.

Deux essais reproduisent sur `36b2587` la disparition d’une commande libérée de la file d’arrivée et de Watchtower. Le correctif conserve les retenues et la confirmation de lecture. Les 120 essais ciblés utilisent des commandes et des cuisines d’essai. La réception marchande et le son de l’écran physique restent suivis dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Identité des suivis de commande Uber

Une modification client ou une réponse Uber à une rupture de stock reste à vérifier lorsque les détails contredisent la commande ou le magasin d’origine. Le reçu signé garde le motif de vérification et attend un rejeu. La consultation et le rejeu par une équipe limitée suivent la cuisine de la commande enregistrée, même après un déplacement du magasin. Un avis historique sans identifiant de magasin redondant reste recevable si la commande correspond.

Six cas reproduisent le problème sur `36b2587`. Les 102 essais ciblés utilisent des fournisseurs simulés et couvrent aussi le rejeu corrigé et l’absence de mutation lors d’une réponse contradictoire. Le repli garde les reçus conservés et retrouve l’ancienne vérification des suivis lors d’un rejeu manuel. La preuve de réception marchande demeure dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Réception durable du relevé final Skip
Le relevé final signé entre dans la boîte de réception avant la réponse HTTP 200 de Food Hub. Une écriture indisponible produit une réponse de reprise. L’identifiant du relevé conserve son premier enregistrement quand Skip le redélivre. Le rejeu exige la commande et le magasin exacts, conserve l’attribution à la cuisine d’origine et applique la correction financière avec sa trace. Une correction reçue plus tard demeure prioritaire après un rejeu. Les lignes préparées et l’état de la commande sont conservés.

Le traitement des relevés après un retour au SHA servi nécessite la révision capable de les réconcilier. Les essais ciblés couvrent une coupure avant traitement, un retour de l’écriture perdu, une perte de la trace après la correction et un rejeu après une correction plus récente. La preuve marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Tablette hors ligne entre deux services

Quand une cuisine ferme et que la même tablette reste hors ligne, Watchtower conserve l’incident, son palier et les réservations d’appel. La relève téléphonique attend la reprise du service. Une désactivation de la règle, la révocation d’une tablette ou sa réaffectation ferme l’incident d’origine quand son état peut être établi.

Un nouveau signal signé de la tablette dans sa cuisine confirme le retour, même si le signal a déjà cessé lors du prochain passage. Une perte consécutive ouvre un nouvel incident et garde le reçu du précédent. Les 171 essais ciblés utilisent une téléphonie simulée. La réception des appels et le retour de la tablette physique restent suivis dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Issue terminale d’un appel Watchtower

Le bouton de vérification du propriétaire relit un appel accepté chez Twilio au moyen de son reçu. Un résultat terminal vérifié est conservé avec l’heure de vérification sur la liaison exacte du reçu et de l’incident. Le reçu masqué peut ensuite afficher cette preuve après un redémarrage sans consulter Twilio. Les réponses en cours continuent à être vérifiées sur demande. L’indication d’appel terminé garde la mention que la réponse humaine reste à vérifier. Le repli continue à lire les reçus d’origine.

Sur `fa16071`, trois assertions reproduisent la perte de preuve durable et le changement de reçu pendant la vérification. Le correctif passe 161 essais ciblés en simulation, dont la lecture sans clés Twilio, les vérifications concurrentes et la réponse perdue après l’écriture. Le résultat de l’appel marchand reste suivi dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Identité des commandes dans les notifications Uber signées

Les notifications de commande ordinaire ou planifiée restent dans la boîte de réception si l’identifiant de commande ou de magasin présent dans l’avis contredit les détails lus chez Uber. La boîte conserve l’avis d’origine pour examen. Une nouvelle notification cohérente peut être traitée et l’équipe autorisée peut relire les détails d’un avis retenu. Le lien Get Order peut être fourni seul pour identifier la commande et l’identifiant de magasin signé peut suppléer celui qui manque dans la réponse. [Contrat Uber Marketplace](https://developer.uber.com/docs/eats/guides/webhooks#test-the-webhook)

Deux régressions sur `fa16071` reproduisent l’annulation d’une autre commande et l’import dans une autre cuisine avec des fournisseurs simulés. Le correctif laisse ces commandes intactes. La confirmation normale, le périmètre de cuisine et le rejeu de l’avis corrigé passent parmi 145 essais ciblés. Une version de repli antérieure laisse les avis retenus hors du balayage courant. La vérification d’identité dépend de la version qui traite une relivraison ou un rejeu manuel. La réception marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Réception Uber interrompue après le premier enregistrement

La première écriture d’une commande trouvée par le relevé Uber conserve une empreinte de la liaison qui l’a reçue. Si Uber la liste encore après 90 secondes et que la même liaison est admissible, un passage peut signaler dans la commande et le rapport propriétaire que la remise à Clover reste à vérifier. La commande d’origine garde sa cuisine, sa date et son historique. Le marqueur et un événement unique survivent aux rejeux. Un avis tardif pour la même commande signalée ne relance pas la remise automatiquement. L’état d’envoi incertain ne programme aucun essai et reste interprétable par la version de repli. Une reprise manuelle vérifie d’abord si le reçu existe sur la caisse.

La vérification laisse de côté les commandes déjà traitées, les reprises en cours et les liaisons modifiées ou protégées. Les anciennes commandes sans cette preuve de relevé conservent leur traitement. Les essais utilisent des fournisseurs simulés. La remise physique et la caisse marchande restent suivies dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Visibilité des alertes d’écran en cours

Dans Alertes, les incidents actifs de tablette hors ligne, d’écran hors ligne ou de commande en attente sur un écran restent visibles avec leur lien direct après la fenêtre d’historique. La cloche conserve les mêmes états et la portée de cuisine. Un incident mis en sourdine reste accessible dans Alertes. Les alertes d’écran fermées récemment restent dans la fenêtre d’historique depuis leur résolution. Le lien direct permet au propriétaire de retrouver le reçu d’appel associé à l’incident pour la vérification [#46](https://github.com/takatakca/foodhubca/issues/46).

Les essais locaux couvrent une alerte de 33 jours, l’accès d’un gérant limité à sa cuisine devant 500 incidents d’une autre cuisine, une alerte active en sourdine, une résolution récente et le compteur de la cloche. Deux tests reproduisent la perte de visibilité sur `81feb1b`. Les 188 essais ciblés réussissent avec le correctif.

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Délais de relève des écrans avant envoi

Watchtower relit le délai de chaque palier avant et après sa réservation, puis avant chaque envoi destiné à une alerte d’écran ou de tablette hors ligne. Si le propriétaire prolonge le délai pendant une réservation, Watchtower libère le palier dont aucun envoi n’a commencé. Une demande déjà partie conserve son reçu, sa destination réservée et l’attribution à la cuisine de l’incident.

Quatre régressions reproduites sur `81feb1b` couvrent le premier appel commun, la voix du gérant, la voix du propriétaire et un palier de gérant sans destinataire au moment du changement. Deux régressions supplémentaires couvrent le report pendant la lecture de la liaison d’écran et pendant la disparition du dernier profil admissible. Le passage conserve les contrôles finaux d’état de l’alerte et de la cuisine. Les 210 essais ciblés utilisent une téléphonie simulée. Le résultat de l’appel marchand reste suivi dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 20:39 Montréal

## 2026-11-28 — Confirmation DoorDash interrompue après réception Clover

Après une interruption, un rejeu conserve dans la boîte de réception la commande DoorDash directe déjà liée à sa caisse Clover lorsque la décision automatique reste en attente. Il associe le reçu à la commande et demande de vérifier son statut chez DoorDash et sur la caisse d’origine avant de confirmer ou de réimprimer. Le rejeu conserve la référence et ne crée ni commande Clover, ni ticket, ni confirmation DoorDash. L’intention automatique est enregistrée avec le reçu. Une erreur de transport ou une réponse HTTP 5xx laisse l’issue à vérifier. Les anciens reçus sans cette information gardent leur traitement habituel.

Les essais avec fournisseurs simulés couvrent une interruption avant l’impression et une réponse DoorDash reçue avant l’écriture du statut local. À l’heure de préparation, le passage d’impression Clover attend si la confirmation automatique reste en suspens. La preuve du ticket, de la tablette et du parcours réel en cuisine reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-29 — Identifiant de magasin déjà lié

Le formulaire vérifie l’identifiant exact dans chaque plateforme. Deux magasins peuvent partager une marque et une cuisine. Une liaison ne peut pas reprendre l’identifiant exact d’une autre liaison de la même plateforme. Le compte limité reçoit un refus sans le nom de l’autre cuisine ni l’identifiant de sa liaison. Un formulaire dont la liaison a été supprimée doit être rouvert avant l’enregistrement. La création ignore un identifiant réclamé entre la lecture et l’écriture. La modification compare la liaison relue et gère le conflit de la contrainte Postgres existante.

Le commit `e729e7b` sur `cab173a` passe 43 essais ciblés. L’assemblage `6ff2f4b` sur `d9a9d50` passe 2 954 essais, avec 15 ignorés, ainsi que TypeScript et ESLint sur les fichiers modifiés. Les essais utilisent la mémoire locale et une réponse PostgREST simulée. Le rapprochement des 74 fiches historiques exige les relevés marchands autorisés.

— signé Codex @ cloud · 2026-11-29

## 2026-11-28 — Couverture du relevé des commandes Uber manquées

Le rapport de synchronisation du compte distingue la reprise Uber désactivée, l’acheminement par Clover et le relevé direct. En direct, il indique le nombre de liaisons Uber enregistrées, les liaisons avec preuve locale que Food Hub gère les commandes et les lectures de `created-orders` réussies. Une liste vide compte comme lecture réussie. Un échec ultérieur sur une commande reste visible dans le résultat de reprise. Les comptes limités à des cuisines et les tablettes reçoivent leur rapport filtré. Les anciens rapports et les échecs inattendus peuvent être dépourvus de couverture.

Le passage de 19 h 35 avait récupéré zéro commande avec zéro liaison admissible parmi les sept enregistrées. La lecture dans les portails marchands reste à faire avec une session autorisée. [Rapport d’exploitation #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7248244093)

Essais simulés sur l’assemblage `d9a9d50`, qui contient `c927a15` (#246). La version de référence échoue sur 14 assertions de couverture. Le correctif passe 274 essais ciblés, TypeScript et ESLint ciblé. La branche reste locale pour revue.

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Reçus téléphoniques par alerte

Dans Alertes, un propriétaire sans restriction de cuisine peut ouvrir une alerte puis afficher ses reçus d’appel, même après leur sortie des 300 dernières entrées du journal général. La lecture utilise l’identifiant exact de l’alerte et affiche l’heure et la destination masquée. Le bouton de vérification lit le statut du reçu sélectionné auprès de Twilio, sans demander de nouvel appel. Le statut terminé laisse la réponse humaine à vérifier. Les essais locaux couvrent le masquage, les refus par rôle et par tablette, et le rapprochement du reçu avec un fournisseur simulé. Le résultat de l’appel réel de [#46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7247898649) attend la session propriétaire.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Preuve de réception des commandes importées de Clover

Quand la commande native est déjà enregistrée mais que l’écriture de son événement `via_clover` a été interrompue, la reprise de la page vérifie la référence Clover, l’horodatage et le marchand conservé dans le reçu ou dans l’identifiant de magasin Clover. Un reçu historique dont le marchand est inconnu reste à rapprocher. L’événement existe une seule fois, y compris après une réponse d’écriture perdue ou deux passages simultanés. La reprise conserve les événements historiques et la cuisine enregistrée. La preuve récupérée atteste la lecture du reçu Clover. La remise ou l’impression en cuisine reste à vérifier dans [#46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7246842493).

Le correctif utilise la clé de l’événement déjà présente en base. Il reprend les reçus dans la fenêtre d’import courante. Les pages déjà clôturées demandent un rapprochement distinct.

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Lecture des horaires et relève d’une tablette hors ligne

Quand la lecture des horaires échoue, Watchtower conserve l’incident de tablette hors ligne et ses réservations. Un signal récent de la même tablette dans la cuisine d’origine ou une désactivation explicite de la cuisine peut toujours fermer l’incident. Les horaires par défaut restent utilisables après une lecture réussie sans horaire configuré.

Le rejeu avec téléphonie simulée maintient le même incident et son reçu d’appel après rétablissement des horaires en plein service de nuit. Une lecture échouée pendant les heures par défaut ne crée pas d’incident pour une cuisine dont l’horaire est inconnu. Le résultat de l’appel marchand reste suivi dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Clôture automatique des commandes de cuisine

Le passage vérifie le statut, l’âge et la retenue à partir de la commande courante. L’écriture compare aussi les champs de planification et de retenue. Une annulation, une clôture manuelle ou une nouvelle retenue enregistrée pendant le passage conserve son effet. Seule la clôture enregistrée compte dans le rapport. Le passage relit ensuite la commande avant de transmettre la clôture à Clover.

Les essais en mémoire reproduisent quatre régressions sur la version servie et sur l’assemblage `39ccb77`. Les commandes anciennes gardent la fenêtre de clôture existante. Le contrôle de l’affichage et du ticket en cuisine reste suivi dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Liaison Uber pendant le relevé des commandes manquées

Le relevé automatique revérifie la liaison, la cuisine et la caisse après les lectures fournisseur et avant d’utiliser la commande. Un changement de routage empêche la création Clover ou la confirmation Uber encore à venir. Si Clover a déjà confirmé la création, le reçu reste lié à sa caisse d’origine et la commande passe à vérifier avant impression ou confirmation. Un passage ultérieur relit les magasins à partir de leur configuration courante. Les avis signés ordinaires et les annulations des commandes déjà reçues gardent leur parcours.

Les essais reproduisent le débranchement et le déplacement de cuisine sous OAuth et commandes simulés. Le relevé réel et la remise à la cuisine restent suivis dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Mise en pause pendant la réservation d’un palier Watchtower

Watchtower restitue une réservation dont la vérification finale constate que l’opérateur a mis en sourdine ou pris en charge l’incident avant toute demande téléphonique ou SMS. La prochaine détection admissible peut reprendre le même palier. La libération et la clôture comparent la réservation exacte, y compris après un retour incertain de la base. Les réservations anciennes restent lisibles et celles des demandes déjà parties conservent leurs reçus et leur déduplication.

Les essais revérifient la mise en sourdine d’une tablette et la prise en charge d’un relais avec fournisseurs simulés. La preuve physique reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Reprise d’une livraison confirmée avant la clôture de la commande

Un avis signé « livré » est acquitté après l’écriture de la livraison et la réconciliation de la commande. Une erreur laisse le reçu réessayable. Le rejeu, l’actualisation manuelle et le passage de livraison des deux derniers jours peuvent clôturer la commande ouverte qui porte toujours cette réservation. La même écriture enregistre le statut et un seul événement de clôture. Elle compare la révision de la commande, y compris lorsque la donnée antérieure n’en a pas, et conserve une annulation ou une réservation de remplacement. Un nouvel appel de livreur est bloqué si la réservation liée indique déjà la remise.

Aucune migration n’est nécessaire. Pour une commande de plus de deux jours ou quand le passage planifié est arrêté, l’actualisation manuelle relit le statut livré déjà conservé. Les essais utilisent des fournisseurs simulés. La preuve du parcours marchand reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Refus vocal et numéro commun dans le même passage

Un refus vocal définitif laisse un autre palier admissible essayer la destination normalisée dans le même passage. Le même palier essaie chaque destination une seule fois. Une réponse acceptée ou incertaine conserve la réservation pour l’incident et bloque les renvois de ce numéro. Les autres numéros et cuisines gardent leur traitement. La preuve de réponse réelle reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Reprise d’un reçu DoorDash enregistré avant la cuisine

Une première reprise peut retrouver la commande DoorDash directe avant le délai de 90 secondes qui protège l’envoi Clover déjà en cours. Elle conserve alors le reçu en attente jusqu’à l’échéance de ce délai. Le passage admissible reprend par le chemin de vérification Clover, qui recherche un reçu existant. L’annulation enregistrée avant l’interruption conserve la priorité. La protection s’applique au même magasin et les reçus sandbox suivent leur liste d’essai habituelle. Le contrôle de la fenêtre de réponse du fournisseur reste en vigueur.

Les tests utilisent des reçus signés et des fournisseurs simulés. La preuve du parcours depuis le portail marchand jusqu’à la cuisine reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Profil personnel pendant la réservation d’un appel Watchtower

Après la réservation du numéro d’un gérant ou du propriétaire, Watchtower relit son profil. Un changement de rôle, de périmètre, de consentement ou de numéro retient la demande et libère uniquement la réservation de ce passage. Les autres destinataires admissibles gardent leur propre traitement. Un numéro remplacé pendant la réservation attend un prochain palier admissible. Si le même numéro est conservé, la demande utilise la langue et le nom courants. Une lecture momentanément impossible peut rendre le palier gérant non commencé admissible au prochain passage.

Les essais utilisent un fournisseur simulé. La preuve du téléphone et de l’attribution par cuisine en production reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Avis Uber de disponibilité pendant une modification de liaison

Un avis signé de disponibilité enregistre le statut sous condition que la ligne lue soit toujours courante. Si une modification indépendante des métadonnées intervient, le traitement peut relire la ligne et essayer une fois en conservant la modification. Un débranchement, une nouvelle liaison ou une nouvelle disponibilité garde son état et le reçu indique que l’avis n’a pas été appliqué. Vérifier l’état courant dans Magasins si une nouvelle observation est nécessaire.

Les quatre nouveaux rejeux signés échouent sur la tête de #239 avant le correctif, puis passent avec le fournisseur simulé. La preuve de réception marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Avis d’activation Uber reçu pendant un débranchement

L’avis signé garde le débranchement enregistré jusqu’à une activation explicite plus récente. Une activation en attente réserve l’envoi facultatif pour cette liaison et cette demande. La liaison, l’autorisation et la réservation sont relues avant chaque envoi, y compris après un renouvellement OAuth. Une écriture conditionnelle conserve les changements indépendants. Si Uber accepte la demande ou si son résultat reste incertain, la réservation empêche un nouvel envoi automatique pour la même activation.

Les 56 essais ciblés utilisent un fournisseur simulé. Un nouvel avis signé peut fermer l’alerte d’un débranchement déclaré par Uber même si le statut de routage reste à confirmer. La réactivation automatique exige toujours une autorisation locale plus récente que le débranchement. Ils couvrent les avis simultanés, une réponse incertaine, un débranchement pendant la lecture ou la réponse, et un renouvellement après HTTP 401. Utiliser « Vérifier avec Uber » dans Magasins pour un avis arrivé avant l’enregistrement de l’activation ou une demande restée en revue. Les essais marchands restent suivis dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-28 — Contacts de soutien pendant la relève Watchtower

Watchtower relit les numéros de soutien des alertes d’écran et de tablette avant de commencer les envois SMS ou vocaux au soutien, après les envois aux autres rôles. Il vérifie chaque numéro auprès des réglages courants avant la demande au fournisseur. Si un contact est retiré, Watchtower libère sa réservation vocale avant envoi et poursuit la relève vers les contacts encore autorisés. Un appel déjà demandé garde son reçu et son attribution à la cuisine.

Les essais locaux utilisent un fournisseur simulé. La réception sur le numéro commun reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Destinations vocales entre deux passages de relève

Chaque demande vocale d’une alerte d’écran réserve son numéro normalisé dans le registre de l’incident. Une réponse acceptée ou incertaine conserve cette réservation quel que soit le palier. Si le numéro d’un responsable devient ensuite la destination du premier appel ou du soutien, Watchtower consulte la même réservation. Les contacts distincts et les incidents d’autres cuisines gardent leur propre relève. Seule la tâche propriétaire de la réservation peut la libérer après une interruption avant envoi ou un refus définitif. Le registre du premier appel continue de protéger les anciens incidents qui disposent d’une empreinte.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Libellés Clover dans les pages suivantes

Une page pleine de types de commande ou de moyens de paiement déclenche une lecture qui vérifie le dernier identifiant de la page précédente. Si cette borne a bougé, si un libellé manque ou si la lecture dépasse 15 secondes, l’import conserve les libellés déjà confirmés et reprend la page de commandes si un reçu dépend des données manquantes. Un identifiant sans libellé laisse la lecture des pages suivantes continuer. Les titres, notes et libellés utilisables permettent de traiter les autres reçus. Une liste vide reçue à la première page est complète.

Les 74 essais ciblés utilisent des réponses Clover simulées. Ils couvrent le libellé au-delà de 200 entrées, la borne déplacée, un libellé absent ou invalide, une réponse lente et le rejeu sans doublon. La pagination et le tri côté fournisseur restent à observer dans un bac à sable Clover autorisé. [PR #223](https://github.com/takatakca/foodhubca/pull/223) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Réouverture après une pause minutée

Le traitement planifié réserve un seul envoi dans `fh_kv` (`store-reopen:<id interne>`), puis relit la liaison, la pause et les protections avant d’appeler le fournisseur. Une nouvelle lecture qui rafraîchit seulement l’horodatage ne change pas la pause. Après une réponse confirmée, l’écriture conditionnelle conserve les modifications récentes. Les refus confirmés gardent les délais de 5, 15 puis 60 minutes. Une réponse perdue, un HTTP 5xx ou un arrêt du processus peut laisser l’issue inconnue. La réservation reste alors en place même après 90 secondes. Un seul avis est consigné et ses champs structurés restent dans la réservation. DoorDash reçoit une seule demande automatique lorsqu’une réponse est incertaine. Une réponse Skip en file reste à confirmer et ne change ni la pause ni le compteur des réouvertures terminées.

Pour lever une réservation à examiner, vérifier l’historique et l’état du magasin auprès du fournisseur d’origine, puis confirmer que le passage initial est terminé. Rapprocher cet état avec la pause enregistrée, au besoin avec l’action manuelle appropriée. Un responsable autorisé peut utiliser l’éditeur SQL Supabase déjà en usage. Lire `review.reason`, `review.providerAccepted` et `review.httpStatus` sans partager d’identifiants. Sous le contrôle habituel des opérations, la suppression doit cibler la clé exacte et comparer la valeur JSONB complète lue à la valeur courante, avec retour de la ligne supprimée, selon le contrat de `releaseKvIf`. Si l’issue demeure incertaine, que le passage pourrait être actif ou que la comparaison ne correspond pas, conserver la réservation. Une version antérieure ignore ces réservations durables. Lors d’un retour arrière autorisé, rapprocher les réservations en suspens avant de réactiver son traitement planifié.

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Version du dernier passage complet de Watchtower

Dans la composition sur `685ff31`, une lecture partielle du relais ou des heures d’ouverture laisse le dernier passage complet et son SHA intacts. Un passage complet suivant renseigne le SHA du processus qui l’a exécuté. Les décisions de fermeture et d’envoi déjà protégées par Watchtower s’appliquent à chaque passage.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Preuve de version et passages Watchtower sur la base de #220

La réconciliation locale de #187 conserve la double lecture du SHA et ajoute le SHA validé aux passages achevés de minuterie ou de cron. La santé anonyme reste limitée aux états des contrôles. Les sondes par réponse de #207 et les critères de publication suivis dans #181 restent des vérifications séparées. Les commandes et les appels marchands restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-26 — Preuve de version pendant une bascule

Le vérificateur HTTPS relit `/api/release` après ses sondes. Une révision différente au début ou à la fin invalide la preuve, y compris lorsque les endpoints intermédiaires répondent normalement.

Le diagnostic authentifié Watchtower associe aussi chaque passage terminé au SHA complet lorsque le processus dispose d’une identité de version valide. Les anciens relevés demeurent lisibles. Cette donnée facilite la vérification des passages lors du remplacement des processus.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-28 — Simulation de la relève dans la composition Watchtower

La composition sur `19bc2c6` conserve l’accès propriétaire au numéro commun, les sauvegardes atomiques des réglages et les protections de réservation des appels. La simulation par cuisine lit les destinations enregistrées sans les modifier. La réception sur un téléphone marchand reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Simulation de la relève par cuisine sur la base de #220

La réconciliation locale de #185 sur `cab173a` conserve la sélection d’une cuisine active, l’affichage masqué des destinations et le délai de zéro minute. Une lecture indisponible des réglages ou du catalogue est signalée. La simulation utilise les réglages enregistrés et ne crée aucun incident ni envoi. Les protections de réservation et de reprise de #184 et celles du numéro commun de #203 restent dans la file de publication. La réception physique et les essais autorisés restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-26 — Délai immédiat dans Réglages → Alertes

Le premier appel de relève et le texto aux gérants peuvent être planifiés à zéro minute après l’ouverture de l’alerte. Watchtower continue d’appliquer les seuils de détection, les règles d’escalade et les heures calmes. Chromium a vérifié en français sur mobile et en anglais sur ordinateur la sauvegarde de zéro, sa conservation après rechargement, la modification du numéro commun et la simulation sans appel. La réception réelle reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

La simulation peut utiliser une cuisine sélectionnée. Elle indique la destination masquée du premier appel pour la tablette hors ligne, l’écran indisponible et les commandes qui attendent. Watchtower privilégie le numéro commun enregistré, puis le téléphone de la cuisine. Les états de configuration sont affichés sans création d’incident et sans envoi. Si les réglages ou le catalogue sont indisponibles, la simulation signale l’erreur de lecture.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-28 — Réception Skip et retenue de cuisine dans le lot intégré

L’assemblage local garde la retenue et le motif sur la première écriture atomique Skip. Une annulation ou un repli signé conserve sa priorité. Le rejeu d’une commande Skip encore nouvelle applique aussi la retenue avant de vérifier son reçu Clover. Une réponse tardive reste liée à la commande. Après réactivation de la cuisine, l’action de reprise débloque le ticket et une seule transaction peut déclencher sa demande d’impression. Avant publication, vérifier le contrat RPC sur PostgreSQL isolé et respecter les conditions de mise en service de #192 et #229.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Débranchement pendant une activation Uber

Lorsque la réponse d’activation arrive après un débranchement, une autre activation enregistrée ou une déprogrammation du même magasin, Food Hub conserve l’état enregistré. La réponse et le journal distinguent l’acceptation de la demande Uber du routage encore à vérifier. La console FR/EN indique l’action à reprendre. Une lecture plus récente et un accusé positif de provisionnement continuent à être conservés. Une activation démarrée après un ancien débranchement reste possible. Le brouillon #222 suit la revue du propriétaire et les lectures marchandes autorisées dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 12 h Montréal

## 2026-11-28 — Preuve Uber rattachée au magasin vérifié

L’écran Liaisons rattache le résultat à l’identifiant Uber et à la ligne vérifiée. Si la ligne change de magasin, le résultat précédent disparaît avec son bouton d’activation. Un débranchement accepté garde le statut à confirmer pour le magasin Uber, même quand la liaison locale apparaît après la demande. Une vérification réussie de cette liaison peut rétablir le statut affiché.

L’activation renvoie et consigne le dernier état enregistré par l’écriture conditionnelle. Les essais fictifs couvrent les changements de liaison, l’apparition d’une liaison pendant un débranchement et la conservation d’un état des webhooks désactivé ou d’un autre gestionnaire enregistré pendant l’activation. La réception en cuisine reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 07:40 Montréal

## 2026-11-28 — Reprise et débranchement Uber sur le même candidat

La répétition réunit les avis paginés de #218 et le débranchement protégé de #220. La console garde le choix explicite de caisse et présente le statut du routage séparément de la réception. Elle exécute une opération Uber à la fois par vue, conserve le résultat par magasin et indique la vérification requise après un débranchement si la liaison a changé pendant la demande. Les 174 tests ciblés, TypeScript et ESLint ciblé passent. Rejouer la compilation, les parcours signés sur PostgreSQL et la console dans Chromium. La preuve marchande est suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-28 — Commandes directes liées à une cuisine désactivée

Une commande directe reste visible dans la file de traitement du propriétaire lorsque sa cuisine est désactivée dans le catalogue. Food Hub conserve le reçu et la cuisine d’origine. Les demandes à Clover, la confirmation vers la plateforme et les tickets de cuisine attendent. La file de traitement conserve la commande sans alarme de préparation, et un accusé venu du fournisseur garde son statut réel. Réactiver la cuisine, vérifier la commande dans le portail, puis utiliser « Envoyer à Clover » avant de confirmer. Une réponse Clover déjà confirmée pendant une désactivation est comptabilisée sur la caisse d’origine. La demande de rapprochement d’une réponse incertaine est conservée pour éviter une seconde commande.

Le catalogue conserve son repli habituel pour l’arrivée d’une nouvelle commande. La reprise d’une retenue demande une action explicite et une lecture réussie qui confirme la cuisine active. Publier la version de repli #230 avant cette version. Elle conserve les retenues écrites en cas de retour arrière. Une version antérieure à #230 risque de remettre une commande retenue en cuisine. Vérifier les retenues en cours et traiter leur destination avec le propriétaire avant un retour à une telle version. Voir [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Version de repli pour les retenues de cuisine

Cette version lit les retenues déjà enregistrées. Les commandes restent dans la file de traitement et à l’écart de la préparation, des tickets et des reprises Clover. Les états confirmés par le fournisseur, les annulations et les reçus Clover acquis gardent leur valeur. Une relance explicite de la commande retenue se fait avec la version qui peut reprendre la commande après vérification. L’arrivée des nouvelles commandes suit le parcours habituel jusqu’à la publication de cette version.
## 2026-11-28 — Diagnostic des retenues dans le contrôle de santé Clover

Le détail de santé du propriétaire et du cron distingue les retenues du catalogue des autres commandes ouvertes dont le reçu Clover reste à confirmer. Les compteurs décrivent les commandes examinées par le contrôle existant. Quand le contrôle Clover est en échec, la réponse HTTP 503 et le seuil de publication demeurent inchangés. Vérifier la commande dans le portail et la cuisine avant une relance explicite sur la version qui permet la reprise. [Checklist marchande](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28
## 2026-11-28 — Arrêt de l’escalade pendant un envoi Watchtower

Pour les écrans en attente ou hors ligne et les tablettes hors ligne, Watchtower relit l’activation, la règle et les heures calmes avant les réservations de paliers suivants et avant chaque envoi. Si le réglage change ou devient illisible, un palier non commencé redevient admissible à un prochain passage. Un appel déjà demandé garde son reçu et sa cuisine. Les envois restants attendent et le palier déjà commencé garde sa réservation pour éviter un doublon. Les essais utilisent un fournisseur simulé. La réception réelle est suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 13 h Montréal

## 2026-11-28 — Destination du premier appel Watchtower

Watchtower relit le réglage du premier appel d’écran après la réservation, puis vérifie l’incident et l’appareil avant d’appeler. Un changement du numéro ou de la règle retient le premier appel et libère les réservations avant envoi. Un nouveau passage peut reprendre l’incident avec le numéro valide. La cuisine garde son attribution et un appel déjà demandé garde son reçu. Le lot inclut la fusion #220. Les essais utilisent un fournisseur simulé. La preuve de réception au numéro commun reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 12 h 30 Montréal

## 2026-11-28 — Horaires de surveillance avant la relève Watchtower

Avant une demande téléphonique ou SMS pour un appareil, Watchtower relit les horaires, les marques reliées et la cuisine, puis évalue l’ouverture à l’heure de l’envoi. Si la cuisine ferme ou si les horaires deviennent indisponibles entre deux envois, la demande déjà acceptée conserve son reçu et sa réservation. Un palier dont l’envoi est suspendu peut reprendre au prochain passage admissible.

Quand la lecture des horaires échoue pendant la détection, les alertes d’écran relais restent ouvertes et le passage est signalé comme partiel. Une cuisine explicitement désactivée ferme encore ses alertes. Une lecture réussie sans configuration utilise les heures implicites de 10 h à 23 h. Les libellés existants de fermeture des alertes de tablette restent associés à leurs preuves.

Les cinq nouveaux scénarios échouent sur la tête initiale de #217 et réussissent avec le correctif. Les 164 essais ciblés, TypeScript et ESLint passent localement. Les appels et SMS sont simulés. La vérification de l’arbre compilé, la revue propriétaire et la preuve marchande restent suivies dans [#217](https://github.com/takatakca/foodhubca/pull/217) et [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 08:38 Montréal

## 2026-11-28 — Résultats SMS conservés dans les alertes Watchtower

Après une modification concurrente de l’alerte, Watchtower ajoute les résultats SMS du gérant, du soutien et du propriétaire au même incident avec la vérification d’identité déjà utilisée pour les appels. L’état plus récent de l’alerte, la cuisine et les réservations d’envoi sont conservés. Le numéro apparaît masqué et la référence du fournisseur reste dans le journal des messages.

Trois scénarios simulés reproduisent une prise en charge, une fermeture et une note d’opérateur pendant une demande SMS. Ils vérifient la présence du résultat et l’absence d’un deuxième envoi au passage suivant. La réception marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 06:26 Montréal

## 2026-11-28 — Cuisines actives, relais partiel et relève Watchtower

L’assemblage de [#217](https://github.com/takatakca/foodhubca/pull/217) réunit `809d84b` et l’essai `1e00c43` de [#193](https://github.com/takatakca/foodhubca/pull/193). Une lecture partielle du relais garde les alarmes d’écran ouvertes et laisse poursuivre la surveillance des tablettes, sans enregistrer un passage complet. Avant chaque demande téléphonique ou SMS d’une alarme d’appareil, le moteur revérifie la cuisine et le jumelage. Une réservation d’envoi qui n’a pas commencé peut être reprise. Un envoi déjà tenté garde sa réservation et son reçu dans l’incident de sa cuisine. Un ancien numéro invalide ne consomme pas le deuxième palier si la lecture du contact suivant échoue temporairement.

La surveillance arrêtée pour une cuisine désactivée se distingue du retour attesté par un signal de la bonne tablette, de la fin d’horaire et de la réaffectation. Les 148 tests ciblés couvrent ces motifs, le relais illisible, la relance d’un palier, le numéro commun et les préférences personnelles relues avant chaque appel. Les appels et messages de ces scénarios sont simulés. La preuve sur PostgreSQL isolé, la revue propriétaire et la preuve marchande restent suivies dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 06:07 Montréal

## 2026-11-28 — Composition de la preuve tablette et de la relève Watchtower

La composition locale réunit les révisions `a182e65` de [#217](https://github.com/takatakca/foodhubca/pull/217) et `d875cc4` de [#221](https://github.com/takatakca/foodhubca/pull/221). La mise à jour conditionnelle enregistre ensemble l’heure du signal signé et sa cuisine. Après une réaffectation ou une révocation concurrente, le signal en attente conserve son rejet et la provenance du dernier signal accepté reste disponible à Watchtower. Le prochain signal autorisé porte la cuisine actuelle. L’interface distingue le retour confirmé de la fin des heures de surveillance, de la fermeture sans retour confirmé et de la réaffectation. Les anciennes fermetures Watchtower avec le motif existant de réaffectation affichent le même libellé.

Les 186 essais ciblés sur données fictives, TypeScript et le contrôle ESLint des fichiers TypeScript concernés passent localement. Le scénario de réaffectation vérifie la fermeture de l’incident de l’ancienne cuisine, la création d’un nouvel incident dans la cuisine de destination et la conservation de la provenance du signal signé. Les réponses de gestion et de signal écartent cette provenance interne. Le contrôle complet et les essais compilés sur PostgreSQL portent sur le commit de composition. La revue et la publication sont réservées au propriétaire. [Preuves marchandes #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28 04:15 Montréal

## 2026-11-28 — Fermeture des alertes de tablette

Une alerte native fermée automatiquement indique la fin des heures de surveillance, la réception d’un nouveau signal de la même tablette dans sa cuisine ou une fermeture avec retour à confirmer. La preuve de retour associe un signal signé à la cuisine enregistrée lors du signal et vérifie sa fraîcheur à la lecture des appareils. Les horaires de décision, les paliers d’appel et les conditions de fermeture restent ceux du moteur en place.

Les essais isolés couvrent la fermeture à 03 h après un horaire de nuit, un signal signé plus récent et une lecture indisponible des horaires. Les trois cas conservent les preuves attendues avec zéro requête d’appel. À l’assemblage, conserver les mises à jour conditionnelles d’incident de #217 et le filtre des cuisines actives de #193.

— signé Codex @ cloud · 2026-11-28
## 2026-11-28 — Composition locale des appels de relève Watchtower

La composition locale garde la réservation par palier et les reçus liés à leur incident. Avant un appel personnel déjà prévu, Watchtower relit le profil, sa cuisine, son état de garde et sa préférence d’appel. Un propriétaire qui choisit les appels seuls reste admissible. Au palier propriétaire, un échec de lecture laisse continuer les autres destinataires admissibles et la relève configurée après le SMS déjà envoyé.

Les 93 essais ciblés incluent un profil signé qui passe hors garde pendant l’appel du gérant. L’autre propriétaire qui a choisi les appels seuls reçoit l’appel simulé, avec un reçu lié à l’incident. La réception sur le téléphone est suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Appel personnel du propriétaire après le SMS

Au dernier palier Watchtower, le compte est relu entre le SMS et l’appel personnel. La vérification porte sur l’identité, le rôle, la cuisine, l’état de garde et la préférence d’appel. Si la lecture échoue, l’appel est suspendu pour ce destinataire. Le reçu du SMS est conservé et la relève configurée continue.

Deux essais simulés couvrent la désactivation des appels depuis un profil signé pendant le SMS et une lecture temporairement indisponible avec un numéro de soutien configuré. La réception marchande reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Préférences avant l’appel de relève Watchtower

Le deuxième palier relit le compte de chaque destinataire juste avant l’appel. Il vérifie l’identité, le rôle, la cuisine, l’état de garde et la préférence d’appel. Si la lecture échoue avant le premier envoi du palier, le prochain passage retente le palier. Après un envoi, Watchtower conserve son résultat et passe au palier suivant sans rejouer cet appel.

Les scénarios simulés couvrent deux changements de préférence depuis un profil signé pendant un appel déjà en cours, ainsi qu’une lecture indisponible avant le premier envoi et après un appel accepté. La vérification marchande sur le téléphone reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Numéro commun relu avant un nouvel appel d’écran

Le passage Watchtower relit les réglages avant de réserver le premier appel d’un écran admissible. Une sauvegarde autorisée pendant un appel déjà lancé s’applique au prochain incident. Le reçu du premier appel et le rattachement de chaque alerte à sa cuisine sont conservés. Si les réglages ne peuvent pas être relus, le passage laisse cette alerte sans réservation et pourra la reprendre au prochain passage.

Les tests de relais signés reproduisent la sauvegarde entre deux réponses d’appel simulées et un échec de lecture. La réception sur le téléphone marchand reste à vérifier dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Préparation de #188 sur la tête de #184

Le rapprochement local part de `d46b3d3` après l’intégration de #183 et #194. Les préférences de relève, les reçus du fournisseur et les protections du relais et des tablettes de #190 sont conservés. Le rejeu PostgreSQL vérifie la caisse Clover et les appels concurrents. Suivre la publication exacte de #184 avant la reprise de #188. La réception sur le téléphone marchand reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Préparation de #184 après la fusion de #183

Le rapprochement sur `8c2f858` conserve les protections Watchtower, la checklist de mise en service et le rejeu PostgreSQL. Le scénario de reprise vérifie aussi que la caisse Clover confirmée reste enregistrée avec la commande récupérée. La preuve sur le téléphone marchand reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28

## 2026-11-27 — Lecture indisponible des réglages de relève

Quand la lecture des réglages d’alerte renvoie HTTP 503, la page Mise en service garde les autres contrôles visibles et laisse la vérification des alertes à faire. La ligne des téléphones indique les coordonnées configurées dans le catalogue. Les essais de chargement couvrent les deux langues, la réponse normale et les autres erreurs.

— signé : Codex @ cloud · 2026-11-27

## 2026-11-27 — Préparation de #184 après la publication de #204

Le SHA public `04dcc86` était stable et les sept contrôles de santé répondaient correctement. Les deux passages automatiques Watchtower de 23:03:58 et 23:04:58 UTC ont été observés dans la base Food Hub. Le rapprochement local conserve le diagnostic d’impression Clover publié et le rejeu des paliers de relève ajouté par #186 à la branche de #184. La vérification sur un téléphone marchand reste dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-27
## 2026-11-28 — Preuve des liaisons Clover dans la mise en service

La checklist distingue une lecture réussie même si le périmètre est vide, une lecture indisponible et l’injection désactivée. Un accès local connu reste vérifiable quand il suffit pour les caisses du périmètre. Une liaison qui dépend de l’accès OAuth reste à vérifier si la lecture échoue. Les accès OAuth expirés restent en attente si les clés nécessaires au rafraîchissement sont absentes. Le contrôle des étiquettes demande un essai autorisé pour vérifier le ticket physique dans [#46](https://github.com/takatakca/foodhubca/issues/46).

Si la lecture des étiquettes Clover échoue ou ne renvoie aucun rapport pour un marchand connu, la ligne reste « À faire » et compte dans la progression. En l’absence de marchand connu et de rapport, cette étape est omise. La ligne indique la couverture du rapport sélectionné. La réception du ticket reste à observer sur son imprimante lors d’un essai autorisé.

— signé Codex @ cloud · 2026-11-28 09:40 Montréal

## 2026-11-28 — Reprise des webhooks arrivés à échéance

Après un arrêt, la reprise choisit les reçus interrompus et les relances arrivées à échéance, par ordre de réception. Les reçus qui attendent une vérification manuelle, une échéance future ou dont la date est invalide ne prennent plus de place dans ce lot. Sur le SHA de production `7764c7e`, un essai local avec 500 reçus plus récents renvoyait zéro reprise. Après la correction, le même essai reprend les deux plus anciens reçus admissibles, puis le suivant au passage suivant. Les 124 essais ciblés incluent une vérification simulée des requêtes PostgREST, des délais de réponse des plateformes et des protections de reprise.

La validation sur PostgreSQL, la CI et la preuve de livraison de commandes réelles restent à vérifier. [Suivi de la branche](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7240026418) · [Preuves marchandes](https://github.com/takatakca/foodhubca/issues/46)
## 2026-11-28 — Réponses de commande DoorDash en bac à sable

Food Hub revérifie le mode bac à sable, la liste des magasins d’essai, les protections et les liaisons DoorDash avant chaque confirmation, refus, marquage comme prête ou annulation d’essai. Un rejeu après la bascule en production conserve le reçu d’essai dans son registre. Une lecture des liaisons indisponible bloque la réponse à DoorDash. Les anciens reçus restent utilisables lorsque leur identifiant de magasin satisfait les contrôles actuels.

À la réception, si un identifiant figure dans la liste d’essai pendant une panne de lecture des liaisons, Food Hub garde le reçu en boîte de réception sans le marquer comme essai. La reprise attend une liaison vérifiable et applique le délai de réponse habituel d’une commande potentiellement réelle. Une preuve directe de bac à sable reste reconnue pendant la panne.

Sur la base `7764c7e`, 14 contrôles échouent avec les nouvelles assertions et les réponses des fournisseurs simulées. Le correctif passe 149 tests ciblés, dont les réponses de commande courantes et les reprises après un changement de configuration. La preuve marchande reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-28 — Réconciliation du signal de lecture Android sur le serveur actuel

La PR #226 reprend les commits de #219 et le serveur `cab173a`. Le signal de lecture reste associé à la cuisine et à l’inscription de la tablette. Les protections de la liaison Uber de #220 et les règles des réservations d’impression de #219 sont conservées.

Les 65 tests ciblés couvrent la lecture et la réservation des tickets, le signal Android et la liaison Uber concurrente. Le parcours compilé, la CI de la tête exacte et le paquet Android restent à vérifier après cette réconciliation. Suivre l’ordre de mise en service de #219 et observer le ticket et la sonnerie dans un essai autorisé. [PR #219](https://github.com/takatakca/foodhubca/pull/219) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Signal du service Android de la file d’impression

Le signalement de lecture de la file d’impression utilise le cookie signé de la tablette et la cuisine de son inscription actuelle. Il reste séparé du signal d’écran, du son, de la visibilité et des décisions de relève. Réglages → Tablettes affiche l’heure du signalement associé à la cuisine actuelle et laisse l’état d’écran lisible si ce relevé est indisponible. Après un déplacement, un signalement tardif de l’ancienne cuisine est écarté de l’affichage.

Les essais ciblés couvrent l’accès, le déplacement, les dates invalides, les réessais et les pannes de stockage. Android signale une consultation réussie depuis un fil d’exécution distinct. Le cookie utilisé pour consulter la file doit correspondre à l’inscription courante. L’envoi est limité à une tentative par minute et tolère un ancien serveur. Les 32 tests JVM passent. Le parcours compilé et la CI se vérifient sur la branche de revue, après la PR #219. L’impression physique et la réception du numéro commun restent au contrôle marchand. [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28 10:08 Montréal

## 2026-11-28 — Historique des réservations d’impression de tablette

La réconciliation sur `cab173a` préserve les réservations Android et la protection de la liaison Uber de #220. Vérifier le SHA exact du serveur après la revue du propriétaire et avant la distribution du nouvel APK. La revue de #226 suit celle de #219.

Une commande de plateforme retenue après la réservation du ticket reste en attente au dernier contrôle Android avant l’impression. Le reçu de réservation reste associé à la même tablette et permet de reprendre après levée de la retenue. Si la commande est annulée, son annulation reste prioritaire.

La réservation d’un ticket de commande ou d’annulation enregistre un événement de réservation. L’historique de la commande présente aussi les anciens événements de tablette comme des réservations, en français et en anglais. Les lignes historiques en base restent intactes. Un événement d’impression Clover indique l’envoi de la demande à Clover. La sortie papier est vérifiée sur place. Les réponses de reprise de la tablette gardent leur forme.

Les trois régressions échouaient sur la tête précédente de #219. Les 58 tests ciblés passent après la correction, y compris la portée de la cuisine et la déduplication des réessais. Le parcours compilé, la CI du SHA exact et l’observation de la sortie papier restent à vérifier. [PR #219](https://github.com/takatakca/foodhubca/pull/219) · [Checklist marchande #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Reprise des tickets au retour dans une cuisine

La tablette conserve les identifiants exacts des tickets traités dans les quinze dernières minutes du serveur. Elle les relit après confirmation de la cuisine par le serveur pour la même adresse et la même installation. Une nouvelle cuisine reprend sa propre file et un autre serveur efface cet historique récent. Le curseur actif et les tickets en attente gardent leur fonctionnement.

L’essai JVM couvre 550 reçus hors du chevauchement du curseur, le changement de cuisine, le redémarrage et le retour. Après la correction, seul le ticket dont la réponse de réclamation a été perdue est repris. Les 27 essais JVM réussissent. Le paquet signé du SHA exact et l’impression sur une tablette autorisée restent à vérifier. [PR #219](https://github.com/takatakca/foodhubca/pull/219) · [Checklist marchande #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Jumelage des réclamations d’impression de tablette

La réclamation d’un ticket applique la même vérification de jumelage que la lecture de son état avant impression. Une tablette rattachée à une autre cuisine, ou un jumelage qui diffère de celui de la session NIP, reçoit un 403 avant toute écriture du reçu, de la marque de cuisine ou de l’événement d’impression. Une session du personnel seule ou un jumelage concordant permet toujours de réclamer le ticket et d’en relire l’état.

Les deux cas de jumelage discordant renvoyaient 200 avant la correction. Les 25 essais locaux ciblés réussissent après la correction. La CI du SHA exact et l’impression sur une tablette autorisée restent à vérifier. [PR #219](https://github.com/takatakca/foodhubca/pull/219) · [Checklist marchande #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Reprise des lots de tickets sur la tablette Android

La tablette conserve les reçus du chevauchement au-delà de 500 tickets et recharge le curseur de la même cuisine après un redémarrage. Un ticket en attente exige une réponse de la cuisine active. Avant d’envoyer les octets d’un ticket de commande, la tablette vérifie auprès du serveur l’état courant de sa réclamation. Cette lecture voit les annulations reçues après la borne du lot. Un résultat incertain laisse le ticket en attente. Le nouveau paquet requiert ce serveur pour imprimer les tickets de commande.

Les lectures paginées reprennent après la dernière date et le dernier identifiant lus. Une ligne terminée ou retirée du premier lot ne masque plus la commande suivante. Chaque page prolonge la validité de son jeton, tout en conservant la fenêtre de départ. Les essais comprennent une reprise au-delà de quinze minutes et deux lectures PostgreSQL avec retrait d’une ligne du premier lot.

La tablette relit sa configuration entre les tickets et après une réponse de réclamation. Un ticket confirmé pendant un changement de cuisine reste en attente dans sa cuisine d’origine. Avant d’imprimer, la tablette vérifie ce rattachement et capture la destination d’impression. Les anciens tickets en attente sans liaison utilisent la configuration de démarrage du processus.

Une reprise conserve tous les tickets déjà traités dans sa fenêtre active, y compris au-delà des 500 entrées de l’historique normal. La première page peut corriger une date de reprise sortie de la fenêtre serveur. Les lectures paginées appliquent le filtre de cuisine avant de lire les lots en base, ce qui évite qu’un grand volume masque des commandes admissibles. Les parcours d’impression physique restent à confirmer sur un appareil autorisé.

Après une coupure, le flux peut contenir plus de 50 tickets. L’application parcourt chaque lot à partir d’une borne fixe et avance sa date de reprise après le dernier lot traité. Après un redémarrage en cours de traitement, elle reprend la fenêtre enregistrée et conserve les protections existantes contre les doublons. Chaque lot vérifie le périmètre de cuisine et de tablette.

Les essais locaux couvrent 51 commandes à la même heure, la séparation des cuisines, un jeton invalide et la reprise du curseur. Les règles de la tablette passent les tests Kotlin sur la JVM. Publier le serveur d’abord et confirmer son SHA exact avec `/api/release` avant de distribuer le nouveau paquet Android. Si l’ancien serveur renvoie un lot de 50 sans signaler la pagination, la tablette conserve sa date de reprise. La confirmation sur l’appareil exige le paquet Android mis à jour et un essai autorisé avec l’imprimante. [Checklist marchande #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28
## 2026-11-28 — Périmètre du compte pour l’intégration Skip

La lecture des dossiers d’intégration et les demandes de démarrage, de configuration et de mise en service Skip exigent la permission existante de liaison et un accès à toutes les cuisines hors d’une session tablette. Une session d’intégration JET peut arriver sans association de cuisine vérifiable. Les autres opérations Skip conservent leurs autorisations. Les tests utilisent des sessions Food Hub signées et un partenaire JET simulé. La réception réelle reste à vérifier dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28 13:30 Montréal
## 2026-11-28 — Réconciliation du compteur des liaisons et des fiches historiques

La branche de #209 incorpore `cab173a` et conserve les protections Uber de #220. Le résumé classe les liaisons enregistrées et les fiches de captures dans la vue sélectionnée en français et en anglais. Le compte des lignes de navigation et le périmètre par cuisine, marque et plateforme gardent leur contrat. Les identifiants marchands et la confirmation d’une liaison active exigent les contrôles autorisés des portails.

Les 59 tests ciblés couvrent le compteur, la portée et le filtrage des vues. Refaire l’essai Chromium signé et la CI sur la tête exacte avant revue propriétaire. [PR #209](https://github.com/takatakca/foodhubca/pull/209) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-27 — Provenance du compteur de la console

Le compteur de l’espace de travail et le résumé de sélection distinguent les liaisons enregistrées des fiches de captures historiques de la vue courante. Les fiches existantes sans provenance conservent le libellé habituel dans une vue sans source connue. Les 52 essais ciblés, TypeScript, ESLint et les 2 303 tests de la suite passent. Quinze tests restent ignorés. La compilation et la revue de la branche restent à faire.

— signé Codex @ cloud · 2026-11-27

## 2026-11-28 — Insertion complète d’une commande native Clover

La réconciliation sur `cab173a` conserve l’insertion complète des commandes et la protection du débranchement Uber de #220. La validation du tri secondaire et des pages Clover reste à faire dans un bac à sable autorisé.

Si certains reçus dépendent de types de commande ou de moyens de paiement Clover temporairement illisibles, l’import termine les reçus identifiables sur la page et conserve cette page pour la reprise. La progression des pages précédentes reste enregistrée et le rapport de synchronisation signale l’erreur. Une liste de libellés vide lue avec succès permet de poursuivre l’import.

L’import enregistre le statut, l’identifiant de commande Clover et la chronologie dans la même insertion. Une réponse perdue après l’écriture laisse donc une commande complète. Le rejeu retrouve cette commande sans doublon. La régression interrompt une insertion simulée et vérifie les états accepté et terminé après rejeu.

Une ancienne ligne marquée nouvelle sans référence Clover exige une vérification de provenance et un contrôle atomique de son état avant toute correction. Le rejeu PostgreSQL du candidat et la validation du tri dans un bac à sable Clover autorisé restent rattachés à la PR et à la preuve marchande. [PR #223](https://github.com/takatakca/foodhubca/pull/223) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28 07:34 Montréal

## 2026-11-28 — Reprise des pages de commandes natives Clover

L’import conserve sa fenêtre de création et reprend après sa limite de dix pages. La borne d’import n’avance qu’après une réponse complète. La reprise teste un horodatage partagé sur plus de 1 000 commandes, une suppression avant le prochain lot, deux lectures qui se chevauchent et les réponses Clover malformées ou en erreur. La fenêtre de 24 heures s’applique à la première lecture. Un curseur existant hors des 90 jours documentés est conservé pour rapprochement.

Les 68 tests locaux utilisent des réponses simulées. Clover documente les bornes de création et le tri à plusieurs champs. Confirmer le tri secondaire et la pagination dans un bac à sable autorisé, puis vérifier la CI du SHA exact et les critères de #46 avant revue et publication par le propriétaire. Conserver la revue distincte de #189 et #208. [Référence Orders v3](https://docs.clover.com/dev/reference/ordergetorders) [Pagination](https://docs.clover.com/dev/docs/orders-faqs) [Tri](https://docs.clover.com/dev/docs/sorting-collections)
## 2026-11-28 — Réconciliation de l’attribution des reçus Clover natifs

La branche de #208 incorpore `cab173a` avec les protections Uber de #220. Une commande Clover dont le code affiché coïncide reste distincte si le premier reçu confirme une autre caisse et une autre cuisine, et que la destination est liée explicitement. Le contrôle des identifiants POS, des titres complets des commandes saisies et des magasins protégés est préservé.

Les 78 tests ciblés couvrent le reçu, la déduplication, l’import et les ventes Clover, ainsi que la protection de liaison de #220. Refaire la CI et les rejeux sur la tête exacte. Revoir la coexistence avec le rattachement OAuth de #189 et la reprise paginée de #223 avant revue propriétaire. [PR #208](https://github.com/takatakca/foodhubca/pull/208) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Références identiques dans deux cuisines Clover

Quand deux commandes distinctes portent le même code affiché, un reçu Food Hub confirmé dans une autre cuisine et sur une autre caisse permet l’import de la commande native vers la destination explicitement liée. La caisse du reçu provient du correctif #183. Une caisse inconnue, commune ou ambiguë garde le contrôle de doublon existant. Les références Clover déjà connues et les titres complets des commandes saisies à l’écran restent protégés. L’essai utilise l’entrée normale de commande et une réponse Clover simulée, puis un rafraîchissement du statut du commerce avant l’import de l’autre cuisine.

— signé : Codex @ cloud · 2026-11-28
## 2026-11-28 — Périmètre magasin des avis Dasher DoorDash

La réconciliation sur `cab173a` préserve les rapprochements DoorDash et les contrôles de liaison Uber de #220. Confirmer la CI du SHA exact. La sauvegarde et l’installation de l’index sur la cible suivent la procédure du propriétaire.

## 2026-11-28 — Index de rapprochement historique DoorDash

La recherche du [#195](https://github.com/takatakca/foodhubca/pull/195) utilise l’index non unique `fh_orders_channel_pos_store_idx` sur `(channel, pos_order_id, channel_store_id)` pour les références Clover, avec ou sans magasin transmis. La recherche continue de couvrir tout l’historique et de détecter les doublons.

Pour une base existante en service, le propriétaire installe l’index avant la publication après la sauvegarde prévue au protocole de déploiement. Utiliser `psql -X -v ON_ERROR_STOP=1 -f supabase/upgrade_fh_orders_pos_reference_idx.sql` avec la connexion approuvée en mode direct ou session et l’autovalidation activée. Le fichier crée l’index en mode concurrent, puis vérifie sa définition et sa validité dans une instruction séparée. Si un index invalide ou différent porte déjà ce nom, examiner le catalogue et reprendre la mise à niveau après avoir corrigé l’index. Pour une nouvelle base, `supabase/INSTALL_ALL.sql` inclut l’index.

Sur PostgreSQL 17 local, l’installation neuve et la mise à niveau répétée de la version précédente produisent le même index et préservent les lignes fictives, dont les références partagées. Le contrôle échoue sur un index incorrect ou invalide. La vérification de la base cible et l’essai marchand restent suivis dans la [checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-28 07:34 Montréal

Le rapprochement par référence client vérifie le magasin transmis dans `delivery.location_id` et tient compte du format plat et des références marchandes présentes. Les références de magasin contradictoires ou les commandes qui restent ambiguës sont conservées pour vérification. Les magasins protégés restent exclus du rapprochement par référence client, y compris lorsque la liaison porte un identifiant de plateforme protégé. L’identifiant de commande DoorDash explicite garde sa priorité. [Documentation DoorDash](https://developer.doordash.com/en-US/docs/marketplace/how_to/dasher_status_webhooks/)

Sur deux cuisines fictives qui partagent une référence Clover, deux avis signés ont produit un seul règlement Clover simulé pour la cuisine désignée. Les avis dont le magasin diffère de celui de la commande n’ont déclenché aucune écriture de commande ni requête fournisseur. Les 63 tests ciblés, TypeScript et ESLint passent. La CI du SHA exact, la revue et la publication par le propriétaire précèdent l’essai marchand. [PR #195](https://github.com/takatakca/foodhubca/pull/195) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28 06:10 Montréal

## 2026-11-26 — Anciennes références DoorDash partagées par plusieurs caisses

Quand une notification DoorDash donne seulement une référence client, Food Hub exige un rapprochement unique avec une commande DoorDash reçue en direct. Une référence Clover partagée par plusieurs commandes est conservée dans les avis à vérifier sans modifier les commandes. L’identifiant marchand fourni peut établir la liaison exacte. Un identifiant de commande DoorDash explicite conserve sa priorité.

Les essais signés couvrent l’annulation, l’état du livreur, la mise en préparation et les références qui se chevauchent entre cuisines. Les preuves de livraison réelle restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26


## 2026-11-28 — Reprise des refus relayés sur la version publiée

La réconciliation de #192 sur `cab173a` conserve le refus signé avant l’accusé, le registre Skip et les contrôles de la liaison Uber pendant le débranchement. Les scripts SQL existants du lot #192 gardent leurs opérations et droits. Avant publication, rejouer les avis signés et les contrôles Skip sur PostgreSQL local, puis confirmer la sauvegarde et le contrat PostgREST de la cible selon les conditions de la revue propriétaire. Les essais utilisent des fournisseurs simulés.

— signé : Codex @ cloud · 2026-11-28
## 2026-11-28 — Historique d’alertes sur le main servi

La réconciliation de #206 sur `cab173a` conserve le périmètre par incident et cuisine, y compris les sessions de tablette, le refus API non stockable et la protection des liaisons Uber pendant un débranchement. Rejouer les essais locaux et vérifier la CI avant la revue du propriétaire.

— signé Codex @ cloud · 2026-11-28
## 2026-11-28 — Réconciliation de l’accueil Clover par marchand et par cuisine

La branche de #196 incorpore `cab173a` et conserve les protections des liaisons Uber de #220. L’accueil signé filtre les liaisons, menus et tablettes selon le marchand et les cuisines du compte. Une caisse sans liaison renvoie vers Restaurants → Liaisons. Une cuisine explicitement désactivée renvoie vers Entreprise.

Les 100 tests ciblés couvrent l’accueil, l’accès Clover, les périmètres et les changements concurrents de liaison. Vérifier le parcours signé et les contrôles GitHub sur la tête exacte avant revue propriétaire. La réception en cuisine se vérifie avec un marchand et un périmètre d’essai autorisés. [PR #196](https://github.com/takatakca/foodhubca/pull/196) · [Checklist #46](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-28

## 2026-11-27 — Cuisine désactivée dans le parcours Clover

Le parcours par marchand ou par cuisine exclut ses liaisons et tablettes lorsque la cuisine est explicitement désactivée. Les réglages Entreprise permettent de vérifier son état. Le parcours utilise les liaisons héritées déjà attribuées si la lecture du catalogue confirme qu’aucune désactivation ne s’y applique. Si la lecture du catalogue échoue, le parcours signale que la vérification de la cuisine est temporairement indisponible. Le propriétaire sans restriction garde son bilan global.

— signé : Codex @ cloud · 2026-11-27

## 2026-11-26 — Vérification de mise en route par marchand Clover

L’accueil Clover évalue les liaisons de la caisse du marchand dans les cuisines autorisées. Il annonce une caisse par défaut quand celle-ci fournit la liaison, puis vérifie les tablettes et le NIP dans le même périmètre. Une caisse sans liaison renvoie vers Restaurants → Liaisons. L’accueil de la console applique les cuisines du compte et le propriétaire sans restriction garde son bilan global.

Les essais simulés couvrent une caisse inconnue, les cuisines d’un gestionnaire, une liaison explicite, une caisse par défaut et la perte d’un défaut devenu ambigu. Les preuves sur les comptes marchands sont suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).


## 2026-11-28 — Routage de la saisie sur la version publiée

La réconciliation de #182 sur `cab173a` conserve les vérifications de la destination avant la saisie et le règlement sur la caisse confirmée. La protection de la liaison Uber pendant le débranchement reste en place. Le prochain rejeu compilé utilise des fournisseurs simulés avant la revue propriétaire.

— signé : Codex @ cloud · 2026-11-28
## 2026-11-28 — Réponses tardives de synchronisation des plateformes

La synchronisation Uber et DoorDash conserve les liaisons et les états enregistrés pendant un relevé chez le fournisseur. Un relevé devenu périmé est signalé sans événement de changement de statut. Les métadonnées indépendantes sont fusionnées avec le résultat si la liaison et le statut concordent toujours. Une écriture conditionnelle vérifie aussi la disponibilité quand deux changements portent le même horodatage. Le relevé DoorDash relit le verrou avant toute requête. Pour les sessions limitées, le rapport cache les lignes dont la liaison a changé ainsi que les totaux et erreurs du compte. Les essais marchands autorisés restent suivis dans [#46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-28 — Autorisation du relevé de statut Uber

Le GET planifié utilise le jeton existant de lecture des magasins, avec la portée `eats.store`. Une configuration qui exclut cette portée écarte la requête. Un refus OAuth explicite termine les lectures Uber restantes du passage et laisse la reprise au passage suivant. Les jetons, demandes et droits utilisés pour les commandes, l’activation et les changements de statut suivent leurs parcours existants. La vérification marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Liaison modifiée pendant un débranchement Uber

Lorsque Uber accepte le débranchement, Food Hub vérifie la liaison et l’état Uber enregistré avant de mettre à jour le magasin. Une nouvelle liaison ou une confirmation plus récente reste intacte, même si le magasin n’était pas lié au départ. L’écran garde le gestionnaire inconnu jusqu’à une nouvelle vérification Uber. L’activation, la vérification et le débranchement se font une action à la fois. Le résultat d’un magasin reste affiché quand une autre liaison change. Les autres données enregistrées en parallèle restent présentes. Le groupe de magasins du compte Uber et l’interrupteur des écritures restent nécessaires. Un compte limité à des cuisines doit avoir une liaison autorisée avant toute demande. Les essais utilisent des sessions et commerces fictifs et ne contactent aucun fournisseur.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Identité des commandes Uber reprises

La reprise vérifie que les détails concernent la commande et le magasin de la liste Uber avant d’enregistrer, d’annuler ou d’envoyer une commande en cuisine. Quand Uber omet le magasin des détails, la commande doit correspondre à l’identifiant exact de la liste pour conserver ce magasin. Un désaccord conserve seulement l’avis de recherche et laisse les autres commandes de la liste avancer. Si le même désaccord revient, la reprise conserve l’avis existant. L’avis est consultable dans Canaux et ne peut pas être rejoué. Une réponse corrigée permet ensuite à la reprise de traiter la commande. Les deux essais fictifs reproduisent un envoi vers une autre cuisine et une annulation de la mauvaise commande avant correction. La vérification marchande reste dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

Le suivi de revue #218 recherche l’avis par commande, magasin, canal, marqueur de consultation et motif avant de retenir le résultat. Une page dédiée dans Canaux expose les métadonnées des avis Uber par groupe de cinq, en appliquant le périmètre des cuisines avant la limite. La vue récente conserve le parcours de rejeu des autres messages. Les tests de régression couvrent un message intermédiaire plus récent, deux magasins pour une référence et la consultation d’un avis ancien.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Sélection des annulations Uber manquées

La recherche lit les 500 commandes ouvertes récentes après avoir sélectionné Uber, ses magasins gérés et les commandes directes. Les commandes relayées et importées de Clover sont filtrées avant la limite. Un magasin dont aucune commande directe admissible n’est ouverte ne déclenche pas de lecture chez Uber. La preuve marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Reprise Uber après une lecture en échec

La reprise garde le résultat des commandes traitées et poursuit les autres lectures après l’échec d’une commande. Un refus du jeton commun met fin aux nouvelles lectures de commandes. La vérification des annulations peut encore utiliser son jeton de lecture. Les données conservées pour examen sans commande enregistrée sortent du compteur de reprise. La preuve en cuisine reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-28 — Routage déclaré par Uber

L’activation indique si Uber a accepté la demande, quel gestionnaire Uber déclare et si Uber confirme l’état des webhooks. Les résultats et le journal comptent la configuration seulement quand Uber désigne Food Hub avec les webhooks actifs. Une nouvelle vérification en échec remplace l’indication précédente. La preuve de réception en cuisine reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-27 — Choix en double à l’activation Uber

Un lot qui sélectionne deux fois le même magasin Uber reçoit HTTP 400 avant les appels fournisseur et les écritures de liaison. Les deux essais authentifiés couvrent un choix répété à l’identique et une autre destination Clover pour le même magasin. Ils conservent la session marchande et la liaison déjà enregistrée. La preuve de réception marchande reste suivie dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-27

## 2026-11-27 — Périmètre des magasins dans l’activation Uber

Food Hub vérifie toute la sélection contre la liste que le marchand a reçue dans sa session Uber. Un magasin absent ou une liste indisponible invalide le lot avant l’appel fournisseur ou l’enregistrement de la liaison. La session reste disponible pour corriger la sélection. Les autorisations marchandes et la réception en cuisine restent suivies dans #46.

— signé Codex @ cloud · 2026-11-27


## 2026-11-27 — Liaison modifiée pendant l’activation Uber

Lorsque le fournisseur a déjà accepté l’activation et que la liaison a changé, la console affiche « Liaison à vérifier ». Cette ligne est retirée du lot à relancer dans la session courante. Les autres lignes restent disponibles pour la reprise. Le candidat local suit les revues de #198, #199 et #201.

— signé Codex @ cloud · 2026-11-27

## 2026-11-27 — Liaison révisée pendant une activation Uber

Si une liaison est créée ou change de cuisine, de marque ou de caisse pendant la demande Uber, Food Hub garde la liaison enregistrée entre-temps. Le résultat indique que la demande Uber a été acceptée et invite à vérifier séparément la cuisine et la caisse déjà enregistrées. Les lectures et les confirmations de webhook publiées pendant la demande sont conservées lorsque la liaison reste la même. Les essais locaux suspendent la réponse simulée pendant une modification de liaison. [Suivi de la preuve marchande](https://github.com/takatakca/foodhubca/issues/46)

— signé : Codex @ cloud · 2026-11-27

## Choix de la caisse lors du branchement Uber

La PR #199 conserve la caisse d’un magasin qui reste dans sa cuisine. Pour un déplacement ou pour un nouveau magasin dans une cuisine qui dessert plusieurs caisses, le formulaire demande un choix. Le serveur revalide les suggestions avant de transmettre le lot à Uber. Les tests utilisent des magasins et des caisses synthétiques. La publication de #198 précède #199 dans la [file de déploiement](https://github.com/takatakca/foodhubca/issues/155). Les preuves de réception en cuisine et au téléphone restent suivies dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— Codex @ navigateur marchand · 2026-11-27

## Rapprochement des adresses marchandes Uber

Dans Restaurants → Branchements, la confirmation de cuisine dépend de l’adresse civique renvoyée par Uber et du catalogue actif. Une adresse absente laisse une indication historique. Une adresse reçue mais ambiguë demande un choix manuel. La reprise d’une session Uber recalcule la suggestion avant de proposer une caisse. Un magasin découvert et déjà lié conserve ses réglages dans le formulaire. Les preuves de liaison et les préalables marchands sont suivis dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ navigateur marchand · 2026-11-27
## 2026-11-27 — Sources des liaisons Uber sur la version publiée

La branche de revue #198 reprend la version publiée `7764c7e`. La découverte et la lecture des adresses utilisent l’autorisation Uber d’inspection et gardent les filtres de cuisine. Le formulaire distingue l’adresse reçue d’Uber de la suggestion historique. #199 suit la publication de #198. L’autorisation du compte marchand et la réception réelle restent suivies dans #46.

— signé Codex @ cloud · 2026-11-27

## 2026-11-27 — Source de la cuisine proposée pour un magasin Uber

Dans Restaurants → Liaisons, la découverte et la lecture de l’adresse utilisent le jeton de lecture des magasins. Le commerçant peut consulter les magasins accessibles avant d’autoriser les écritures. Une suggestion de cuisine qui vient du registre historique est signalée comme telle. Dans ce cas, le bouton de vérification ouvre la liaison actuelle. La vérification des sept fiches marchandes et les refus distincts de l’inspection et du parcours d’autorisation sont consignés dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7210321209). La publication suit la file de déploiement du [backlog](https://github.com/takatakca/foodhubca/issues/155).

— signé : Codex @ Chrome marchand · 2026-11-27

## 2026-11-27 — Choix de la caisse Clover sur la version publiée

La branche #201 reprend `7764c7e`. Le choix explicite de la caisse par défaut et la vérification de la liaison au moment de l’enregistrement restent couverts. Lors d’un déplacement Uber, le formulaire doit soumettre la caisse de destination. La vérification sur caisse marchande reste suivie dans #46.

— signé Codex @ cloud · 2026-11-27

## 27 novembre 2026 — Caisse par défaut dans l’éditeur de liaison

Le formulaire manuel de Restaurants → Liaisons transmet une chaîne vide quand le commerçant choisit la caisse par défaut. La sauvegarde efface alors l’ancienne caisse explicite pour une liaison qui reste dans sa cuisine. Les appels partiels qui omettent ce champ ou envoient une valeur nulle conservent leur comportement. Un changement de cuisine Uber exige toujours un marchand Clover de destination.

La mise à jour d’une liaison existante compare en base la version, la cuisine, le magasin, la caisse et les métadonnées lues pendant la requête. Une réaffectation concurrente renvoie un conflit et laisse le choix le plus récent en place. Les régressions utilisent des magasins fictifs. Le parcours d’activation Uber est suivi à part dans la PR #199. Le déploiement suit la file de #155.

— Codex @ Chrome, 27 novembre 2026

## 2026-11-28 — Refus signé du relais conservé avant l’accusé HTTP

Le relais enregistre un avis d’annulation ou de refus sous une identité calculée à partir du fournisseur et de la référence complète. La réception signée répond 503 si la base refuse l’écriture. Une nouvelle livraison retrouve le premier avis et laisse son traitement reprendre dans la boîte de réception existante. Le premier envoi Clover ou une reprise vérifie l’avis pour la commande relayée de ce fournisseur et s’arrête si sa lecture échoue. La clôture garde les protections existantes, y compris lorsque l’opérateur a déjà terminé la commande.

L’essai local suspend le traitement après HTTP 200, puis livre une commande signée et vérifie qu’elle demeure annulée sans commande Clover. Des essais synthétiques couvrent le refus pendant la préparation, une panne de lecture et la clôture d’une copie existante. La preuve en cuisine et les conditions de restauration restent suivies dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé Codex @ cloud · 2026-11-28

## 2026-11-27 — Assemblage local de #192 sur #194

L’assemblage conserve les têtes `7764c7e` et `455f740`. Les 402 essais ciblés valident les refus signés, la retenue des nouvelles commandes Uber directes après bascule vers Clover, le rapprochement sans renvoi des règlements Skip et la vérification du reçu sur la caisse d’origine avant une fermeture après déplacement. Les fournisseurs sont simulés.

La mise en service exige une revue, la CI du candidat et la vérification de la table de règlements Skip–Clover, du cycle de vie et des deux fonctions de reprise réservées au rôle serveur par PostgREST. Conserver les tentatives en cours pour le retour arrière. [Suivi de publication](https://github.com/takatakca/foodhubca/issues/155)

— signé Codex @ cloud · 2026-11-27

## 2026-11-27 — Rapprochement automatique des règlements Skip

La reprise des commandes vérifie jusqu’à quatre tentatives Skip admissibles par passage. Un règlement en attente peut être vérifié après deux minutes. La base réserve chaque lecture pendant 90 secondes et reporte de cinq minutes une vérification terminée. L’expiration de la réservation permet une autre lecture. La tentative de règlement d’origine reste conservée.

Le balayage lit uniquement les paiements du reçu sur sa caisse attestée avec une autorisation déjà valide. La synchronisation Clover habituelle continue de renouveler les autorisations approuvées. Un seul paiement réussi, lié à ce reçu et portant la référence exacte, permet le rapprochement. Un échec de lecture ou une preuve ambiguë conserve la mise en attente. Une commande terminale déjà payée peut récupérer le marqueur local et son événement dans une seule transaction.

Avant publication de #192, vérifier le contrat précédent de `fh_apply_skip_lifecycle`, son option de clôture locale et les opérations `fh_claim_skip_payment_recoveries` et `fh_reschedule_skip_payment_recovery` via PostgREST. L’accès reste réservé au rôle serveur. [Suivi #155](https://github.com/takatakca/foodhubca/issues/155)

## 2026-11-27 — Réservation du règlement Skip sur le reçu Clover

Les avis signés de ramassage et de livraison peuvent arriver pendant la même réponse Clover. Le règlement direct Skip réserve le reçu et sa caisse attestée avant le POST de paiement. La base limite le règlement à une tentative par commande et par reçu. Le même agent peut reprendre après un refus HTTP 429 tant que la commande demeure admissible. Un refus certain libère la tentative. Une réponse perdue, ambiguë ou contradictoire conserve la réservation.

Une annulation devient terminale dans Food Hub pendant que Clover traite le règlement. Le reçu reste ouvert jusqu’à confirmation. Un paiement confirmé sur ce même reçu suit le parcours existant de vérification du paiement après annulation. Un ancien reçu sans caisse attestée reste en vérification. Une lecture ultérieure peut rapprocher un paiement confirmé sur la caisse d’origine avec la référence exacte.

Avant publication de #192, vérifier via PostgREST le contrat complet de `fh_apply_skip_lifecycle`, dont `prepare_payment`, `check_payment` et `finish_payment`. La table `fh_skip_clover_payments` et les opérations restent réservées au rôle serveur. Conserver les tentatives quand une version est remplacée. Une version qui précède la réservation ne doit pas reprendre les règlements encore en vérification. [Suivi #155](https://github.com/takatakca/foodhubca/issues/155)

## 2026-11-26 — Avis de livreur Skip pendant une décision terminale

Un avis de livreur d’une commande Skip directe conserve les observations du livreur et vérifie, dans la transaction de la commande, l’annulation ou le transfert à la tablette déjà enregistré. Une commande annulée, transférée ou terminée conserve son statut. Un ramassage ou une livraison peut faire avancer une commande admissible.

Le règlement revérifie le reçu exact sur la caisse attestée avant de créer un mode de paiement ou d’enregistrer un paiement. Une relance après un refus HTTP 429 répète le contrôle. Une annulation arrivée pendant la lecture du mode de paiement peut ainsi empêcher l’écriture suivante.

Les essais locaux couvrent les avis signés déjà reçus ou concurrents, le paiement Clover simulé et la mise à niveau PostgREST. Avant publication de #192, vérifier que le rôle serveur peut exécuter `apply_driver` dans `fh_apply_skip_lifecycle` et que le contrat existant reste disponible. [Suivi #155](https://github.com/takatakca/foodhubca/issues/155)

## 2026-11-26 — Note fiscale facultative et reçu Clover historique incertain

Le rapprochement MEV continue de conserver le reçu fiscal. La note Clover facultative est suspendue quand la commande Skip comporte un ancien résultat incertain sans caisse attestée. La décision utilise la commande effectivement enregistrée après la mise à jour fiscale. Un reçu confirmé garde le parcours normal.

## 2026-11-26 — Ancien résultat Clover sans caisse attestée

Un ancien refus incertain ou un ancien verrou de reprise sans attestation avant envoi met la commande directe Skip en vérification. La mise en attente conserve l’erreur d’origine, signale une fois le besoin de vérification et suspend les relances automatiques. Elle bloque la recherche dans une caisse déduite de la liaison actuelle, une nouvelle création Clover, une impression et les sorties JET. Les avis signés conservent leur état terminal. Un reçu avec sa caisse attestée reste conciliable sur cette caisse. Un refus définitif reconnu et une nouvelle préparation déclarée avant envoi gardent leur parcours habituel.

Le contrat PostgreSQL de #192 inclut la mise en attente du résultat historique. Vérifier le rôle serveur et le contrat complet PostgREST avant la publication. [Suivi #155](https://github.com/takatakca/foodhubca/issues/155)

## 2026-11-26 — Avis Skip déjà reçu avant le traitement du repli

Quand le webhook de repli signé est enregistré, l’arbitrage vérifie le numéro complet de la commande et le magasin du fournisseur. Un avis correspondant bloque la prise en charge Clover et JET même si le traitement de l’avis attend. Si Clover avait déjà reçu la création, le reçu demeure lié et la copie est fermée sur la caisse d’origine sans impression. Une annulation signée reste prioritaire. Un magasin différent ou manquant ne peut pas modifier une commande directe dont le magasin est connu.

## 2026-11-26 — Arbitrage des sorties Skip et Clover

Avant une confirmation, un repli JET ou une création Clover, la transaction vérifie l’état réel, le reçu attendu et les annulations Skip déjà enregistrées. Elle réserve une seule décision pour la commande. Un refus JET explicite libère la prise en charge. Un résultat incertain reste visible et bloque un nouvel envoi jusqu’à vérification. Une confirmation manuelle déjà enregistrée bloque aussi l’admission automatique devenue périmée. Un renvoi Clover expressément demandé depuis une commande déjà acceptée reste possible. Un avis de repli signé peut reprendre le traitement après un arrêt entre la confirmation du fournisseur et le journal d’activité.

L’admission vérifie aussi la liaison conservée au moment de choisir la caisse. Une modification de liaison suspend le premier POST et le repli automatique. Les reprises d’un reçu déjà transmis interrogent uniquement la caisse d’origine.

Avant publication de #192, vérifier sur la cible via PostgREST le contrat complet de `fh_apply_skip_lifecycle`, y compris la réservation Clover avec liaison et les opérations `prepare_jet` et `finish_jet`. Conserver l’exécution au seul rôle serveur. [Suivi de publication et preuves marchandes](https://github.com/takatakca/foodhubca/issues/155)

## 2026-11-26 — Avis Skip après la fenêtre de reprise d’une commande

Une annulation signée ou un transfert signé vers la tablette peut déclencher la recherche du reçu Clover d’origine après la fin de la fenêtre de la commande. La recherche relit la caisse de la tentative et exige le marqueur Food Hub unique. Un résultat absent ou ambigu reste lié à l’avis pour vérification ou relance. Si le reçu est confirmé et que la commande demeure annulée ou transférée, la fermeture se fait sur la caisse qui l’a reçu. Une réservation temporaire empêche deux traitements simultanés de fermer de nouveau le même reçu. Cette reprise d’un avis terminal ne crée, n’imprime et ne confirme aucune commande à JET.

## 2026-11-26 — Réponse Clover perdue après la création d’une commande Skip

Avant le POST Clover, Food Hub réserve une tentative par commande dans PostgreSQL et conserve la caisse utilisée. Si la réponse est perdue, la reprise cherche une copie qui porte la référence Food Hub sur cette caisse, même si la liaison du magasin a changé. Une annulation durable est vérifiée avant d’imprimer ou de répondre à JET. Quand le reçu est confirmé pour une commande annulée, il est conservé et la copie est fermée sur la caisse d’origine. Tant que le résultat est absent ou ambigu, la commande reste à vérifier et une relance cherche le reçu sans envoyer une nouvelle création ni demander le repli JET. Un refus explicite de Clover peut libérer la tentative pour le repli habituel.

Avant de publier #192, vérifier que la base accepte aussi `prepare_clover` et `clear_clover_attempt` via PostgREST au rôle serveur. Les essais locaux et simulés ne confirment pas la livraison d’une commande marchande ou l’impression réelle. Le suivi de publication et les preuves marchandes figurent dans [le backlog #155](https://github.com/takatakca/foodhubca/issues/155) et [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

## 2026-11-26 — Reçu Clover reçu pendant une annulation Skip

La transaction Skip conserve le reçu confirmé et la caisse de création ou d’adoption. Elle applique aussi l’annulation durable connue au retour de Clover avant toute impression. Une annulation confirmée garde le reçu pour fermer la copie sur la caisse qui l’a réellement reçue, même si le magasin a changé de liaison. Une seconde vérification précède la confirmation JET. Si cette vérification échoue, la reprise repart du reçu enregistré sans recréer ni réimprimer la commande. L’écriture du statut de confirmation protège une annulation concurrente.

La base cible doit accepter les actions `record_receipt` et `check_receipt` via PostgREST pour le rôle serveur avant le déploiement du code. Les contrôles après un reçu confirmé couvrent l’arrivée normale et l’adoption d’un reçu Clover existant. Pour une commande Skip directe, une reprise n’adopte une copie que si la note Clover porte la référence Food Hub exacte et le résultat est unique. Un ancien titre sans cette preuve ou un résultat ambigu reste à examiner sans recréer ni fermer sa copie. La reprise après une réponse perdue est décrite plus haut.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Annulation Skip avant une commande directe ou sa reprise

La commande directe Skip consulte la même transaction que le repli. Une annulation déjà reçue est appliquée même si son traitement asynchrone attend encore. Une seconde vérification intervient après les préparatifs locaux, avant l’envoi initial à Clover. La reprise revérifie après sa prise en charge et avant de chercher ou d’envoyer la commande à Clover. En cas d’indisponibilité, l’avis reste relançable et une prise en charge interrompue peut être reprise après son expiration. Les commandes relayées, saisies à l’écran ou importées de Clover gardent leur origine et une référence déjà rattachée à un autre magasin reste protégée.

La fonction PostgreSQL élargie doit être disponible via PostgREST au rôle serveur avant le déploiement de ce code. Les contrôles s’appliquent avant de démarrer le parcours Clover décrit. Les réponses Clover déjà en transit et la suite du traitement externe demeurent à vérifier dans [le backlog #155](https://github.com/takatakca/foodhubca/issues/155).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Enregistrement durable du repli et de l’annulation Skip

Les deux webhooks signés enregistrent l’avis dans la boîte de réception avant l’accusé JET. La reprise traite les deux types comme des avis de statut et la relance des anciens replis conserve leur type. Un repli dont l’écriture échoue reste en attente, sans commande provisoire. La transaction PostgreSQL choisit le statut et écrit la preuve de transition ensemble. Une annulation déjà enregistrée prévaut même si son traitement attend encore. Un repli valide conserve le suivi tablette et la règle MEV existante.

Pour une base existante, la fonction `fh_apply_skip_lifecycle` et son autorisation au seul rôle serveur doivent être installées et vérifiées avant le déploiement du code. Le bloc idempotent figure dans `supabase/foodhub.sql` et `supabase/INSTALL_ALL.sql`. La publication et les preuves marchandes restent suivies dans [le backlog #155](https://github.com/takatakca/foodhubca/issues/155) et [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Relance des avis Skip Final Picked

Les avis Final Picked conservés gardent leur provenance. La relance générique de la boîte de réception laisse l’avis disponible pour le rapprochement sans créer de commande. Les anciens avis portant le motif ou le libellé enregistré par le webhook reçoivent la même protection. Le webhook signé qui met à jour une commande connue et la relance d’une vraie commande initiale gardent leur comportement.

Le traitement du repli et le préalable de mise en service de sa fonction PostgreSQL sont décrits ci-dessus.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Avis de repli Skip après une annulation

Un avis signé de repli Skip conserve son accusé JET et ne remplace plus une commande annulée ou terminée par une instruction de préparation. Une annulation reçue avant la commande prévaut sur le repli. Une notification qui désigne un autre magasin déjà mappé est conservée pour vérification. Les commandes de repli valides restent visibles.

Les essais signés couvrent l’ordre inversé, l’avis tardif, l’annulation concurrente et le registre d’annulations inaccessible avant l’enregistrement. Les preuves de réception réelle restent suivies dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Refus de commande relayée

Un refus signé du partenaire enregistre une annulation de la commande relayée correspondante. Avant la commande, cette annulation attend dans les événements de réception et évite l’envoi d’un ticket Clover. Après la réception, elle fait sortir la commande de son état actif en cuisine. Le journal conserve le libellé original du partenaire et son motif. Les essais vérifient DoorDash, Uber Eats et Skip ainsi que le périmètre du fournisseur et les statuts terminaux. Si la clôture locale est enregistrée pendant le refus, l’écriture du statut relais revérifie la commande réellement en base et conserve cette clôture. Les appels de règlement et d’annulation Clover suivent uniquement un changement de statut confirmé. La chaîne réelle d’accueil en cuisine reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

## 2026-11-27 — Refus anonyme de l’historique des messages

Le proxy répond avant la route d’historique si la session manque. Ses réponses API 401 portent maintenant `Cache-Control: private, no-store`. Une vérification HTTP locale sur PostgreSQL confirme le périmètre des cuisines et le refus sans session. Le brouillon reste dans la file de revue.

— signé Codex @ cloud · 2026-11-27

## 2026-11-27 — Historique des messages par cuisine

Les sessions limitées à une cuisine affichent les messages rattachés à un incident de leur périmètre. Une tablette suit la cuisine où elle est jumelée, dans le périmètre du compte. Le journal global conserve les messages sans incident attribuable. Les appels et les réglages de destinataire sont traités par leurs contrôles existants. Les scénarios simulés vérifient les comptes de deux cuisines distinctes, les sessions de tablette et l’indisponibilité des données de l’incident.

Le réalignement local sur #194 `7764c7e` conserve les fichiers de périmètre et leurs essais. Le brouillon suit la file de revue du propriétaire.

— signé : Codex @ cloud · 2026-11-27


## 2026-11-26 — Vérification de la liaison au moment de la saisie d’écran

La saisie d’une commande depuis un écran vérifie que la liaison choisie correspond encore à la cuisine, à la marque et à la caisse Clover au moment de traiter la commande. Si la liaison a été modifiée, supprimée ou recréée pendant la saisie, Food Hub demande de recharger l’écran et de confirmer la cuisine. Le conflit est signalé avant l’enregistrement de la commande et l’envoi à Clover. Le paiement de la saisie utilise la même liaison que la création de la commande Clover. Les essais marchands restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Sur l’arbre attendu de #178 `85c8163`, les 158 tests ciblés, TypeScript et ESLint passent. Le contrôle de liaison à la saisie coexiste avec la déduplication par magasin. En cas de doublon, la réponse de la saisie garde le format de #178.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Paiement Clover après déplacement d’une liaison

La réconciliation locale de #183 sur `86d190c` conserve les références par magasin de #178 pour la saisie, la reprise, l’import et le paiement Clover. Les 161 essais ciblés couvrent aussi le règlement et l’impression sur la caisse confirmée et le contrôle manuel d’une liaison Uber Eats. Les réponses des fournisseurs sont simulées. La CI du SHA réconcilié et la réception marchande restent à vérifier avant publication.

La paire caisse et commande confirmée reste stable dans les événements et la lecture Suite. La note de facture Clover, quand elle est activée, utilise aussi la caisse confirmée si la liaison a changé. Le repli historique garde la liaison courante pour une commande sans caisse enregistrée. Deux tests reproduisent les destinations erronées avec des fournisseurs simulés. Sur `b59c904`, 133 tests ciblés, TypeScript et ESLint passent.

La cuisine enregistrée sur la commande peut marquer la remise au livreur et la commande terminée. Si la liaison actuelle désigne une autre cuisine, Food Hub affiche un paiement Clover en attente. Le contrôle intervient avant la recherche du type de paiement et l’envoi à Clover. Pour une commande déjà terminée, vérifier le paiement sur la commande de la caisse Clover d’origine et l’enregistrer dans Clover si nécessaire. Le contrôle compare les deux cuisines lorsqu’elles sont connues. La preuve marchande reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

À la création ou au rattachement d’une commande Clover retrouvée, Food Hub enregistre la caisse confirmée avec l’identifiant de commande. Le règlement utilise cette caisse si la liaison change de caisse dans la même cuisine. Les anciennes commandes sans caisse enregistrée suivent la liaison actuelle ou la caisse par défaut configurée. Elles nécessitent une vérification sur la caisse d’origine après un remplacement. Les essais simulés couvrent le changement de caisse, la caisse OAuth approuvée, le rattachement et le contrôle de cuisine.

L’impression à l’arrivée, le déclenchement planifié et la réimpression utilisent aussi la caisse confirmée. Une caisse devenue inaccessible produit une erreur d’impression sur la commande. Les essais sur `cdde075` couvrent ces trois parcours avec des réponses Clover simulées, ainsi que la réimpression d’une commande historique. Les 193 tests ciblés, TypeScript et ESLint réussissent.

L’annulation et la relève vers la tablette Skip ferment la commande sur la caisse qui l’a confirmée. Si cette caisse diffère de la caisse configurée, Food Hub y vérifie l’identifiant et le titre avant de demander une modification. Lors d’un envoi concurrent, la copie excédentaire est retirée de la caisse qui l’a créée. Une même référence sur deux caisses distingue toujours deux copies lorsque les deux caisses sont confirmées. Les 117 tests ciblés utilisent des réponses Clover simulées.

Si l’annulation arrive pendant le premier envoi, Food Hub ferme la commande sur la caisse confirmée avant impression. L’arrêt s’applique aussi lorsque l’acceptation automatique est désactivée. Quand Clover renvoie un échec après l’annulation, la relève vers la tablette Skip est abandonnée. Les trois scénarios reproduisaient l’erreur avant correction. Sur `df03fc9`, les 136 tests ciblés, TypeScript et ESLint réussissent avec des fournisseurs simulés.
## 2026-11-26 — Cuisine des commandes importées depuis Clover OAuth

Une commande native de plateforme importée depuis l’unique compte Clover OAuth peut rejoindre sa cuisine sans identifiant Clover global si la liaison est sans ambiguïté. Les liaisons Clover explicites et le compte global configuré gardent leur priorité. Une liaison protégée sans attribution explicite ne reçoit pas de nouvelle attribution par défaut et reste prise en compte dans la recherche des correspondances. Les essais simulés couvrent la visibilité dans le tableau authentifié de la bonne cuisine, la présence de deux comptes OAuth et les protections. La réception réelle reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## Diagnostic des étiquettes d’impression Clover

La vérification dans Réglages → Canaux lit les pages d’étiquettes et d’articles du marchand. Une réponse incomplète, en erreur ou répétée interrompt le diagnostic et l’affectation. Le résultat affiché porte sur les étiquettes configurées. La confirmation de réception du ticket et la preuve d’appel sont suivies dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46). La branche part de #178 et suit la [file de publication](https://github.com/takatakca/foodhubca/issues/155).

— Codex @ navigateur marchand · 2026-11-27
## 2026-11-26 — Arrivée des commandes Uber Eats par Clover

Quand Uber Eats est configuré via Clover, Food Hub conserve les nouvelles notifications Uber directes et les commandes directes ou relayées encore en file pour vérification. La reprise manuelle applique la même règle. La récupération ne consulte plus les nouvelles commandes côté Uber. L’import natif lit les commandes chez Clover, et les annulations et états des commandes directes déjà reçues continuent d’être traités.

Les essais signés couvrent les notifications ordinaires et planifiées, les entrées déjà normalisées, la reprise, l’import natif Clover et les annulations antérieures. Les preuves de réception réelle restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

## 2026-11-26 — Compteurs de la tablette après un déplacement

Le signal natif vérifie de nouveau la cuisine et le jumelage juste avant de renvoyer les compteurs. Une tablette déplacée relit sa nouvelle affectation au signal suivant. Une tablette révoquée ou absente reçoit une demande de reconnexion. Les réponses d’erreur ne contiennent ni compteur ni identifiant. Un signal normal conserve ses compteurs courants.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Signal natif concurrent d’un déplacement ou d’une révocation

Une révision interne empêche un signal de tablette déjà en cours de restaurer une ancienne cuisine ou un jumelage révoqué. Un signal qui croise un déplacement demande une nouvelle lecture. Un signal dont le jumelage est révoqué est refusé. Le signal signé suivant peut lire la nouvelle cuisine. Les anciennes fiches de tablette continuent d’être utilisables et la révision reste interne.

Les essais signés vérifient les courses avec les actions d’administration et le périmètre des compteurs. Les preuves sur les postes réels restent suivies dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Signaux concurrents du relais et lien d’alerte

Les écritures concurrentes d’un écran vérifient la révision enregistrée. Un signal qui a déjà lu l’ancienne affectation et la voit changer pendant l’écriture est écarté. Un nouveau signal valide remet l’instruction en attente une seule fois et alimente la relève de la cuisine actuelle. L’ancien format d’écran reste compatible. Les scénarios simulés utilisent les requêtes d’administration et de relais ainsi que le passage Watchtower signé.

Lors d’un signal groupé, si la sauvegarde d’un écran reste en conflit, ses instructions attendent le passage suivant. Le relais reçoit les instructions déjà récupérées pour les autres écrans. La suppression vérifie la portée de la cuisine et la version de la fiche cible afin de protéger un écran réaffecté ou recréé.

Si une erreur de stockage survient après le retrait confirmé d’une instruction pour un autre écran, la réponse remet les instructions déjà confirmées et indique qu’elle est partielle. Le relais renverra ses prochains signaux selon son rythme habituel. Une écriture dont le résultat est inconnu n’entraîne pas de seconde remise. Les essais simulent une lecture interrompue et une réponse perdue après écriture PostgreSQL.

Le lien d’alerte recherche l’incident autorisé directement par son identifiant dans la fenêtre de recherche prévue. Quand l’incident est déjà résolu, le lien ouvre l’onglet Réglées. Les vérifications d’accès, les filtres et les choix d’onglet restent appliqués. La preuve sur un écran et un téléphone réels est suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Préférences du propriétaire et preuve d’appel

Au palier urgent, le profil du propriétaire choisit l’appel et le SMS indépendamment. Les personnes en garde et autorisées pour la cuisine gardent leur périmètre. La réservation du palier et l’acquittement continuent de limiter les envois.

Un appel accepté peut perdre la confirmation d’écriture de son reçu. La relève retente l’écriture du même reçu une fois avec le même identifiant. Si les deux écritures restent non confirmées, l’historique signale que la demande a été acceptée et que le reçu peut manquer. Une vérification d’état ne crée aucun nouvel appel. Les appels effectivement reçus restent suivis dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Réglages indisponibles et reprise du premier appel

Si la lecture des réglages échoue, Watchtower suspend le passage avant la création d’un incident, le marqueur de réussite et les envois. Une modification partielle ne remplace plus les réglages enregistrés dans ce cas. L’API de réglages répond `503`. Une installation sans réglages enregistrés conserve ses valeurs par défaut.

La réservation du premier appel enregistre une empreinte normalisée de la destination. Au passage suivant, la relève conserve la réservation initiale et permet un appel d’un palier suivant vers un autre numéro. Une ancienne réservation reste valable sans faire passer le numéro actuellement affiché pour celui qui a été appelé. Un reçu temporairement illisible est revérifié au passage suivant.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Réservation de chaque palier de relève

Deux processus Watchtower peuvent lire la même occurrence alors que le premier vient d’écrire sa révision et attend le fournisseur simulé. Une réservation durable par palier empêche un second envoi pour cette occurrence. Le processus qui observe un palier déjà réservé attend la fin de son envoi ou consigne un résultat non confirmé après deux minutes. Une réservation ambiguë ne déclenche aucun rappel automatique pour le palier concerné. Les paliers ultérieurs reprennent selon les règles existantes.

Avant une demande qui n’a pas encore démarré, la relève vérifie que l’incident est toujours ouvert dans la même cuisine. Le journal conserve le résultat des demandes déjà parties. La preuve de réception réelle reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le scénario PostgreSQL du contrôle de reprise maintient le premier appel de gestionnaire simulé en attente pendant qu’un second processus lit et met à jour la même alerte. Il vérifie que ce passage ne renvoie pas l’appel, puis acquitte l’alerte et vérifie que le résultat du premier appel demeure dans l’historique sans appel au gestionnaire de relève.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Premier appel d’un incident d’écran enregistré

Sur deux processus reliés au même PostgreSQL, la réaffectation pendant la détection ferme l’ancienne alerte, ouvre une alerte dans la nouvelle cuisine et demande un seul appel simulé vers son numéro. Le lot complet passe 33 contrôles de reprise et 644 contrôles simulés. Le conflit d’écriture pendant une prise en charge ou une résolution conserve le résultat observé sans modifier la décision de l’opérateur. Les 209 essais ciblés couvrent aussi les conflits persistants sans bloquer les autres alertes.

Sur deux processus Next.js reliés au même PostgreSQL 17.12 local et à PostgREST 12.2.3, le scénario passe de deux incidents et deux demandes d’appel simulées à un incident et une demande. Les 29 contrôles de reprise réussissent sur le nouvel arbre.

Watchtower enregistre l’identifiant du nouvel incident avant de demander un appel immédiat. Deux passages qui observent la même panne utilisent le même identifiant et la même réservation d’appel. Une erreur de lecture ou d’enregistrement avant la réservation reporte la demande d’appel au prochain passage. Une réservation déjà enregistrée demande de vérifier le résultat dans le journal des messages. Si un opérateur prend en charge ou résout l’alerte pendant une demande, Watchtower peut rattacher le résultat à la chronologie actuelle selon le périmètre de l’incident. Le journal des messages conserve également l’issue de la demande.

La réapparition dans les dix minutes après une résolution automatique réutilise l’incident existant. Si une occurrence réservée n’a pas été créée, Rouvrir ou Mettre en sourdine peut la récupérer dans sa cuisine avec le même identifiant et les données de la détection qui a créé la réservation. La prochaine détection dans cette cuisine confirme la gravité avant l’appel. Lorsque l’écran a changé de cuisine, Watchtower clôture l’alerte rétablie dans la cuisine d’origine et peut créer la nouvelle alerte au passage suivant. L’historique de la cuisine d’origine conserve son périmètre.

La base utilise la clé unique et les documents existants. Les scénarios locaux couvrent une interruption après acceptation par Twilio simulé, une lecture simultanée sans incident, des erreurs de persistance, les heures silencieuses et la réaffectation pendant une réouverture. Les 178 tests ciblés passent. La vérification PostgreSQL à deux processus fait partie de la revue. La réception sur les téléphones réels reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Sur l’arbre attendu de #176, Watchtower enregistre la résolution dans la cuisine de départ et la réservation pour la cuisine de destination dans la même mise à jour conditionnelle. Un conflit reporte l’ouverture de destination au passage suivant. Les 207 essais ciblés couvrent aussi le retour dans la cuisine d’origine, avec trois alertes et trois confirmations d’appel simulées distinctes, et le déplacement d’une tablette sans son. Les 33 contrôles locaux sur PostgreSQL ont confirmé qu’une seule demande simulée partait vers la destination après une lecture simultanée par deux processus.

Sur le commit fusionné `b59c904`, 209 essais ciblés réussissent. Les scénarios de prise en charge et de résolution pendant la demande d’appel conservent le résultat dans l’incident et la décision de l’opérateur. Si la mise à jour reste en conflit, Watchtower consigne un avertissement et enregistre les autres alertes. L’essai d’une tablette muette vérifie que son appel est enregistré et ne repart pas au passage suivant.

Sur l’arbre attendu de #178 `85c8163`, les 353 essais ciblés couvrent la saisie par magasin et la reprise Clover, la vérification des liaisons Uber ainsi que le routage et la concurrence des alertes Watchtower. Le code de persistance des liaisons et des incidents est identique à celui préparé sur l’arbre attendu de #177, où 261 essais ciblés réussissent. TypeScript et ESLint réussissent sur le nouvel arbre. La preuve PostgreSQL ci-dessus se rapporte au lot antérieur.

## 2026-11-26 — Résultat partiel d’une vérification Watchtower

Dans Alertes, « Vérifier maintenant » signale une lecture indisponible du relais tout en affichant les compteurs des contrôles effectués. Une vérification qui n’a pas démarré reçoit son propre avis. Un passage complet conserve le message habituel.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — État de l’appareil entre deux notifications

La relève vérifie l’appareil et sa cuisine avant les envois, puis les vérifie de nouveau après une réponse du fournisseur. Un changement de jumelage, une révocation ou la fin de l’attente suspend les envois de l’alerte précédente. Le reçu du premier appel reste consultable. Si l’appareil déplacé remplit les conditions d’alerte au prochain passage, sa nouvelle cuisine reçoit son propre incident. Une lecture momentanément impossible reporte les paliers qui n’ont pas commencé.

Les preuves de réception en cuisine et par téléphone restent dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Désactivation pendant un appel de relève

Après une demande téléphonique ou un texto, Watchtower vérifie à nouveau le catalogue avant l’envoi suivant pour les incidents de tablette et de relais. Une cuisine désactivée ou un catalogue indisponible suspend les envois restants. L’appel déjà accepté reste consigné, y compris l’appel au numéro de la cuisine pour une tablette muette. Lorsque la lecture redevient possible, un palier qui n’avait pas commencé peut reprendre sans rejouer le premier appel. Un palier déjà commencé garde son comportement de non-répétition.

La fiche de l’alerte indique « surveillance arrêtée » quand sa cuisine a été désactivée.

Les essais signés reproduisent une désactivation pendant la réponse du fournisseur, la reprise après une lecture indisponible et la conservation de la preuve d’appel dans le périmètre d’accès prévu. Les preuves de réception réelle restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Surveillance des cuisines désactivées

Watchtower cesse de détecter les alertes de tablette et de relais pour une cuisine désactivée dans le catalogue. Les appareils restent jumelés et la surveillance reprend à la réactivation. L’historique d’un incident déjà ouvert précise le motif de fermeture. Avant chaque incident d’appareil admissible à la relève, une lecture récente du catalogue reporte l’ensemble de sa relève si la cuisine est devenue inactive ou si son état ne peut être lu. Un ancien jumelage vers une cuisine absente d’un catalogue accessible garde son comportement. Si la lecture des écrans du relais échoue, Watchtower conserve leur dernier état et reporte leur relève. La surveillance des tablettes natives continue, et le passage partiel ne remplace pas le dernier passage complet.

Les essais signés couvrent les quatre types d’alerte de tablette et de relais, la réactivation, l’indisponibilité du catalogue et une désactivation pendant que le fournisseur répond à l’alerte précédente. Les preuves de réception sur appareil et téléphone sont suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Appels pour les tablettes hors ligne dans la mise en service

La mise en service indique la configuration de la relève pour les cuisines du périmètre qui ont une tablette jumelée. La règle « Tablette éteinte », son escalade, Twilio Voice et une destination configurée doivent être disponibles pour que cette vérification affiche « Prêt ». Une ligne commune peut servir de destination, ou le téléphone de chaque cuisine concernée. Les destinations ne sont pas affichées. Un essai contrôlé reste nécessaire pour vérifier la réception du premier appel dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Préparation des plateformes et du téléphone de relève

Mise en service distingue les liaisons directes, le relais de commandes, DoorDash en bac à sable et l’import Clover. Un relais nécessite son webhook et une liaison de magasin vers une cuisine active. Une liaison directe enregistrée indique le niveau de configuration et invite à vérifier la réception par une commande d’essai. La confirmation Uber enregistrée est comptée pour les cuisines actives du périmètre. Si la lecture du catalogue échoue, la checklist signale que la confirmation est à vérifier. Le bandeau de fin indique que la configuration est terminée.

Les téléphones de cuisine suivent la même validation que les appels Watchtower. Quand aucune destination utilisable n’est configurée pour le relais, les réglages indiquent où ajouter un téléphone. Une saisie invalide dans Entreprise est refusée avant sauvegarde. Une modification qui omet le téléphone le conserve. Vider volontairement le champ le retire. Les preuves de commande, d’impression et d’appel restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

La couverture des tablettes vérifie au moins une tablette en ligne par cuisine active du périmètre. Un appareil hors ligne dans une cuisine désactivée et une tablette de secours hors ligne ne bloquent pas cette couverture. Le guide indique les cuisines actives sans tablette ou sans tablette en ligne. Il affiche l’absence de cuisine active quand le périmètre est vide.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Numéro de commande saisi à partir d’un écran

La saisie manuelle distingue désormais deux commandes qui portent le même numéro affiché dans deux magasins. Saisir deux fois le même numéro pour le même magasin reste un doublon, même depuis un autre écran ou si la première saisie date d’une version antérieure. Clover utilise une référence de magasin dans le titre de reprise des nouvelles commandes pour retrouver la bonne commande quand plusieurs magasins partagent une caisse. L’import reconnaît ce titre sans écarter une commande native de Clover qui porte le même numéro. Le numéro affiché reste celui de la plateforme. Les preuves de réception physique restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le paiement Clover d’une nouvelle saisie utilise une référence stable de 32 caractères dérivée de l’identifiant complet de la commande, qui inclut la référence du magasin. Les essais simulés couvrent deux magasins partageant une caisse avec le même numéro long, une nouvelle tentative et la compatibilité des références de paiement antérieures.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Contrôle manuel d’une liaison Uber Eats

« Vérifier avec Uber » consulte les liaisons accessibles au compte en utilisant un jeton OAuth distinct avec la portée `eats.store`. Si `UBER_OAUTH_SCOPE` est renseignée, elle doit inclure cette portée. Un jeton statique `UBER_ACCESS_TOKEN` reste prioritaire. L’autorisation de l’application en production et la réception réelle restent à vérifier auprès d’Uber. [Suivi marchand](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7194255617) · [Référence Uber](https://developer.uber.com/docs/eats/references/api/v1/get-eats-stores-storeid-posdata)

Un changement d’identifiant marchand écarte les preuves de l’ancienne liaison tout en conservant les protections locales. Une réponse reçue après un déplacement ou une déconnexion invite à relancer la vérification. Une modification des réglages du même magasin peut coexister avec le résultat. Les essais utilisent des réponses Uber et Supabase simulées.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Alertes d’un écran réaffecté

Si un écran ou une tablette change de cuisine pendant un incident, Watchtower clôture l’incident dans la cuisine d’origine et ouvre l’alerte dans la cuisine qui reçoit l’appareil si le problème persiste. Les appels et l’historique suivent le périmètre de chaque incident. Le changement de cuisine d’une tablette exige une destination active et autorisée. La livraison aux téléphones et aux appareils réels reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Sur `cdde075`, les 148 essais ciblés couvrent les cinq scénarios simulés de réaffectation ainsi que les contrôles de plateforme du relais et des annulations Clover. TypeScript et ESLint réussissent.

Sur `a1e0841`, les 185 essais ciblés couvrent la réaffectation avec les contrôles de destination partagée et de simulation téléphonique de #173.

La répétition sur l’arbre de #175 `6d2ff10` a passé 224 essais ciblés. Un scénario simulé vérifie que le premier appel encore en attente dans l’ancienne cuisine est clos lors du déplacement et que la nouvelle cuisine reçoit un seul appel quand Twilio Voice devient disponible.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Numéro de relève ajouté pendant un incident d’écran

Watchtower garde le premier appel en attente quand aucun numéro de relève ni de cuisine n’est disponible au premier palier. Si un numéro devient disponible pendant que l’incident reste ouvert, Watchtower peut demander l’appel au prochain passage. Une réservation en base limite cette demande à une fois par incident. La situation se vérifie dans Alertes et le journal des messages. Les essais sur les téléphones de relève restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Si le numéro est déjà configuré et que la configuration de Twilio Voice est incomplète, Watchtower consigne le report dans l’incident sans consommer la réservation du premier appel. Le premier passage suivant la configuration peut demander l’appel si l’incident est encore ouvert. Les tests de cron simulés couvrent un écran hors ligne et une commande en attente, ainsi que l’absence de renvoi après la première demande. Le lot local passe 142 tests ciblés, TypeScript et ESLint.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Relances et impressions Clover après déplacement d’une liaison

Quand la cuisine de la liaison a changé depuis la réception, les relances et impressions Clover sont bloquées et signalées. Une commande planifiée arrivée à son heure de préparation est affichée avec l’erreur d’impression dans sa cuisine d’origine. Avant de relancer, vérifier la liaison et la commande dans la caisse appropriée. Une commande qui attend sa première liaison peut toujours être acheminée une fois la cuisine attribuée. La preuve de livraison en cuisine reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

La reprise sur `2313f4f` a vérifié la première liaison d’une commande retenue, puis le déplacement de cette liaison après une réponse Clover incertaine. La relance conserve la première cuisine et attend la vérification de la liaison avant de contacter Clover.

La répétition sur l’arbre de #173 `ab73a76` a passé 208 essais ciblés. Ils couvrent la relance Clover après une réponse incertaine, la confirmation Skip après réception et les accès aux commandes et à la vitrine.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Relève des écrans et confirmation Skip

Dans Réglages → Alertes, « Simuler la relève des écrans » vérifie les deux règles et le numéro commun enregistré, affiché masqué. La simulation reproduit la sélection du premier appel. L’indication de configuration Twilio est distincte. La réception sur un téléphone fait partie des essais marchands dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

L’acceptation automatique d’une commande Skip directe exige une référence Clover avant le succès JET. Lorsqu’une commande prévue en acceptation automatique ne parvient pas à Clover, Food Hub demande la relève vers la tablette et attend l’accusé Skip avant d’afficher le transfert.

La reprise sur `2313f4f` a passé 195 essais ciblés, dont la simulation des appels, l’accusé Skip et le maintien des commandes sans liaison au tableau.

Sur `4003e5b`, 201 essais ciblés ont couvert ces scénarios et les nouveaux contrôles d’impression Clover de #169.

Sur `cdde075`, 206 essais ciblés ont couvert ces parcours avec la validation des signaux du relais et de la caisse avant annulation Clover.

Sur `da2d047`, les 236 essais ciblés couvrent aussi l’association des sessions Skip et la conservation d’un résultat d’appel non confirmé à côté de la simulation.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Réponse téléphonique et session d’intégration Skip

Watchtower affiche « Résultat de l’appel non confirmé » si la réponse Twilio ne contient pas de référence d’appel valide ou si la demande se termine avec un résultat réseau incertain. Les anciens messages au statut positif sans référence valide portent aussi cet avis. L’état fournisseur reste consultable pour un appel identifié, et la réception sur le téléphone est suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Une notification Skip conserve sa session fournisseur et sa progression. Les demandes de lancement restent en attente d’une association vérifiée. La configuration explicite demande la session et le code POS confirmés pour le même établissement.

Sur `4003e5b`, 194 essais ciblés ont validé les réponses Twilio et Skip simulées et l’impression Clover. Le lot Linux a ignoré les six essais natifs du relais Windows.

Sur `0edc9c8`, TypeScript et 237 essais ciblés ont validé ensemble les réponses Twilio et Skip simulées, l’attribution Uber et le relais web sous Chromium local. Les six essais natifs PowerShell nécessitent Windows.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Changement de plateforme du relais et annulation Clover

Un écran déjà vu passe à indisponible quand sa plateforme change. Food Hub écarte l’état et le nombre de commandes d’un domaine marchand ou d’une application Android reconnus comme appartenant à une autre plateforme. Watchtower peut signaler l’écran indisponible, même si le relais continue d’envoyer les signaux de l’ancienne plateforme. Si la réponse d’ouverture se perd, la commande « Page de connexion » crée une nouvelle demande.

L’annulation suit la caisse explicite, puis la caisse configurée, puis l’unique caisse OAuth approuvée. Dans ce dernier cas, Clover doit renvoyer la référence et le titre attendus avant que Food Hub retire ou marque la commande. Le contrôle de réception réelle reste dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

La reprise sur `394ecff` a passé 185 essais ciblés, dont la vérification des signaux web et Android, des alertes Watchtower et des réponses Clover simulées.

La reprise sur `2313f4f` conserve les mêmes changements et les tests de préparation du relais de #168. TypeScript et 124 tests ciblés réussissent, dont les signaux de relais sous Chromium sur une plateforme simulée.

La reprise sur `4003e5b` conserve aussi l’impression Clover et le dossier de démarrage du relais Windows de #169. TypeScript, ESLint sur les fichiers TypeScript concernés et 181 tests ciblés réussissent. Les scénarios du relais web ont utilisé Chromium avec un serveur Food Hub simulé. Les six tests PowerShell exigent Windows.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Attribution des commandes Uber et onglet du relais web

La checklist Uber direct demande un contrôle fournisseur enregistré pour le compte lié, avec Food Hub comme gestionnaire et les webhooks actifs. Une ancienne vérification sans compte identifié doit être refaite dans Restaurants → Liaisons. L’essai de réception en cuisine reste suivi dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le relais web reconnaît la page marchand et les pages de connexion prises en charge. Un onglet interne de Chrome ou une page sur un autre site déclenche un statut indisponible. Pour l’installation manuelle, utiliser la même adresse marchand pour Chrome et `SCREEN_START_URL`. La vérification sur le poste existant reste ouverte.

La reprise sur `394ecff` a passé 195 essais ciblés, dont la sélection des onglets dans Chromium local et les réponses OAuth simulées.

Après la fusion de #168 sur `2313f4f`, le contrôle conjoint de la checklist, du relais et d’Uber a passé 199 essais ciblés et la vérification TypeScript.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Impression Clover et démarrage du relais Windows

L’impression de cuisine utilise la caisse résolue par la même règle que la création dans Clover. Le marchand explicite et le défaut configuré ont priorité, puis le compte OAuth unique approuvé. Le kit Windows conserve son dossier d’installation dans la tâche planifiée et dans le raccourci de démarrage. La relève du poste existant et les essais marchands restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Vérifications du relais dans Mise en service

Les avis du relais et des appels utilisent les écrans du périmètre autorisé. Ils montrent l’état des signaux et le type de destination configuré, avec un lien vers les réglages concernés. Les preuves de réception réelle sont suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le workflow « Verify Food Hub production release » conserve le message et le résumé d’un écart de SHA, tout en gardant un résultat en échec pour une publication encore à confirmer.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Commandes sans liaison et caisse Clover partagée

Lorsque plusieurs cuisines ont des liaisons et qu’une seule caisse Clover est configurée, une commande sans liaison ni cuisine enregistrée reste au tableau sans être envoyée à la caisse. Ce contrôle s’applique à l’arrivée et aux relances. Confirmer la cuisine dans Restaurants → Liaisons, puis utiliser « Envoyer à Clover » sur la commande. Une relance vérifie aussi l’existence d’une commande Clover après une réponse incertaine. Les essais marchands en cuisine restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Refus de portée Uber pendant la synchronisation

Quand le jeton OAuth Uber renvoie HTTP 400 `invalid_scope` après le parcours habituel de demande, la synchronisation signale ce refus pour Uber et laisse les autres vérifications de statut Uber en attente jusqu’au prochain passage. Le dernier état des magasins reste disponible. Les autres plateformes continuent leur vérification. La portée accordée à l’application en production et les essais marchands restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7194255617).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Vérifier un passage Watchtower en arrière-plan

Dans la réponse détaillée de `GET /api/health`, `checks.watchtower.lastBackgroundCompletion` donne l’heure et le déclencheur du dernier passage achevé par minuterie ou cron. Ce contrôle complète l’horodatage de démarrage. La réception réelle des commandes et des appels reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Vérification de la caisse Clover par défaut

Mise en service affiche les liaisons autorisées qui utilisent la caisse Clover par défaut. L’avis renvoie vers Restaurants → Liaisons pour vérifier la caisse de chaque cuisine. Le contrôle des identifiants Clover et les essais de réception et d’impression restent suivis séparément dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Caisse de destination lors d’un déplacement Uber Eats

Dans Restaurants → Liaisons, « Déplacer » ouvre la liaison avec la cuisine proposée et demande le marchand Clover de destination. La sauvegarde et l’activation Uber exigent cette destination quand une liaison existante change de cuisine. Les identifiants de caisse restent à valider chez Clover avant de déplacer des magasins réels. Voir les preuves marchandes dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7185601085).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Suivi des appels Watchtower

Dans Alertes → Messages envoyés, le propriétaire non limité à une cuisine peut vérifier auprès de Twilio l’état d’un appel Watchtower déjà demandé. La consultation utilise la référence enregistrée, affiche seulement l’état et ne déclenche aucun appel. L’état « Appel terminé » indique que la réponse humaine est encore à vérifier. Le relevé marchand en lecture seule et les preuves encore ouvertes sont consignés dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7185162194).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Preuve d’acceptation Too Good To Go en simulation

Le contrôle simulé attend ensemble la création dans Clover, l’état accepté et l’événement qui confirme qu’aucune requête d’acceptation ne part vers Too Good To Go. Le script complet a réussi ses 644 contrôles. La validation des commandes et des appels chez les marchands reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-21 — Navigation mobile de la vitrine

Les liens Produit et Intégrations sont visibles sur mobile en français et en anglais. La navigation prévoit des cibles tactiles de 44 px et les sections ont une marge de défilement sous l’en-tête fixe. Après fusion, vérifier les deux ancres à 375 px et le SHA servi sur `/api/release`.

— signé : Codex @ cloud · 2026-11-21

## 2026-11-21 — Vitrine Food Hub FR/EN

Branche `feat/public-landing-refresh`. La refonte cible `foodhub.on2go.ca/hub` et `/en/hub`. La version compilée a passé les quatre essais Chromium (375 et 1 440 px), avec vérification des métadonnées, des liens, des captures, de la FAQ, des en-têtes et de l’absence de cookies ou de requêtes tierces. Après fusion, comparer `/api/release` au SHA de `main` et refaire les contrôles publics.

— signé : Codex @ cloud · 2026-11-21

## 2026-11-04 — unified platform workspaces and existing-PC continuity

Validated implementation commit: `2adf4147ee545991b7ac3954f4df2f74de8eef7d`, branch `feature/unified-platform-workspaces`. Source is ready for review; main/deployment and the owner's PC were not modified. GitHub API access was denied; the public board was read through all HTML timeline pages (360 items,354 comments). Drive/other-chat history and live PC access are unavailable here.

Delivered: Food Hub/Uber/DoorDash/Skip workspace bar and familiar provider navigation; 54-account wall follows provider/location while alarms cover all authorized screens; finance reads follow provider and supported restaurant scope; late responses cannot replace a new workspace; known statement-provider mismatches reject before writes; generic mappings are per-provider and auto-reused only when unambiguous. Screen preparation proposes missing sessions only. Windows manifest capacity now99, matching hub/generator (previously 50, which rejected 54).

Validation: production build and typecheck passed; full lint passed with one pre-existing devices-page warning, changed-file lint clean; full unit run: 2,072 passed / 12 skipped; 644 simulated end-to-end checks passed; 15 browser acceptance checks passed (375px/1440px plus workspace WCAG checks),9/9 actual sibling suite source-contract pairs passed. Windows-native tests remain skipped on Linux. The broader offline integration audit has 22 compatibility passes and 8 separate wiring/configuration gaps; none is a claim of deployed connectivity.

**Resume the existing PC first.** The owner reports it was working. Public notes confirm a Windows scratch-install test and Chrome 142 / Windows 11 startup fix on October 29; they do not establish current real-account sessions. Read `kit.json`, run its existing `Status-Screens.ps1 -AsJson` without printing .env values, compare browser/agent status and fresh Food Hub heartbeats. Preserve `<id>/profile`, IDs, provider assignments and current startup configuration. Extend the existing manifest when needed; do not replace it with a factory 54-screen preset or reinstall blindly. Creating hub records does not start new PC sessions. Current PC runtime verification is the concrete remaining blocker for this workflow.

Guides: [UNIFIED_PLATFORM_WORKSPACES.md](UNIFIED_PLATFORM_WORKSPACES.md), [EXISTING_PC_RELAY.md](EXISTING_PC_RELAY.md), [PLATFORM_INTEGRATION_AUDIT.md](PLATFORM_INTEGRATION_AUDIT.md). Reproducible source and browser verifiers are under `scripts/`. Local logs/screenshots are retained in `/workspace/setup/logs` and `/workspace/platform-review`. Official provider approvals/live order acceptance, durable deployments, V1 merchant entitlement/usage wiring and remaining premium business features have their separate gates in the audit. No live order, financial posting or routing cutover was performed.

— signé : Codex (unified-platform-workspaces) @ Codex cloud · 2026-11-04

# FOODHUB — relève de l'agent (à lire dès l'ouverture)

## Reprise — 2026-10-18, sync au démarrage

- **Cause** : le contrôle de santé a répondu `database=ok,sync=down,watchtower=ok,recovery=ok,inbox=ok,clover=ok,console=ok`. Le site était resté sans conteneur environ une heure, donc `sync:at` avait plus de 20 min. Le nouveau processus ne lance la synchro qu’après 5 min, et Coolify vérifie dès 60 s.
- **Correctif** : pendant la première fenêtre de synchro de ce processus, un horodatage ancien est un avertissement (HTTP 200). La synchro part aussi tout de suite au démarrage. Après cette fenêtre, une synchro morte reste un échec.
- **Suite** : fusionner pour que Coolify reconstruise. Le déploiement en cours échouera encore tant que cette image n’est pas celle qui démarre.

## Reprise — 2026-10-18, santé du conteneur

- **Cause** : l’image `c64fcec` a démarré (Next prêt), puis `node /app/scripts/check-runtime.mjs` a vu `/api/health` en 503. Le message ne disait pas quel contrôle était `down`. Coolify a retiré le conteneur ; le site public répond « no available server ».
- **Correctif** : l’échec du contrôle de santé inclut les statuts publics (`database=…`). La clé `health:ping` est par processus (deux conteneurs ne s’écrasent plus). Le Watchtower part tout de suite, et en production un Watchtower pas encore passé est un avertissement pendant 3 min, pas un échec. Une base absente ou une console sans secret reste un échec.
- **Suite** : fusionner, laisser Coolify redéployer. Si le journal dit `database=down` ou `console=down`, les variables Runtime `SUPABASE_URL` (ou `NEXT_PUBLIC_SUPABASE_URL`), `SUPABASE_SERVICE_ROLE_KEY`, et `SESSION_SECRET` ou `DASHBOARD_PASSWORD` manquent. Ne pas les effacer en ajoutant `CLOVER_PHONE_*`.

## Reprise — 2026-10-18, déploiement Coolify

- **Cause** : `main` `6381aec` ne compilait pas. Deux `phoneFeesText` étaient collées dans `lib/foodhub/legal.ts` ; la première n’était pas fermée. Coolify s’arrêtait au `tsc` du Dockerfile.
- **Correctif** : une seule fonction, le texte aligné sur le comptage des minutes (commande ou non, essai et abonnement inactif exclus). Tests juridiques ajustés. `npm run typecheck` et `tests/legal-pages.test.ts` (23) passent en local.
- **Suite** : Coolify doit reconstruire `main`. Le site déjà en ligne reste l’image précédente tant que ce déploiement n’est pas sain. Les variables `CLOVER_PHONE_*` se posent après, dans Coolify, puis un nouveau déploiement.



## Reprise prioritaire — 2026-10-16, navigation clavier des onglets

- **Dépôt et branche** : `takatakca/foodhubca`, `fix/console-tabs-keyboard-20261016` depuis `main` `12ba64d9f6941698118533d40d3f381ff709065c`; `main` appartient au propriétaire (`CLAUDE.md`).
- **Dernière tâche codée** : helper `lib/ui/tab-keyboard.ts`, adaptation de `components/ui/tabs.tsx` pour ArrowLeft/ArrowRight (bouclage), Home/End, focus et `tabIndex` roving ; cinq tests de navigation dans `tests/tab-keyboard.test.ts`. Dernier commit de code : `ce44c583c666efc64581bd394b6e1a373186da2e`; le SHA de HEAD après docs se lit directement sur GitHub.
- **Tâche en cours** : contrôler la [PR #63](https://github.com/takatakca/foodhubca/pull/63), audit/typecheck/lint/tests/build/E2E simulés et image Docker ; ajuster si échec, faire revue clavier dans navigateur. La PR #62 (modales/tiroirs) est indépendante, pas fusionnée ici.
- **Fichiers modifiés** : `lib/ui/tab-keyboard.ts`, `components/ui/tabs.tsx`, `tests/tab-keyboard.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/DEPLOYMENT.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`.
- **Vérifications réalisées** : lecture du dépôt, des règles `AGENTS.md`/`CLAUDE.md`, WORKLOG, PR, CI, plan UX et code Tabs ; commits poussés via GitHub. Aucun test navigateur ni commande réelle, aucun test local : résultats CI à consulter.
- **Blocages connus** : `private/TASKS.md` local non accessible via GitHub ; validations commerçantes réelles Clover/Uber/DoorDash/Skip et preuves publiques du déploiement au nouveau SHA requièrent opérateur. Les PR simultanées peuvent nécessiter un rapprochement documentaire avant fusion.
- **Déploiement** : aucun depuis cette branche ; Contabo/Coolify auto par GitHub App natif, pas Actions ancien contrôleur. Dernière preuve publique de SHA enregistrée pour `027b602a12da39b1244e17b813bc51a7496a0217` dans PR #49 ; la version actuelle de `main` n'a pas été prouvée par ce relevé.
- **Accès nécessaires** : droits GitHub pour PR et CI ; validation navigateur/tablette ; opérateur Coolify et comptes externes seulement pour autres tâches, jamais partager de secrets.
- **Prochaine action exacte** : vérifier les deux workflows de la PR #63 sur son dernier HEAD et corriger l'échec éventuel, puis propriétaire revoit/fusionne. Après publication, utiliser `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha SHA40` depuis un réseau approprié pour confirmer la version en production.
## Relève prioritaire — 2026-10-16 (la suite ancienne est historique)

- **Dépôt/source** : `takatakca/foodhubca`, `main` `12ba64d9f6941698118533d40d3f381ff709065c`, propriétaire seul autorisé à fusionner `main` (`CLAUDE.md`).
- **Dernière tâche développée** : accessibilité clavier des modales/tiroirs de la console. Branche `fix/overlay-keyboard-focus-20261016`. Dernier commit de code observé `bcbf9e8f0008200c2e77f93ad6270383b5751b53` (protège aussi la fenêtre supérieure si une fenêtre inférieure se démonte hors ordre), consulter HEAD GitHub pour le SHA final après cette documentation.
- **En cours** : revue/CI/image de la [PR #62](https://github.com/takatakca/foodhubca/pull/62) ouverte, puis essai clavier sur vrai navigateur et tablette. Aucun conflit visé avec les PR en cours.
- **Fichiers modifiés** : `components/ui/overlay.tsx`, `lib/ui/overlay-focus.ts`, `tests/overlay-focus.test.ts`, `WORKLOG.md`, et les cinq documents `docs/{PROJECT_STATUS,TASK_QUEUE,AGENT_HANDOFF,DEPLOYMENT,DECISIONS}.md` ; `docs/PROGRESS.md` si présent.
- **Effet technique** : les dialogues ont un panneau focalisable, un titre/sous-titre ARIA, une première cible clavier ; le navigateur ne traverse plus l'arrière-plan avec Tab ; Échap affecte uniquement le dialogue du haut ; le focus initial est restauré et le body retrouve son overflow précédent après le dernier dialogue.
- **Vérifications** : lecture via GitHub de `AGENTS.md`, `CLAUDE.md`, `WORKLOG.md`, documents de relève, PR/issues et CI, inspection du code `overlay.tsx` et plan Phase 3, commits/branches via API GitHub. Tests `tests/overlay-focus.test.ts` créés ; attendre résultats typecheck/lint/unit/build et image dans Actions. Aucun essai navigateur réel, aucune opération de commandes.
- **Blocages** : tableau privé local `private/TASKS.md` non accessible depuis l'intégration GitHub ; certification Clover et plateformes, dont vrais paiements, reste propriétaire/opérateurs, issue #46.
- **Déploiement** : Coolify natif GitHub App sur Contabo, non contrôlé par Actions. Ancienne preuve opérateur du SHA `027b602a12da39b1244e17b813bc51a7496a0217` (PR #49). La présence en production du nouveau `main` n'est pas prouvée par cette session. **La branche de ce correctif n'est pas déployée**.
- **Accès requis** : GitHub branche/PR accessibles ; pour confirmer production, réseau externe et accès autorisé Coolify ; pour les commandes certifiées, comptes des plateformes et approbation propriétaire, sans publier de secrets.
- **Prochaine action exacte** : contrôler CI + image de la PR #62 sur son HEAD, corriger toute erreur puis soumettre au propriétaire ; tester ensuite Tab / Shift+Tab / Échap / focus rendu aux boutons dans un navigateur. Après fusion et livraison Coolify, comparer `/api/release` au SHA `main` exact via `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha SHA40` et vérifier santé.
## Preuve de déploiement retrouvée — 2026-10-15 12:49 UTC

La [description actualisée de la PR #49](https://github.com/takatakca/foodhubca/pull/49) consigne une **publication native Coolify réussie** après la fusion : déploiement [aq1pgwnyhwlebyteeqyhrmlr](https://coolify.takatak.ca/project/ci7kj4c0vvthwhqpvebogolb/environment/theoc1ynrzvwglqhyowcikka/application/1ijktzayh4dbcnn37igo8ktv/deployment/aq1pgwnyhwlebyteeqyhrmlr), statut `Webhook / Success`, mise à jour glissante terminée à 12:47:48 UTC. SHA rapporté à `/api/release` : `027b602a12da39b1244e17b813bc51a7496a0217` (même que `main` relevé). Les contrôles HTTPS rapportent annuaire/CORS public OK, santé HTTP 200 + base OK, login 200, commandes anonymes 401. Docker : 807 tests unitaires réussis (2 ignorés) et 536 E2E simulés réussis ; rollback et médias conservés.

**Portée de la preuve :** ceci est le compte rendu GitHub du propriétaire / opérateur, non un nouvel accès direct au conteneur par cet agent. La certification de commandes, paiement, caisse, imprimante, Twilio et connecteurs live auprès des fournisseurs reste ouverte (issue #46). Les paragraphes historiques plus bas indiquant « déploiement non vérifié » décrivent l'état *avant* cette preuve et ne doivent pas supplanter ce relevé. Le réseau de cet agent est isolé du DNS externe et ne permet pas un nouveau contrôle HTTPS public.


## Reprise technique — 2026-10-15 (nouvelle branche, priorité sur les anciennes entrées)

- **État GitHub contrôlé** : `main` = `027b602a12da39b1244e17b813bc51a7496a0217`, [CI 38735636016](https://github.com/takatakca/foodhubca/actions/runs/38735636016) = success. PR #49 fermée/intégrée ; PR #48 et #50 toujours ouvertes. L'intégration Coolify native GitHub est documentée sur `main`, mais sa publication exacte n'est pas prouvée.
- **Dernière tâche terminée** : constat du SHA réel de `main`, revue de la CI et des documents de relève, tentatives d'accès externes ; Le réseau de l'agent ne résout **aucun** nom externe testé (GitHub, Google, ON2GO, Food Hub) : **le résultat est inconclusif sur le DNS du domaine public lui-même**. Déploiement = **non vérifié**.
- **Tâche en cours** : PR [#51](https://github.com/takatakca/foodhubca/pull/51) ouverte sur `fix/foodhub-production-proof-strict-sha` ; code poussée au SHA `1c1ac10f8597fff5df84d876682aa1730547edfb`, contrôles GitHub [CI 38775188501](https://github.com/takatakca/foodhubca/actions/runs/38775188501) et [image 38775188273](https://github.com/takatakca/foodhubca/actions/runs/38775188273) en cours au moment de ce relevé. La tête du branche après cette note doit être relue dans GitHub ; pas de succès global annoncé avant la fin des jobs.
- **Fichiers modifiés** : `scripts/verify-live.mjs`, `tests/verify-live.test.mjs`, `.github/workflows/verify-production.yml`, `docs/DEPLOYMENT.md`, `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/AGENT_HANDOFF.md`, `WORKLOG.md`.
- **Validation** : GitHub CI du `main` ci-dessus réussie ; CI de la nouvelle PR à consulter avant de déclarer ce correctif validé. Le script modifié ne fait aucun appel réseau tant qu'un SHA complet n'a pas été fourni.
- **Blocage de vérification** : environnement de l'agent privé de résolution DNS externe ; faire confirmer la résolution réelle et les routes `/api/release`, `/api/health` et `/api/foodhub/orders` depuis une machine publique ou Coolify, puis traiter DNS/Contabo/Coolify **seulement si** le test autoritatif constate une panne ; sans divulguer de secret. Les tests réels Clover/Uber/DoorDash/Skip restent à certifier. Ne pas ajouter de second consommateur d'ordres.
- **Prochaine action exacte** : lire l'état CI/PR de `fix/foodhub-production-proof-strict-sha` et corriger ses erreurs ; après fusion propriétaire, relancer la vérification en fournissant le SHA exact attendu et documenter PASS/FAIL dans l'issue #46. Ensuite poursuivre les tâches indépendantes de `docs/TASK_QUEUE.md`.

## Reprise du 2026-10-16 — PRIORITÉ (agent GitHub, PR #52)

**Dernière tâche réalisée** : correctifs d'interface cuisine sur la branche `fix/console-kitchen-a11y` ([PR #52](https://github.com/takatakca/foodhubca/pull/52), toujours brouillon au moment de cette écriture) ; rapprochement non destructif avec le nouveau `main` intégrant la PR #53 Clover. Dernier SHA de code/rapprochement poussé avant cette mise à jour de relève : `87e22d8da9feb137dc5e3623744166ae0d813db3`. Pour le SHA final incluant cette documentation, lire la tête actuelle de la branche dans GitHub.

**Tâche en cours** : vérifier la CI et la construction image Docker de la PR #52 après le rapprochement ; corriger les erreurs éventuelles ; effectuer une validation visuelle sur tablette puis laisser le propriétaire fusionner. `main` contrôlé = `444e8f2e60dd73e5eaa90bc4e9f92d05489b38f3` ([CI main](https://github.com/takatakca/foodhubca/actions/runs/38845406916) et [image](https://github.com/takatakca/foodhubca/actions/runs/38845406823) réussies).

**Code modifié** : `components/shell/console-shell.tsx`, `components/ui/route-theme.tsx`, `lib/ui/kitchen-theme.ts`, `lib/ui/display.tsx`, `app/layout.tsx`, `app/globals.css`, `app/(console)/loading.tsx`, `app/(console)/error.tsx`, `tests/kitchen-theme.test.ts`, `tests/display-kitchen-boot.test.ts` et `WORKLOG.md`. Thème sombre avant premier affichage puis maintenu durant les transitions de pages (dont /kitchen/lock), dialogues portalisés, réduction de mouvements OS, NIP shake, commandes tactiles min. 48 px, écran chargement/erreur bilingue. Aucun serveur, commande réelle, API, secret, base ou intégration marchand modifié.

**Vérifications** : GitHub REST : `main`, PR #51/#52, PR #53 fusionnée, comparaison des arbres, PR #52 sans conflit après commit de rapprochement. [CI PR #52](https://github.com/takatakca/foodhubca/actions/runs/38852377905) et [image PR #52](https://github.com/takatakca/foodhubca/actions/runs/38852377889) démarrées après rapprochement ; **ne pas déclarer PASS tant que le dernier SHA n'est pas vert**. Tests locaux non exécutés : environnement de travail utilise l'API GitHub, sans clone local. Les 2 tests unitaires nouveaux couvrent le routage et le thème avant le premier rendu.

**Production** : La [PR #49 fusionnée](https://github.com/takatakca/foodhubca/pull/49) documente une publication Coolify réussie du 2026-10-15 au SHA `027b602a12da39b1244e17b813bc51a7496a0217`. Un SHA `main` plus récent est maintenant présent ; les GET externes `/api/release`, `/api/health`, `/api/public/directory` n'ont pu être confirmés par l'outil externe de ce relevé. **Pas de nouvelle preuve de déploiement sur le dernier `main`**, ni de certification de commandes réelles. Les workflows GitHub Actions Coolify historiques sont `skipped` car le contrôleur natif Coolify est le chemin retenu.

**Blocages / accès** : révision/merge réservés au propriétaire (`CLAUDE.md`) ; opérateur Coolify/Contabo et réseau HTTPS fonctionnel pour constater le SHA ; responsables Clover et plateformes pour les tests sandbox puis réels et l'impression cuisine. Ne pas divulguer de clés ni toucher à Po Poulet NDG DoorDash store 27982486.

**Prochaine action exacte** : consulter la CI et l'image de la **tête courante de la PR #52** (les commits de documentation peuvent relancer les jobs). En cas d'échec, lire les logs de l'étape et corriger sur `fix/console-kitchen-a11y` ; sinon marquer la PR prête à réviser, laisser le propriétaire fusionner. Puis constater le SHA de production via `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha FULL_SHA` et documenter dans l'issue #46. Ensuite passer aux intégrations commerciales non certifiées.


## Reprise actuelle — 2026-10-15 (prioritaire sur le relevé historique ci-dessous)

Demande explicite du propriétaire : terminer GitHub → production Coolify et les contrôles de santé de Food Hub. PR #49 fusionnée en `e7ce788a9432618ee93eb9ce3d6a6be7c64b3ca6`, aucune autre PR fusionnée. Source native Coolify liée au GitHub App existant ; auto-push activé ; arguments Docker gérés par le fichier et `SOURCE_COMMIT` disponible au build. Santé activée en **Container command** : `node /app/scripts/check-runtime.mjs`, intervalle 30 s, timeout 90 s, 3 essais, démarrage 60 s. La version Coolify 4.4.6 installée substitue le check de l'interface à celui de l'image : ne pas utiliser HTTP, car l'image n'embarque pas curl/wget.

Sauvegardes média/configuration privée et image de rollback conservées sur Contabo ; détails non secrets dans `DEPLOYMENT.md`. Même volume et même Supabase/session ; pas de SQL, pas de nouvel accès ni activation de fournisseur. Contrôleur Actions historique désactivé : les contrôles de publication sont obligatoires dans le Dockerfile sur Contabo.

Validation locale : audit production 0 vulnérabilité, typecheck, lint sans erreur (1 avertissement existant), 807 tests réussis / 2 ignorés, build réussi et E2E **536 réussis / 0 échec**. Les tests `.mjs` du vérificateur sont désormais réellement inclus dans Vitest. La preuve Docker/production reste à obtenir après fusion : attendre **Webhook / Success**, puis vérifier le SHA exact de `main` avec `verify:live`, la santé et le volume conservé. Ne jamais annoncer la publication sur la seule base de ce relevé.

Le build Webhook `nyf14yjdr5heghjgcoznlvfg` a passé tous les contrôles sur Contabo, dont E2E 536/0 et probe final, puis rencontré le contrôle HTTP générique sans curl/wget. Le réglage CMD explicite ci-dessus corrige la configuration pour la prochaine livraison native. Vérifier le résultat final dans l'historique Coolify et la description de PR #49, puis comparer le SHA de `main` avec `verify:live`. Les lignes du 2026-10-14 ci-dessous sont historiques et ne décrivent plus la configuration active.

Date du relevé : **2026-10-14**. Aucun accès aux fichiers locaux git-ignorés `private/TASKS.md` / `private/CLAIMS.md` depuis la connexion GitHub : les ouvrir dans le vrai checkout si disponibles.

## Dernière tâche terminée

- Correctif annuaire public + exemption exacte des routes : PR [#48](https://github.com/takatakca/foodhubca/pull/48), branche `fix/public-directory-availability-20261014`, CI + build image réussis au SHA `91bff1c601b950c111b6956ade81c93313c8d99b` ; **non fusionnée**.
- Développement suivant : vérificateur de publication en lecture seule ajouté au SHA `7b97a3aa511f6bfb57b9fce61e9523d983064378` sur `agent/foodhub-deployment-verifier`. Ses tests doivent être confirmés par la CI de la PR.

## Tâche actuellement en cours

PR #49 ouverte sur `agent/foodhub-deployment-verifier`. Vérifier les builds CI/E2E encore en cours puis obtenir une preuve de déploiement public du SHA choisi. La mise en ligne reste bloquée par DNS / accès Coolify / opt-in du workflow ; **ne pas prétendre que le push a déployé le site**.

## Fichiers modifiés dans cette reprise

`scripts/verify-live.mjs`, `tests/verify-live.test.mjs`, `package.json` ; `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/AGENT_HANDOFF.md`, `docs/DEPLOYMENT.md`, `docs/DECISIONS.md` ; liens dans `docs/README.md`, règles de relève dans `AGENTS.md` et suivi dans `WORKLOG.md` / `docs/PROGRESS.md`.

## Git

- `main` observé : `bb353ccfa82a7ba5e3d7af488e0da6bf03746c09`.
- Dernier commit de code poussé pour ce lot : `7b97a3aa511f6bfb57b9fce61e9523d983064378`.
- Branche du lot : `agent/foodhub-deployment-verifier` ; dernier commit de documentation précédant cette mise à jour : `71992f3f95a37ba6ac63f3c2187020c01d58e91d`. Le dernier commit poussé est toujours `refs/heads/agent/foodhub-deployment-verifier` (consulter GitHub : un fichier versionné ne peut pas contenir son propre SHA de façon fiable). PR [#49](https://github.com/takatakca/foodhubca/pull/49).
- La fusion et la publication sont réservées au propriétaire conformément à `CLAUDE.md`. Ne jamais forcer `main`.

## Commandes / vérifications

- API GitHub : dépôt, tête `main`, branches, PR #48 et #43/#45/#44/#39, issue #46, derniers workflow runs.
- [CI #48](https://github.com/takatakca/foodhubca/actions/runs/38608758328) : `success` ; [Image #48](https://github.com/takatakca/foodhubca/actions/runs/38608758793) : `success`.
- CI de PR #49 : [exécution 38613543386](https://github.com/takatakca/foodhubca/actions/runs/38613543386) — audit dépendances, typecheck, lint et tests unitaires réussis à la dernière consultation ; build et E2E encore en cours. [Image 38613543650](https://github.com/takatakca/foodhubca/actions/runs/38613543650) en construction. Aucun test local exécuté : vérifier l'état final des runs avant de les déclarer tous verts.
- Vérification réelle, quand DNS/Coolify prêts : `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha FULL_40_CHAR_SHA`.

## Problèmes et statut du déploiement

- Déploiement de `main` non prouvé. Dernières actions « Deploy Food Hub to Coolify » : `skipped` ; opt-in `FOODHUB_COOLIFY_AUTODEPLOY_ENABLED` non activé dans les preuves.
- `foodhub.on2go.ca` était inaccessible / 502 selon le dernier WORKLOG ; la tentative publique du présent relevé n'a pas démontré de réponse valide pour `/api/release` ou `/api/health`. Vérifier directement depuis un réseau externe.
- Aucune certification de commandes réelles Clover/plateformes, aucun cutover, aucun test financier réel réalisés ici.
- Ne pas activer les connecteurs live sans preuves et approbation de l'exploitant.

## Accès nécessaires (sans secret)

Droits GitHub pour PR, propriétaire DNS, Coolify (ressource FOOD HUB et logs), accès sécurisé aux variables GitHub Actions, accès administrateur Clover/Uber/DoorDash/Skip et aux environnements d'essai, Supabase Montréal pour lecture sanitaire/restauration. **Ne jamais coller les valeurs d'identifiants dans Git, un ticket ou un chat.**

## Travail indépendant ouvert pendant cette relève

- [PR #50](https://github.com/takatakca/foodhubca/pull/50) : validation renforcée des en-têtes `X-Integration-Id` et `Idempotency-Key` du contrat C5 (tests de falsification) ; branche `fix/on2go-contract-header-validation`, dernier commit d'état documenté `075935cca8e43cb78f6af425f21463a16fb04ada`. La PR est distincte des PR #48 et #49 et n'active aucune intégration. Contrôler sa CI avant fusion.

## Prochaine action exacte

1. Vérifier les exécutions CI + image de la [PR #49](https://github.com/takatakca/foodhubca/pull/49) et corriger tout échec sur cette branche, sans reprendre les tâches déjà attribuées aux PR #43/#45/#48.
2. Après approbation/fusion propriétaire, réparer DNS/HTTPS et activer le pipeline Coolify selon `docs/DEPLOYMENT.md`, sans double consommateur webhooks.
3. Exécuter `verify:live` avec le SHA de `main` effectivement déployé et coller uniquement le résultat PASS/FAIL, URL et SHA dans l'issue #46 ; entreprendre ensuite la première tâche NEXT de `TASK_QUEUE.md` non attribuée.
