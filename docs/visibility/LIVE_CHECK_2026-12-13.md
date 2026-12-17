# Live check of the brand sites (G1, 2026-12-13)

Read-only HTTP GETs of public pages from this cloud session (browser-like user agent, no login, nothing submitted), plus
public DNS lookups through Cloudflare DNS-over-HTTPS. Taken **2026-12-13 05:20 to 05:35 UTC**. Nothing was changed on any
site or listing. Google Maps, Yelp and other listing sites were not opened (anti-robot walls; Google Business is also
"garé par Matt": nobody touches it without his word).

## 1. The 11 brand sites that answer today

| Domain | Franchise | HTTP | Live title | What its structured data (JSON-LD) says |
|---|---|---|---|---|
| pppmtl.com | PPP Pizzeria | 200 | PPP Pizzeria Montreal \| Pizza, Chicken & Poutine in NDG | 1 Restaurant node(s): 6280 Av Somerled; tel +14509994999; hours none; menu on 0/1; OrderAction on 0/1 |
| popoulet.ca | Po Poulet | 200 | Po Poulet : poulet frit à Saint-Léonard, ouvert jusqu’à 23 h | 1 Restaurant node(s): 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 1/1; OrderAction on 0/1 |
| ooeuf.ca | O'oeuf déjeuner (OOEUF) | 200 | OOEUF : fast food à NDG, ouvert jusqu’à 23 h \| Commander | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 1/2 |
| pipita.ca | Pi Pita | 200 | Pi Pita : shawarma à NDG, ouvert jusqu’à 23 h \| Commander | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 1/2 |
| viennoise.ca | Viennoise / Gâteaux Montréal | 200 | Gâteau Montréal : gâteaux à NDG, ouvert jusqu’à 23 h | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 2/2 |
| bmbd.ca | BMBD (Bin Molle & Bin Dure) | 200 | Bin Molle & Bin Dure : desserts à NDG, ouvert jusqu’à 23 h | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 2/2 |
| tacomontreal.ca | Taco Montréal (Taco Mexican) | 200 | Taco Mexican : tacos à NDG, ouvert jusqu’à 23 h \| Commander | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 1/2 |
| ocrepe.ca | O'Crêpe (OCRÊPE) | 200 | OCRÊPE : crêpes à NDG, ouvert jusqu’à 23 h \| Commander | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 1/2 |
| nutrishake.ca | Nutrition Shake | 200 | Nutrition Shake : salades protéinées à NDG \| Commander | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 2/2 |
| bolon.ca | Café Bolon | 200 | Café Bolon : empanadas à NDG, ouvert jusqu’à 23 h | 2 Restaurant node(s): 6280 Av Somerled, 5839 Jean-Talon E; tel +14509994999; hours 11:00-23:00; menu on 2/2; OrderAction on 1/2 |
| inntime.ca | Pizza Inntime (INN TIME) | 200 | Inntime | no Restaurant JSON-LD |

Reading:
- **Nine of the eleven sites already publish structured data**: eight for both kitchens (NDG 6280 Av Somerled and
  Saint-Léonard 5839 Rue Jean-Talon E), `pppmtl.com` for NDG only and `popoulet.ca` for Saint-Léonard only. All carry the
  canonical phone; the eight two-kitchen sites and `popoulet.ca` publish 11:00-23:00 every day. So the October `SCHEMA.md`
  blocks are a reference to compare against, **not** something to paste over live work (Matt, 2026-12-10: no change to a
  live site without his yes, item by item).
- Gaps seen on the live sites (for Matt to decide, nothing was touched): `inntime.ca` answers but has no title, no
  description, no structured data and no phone (title is just "Inntime"); `pppmtl.com` publishes no hours, no menu and no
  OrderAction in its structured data, and its description is in English while the other sites use French; on `ooeuf.ca`,
  `pipita.ca`, `ocrepe.ca`, `tacomontreal.ca` and `bolon.ca` the OrderAction is present only on the NDG node, not on the
  Saint-Léonard node; `popoulet.ca` takes orders "par téléphone, pour emporter" only and has no OrderAction.
- `ocrepe.ca` publishes **6280** for NDG, while `COMPANY-INFORMATION.md` says O'Crêpe is **6284**: to confirm.
- "breuvage" appears on nine of the eleven sites (not on `pppmtl.com` or `inntime.ca`); "boisson" appears on none of them. No site says "24/7".

## 2. Franchises whose canonical domain is not registered yet

`COMPANY-INFORMATION.md` v3 lists these domains as "à commander" (Matt pays; nothing was bought here). DNS confirms:
none of them exists today.

| Franchise | Canonical domain | DNS today |
|---|---|---|
| Mythos & Go | mythosgo.ca | DNS status 3 A: none |
| Pita Libanais | pitalibanais.ca | DNS status 3 A: none |
| Poulet Express | pouletexpress.ca | DNS status 3 A: none |
| Pizza Algérie | pizzaalgerie.ca | DNS status 3 A: none |
| Place Afrique | placeafrique.ca | DNS status 3 A: none |
| Déjeuner Montréal | dejeunermontreal.ca | DNS status 3 A: none |
| Délices d'Aden (paused 2026-12-09) | deliaden.ca | DNS status 3 A: none |

The hostnames used in the October kit for these brands (`dejeuner.ooeuf.ca`, `pitalibanais.pppmtl.com`,
`mythos.pppmtl.com`, `pizzaalgerie.pppmtl.com`, `pouletpoulet.popoulet.ca`, `placeafrique.bolon.ca`) and the `.ca` spellings
`dejetdiner.ca`, `mythos2go.ca`, `placedafrique.ca` do not exist either. They were replaced in the kit by the canonical
domains above. **Until a domain exists, leave the website field empty on that brand's Google, Apple, Yelp and social
profiles** (Matt's rule: "emplacement du lien laissé VIDE et signalé, jamais inventé").

## 3. Other sites

| Site | Result |
|---|---|
| takatak.ca | HTTP 503 "Site not available" on 4 of 4 tries at 05:24 UTC, also `/api/release`, `/api/health` and `www`. Other agents already report the same outage on the agent board (production host / Coolify side). Not touched here. |
| on2go.ca | HTTP 200, the local-restaurant directory. It uses "breuvage" 8 times but "boisson" still appears 6 times: Matt's rule is "breuvage" everywhere (to fix by the ON2GO owner agent, not touched here). |

## 4. How to repeat this check

`curl -sSL -A "Mozilla/5.0" https://<domain>/` and read `<title>`, the `description` meta tag and the
`application/ld+json` blocks; DNS with `curl -H 'accept: application/dns-json' 'https://cloudflare-dns.com/dns-query?name=<domain>&type=A'`
(`Status 3` = the name does not exist).

## 5. Re-check on 2026-12-14 (13:36 UTC): nothing changed

Same read-only method as section 4, repeated one day later. Result: identical to sections 1 to 3.
- The 11 brand sites still answer HTTP 200 with the same titles, the same addresses (6280 Av Somerled for NDG, 5839 Rue
  Jean-Talon E for Saint-Léonard, `pppmtl.com` NDG only, `popoulet.ca` Saint-Léonard only) and the same phone in their
  structured data. `inntime.ca` still has only the title "Inntime" and no structured data.
- "24/7" appears on none of the 11 sites and "boisson" on none; "breuvage" is on nine of them.
- The seven canonical domains (`mythosgo.ca`, `pitalibanais.ca`, `pouletexpress.ca`, `pizzaalgerie.ca`, `placeafrique.ca`,
  `dejeunermontreal.ca`, `deliaden.ca`) still return DNS `Status 3` (do not exist). Nothing was bought.
- `takatak.ca` still answers HTTP 503 "Site not available".
- The `ocrepe.ca` NDG number (6280 live, 6284 in `COMPANY-INFORMATION.md`) is still the same open question for Matt.

Nothing was changed on any site or listing, and no login was used.

— signé : Claude (Google/DoorDash session) @ Claude Code cloud · 2026-12-14 13:38 UTC
