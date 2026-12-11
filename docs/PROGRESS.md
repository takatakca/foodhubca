## 2026-12-11 12:05 HNE — Finalisation FoodHub multicanal — NON FINALISÉ

Main `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6` est la fusion documentaire #352 au-dessus du code applicatif `ca6b6ac1`. CI exacte #48732330218 SUCCESS. Dernière image publiée main #48687795192 SUCCESS sur ca6b6ac1 ; image PR #352 ≠ publication main. Déploiement Actions historique #48732208428 SKIPPED par `false &&`, volontairement pour laisser Coolify GitHub App comme unique producteur. Verify programmé #48812040825 SKIPPED, opt-in absent. Run manuel #48727127033, tentative 3 à 11:14 HNE, puis nouvelle tentative 4 / job #150149383324 à 12:05:15 HNE : `/api/release` retourne encore `7aaee93`, pas le code attendu `ca6b6ac1`; les deux jobs s'arrêtent avant `/api/health`.

Dernière preuve publique directe disponible (11:15–11:16 HNE) : release HTTP 200 trois fois, SHA `7aaee938...` trois fois ; health 200 et 7/7 trois fois ; directory 200, login 200, commandes anonymes 401 ; CORS non mesuré. Elle prouve un site accessible et sain à cet instant, mais un code en retard. Le contrôle distant de 12:05 HNE confirme le décalage de version, mais ne mesure pas la santé HTTP.

Portes encore ouvertes : Coolify natif/queue/build/conteneur/proxy ; 0/18 écrans (1 appareil) ; Uber 0/7 OK, 7/7 invalid_scope/eats.store ; DoorDash same-integration re-apply propriétaire seulement ; Skip JET/posLocationId à confirmer ; ticket physique Clover absent ; #333 SMTP-only/ES/FR-EN encore brouillon. Google Drive = DISABLED_BY_ADMIN, installation impossible, aucune synchronisation.

**Next owner/operator:** ouvrir la ressource Coolify FoodHub existante dans la session déjà authentifiée, inspecter webhook GitHub App, Deployments/queue, build, SHA/digest du conteneur, healthcheck et proxy ; attribuer la cause, puis utiliser uniquement le mécanisme natif existant. Ensuite vérificateur GET au SHA réel depuis un hôte réseau valide et preuves de chaque porte. Détails/actions exacts : [note de relève](FOODHUB_FINALISATION_RECHECK_20261211.md), PR documentaire [#353](https://github.com/takatakca/foodhubca/pull/353) (DRAFT, CI de la dernière tête à contrôler).

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 11:56 HNE

---

# Food Hub: progress log and task board

## 2026-12-10 — Public pages no longer present Uber Eats as live by default (`fix/live-platforms-default-none`)

- Go-live checklist step N.4. `FOODHUB_PUBLIC_LIVE_PLATFORMS` unset used to mean "uber", so the public Uber Eats page
  was indexed with no « en certification » note while Uber still refuses the production scopes (sync of 2026-12-10
  15:20 UTC: 7/7 stores `invalid_scope`, `eats.store` not granted). Production check before the change, read only:
  `/hub/integrations/uber-eats-clover` served `index, follow` without the note.
- Change: unset or empty now means **no** platform is live (fail closed). A platform is presented as live only once it
  is listed, e.g. `FOODHUB_PUBLIC_LIVE_PLATFORMS=uber` in Coolify the day Uber grants production access. Code:
  `lib/foodhub/pricing.ts` (`livePlatforms()`); comments in `lib/foodhub/public-hub.ts`; `docs/FOODHUB.md`.
- Effect once deployed: the Uber Eats page shows « Intégration en cours de certification avec Uber Eats. », is
  `noindex`, and leaves the sitemap and `llms.txt`; the console's integration catalog shows Uber as in certification.
  No order, webhook, menu or Clover path reads this switch.
- Tests: `tests/public-hub.test.ts` (default = none, the "nothing listed" page and landing text, sitemap and llms.txt
  with and without `uber`); `tests/integrations-catalog.test.ts` and `tests/public-hub-tour.test.ts` unchanged, green.

— signé : Claude (checklist ON2GO) @ Claude cloud · 2026-12-10

## 2026-12-08 — Customer journey walked end to end; three defects fixed (`fix/customer-journey-proof`)

- Method: demo build in memory mode with every outside service replaced by a local stand-in, walked in a real browser
  (Playwright), French and English, phone (375 px) and desktop: ordering page → options → cart → pay at pickup →
  tracking; online payment up to the Clover payment page (stand-in); operator sign-in → order board → kitchen screen →
  seen → ready → handed over, with the customer's tracking page following; platform order accept → Clover; public pages.
- Result on `main` before the fixes: the customer and kitchen paths pass in all four combinations, with no console
  error, failed request or phone overflow. Three defects:
  1. **Website orders invisible in the console** when an ordering page is live but own delivery and the phone line are
     off: no "Direct orders" link, and `/direct` said "own delivery is off". Such orders showed on the kitchen screen
     only, and an order waiting for online payment could not be seen or cancelled. Fixed: a live ordering page opens
     the direct-orders board (without the courier tools).
  2. **`<html lang>` of the ordering and tracking pages** followed the console's language cookie instead of the page
     (`?lang=en` rendered `fr-CA`). Fixed in `proxy.ts` (same header the public site uses).
  3. **Unknown or switched-off ordering address** showed the framework's bare English 404. Fixed:
     `app/commander/not-found.tsx`, in the page's language, inside the storefront shell.
- Tests: `tests/console-nav.test.ts`, `tests/public-directory.test.ts`, `tests/public-hub.test.ts`, and a new section
  at the end of `scripts/foodhub-e2e.mjs` (4 of its checks fail on the previous build, all pass now).
- Checks: typecheck, lint 0 errors, 3 105 unit tests, `next build --webpack`, `verify:foodhub` 658 passed, 0 failed.
- Production, read only: release `ee67a13`, health all `ok`, `/login`, `/hub`, `/legal/privacy` render; no ordering
  page is live there (`/commander/sitemap.xml` is empty), so nothing was ordered and nothing could be.

— signé : Claude (epic-tesla/journey) @ Claude Code cloud · 2026-12-08 06:25 UTC
## 2026-12-08 — Tools around screen capture (`feature/screen-capture-tools`)

- **Calibration** (`SCREEN_CALIBRATE=1` on the relay host, off by default, needs the owner's switch): the agent prints
  the address and the SHAPE of each JSON answer of the signed-in merchant window, never a value. A capture rule can be
  written from that log without copying customer data.
- **End-to-end test with the real agent** (`tests/screens-relay-capture-e2e.test.ts`): fake platform page → agent →
  Food Hub's own routes (memory mode, Clover mocked) → one Clover order; a reload and an agent restart add none.
- **Stores → Platform screens** shows per screen whether capture is on and the last order it entered (real data only).
- **Relay kit:** the generated compose passes `SCREEN_ORDER_RULES` / `SCREEN_CALIBRATE` to every web agent and mounts
  `capture/` read-only; `setup.sh` creates the folder. One-command start and the switches: `docs/PLATFORM_SCREENS_RELAY.md`.
- **Defects fixed:** the agent image did not copy `order-capture.mjs` (a rebuilt web agent would stop at start, for
  every screen); the agent read the owner's switch only once at start (turning capture off in Coolify did not stop the
  reading, and a Food Hub that was unreachable at start left capture off until a restart); capture kept the platform
  the host was installed with after Food Hub reassigned the screen; two answers of one page carrying the same order
  were both sent.
- Not done, needs a signed-in screen: no rule is shipped, and no real platform page was read.

## 2026-12-08 — Platform connections told from facts; built-in brand logos (`feature/connections-and-logos`)

- **Settings → Platforms & Clover.** Each platform card now reads from facts (`lib/foodhub/channel-connection.ts`): API
  keys, webhook secret, live switch, stores linked to a kitchen, last order. A checklist shows each one, and one
  **next step** names the setting or the screen. Defects fixed:
  - "Live" was shown as soon as the keys and the live switch were set, with no store linked and no order ever received.
    Now: "Keys ready · no store linked", "Ready · no order received yet", "Live · no order in 7 days", "Live".
  - A platform listed in `FOODHUB_VIA_CLOVER` read "Linked through Clover" even with Clover not connected. Now a red
    "Through Clover · Clover not connected" with "Connect Clover first".
  - Keys set but no webhook secret: was "Live"; now "Cannot receive orders" (every webhook would be refused).
  - A missing value to give the platform said "Not generated — run npm run setup", also for
    `SKIP_ONBOARDING_HMAC_SECRET`, which setup never creates, and on a hosted server where setup does not exist. Now the
    card names the setting and says whether Food Hub creates it at start-up or the host must set it.
  - Order Relay with no `FOODHUB_RELAY_SECRET`: the page showed `?token=••••••••` as if a token existed (the relay
    refuses every order). Now a red banner and the address without a token.
  - The store list failing to load no longer reads as "no store": the card says the status could not be read.
- **Brand logos.** Eight of the owner's logo files ship in `public/brand-logos/` and show wherever a brand mark shows,
  for a brand with no logo saved in Look (`docs/BRAND_KIT.md` "Built-in logos"). A saved logo still wins. Business →
  Brands lists the active brands with no logo, one click to upload.
- Tests: `tests/channel-connection.test.ts`, `tests/brand-logos.test.ts`.

— signé : Claude (epic-tesla/connections) @ Claude Code cloud · 2026-12-08
## 2026-12-08 — Automatic order capture from a platform screen (`feat/screen-order-bypass`)

- Owner's directive 2026-12-07: an order that lands on a platform screen goes to Food Hub, then Clover.
- New `POST /api/foodhub/screens/orders` (relay agent's token): each captured order follows the hand-entry path
  (Clover order, paid with the platform tender, ticket requested), once; what cannot be placed is kept as unparsed.
- Agent 1.4.0 reads the JSON a signed-in web screen loads, by rules written from a real screen (none shipped).
- **Off by default**: `FOODHUB_SCREEN_CAPTURE_CHANNELS` (Coolify) and `SCREEN_ORDER_RULES` (relay host). Platform-terms
  risk stated in `docs/PLATFORM_SCREENS.md`. Not live-tested on a platform: no relay host runs and no screen is signed in.
- Checks: typecheck, lint, 3113 tests, webpack build, `verify:foodhub` 650/650.

## 2026-11-18 — Full diagnostic, batch 1: security, English Reports, kitchen lock, privacy (`claude/busy-cannon-5spy86`)

- Owner (2026-11-18): "full diagnostic … fix all the issues". Method: `npm audit`, lint, typecheck, all tests,
  `verify:foodhub`, open issues/PRs, the task queue, then a **browser crawl of all 64 console pages in French and
  English** on the demo build (owner session): HTTP status, crashes, page errors, 5xx, mixed number formats.
- Crawl result before fixes: 0 HTTP errors, 0 crashes, 0 failed requests. Found: English Reports showed French money
  ("857,02 $"), French Reports showed raw "69.97%", `/kitchen/lock` threw React hydration error #418 on every load.
- Fixed: chart kit formatters take the console locale (`fmtMoney`, `fmtInt`, `compactMoney`, new `fmtPct`); every
  call, every formatter passed by reference and every raw percentage on Today / Sales / Customers / Operations / Money.
  Lock-screen clock rendered client side. "Lock" on Settings → Devices uses the shell's sign-out (clears drafts).
  Next 16.4.6 + eslint-config-next 16.4.6 + vitest 4.1.12 + dev-tool advisories: `npm audit` 14 → 0 (npm 10's
  `npm audit fix` crashes on the vitest peer set; npm 11 resolved it; the lockfile installs cleanly with npm 10).
  `vitest.config.mts`. Lint 1 warning → 0. Owner's sign-in address removed from three public docs.
- After: crawl clean in both languages (only the expected 403 "not a kitchen tablet" on `/kitchen/lock`), 2 096 tests,
  `next build` first try (no more security stop), `verify:foodhub` all passed.
- Not code (owner): Clover default "Sales Tax" 0.14975 % to remove in the Clover dashboard (already flagged per
  order); brand addresses in COMPANY-INFORMATION.md are public business contacts (decide if they stay).

— signé : Claude (busy-cannon, Claude Code cloud) @ cloud · 2026-11-18

## 2026-11-18 — Public site v2: TAKATAK Food Hub, real console stills, SEO (`claude/busy-cannon-5spy86`)

- Owner (2026-11-18): the public site must be professional and sellable. Live /hub still said "ON2GO.ca" (and its share
  image "ON2GO Hub"); its hero was a drawn mockup and several sections said the same thing twice.
- **Brand** per docs/POSITIONNEMENT_ON2GO_FOODHUB.md (2026-11-09, replaces the "ON2GO.ca" name of 2026-10-17): every
  public page, title, FAQ, JSON-LD and llms.txt says **TAKATAK Food Hub**; On2GO appears only as the local restaurant
  directory Food Hub connects to (Montréal section, footer, a landing FAQ). Titles end with "| TAKATAK Food Hub" (≤ 60).
- **Landing** rebuilt around real stills of the console (local demo build, fictional data, Po Poulet off):
  orders board (hero), kitchen screen + new-order pop-up, Today, Sales and trends, the pickup ordering page.
  Words: `lib/foodhub/public-hub-tour.ts`; component: `components/public-hub/landing-tour.tsx`. Removed: the drawn
  device, sparkles, motion toggle and the duplicate showcase sections (`landing-showcase.tsx`, `public-hub-showcase.ts`).
- **Calls to action**: until the App Market link is set, "Demander une démo" opens a pre-filled email to the support
  address (support page when none); the review status sits under it. Never a button that does nothing.
- **SEO**: new descriptions (FR-CA / EN-CA) with the three platforms; SoftwareApplication gets `screenshot`
  ImageObjects; Organization is TAKATAK; new share images (`scripts/hub-og.mjs` → public/og/hub-{fr,en}.png);
  `/hub-media/` is public, indexable, in robots.txt, cached a day (next.config.mjs headers).
- Stills pipeline: `scripts/hub-shots.mjs` (needs the promo-reels demo server, PR #140) → `scripts/hub-media.mjs`
  (WebP 1280/768, ~800 KB for all 22 files) → `public/hub-media/`.
- Tests: `tests/public-hub.test.ts` (rebrand, screenshots in JSON-LD, /hub-media public), new
  `tests/public-hub-tour.test.ts` (files on disk, alts, sizes, lazy/eager, banned words, static CSS).
- Seen while capturing (not fixed here): on /insights in English, money shows French formatting ("829,25 $").

— signé : Claude (busy-cannon, Claude Code cloud) @ cloud · 2026-11-18

## 2026-11-05 — DoorDash store list: the 5 missing businesses (24 stores) added (`fix/doordash-store-list`)

- Read in the DoorDash merchant portal (owner signed in himself, read-only): the group has 19 businesses; 5 had no store
  in `data/actual/platform-stores-doordash.json`: Dejeuner & Dinner (6), Pita Libanais (5), Poulet Poulet (4),
  Po Poulet — business "Po Poulet Montréal", not the protected Po Poulet NDG business — (5), Crèmerie Bin Molle Bin Dure,
  2nd business (4). Kitchen from the address: 6280 Somerled → NDG_MAIN, 6284 → NDG_6284, 3583 Sainte-Catherine E →
  HOCHELAGA, 5837/5839 Jean-Talon E → SAINT_LEONARD.
- Statuses as the portal shows them: 19 inactive, 4 "Operations suspended", 1 active (closed). "Operations suspended"
  now shows as **paused** on the store grid (was unknown).
- Three store names point to another kitchen than their address (two "HOCHELAGA" chicken stores at 5839 Jean-Talon,
  one "ST LÉONARD" ice-cream store at 6280 Somerled): filed by address; the owner confirms.
- The DoorDash portal shows "Your payout failed — incorrect or missing bank info" (not touched: owner).
- Test: `tests/scope.test.ts` (19 businesses; paused / closed / deactivated cells).

## 2026-11-05 — Platform screens: "Clover" button — a screen's order typed in, paid in Clover, printed (`feature/clover-reentry`)

- Owner: platform orders must ring and print on Clover, already paid, with the platform's name and the order's details;
  none of Uber Eats, DoorDash or Skip prints on Clover by itself. Until the platforms approve Food Hub's APIs, a person
  types the order from the screen (the screens are never read by software: platform terms).
- Each screen tile gets a **Clover** button → form: store (brand), platform order number, customer first name,
  delivery / pickup, dishes from the brand's menu at the platform's price (markup and per-item overrides), options,
  per-dish and order notes, or a dish not in the menu with the price the screen shows.
- `lib/foodhub/screen-entry.ts` + `GET/POST /api/foodhub/screens/:id/entry` (`orders:act`, location scope): the normal
  pipeline creates the Clover order (lines linked to the Clover inventory, platform order type), accepts it, records it
  **paid at once** with the platform tender, prints the ticket. New `viaHub: 'screen'`: the platform is never called
  (accept / ready / cancel are no-ops toward it; cancel closes the Clover copy, already paid → "refund in Clover" alert).
  Same order number twice → 409, nothing printed twice. Refused: platform linked through Clover, protected stores
  (Po Poulet NDG), other-platform screens. Docs: PLATFORM_SCREENS.md, ORDER_SCREENS_RESCUE.md (decision 1 built).
- Tests: `tests/screen-entry.test.ts` (10).

## 2026-10-30 — Security: nodemailer / mailparser addressparser advisories cleared (`fix/nodemailer-addressparser-advisory`)

- Defensive audit of Food Hub + QCMEV (owner asked « no one can hack us? »). No committed secrets, no unauthenticated
  admin route, storefront re-prices server side, 66 HMAC/signature checks, sign-in throttled, QCMEV refuses to start on
  a weak secret and refuses PROD without an HSM key + certification number. Production `npm audit`: QCMEV 0; Food Hub
  had 1 moderate (nodemailer / mailparser).
- Fix: `mailparser` 3.9.32 → 3.14.1 (advisory's recommended version, not a major bump) and `nodemailer` `^10.0.16` →
  `^10.1.6`, which npm dedupes to a single top-level 10.3.1 (the nested 10.0.13 under mailparser is gone). Clears
  GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w and GHSA-85x2-q946-cp5h (crafted recipient addresses mis-split by
  addressparser so mail reaches an address the header does not name). Outbound email only.
- Lockfile touches mailparser, nodemailer and mailparser's own sub-deps only; no other production package moved.
- Checks: `npm run typecheck` OK, `npm run lint` 0 errors (1 pre-existing warning), `npm test` 1861 passed + 11
  skipped, `npx next build --webpack` OK. `npm audit --omit=dev`: 0 vulnerabilities. The remaining full-audit items are
  dev-only (vitest/vite/braces) and never reach the running server.
- Out of scope by owner's instruction: the public-repo private-data cleanup (QCMEV `docs/revenu-quebec/`) — the owner
  will do that themselves. — signé : Claude (session 01QsaHwL) @ Claude Code cloud · 2026-10-30 03:25

## 2026-10-30 — Crash replay on a real Postgres: kill the server mid-order, the order is replayed exactly once (`test/crash-replay-postgres`)

- MASTER PLAN Phase 1 acceptance ("killing the server between receiving an order and processing it loses nothing; the
  order is replayed") is now proven in CI: job **Crash replay (real Postgres)** in `.github/workflows/ci.yml` —
  `postgres:16` service, Supabase roles first (`scripts/e2e/supabase-roles.sql`: anon, authenticated, service_role with
  BYPASSRLS, authenticator LOGIN, Supabase default grants), then `supabase/INSTALL_ALL.sql` unchanged, then
  `postgrest/postgrest:v12.2.3` with a random JWT secret per run; the service_role JWT is made with `node:crypto`
  (`scripts/e2e/postgrest.mjs service-jwt`) and a tiny proxy strips `/rest/v1` for supabase-js. About 2 minutes.
- `npm run verify:crash` (`scripts/foodhub-crash-e2e.mjs`), 25 checks: (1) a signed Uber Eats order webhook gets its 200,
  the entry is held in "processing" by the test delay hook, the server's process group gets SIGKILL (`taskkill /F /T`
  on Windows), nothing reached the kitchen; restart on the same database → the restarted server's own recovery timer
  replays it: exactly ONE order row (accepted), ONE Clover order, ONE kitchen ticket, ONE Uber accept, no
  `duplicate_delivery`, no unique-key error; (2) an order processed live, then kill + restart → nothing processed again.
  Without a database it prints SKIP and exits 0 (no Docker on the owner PC).
- Test-only hooks `lib/foodhub/e2e-hooks.ts`: `FOODHUB_E2E_PROCESS_DELAY_MS` (hold an entry after "processing") and
  `FOODHUB_E2E_INBOX_STUCK_MS` (3 s instead of 2 min in the check), honoured only with `FOODHUB_E2E=1` and a run-time
  `NODE_ENV` of test/development (read through a computed key: `next build` inlines the literal), refused with one
  warning otherwise. `lib/foodhub/inbox.ts` reads the stuck time through `stuckMs()`. `tests/e2e-hooks.test.ts` (7):
  production ignores both with exactly one warning per variable, the inbox keeps its 2-minute rule and never waits.
- `scripts/e2e/platform-mock.mjs`: the simulated platforms + HTTP helpers moved out of `scripts/foodhub-e2e.mjs`
  unchanged (the 3 values a check flips live on `mockState`), shared by both scripts. verify:foodhub check lines in CI are
  identical to PR #130's run on 599be91 (697 lines, 643 passed, 0 failed).
- `ci.yml` also runs on pushes to `test/**`. Docs: `docs/CRASH_REPLAY_E2E.md`; `docs/MASTER_PLAN_STATUS.md` Phase 1
  acceptance and next step 9 marked done.
- Checks (owner PC, Windows, 2026-10-30): `npm run typecheck` 0 errors · `npm run lint` 0 errors (1 old warning,
  settings/devices/page.tsx) · `npm test` 2016 passed, 1 failed, 6 skipped — the 1 is `tests/screens-relay-setup` (POSIX
  file mode on NTFS, Windows-only, file untouched) · `rm -rf .next && npx next build --webpack` exit 0 · `verify:foodhub`
  (ports 4977/4978) 643 passed, 0 failed · `verify:crash` locally: SKIP (no database). CI run 41085220156 on 96a50ef:
  verify (unit tests, build, verify:foodhub 643/0) green, Crash replay (real Postgres) green 25/25.
- Independent review (0 blocker, 0 major, 2 minor), both fixed: (1) the MASTER_PLAN_STATUS row said "killed
  mid-processing"; it now names the two kill points the check covers (after the inbox save and before processing; after
  processing) and says a stop in the middle of the pipeline is unit-tested only. `docs/CRASH_REPLAY_E2E.md` adds that a
  future kill point after the order row is stored needs `FOODHUB_E2E_INBOX_STUCK_MS` above `RESUME_AFTER_MS` (90 s);
  (2) the "one warning per variable" test used `toBeLessThanOrEqual(1)` (passed with no warning at all): it now loads a
  fresh module and asserts exactly 1 warning per variable (checked: removing the `console.warn` makes it fail).
- No migration, no production env, no deploy change.
## 2026-10-30 — Review fix: reduced-motion alarm exception keeps only the ring (`feature/a11y-axe-check`, PR #136)
- Review finding (major, confirmed): with the console’s own "Moins d’animations" setting on a phone (system motion normal),
  the alarm exception made whatever animation the new-order sheet carried loop; below 640 px that is its entrance `rise`,
  so the whole sheet slid and faded every 1.4 s. Fix (`app/globals.css`): the exception sets `animation-name: ring` and
  only applies from 40rem (`sm`, where `sm:animate-ring` shows the ring), for the system and the console setting.
- Review finding (minor, fixed): `npm run verify:a11y` counted any animation on the alarm as the ring and only tested the
  system setting at desktop size. It now runs both settings (system `prefers-reduced-motion`; console `takatak.display.v1`
  → `html[data-motion=reduce]`, checked to be applied) at phone and desktop size, and accepts only keyframes `ring` on
  the alarm (required at desktop size on the alert pages). On the old build it fails: `rise` on the alert, console reduce,
  phone, both alert pages. Quick guard in `npm test`: `tests/a11y-reduced-motion-css.test.ts` (fails on the old CSS).
- Checks (owner PC, Windows): typecheck 0 errors · lint 0 errors (1 old warning, settings/devices) · `npm test` 2011
  passed, 3 failed (`tests/screens-relay-setup` + `tests/screens-relay-windows`, Windows-only, untouched; the two windows
  ones pass alone) · `rm -rf .next && npx next build --webpack` exit 0 · `verify:a11y` passed (22 scans 0 violations,
  reduced motion 44/44) · `verify:foodhub` (5941/5942) 643 passed, 0 failed.
— signé : Claude Opus 5.5 (a11y-axe fixer, sub-agent of « Food delivery provider integration ») @ Claude Code desktop · 2026-10-30
## 2026-10-30 — Automated accessibility check (axe, WCAG 2.1 AA) on key pages + fixes (`feature/a11y-axe-check`)
- MASTER PLAN Phase 3 acceptance "Lighthouse accessibility ≥ 95" had no tooling. `npm run verify:a11y`
  (`scripts/a11y-check.mjs`) starts the built app like `scripts/foodhub-e2e.mjs` (memory mode, local stand-ins, owner
  sign-in; that script is unchanged), seeds the demo brand Pi Pita, and runs axe-core (WCAG 2.1 A/AA) with Playwright at
  375×812 and 1280×800 on: sign-in, `/tablette`, `/commander/pi-pita`, welcome dialog, overview, orders board, kitchen
  (dark theme asserted), Go-live, Settings → Autopilot, and the new-order alert (kitchen + orders board, from a test
  DoorDash order on a made-up store). Serious/critical → exit 1; moderate printed.
- Reduced motion: with `prefers-reduced-motion: reduce` nothing animates except the new-order alarm, which must keep
  ringing. `app/globals.css` gives `[data-motion='alarm']` its ring back (the 1 ms rule had silenced it).
- Fixes (no layout change; only colours that failed): `--color-go-fill` / `--color-stop-fill` / `--color-on-*` tokens for
  filled controls (dark text on the kitchen's bright fills), `--color-wait-2` #8a6500, `PLATFORM[...].on` for platform
  tags, badge text, sign-in footnote, "Refuser" and the cancellation line in `text-stop-2`; logo link and language button
  names carry their visible text; new-order and cancellation pop-ups are named alert dialogs.
- Before (base 599be91): 16 of 22 scans with serious violations (colour contrast, label in name). After: 0 violations at
  any level on 22 scans. Table per page in `docs/ACCESSIBILITY.md`.
- CI (`.github/workflows/ci.yml`): Playwright Chromium headless shell cached per version, `npm run verify:a11y` after the
  build (8 min limit); Food Hub verification still runs if it fails; PRs into `release/**` run CI.
- devDependencies pinned: `playwright` 1.64.1 (2026-10-14), `@axe-core/playwright` 4.14.0 (2026-10-15).
- Checks (owner PC, Windows): `npm run typecheck` 0 errors · `npm run lint` 0 errors (1 old warning, settings/devices) ·
  `npm test` 2010 passed, 1 failed (`tests/screens-relay-setup`, Windows-only, untouched), 6 skipped ·
  `rm -rf .next && npx next build --webpack` exit 0 · `npm run verify:a11y` passed (22 scans, 11/11 reduced motion) ·
  `verify:foodhub` (5911/5912) 643 passed, 0 failed.
— signé : Claude Opus 5.5 (a11y-axe builder, sub-agent of « Food delivery provider integration ») @ Claude Code desktop · 2026-10-30

## 2026-10-30 — Go-live progress ring + one celebration; Connections strip shows e-mail/SMS, AI, screens relay, Too Good To Go mailbox (`feature/golive-ring-connections`)
- MASTER_PLAN Phase 3 P2 leftovers. `lib/foodhub/connections.ts`: e-mail, SMS & calls, AI rows always, plus the screens relay and the Too Good To Go mailbox once set up, each from the readiness function its settings page already uses (ok / warn / off). `/api/health` carries them as `services` (detailed answer only; never part of the status or the HTTP code); the names of missing settings go to a signed-in owner only, never any value. Overview → Connections & sync: « Messages et outils » row, one live dot each (`components/live/services-strip.tsx`).
- Settings → Go-live: a progress ring (share of the « À faire » steps done; « À vérifier » and « Optionnel » never hold it back) and a stepper by group; at 100 % one celebration per device. The ring is the Clover welcome wizard's, moved to `components/ui/progress-ring.tsx` (static: no stroke transition); the confetti moved to `components/ui/celebration.tsx` (one shot, nothing moves under reduced motion); `lib/ui/celebrate.ts` remembers each moment in localStorage (wrapped; no celebration at all when storage is blocked).
- Natural hooks found, so also celebrated once per device: the first menu publish (publish dialog: every platform took it and no store had a menu before) and Clover connected (the welcome page the Clover app lands on).
- `tests/golive-connections.test.ts` (env-mocked rows, owner-only names, ring percentage from the checklist, once-only celebration); e2e check on `/api/health` services; `docs/FOODHUB.md` Go-live step.
- Review fixes (PR #135, 3 minors): `useCelebrateOnce` is true only while the moment lasts, so the Go-live banner « Plus rien à faire » leaves when a Re-check finds a step left, and does not come back on the same page; `lib/ui/celebrate.ts` no longer falls back to tab memory (it reset on every page load): a device that cannot remember a moment (blocked site data, full quota, a store that drops writes) is never celebrated; the Clover welcome « Tout est prêt » keeps its message on every visit but bursts once per device (its own key, `CelebrationBanner confetti={false}` on later visits). Tests: `tests/celebrate-once-hook.test.ts` (hook run with a tiny node runner: 100 % → Re-check → back, later visit, blocked storage) + 3 cases in `tests/golive-connections.test.ts`; all fail on 0fb68fe.
— signé : Claude Opus 5.5 (golive-connections, sub-agent of "Food delivery provider integration") @ Claude Code desktop · 2026-10-30
## 2026-10-30 — Interac e-Transfer for website orders, held until a person confirms (`feature/interac-etransfer`)

- Website order contract (section B): `payment: "paid" | "pay_at_pickup" | "interac"`, `fees[]` (the Interac fee, required and
  checked against the setting), `total` (re-priced from the brand menu + fees + GST/QST ± $0.02, else 422), `customerToken`
  (task 72's `resolveCustomerToken`: bad or expired 401, another brand website 403; the order carries `customer.id`, and the
  account's name / e-mail / language fill what the payload left out). Older `paid: boolean` payloads unchanged.
- `lib/foodhub/delivery/interac.ts`: `interac` block next to `paylink` (status `awaiting_payment`), instructions texted (FR/EN,
  recipient, exact amount, reference `PP-7K3Q`, question/answer when auto-deposit is off, deadline), one reminder, expiry →
  cancelled with a courtesy text; « Virement reçu » (drawer + `POST /api/foodhub/delivery/<id>` action `interac_received`) releases
  exactly once (lock + claim, `lib/foodhub/delivery/lock.ts` shared with paylink.ts): paid by that person, one Clover order =
  the ticket, `in_kitchen`, courier by the dispatch tick; received after the cancel → flagged for a person (release anyway /
  returned by hand). Food Hub never reads a bank, never refunds.
- Settings → Expansion → Delivery → « Paiements — virement Interac » (fee, all-in shown, e-mail per kitchen, auto-deposit,
  question/answer masked, hold / reminder minutes; env `FOODHUB_INTERAC_EMAIL` / `FOODHUB_INTERAC_FEE`). Tracking page shows the
  held state and the instructions. Docs: `docs/CLOVER_WEBSITE_ORDERS.md` § Interac e-Transfer. Tests `tests/interac-etransfer.test.ts`.
- Brought up to main 820ef0a (task 72 customers, Canada taxes by province: `totalsFor` takes the kitchen's province AND the
  declared fees, the fee taxed like the delivery fee), then f023fc7 (#115 WhatsApp, #124 on2go customer API; only this file
  conflicted).
- e2e Interac scenario (`scripts/foodhub-e2e.mjs`) fixed: it used 14.99 while the menu is 15.99 after « Use Clover price », so
  the held order was refused and the refusal checks passed for the wrong reason; each refusal now checks its own message.
- Checks on 07a24b1 (owner PC, Windows), 2026-10-30: `npm run typecheck` 0 errors · `npm run lint` 0 errors (1 old warning,
  settings/devices/page.tsx) · `npm test` 1917 passed, 5 failed, 6 skipped (138 files) — the 5 are `tests/screens-relay-setup`
  / `screens-relay-windows` only (POSIX file mode 600 on NTFS, PowerShell dry runs over 20 s), files this branch does not touch;
  `tests/interac-etransfer.test.ts` 19/19 · `rm -rf .next && npx next build --webpack` compiled, exit 0 ·
  `verify:foodhub` (ports 4899/4900) 642 passed, 0 failed.
- Adversarial review fixes (717428a, 44d815d, 15dd6e6): « Payer au comptoir » takes the Interac fee + its taxes off (Clover,
  text, invoice); a release that stops after "paid" is never cancelled by the expiry (flagged once, the next « Virement reçu »
  resumes it: no second "paid", Clover again only if its first call never started, else a person checks Clover); a person
  cancelling it flags the paid transfer (kitchen anyway / returned by hand); `publicDirectOrder()` keeps the security answer
  out of the orders board, order detail and action answers; strict re-pricing refuses an unknown option with any non-zero
  price (negative too) and keeps the menu item's own name on the line; MEV: the fee is the sale's service fee, a confirmed
  transfer is AUT + e-commerce + its reference (no `tender_unknown`); the settings fee hint rounds GST and QST separately.
  Checks on 15dd6e6: typecheck 0 · lint 0 errors (1 old warning) · `npm test` 1929 passed, 2 failed (screens-relay Windows-only,
  untouched), 6 skipped; `tests/interac-etransfer.test.ts` 27/27, `tests/mev-map.test.ts` 30/30 · `next build --webpack` exit 0
  · `verify:foodhub` 4899/4900 643 passed, 0 failed.

— signé : Claude Fable 5.1 (interac-etransfer sub-agent of « Food delivery provider integration ») @ Claude Code desktop · 2026-10-30;
checks, e2e fix and PR : Claude Opus 5.5 (interac-etransfer builder) @ Claude Code desktop · 2026-10-30
## 2026-10-30 — Food Hub kitchen tablet app: Android WebView + loud alarm + Bluetooth/network printing, sideload APK from /tablette (`feature/kitchen-tablet-app`)

- Server: `GET /api/foodhub/kitchen/print-queue` (kitchen orders since a cursor, platform + own orders, each with a plain-text ticket for 58 mm / 32 or 80 mm / 42 columns, FR/EN) and `POST …/<orderId>/printed` (claim written and read back before printing: never twice per device; cancelled orders never printed; « ANNULÉE » ticket only for an order this device printed). Staff session or the enrolled tablet’s device cookie, 401 otherwise. Pure `lib/foodhub/kitchen/ticket-text.ts`; no amounts when Takatak MEV issues the invoice.
- `apps/kitchen-tablet/` (Kotlin, minSdk 26 / targetSdk 34, AndroidX core only): full-screen WebView of `/kitchen` with `window.FoodHubTablet` (print, beep, version), foreground service polling every 15 s, generated looping alarm until a tap (screen off too), ESC/POS over Bluetooth SPP or TCP 9100 (CP858/CP1252, bold, double size, cut), Settings, boot start. `.github/workflows/android-tablet.yml`: APK artifact on push, GitHub Release `foodhub-tablet.apk` on `tablet-v*` tags; signed only with the owner’s `ANDROID_KEY*` secrets. Public page `/tablette` (FR then EN). `apps/**` out of tsc / ESLint / Vitest / Docker.
- Not tested on a real tablet or printer yet: see `docs/KITCHEN_TABLET_APP.md` (FR summary first, then EN technical notes).
- Review fixes (PR #129): no reprint after a reinstall (kitchen-wide mark → `printedElsewhere`, skipped on the app's first run); a claim whose answer was lost is printed (`printed` for this device, not handled → `RECOVER`); won claims go to the on-disk waiting list before printing; « pay at the counter » own orders and Clover-imported (`viaPos`) platform orders count from when they really reached the kitchen; a waiting ticket of a cancelled order is dropped; Bluetooth never resends after a partial write; the published APK is never debuggable.

— signé : Claude Opus 5.5 (kitchen-tablet-app builder, sub-agent of « Food delivery provider integration ») @ Claude Code desktop · 2026-10-30 08:40
checks, e2e fix and PR : Claude Opus 5.5 (interac-etransfer builder) @ Claude Code desktop · 2026-10-30; review fixes : Claude Opus 5.5
(interac-etransfer fixer) @ Claude Code desktop · 2026-10-30
## 2026-10-30 — Plan documents brought up to date (`docs/master-plan-refresh`, PR #131)
- `docs/MASTER_PLAN.md`: sections 1–2 rewritten to 2026-10-30; new § 3b « Built since the plan was written » (screens wall + relay kit, customer accounts + ON2GO sign-in, MEV off and not certified, TGTG e-mails, own fleet, province taxes, direct / website orders + Clover checkout, AI phone, WhatsApp, leads API, availability centre, and the three PRs of release #130); new connection-board rows; finished phase items marked ✅ with their PR (phases and locked rules otherwise unchanged); § 5b owner decision on the Deliverect code (no code changed); the Phase 0 / 1 prompts flagged as done.
- `docs/ATLAS_PARITY.md`: Order Relay and shared menu rows, test count, province taxes, Android tablet app (PR #130). `docs/INSTALLER_SERVEUR.md`: install from Coolify (`main`) or the VPS script with GitHub's `main` zip (the old rc10 zip and folder names are gone), Order Relay, shared menus, TGTG e-mails. `docs/RELEASE_NOTES.md`: one short entry for #8–#124. Docs only.
— signé : Claude Opus 5.5 (master-plan-refresh) @ Claude Code desktop · 2026-10-30 10:10 (HE)
## 2026-10-30 — Brand kit: accent colour + logo per brand (`feature/brand-colours`)
- MASTER_PLAN Phase 3 P1 « une couleur par marque (et un logo) » + start of Phase 5 brand kits. `BrandDef.accent` (`#rrggbb`) and `BrandDef.logo` (https or `/media/<name>`), validated server side in `saveBrand` (`lib/foodhub/brand-kit.ts`) and again on the way to the console. Editor: Settings → Business → Brands → Apparence / Look (live preview on light and kitchen-dark, black/white text at WCAG AA, too-light warning, logo upload to the media library). `--brand-accent` / `--brand-on-accent` on order cards, the new-order pop-up, the menu header and the overview brand rows; stripe/badge only (kitchen stays readable); no colour and no logo = exactly today's look. `docs/BRAND_KIT.md`, `tests/brand-kit.test.ts`.
- Review fixes (3 minor): the website (Clover Online Ordering) and own-delivery cards on the kitchen screen now get the same stripe and logo as platform cards; a late card with a stripe also gets a red ring; the editor warns when the colour looks like a status green / amber / red (CIEDE2000 under 12, `statusLookalike`); the typed `#RRGGBB` box has its own label and its hint / error is tied to it (`AccentField`). 8 new tests.
— signé : Claude Opus 5.5 (brand-colours sub-agent) @ Claude Code desktop · 2026-10-30
## 2026-10-30 — Autopilot review fixes (`feature/autopilot`, PR #133)
- Retries: a waiting chain is re-checked against the switch-on time and the 2-hour window before every send, and dropped when more than 15 min overdue (an open-ended pause is never sent days late); turning the switch off ends every waiting chain; a DoorDash « show / hide menu » is never retried (a publish would show a hidden menu); a person's « Arrêter » that lands mid-heartbeat is kept.
- Re-publish: turning the switch off cancels the publishes it planned, and `runDuePublishes` never runs an Autopilot entry while the switch is off or while a person's publish for the same brand waits; it holds back (logged) when a person already planned a publish for the brand. Rule text says it sends the saved menu as it is.
- 8 new regression tests in `tests/autopilot.test.ts` (each failed before the fix).
— signé : Claude Opus 5.5 (autopilot fixer) @ Claude Code desktop · 2026-10-30
## 2026-10-30 — Settings → Autopilot, MASTER_PLAN Phase 4.1 + 4.2 (`feature/autopilot`)
- New page Réglages → Pour vous → **Pilote automatique** (`/settings/autopilot`): every automation with its switch (or where its switch lives), its rule in plain words (FR / EN), last run, what it did last, and an undo where one exists. The existing ones (tablet-off guard, Clover auto-retry, timed re-opens, timed 86 re-enables, scheduled publishes, auto-close, unmapped-store hint, Clover inventory, Skip holidays, daily reconciliation) are read from where they keep their state, never copied.
- Three new automations, **OFF by default**, switched only by a manager of every location or the owner (`/api/foodhub/autopilot`, switches in the repo kv): re-publish 10 min after « Use Clover price » or saved hours (reuses `menu/schedule.ts`, one publish per brand, never a brand whose stores are all protected, cancellable); retry refused menu / 86 / pause sends at most 3 times (2, 10, 30 min) then a Watchtower incident, only where no retry exists; weekly Uber payment report Monday 06:00 (reuses `requestUberPaymentReport`). Every action logged with the actor « Autopilot ».
- With every new switch off Food Hub behaves as before. Docs: `docs/AUTOPILOT.md`. Tests: `tests/autopilot.test.ts`.
— signé : Claude Opus 5.5 (autopilot builder) @ Claude Code desktop · 2026-10-30

## 2026-10-30 — on2go.ca browser customer API (`feature/on2go-account-cors`)

- `/api/public/on2go/{verify/start, verify/check, me, logout}`: on2go.ca (static, no website secret) signs customers in by texted code and reads / updates / deletes « Mon compte » from the browser. CORS and preflight for the ON2GO sites only, brand website fixed to `on2go`, only `on2go`-signed customer tokens (`Authorization: Bearer`), per-IP windows on top of task 72's per-phone limits; listed in `proxy.ts`. `lib/foodhub/customers/on2go-public.ts`, `docs/CUSTOMER_IDENTITY.md`, `tests/on2go-public-customers.test.ts`.

— signé : Claude Opus 5.5 (session on2go front-page) @ Claude Code desktop · 2026-10-30 09:00

## 2026-10-30 — Customer identity (task 72) + ON2GO sign-in through TAKATAK (`feature/on2go-customer-bridge`)

- Task 72's work (customer accounts verified by text, signed customer token, `/api/foodhub/customers/*`, Settings → Clients) was left uncommitted when its agent stopped on 2026-10-29; saved as WIP on `feature/customer-identity` (5615971), brought up to main, its 16 tests green.
- New: `POST /api/public/on2go/session` exchanges a takatak-v1 launch code (contract C3) with `TAKATAK_ON2GO_SERVICE_TOKEN`, finds or creates the customer on the verified phone (`takatakIdentityId` kept), and returns a signed customer token for the `on2go` brand website (always allowed). Public in `proxy.ts`, CORS for the ON2GO sites only, 10 tries / 10 min per IP. `docs/CUSTOMER_IDENTITY.md` § ON2GO; `tests/takatak-bridge.test.ts`.

— signé : Claude Opus 5.5 (session on2go front-page) @ Claude Code desktop · 2026-10-30 08:00

## 2026-10-29 — Customer accounts for the brand websites, pppmtl first (`feature/customer-identity`)

- Food Hub is the TAKATAK customer authority (contract § A of 2026-10-29 with pppmtl): `lib/foodhub/customers/` — phone verification by text (Twilio Verify when `TWILIO_VERIFY_SERVICE_SID` is set, else Food Hub's own 6-digit code by `sendSms`, HMAC with the session secret, 10 min, 5 tries, then void), one `MasterCustomer` per verified E.164 number created on the spot (race-free: per-phone lock + atomic `claimKv`), signed token `cust.<id>.<tenant>.<exp>.<version>.<sig>` (session secret, 30 days, version checked on every call), `/me` projection (profile, addresses, favourites, recent website orders of that phone, loyalty / gift-card adapters that truthfully answer `connected:false` until LOY4LTY / REW4RDS exist).
- Routes under `/api/foodhub/customers/`: `verify/start`, `verify/check`, `me` (GET, PATCH, DELETE → anonymised, Loi 25), `me/addresses`, `me/favourites`, `me/logout`; Bearer `FOODHUB_WEBSITE_ORDER_SECRET` first (401), JSON errors, 429 with `retryAfterS`. Limits: 3 starts / phone / 10 min (fh_docs), 60 / website / min, per-address throttle on wrong codes (session.ts). Codes never logged, never returned, never stored in clear; the outbox keeps no preview.
- Console: Settings → Clients / Customers (read-only: count, last 20 with masked number, verification readiness, customer log); activity kind `customer` (created / verified / deleted) with its filter under Reports → Log.
- `docs/CUSTOMER_IDENTITY.md` (FR then EN), `.env.example` (`TWILIO_VERIFY_SERVICE_SID`, `FOODHUB_CUSTOMER_TENANTS`, `FOODHUB_LOYALTY_URL`, `FOODHUB_GIFTCARDS_URL`), `tests/customer-identity.test.ts`.
## 2026-10-30 — Plateforme d'intégrations (Canada) : faire ce que fait Deliverect, à notre façon (`docs/integration-platform-canada`, issue #119)

- `docs/INTEGRATION_PLATFORM.md` : ce que Food Hub a déjà, ce qui manque (autres caisses, canaux canadiens,
  certifications, portail partenaires, SOC 2), la porte d'entrée officielle de chaque partenaire, le modèle d'affaires
  (prix public par emplacement, commande directe sans commission, livreurs au coût), phases, risques, qui fait quoi.
- `docs/research/DELIVERECT.md` + `deliverect-ca-integrations.csv` : leurs 131 intégrations canadiennes (lues dans leur
  plan du site et chaque page), leur processus partenaire et leur API ; prix non publiés.
- `docs/PARTNER_OUTREACH.md` : 17 courriels prêts (plateformes, livreurs, caisses), chacun ne nomme que son partenaire ;
  le propriétaire envoie.
- Code : `lib/foodhub/integrations/catalog.ts` (états réels ; les 3 plateformes suivent `FOODHUB_PUBLIC_LIVE_PLATFORMS`)
  + `tests/integrations-catalog.test.ts`. Drive : « Plateforme d'intégrations (Canada) — note de reprise ».

— signé : Claude (busy-cannon, Claude Code cloud) @ cloud · 2026-10-30 00:40 (HE)

## 2026-10-30 — Canada: sales taxes by province, kitchens carry a province (`feature/canada-taxes-provinces`)

- `lib/foodhub/taxes.ts`: the 13 provinces and territories with their 2026 taxes on prepared food (GST, HST, QST, PST, RST; BC's PST does not apply to restaurant meals), per-component rounding to the cent, customer labels FR/EN, province from a code, a name or a postal code, a combined-tax split for reports. `docs/TAXES.md`.
- Kitchens: new *Province* field (Settings → Business; empty = from the postal code, else Québec). Direct-order totals (`totalsFor`), the storefront (public menu carries `taxes { province, rate, label }`, the cart shows them, `priceCart` uses them), delivery pickup addresses (DoorDash Drive, Uber Direct, Skip, own couriers) and the finance Québec split all read the same table. Phone AI stays Québec by default.
- Tests: `tests/taxes.test.ts` (rates, rounding, labels, split, parsing, public menu per province).

— signé : Claude Fable 5.1 (session on2go front-page) @ Claude Code desktop · 2026-10-30 05:30

## 2026-10-30 — Restaurant leads API live for the on2go.ca sign-up form, with the province (`feature/restaurant-leads-api`, PR #87)

- The branch of 2026-10-21 (public `POST /api/public/restaurant-leads`, storage, owner email + FR/EN auto-reply, Settings → Demandes de restaurants) is brought up to main and merged. New: optional `province` (Canadian postal code; the « , QC » on2go.ca writes into the city for older servers is dropped when it repeats the province), shown in the console and the owner email. Fix: the route is listed in `proxy.ts` PUBLIC_PATHS; without it every POST from on2go.ca got the sign-in redirect.
- Consumer side: on2goca PR #19 (province select on the form, official platform marks, no emoji, promo cards) is live.
- Checks: typecheck, lint 0 errors, 1739 tests passed (1 pre-existing Windows file-mode failure in `tests/screens-relay-setup.test.ts`), webpack build, verify:foodhub 578/0.

— signé : Claude Fable 5.1 (session on2go front-page) @ Claude Code desktop · 2026-10-30 04:50

## 2026-10-30 — MEV PR #99 brought up to main 193ae17; MEV is Québec only (`feature/mev-qcmev-integration`, PR #99)

- main 193ae17 merged in (93 commits: premium console #88 #90 #91 #94, #45 #48 #52 #87, platform screens, Canada taxes
  #121). Conflicts: `package.json` / `package-lock.json` (main's Next 16.4.3 and zod taken), `app/globals.css` and
  `components/live/order-card.tsx` (main's side; the `.t-mev*` invoice styles kept), `lib/foodhub/watch/types.ts`
  (main's `screen_down` / `screen_waiting` and `mev_pending` all kept), `scripts/foodhub-e2e.mjs` (main's section 48
  screens wall kept; the MEV scenarios are now section 49), this file and `WORKLOG.md` (every entry kept once).
- Kitchens now carry a province (#121). `mevGate` refuses a kitchen whose province is not Québec (`not_quebec`, shown in
  Settings → MEV invoices): MEV-WEB is Revenu Québec's, so an Ontario or BC kitchen never sends it a sale, even if it is
  in `FOODHUB_MEV_LOCATIONS` by mistake. Test in `tests/mev-outbox.test.ts`.
- Checks: typecheck OK, lint 0 errors (1 existing warning), `npm test` 131 files, 1835 passed + 9 skipped, webpack
  build OK, `verify:foodhub` 628 passed, 0 failed (ports 5631/5632).
- Still in this PR besides MEV: the parts of release/2026-10-23 (#97) that main did not take one by one (#55 finance
  skeletons, #93 tracking text once, the release's recon and export fixes). — signé : Claude (session 01QsaHwL) @
  Claude Code cloud · 2026-10-30 02:50

## 2026-10-27 — TAKATAK MEV, third Clover app + device endpoint (`feature/mev-clover-register`)

- Registry key `mev` (« TAKATAK MEV »): own App ID / secret / webhook auth (`CLOVER_MEV_*`), OAuth start + callback,
  webhook `/api/foodhub/webhooks/clover/mev` (App + Orders events), 404 until `CLOVER_MEV_APP_ID` is set. Welcome page:
  no Food Hub steps for it; says the TAKATAK team sets up the Revenu Québec file first.
- Register sales read with Food Hub's token, else TAKATAK MEV's own; the poll covers approved MEV installs.
- Device endpoint `/api/foodhub/mev/clover-device/receipt|print|copy` for the TAKATAK MEV app on the Clover device: the
  merchant's own Clover token, checked with Clover; reads a just-paid order at once; prints the original once; RPR / DUP.
- Tests: mev-register 19, clover-multi-app updated for three apps; 1721 tests, webpack OK, verify:foodhub 617/0.
- Onboarding a marketplace merchant is by hand (its QCMEV operator + a Food Hub kitchen code): docs/CLOVER_MULTI_APP.md.

## 2026-10-27 — Clover register sales → Takatak MEV invoices (`feature/mev-clover-register`, stacked on PR #99)

- New `lib/foodhub/mev/clover-register.ts`: what staff ring up on the restaurant's own Clover register (the Clover
  orders nothing else invoices: not Food Hub's, not a platform's, not online) becomes a Takatak MEV sale once paid; whole
  refund / void / deletion → credit note; items refunded → credit note + corrected receipt; refund by an amount only →
  waits for a person. Clover webhook (Orders events) + a catch-up poll (`FOODHUB_MEV_CLOVER_REGISTER_POLL_S`). Off unless
  `FOODHUB_MEV_CLOVER_REGISTER=on`.
- Mapping `toMevSaleFromRegister` (model `pos`, channel `clover_pos`): Clover's lines, money from its payments − refunds;
  Clover's tax must equal TPS + TVQ within 1 cent, otherwise held for a person (the stray « Sales Tax »); discounts,
  tenders (cash / debit / credit / gift / mix / other / none), tip as pourb, TBL by order type.
- Its own small record (`mev_pos:<id>`), not a Food Hub order: never on the kitchen screen, dispatch or reports.
- Kitchen never guessed: one kitchen per merchant or `FOODHUB_MEV_REGISTER_LOCATION`.
- QCMEV side: CONTRACT accepts model `pos` / channel `clover_pos` (QCMEV.CA branch `claude/nice-cray-4fhekg`).
- Tests: `tests/mev-register.test.ts` (14); typecheck OK, lint 0 errors, 1716 tests, webpack OK, verify:foodhub 617/0.
- Still to do: the TAKATAK MEV app on the Clover device prints the invoice (QR) — Clover's REST API cannot.

## 2026-10-27 — MEV stand-in aligned with QCMEV's CONTRACT.md §7 (`feature/mev-qcmev-integration`, PR #99)

- `scripts/e2e/mock-qcmev.mjs` now answers like the real QCMEV (`fix/backend-readiness`): `noTrans` "1", "2"… per
  device and civil day (opaque), `qcmevTransactionId` unique per transaction (was built from the per-day number and
  could repeat), `mevTransactionNumber` passed through as MEV-WEB gives it (simulator `SIM` + 9 digits), the reference to
  the original as the « Réf. : transaction N / du … » **text lines** (credit note, corrected receipt, RPR / DUP), never a
  mention, and credit notes / copies dated when issued, Montréal time with its offset.
- Checks: S1 number, S5 MEV number, S6 credit note (mention « NOTE DE CRÉDIT » without the original's number, reference
  kept) + a new S6 date check; `tests/mev-outbox.test.ts` two expectations. No production code changed.
- typecheck OK, lint 0 errors, 1702 tests (2 skipped), `next build --webpack` OK, `verify:foodhub` 617/0.

## 2026-10-24 — MEV verification round 2 fixes (`feature/mev-qcmev-integration`, PR #99)

- No 48 hours for a sale QCMEV has not recorded: the 48 h only cover sales the SEV already recorded during a
  communication problem (`offline_pending`, QCMEV's side). Watchtower: a sale or credit note still in Food Hub's outbox
  is critical after 1 minute whatever the reason (tender to pick or held for a person: at once); copies warn at 15 min.
  The alert, the order panel, Settings and the 80 mm ticket now say: no invoice exists yet, keep the bag, restart Takatak
  MEV; a bag gone without its invoice will not get it.
- Too Good To Go: the daily bag count is never a sale (`log_order`, nothing sent). Each bag is its own LVT sale printed
  at pickup: TGTG e-mail orders, or the new « Sac remis » (Money → Too Good To Go, Takatak MEV kitchens only; one order,
  recorded before the answer, its invoice prints once; reservation code = no second sale). The day screen shows bags
  with / without their own invoice and flags the gap (activity `tgtg_bags_without_invoice`).
- « Sac remis » never double: the day's log counts only the bags without their own sale (also when the bag is handed
  over after the day was logged); the order id is the reservation code (`tgtg-pickup-CODE`), so a TGTG e-mail read later
  is a `duplicate`; the code is required when TGTG e-mails are read for that kitchen; a paper already printed is not
  printed again; the pickup list reads again every 10 s until the invoice is out.
- Tests: tests/mev-outbox.test.ts (alerts 1 min / offline / copy; Sac remis; day count; log remainder; code required),
  tests/tgtg-email.test.ts (late e-mail after « Sac remis » = duplicate), tests/mev-map.test.ts (log_order; pickup = PAP
  5,21 + TPS + TVQ = 5,99), verify:foodhub section 48 S7 / S7b / S7c / S7d.

## 2026-10-24 — MEV verification round 1 fixes (`feature/mev-qcmev-integration`, PR #99; QCMEV.CA PR #2)

- Printed once (« Modes d'impression »): each Revenu Québec document (original, then each RPR / DUP) is claimed by the
  first ticket that prints it (`POST /api/foodhub/mev/orders/{id}/print`, KV); later tickets say « FACTURE DÉJÀ
  IMPRIMÉE » and point to « Réimprimer (RPR) »; `?autoprint=0` is a preview that prints « APERÇU ».
- One set of amounts on the paper: with Takatak MEV on, the ticket shows no Food Hub subtotal, taxes, platform fee,
  courier tip or total, only the SEV invoice. 42 columns fit (2,4 mm font, `white-space: pre`, auto-shrink).
- `/r/{token}` only for electronic receipts (ELE / PEL): QCMEV's electronic document, QR in the block, the link right
  under it, « Copie électronique »; no token for paper (PAP) receipts.
- No invented lines: « ÉCART DE PRIX », « COMMANDE », « Article », « Option » and the surplus « Rabais » are gone; such
  sales are held for a person (amounts_mismatch / description_missing / no_lines, Watchtower alert, re-mapped on change).
- Skip: JET Connect's documented examples show item prices before tax, so the tablet path was right and the old
  tax-included fixture is now held (no « Rabais » = tax). Too Good To Go: prices taxes included → pre-tax worked out;
  the daily bag log (no per-order feed) is one LVT sale, not printed (NON).
- Alerts at once for a tender to pick, after 1 min when QCMEV is silent; QCMEV must run next to Food Hub (docs).
- QCMEV side (same day): mode SEV, Revenu Québec layout, « PROBLÈME DE COMMUNICATION », « Facture corrigée », QR data
  encrypted with MEV-WEB's certificate, PROD refused until a non-exportable key custody exists.

## 2026-10-24 — Revenu Québec invoices through Takatak MEV (QCMEV), off by default (`feature/mev-qcmev-integration`, stacked on #97)

- Owner's order of 2026-10-24: make QCMEV work with food delivery. Food Hub side of contract `foodhub.sale.v1`
  (docs/MEV_INTEGRATION.md): `lib/foodhub/mev/` (config, map, client, outbox, hooks, receipt, status), the Clover tender
  read `lib/foodhub/pos/clover-payments.ts`, owner switch « Factures Revenu Québec (MEV) », Settings → Add-ons → MEV
  invoices, a badge and a « Facture (MEV) » panel on orders, QCMEV's receipt on the 80 mm ticket (and a new own-order
  ticket `/ticket/direct/{id}`), the electronic copy `/r/{token}`, a Watchtower incident « Facture Revenu Québec en
  attente », and `MenuItem.mevTax` in the menu editor.
- Hooks: `settleInClover` (every platform status change), auto-accept, DoorDash adjustment, Skip final order and tablet
  route, missing items / price change, Clover's own platform orders, the TGTG bag log (skipped), and
  `addDirectEvent` (every own-order step). Sale once accepted / paid; credit note when cancelled after the receipt;
  credit note + corrected receipt when the content changes; nothing when cancelled before it was sent.
- Off by default on four switches (FOODHUB_MEV, owner switch, FOODHUB_MEV_LOCATIONS, per-kitchen system). With
  FOODHUB_MEV=off nothing is read or sent. `on` needs QCMEV PROD + certified; `simulator` never sends to PROD.
- Payloads checked against QCMEV's own validator (worktree `QCMEV.CA-wt/functional-mev`): items = qty × unit with options
  as their own items, subtotal rule, credit amounts as magnitudes, key characters, ms or s timestamps.
- Checks: typecheck OK, lint 0 errors, unit tests + 2 new files (mev-map, mev-outbox), webpack build OK, verify:foodhub
  with the new section 48 (S1–S11 against `scripts/e2e/mock-qcmev.mjs`; zero QCMEV calls before the switch is on).
- Not done: kitchen-screen auto-print of the invoice block, Phase-2 staff sync to QCMEV users (UTL), anything that
  needs SW-73 / SW-77 or Revenu Québec's DEV / ESSAI environments. Merge after #97.

## 2026-10-21 — Demandes de restaurants / Restaurant leads (`feature/restaurant-leads-api`)

- Le formulaire « Rejoindre ON2GO » d’on2go.ca (site statique, dépôt séparé) a maintenant son arrière-boutique : `POST /api/public/restaurant-leads` (JSON, sans connexion, CORS on2go.ca et www.on2go.ca seulement, pot de miel `company` → 202 silencieux, 5 envois / 10 min par IP → 429 + Retry-After, corps ≤ 16 Ko), validation par champ (`errors: { champ: required | invalid | too_long }`), stockage dans `fh_docs` collection `restaurant_leads` (aucune migration), courriel à `FOODHUB_SUPPORT_EMAIL` + réponse automatique FR / EN au restaurant par l’expéditeur habituel (sautés sans fournisseur, jamais une erreur), ligne dans le journal d’activité.
- Console : **Réglages → Demandes de restaurants** (propriétaire seulement) : plus récente en premier, filtres à suivre / nouvelle / contactée / gagnée / perdue, recherche, statut par liste déroulante, détails et notes internes (`GET/POST /api/foodhub/restaurant-leads`, permission `admin`).
- EN: the on2go.ca “Join ON2GO” form posts to `POST /api/public/restaurant-leads` (validation, honeypot, per-IP quota, CORS for on2go.ca only), leads are stored as `restaurant_leads` docs, the owner is emailed and the lead gets an FR / EN auto-reply; Settings → Restaurant leads lists them newest first with status and notes. Contract: `docs/RESTAURANT_LEADS.md`.
- Code: `lib/foodhub/restaurant-leads.ts`, `app/api/public/restaurant-leads/route.ts`, `app/api/foodhub/restaurant-leads/route.ts`, `app/(console)/settings/leads/page.tsx`, `components/shell/settings-pages.ts` (new page in the « Votre entreprise / Your business » group), tests `tests/restaurant-leads.test.ts` (14).
- Brought up to main b40e446 (#72 #54 #50 #51 #43 #86 #89): main moved the Settings page list to `components/shell/settings-pages.ts`, so the leads page is listed there (group `business`, permission `admin`).

## 2026-10-30 — Ordering from ON2GO.ca: checkout and tracking answer the ON2GO origins (`feature/storefront-cross-origin-checkout`)

- `POST /api/storefront/checkout` and `GET /api/storefront/track/<token>` now accept an allowed Origin (allowedOrigin: on2go.ca, www/preview.on2go.ca, qmaps.ca, localhost, `FOODHUB_PUBLIC_CORS_ORIGINS`) with CORS headers and answer the preflight; any other cross-site request stays refused (403 / no CORS). Same-origin behaviour unchanged. With the menu route (already CORS) the whole ordering flow runs on on2go.ca: live menu, cart, checkout (Clover online or counter), tracking page `/suivi/` (on2goca `feature/on2go-order`).
- Checks: typecheck, lint 0 errors, build, verify:foodhub 578/0; vitest: the checkout route tests extended (allowed origin passes with CORS, evil origin refused, preflights); 3 Windows-only failures (screens relay PowerShell / file mode) and one timing-flaky own-delivery test that passes alone.

— signé : Claude Fable 5.1 (session on2go front-page) @ Claude Code desktop · 2026-10-30 03:05

## 2026-10-30 — Public directory feed carries our own ordering page first (`feature/public-directory-storefront-link`)

- ON2GO.ca (the consumer app, owner's direction of 2026-10-29: Canada only, Québec first, Clover + takatak-v1 backend) sends customers to Food Hub's commission-free page before Clover's hosted page and the delivery apps. The feed adds `platform: on2go` (`/commander/<slug>`, `?lang=en`) for the brands switched on in Settings → Storefront, in the kitchen each page serves (`livePublicPages()` in `lib/foodhub/storefront/settings.ts`, loaded on demand by the feed under the 2.5 s live-read deadline; base = `FOODHUB_PUBLIC_URL`). Seed export unchanged. Test + `docs/PUBLIC_DIRECTORY_API.md`.
- Consumer side: on2goca PR #13 (front page → sign-in, merged by the owner) and PR #16 (side menu parent → sub-parent → child, lighter home, « Commander direct · sans commission » first, `docs/ON2GO_APP_BLUEPRINT.md` with the 9 work slices) are merged.
- Checks: typecheck OK, lint 0 errors, 1724 tests passed (1 pre-existing Windows file-mode failure in `tests/screens-relay-setup.test.ts`), build + verify:foodhub reported on PR #117.

— signé : Claude Fable 5.1 (session on2go front-page) @ Claude Code desktop · 2026-10-30 00:25

## 2026-10-30 — Page publique premium /hub + recherche Ordermark + console premium fusionnée (`claude/busy-cannon-5spy86`)

- `/hub` et `/en/hub` (demande du propriétaire du 2026-10-29 : « des images, de l'animation, du clic ») : appareil animé
  dans le héros (une commande fictive sonne, s'accepte, part vers Clover et la cuisine), schéma « Un seul cerveau » en SVG
  animé, cartes tablette et menu maître, bande de faits, explorateur de fonctions cliquable (boutons radio + `:has`, sans
  script), panneau des intégrations avec l'état réel de chaque plateforme. Tout s'arrête sous `prefers-reduced-motion`.
  Fichiers : `components/public-hub/landing-showcase.tsx`, `landing.module.css`, `lib/foodhub/public-hub-showcase.ts`,
  tests `tests/public-hub-showcase.test.ts`, captures `docs/ux/hub-premium/`.
- `docs/research/ORDERMARK.md` : tout ce qu'Ordermark / UrbanPiper annonce (fonctions, plateformes, 65 caisses de la
  première page, autres intégrations, prix, chiffres), leur page d'accueil, et le plan pour d'autres caisses
  (`PosAdapter`, puis Square, Lightspeed, TouchBistro, Toast).
- Console premium fusionnée sur `main` après vérifications complètes : #88 (A4), #90 (A1), #91 (A2), #94 (A3).

— signé : Claude (busy-cannon, Claude Code cloud) @ cloud · 2026-10-29 21:40

## 2026-10-29 (22 h) — Registre de tout le travail + ordres permanents du propriétaire (`claude/busy-cannon-5spy86`)

- `docs/REGISTRE_TAKATAK.md` : les dépôts publics `takatakca`, l'historique complet (PR fusionnées, signatures) de ceux
  qui sont lisibles ici depuis leur premier commit, ce que la session busy-cannon a fait et comment, et les PR encore
  ouvertes avec quoi en faire. La version complète (dépôts privés compris) est seulement dans Google Drive
  « 00 — Opérations TAKATAK ».
- `CLAUDE.md` + gabarit de PR : ordres du propriétaire du 2026-10-29 (notes instantanées signées, travail toujours
  poussé, chaque agent fusionne sa PR quand les vérifications sont vertes, Copilot quand il aide, notes GitHub + Drive).
- Fusionnées après une fusion à blanc testée (typecheck, 1663 tests, build, verify 578/0) : #106, #52, #48, #45.

— signé : Claude (busy-cannon, Claude Code cloud) · 2026-10-29 22:55

## 2026-10-29 — Order screens rescue, lane A: one device rings for every platform screen (`claude/busy-cannon-5spy86`)

- Problem: DoorDash / Uber Eats tablets drop their Wi-Fi or sign-in; the platforms pause, then deactivate the stores. Plan and lanes: `docs/ORDER_SCREENS_RESCUE.md` (lane A Food Hub side, lane B relay kit by a second agent, lane C the owner's portal steps; agents coordinate on board #105).
- **Screens wall** (Stores → Platform screens): 1, 2, 4, 8, 12 or 16 screens at a time (pages beyond), tabs, or a custom board (drag anywhere, resize from the corner, arrow keys); drag a title bar onto another to swap; double-click to make big; full screen; saved per device (`lib/ui/screens-layout.ts`). **Set up screens** creates `s01`… (so many DoorDash / Uber Eats / Skip), each sent to its platform's sign-in page by the new `open` command (allowed hosts only); switching a tile's channel does the same. Orders → Clover strip above the wall.
- Stores → Platform screens → **Ring on this device**: the screens wall rings while orders wait on any online screen and when a screen drops, stays awake, refreshes every 10 s (`lib/ui/screens-ring.ts`).
- Watchtower **`screen_waiting`**: orders unanswered on a screen past the "order waiting" delay during opening hours → critical incident (beep → SMS → call → owner).
- Heartbeat v2 (`mode` web|android, `app`, `waiting`), `waitingSince`, store numbers per screen with protected stores (Po Poulet NDG 27982486) marked "never act". Tests: `tests/platform-screens.test.ts`.

## 2026-10-29 — TAKATAK Suite premium: directory, one frame for the nine apps (`claude/busy-cannon-5spy86`)

- Food Hub keeps the suite directory (`lib/foodhub/suite/directory.ts`): each app announces `<app>.installed` (with its https address) or `<app>.uninstalled` per Clover merchant through `/api/suite/v1/events`; any connected app reads `GET /api/suite/v1/directory?merchant=` (signed) for its Suite page and app switcher. Settings → Connected apps shows how many restaurants have each app.
- The nine app repos (PR #1 each) got the same premium frame: side menu with sub-menus, My account (Profile, Plan and billing, Authorized actions, Devices, Payments and deposits, Security and data, Activity log), TAKATAK Suite page, Help; Clover roles in the session, authorized actions checked on the server with an activity log; a crash in yesterday's forms fixed (found by a browser walk-through).
- Review of the whole suite and what to simplify next: `docs/TAKATAK_SUITE_PLAYBOOK.md`. Tests: `tests/takatak-suite.test.ts` (directory).
- Security: CI's production audit started failing on new advisories (next 16.0.0–16.4.0 critical RCE, zod < 4.6.6 high), on `main` too. Upgraded next / eslint-config-next to 16.4.3 and zod to 4.6.7; `npm audit --omit=dev --audit-level=high` passes (2 moderate nodemailer findings left: the only fix is a forced `mailparser` major change, owner decision).

## 2026-10-28 — TAKATAK Suite: Food Hub side of the nine Clover apps (`claude/busy-cannon-5spy86`)

- The nine Clover App Market repos with a "4" (C4ISSE, T4CTILE, 4CCOUNTING, TR4CKER, ST4FF, M4RKETING, LOY4LTY, REW4RD, CH4T) exist but are empty. Contract for building them as one SaaS of independent apps: `docs/TAKATAK_SUITE.md`.
- Food Hub side built: `lib/foodhub/suite/*` (registry from `FOODHUB_SUITE_<APP>_URL` / `_SECRET`, HMAC signatures both ways, order change watch → outbox → signed delivery with backoff, app → app events), routes `/api/suite/v1/{ping,orders,events}` (public in proxy, signed per app), Settings → Connected apps. Reads orders only; no customer name/phone/email/address leaves Food Hub; optional one-way `customerKey` (`FOODHUB_SUITE_CUSTOMER_SALT`). Off until an app is connected.
- Tests `tests/takatak-suite.test.ts`.

## 2026-10-28 — Platform screens: Uber Eats / DoorDash order screens inside Food Hub (`claude/busy-cannon-5spy86`)

- Stores → « Écrans des plateformes / Platform screens »: each platform account runs in an always-on Chromium on a screen relay host (`deploy/screens/`), shown live in Food Hub with status, waiting count from the page title, Reload and full screen. The owner signs in once inside each screen; Food Hub never stores or types a platform password.
- Relay agent heartbeat `POST /api/foodhub/screens/heartbeat` (public, Bearer `FOODHUB_SCREENS_AGENT_TOKEN`, off until set); blank / crashed pages reloaded by the agent; Watchtower rule `screen_down` (offline, signed out or crashed during opening hours). The agent never clicks or reads orders (platform terms): orders keep entering through the integrations and the Order Relay.
- Guide `docs/PLATFORM_SCREENS.md`; tests `tests/platform-screens.test.ts`.

## 2026-10-22 — Premium console: A1 Home / Orders / Alerts (`feature/premium-a1-home-orders`, stacked on A4 #88)

- Scope A1 of the console audit: Home (`app/(console)/overview.tsx`), Orders (board, history, drawer, incoming and
  cancel pop-ups) and Alerts, plus their `components/live/*` pieces. No change to `components/ui`, `globals.css`, routes,
  APIs or data.
- Home: what needs someone first, then what is cooking, then the locations (before the platforms); one number card
  (20 px, 13/28 type, tone colours the value only, never the border); the greeting no longer repeats the scope.
- Orders board: the late count is a chip next to the status pills (the board no longer shifts); lane titles 11 px
  uppercase; the total sits under the timer instead of being cut; a late card says it once (red border, ink timer);
  skeletons of the board's shape.
- Orders history: on a phone one "Filtres" button (with the number on) folds the filters, the search stays visible;
  the status picker uses the shared `Select`; "Client inconnu" instead of "—"; order numbers never end with "-".
- Drawer: Accepter / Prête + Refuser stay the big pair; the other actions are one outlined row, print / ticket / cancel a
  quiet row; the three facts become a label | value list on a phone; Lucide icons instead of emoji; 44 px links.
- Incoming pop-up: on a phone a bottom sheet as tall as its content. Alerts: escalation steps under the title on a phone
  (no more overlap), only the first alert open, channels as one status line with a settings link, one primary per
  alert, 44 px buttons, French timeline (no English or variable names).
- New: `components/live/words.ts` (`plural`, `orderNumber`, `incidentStepText`), `alert-parts.tsx`,
  `collapsible-filters.tsx`; tests `tests/live-words.test.ts`, `tests/live-a1-parts.test.ts`.
- Checks: typecheck OK, lint 0 errors (1 pre-existing warning), 1537 tests passed + 1 skipped, webpack build OK,
  verify:foodhub 567/0 on 5121/5122. Before/after screens (Po Poulet masked) in `docs/ux/premium-a1/`.
- Brought up to the updated A4 shell (82b0ebc, itself on main b40e446): only this file conflicted (all entries kept,
  newest first); no code file is changed on both sides.

## 2026-10-22 — Premium console: A2 kitchen, menus, sold out, restaurants (`feature/premium-a2-kitchen-menus-stores`, stacked on A4 #88)

- Scope A2 of the console audit: `app/(console)/kitchen/**`, `menu/**`, `stores/**`, the kitchen cards
  (`components/live/website-orders.tsx`, `own-orders.tsx`, the `big` branch and hand-off button of `order-card.tsx`) and
  `components/live/brand-list.tsx`. No change to `components/ui/**` or `app/globals.css`; no route, API or data change.
- Kitchen: tablet enrolment is a header chip (no 64 px banner); in a ticket the item line is the largest text (22 px), the
  order id second (17 px); one outline style for every hand-off in the "Prêtes" column; empty columns use `EmptyState`;
  the board link is a 44 px ghost button; the amber chip fill is one step lighter on the dark screen.
- Menus: the toolbar keeps brand · save status · Importer · Publier; "Menu partagé", "Publier sur tous les magasins Uber"
  and the menu languages move to a "Plus d’actions" menu (`components/menu/overflow-menu.tsx`); "Enregistré" is a status
  with a check, not a grey button; the markup strip becomes the "Prix par plateforme" card
  (`components/menu/platform-pricing.tsx`); empty menu / options / stores states carry their one action; skeletons.
- Sold out: eyebrow Menus, H1 « Épuisés » with its count, filters as `Segmented` (no third tab strip), the return label
  above its chips, empty states with an action.
- Restaurants: H1 « Restaurants » on every tab, tabs inside the header, new « Disponibilité » tab, « cuisine » for a
  location everywhere, phone card headers stacked (title, then the two buttons on one row), inner tab strips replaced by
  `components/stores/section-picker.tsx` (pills, a select on phones), raw platform reasons mapped to owner copy
  (`components/stores/status-detail.ts`), twin stores read « magasin 2 », mapping tables become cards under 768 px with
  outline « Relier » and one « Tout relier », Uber tab empty states with « Lire chez Uber », no env var names in copy.
- Brand list: platform chips 20 px with the state dot beside them, no « 0,00 $ · 0 commande » on brands that are off.
- Plurals: `lib/ui/count-label.ts` (`countFr` / `countEn`) replaces every « (s) » in the A2 screens.
- Tests: `tests/premium-a2-kitchen-menus-stores.test.ts` (plurals, status copy, pricing card, overflow menu, section picker).
- Brought up to the updated A4 shell 82b0ebc (main b40e446: #43, #50, #51, #54, #72, #86, #89): no conflict, only this
  file is changed on both sides (every entry kept, newest first); the A2 screens and main's changes touch no common file.

## 2026-10-22 — Premium console: A3 reports, money, settings (`feature/premium-a3-reports-settings`, stacked on #88)

- Scope A3 of the console audit: Insights (deltas without a previous period say so, 4 + 4 tiles, report cards with one
  « Télécharger ▾ » menu, activity log in French with a « Technique » filter), Money (hero only when money is owed,
  empty states with an action, skeletons, plurals), Settings (side-nav from 1280 px, phone overflow fixed on Clover app,
  Storefront, Delivery, AI phone and IVR, setting names under « Détails techniques », states in words, one Devices list).
- Brought up to A4 82b0ebc (main b40e446): clean merge, no file changed on both sides. After main: the Google sign-in
  entries from #86 read in French in the journal; the Clover billing banner no longer pushes the phone to 456 px.
- Checks: typecheck OK, lint 0 errors (1 pre-existing warning), 1567 tests passed + 1 skipped, webpack build OK,
  verify:foodhub 567/0 on 5487/5488. Phone width 390 on the 11 A3 routes probed. Merge after #88.
- Review round 1 (#94): Money's green « Tout est réglé » only once every order was checked (payouts not due yet read
  « Versements pas encore dus »); AI phone readiness and Clover apps in plain words (raw codes, merchant number, setting
  names, guide path and command under « Détails techniques »); Go-live keeps « Optionnel » for optional steps apart
  from « À vérifier »; Section takes `tech` so no <details> sits inside the subtitle <p>. Tests: owner-copy-a3.test.ts.

## 2026-10-22 — Courier tracking text exactly once (`fix/tracking-sms-once`)

- Root cause of the "flaky" own-delivery webhook test was a real race in `lib/foodhub/delivery/dispatch.ts`: each courier event read the delivery, waited for Twilio, then saved its own (old) copy. Two events together (DASHER_CONFIRMED + its retry, or + DASHER_PICKED_UP) both saw "not texted yet" and both texted the customer, and the slower one wrote an older status over the newer one (picked up back to assigned); its order write could also undo "out for delivery".
- Fix: one change at a time per delivery in the process (webhooks, refresh, courier taps, cancel), each applied to the delivery as stored when its turn comes; the text is claimed first with `repo.claimKv` (atomic insert, holds across servers) and given back with the new `repo.releaseKv` when the send fails; marks and cancels re-read the delivery before saving (`updateDelivery`).
- Tests: two new cases in `tests/own-delivery.test.ts` (Twilio's answer held while other events arrive; failed send then retry; another server's claim). Both failed on the old code (2–3 texts, status `assigned`), pass now; the file passed 10 runs in a row and 12 runs in parallel.
- Review follow-up: `sendSms` never throws, so a timeout or dropped connection came back as an ordinary failure and gave the claim back (a second text if Twilio had sent the first). `SendResult` now carries `uncertain` (set unless `neverSent()` in `env-utils.ts` proves the request never left: DNS failure, connection refused); only a sure failure gives the claim back. Two more tests: a lost answer is never resent while a refused connection is retried, and a newer courier event is never undone by an older one in flight (fails when the per-delivery lock is removed).

## 2026-10-22 — Premium console: A4 shell + design system (`feature/premium-a4-shell`, stacked on #72)

- Scope A4 of the console audit (`private/ux/CONSOLE_AUDIT_2026-10-21.md`): shell, navigation, theme tokens and shared
  UI only (`components/shell/**`, `components/ui/**`, `app/globals.css`); feature pages untouched beyond three shell labels.
- Tokens: type scale 28/22/17/15/13/11 (`text-display` … `text-micro`, `eyebrow`, scaled by A/A+/A++, merged by `cn()`),
  spacing scale `--space-*`, three motion durations, complete dark kitchen tokens, one focus ring (cyan on navy / kitchen).
- Components: `Card` (padding sm/md/lg, `tone="hero"`), `PageHeader` (eyebrow, back, tabs), `Stat` (`loading`),
  `EmptyState`, `Skeleton*` (text, stats, table, list), `Table` (44 px rows, sticky head, `cards` under 768 px, `framed`,
  `dense`), `Button` (readable disabled state, 44 px touch targets), fields (`invalid`, fr-CA pickers), `Tabs` / `LinkTabs`
  (fade on the hidden side, active tab scrolled into view, native select past five sections on phones), `Segmented`,
  `Badge` / `PlatformMark` never under 11 px, one toast style above the phone bar.
- Shell: TakTak help button in the top bar (no floating button over tables or the bottom bar), bottom bar 4 + "Plus"
  sheet (Esc, focus), bell capped at 9+, proper plurals, dismissable demo-data band, « Toute la journée » for all-day hours.
- Checks: typecheck OK, lint 0 errors (1 pre-existing warning), 1531 tests passed + 1 skipped, webpack build OK,
  verify:foodhub 567/0 on 5111/5112. Before/after screens (Po Poulet masked) in `docs/ux/premium-a4/`.
- Brought up to main b40e446 (#43, #50, #51, #54, #72, #86, #89): only this file conflicted (both entries kept). No
  other file is changed on both sides; main's new sign-in page (#86) picks up the shell's 16 px large fields and buttons.
- Brought up to main 47cf850 on 2026-10-29 (screens wall, suite, delivery fixes, registry): `app/globals.css` (both
  reduced-motion blocks and the kitchen 48 px touch rule kept) and this file conflicted; nothing else. — signé : Claude
  (busy-cannon, Claude Code cloud) · 2026-10-29 23:58

## 2026-10-21 — Simpler sign-in page + « Continuer avec Google » (`feature/login-google-signin`)

- One calm sign-in screen: Food Hub mark, big « Continuer avec Google / Continue with Google » (only when `GOOGLE_OAUTH_CLIENT_ID` is set), the code-by-email/text sign-in as the second option, the owner recovery behind a small link; FR first, EN; 44 px targets; first run, code and recovery steps kept.
- Google Sign-In server side (`lib/foodhub/identity/google.ts`): `/api/auth/google/start` (OAuth 2.0 URL, scope openid email profile, state + PKCE S256 + nonce in an httpOnly Secure SameSite=Lax cookie, 10 min) and `/api/auth/google/callback` (code exchange at oauth2.googleapis.com, id_token verified against Google JWKS with a one-hour cache: RS256 signature, iss, aud, exp, nonce, email_verified). Signs in only an active team member whose email is already known, through the same `sessionCookieFor` as the code sign-in (session kind `google`); otherwise the friendly « pas encore dans une équipe » notice. Never creates anyone; per-address throttle and activity log like the other sign-ins.
- Tests `tests/google-signin.test.ts` (fake JWKS; bad signature / issuer / audience / expiry / nonce / alg none; state, cookie and nonce mismatches; unknown, deactivated and unverified emails refused; known email signed in; lock after repeated failures). Owner guide `docs/GOOGLE_SIGNIN.md` + `.env.example` lines.

## 2026-10-17 — Client dashboard (PR #72) brought up to main 6381aec

- `feature/client-dashboard-easy` merged with `origin/main` (#61 to #80). Conflicts: `components/ui/overlay.tsx` (main's
  focus trap and dialog stack kept; the PR's 44 px Modal close and the light-sheet hooks `useEscape` / `useDialogFocus`
  for the phone's "Plus" sheet added back, quiet while a Modal or Drawer is open) and this file (both entries kept).
- Main's own merge of #80 left a broken `lib/foodhub/legal.ts` (two `phoneFeesText`, typecheck and build fail) and stale
  expectations in `tests/legal-pages.test.ts`: both restored to #79's version (4e592e0).
- `FOODHUB_TENANT_ID`: new `isOwnerTenant()` fails closed on a set-but-invalid value (console warning, no crash, owner's
  store list hidden). See `docs/CLIENT_DASHBOARD.md` § 21.
- Checks: typecheck OK, lint 0 errors, 1531 tests passed + 1 skipped, webpack build OK, verify:foodhub 567/0.

## 2026-10-17 — ON2GO.ca hub pages on main (replaces PR #70, `feature/seo-hub-pages-main`)

- PR #70 (`feature/seo-hub-landing`, based on the old `fix/legal-pages-complete`) merged onto main as a new branch: /hub + /en/hub pages, JSON-LD, robots.txt, sitemap.xml, llms.txt, share images, favicon; #77 legal wording (it only reached the legal branch) comes along. Conflicts only in WORKLOG.md and this file (both sides kept).
- Owner's SEO decisions of 2026-10-17: hub name ON2GO.ca; both apps submitted, so "under review by Clover" by default (`FOODHUB_APP_MARKET_STATUS=soon` to go back) and no "planned" price; one statement "14-day free trial, then CAD $50/month per app" + Food Hub extra brand CAD $15 per platform per month + Phone AI CAD $0.25 per AI minute (`lib/foodhub/pricing.ts`, Food Hub numbers re-exported from `pos/clover-pricing.ts`, phone checked against `PHONE_PRICE`); AI phone page = TAKATAK Phone AI (automated assistant, press 0, how minutes are counted); legal pages name TAKATAK Phone AI; email only from `FOODHUB_SUPPORT_EMAIL`; no hours on these pages.
- Fits main: #78 badges on the hub pages (and `NEXT_PUBLIC_CLOVER_APPS_LIVE=foodhub` links the listing / publishes the Offer); #75 storefront `/commander/<slug>` and its sitemap stay indexable (no X-Robots-Tag), tracking pages stay noindex, robots.txt lists both sitemaps.
- Also fixed two merge leftovers already on origin/main: duplicate imports in `lib/foodhub/phone/voice.ts` (main failed typecheck / build and 6 phone test files) and the doubled token sentence in `lib/foodhub/clover-listing.ts`.
- Checks: typecheck OK, lint 0 errors, 1500 tests (1 skipped; 1 storefront-checkout failure also on origin/main), webpack build OK, verify:foodhub 567/0, built app on :4941: 12 hub pages 200 signed out with one parseable JSON-LD graph each, robots / sitemap / llms.txt OK.

## 2026-10-17 — Legal pages name and price TAKATAK Phone AI (`fix/legal-takatak-phone-ai`, re-land of #77)

- #77 (2e18d23) merged into `fix/legal-pages-complete` after #66, so it never reached main; cherry-picked here, product renamed « TAKATAK Phone AI » (FR + EN), `phoneFeesText()` aligned with the merged metering (AI time only, order or not, rounded up per call, never the hold or the person after a transfer, ACTIVE subscriptions only).

## 2026-10-16 — accessible horizontal tab keyboard navigation

Branche `fix/console-tabs-keyboard-20261016`. Roving `tabIndex`, sélection et focus par ArrowLeft/ArrowRight, Home/End avec bouclage, cas de bord testés, aucune mutation métier. PR et CI à vérifier, pas de déploiement. La PR #62 cible séparément le focus des dialogues.

## 2026-10-16 — Modal/drawer keyboard accessibility

Branche `fix/overlay-keyboard-focus-20261016` : focus initial, Tab/Shift+Tab circulaires, gestion Échap uniquement en haut de la pile, restitution du focus précédent, scroll-lock de fenêtres imbriquées, noms et descriptions ARIA ; tests unitaires de la pile et de navigation clavier. Aucun changement de données, de fournisseurs, de déploiement ni de `main`. PR, CI, image et essai navigateur à vérifier au SHA final.

## 2026-10-17 — Commander direct / ON2GO storefront (task 44a, `feature/on2go-storefront`)

- Commission-free pickup ordering page per brand at `/commander/<slug>` (FR first, EN with `?lang=en`): live menu of the brand's kitchen (86s, no alcohol, category hours, unpriced dishes hidden), server-priced cart, Duo / Trio / Combo offered once, pay online (Clover Hosted Checkout link opened in the browser) or at the counter, tracking page, SEO (JSON-LD, sitemap), QR / share kit, owner settings at `/settings/storefront`. Orders enter the existing direct-order pipeline as website orders (`sf_` ref). Everything off until the owner turns it on.
- Review fixes: check-and-take rate limits (address, phone, page, server; parallel-safe, given back when no order is placed), Canada / US phones only (no international or premium texts), unpaid orders capped (25 items, per-brand max 150 $ by default, 40 / h per page, 120 / h per server), last-order cutoff (prep time before closing), same-origin checkout (JSON only, Origin / Sec-Fetch-Site), body streamed and cut at 32 KB, tracking links 7 days and only under their brand, orders by source read from real orders, localized dialog / stepper labels and focus trap.
- Checks: typecheck OK, lint 0 errors, 1004 tests passed / 1 skipped / 1 known tgtg-email failure (not in this branch), webpack build OK, verify:foodhub 554/0 (ports 5910/5911). Not deployed.

## 2026-10-16 — Store availability center (task 44b, `feature/store-availability-center`)

- New page `/stores/availability` (URL only; `/stores`, `/stores/hours` and `stores-tabs.tsx` untouched): status now per kitchen / brand / channel with who paused it (TAKATAK, platform, guard, hours), reopens-at (overnight, holidays, DST), tablets online, and a Clover Online Ordering reminder row (no Clover call; no official pause endpoint found in the Clover docs).
- Status history from the activity log (pause, resume, platform_*, busy, prep, holiday, guard, reopen_failed) with reason and ok / blocked / failed, CSV export. No downtime % (analytics.ts / ops-quality do it).
- Busy schedule per kitchen (`busy_schedule_v1`): busy mode on at a window start (normal + extra, Uber prep push live-gated), back at the end only if the last prep change is still the schedule's; a person's change wins.
- Tablet-off guard (`downtime_guard_v1`, OFF by default): all tablets off for N min during open hours → timed pause of the chosen channels, re-extended every pauseMin/2, resumes only its own pauses; never relay, do-not-touch or FORBIDDEN_STORE_IDS stores; blocked results shown as not sent.
- Special days (Halloween, Remembrance Day, Christmas Eve, Boxing Day, New Year's Eve, Valentine's, Mother's / Father's Day) saved as holidays; publish from /stores/hours.
- Additive wiring: `tickAvailability` (throttled 30 s, never throws) in cron/watch (new `availability` key), pulse after(), instrumentation timer. Docs: docs/STORE_AVAILABILITY.md.
- Review fixes: the guard keeps one episode (`attemptedIds`, `pendingIds`): a store a person resumed is never re-paused in the same episode, a brand opening mid-episode is paused after its own grace time, only blocked / failed stores are retried; every locked DoorDash store (built in, `FOODHUB_MENU_LOCKED_STORES`, Stores → Mapping) is left alone; busy-schedule catch-up and removal documented and tested; bilingual route errors (`errorFr`), labelled chip groups, actor names in FR/EN; new `tests/store-availability-history.test.ts`. Shared file: `components/ui/form.tsx` (additive `disabled` prop on `Chips`).
- Later, in stores-tabs.tsx: `{ href: '/stores/availability', label: t('Disponibilité', 'Availability') }`.

## 2026-10-17 — TAKATAK Phone gate: review fixes (task 41, PR #61)

- Own merchants: `CLOVER_MERCHANT_ID`, `CLOVER_MERCHANT_TOKENS` keys and `FOODHUB_BILLING_EXEMPT_MERCHANTS` count as ours (not only `PHONE_OWN_MERCHANTS`); readiness shows a per-kitchen app check (stop when refused); refused live calls are logged.
- Never dropped: a line with no hand-off number and no kitchen phone rings ON2GO's person, else ON2GO voicemail; an unanswered hand-off goes to voicemail (`ivr/engine.ts` `directLineFallback`).
- Live call + check failed (database) fails open; setup still refuses. ON2GO "place an order" gives Clover 1 s (`ORDERING_GATE_BUDGET_MS`). Setup: kitchens keyed by line + location (reordering brands never re-checks), "changes not saved; the line stays as it was" for a line already on, and a line mixing our kitchens with a client's is refused.

## 2026-10-17 — TAKATAK Phone: the app check wired into the phone module (task 41, PR #61)

- New `lib/foodhub/phone/gate.ts` (`kitchenPhoneGate` / `linePhoneGate`): `voiceAiEntitled` for the kitchen's own Clover merchant. Live call (`startCall`): refused = handed to the line's person (hand-off number, else kitchen phone), never hung up, no AI minute. ON2GO menu "place an order": refused = a person / voicemail. Pay link (`phonePaymentPlan`): refused = counter / call back. Switching a line on (`savePhoneSettings`): strict, FR / EN reason, nothing saved.
- Unchanged without `CLOVER_PHONE_APP_ID` (nothing checked) and for `PHONE_OWN_MERCHANTS` or a kitchen with no Clover merchant of its own. ON2GO `ivr/[step]` 204 answers fixed (`new Response(null, { status: 204 })`). Tests: `tests/phone-app-gate.test.ts`, plus cases in `ivr.test.ts` and `ai-phone-paylink.test.ts`.

## 2026-10-17 — TAKATAK Phone: review round 3 fixes (task 41, PR #61)

- AI minutes stop at the hand-off even when a slow AI turn finishes later: the AI-end time is also kept outside the call record (`markAiEnded`, atomic insert) and a late turn never writes its older copy back.
- Phone minutes: every change out of "pending" is claimed (attempt owner + POST claim), so a stale copy can never turn "reported" back into "pending" (no double charge); a "sending" left behind becomes "uncertain" and is logged once; settle runs oldest first with a send budget (waiting minutes are free), so one unreachable merchant never starves others; `no_metered_id` calls are a warning in Settings.
- Low-credit alert: one key per provider, open saved before the claim (a failed write never silences it), re-sent at most every 10 min until a channel delivers, Anthropic recovery checked on every successful AI request, and lines with no hand-off number are named ("no fallback: calls are hung up").

## 2026-10-17 — TAKATAK Phone: per-minute pricing, low-credit alert (task 41, PR #61)

- Owner decision: the voice AI Clover app is **TAKATAK Phone**; 14-day free trial, then CAD $50/month + a Clover metered charge of CAD $0.25 per minute the AI is on the line (order or not). Per-order metering removed (`recordPhoneOrder`, allowance, tiers, `CLOVER_PHONE_METERED_ORDER_ID`, `CLOVER_PHONE_PRO_SUBSCRIPTION_IDS`).
- New `lib/foodhub/pos/clover-phone-minutes.ts` (ceil(AI seconds / 60), ACTIVE merchants only, once per call SID via `repo.claimKv` (same as PR #69), saved before sending, uncertain never re-sent, definite pre-send failures retried 3×, dry run unless `FOODHUB_PHONE_METERED_ENABLED=true`), `lib/foodhub/phone/metering.ts` (status callback → kitchen's own merchant), AI start/stop marks on the call (`aiStartedAt` / `aiEndedAt`), settle every 10 min in the expansion tick, Settings → Clover app "Per-minute billing" dry-run preview.
- New `lib/foodhub/phone/credit-alert.ts`: one owner alert per low-credit incident (Anthropic via the breaker, Twilio via texts / calls), re-armed on recovery. Voice status route now answers a real 204.
- Env names: `CLOVER_PHONE_METERED_MINUTE_ID`, `FOODHUB_PHONE_METERED_ENABLED`, `FOODHUB_BILLING_EXEMPT_MERCHANTS`. Docs: `docs/CLOVER_MULTI_APP.md`.

## 2026-10-16 — Clover billing: subscription status + extra-brand metered billing (`feature/clover-billing-extra-brands`)

- Stacked on `feature/clover-voice-ai-app` (reuses its app registry, token store and billing_info reader). Owner's price: tier "Standard" CAD $50/month (Canada, 14-day trial) + metered "Extra brand, per platform, per month" CAD $15 (first brand included; each extra brand × each of Uber Eats / DoorDash / SkipTheDishes it is on).
- New `lib/foodhub/pos/clover-pricing.ts` (prices, FR/EN copy) and `lib/foodhub/pos/clover-extra-brands.ts`: per-merchant subscription status (cached 15 min, trial days left), unit counting from store mappings (oldest brand or « marque principale » is free; TGTG and deactivated brands never count), monthly metered report (OFF unless `FOODHUB_CLOVER_METERED_ENABLED=true`; `CLOVER_METERED_EXTRA_BRAND_ID`; `FOODHUB_BILLING_EXEMPT_MERCHANTS` never billed; idempotent per merchant and month, 3 tries, lost answers never re-sent), billing log, dry run, price quote. Settings → Clover app → « Facturation Clover »; `components/billing/extra-brand-price.tsx` shows « +15 $/mois pour cette plateforme » before adding a brand or connecting a store. Listing copy no longer says "free". Owner steps: `docs/CLOVER_BILLING.md`.
- Review fixes (8 findings, all real, all fixed): a 5xx / 408 / broken connection after sending is "uncertain" and never re-sent (only a 4xx or no connection is retried); each send try is claimed with one atomic `fh_kv` insert (`claimKv`), so two containers never send the same month; a billing run that cannot read the catalog or the « marque principale » marks records no count (`getCatalog({ strict })`, `primaryBrands({ strict })`; `setPrimaryBrand` never wipes other marks on a failed read); only the Standard tier is billed (`CLOVER_FOODHUB_STANDARD_PLAN_IDS`, else name "Standard" and not $0; dry run shows « Non facturé : forfait X »); `PHONE_OWN_MERCHANTS` is exempt too; Uber activation quotes all stores together (`POST /api/foodhub/clover-billing/quote`, « +30 $/mois : 2 marques sur Uber Eats »); a new brand's notice is tied to a merchant when known, else worded as a condition; the section says a main-brand change applies next month.
- Checks: typecheck OK, lint 0 errors, 1032 tests passed (1 skipped; 1 Windows-only CRLF failure in tests/tgtg-email.test.ts from main), webpack build OK, e2e 554/0.

## 2026-10-16 — AI phone as a second Clover app: multi-app plumbing (task 41)

- Branch `feature/clover-voice-ai-app` (PR #61). One backend, two Clover App Market apps: TAKATAK Food Hub (unchanged) and the AI phone app, sold separately. New `lib/foodhub/pos/clover-apps.ts` (registry), per-app OAuth in `clover-oauth.ts` (optional app argument, Food Hub default), phone routes `/api/foodhub/clover-connect/phone/{start,callback}` and `/api/foodhub/webhooks/clover/phone` (404 until `CLOVER_PHONE_APP_ID` is set), tokens per (app, merchant), uninstall of one app only, `clover-entitlement.ts` (`voiceAiEntitled`, `recordPhoneOrder`, `appInstalled`, `phoneCloverToken`), Settings → Clover app "Clover apps on this server".
- Without the new env vars nothing changes. `lib/foodhub/phone/**` not touched: wiring steps in `docs/CLOVER_MULTI_APP.md`. Review fixes (PR #61): live-call check answers within 2.5 s when Clover hangs (failure remembered 2 min); phone billing status in its own per-merchant key and every token-map write serialized (no lost refresh token); charges saved before sending, pending ones settled on the next ACTIVE answer, lost answers never re-sent; Pro tier by Clover subscription ID; Settings section only once the phone app is set, approve/disconnect owner-only and per app; Food Hub keys read raw as before. Checks: typecheck OK, lint 0 errors, 993 tests (1 skipped; 1 Windows-only CRLF failure in tests/tgtg-email.test.ts from main), webpack build OK, e2e 554/0.

## 2026-10-16 — AI phone disclosure + card redaction (legal review 2a items 3–4, `fix/phone-ai-disclosure`)

- Both assistants now introduce themselves as automated (« Je suis l’assistante automatisée » / "I’m the automated assistant" / "Soy su asistente automatizada"), say the call is transcribed (to take the order / to handle the request) and that 0 reaches a person, one short sentence per part, Québec French first; "virtuel / virtual" wording removed (style.ts selfIntro, twilio.ts GREETING, ivr/engine.ts orderIntro, console intro).
- ON2GO menu: the notice (`GREETING_NOTICE` in ivr/tree.ts) is kept apart from OWNER_GREETING, so an edited greeting or a recorded MP3 can never drop it; it is said again in English / Spanish after a language switch. Key 0 reaches a person even when the tree has no enabled 0 option.
- Ordering line (voice.ts callerTurn + simulator): a card number said or typed is refused like on the ON2GO menu (never stored, never sent to the AI); every stored transcript line goes through `redactCards` (calls.ts say).
- Review fixes: card numbers read in groups with the punctuation speech recognition adds ("4111, 1111, …", periods, double spaces) are found (ivr/words.ts CARD_RUN, length + Luhn on the digits only); a card typed one key per turn on the ordering line is refused at the 13th key, the keys already noted are scrubbed from the transcript and the AI history, the rest of the card is refused too, 0 still reaches a person; the AI's own words are redacted in the stored AI history (agent.ts storedContent); "English, I want a chicken" (both lines + simulator) hears the notice in the new language before the answer; the Spanish "automatizada / automatizado" follows the Spanish voice, not the French one.
- Checks: typecheck OK, lint 0 errors, 968 tests passed, 1 skipped; 1 pre-existing local-only failure in tests/tgtg-email.test.ts (Windows autocrlf turns the .eml fixture into CRLF; passes with LF, file untouched here); webpack build OK, verify:foodhub 554/0. Not deployed.

## 2026-10-16 — ON2GO Hub pages, second review (task 45, `feature/seo-hub-landing`)

- Status wording never ahead of the facts: "L’application sera bientôt offerte sur le Clover App Market" (no more "en
  révision chez Clover": nothing is submitted yet); `FOODHUB_APP_MARKET_STATUS=review` turns that wording on later.
- DoorDash and SkipTheDishes: « Intégration en cours de certification avec … » note, badge on the links, `{pending}`
  line in the platforms FAQ and llms.txt; their pages are `noindex, follow` and out of the sitemap and llms.txt until
  `FOODHUB_PUBLIC_LIVE_PLATFORMS` lists them (default `uber`).
- `/media/` (dish photos used on on2go.ca) indexable again; draft legal pages `noindex, follow` until approved.
- `/` keeps its query string on the way to `/hub` (fbclid / utm links no longer land on `/login`); still 307 on purpose.
- Hub pages `Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`. In production a non-https
  `FOODHUB_PUBLIC_URL` falls back to `https://foodhub.on2go.ca` for canonicals, sitemap, robots and JSON-LD.
- Copy: allergies red on screen only, « par application », « heures de pointe », « versements », « 15 $/mois … taxes en
  sus » (pricing sentence, meta description, FAQ, JSON-LD Offer), "days of free trial", llms.txt English colon.
  Schema: `eligibleRegion` Canada + identifier CA, `primaryImageOfPage` ImageObject; docs: the Software App rating
  warning stays until genuine Clover App Market reviews exist.
- Tests: 32 in `tests/public-hub.test.ts`; e2e: no X-Robots-Tag on `/hub`, `/en/hub/pricing`, `/media/<photo>`; public
  cache header; `/?utm_source=x&fbclid=y` → `/hub` with query; absolute https canonical; DoorDash page noindex; draft
  legal page noindex.

- New public, indexable pages, French first with an English twin: `/hub` (landing), `/hub/tarifs`,
  `/hub/integrations/{uber-eats,doordash,skipthedishes}-clover`, `/hub/ecran-de-cuisine-clover`,
  `/hub/telephone-ia-restaurant` and `/en/hub/…`. Server-rendered, no session, no database, no page-specific client
  component, no trackers (the root layout's boot script and the Next.js runtime still load).
- Product facts reused from the Clover App Market listing (`clover-listing.ts`); prices in `lib/foodhub/pricing.ts`
  (14-day trial, $50/month per app, $15 per extra brand per platform, billed by Clover); FAQ and examples are built from
  those constants and say "(planned launch pricing)" until `FOODHUB_APP_MARKET_URL` is set. Too Good To Go only "when
  your account offers an order feed" (the hub has its own tagline without it; a test fails on any unconditional mention
  in text, JSON-LD, metadata or llms.txt); AI phone "coming soon, separate app", in the planned tense.
- JSON-LD: Organization (ON2GO Hub, alt. TAKATAK Food Hub, legal name from env, address), SoftwareApplication
  (BusinessApplication, Clover), WebPage, FAQPage = visible FAQ (each shared question on one page only), breadcrumbs;
  shared nodes keep one url (`/hub`); Offer only when `FOODHUB_APP_MARKET_URL` is set; never a rating (Search
  Console's Software App warning is expected until then, see `docs/FOODHUB.md`). Title ≤ 60, description ≤ 155, canonical, hreflang fr-CA / en-CA / x-default, share images
  `public/og/hub-{fr,en}.png`.
- `robots.txt` (blocks only `/api/`, so private pages show their noindex), `sitemap.xml` (hub pages; the 3 legal pages
  only once `FOODHUB_LEGAL_APPROVED=true`), `llms.txt`, `favicon.ico`. `/icons/` is indexable (Organization logo).
- `proxy.ts`: public site paths (exact `/hub`, `/en/hub`, prefixes `/hub/`, `/en/hub/`, `/og/`; `/hubx` stays
  private); language fixed by path (header read first by `getLang()`); anonymous `/` → `/hub` (`FOODHUB_PUBLIC_HOME=off`
  restores `/login`; tablets and signed-in users unchanged); `X-Robots-Tag: noindex` on every non-public response.
- e2e: the "/ without sign-in" check now expects `/hub`, and new checks cover the public pages, robots, sitemap, llms.
- Built on `fix/legal-pages-complete` (PR #66: paid pricing in the terms and support FAQ, no more "free"): merge #66
  first; this PR is stacked on it.
- Checks: typecheck OK, lint 0 errors (1 old warning), 1003 tests passed (27 in `tests/public-hub.test.ts`, 3 in
  `tests/i18n-server-lang.test.ts`), 1 skipped, 1 failure also on `origin/main` (`tests/tgtg-email.test.ts` "forged Too
  Good To Go From", Windows CRLF checkout artifact, not touched here); webpack build OK; verify:foodhub 560/0.
- Owner after merge: redeploy; optional env `FOODHUB_APP_MARKET_URL`, `FOODHUB_PUBLIC_SAME_AS`; Search Console
  URL-prefix property `https://foodhub.on2go.ca/` + sitemap; link the page from LinkedIn / YouTube / on2go.ca only once
  the legal Draft banner is gone (`FOODHUB_LEGAL_APPROVED=true` also adds the legal pages to the sitemap).

## 2026-10-17 — Legal pages name TAKATAK Phone (`fix/legal-takatak-phone`, stacked on #66)

- The Clover App Market review of the second app, TAKATAK Phone, uses the same `/legal/privacy` and `/legal/terms` URLs. Privacy §1 (FR + EN) now also covers the Clover app « TAKATAK Phone » (automated phone assistant: answers calls, takes orders, texts a Clover payment link; its data = the calls, voicemail and direct orders of §2). Both pages' header and title name both apps.
- Terms §1: « le service » = both apps; the caller is told it is an automated assistant and can press 0 for a person. §6 and the support FAQ: TAKATAK Food Hub price unchanged; TAKATAK Phone = 14-day free trial, then CAD $50/month + CAD $0.25 per minute the assistant is on the line (rounded up per call, not after a transfer to a person, never in the trial), billed only by Clover through the Clover App Market, Canada only (`phoneFeesText()`; env `FOODHUB_PHONE_TRIAL_DAYS`, `FOODHUB_PHONE_MONTHLY_PRICE_CAD`, `FOODHUB_PHONE_MINUTE_PRICE_CAD`, defaults 14/50/0.25). §11 names both apps as independent software.

## 2026-10-16 — Legal pages complete for Clover review (`fix/legal-pages-complete`)

- Privacy policy (FR then EN): §1 and §2 now cover the phone lines (caller number, transcripts, voicemail recordings), customer texts, the couriers' page, direct orders (website, phone, Clover Online Ordering) and more Clover data (merchant address, Online Ordering orders with the customer's name, payments, refunds). §4 lists Twilio, Google (speech, through Twilio), Anthropic (phone assistant; never approves refunds or payments), DoorDash Drive / Uber Direct / SkipTheDishes delivery (they receive the customer's name, number and email, address and order), team-chat alerts and MochaHost mail. No order aggregator is named. §5: database in Montréal, app server and Twilio / Anthropic / Google in the US; the "we assess" promise is gone. §6: deletion on request within 30 days (sales data kept for tax), no destruction promise; Clover tokens deleted "when Clover notifies us, or on request". §8: deletion, complaints, written answer within 30 days, press 0 for a person.
- Terms: §6 and the support FAQ follow the owner's 2026-10-16 pricing (not the 2a sheet's "free"): 14-day free trial, then CAD $50 per month per app, each additional brand CAD $15 per month per platform, billed only by Clover (one `feesText()`; env `FOODHUB_TRIAL_DAYS`, `FOODHUB_MONTHLY_PRICE_CAD`, `FOODHUB_EXTRA_BRAND_PRICE_CAD`, defaults 14/50/15). §8 liability cap = amounts paid for the service through Clover billing (for the adviser). §9 same token wording; new §12 on the merchant's customers' personal information (we act as service provider); contact moves to §13. Clover listing copy uses the same token wording.
- `/legal` redirects to `/legal/support` and is public in `proxy.ts` (it sent visitors to sign-in). Company, address, phone, email and officer stay env-driven (`FOODHUB_LEGAL_*`, `FOODHUB_SUPPORT_*`, `FOODHUB_PRIVACY_OFFICER`); the draft banner stays until `FOODHUB_LEGAL_APPROVED=true`.
- Not in this branch (AI-phone branch): greeting wording "automated assistant, call transcribed, press 0" in `lib/foodhub/phone/twilio.ts`, `ivr/tree.ts`, `ivr/engine.ts`, and `redactCards` in `voice.ts` callerTurn.
- Checks: typecheck OK, lint 0 errors, 973 tests passed + 1 skipped (19 in `tests/legal-pages.test.ts`); 1 failure in `tests/tgtg-email.test.ts` (forged From): a Windows CRLF checkout artifact, passes with LF fixtures, not touched here; webpack build OK, verify:foodhub 554/0. Not deployed.

## 2026-10-16 — Client dashboard: simple view, full view, platform scope (task 40)

- Branch `feature/client-dashboard-easy` (from `origin/main` 444e8f2), not merged. Spec and status: `docs/CLIENT_DASHBOARD.md`.
- Simple view by default (6-item rail, phone bar of 4, avatar menu with language, text size and the "Vue complète" switch for owners and managers; cookie `fh_view` read on the server). Full view = the console before, unchanged.
- Scope gains the platform (`?channel=`) with store counts in the switcher (bottom sheet on phones) and filter chips; Home (4 numbers, To do, By platform, Get started), Orders (Actives / Planifiées / Historique), Alerts, Sales & trends, Reports and the new Restaurants → Tous les magasins follow it. Alarms, bell, badges and the kitchen screen never follow a brand or a platform.
- Read-only API additions: `channels=` on `/api/foodhub/command` (output unchanged without it, tested), `locations=` on `/api/foodhub/incidents`. The owner's DoorDash list is gated to the owner's tenant. No webhook, order write, Clover or menu-publish change; no env var, no migration.
- Review fixes (all majors and minors): Home numbers fit a phone, contrast, "Demander le branchement" on Get started, pause on the picked platform only, `/alerts?i=` links always show their alert, chip ARIA, 44 px targets, Épuisés wording, page titles, plain words. List in `docs/CLIENT_DASHBOARD.md` §22.
- Checks after the review fixes: typecheck OK, lint 0 errors, 983 tests passed + 1 skipped (1 failure in `tests/tgtg-email.test.ts`, also on `origin/main`, not touched here), webpack build OK, verify:foodhub 554/0 (32 screens). Env check: `FOODHUB_TENANT_ID` unset or `takatak` in production. Not merged, not deployed: ready for owner review/merge.

## 2026-10-16 — Uber store kitchen mapping (task 39, `fix/uber-store-kitchen-mapping`)

- The 7 Uber UUIDs in `data/actual/platform-stores-uber.json` are at 5839 Jean-Talon E (Saint-Léonard) in Uber's own records (Uber names them "(Hochelaga)"); production maps them to `NDG_6284`. That mapping was typed by hand in the console, so it lives only in the production `fh_channel_stores` rows: no repo seed or code defaulted Uber stores to NDG.
- Repo: data file records `SAINT_LEONARD` + Uber's name/address for the 7, plus the 9 live NDG UUIDs as an unmapped reference list (no Po Poulet). Stores → Mapping suggests the recorded kitchen (never a guess from the "(Hochelaga)" name) and warns about a known store mapped elsewhere, with a **Move** button. Production fix = owner steps / SQL in the pull request; production not changed.
- Checks: typecheck OK, lint 0 errors, 816 tests (1 skipped), webpack build OK, verify 541/0.

## 2026-10-16 — Menu safety + per-brand menus (task 37, `feature/menu-safety-brand-menus`)

- Clover → platforms: the Clover webhook now obeys `FOODHUB_CLOVER_INVENTORY_SYNC=off` (the polling already did). Locked and "Do not touch" stores are left out BEFORE the fan-out (no call, no Food Hub 86 state). A store follows the Clover merchant set on it under Stores → Mapping, or the default one (`CLOVER_MERCHANT_ID`) when none is set — as before, so nothing changes for today's stores. A location where the stores follow different merchants is not 86'd; one `clover_86_skipped` activity line per out-of-stock says why. An 86 Clover made earlier is always switched back on when Clover restocks, even where no store follows that merchant any more (`clover_86` origin keys).
- Deviation from C1 as first written ("stores without a merchant never count"): rejected after review, because with no mapping done every Clover 86 would stop silently and old Clover 86s would stay stuck. Owner can still ask for the stricter rule.
- DoorDash Menu Request (pull) and Item Polling answer 409 for a "Do not touch" store, like a locked one; the Deliverect product push refuses locked and "Do not touch" stores.
- Clover import: `excludeCategories` (default "Menu Employés", "INSTORE PROMOTIONS", "Menu promotionnel"; accents and case ignored) — the real export now imports exactly the 175 DoorDash-menu dishes.
- Per-brand dishes on a shared menu (`menu_brand_dishes_v1`): a follower brand shows only its picked dishes (by ref or Clover id), with the option groups they use (Duo / Trio / Combo) and their categories; applied in `getBrandMenu` and the 86 fan-out; edited in Menu → Menu partagé. A list that matches nothing never publishes an empty menu. Order line mapping still uses the whole shared menu.
- Review fixes: a follower with a dish list that stops sharing gets a copy of ITS dishes only (never the whole master menu; no copy at all when its list matches nothing); the "moved to another menu" timer copy keeps only its dishes' timers. A staff 86 reads the dish lists before saving any state. DoorDash Menu Request for a follower whose list matches nothing answers 409 with the reason and logs `menu_pull_refused`. Dish refs longer than 120 characters are refused by the API and dropped when read.
- Checks: typecheck OK, lint 0 errors, 841 tests passed, 1 skipped (+30 in tests/menu-safety-brand-menus.test.ts), webpack build OK, verify:foodhub 554/0. Not deployed.
- Owner after merge: nothing required for Clover 86s (stores without a merchant still follow `CLOVER_MERCHANT_ID`); set a merchant under Stores → Mapping only for a store that uses another Clover register. Menu → Shared menu: pick each brand's dishes, then publish those brands.

## 2026-10-16 — AI phone go-live (task 34, branch `feature/ai-phone-quebec-paylink`)

- Finished the paused WIP (f1402bf) and verified it. Voices and words: Québec French by default (understands France French), North-American English, Latin-American Spanish (Mexican / Cuban words), professional and short. Audit fixes: the keypad menu takes over when the AI fails (never a loop, never "je n'ai pas compris"); the order number, time and payment are always said, even with end_call in the same answer; each kitchen's real hours go to both assistants and hours never set refuse the order (a person takes it); AI authentication / credit failures pause the AI (keypad mode, one team-chat alert); texted links are pages that answer; a voicemail is marked emailed only once sent; FOODHUB_PUBLIC_URL trimmed and Twilio URL errors caught.
- Payment link by text (Clover Hosted Checkout, only when CLOVER_ECOMM_PRIVATE_KEY is set): the order is held, released exactly once when paid (pickup: kitchen ticket; delivery: courier), one reminder, expiry with a courtesy text, late or double payments flagged for a refund by a person.
- Duo (+2,50 $) / Trio (+5,42 $) / Combo (+7,58 $) read from the item's Clover modifier groups: offered once per call, at most one per item, the drink always asked (add_upsell); the Clover modifier id travels on the order line and goes to Clover as a real modification. Ticket printed on the kitchen's printer (CLOVER_PRINT_DEVICES "MID|LOCATION"). FOODHUB_CLOVER_NO_REGISTER keeps orders of a kitchen without a register out of Clover. Po Poulet only at Saint-Léonard (Hochelaga allowance removed).
- Console: Settings → Expansion → AI phone gets « Prêt pour les appels de test ? » (read-only checks) and a call simulator (real handlers, dry run: nothing sent). Without the new env vars, ordering works as before (pay at the counter).
- Review fixes (13 findings): a language word inside an order ("French fries", "Spanish rice", "frites à l'anglaise") never switches the language, and keys 2 / 3 switch it only on the greeting; in keypad mode a sentence starting with "no" is routed, only "non merci" / "that's all" alone ends the call; a delivery paid while the kitchen is closed (or for the wrong amount) gets no automatic courier and booking a courier keeps that flag; the courier tip is an untaxed line on Clover's page and the texted total is what Clover charges; merchants without GST / QST rates get no link, and a failed link lets the caller pay at the counter; only credit / billing / model 400s pause the AI, simulator and test calls never touch the breaker; the poller matches our whole mark and never releases a short payment; simulator owner-only with the fictional 555 caller; /p/ rate limit on the proxy's client IP, pruned, and a 10 s check cooldown; stored voices kept when well-formed.
- Deploy notes (behaviour that changes with no new env var): AI phone orders are refused when a brand's hours were never set (check Settings → Hours for every phone brand before merging, the readiness panel flags it); tickExpansion runs tickIvr even with every expansion switch off; on2go.ca placeholders resolve to https://on2go.ca; the IVR menu and yes/no steps use googlev2_telephony_short; Po Poulet lines outside Saint-Léonard are stripped / disabled; the payment-link release is "exactly once" with ONE Food Hub process (one Coolify container) — add an atomic claim before scaling out.
- Checks: typecheck OK, lint 0 errors, 849 tests (1 skipped), webpack build OK, verify:foodhub 541/0. Ready for owner review/merge.

## 2026-10-16 — Too Good To Go order e-mails (task 36)

- Branch `feature/tgtg-email-orders`: TGTG reservation / cancellation e-mails → Food Hub order on the same pipeline (kitchen screen, Clover order type "Too Good To Go", ticket with customer, bags, pickup window and TGTG code, paid with the "Too Good To Go" tender at pickup). Cancel = order cancelled, Clover order flagged "CANCELLED" (never deleted). Idempotent by Message-ID + TGTG code; unreadable e-mails go to an attention list.
- Sources: read-only IMAP poller (`imapflow`, `mailparser`) on the existing heartbeat, and a token-protected webhook for forwarding services. Feature off unless `TGTG_IMAP_*` or `TGTG_EMAIL_WEBHOOK_SECRET` is set. Owner steps: `docs/TGTG_EMAIL_ORDERS.md`.
- Review fixes (same day): a code needs a digit and a marker ("Order confirmation" is never a code); only From counts and the mailbox server must show dkim=pass / dmarc=pass; the "Too Good To Go" order type is forced only for e-mail orders; unmapped stores are never sent to Clover (unmap stops routing); one bad e-mail is kept as "error" and never blocks the poller; price paid by priority; cancel flag honours FOODHUB_CLOVER_DELETE_CANCELLED=off and keeps the note; webhook ?token= is opt-in and the 5 MB cap is enforced while reading. Checks: typecheck, lint 0 errors, 846 tests, webpack build, e2e 554/0.

## 2026-10-16 — DoorDash sandbox-safe mode (task 38, `feature/doordash-sandbox-safe-mode`, PR #56)

- DoorDash opened Marketplace for the org in SANDBOX only. New sandbox-safe mode lets the sandbox webhooks reach production
  Food Hub with no effect on real operations: sandbox traffic (DOORDASH_ENV=sandbox, a `_sandbox` provider type,
  DOORDASH_SANDBOX_STORE_IDS, a `_sandbox` provider_type in the payload, or an event about a held test order) becomes a
  TEST order in Settings → Plateformes et Clover → Essais DoorDash (bac à sable): never in the orders table, so never
  Clover, print, kitchen ring, Watchtower, SMS/calls, money or reports.
- The DoorDash side runs with the same calls as a real order (confirm with prep_time, reject with DoorDash failure codes,
  ready, merchant cancel, DoorDash cancel / Dasher / release / adjustment, menu pull, menu push, 86, pause), aimed only at
  the test store (a virtual store, never in the Stores table). With sandbox keys, real stores are refused for every
  DoorDash call and their status is not read (no false "deactivated" alert). Po Poulet NDG can never be a test store.
- Webhook auth (DOORDASH_WEBHOOK_SECRET in Authorization) unchanged and checked first. Without the new settings, behaviour
  is unchanged. Owner steps: docs/DOORDASH_SANDBOX.md. Tests: tests/doordash-sandbox.test.ts.
- Review fixes (same PR): the sandbox decision is taken when the webhook arrives and saved on its inbox entry, so a retry,
  the recovery runner or a Replay after DOORDASH_ENV changed never sends a test order to the kitchen; every test order id
  is kept in a permanent set (never emptied by the 50-order cap or Clear); a sandbox entry is never cut off by the
  3-minute answer window (no failed entry, activity line or Watchtower incident). New DOORDASH_SANDBOX_WEBHOOK_SECRET:
  the Sandbox subscriptions' own Authorization value, every request with it is a test whatever DOORDASH_ENV says. Item
  polling and cart validation answer the test store and refuse real stores under sandbox (409). A store mapped in Food
  Hub is never a test store (even if listed; the screen warns). The Reporting API is refused with the sandbox key unless
  DOORDASH_REPORTS_* is set. A `_sandbox` DOORDASH_PROVIDER_TYPE alone no longer turns the mode on (warning only).
  Docs step 6: delete the Sandbox subscriptions first, keep DOORDASH_SANDBOX_STORE_IDS and the sandbox secret.

## 2026-10-16 — Kitchen UI accessibility and reconciliation

PR #52 (`fix/console-kitchen-a11y`): kitchen tokens on document root and first paint, reduced motion, 48px controls, PIN shake, bilingual loading/error, regression tests. Manually reconciled feature branch with `main` `444e8f2e` to retain merged Clover test-order PR #53 and all its unrelated code. GitHub CI/image pending on latest PR branch, no production rollout/connector toggles. Merge remains owner-only.

## 2026-10-15 — Owner-authorized automatic production activation

- Reusing PR #49. Existing Coolify resource rebound to its installed GitHub App, push deployment enabled, source commit available to Docker and health monitoring enabled. Historical Actions deployment controller disabled to keep one production writer while GitHub runner billing is blocked.
- Dockerfile enforces isolated audit/check/build/E2E plus final pruned runtime smoke; production health requires a real healthy database. Fixed Vitest to include the verifier's `.mjs` regressions. Local audit/typecheck/lint/build passed, 807 unit tests passed (2 skipped), E2E 536/0.
- Private media/configuration backup and rollback image retained on Contabo. Existing Supabase/session/media preserved. Automatic Webhook success and exact live main-SHA proof still pending at this commit; no live connector certification claimed.

## 2026-10-14 — Live release proof and agent handoff

- Branch `agent/foodhub-deployment-verifier`: new `npm run verify:live` command and mock-only tests for exact SHA, ON2GO public feed/CORS, health, login and private orders route. Five public continuity docs added without copying local private task files.
- PR #48 remains open and green; `main` = `bb353ccfa82a7ba5e3d7af488e0da6bf03746c09` at inspection. Coolify deployment workflow remains gated/skipped; production success is **not** claimed. See `docs/AGENT_HANDOFF.md` and issue #46.

Newest first. Every session reads this before starting (see `CLAUDE.md`) and updates its own row at the end of each
piece of work. The plan itself is `docs/MASTER_PLAN.md`. Operations (support, emails, portals) are tracked privately in
`private/CLAIMS.md` and `private/OPS_LOG.md` in the main checkout, never in git.

## Task board (one task = one branch = one owner; edit only your own row)

> Since 2026-10-08 the **live board is `private/TASKS.md`** (local, git-ignored, main checkout). This copy is a snapshot, updated by pull requests only, never by a commit on `main`.

| # | Task | Branch / place | Owner (session) | Status | Next step |
|---|---|---|---|---|---|
| 1 | Production database | Coolify env | owner + main session | FIXED 2026-10-08: NEXT_PUBLIC_SUPABASE_URL pointed to the wrong project (TAKATAK Dashboard V1, eu-west-1); now takatak-foodhub (ca-central-1, Montréal), which already has all fh_* tables. Key pasted by owner | Restart after the running deploy if /api/health database is not ok. |
| 2 | Reconcile PR #6 with `main` | `reconcile-pr6` | Food Hub ↔ Clover backend session | MERGED (PR #9, 1fb58d6). Re-verified after task 9: 386/386 tests, webpack OK, verify 492/0 | Owner closes PR #6 without merging; deletes branch claude/brave-sagan-lmgsnp. |
| 3 | "Extra loud" kitchen alarm | `uber-eats-final` (`46e5046`, not in `main`) | the Uber session | TODO | Open a small PR of `46e5046` onto `main`. |
| 4 | Stray commit `7e99455` | `claude/brave-sagan-lmgsnp` | Food Hub ↔ Clover backend session | DONE: superseded (main has a superset posRetry type; job kind unused) | Owner may delete the branch `claude/brave-sagan-lmgsnp`. |
| 5 | Point platforms at `https://foodhub.on2go.ca` + end-to-end connections (Clover, Uber, DoorDash, sign-in codes) | Coolify env + Uber / DoorDash / Clover developer settings + branch `connections-golive` if code is needed | Connections agent (main session) | IN PROGRESS (claimed 2026-10-08 ~02:45 UTC) | Production DB key first (task 1, owner). Then FOODHUB_PUBLIC_URL, platform URLs, Clover connect, SMS/email codes (Twilio/Resend), test order through each path. |
| 6 | Phase 3 look and feel | local `wf/look`, `wf/kitchen` (PR #6 session) | the PR #6 session | PAUSED | Finish after task 2. |
| 7 | Brand websites without WordPress | separate repo `brand-sites` (local, no GitHub repo yet) | main session | READY, needs a GitHub repo | Owner creates private repo `takatakca/brand-sites` → push → Coolify resource (Dockerfile, port 80, `/healthz`). |
| 8 | SEO + consent kit on 12 website repos | branch `seo-legal-kit` in each `takatakca/*` site repo | main session | DONE, pushed | Owner reviews and merges each pull request. |
| 9 | SESSION_SECRET never generated + webpack client build fix | `fix/session-secret-stable` | Clover Marketplace session | MERGED (PR #8, 3a949e6) | Owner sets SESSION_SECRET in Coolify once (never change it). |
| 10 | Website orders through Clover (pppmtl.com first) shown on the Food Hub kitchen tablet, Clover keeps control | `clover-website-orders` (b8a818b) | Clover integration agent (main session) | MERGED (PR #10, f6c7bef), deployed 2026-10-08 04:35 UTC | Owner opens https://github.com/takatakca/foodhubca/compare/main...clover-website-orders?expand=1 after task 9 is merged; rerun the webpack build; merge, deploy; then follow docs/CLOVER_WEBSITE_ORDERS.md §4 (Clover online ordering on, pppmtl.com button, Orders webhook, FOODHUB_CLOVER_WEBSITE_BRAND) and place one test order + one refund. |
| 11 | Platform API research for Marketplace approval | `api-research` (277588f, docs only) | API research agent (main session) | DONE, pushed | Owner merges https://github.com/takatakca/foodhubca/compare/main...api-research?expand=1 ; owner starts the DoorDash application + asks for an Enterprise Partner Manager. Developer backlog (section 6) = task 13. |
| 12 | pppmtl.com wired to Clover (real items/photos/options, Clover Hosted Checkout) + tablet mirror | pppmtl `clover-direct` (d7b4366) + foodhubca `clover-website-menu` (0d7c76a, on top of task 10) | Clover website menu agent | DONE, pushed. pppmtl 79/79, build OK; foodhubca 372/372, verify 486/0 | Owner: pppmtl docs/integrations/clover.md §4–5 (host on Lovable or Coolify, Clover Hosted Checkout token + webhook secret + REST token); merge foodhubca 10 → 12; open pppmtl PR (syncs to Lovable); one real test order + refund. |
| 13 | Certification backlog (PLATFORM_API_RESEARCH §6) | `certification-backlog` (1a5fe62, main merged in) | Certification agent | DONE, pushed. 11 items coded, SOW skipped, Uber prep time TODO. Checks: 426/426 tests, webpack OK, verify 506/0 | Owner opens the PR (https://github.com/takatakca/foodhubca/compare/main...certification-backlog?expand=1), merges after task 12, deploys; then the owner actions and platform questions in docs/CERTIFICATION_BACKLOG.md |
| 14 | Move Supabase project "TAKATAK User Official Dashboard V1" from eu-west-1 (Ireland) to ca-central-1 (Montréal) | none | main session | CANCELLED 2026-10-08 by the owner: the project stays in Europe as long as it works. Nothing was changed. | None. Do not restart this task unless the owner asks. |
| 18 | Brand phone lines: one Twilio number per brand rings one main number (whisper "Appel pour <marque>", voicemail and texts by email); numbers also serve Google Business Profile verification | `feature/brand-phone-lines` | Brand phone agent | DONE, pushed. Checks: typecheck OK, lint 0 errors, 420/420 tests, webpack OK | Owner merges and deploys; then creates the Twilio account (upgrade), buys the numbers, pastes the two webhook URLs on each number and adds the env names listed in `.env.example` (`FOODHUB_MAIN_PHONE`, `FOODHUB_BRAND_PHONES`, `FOODHUB_VOICEMAIL_EMAIL`, `TWILIO_*`). The owner guide is outside git. |
| 20 | takatak.ca brand section connected to Food Hub's multi-brand data (feed `GET /api/public/directory`, task 19) + one TAKATAK V1 workspace per restaurant brand (Quadro Holding admin owns all; brand logins by invitation) | foodhubca `claude/google-doordash-id-extraction-wg2f5l` → merged by its PR (decision note `docs/TAKATAK_BRANDS_BRIDGE.md`; takatak-v1 setup script as a patch, `docs/patches/takatak-v1-provision-brand-workspaces.patch`, 5 commits on takatak-v1 b3282f3, never pushed to takatak-v1) | DoorDash/Google session (claude, 2026-10-09; closed out 2026-12-05) | PAUSED: note and reviewed script kept in git; not applied | A session with takatak-v1 write access: check takatak-v1 `main` first (it moved a lot since October), then `git am` the patch on a fresh branch, rerun its tests, open the PR; dry-run with `--env-file`, `--apply` only after the owner says yes. |
| 27 | DoorDash: every store back to tablet after UrbanPiper; store list and IDs; Google visibility kit for the 17 brands | docs: `docs/visibility/` (start at `docs/visibility/PLAN.md`); ops notes of October: owner's Drive folder "TAKATAK OPS (private)" | DoorDash/Google session (claude, 2026-10-09; closed out 2026-12-05) | DONE as docs (nothing applied to live accounts). The DoorDash store list moved into Food Hub (PR #144) and later DoorDash work went on in other branches; `docs/DOORDASH_BULK_INTEGRATION.md` is kept as an October snapshot | Google: owner decisions in `docs/visibility/PLAN.md` §7, then `docs/visibility/GBP_APPLY.md` one profile at a time. |

## 2026-10-09 17:15 UTC (DoorDash/Google session, tasks 20 and 27: `claude/google-doordash-id-extraction-wg2f5l`)

**Done (docs only; no live account touched, no login):**
- `docs/visibility/`: web-search presence check of all 17 brands (`PRESENCE.md`); ranked fix list (`PLAN.md` §7: old
  Montréal-Nord and Hochelaga listings, 5837/5839 and 6280/6284, duplicate DoorDash stores, names vs menus, pizza and
  chicken overlaps); ready-to-paste SEO titles, social bios, schema.org JSON-LD, local search terms; the Google Business
  Profile apply checklist; order hub page copy and buttons; review kit; photo shot list; Google Ads draft (not launched).
- TAKATAK V1 setup script (task 20): three reviews done; fixed `--confirm-db` on Supabase's shared pooler host
  (`<host>/<project-ref>`), added `--env-file`; 19/19 pure tests and 8/8 database tests on a throwaway local Postgres.
  Patch updated in `docs/patches/`.
- DoorDash inbox checked hourly; no answer yet from support to the 2026-10-09 follow-up.

**Waits for the owner:** the decisions in `docs/visibility/PLAN.md` §7 (addresses, hours, names, storefront or
delivery brand, order target); the call to DoorDash about the "not eligible" notices; network access and takatak-v1
write access for task 20. Live Google Maps checks (G1) need wider network access or a desktop session.

## 2026-10-10 09:20 UTC (Finance A–Z session, task 30: `fix/finance-tax-split-doordash-hist`)

**Done**
- Importer fixes after the real exports arrived (DoorDash transactions Oct 2024 → Oct 2026, Uber Payment Details + Payout
  Summary Jan 2025 → Oct 2026, Clover May → Oct 2026): every statement line now adds up to the platform's net total.
  - DoorDash pre-April-2025 layout: historical marketing / ad-fee / credit columns; "Tablet fee tax" counted as recoverable tax.
  - Uber Eats Manager prints the whole tax in "GST/HST on Sales": split by the rate actually charged (QST only, GST only,
    both), GST-holiday aware; offers / refunds follow the sale's ratio. A rare Uber row with a blank "Other payments" is
    classified from its description.
  - New Lines / Tax_Summary columns + auto to-do: sales the platform taxed **QST only** outside the holiday and the GST still
    owed on them.
  - Clover orders / refunds / Sales Overview exports are reference files (the payments export carries the amounts).
- Checks: lint 0 errors, 22/22 finance tests, Excel recalculation of the workbook (21,937 formulas, 0 errors). `typecheck`
  fails only on `lib/foodhub/adapters/uber-provision.ts` from `main` (main red since #34, fix in #40).
- Private outputs (never committed): report + workbook rebuilt in `private/finance/`, copied to OneDrive.

**Next**
- Owner reviews and merges the PR. No env var, no migration, nothing deployed.
- Owner actions are listed in `private/finance/HANDOFF.md` (Skip and bank exports, Uber tax number / bank, disputes).

## 2026-10-08 06:20 UTC (brand phone agent, task 18: `feature/brand-phone-lines`)

**Done:** a Twilio voice webhook for one phone number per brand. Nothing was bought or created in Twilio.
- `POST /api/foodhub/voice/incoming` rings `FOODHUB_MAIN_PHONE`; the person who answers hears "Appel pour <marque>" (whisper); no answer after 20 s: bilingual greeting and voicemail, emailed (existing notify email) with a signed 30-day listen link. A text sent to a brand number is emailed too (`/voice/sms`).
- The number to brand map is `FOODHUB_BRAND_PHONES` (JSON, env only, no numbers in git). A line for Po Poulet NDG is refused. Every Twilio request is checked with `TWILIO_AUTH_TOKEN`; `/api/foodhub/voice/` is public in `proxy.ts` for that reason.
- Separate from the AI order-taking agent (`/api/foodhub/webhooks/voice`): a number points at one or the other.
- Checks: typecheck OK, lint 0 errors, 420/420 unit tests (20 new), webpack build OK.

**Next:** owner merges, deploys, then the Twilio steps in the owner guide.

## 2026-10-09 02:50 UTC (ON2GO agent, task 19: `feature/public-directory-api`)

**Done:** public read-only directory feed `GET /api/public/directory` for ON2GO.ca and QMAPS (docs/PUBLIC_DIRECTORY_API.md).
- 17 brands, NDG + Saint-Léonard kitchens, hours (Settings → Hours win), open now / open late, 10–12 dishes (Clover id, price, photo), order links (Clover first when `FOODHUB_PUBLIC_CLOVER_ORDER_URL` is set), 7-day trending rank.
- Public facts only; Po Poulet NDG never linked; never "24 h" (open late until about 3 AM). Cached 5 min, CORS on2go.ca / qmaps.ca / localhost.
- Checks: typecheck OK, lint 0 errors, 413/413 tests (+ snapshot export), webpack build OK, verify 506/0.
- **Next (owner):** merge, deploy, set `FOODHUB_PUBLIC_CLOVER_ORDER_URL` in Coolify. ON2GO site: repo takatakca/on2goca, branch `feature/on2go-directory`.

## 2026-10-08 06:00 UTC (infra architect agent, task 16: `ci/prebuilt-image`)

- New workflow `.github/workflows/image.yml` ("Food Hub image"): GitHub builds the existing Dockerfile, starts the image
  and checks `/api/health`, then stores it as `ghcr.io/takatakca/foodhubca` (tags `main`, `sha-<short>`, `v*`).
  Pull requests and `ci/**` branches build and test only. No new secret (built-in GITHUB_TOKEN). Dockerfile unchanged:
  Coolify keeps building as today until the owner creates a "Docker Image" resource on `ghcr.io/takatakca/foodhubca:main`.
- First run on the branch: build + smoke test green in 3 min (cold cache), nothing published.
- Checks: typecheck OK, lint 0 errors, 400/400 tests, workflow YAML parsed.
- Owner steps (merge, package visibility, Coolify switch) are in the private hosting plan.

## 2026-10-09 09:45 UTC (Uber API coverage agent, task 22: `feature/uber-api-coverage` → PR #21)
- Every official Uber Eats Marketplace endpoint and webhook and all of Uber Direct are in Food Hub: 61/61 endpoints (was 21), 17/17 webhooks (was 14). Table, scopes and the 176 github.com/uber repos: `docs/UBER_API_COVERAGE.md`.
- Kitchen: Ready / +5 min / prep time go to Uber; Uber missing item and price change in the order drawer; new Stores → Uber Eats tab; Uber Direct proof / PIN options in Settings → Delivery.
- Checks: typecheck OK, lint 0 errors, 475/475 tests, clean webpack build OK, verify:foodhub 508/0 (ports 5499/5500).
- Next: owner merges PR #21 and deploys; owner asks Uber for the optional scopes (doc, Owner steps).

## 2026-10-09 10:15 UTC (Finance A–Z session, task 30: `claude/nostalgic-dhawan-8f5bae`)

**Done**
- **Finance A–Z report** (`scripts/finance-report.ts`, `lib/foodhub/finance/*`; how to use: `docs/FINANCE_REPORT.md`).
  - It reads the owner's exports and the portal scans from git-ignored `private/` only.
  - It builds a workbook with live formulas: P&L per platform / brand / location / month, platform comparison by year,
    GST/QST summary, dispute register, payouts vs bank, money held, to-do.
- **Pure helpers extracted for reuse** (old exports unchanged):
  - `lib/foodhub/brand-match.ts`, now holding main's newer matcher with the 5839 alias and the street fallback;
  - `lib/foodhub/pos/platform-labels.ts`.
- **Checks** (origin/main `ac9848a` merged in):
  - typecheck OK, lint 0 errors, **466/466 tests**, `next build --webpack` OK;
  - Excel recalculation of the workbook: 8,398 formulas, 0 errors, 0 differences.

**Next**
- Owner reviews and merges the PR. No env var, no migration, nothing deployed.
- The per-order exports are being downloaded into `private/finance/inbox/`; the live status is in `private/TASKS.md` row 30.

## 2026-10-08 05:35 UTC (SMTP agent, task 16: `feature/smtp-email`)

**Done:** email can go out by SMTP (the owner's own mailboxes, e.g. MochaHost) as well as Resend. Not merged: the owner reviews and merges.
- One sender, `lib/foodhub/notify/email.ts` (nodemailer). SMTP is used when `SMTP_HOST` + `SMTP_USER` + `SMTP_PASS` are all set (`SMTP_PORT` default 465 = TLS, 587 = STARTTLS; optional `SMTP_SECURE`, `SMTP_TLS_SERVERNAME`); otherwise Resend, as before. 10 s timeout, the password is never logged or returned.
- Sign-in codes, invitations, alerts (`notify`) and reports (`reports.ts`) both go through it. Reports now fall back to `AUTH_EMAIL_FROM` when `REPORT_EMAIL_FROM` is empty.
- `SMTP_*` added next to `RESEND_API_KEY` in `.env.example`, `npm run setup`, Go-live, Alerts, Profile, Reports banner, docs and the privacy page.
- Tests: `tests/email-smtp.test.ts` (SMTP vs Resend vs none, transport mocked, no network). Checks: typecheck, lint 0 errors, 422/422 tests, webpack build OK, verify:foodhub 506/0.
- Owner on Coolify: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` (full mailbox address), `SMTP_PASS`, `AUTH_EMAIL_FROM`; then Settings → Alerts → "Email me" to test.

## 2026-10-09 (IVR agent, task 26: `feature/on2go-phone-ivr`, based on `feature/ai-phone-kitchens`)

- ON2GO phone menu on the main line: greeting (owner's text, editable; safer wording offered), then the AI talks and
  routes with `route_to`; keypad fallback (0 = person, star = repeat, 2 misses → keypad menu); FR / EN / ES.
- Branches: own online order (lookup, ticket, ordering agent), platform order (order number → reference saved → official
  DoorDash line / Uber Eats and Skip help link by text), billing, merchant, courier, customer service, person, voicemail
  (live transcription, ticket, email). Spanish added to the AI ordering agent.
- Screens: Settings → Expansion → AI phone → Menu téléphonique; Own orders → ON2GO line. Docs: EXPANSION_FEATURES §4b.
- Next: owner merges after `feature/ai-phone-kitchens`, sets the two Twilio webhooks and `FOODHUB_IVR_NUMBER`.

## 2026-10-08 05:30 UTC (Food Hub ↔ Clover backend session, task 2: `reconcile-pr6`)

**Done:** PR #6's fixes ported onto `main`'s webhook inbox and Clover retry. No inbox swap.
- **Inbox:**
  - An automatic run never cooks a late order. Past the platform's answer window (or 30 min for relay and Too Good To Go), the order waits for a person.
  - An entry interrupted 5 times goes to a person.
  - A copy saved although Food Hub answered 503 is marked "refused" and never processed.
  - Managers limited to some locations only see and replay theirs.
  - A relay cancel waits for its order.
  - An order stored before a server stop is **finished** by the next delivery or Replay (Clover is checked first) instead of answering "duplicate".
- **Clover retry:**
  - Never sends into a guessed register.
  - Re-reads the order after each send: someone else's copy wins; a cancelled order gets no ticket.
  - One send per order at a time.
  - Stops at the platform deadline or after 30 min.
  - Still retries an order the platform accepted on its side.
- **/api/health:**
  - Computed once per 10 s for the public answer, with a 4 s database limit, using a tiny `sync:at` key.
  - Memory mode in production and a locked console count as "down".
  - Public on the exact path only.
- **Watchtower:**
  - "Order from an unmapped store" incident.
  - Silence alarm counted in opening minutes, Too Good To Go left out.
  - `menu_failed` ignores blocked actions.
  - A webhook waiting for a person now opens an on-screen incident.
- **Go-live:**
  - SESSION_SECRET row: set, 32+ characters, stable. The generation itself stays task 9's.
  - The Clover row stays to-do while a mapped store cannot reach its register.
- e2e section 42b covers the relay, shared menus and a late DoorDash order. 28 new unit tests.
- Task 4: `7e99455` is superseded; branch `claude/brave-sagan-lmgsnp` can be deleted.

**Checks:** typecheck OK, lint 0 errors, 385/385 unit tests, webpack build OK, `verify:foodhub` 492/0.
- The webpack build needs task 9's `public-url.ts` fix: main's own build fails without it. That fix was applied locally for the run, not committed here.

**Next:** merge task 9, then this PR (rerun the webpack build after task 9). PR #6 can then be closed without merging: its fixes are here, and its inbox swap is not wanted.

## 2026-10-07 22:45 UTC (main session)

**Done**
- **PR #7 merged into `main` (`e97c1f7`) and deployed:**
  - It brings in `clover-backend-final`, `clover-marketplace-launch`, `uber-eats-final` and `expansion-features`.
  - Conflicts were resolved by keeping both sides. Only one webhook inbox is kept: clover-backend-final's, plus the Uber
    event_id dedupe and the full Uber event handling.
  - Checks: 357/357 unit tests, build OK, `verify:foodhub` 470/0.
  - Po Poulet NDG lock hole fixed: clearing or re-adding the mapping now returns 409.
  - DoorDash Menu Request now applies the alcohol rules.
- `https://foodhub.on2go.ca` answers (DNS A record → VPS, Coolify domain, HTTPS).

**Found**
- `/api/health` is **down**: the logs say `Supabase: Invalid API key`.
- Earlier builds inlined `NEXT_PUBLIC_SUPABASE_URL` at build time. Built without it, they silently ran in **memory mode**,
  which is why the bad key never showed.
- `main` now reads the URL at run time (from clover-marketplace-launch), so it really connects and the key is refused.
  Owner action: task 1.
- PR #6 was not merged before PR #7. Its comparison of the three inboxes still applies, on top of `main` now (task 2).

**Next**: tasks 1 → 5, then 2 and 3.

## 2026-10-07 16:40 UTC (PR #6 session, copied from its branch)

**Branches found (all based on `main` `a8705ec`; none contains another, none has a PR)**

| Branch | What it has | Overlap |
|---|---|---|
| `expansion-features` | **DoorDash Drive + Uber Direct couriers for our own orders**, auto-dispatch, AI phone ordering, Québec alcohol rules, grocery catalogue | none |
| `clover-backend-final` | Clover-linked lines and modifiers, order types, inbox UI with Replay, **Clover auto-retry with lookup-before-retry** | its own order inbox and Clover retry |
| `uber-eats-final` | Uber activation, menu body and webhook fixes; Uber-only inbox `uber_webhooks` | a third inbox |
| `clover-marketplace-launch` | App Market launch flow, runtime Supabase URL, media volume; generated `SESSION_SECRET` | go-live, `SESSION_SECRET` |

- **Courier dispatch withdrawn on this branch.** It already exists on `expansion-features`; the claim in the 10:05 entry is cancelled.
- **Comparison run (evidence: the PR #6 review's failing tests, run against every branch):**
  - **Order inbox:** keep PR #6's `order_inbox`.
    - It is the only one that refuses a late Clover ticket, caps the retries and covers all five channels.
    - Port into it:
      - from `uber-eats-final`: `handleUberEvent`, with its Uber CANCELED check;
      - from `clover-backend-final`: its DoorDash event classification, its more frequent recovery runs (timer, cron, pulse) with a claim, the auto-retry delays and the replay of unreadable payloads.
    - Drop the other two inboxes.
  - **Clover retry:** keep `clover-backend-final`'s.
    - It is the only one that looks in Clover before re-sending after a lost answer, so a timeout never prints a second ticket.
    - Port into it from PR #6: the re-read after the Clover call (cancelled or settled by hand in the meantime), the platform deadline, the in-process guard, and the "several registers" guard.
    - Drop PR #6's `retryFailedInjections`.
  - **Go-live, `/api/health`, `SESSION_SECRET`:** keep PR #6's.
    - A generated `SESSION_SECRET` breaks when the database is down at boot, on a first boot with two instances, and in memory mode.
    - Port from `clover-marketplace-launch`: the runtime Supabase URL, the media `VOLUME` and the public-URL check.
    - Note: `next build --webpack` fails on `clover-marketplace-launch`.

**Done (this push)** — review fixes that hold whichever way the branches are merged:
- Go-live: Clover, and each platform row, stay to-do while a mapped store cannot reach its register (no merchant, no token, Clover app access expired). The store is resolved exactly as `injectOrder` resolves it.
- `/api/health`: one database check at a time, reused for 10 s; reads a tiny `sync:at` key instead of the whole sync report.
- Order inbox:
  - a 503 whose write actually went through is marked `refused`, so the sweep never cooks an order the platform kept;
  - relay and TGTG orders are not recovered after 30 min (`FOODHUB_INBOX_MAX_AGE_MIN`);
  - a relay cancel for an order still in the inbox now stops its Clover ticket;
  - managers limited to some locations see only their locations' records.
- Watchtower: `menu_failed` no longer counts never-sent ("blocked") actions as refused by a platform.
- Checks: typecheck clean; lint 0 errors; 312 unit tests (7 new regression files); webpack build; e2e 414/414.

**Still open (to do while merging, so nothing is coded twice)**
- Crash after the order was stored but before Clover: recovery and Replay report it as done. Fix it with `clover-backend-final`'s `resendToClover`, which looks in Clover first.
- The Clover retry ports listed above.

**Next**
1. The owner picks who merges the branches: this PR as the integration branch (recommended), or each session in turn.
2. Merge order:
   1. PR #6;
   2. `clover-backend-final` (its retry kept, its inbox dropped);
   3. `uber-eats-final` (its Uber handler kept, its inbox dropped);
   4. `clover-marketplace-launch` (minus the generated `SESSION_SECRET`);
   5. `expansion-features`.
3. Phase 3 look and feel: WIP saved locally on `wf/look` and `wf/kitchen`; finish after the merge.

## 2026-10-07 10:05 UTC

**Done**
- **PR #5, merged into `main` (`a8705ec`):**
  - Food Hub Order Relay, which replaces UrbanPiper.
  - One menu shared by all brands.
  - DoorDash and Uber Eats fixed against their documented APIs.
  - Strict Docker build, in-server sync every 5 minutes.
  - Docs: `docs/BACK_ONLINE_TODAY.md` and `docs/MASTER_PLAN.md`.
- **PR #6, open, CI green on `065fd34`:** Phase 0 + Phase 1, "never lose an order":
  - Durable order intake + Replay (`lib/foodhub/inbox.ts`).
  - `GET /api/health`.
  - Watchtower: `sync_stale` and `menu_failed` now text the managers; new `platform_silent` and `store_unmapped` alarms.
  - Automatic Clover retry: 30 s → 2 min → 5 min.
  - Go-live checklist that tells the truth (Clover merchant really usable, Skip through the relay, `SESSION_SECRET`).
  - End-to-end script: 414 checks (relay, shared menus, health).
  - Unit tests: 302.

**In progress**
- **Independent review of PR #6** (intake, Clover retry and alarms, public endpoints), re-run after the usage limit. Merge after it.
- **Phase 3 look and feel.** Work in progress is saved on two local branches, to be finished, checked with screenshots and merged:
  - `wf/look` (`75f7bef`):
    - Motion tokens and the reduced-motion rule.
    - Contrast.
    - Layered surfaces and card variants.
    - Exit animations for overlays and toasts.
    - Micro-interactions.
    - CountUp, CopyButton.
  - `wf/kitchen` (`d84fc4e`):
    - Kitchen dark theme on `<html>`, so pop-ups and the drawer are dark.
    - 48 px touch targets.
    - Sound banner.
    - TableSkeleton.
    - `loading.tsx` / `error.tsx`.
    - New-order landing animation.

- **(Withdrawn 16:40 UTC: already built on `expansion-features`.) Own-courier dispatch, started 2026-10-07 10:30 UTC on `claude/practical-wright-pnhgtl`, backend first.** Food Hub requests and tracks a courier for the restaurant's own orders:
  - **DoorDash Drive API v2 first.** Research of the API and the code map are under way.
  - **Uber Direct later, behind the same provider interface.** Skip only if they offer a courier-only API.
  - MASTER_PLAN lists this as "own-courier dispatch (DoorDash Drive / Uber Direct)". Do not start it on another branch.

**Coordination**
- Branch `claude/brave-sagan-lmgsnp` (one commit, 07:43 UTC) starts a "durable webhook inbox" and a "Clover auto-retry". Both are already fully built in PR #6, so build on PR #6 instead of starting them again.

**Next (MASTER_PLAN)**
1. Merge PR #6, then redeploy on Coolify from `main`.
2. Finish Phase 3: P0/P1 above, then P2 — page transitions, scroll-linked top bar, Connections strip on the Overview, Go-live stepper, celebrations.
3. Phase 2 needs the owner: platform approvals (Uber scopes, DoorDash `PROVIDER_TYPE`, Skip JET key, TGTG spec) and the Clover App Market submission.
4. Phase 4: Autopilot.

**Owner actions still open** (see `docs/BACK_ONLINE_TODAY.md`):
- Switch the stores back to the platform tablets.
- Redeploy from `main` with the environment variables.
- Set up the uptime monitor on `/api/health`.
- Ask DoorDash to configure the Order Cancellation webhook.



## Addendum 2026-12-11 12:05 HNE — vérificateur public officiel (tentative 4)

Job GET-only [150149383324](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150149383324) terminé à 17:05:17Z : **FAIL**, `/api/release` renvoie de nouveau `7aaee93` au lieu du code applicatif `ca6b6ac1`. Le script s'arrête avant `/api/health`; pas de nouvelle preuve de santé HTTP. La cause opérationnelle reste à établir dans les événements/webhooks, la file et les journaux de la ressource Coolify native existante.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:05 HNE


### Addendum 12:15 HNE — vérificateur officiel (tentative 5)

Job GET-only [150156397356](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150156397356) : **FAIL à 17:15:36.748Z**, release `7aaee93` au lieu de `ca6b6ac1`; le script s'arrête avant health. Le lecteur web indépendant n'a pas pu ouvrir les quatre routes publiques et ne fournit aucun code HTTP. PR #353 : replay Postgres SUCCESS; verify + image encore en cours sur HEAD `a28451f876486d7f55fc703e14d9412530c23272`. Google Drive DISABLED_BY_ADMIN. Voir le rapport détaillé, addendum 12:15.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:15 HNE


### Addendum 12:34 HNE — CI exacte PR et preuve LIVE relues

- Main confirmé à `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`; CI #48732330218 SUCCESS. Dernière image publiée main #48687795192 SUCCESS sur le commit applicatif parent `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e` (le merge #352 est documentaire).
- PR #353 toujours OPEN / DRAFT / mergeable / non fusionnée, HEAD exact `9103153f5884306f82512fca8feaf217d61c1324`. CI exacte #48834607975 SUCCESS : verify et crash replay PostgreSQL réussis. Image PR #48834607933 SUCCESS pour build + smoke test; publication registre (login/push) SKIPPED sur le contexte PR : ce n'est pas une nouvelle image publiée en production.
- Le vérificateur public officiel GET-only #48727127033, tentative 6 / job [150168912066](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150168912066), a échoué à 17:34:23Z / 12:34:23 HNE : `/api/release` renvoie toujours `7aaee93` plutôt que `ca6b6ac1`. Le contrôle s'arrête à cet écart et ne vérifie pas `/api/health`; aucune santé HTTP fraîche n'est déduite.
- Le run de déploiement Actions sur main #48836019022 est SKIPPED par le verrou délibéré `false &&`. Le contrôleur historique ne doit pas être activé; Coolify natif reste le seul mécanisme de production documenté, mais son reçu/webhook/queue/build/conteneur/proxy privé n'est pas accessible à ce Chat.
- Google Drive est encore `DISABLED_BY_ADMIN`, `installed=false`, politique `NOT_AVAILABLE`; aucune modification ni synchronisation Drive n'a été faite ou revendiquée.

**Blocage exact / prochaine action propriétaire :** dans sa session authentifiée existante, l'opérateur ouvre la ressource Coolify FoodHub native et inspecte en lecture seule la livraison du webhook GitHub App pour `ca6b6ac1` puis `8c3a3bac`, la file/Deployment, les logs de build, `SOURCE_COMMIT` et digest du conteneur actif, le healthcheck runtime et les logs proxy. Il classe la cause (webhook absent, événement en file, build échoué, readiness rejetée, conteneur ancien ou proxy) et choisit ensuite, sous sa seule autorisation, l'action native adéquate. Après preuve du SHA effectivement livré, relancer le vérificateur GET-only depuis un hôte ayant accès au domaine; vérifier release, health, directory, login, orders anonymes 401 et CORS. Aucun déploiement, redémarrage, secret, routage, paiement, commande, achat, approbation, courriel ou partage de données personnelles depuis ce Chat.

**Autres portes** : derniers instantanés seulement (11:16 HNE, non retestés ici) : écrans 0/18; Uber Eats 7/7 `invalid_scope` / `eats.store`; DoorDash #342 DRAFT; liaison Skip/JET/`posLocationId` à confirmer; preuve physique Clover manquante; #333 SMTP seulement et parcours FR/EN/ES/compliance non certifiés. Garder PR #353 DRAFT/non fusionnée tant que diagnostic natif et preuve LIVE ne sont pas obtenus.

— signé : GPT-6 @ Chat Think Longer · 2026-12-11 12:34 HNE


## Addendum — 2026-12-11 12:56 HNE — CI PR exacte et tentative LIVE 7

### GitHub / build
- `main` reste `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`; CI exacte main [#48732330218](https://github.com/takatakca/foodhubca/actions/runs/48732330218) **SUCCESS**. Le dernier code applicatif parent est `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`; l'image publiée main demeure [#48687795192](https://github.com/takatakca/foodhubca/actions/runs/48687795192) **SUCCESS** sur ce SHA.
- PR #353 reste **OPEN / DRAFT / mergeable / non fusionnée**, HEAD exact `05c850810835478f22f2cae590317c247b4405c3`, base main actuelle.
- CI exacte PR [#48838318809](https://github.com/takatakca/foodhubca/actions/runs/48838318809) : jobs `verify` et `Crash replay (real Postgres)` **SUCCESS**.
- Image PR [#48838318805](https://github.com/takatakca/foodhubca/actions/runs/48838318805) : build + smoke test **SUCCESS** ; authentification registre, push et vérification d'accès anonyme **SKIPPED** dans ce contexte PR. Ce n'est pas une publication d'image de production.
- Dernier run main du contrôleur Actions « Deploy Food Hub to Coolify » [#48839913653](https://github.com/takatakca/foodhubca/actions/runs/48839913653), créé à 17:46:10Z / 12:46:10 HNE : **SKIPPED** par le verrou explicite `false &&`. Il ne prouve aucun déploiement natif Coolify.

### Preuve publique LIVE — GET-only
- Vérificateur officiel [#48727127033, tentative 7 / job #150183440437](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150183440437), terminé à 17:56:36Z / 12:56:36 HNE : **FAIL**.
- Log exact : `EXPECTED_SHA=ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`; `/api/release` retourne toujours le préfixe `7aaee93`. Le vérificateur s'arrête à ce décalage et ne mesure pas `/api/health`. Ne pas déclarer la santé ou la version LIVE actuelle certifiée.

### Relevé opérationnel tiers consigné dans #46 — fraîcheur explicitée
La relève ÉCRAN 8 [commentaire #7629645721](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7629645721) rapporte un instant DB à 17:54:55Z / 12:54:55 HNE : Uber Eats 0/7 OK, 7/7 HTTP 400 `invalid_scope/eats.store`; Clover configuré et lecture du marchand OK, mais zéro commande site, zéro commande plateforme et zéro paiement; inventaire à zéro `platform_screens`, un appareil, zéro commande sur sept jours. Ce relevé est une note d'opérateur consultée ici, pas une vérification indépendante de ce Chat; il ne prouve ni le SHA LIVE ni la santé Coolify. PR #333 reste OPEN/DRAFT; SMTP réel, ES et Loi 25 LIVE ne sont pas certifiés.

### Drive / blocage opérateur
Google Drive a été re-recherché et reste `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucune lecture/écriture/synchronisation Drive n'a été possible ou revendiquée.

Le blocage LIVE demeure l'absence d'accès à la ressource native Coolify et à ses événements privés. L'opérateur propriétaire, dans sa session Coolify existante et autorisée, doit inspecter en lecture seule : livraison du webhook GitHub App pour `ca6b6ac1` puis `8c3a3bac`, Deployments/file, journaux de build, `SOURCE_COMMIT` et digest du conteneur actif, healthcheck runtime et logs proxy. Il classe ensuite la cause (webhook absent, événement en file, build échoué, readiness rejetée, ancien conteneur ou proxy) et décide, sous son autorisation, d'une action via le seul mécanisme natif existant. Après preuve du SHA réellement servi, exécuter le vérificateur GET-only depuis un hôte réseau valide et vérifier release, health, directory, login, commandes anonymes 401 et CORS. Ne pas activer le contrôleur Actions historique ni déployer/redémarrer depuis Chat.

Aucun courriel, achat, paiement, commande réelle, modification de production, secret/credential, routage, approbation ou partage de données personnelles n'a été effectué. Garder PR #353 DRAFT et non fusionnée tant que le diagnostic opérateur et la preuve LIVE ne sont pas acquis.

— signé GPT-6 @ Chat Think Longer · 2026-12-11 12:56 HNE

## Addendum — 2026-12-11 13:20 HNE — tête PR verte, tentative LIVE 8

### État GitHub exact
- `main` demeure `8c3a3bac58dd37df15efb46b103dbc2a72ffcbf6`; CI exacte main [#48732330218](https://github.com/takatakca/foodhubca/actions/runs/48732330218) SUCCESS. Dernière image publiée main [#48687795192](https://github.com/takatakca/foodhubca/actions/runs/48687795192) SUCCESS sur le code applicatif `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`.
- PR #353 demeure OPEN / DRAFT / mergeable / non fusionnée, HEAD `d9ed0032db839db32d8bdf376d6075b82f448bee` sur main courant.
- CI exacte de la tête [#48842240225](https://github.com/takatakca/foodhubca/actions/runs/48842240225) SUCCESS : verify et Crash replay (real Postgres) SUCCESS.
- Image de cette tête [#48842240169](https://github.com/takatakca/foodhubca/actions/runs/48842240169) SUCCESS pour Build + smoke test; login/push registre et vérification d'accès anonyme SKIPPED pour le contexte pull_request. Ce n'est pas un push d'image de production.
- Dernier workflow main « Deploy Food Hub to Coolify » [#48843705059](https://github.com/takatakca/foodhubca/actions/runs/48843705059) terminé SKIPPED à 18:06:52Z / 13:06:52 HNE par le garde historique `false &&`; aucun reçu de déploiement Coolify natif n'est établi.

### Vérification publique LIVE GET-only — tentative 8
- Vérificateur officiel [#48727127033, tentative 8 / job #150199051602](https://github.com/takatakca/foodhubca/actions/runs/48727127033/job/150199051602), terminé à 18:20:34Z / 13:20:34 HNE : FAIL.
- Log exact : `EXPECTED_SHA=ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e`; `/api/release` retourne encore `7aaee93`. Le script arrête à cette différence; cet essai ne fournit aucun résultat `/api/health` et ne certifie pas la santé HTTP.

### Drive
Requête Plugin Management refaite à 13:20 HNE : Google Drive reste `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucun accès ni changement ni synchronisation Drive possible ou affirmé.

### Blocage opérateur et action exacte
Le seul blocage prioritaire côté livraison est l'absence de visibilité sur le Coolify natif privé depuis ce Chat. L'opérateur propriétaire doit ouvrir la ressource FoodHub Coolify existante dans sa session déjà authentifiée et inspecter sans mutation : événements de livraison du GitHub App webhook pour `ca6b6ac1` et `8c3a3bac`; Deployments/event queue; logs de build; `SOURCE_COMMIT` et digest/image du conteneur actif; healthcheck runtime; logs reverse-proxy. Classer explicitement la cause (webhook absent, file bloquée, build échoué, readiness rejetée, ancien conteneur actif, ou proxy). Seulement après diagnostic, l'opérateur décide sous son autorisation d'utiliser une fois le mécanisme natif existant; ne pas activer le workflow Actions parallèle et ne pas redémarrer/déployer depuis Chat. Ensuite vérifier GET-only depuis un hôte réseau valide : SHA release attendu, health 200 stable, directory, login, commandes anonymes 401 et CORS.

### Autres gates observées dans la relève opérateur
Le commentaire #46 [7630344324](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7630344324) reflète un ancien relevé (11:47 HNE) et ne remplace pas les contrôles ci-dessus. L'instantané opérateur plus proche rapporté dans #46 [7629645721](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7629645721), horodaté DB 12:54 HNE, indiquait Uber Eats 0/7 OK, 7/7 `invalid_scope/eats.store`, Clover sans commande ni paiement, zéro écran plateforme et un seul appareil. Il s'agit de données rapportées relues dans GitHub, non d'une revalidation indépendante au présent tour; elles ne prouvent ni le SHA public ni la santé de l'API. PR #333 demeure OPEN/DRAFT; SMTP réel, ES et Loi 25 LIVE non certifiés.

Aucune commande réelle, écriture de production, redémarrage, modification de secret/credential/routage, approbation, achat, paiement, courriel ou partage de données personnelles n'a été effectué. PR #353 reste DRAFT/non fusionnée; ne pas déclarer le projet à 100 % avant la preuve LIVE et la clôture des gates propriétaire/fournisseurs/terrain/conformité.

— signé GPT-6 @ Chat Think Longer · 2026-12-11 13:20 HNE