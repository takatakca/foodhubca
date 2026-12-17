# Commander direct (ON2GO storefront)

Une page de commande **sans commission** par marque, à `https://<FOODHUB_PUBLIC_URL>/commander/<adresse>`.
Le client peut choisir le français, l’anglais ou l’espagnol (`?lang=fr|en|es`). Le site retient son choix sur les pages de commande. À la première visite, il utilise la langue du navigateur, puis le français par défaut. **Pour emporter seulement** dans cette version.
A commission-free ordering page per brand at `/commander/<slug>`. The directory, menu, cart and tracking pages use the customer’s saved choice of French, English or Spanish. A first visit uses the supported browser language, with French as the fallback. Pickup only in v1.

## Ce que fait la page · What it does

- Menu de la marque à sa cuisine : ruptures (86) cachées, alcool jamais offert en ligne, catégories hors horaire
  grisées (« dès 7 h »), prix du restaurant (prix de base Food Hub + options).
- Ouvert / fermé à partir des heures de Food Hub (Réglages → Heures, congés compris, soirées après minuit gérées).
  « En pause » quand **tous** les magasins des plateformes de la marque à cette cuisine sont en pause. Les magasins
  « Ne pas toucher » et le magasin protégé du propriétaire ne comptent jamais.
- Panier vérifié et **recalculé sur le serveur** (les prix envoyés par le navigateur sont ignorés), choix min / max,
  Duo / Trio / Combo proposés une fois après l’ajout, jamais présélectionnés.
- La commande entre dans le pipeline existant des commandes directes comme une commande **site web** (`source
  'website'`, `sourceRef 'sf_…'`) : billet Clover et écran cuisine comme aujourd’hui.
- Paiement : en ligne par le lien Clover Hosted Checkout (`/p/<jeton>`, ouvert dans le navigateur : le lien, le rappel
  et l’expiration ne sont jamais textés ; une fois payée, la confirmation avec l’heure prévue est textée comme pour toute
  commande payée), ou au comptoir. Si le lien ne peut pas être créé, la commande retenue est annulée sans texto et le client choisit lui-même
  « payer au comptoir » (jamais de changement silencieux).
- Page de suivi `/commander/<adresse>/suivi/<jeton>` : numéro, état, marque, heure prévue. Aucune donnée personnelle.
  Valide 7 jours, seulement sous la page de la marque de la commande. Non indexée, mise à jour toutes les 15 s.
- SEO : titre, description, adresse canonique, alternatives fr / en / es, OpenGraph, JSON-LD (Restaurant + Menu +
  OrderAction), `/commander/sitemap.xml` (pages en ligne seulement).
- Garde-fous · Safeguards :
  - 5 commandes / 10 min par adresse IP, 3 / 30 min par téléphone (vérifié et réservé en une seule étape : des requêtes
    envoyées en même temps ne passent pas toutes) ;
  - téléphones du Canada et des États-Unis seulement (+1, indicatif réel ; jamais un numéro international, des Caraïbes
    ou 900) : la page texte ce numéro ;
  - paiement au comptoir : 25 articles au plus, total maximum par marque (150 $ taxes incluses par défaut, réglable),
    40 commandes / heure par page et 120 / heure pour tout le serveur ; au-delà, le client paie en ligne ;
  - dernière commande : refusée quand la cuisine ferme avant la fin du temps de préparation ;
  - un plat sans prix (0 $ ou vide) n’est pas affiché ;
  - même origine seulement (JSON obligatoire, `Origin` / `Sec-Fetch-Site` vérifiés), 32 Ko max (lu en flux), champ
    piège anti-robot ;
  - le client Food Hub ajoute un `requestId` aléatoire stable pour une soumission et le conserve tant que le résultat reste ambigu : erreur réseau, corps non parsable, HTTP 5xx ou réponse `processing`. Il ne le remplace qu'après une réponse applicative définitive. Le serveur lie cet identifiant au contenu du panier et à `sourceRef`, avec réservation atomique en base : une répétition ne doit pas créer une deuxième commande ou un deuxième billet Clover. Un claim sans commande, ou dont la lecture de contrôle échoue après une erreur, reste fail-closed sans recyclage automatique par âge : un TTL seul ne prouve pas que le premier checkout est mort. La reprise exige une preuve positive (commande existante rejouée, ou échec du premier appel avec relecture concluante qu'aucune commande n'existe).
    Les clients ON2GO externes doivent eux aussi réutiliser le même `requestId` (16–64 caractères `[A-Za-z0-9_-]`) sur
    les retries ambigus pour bénéficier de cette garantie ; les anciens clients sans `requestId` restent compatibles,
    mais ne sont pas certifiés exactly-once par cette protection.

## Étapes du propriétaire · Owner steps

1. **Heures** : Réglages → Heures. Sans heures, la page affiche « fermé » (jamais « toujours ouvert »).
2. **Paiement en ligne (facultatif)** : sur le serveur (Coolify), `CLOVER_ECOMM_PRIVATE_KEY` ou `CLOVER_ECOMM_KEYS`
   pour le marchand Clover de la cuisine, et `FOODHUB_PUBLIC_URL` en https (déjà en place). La ligne « Paiement en
   ligne prêt » de la page de réglages le confirme. Sans clé : paiement au comptoir seulement.
3. **Adresse IP réelle** : derrière le proxy de Coolify (Traefik), `FOODHUB_TRUST_PROXY=true` pour que la limite par
   adresse vise chaque client (sinon tous partagent une limite plus large ; les limites par téléphone, par page et par
   serveur s’appliquent toujours ; la page de réglages l’affiche).
   - En-tête lu : la **première** valeur de `X-Forwarded-For` (`lib/foodhub/session.ts` `clientIp`). Ce n’est sûr que
     si Traefik est le seul point d’entrée et **remplace** l’en-tête reçu du client (pas de `forwardedHeaders.insecure`,
     pas de `trustedIPs` ouverts à tous).
   - Si Cloudflare (proxy orange) est devant Traefik : la première valeur est l’adresse du client seulement si Traefik
     fait confiance aux adresses de Cloudflare (`forwardedHeaders.trustedIPs` = plages Cloudflare). Sinon, laissez
     `FOODHUB_TRUST_PROXY` éteint : la limite par adresse devient partagée, les autres garde-fous tiennent.
4. **Allumer** : ouvrez `/settings/storefront` (adresse directe). Interrupteur général, puis chaque marque : adresse
   (`/commander/pi-pita`…), cuisine de cueillette, paiement en ligne et / ou au comptoir. Enregistrez.
   `FOODHUB_FEATURE_STOREFRONT=on|off` sur le serveur l’emporte sur l’interrupteur.
5. **Google** (Profil d’entreprise de chaque marque → Modifier le profil) :
   - Site Web : `https://<public>/commander/<adresse>?src=google`
   - Lien du menu : la même adresse
   - Liens de commande → Commander à l’avance / Pour emporter : la même adresse, comme lien préféré
   - Search Console : soumettez `https://<public>/commander/sitemap.xml`
6. **Code QR** : section « Trousse de partage » : aperçu, numéro de table facultatif, téléchargement SVG. Le code
   mène à `/commander/<adresse>?src=qr` (`&table=12` pour une table).
7. **Bouton pour un site** : la trousse donne un lien HTML simple « Commander » à coller (pas de script, pas d’iframe).
8. **Suivi des sources** : « Commandes par source (7 derniers jours) » compte `google`, `instagram`, `facebook`,
   `site`, `qr`, `table-N` et `direct`, lus sur les commandes elles-mêmes (payées au comptoir ou payées en ligne ; les
   commandes retenues non payées ou annulées ne comptent pas).

## Pas dans la v1 · Not in v1 (follow-ups)

Livraison (devis des flottes), alcool, codes promo, widget intégrable. Un lien vers la page dans le menu des réglages
et dans l’annuaire public sera ajouté par les branches qui possèdent ces fichiers.

## Fichiers · Files

`lib/foodhub/storefront/*` (settings, catalog, cart, checkout, rate-limit, seo, qr, i18n), `app/commander/*`,
`app/api/storefront/*` (public), `app/api/foodhub/storefront/settings` (connecté), `app/(console)/settings/storefront`.
Ajouts : `proxy.ts` (une ligne publique), `delivery/paylink.ts` (`notify: 'none'`, `needSms: false`).

## Commander depuis ON2GO.ca · Ordering from ON2GO.ca (2026-10-30)

ON2GO.ca (annuaire grand public) commande sans quitter son site : il lit le menu (`GET /api/storefront/menu/<slug>`),
envoie la commande (`POST /api/storefront/checkout`) et suit la commande (`GET /api/storefront/track/<token>`). Ces trois
routes répondent avec des en-têtes CORS aux origines ON2GO seulement (`allowedOrigin` de `lib/foodhub/public-directory.ts`,
plus `FOODHUB_PUBLIC_CORS_ORIGINS`) et au préalable (OPTIONS) ; toute autre origine reste refusée. Les réponses gardent des
chemins relatifs (`/p/<token>`, `/commander/<slug>/suivi/<token>`) : ON2GO les préfixe avec `NEXT_PUBLIC_FOODHUB_URL`.
Le feed annuaire porte la page (`platform: on2go`) dès qu'une marque est allumée ici.

ON2GO.ca (the consumer directory) orders without leaving its site through the same three routes; CORS for the ON2GO
origins only, preflight answered, relative paths prefixed on the ON2GO side. For any ambiguous checkout outcome (network error, unreadable response body, HTTP 5xx, or `processing`), ON2GO must resend the same `requestId` with the identical cart; a changed cart or a definitive application refusal uses a new id.

## Taxes par province · Taxes by province (2026-10-30)

Le menu public porte `taxes { province, rate, label }` : la province de la cuisine (Réglages → Entreprise, ou son code
postal), le taux combiné sur la nourriture préparée et le libellé de la ligne (« Taxes (TPS + TVQ) », « Taxes (TVH) »…).
Le panier l'affiche avant que le serveur ne chiffre ; `priceCart` et `totalsFor` chiffrent avec la même table
(`docs/TAXES.md`). The public menu carries the kitchen's province taxes; the cart shows that rate and label, and the
server prices with the same table.

## Confirmation du total · Confirming the total

Le panier arrondit chaque taxe séparément, au cent. Au Québec, 10,06 $ donnent 0,50 $ de TPS et 1,00 $ de TVQ,
soit 11,56 $. Le taux combiné sert à l’affichage. La cuisine du catalogue détermine la province. Le paiement
hébergé proposé sur la vitrine exige les taux québécois. Vérifier les taux du marchand avant activation.

- `POST /api/storefront/checkout` accepts an optional positive integer `expectedTotalCents` for older clients.
  New clients should send the final tax-inclusive amount the customer reviewed. The server always prices the
  lines itself. An old client that omits the field cannot detect a change from its displayed total.
- A changed total returns HTTP 409 with `reason: "price_changed"`. Refresh the menu and obtain a new confirmation.
  Do not resubmit automatically. A new kitchen province or a different total at order creation also stops the order.
- The public page drops invalid saved lines with a warning. It keeps valid lines and never substitutes a modifier.
  At the 30-line limit remove one before adding another. Duplicate menu identifiers or a missing modifier group
  hide affected items. Correct the source menu and review the result before publishing.
- A non-Québec kitchen can offer pickup payment if enabled. Hosted checkout is limited to Québec until the provider
  adapter supports the kitchen’s tax rates. A hosted total mismatch stops session creation, including renewal.
  An unsuccessful initial link follows the existing held-order cancellation flow. Investigate any unresolved hold.
- Exercise locally with `npm test -- tests/storefront-*.test.ts tests/taxes.test.ts tests/paylink-notify.test.ts`.
  After a build, `FOODHUB_A11Y_PAGES="Ordering page" npm run verify:a11y` runs both languages against local fixtures.
  No restaurant should be activated solely on this evidence.

— signé : Codex (Écran 10) @ Cloud · 2026-12-15 05:23 UTC
