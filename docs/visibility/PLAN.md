# TAKATAK group restaurant marketing and visibility plan

> **2026-12-13: read [`CANONICAL_2026-12.md`](CANONICAL_2026-12.md) first.** It wins over this file where they differ (hours, addresses, prices, names, domains). This file was drafted on 2026-10-09; the corrections listed in section 3 of that file are applied here. Brand names are the October kit names; the canonical names are in section 2 of that file.

Owner's goal (2026-10-09): the strongest possible search visibility and order flow for every brand, managed from the
TAKATAK V1 back end. Built on: `PRESENCE.md`, `NAP.md`, `GBP_CHANGES.md`, `PLATFORMS.md`, `docs/TAKATAK_BRANDS_BRIDGE.md`.
Public facts only; private steps live in Drive "TAKATAK OPS (private)".

> **Pour le propriétaire (résumé).** On répare d'abord les bases (magasins DoorDash en ligne, une seule adresse et un seul
> horaire par cuisine, enseigne ou zone de service pour chaque marque). Ensuite Google, Apple, Bing, Yelp, TripAdvisor et
> Facebook, une marque à la fois, avec les textes déjà prêts. Puis une page de commande par marque (notre page d'abord, puis
> les applications), Skip et Too Good To Go, les annuaires canadiens, les avis et les photos. La publicité
> Google seulement quand les magasins sont en ligne et que les commandes se mesurent.

## 0. Start here (files in this folder)

| Need | File |
|---|---|
| What to work on next, status of every item | `QUEUE.md` |
| Where each brand is found today, per kitchen; findings per brand | `PRESENCE.md` |
| Fixes ranked, owner decisions | this file, §7 |
| Name, address, phone, hours rules; Google's multi-brand rules | `NAP.md` |
| Google profile values, posts, review replies | `GBP_CHANGES.md` |
| Applying to Google, page after page | `GBP_APPLY.md` |
| Ordering platforms and directories | `PLATFORMS.md` |
| Page titles / meta, social bios, structured data, search terms | `SEO_TITLES.md`, `SOCIAL_BIOS.md`, `SCHEMA.md`, `KEYWORDS.md` |
| Order hub page, review kit, photos, Google Ads draft | `ORDER_HUB.md`, `REVIEWS.md`, `PHOTOS.md`, `ADS_PLAN.md` |

## 1. Where we are (2026-10-09)

- 17 brands in this kit (the group has 18 franchises; the 18th, Délices d'Aden, is paused), 2 kitchens in the brand
  config: NDG (6280 Somerled; O'Crêpe 6284) and Saint-Léonard (5839 Jean-Talon E). Two other addresses still show up on
  the web: Hochelaga (3583 Ste-Catherine E, a third location where some brands are present; postal code not settled)
  and 6241 Boul. Léger, Montréal-Nord (the company's tax-file address, not a kitchen).
- DoorDash: every store switched to tablet on 2026-10-08. Most stores are inactive. 5 "not eligible" notices on
  2026-10-08. Poulet Express (NDG) was still on the old POS.
- Google: 7 known profiles (cid) for 17 brands x 2 kitchens. A stale "PPP Pizzeria 24/7 Montréal Nord" listing is still
  copied around the web. No code can edit Google profiles yet (read-only connector).
- Own ordering: Food Hub's public directory feed is on `main`. ON2GO brand pages and the brand sites' store pages are
  built but not merged. No Clover pickup link is set yet. No Skip and no Too Good To Go stores.
- TAKATAK V1: workspaces per brand are planned (setup script ready, waiting for access and a plan per workspace). Social
  and Google connectors only read today.

## 2. Principles

1. **One truth per fact.** Name, address, hours, links are decided once (`CANONICAL_2026-12.md`) and copied
   everywhere; Food Hub Settings → Hours is the hours source.
2. **Google's rules first.** Each brand at each kitchen is either a storefront (own sign + pickup for everyone, address
   shown) or a delivery brand (address hidden, service area). No duplicates, no keywords in names, never "24/7".
3. **Own orders first.** Every link points first to the brand's own order page (Clover through On2GO.CA), then to
   the apps. Prices are Matt's v3 prices (pickup base +15 %, delivery base +20 %): never promise "the counter price".
4. **One agent per account, everything logged.** No two agents in the same Google, DoorDash or social account; every
   change written as before → after.
5. **Measure before paying.** Ads only when stores take orders and the order click is measured.

## 3. Roadmap

### Phase 0: foundations (owner decisions, this week)
- [ ] DoorDash: owner calls about the 5 "not eligible" notices (October; DoorDash work now sits with other agents, see the board).
- [x] Addresses and hours are settled (`CANONICAL_2026-12.md` §1). Still open: the Hochelaga postal code.
- [ ] Storefront (A) or delivery brand (B) (`NAP.md` §1): Matt decided "profiles in pairs, all 18 the same"; Google's multi-brand rule stays a suspension risk. Google Business is parked by Matt.
- [x] "Order online" target: Clover only, through On2GO.CA (decided).
- [ ] Turn on Clover Online Ordering; merge the ordering pages (ON2GO, brand sites); deploy Food Hub `main`.

### Phase 1: the big six profiles (one brand at a time, `GBP_CHANGES.md`)
1. Google Business Profile: claim/verify, name, categories, description, links, attributes, photos, first post.
   Fix stale listings at 6241 Léger (and at Hochelaga only after Matt settles its postal code).
2. Apple Business Connect. 3. Bing Places (import from Google). 4. Yelp. 5. TripAdvisor.
6. Facebook Page + Instagram per brand (one order link).

### Phase 2: ordering everywhere
- One order hub page per brand: our own order page first (Clover through On2GO.CA), then Uber Eats, DoorDash, Skip, Too Good To Go.
- Join SkipTheDishes (no brand there today) and Too Good To Go (end-of-night bags).
- Google "Order online": set the preferred provider to our own page; remove unwanted auto-added providers.
- Optional: DoorDash Storefront for delivery from our own site; Uber Direct / DoorDash Drive for our own orders.

### Phase 3: citations (`PLATFORMS.md` D1)
- Yellow Pages network once (YellowPages.ca, PagesJaunes.ca, Canada411.ca, Canpages.ca), 411.ca, Foursquare, Data Axle,
  then Restaurant Guru, Restaurantji, BBB, Tourisme Montréal.

### Phase 4: content and reputation (weekly, ongoing)
- 1 Google post per brand per week (first 4 ready in `GBP_CHANGES.md`); new dish photos monthly.
- Reply to every review within 48 h (templates ready); ask every customer for a review the same way (QR on the bag,
  never only happy customers, never a reward).
- schema.org on every brand site: Restaurant, address, hours, menu, OrderAction, sameAs (Google cid, Yelp, TripAdvisor,
  Facebook, Instagram).

### Phase 5: paid (only after Phase 0-2)
- Google Ads per brand at a small daily budget (owner's $1/day plan to confirm), local radius around each kitchen,
  late-evening schedule, sending to the brand's order page; conversion = order click + Clover pickup order.
- Meta ads for the strongest 3 brands; Uber/DoorDash in-app promotions only when the store is live.

## 4. What the TAKATAK V1 back end covers today (and gaps)

| Need | In TAKATAK V1 today | Gap |
|---|---|---|
| One workspace per brand, admin over all | Clients, brands, locations, invitations, workspace switcher | Setup script ready (task 20); needs access + a plan per workspace |
| Google profile management | Read-only GBP connector | Write (hours, texts, photos, order link) not built; two GBP code paths to merge |
| Local listings dashboard | Pages exist, data is mock | Connect to real listings |
| Social posting | Connect + read (Facebook, Instagram, TikTok...) | Publishing not built |
| Google Ads | Connect + list accounts | Campaigns, reporting, conversions not built |
| Hours | Not in V1 | Stay in Food Hub (one source) |
| Brand facts on takatak.ca | `/ecosystem` page hidden by rule | Owner decision (bridge note §6) |

## 5. Measuring (monthly, per brand)

Google: profile views, calls, direction requests, order clicks · Orders by channel (own pickup vs each app) · Reviews:
count, average, reply rate · Listings: share with correct NAP · Ads: cost per order.

## 6. Owner decisions (all in one place)
Drive "TAKATAK OPS (private)" > 04 QUESTIONS FOR THE OWNER, plus `docs/TAKATAK_BRANDS_BRIDGE.md` §6.

## 7. Fix list from the presence search (ranked, 2026-10-09)

Built from the per-brand findings in `PRESENCE.md` (web search only). Order = harm today first, then what blocks the next
step. The owner or a logged-in desktop session applies each line, **one account at a time**, logged before → after in
Drive 03 OPS_LOG. Po Poulet NDG (DoorDash 27982486) is out of scope everywhere.

### A. Stale listings that hurt today (old kitchens, wrong hours, weak ratings)
1. **6241 Boul. Léger (Montréal-Nord) is still on the web, but it is the company's tax-file address, not a kitchen.** Matt
   decides, listing by listing, what to mark closed or move to NDG / Saint-Léonard: the Google
   profile behind "PPP Pizzeria ... Montréal Nord" (copied by Wanderlog), the Café Bolon profile that RestoMontreal shows
   in Montréal-Nord with a **2.3 Google rating**, the closed Uber Eats store "Bin Molle Bin Dure", and DoorDash's business
   name that still says Montréal-Nord (through DoorDash support).
2. **Seven Uber Eats stores were created for Hochelaga** (slug ends in `-hochelaga`): PPP Pizzeria, Pi Pita, Pita
   Libanais, Nutrition Shake, Bin Molle & Bin Dure, Gâteaux Montréal, Bolon Café. The slug never changes, so the address
   may already be Saint-Léonard: check each store's address in Uber Eats Manager; fix or close.
3. **Round-the-clock hours shown live** (Uber Eats O'Crêpe; the PPP and Bolon listings). Set the hours of `CANONICAL_2026-12.md` §1 everywhere
   (Food Hub Settings → Hours is the source), one platform at a time.
4. **Check the 7 known Google profiles first** (PPP NDG, OOEUF NDG, Pi Pita NDG, Bin Molle NDG, Café Bolon NDG and
   Saint-Léonard, Nutrition Shake Saint-Léonard): which address, name, hours and rating each shows today. Any one sitting
   on an old kitchen is fixed or closed before new profiles are made.

### B. One address per kitchen (blocks every listing)
5. Saint-Léonard: **5839** Jean-Talon E is the kitchen (decided); 5837 is the head office. Uber Eats stores that show 5837
   (O'Crêpe, O'OEUFS) are to be checked against 5839.
6. NDG: **6280** Somerled; O'Crêpe is **6284** (decided). Copy these to every platform and directory.

### C. Store numbers (DoorDash, Uber Eats)
Several stores for one brand at one kitchen are intentional (owner, 2026-10-10: day and night stores). Never ask a
platform to merge, close or explain them.
7. Po Poulet Saint-Léonard (41950447): the "not eligible" notice first (owner calls DoorDash).
8. Poulet Express NDG: 32501399 was still on the old POS and paused by DoorDash in October.
9. OOEUF Saint-Léonard: Uber Eats store 2e747d04 is not in the config (config has c5585882): add it to the config.
10. OCRÊPE: the Uber Eats store filed under NDG shows the Saint-Léonard address; move it in the config.
11. The other "not eligible" notices (Pi Pita, OOEUF, OOEUF Express NDG): owner calls DoorDash.

### D. Names to settle before any new Google profile (a rename after verification means verifying again)
12. **Spellings (settled, `CANONICAL_2026-12.md` §2):** OOEUF = O'oeuf déjeuner; OCRÊPE = O'Crêpe; Gâteau Montréal =
    Viennoise / Gâteaux Montréal; Poulet Express = **Poulet Express**.
13. **Names that don't match the menu (closed: same menu in all 18, Matt 2026-12-10):** Déjeuner Montréal ("breakfast", menu is casse-croûte); Nutrition Shake (no
    shakes); Place Afrique (no African dishes).
14. **Names at risk:** Mythos & Go (well-known Mythos restaurant: trademark check still open); generic names that cannot rank
    (Pita Libanais, Taco Mexican, Gâteau Montréal; its site `viennoise.ca` points customers to another bakery).
15. **Overlaps in one kitchen (Matt decided: all 18, profiles in pairs; kept as a risk note):** three pizza brands in NDG (PPP Pizzeria, Pizza Inntime, Pizza Algérie): one on Google
    per kitchen, the others on the apps only; Pizza Algérie fits Saint-Léonard better. Poulet Express stays fully
    separate from Po Poulet NDG.

### E. Build order for Google profiles (after A to D)
16. Existing profiles fixed first (item 4), then new ones in this order: OOEUF Saint-Léonard, OCRÊPE, Po Poulet
    Saint-Léonard (once DoorDash clears), Pi Pita Saint-Léonard, then the brands whose names are settled in D.
    Place Afrique last (or never).
17. Each profile: category from `GBP_CHANGES.md`, real photos, the brand's own order page first, first post, review
    replies within 48 h; then Apple, Bing, Yelp, TripAdvisor, Facebook with the same name, address and hours.
