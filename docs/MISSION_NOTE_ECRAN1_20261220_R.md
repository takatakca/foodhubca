# ÉCRAN1 — Mission note R — 2026-12-21 05:47 UTC (00:47 EST) — FoodHub RECOVERED (hold stays); access gap proven

Orders recorded: Matt's 00:37 EST order (never idle; finalize all GitHub projects, 92 per Matt; prove the access gap without inventing). Hard bans unchanged (no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change). Orders NO-GO; single register NDG [NDG register id withheld], never [read-only merchant id withheld].

## Access gap, proven (not invented)
- Matt: 92 projects. This session's GitHub scope (system rule) lists 24 repos; I inventoried exactly those 24 in note Q.
- GitHub search `org:takatakca` returns total_count=95 repos (05:42Z). `list_repos` (the "what add_repo can attach" list) returned a full list (has_more=false) with many more than 24, all "can_push": true, e.g. POPOULET.CA, cake-concierge, PIPITA.CA, POULETEXPRESS.CA, OCREPE.CA, on2goca, 1lv-marketplace-hub, promohavanaca, NUTRISHAKE.CA, MIELAISSA.CA, compassion-connect, r2fca, GLOBESECURE.CA, droneair, EMPLOIDIRECT.CA, SEDITION, ocarinaspa, BESOINAVOCAT.CA, ACTIONAVOCAT.CA, flexsca, BMBD.CA, TACOMONTREAL.CA, revers-canada-hope, pitalibanais.ca, ON2GO-CLOVER, rentautoca, MYTHOS2GO.CA, c4sino, DEJETDINNER.CA, co-work.ca-montreal-launch, haste-mart, r2neet, CUBARESORT.CA, assurance-6241, BEH4VIOR, SC4NNER, ahmverdunca, CCC-CANADIEN-CONNEXION-CUBA, seditionstyleca, isexy, Alkao.ca, CRYPT4, festiiceca, menus-et-feuilles-de-prix, cubafoodca, INNTIME.CA, VIENNOISE.CA, BOLON.CA, deli-aden-online, PLACEDAFRIQUE.CA, PIZZAALGERIE.CA, pppmtl, TAKATAKSTUDIO, LOCACTIF.CA, LIVEID-TAKATAK, C4PCUT, TAKATAK-Intelligence-OS, OOEUF.CA, taxichambly, golden-stream, RAMASSEDEBRIS.CA, takatak-doordash-operations, MONITOR, cuban-coin-cad, DOMINICFINANCE, QUADROHOLDING, SEDITIONSTYLE, COSTA-CHAMBLY, skip-platform-reference, takatak-platform-reference, R2NETTEEMAIL.
- So the gap is access scope: the system rule says "Don't read or write any other repository: those calls are denied." Org-level listing is refused: "This GitHub API path is not available: sessions are bound to their configured repositories." Attaching more repos via add_repo is a session-scope change I have not made without Matt's explicit say-so for each; org PR search shows 34 open PRs org-wide (note O), of which only 6 are in my 24.

## FoodHub RECOVERED (VPS2 migrated by Contabo) — verified, not "stable" yet
- 05:42:35Z–05:44:13Z: 12-round series, 36/36 requests HTTP 200 (/api/health, /api/release, /hub; 0.16–0.78 s).
- /api/health at 05:42:35Z: ok; database, sync, watchtower, recovery, inbox, clover, console = ok (7/7).
- Served release (/api/release): c2c4a1bf4056a0900c88a482ea32557699826503 (the #416 merge), NOT main 74c113c8 (#417). So #417 is merged but NOT live; no deploy by me.
- `npm run verify:live` (read-only, exact SHA c2c4a1bf) at 05:44Z: 6 PASS — exact deployed SHA, public directory, health ok, /login, anonymous /api/foodhub/orders denied, https://foodhub.on2go.ca at commit c2c4a1bf.
- flexs.ca 200, qmaps.ca 200, takatak.ca/api/health/ready 200 at 05:42Z: the VPS2 outage is over for all three apps. Previously flapping pattern: no stability claim until a 30-minute zero-non-200 series.
- Cause of the outage: still NOT proven. Contabo said it migrated VPS2 to another host; what failed before (memory exhaustion, guest/network, host) remains unmeasured; per-container RSS, swap/limits, second write source, Skip/Uber/DoorDash apps in virtual screens: not verifiable from here.
- HOLD stays: no merge/deploy of #418/#419/#420 (CI green: verify/Crash replay/image; public-release-proof now judged against live c2c4a1bf vs PR base). Orders NO-GO.

## Other PRs (live 05:42Z)
- qmaps #500 draft (118768c6): qmaps.ca back; /api/v1/release sha 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396 (old); /api/v1/collections = 404 {"error":"Introuvable"}; /api/v1/health ok. Production API still lacks collections routes; needs deploy of qmaps main (439fb2e2) first. Not merged.
- academytakatak #14 draft (9c439933): unchanged, owner decision. takatak-v1 #678 draft (64eb087a, updated 05:34Z): do-not-merge until #675 receipt. Merged/closed by me: 0.

## TAKTAK_DONE
Not written (not finished).

## Blockers word for word
- "Don't read or write any other repository: those calls are denied."
- "This GitHub API path is not available: sessions are bound to their configured repositories."
- "Restore host headroom before rollout."
- "An authorized operator is needed for both and for merchant verification."
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-21 05:48 UTC
