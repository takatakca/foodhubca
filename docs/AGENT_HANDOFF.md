## 2026-11-28 — Reprise des refus relayés sur la version publiée

La réconciliation de #192 sur `cab173a` conserve le refus signé avant l’accusé, le registre Skip et les contrôles de la liaison Uber pendant le débranchement. Les scripts SQL existants du lot #192 gardent leurs opérations et droits. Avant publication, rejouer les avis signés et les contrôles Skip sur PostgreSQL local, puis confirmer la sauvegarde et le contrat PostgREST de la cible selon les conditions de la revue propriétaire. Les essais utilisent des fournisseurs simulés.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-28 — Liaison modifiée pendant un débranchement Uber

Lorsque Uber accepte le débranchement, Food Hub vérifie la liaison et l’état Uber enregistré avant de mettre à jour le magasin. Une nouvelle liaison ou une confirmation plus récente reste intacte, même si le magasin n’était pas lié au départ. L’écran garde le gestionnaire inconnu jusqu’à une nouvelle vérification Uber. L’activation, la vérification et le débranchement se font une action à la fois. Le résultat d’un magasin reste affiché quand une autre liaison change. Les autres données enregistrées en parallèle restent présentes. Le groupe de magasins du compte Uber et l’interrupteur des écritures restent nécessaires. Un compte limité à des cuisines doit avoir une liaison autorisée avant toute demande. Les essais utilisent des sessions et commerces fictifs et ne contactent aucun fournisseur.

— signé : Codex @ cloud · 2026-11-28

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

## 2026-11-26 — Paiement Clover après déplacement d’une liaison

La réconciliation locale de #183 sur `86d190c` conserve les références par magasin de #178 pour la saisie, la reprise, l’import et le paiement Clover. Les 161 essais ciblés couvrent aussi le règlement et l’impression sur la caisse confirmée et le contrôle manuel d’une liaison Uber Eats. Les réponses des fournisseurs sont simulées. La CI du SHA réconcilié et la réception marchande restent à vérifier avant publication.

La paire caisse et commande confirmée reste stable dans les événements et la lecture Suite. La note de facture Clover, quand elle est activée, utilise aussi la caisse confirmée si la liaison a changé. Le repli historique garde la liaison courante pour une commande sans caisse enregistrée. Deux tests reproduisent les destinations erronées avec des fournisseurs simulés. Sur `b59c904`, 133 tests ciblés, TypeScript et ESLint passent.

La cuisine enregistrée sur la commande peut marquer la remise au livreur et la commande terminée. Si la liaison actuelle désigne une autre cuisine, Food Hub affiche un paiement Clover en attente. Le contrôle intervient avant la recherche du type de paiement et l’envoi à Clover. Pour une commande déjà terminée, vérifier le paiement sur la commande de la caisse Clover d’origine et l’enregistrer dans Clover si nécessaire. Le contrôle compare les deux cuisines lorsqu’elles sont connues. La preuve marchande reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

À la création ou au rattachement d’une commande Clover retrouvée, Food Hub enregistre la caisse confirmée avec l’identifiant de commande. Le règlement utilise cette caisse si la liaison change de caisse dans la même cuisine. Les anciennes commandes sans caisse enregistrée suivent la liaison actuelle ou la caisse par défaut configurée. Elles nécessitent une vérification sur la caisse d’origine après un remplacement. Les essais simulés couvrent le changement de caisse, la caisse OAuth approuvée, le rattachement et le contrôle de cuisine.

L’impression à l’arrivée, le déclenchement planifié et la réimpression utilisent aussi la caisse confirmée. Une caisse devenue inaccessible produit une erreur d’impression sur la commande. Les essais sur `cdde075` couvrent ces trois parcours avec des réponses Clover simulées, ainsi que la réimpression d’une commande historique. Les 193 tests ciblés, TypeScript et ESLint réussissent.

L’annulation et la relève vers la tablette Skip ferment la commande sur la caisse qui l’a confirmée. Si cette caisse diffère de la caisse configurée, Food Hub y vérifie l’identifiant et le titre avant de demander une modification. Lors d’un envoi concurrent, la copie excédentaire est retirée de la caisse qui l’a créée. Une même référence sur deux caisses distingue toujours deux copies lorsque les deux caisses sont confirmées. Les 117 tests ciblés utilisent des réponses Clover simulées.

Si l’annulation arrive pendant le premier envoi, Food Hub ferme la commande sur la caisse confirmée avant impression. L’arrêt s’applique aussi lorsque l’acceptation automatique est désactivée. Quand Clover renvoie un échec après l’annulation, la relève vers la tablette Skip est abandonnée. Les trois scénarios reproduisaient l’erreur avant correction. Sur `df03fc9`, les 136 tests ciblés, TypeScript et ESLint réussissent avec des fournisseurs simulés.

## Diagnostic des étiquettes d’impression Clover

La vérification dans Réglages → Canaux lit les pages d’étiquettes et d’articles du marchand. Une réponse incomplète, en erreur ou répétée interrompt le diagnostic et l’affectation. Le résultat affiché porte sur les étiquettes configurées. La confirmation de réception du ticket et la preuve d’appel sont suivies dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46). La branche part de #178 et suit la [file de publication](https://github.com/takatakca/foodhubca/issues/155).

— Codex @ navigateur marchand · 2026-11-27
## 2026-11-26 — Arrivée des commandes Uber Eats par Clover

Quand Uber Eats est configuré via Clover, Food Hub conserve les nouvelles notifications Uber directes et les commandes directes ou relayées encore en file pour vérification. La reprise manuelle applique la même règle. La récupération ne consulte plus les nouvelles commandes côté Uber. L’import natif lit les commandes chez Clover, et les annulations et états des commandes directes déjà reçues continuent d’être traités.

Les essais signés couvrent les notifications ordinaires et planifiées, les entrées déjà normalisées, la reprise, l’import natif Clover et les annulations antérieures. Les preuves de réception réelle restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).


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
