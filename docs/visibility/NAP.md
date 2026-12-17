# NAP standard: one name, one address, one link per brand and kitchen

Every listing (Google, Apple, Bing, Yelp, TripAdvisor, 411, Pages Jaunes, Facebook, delivery apps, our own sites and
schema.org) must show **exactly the same name, address and website** for a brand and kitchen. Mismatches split ranking
signals and trigger Google suspensions. Status: **canonical values applied 2026-12-13** (`CANONICAL_2026-12.md`). Public facts only.

## 1. Google's rules for several brands in one kitchen (read first)

Summaries of Google's guidelines (2022 update, still described the same way in 2025):
- **Co-located brands with in-person pickup**: each brand needs **its own permanent signage** at the address, and shows the
  address only if it offers pickup to all customers.
- **Delivery-only brands**: eligible if they have **distinct branded packaging and a distinct website**; they must **hide
  the address** and list **service areas** instead.
- **Several brands at one address** go through **extra verification**.
- A kitchen may manage each brand's profile once the brand has authorized it.

Sources: [Search Engine Land, 2022](https://searchengineland.com/google-now-allows-virtual-food-brands-to-have-google-business-profiles-385012),
[Whitespark](https://whitespark.ca/blog/are-virtual-kitchens-eligible-for-a-google-business-profile/). Check Google's own
[guidelines page](https://support.google.com/business/answer/3038177) before applying (this session cannot open it).

What this means for us (owner decides per brand and kitchen):
- **A. Storefront brand** (sign on the building + pickup counter open to everyone): show the address, normal listing.
- **B. Delivery-and-pickup brand without its own sign**: hide the address, set service areas (NDG, Côte-des-Neiges,
  Hampstead, Westmount... / Saint-Léonard, Anjou, Montréal-Nord, Rosemont...), keep its own website and packaging.
- Never two visible listings with the same name at the same address. Never keywords in the name.
- Eleven brand sites are live and six are not registered yet (`CANONICAL_2026-12.md` §2); a brand's own site helps both A and B.

## 2. Kitchens and addresses (canonical, `CANONICAL_2026-12.md` §1)

| Place | French (Canada Post style) | English | Note |
|---|---|---|---|
| NDG | 6280, avenue Somerled, Montréal (Québec) H3X 2B6 | 6280 Somerled Ave, Montreal, QC H3X 2B6 | **O'Crêpe: 6284** (same street, its own number). Some DoorDash stores use 6284 for other brands: check each against 6280. |
| Saint-Léonard | 5839, rue Jean-Talon Est, Montréal (Québec) H1S 1M4 | 5839 Jean-Talon St E, Montreal, QC H1S 1M4 | 5837 is the company head office at the REQ and Délices d'Aden's address, not the kitchen. |
| Hochelaga | 3583, rue Sainte-Catherine Est, Montréal (Québec), postal code **not settled** | 3583 Sainte-Catherine St E, Montreal, QC, postal code not settled | A third location where some brands are present. H1W 2E6 (`COMPANY-INFORMATION.md`) vs H1W 3E4 (Drive index): enter nothing on a Hochelaga profile until Matt decides. |
| 6241 Léger (Montréal-Nord) | 6241, boulevard Léger, Montréal (Québec) H1G 6K8 | 6241 Léger Blvd, Montreal, QC H1G 6K8 | The company's tax-file address and first-contract address, **not a kitchen**. Old listings there (an Uber Eats store closed since 2023, a stale "PPP Pizzeria 24/7 Montréal Nord" page, a suspended Google profile) are stale: Matt decides what to do with each. |

Postal code and city stay exactly as above on every platform (Montréal with the accent in French, Montreal in English).

## 3. Names

- Use the brand name exactly as in the brand config (`PPP Pizzeria`, `OOEUF`, `Pi Pita`, `Gâteau Montréal`...). No
  neighbourhood, no keywords ("best pizza", "delivery", "24h") in the name. A neighbourhood descriptor is allowed only if
  it is on the sign.
- Delivery apps today use suffixes such as "(NOTRE-DAME-DE-GRÂCE)", "HOCHELAGA", "Montréal-Nord", "Express": align them
  later, one platform at a time, through each platform's own support.
- Spellings are settled: see `CANONICAL_2026-12.md` §2 (O'oeuf déjeuner, O'Crêpe, Viennoise / Gâteaux Montréal, Poulet
  Express, Mythos & Go...).

## 4. Phone, website, order link

- Phone: **450-999-4999** for every restaurant (the business line, never a person's mobile).
- Website: the brand's canonical domain (`CANONICAL_2026-12.md` §2), https, same URL on every platform. Where the domain
  is not registered yet, leave the website field empty.
- Order link: Clover only, through On2GO.CA (decided). Delivery
  apps link to their own store page. Po Poulet NDG (DoorDash 27982486) is never linked.

## 5. Hours (canonical, decided by Matt)

**11:00-23:00 every day** for every brand and kitchen, except **PPP Pizzeria at NDG (6280 Somerled): 16:00-3:00 every day**
(never 11:00-23:00 there). Pi Pita NDG is 11:00-23:00 (Matt, 2026-12-09). Source in the system: Food Hub Settings → Hours,
which already pushes hours to the delivery apps. Never "24/7". Google Business is parked by Matt: apply nothing there
without his word.
