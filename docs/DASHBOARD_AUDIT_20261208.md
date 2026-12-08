# Dashboard audit — which sections are real tools (2026-12-08)

Signed: Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-08. Read-only: code reading only. No page was run, no Supabase row was read for this file, nothing was merged or migrated.

**Owner's order (Matt, 2026-12-07):** every dashboard section must be a real working tool on real data, not a text page, placeholder or vague preview; the owner must see and act on **tablets, visuals and orders** from the dashboard. This file is the audit and the list of sections to convert. It converts nothing.

## Method and limits
- Base: `main` `d8029393`. Every `page.tsx` under `app/(console)`, `app/tablette`, `app/kitchen`, `app/courier`, `app/hub`, `app/commander`, `app/welcome`, `app/ticket`, `app/login` was read with its view file(s); count of `/api/foodhub/*` endpoints called and of mutations (POST/PUT/PATCH/DELETE) per section; search for "À venir", TODO, sample, demo, fake.
- **Not verified (needs a live session):** that each tool works against production data, the served version (corrected 2026-12-08 after a live read: production serves `main` `d8029393`; see `docs/FINALIZATION_AUDIT_20261206.md`, sixth pass; the live `/api/release`, `/api/health`, `/login` and `/tablette` answered 200, nothing behind sign-in was checked), and what a signed-in owner really sees. "Real tool" below means: the page reads a real API and offers actions, in the code of `main`.
- Data source: when Supabase env is absent the app falls back to an in-memory repo (`lib/foodhub/repo.ts`, `FOODHUB_FORCE_MEMORY` / `hasSupabaseEnv`), and the store grid is seeded from `data/actual/platform-stores-doordash.json` on the owner's tenant only. Production must run with Supabase; this audit did not prove the running instance does.

## Result in one line
No console section is a pure text page or a bare placeholder: all ~60 pages call real APIs and most carry actions. Seven places are read-only, status-only or text-led and are the conversion candidates (below). The three sections Matt named exist as tools but each has gaps to close.

## The three sections named by Matt

### 1. Orders (`/orders`, `/orders/[id]`, `/direct`, `/kitchen`, home `/`)
- **Real:** `orders-view.tsx` reads `GET /api/foodhub/orders`; the drawer and order page run `POST /api/foodhub/orders/{id}` with the actions `accept`, `accept_no_pos`, `deny`, `ready`, `dispatch`, `complete`, `cancel`, `retry_pos`, `print`, `report_missing`, `adjust_price`, `ack`, `delay` (`lib/foodhub/pipeline.ts`), plus `POST …/contact` to message the customer. The order page refreshes every 8 s. The kitchen screen (`/kitchen`) is a separate real tool.
- **To check/convert:** (a) the orders list itself has no mutation: acting needs opening the drawer, so add one-tap actions on the row (accept/ready) for the owner; (b) home `/` (`overview.tsx`) has no action of its own, only reading and the "Pour bien démarrer" steps: make each card (late orders, alerts, sold-out) act in place; (c) prove on production that an order from each platform shows and each action reaches the platform (needs a live test with the owner's approval; no external send was done here).

### 2. Tablets (`/settings/devices`, `/stores/screens`, `/kitchen`, public `/tablette`)
- **Real:** `/settings/devices` lists enrolled kitchen tablets with last seen, sound, battery and visibility and offers enrol, rename and remove (`/api/foodhub/devices`, heartbeat). `/stores/screens` is the "Platform screens" wall (Uber Eats, DoorDash, Skip order screens relayed, status by heartbeat, ring-on-this-device, layouts saved per device).
- **Text-led:** `/tablette` is a public install guide with an APK download (text steps, no live data). It is fine as a download page but it is the one tablet page that is text; the owner cannot see from it which tablets are installed.
- **To convert/check:** (a) one "Tablets" place that joins the kitchen tablets (devices) and the platform-screen tablets (screens) with online state, last order seen and a test ring, instead of two pages in two menus (Settings and Restaurants); (b) the layout of the wall is stored per device, not per account, so the owner loses it on a new device; (c) confirm a remote "test ring / reload" action exists for a kitchen tablet; the code read shows enrol/remove and status but this was not confirmed.

### 3. Visuals (menu photos, brand colour and logo)
- **Real:** menu photos upload from the menu editor (`POST /api/foodhub/media`, file kept under `/app/data/media`, served at `/media/<hash>` so the platforms can download it); brand colour and logo are edited in Business → brand ("Couleur et logo", `brand-kit-dialog.tsx`, saved through `POST /api/foodhub/catalog`).
- **To convert/check:** (a) there is no photo library page: photos are only reachable item by item, so the owner cannot see which items have no photo or reuse a photo; build a "Visuels" tool (grid of items with and without photo, bulk upload, replace, delete, "send to platforms"); (b) photos live on a server volume (`/app/data/media`); the volume was kept on 2026-10-15 but the current Coolify mount is not proven here, so a redeploy could lose photos: confirm the volume and a backup; (c) no check that an uploaded photo met each platform's size/ratio rules before publishing (the upload accepts JPEG/PNG/WebP up to 5 MB only).

## Other sections: classification
Real tool = reads real APIs and has actions in `main`. Candidate = read-only, status-only or text-led (to convert or to confirm as intentional).

| Section (route) | Class | Note |
|---|---|---|
| `/alerts`, `/direct`, `/direct/calls`, `/direct/ivr` | Real tool | actions: acknowledge, settings, IVR |
| `/menu`, `/menu/86`, `/menu/retail` | Real tool | edit, publish, 86 board, retail |
| `/stores`, `/stores/hours`, `/stores/availability`, `/stores/mapping`, `/stores/uber` | Real tool | pause/reopen, hours, mapping |
| `/stores/list` | **Candidate** | status-only table by design (163 lines, no action); links to the status page |
| `/insights`, `/insights/sales|customers|operations|activity|reports|reviews` | Real tool | read dashboards with filters/exports; reviews have reply actions |
| `/money` and sub-pages (payouts, ledger, fees, disputes, reconciliation, statements, tgtg) | Real tool | statements import, fees and dispute actions |
| `/settings/team`, `/profile`, `/security`, `/alerts`, `/autopilot`, `/business`, `/leads`, `/storefront`, `/channels`, `/doordash`, `/clover-app`, `/expansion/*` | Real tool | forms with saves |
| `/settings/customers` | **Candidate** | read-only by design; loyalty and gift cards show "not connected / adapter to come" (LOY4LTY, REW4RDS): either connect or hide |
| `/settings/suite` | **Candidate** | status of connected Clover apps, no action (311 lines, no mutation) |
| `/settings/go-live` | **Candidate** | checklist (no mutation); each step should open the tool that fixes it |
| `/` (Home) | **Candidate** | reading plus onboarding steps; no in-place action |
| `/tablette` | **Candidate** | public install guide, text plus APK link |
| `/courier`, `/kitchen/lock`, `/login`, `/welcome/clover`, `/ticket/*`, `/commander/*`, `/hub/*` | Real flows | customer/courier/public pages with their own actions |

## Sections to convert, in priority
1. **Visuels** (new): photo library and bulk tools; confirm the media volume and backup.
2. **Tablettes**: one joined view of kitchen tablets and platform screens, test ring, account-level layout.
3. **Commandes**: one-tap actions on the list rows and on home cards.
4. **Home** `/`: every card acts in place.
5. **Customers**: connect LOY4LTY/REW4RDS or remove the "not connected" blocks.
6. **Suite** and **Go-live**: each line opens or runs the fix.
7. **`/tablette`**: keep as the download page, add a live "enrolled tablets" strip.

## Owner decisions and blockers
- Matt's rule: the conversion is a code change that must go through a PR, with the full checks of `CLAUDE.md` §3 (build and `verify:foodhub` for orders and menus); this session was asked to audit only.
- Serving: production serves `d8029393` (live read, 2026-12-08). A conversion is live only once `/api/release` shows its merge SHA; announce it only with that proof.
- Behind sign-in (orders, tablets, visuals) nothing was checked live: the owner must confirm each tool signed in.
- TAKATAK skills (`verification_deploiement`, etc.) are not in this container.

— signé : Claude (epic-tesla, session 01Hdrs2W) @ Claude Code cloud · 2026-12-08
