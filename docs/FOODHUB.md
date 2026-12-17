# TAKATAK Food Hub — your own direct connections (no aggregator, no monthly fee)

TAKATAK Food Hub replaces UrbanPiper. It talks **directly** to Uber Eats, DoorDash,
SkipTheDishes and Clover, so there is no aggregator in the middle and no monthly
integration fee. Everything shows in one console (French / English): **Overview** (`/`), Orders, Kitchen,
Stores, Menus, Alerts, Insights, Money and Settings.

```
Uber Eats ─┐                                   ┌─► Clover (kitchen gets the order)
DoorDash ──┼─► webhook ─► TAKATAK Food Hub ────┼─► accept on the platform
Skip ──────┤    (signed)                       └─► Command Center (one screen)
TGTG ──────┘
             ◄── status sync every 2 min: Uber + DoorDash store status, Clover in-store sales
```

## New in RC10 — the kitchen-first console

| What | How it works |
|---|---|
| **Sign-in without passwords** | `/login`: email or cell → a 6-digit code (email by SMTP or Resend, or Twilio SMS, valid 10 min, 5 tries, 5 requests per 15 min) or the one-tap link in the same message. Unknown contacts get the same answer (nobody can probe who has access). Phones auto-fill the code (WebOTP). Sessions last 14 days. |
| **First run** | No account yet → *Create the owner account* (name + your email or cell). In production it only works with `FOODHUB_OWNER_EMAIL` / `FOODHUB_OWNER_PHONE`, or with `DASHBOARD_PASSWORD` typed as the setup key. |
| **Recovery** | *Owner recovery sign-in* (user `owner` + `DASHBOARD_PASSWORD`) if email / SMS are down. Type it yourself — never in chat. |
| **Kitchen tablets** | Settings → Tablets → *Enrol this screen* (on the tablet). It keeps a signed device cookie for a year and shows the **PIN screen** (`/kitchen/lock`) instead of the email sign-in. Staff tap their name + PIN → 14-hour session on that tablet. *Lock* returns to the PIN screen. Lost tablet → *Remove*: it is signed out at once. |
| **Tablet health** | Every 30 s the tablet reports: on, sound unlocked, screen visible, battery. Off for 90 s during opening hours → *Tablet off* incident; muted / hidden → *Tablet muted*. |
| **New order pop-up** | Full screen, beep loop until someone looks: brand, location, items, allergies, total, countdown to the platform deadline (Uber 11.5 min, Skip 5 min, DoorDash 3–8 min — the countdown shows 3). *Accept* with the prep time (10–45 min; DoorDash receives it), *Reject* with a reason, *Later (1 min)*, *Next*. Auto-accepted orders still pop up until someone taps *Seen*. Keyboard: Enter / Esc / →. |
| **Cancellation alarm** | Customer or platform cancels → every screen of that kitchen turns red and beeps until someone taps *Got it — stopping* (once clears it everywhere; logged). The locked PIN screen shows it too. |
| **Manager PIN** | Settings → Manager PIN: per action *Open* / *Manager PIN* / *Always PIN*. Defaults: reject, cancel, missing-item refund, text a customer, pause a store and change a price need a manager. The screen asks for the PIN, the approver's name goes on the order and in the activity log. 5 wrong PINs → 5-minute lock. PINs are 4–6 digits, unique, never trivial, stored hashed (scrypt). Staff never see Money at all. |
| **Watchtower** | Checks every 20 s while a screen is open, every 30 s on a long-running server, and every minute from your scheduler (below): orders waiting / not seen / late, couriers waiting, Clover failures, stores offline or deactivated, tablets off or muted, cancellation spikes, sync stale, provider OAuth / permission refusals, unreadable messages, refused actions, money to recover. Escalation: screen + chat → after 2 min **the kitchen phone rings** (Settings → Business) and **the managers on duty are texted** → 5 min (urgent) they are **called** → 10 min the **owner** and the **support line** are texted and called. *I'm on it* stops it; it closes by itself when fixed. Quiet hours: only urgent alerts escalate. |
| **AI** | With `ANTHROPIC_API_KEY`, Claude explains each alert in plain French and answers the **Copilot** ("what's wrong right now?"). Without it, built-in rules do. AI never approves, refunds, posts or deletes anything. |
| **Customers** | Order → *Text the customer* (when the platform shares a real mobile number) with ready-made late messages; *Call* dials the platform relay number with its access code. Optional: text late customers automatically. |
| **Team chat** | `ALERT_WEBHOOK_URL` (Slack, Teams, Google Chat, Discord): warnings and urgent alerts are posted there. |
| **Message log** | Alerts → *Messages sent*: every email / SMS / call / chat with masked numbers. Sign-in codes are never stored. |

### A console that never loses work (1.5.8, extended in 1.5.9)
- **Autosave**: store hours, your profile, alert rules, manager PIN rules, commission plans and each kitchen's prep
  time have no Save button — the chip at the top says *Saved*, *Offline — kept here*, *Fix…* or *Not saved — Retry*.
  Closing a window by mistake loses nothing: reopen the screen and the change comes back. ⌘S saves now, ⌘Z / ⇧⌘Z
  undo and redo (↶ ↷ on touch screens).
- **Pop-up forms keep what you typed** (a person, a location, a store link, a deposit, a dispute, a tablet, a report
  email, a day of Too Good To Go bags): close by mistake and reopen — *Picked up where you left off*, with *Start
  over*. Nothing is sent until the form's button; PINs, passwords and codes are never kept.
- **Undo instead of "are you sure?"**: removing a holiday or a brand's own hours, or stopping a report email, shows
  *Removed — Undo* for 6 seconds.
- **TakTak** (bottom right, or `?` on a keyboard): help for the current screen, guided tour of every main screen, text
  size (A / A+ / A++), connection status and "send a report". Buttons that reach a platform explain what will be sent
  the first time; nothing used during service (accept, ready, 86, pause) waits for an explanation.
- **Screen supervisor**: crashes and failing calls are reported to the Activity Log; a crashed screen can be reloaded
  without touching orders.

### Keep the Watchtower running when no screen is open
The tablet being **off** is exactly when nobody has a screen open. Pick one:
- **Long-running server** (`next start` on a VM, Render, Railway, Fly): nothing to do — it runs every
  30 s (`FOODHUB_WATCH_INTERVAL_S`).
- **Vercel**: call `GET https://YOUR-DOMAIN/api/foodhub/cron/watch` every minute with the header
  `Authorization: Bearer <CRON_SECRET>` — Vercel Pro cron (`* * * * *`), Supabase `pg_cron` + `pg_net`,
  or a free pinger such as cron-job.org. (Vercel Hobby crons only run once a day.)

## What runs by itself

| Automatic | What happens |
|---|---|
| New order | Arrives by signed webhook → saved → created in Clover → accepted on the platform, in seconds. Duplicate deliveries are ignored. |
| Clover is down | The order is **never** accepted blind. Uber Eats / DoorDash: it waits on the Command Center with a countdown (Uber gives 11.5 min, DoorDash 3–8 min). Skip: it is handed to the Skip tablet right away (JET backup flow). |
| Store status | Every 2 minutes while the Command Center is open (or by schedule): Uber Eats and DoorDash store status is read; Skip pushes its offline/cancel notices. Closed (Z), paused and deactivated (I / grey) are shown per brand × location × app. |
| In-store sales | Clover payments since local midnight, minus refunds, **excluding** delivery orders Food Hub put in Clover (no double counting). |
| Alerts | Waiting orders, Clover failures, deactivated or platform-paused stores, missing required services (DoorDash + Uber Eats + Skip for every brand/location), unreadable webhooks, failed menu/item/store actions. |
| Menu / 86 / pause | One click → every platform. Timed pauses re-open by themselves (each platform's native timer). |
| Housekeeping | Orders still "in kitchen" after 90 minutes are closed automatically (logged; `FOODHUB_AUTO_COMPLETE_MIN`), so the screen only shows what needs you. |
| Clover bookkeeping | Every delivery order gets its platform **order type** in Clover. When it leaves the kitchen (picked up, completed, delivered, auto-closed) it is recorded **paid** with an "Uber Eats" / "DoorDash" / "SkipTheDishes" / "Too Good To Go" tender, so the Clover closeout matches. Cancelled before that → removed from the Clover register. (Clover payments cannot be deleted by API — that is why payment waits for the hand-off.) |
| Clover → every platform | An item made unavailable / out of stock in Clover is 86'd on Uber Eats, DoorDash and Skip at every location on that Clover, and comes back by itself; an 86 made by staff in Food Hub is never undone. A price changed in Clover is flagged — one click uses it. Instant with Clover webhooks, otherwise checked on every sync. |
| Scheduled orders | Orders due later (60 min+, `FOODHUB_SCHEDULED_AFTER_MIN`) are accepted and put in Clover right away (⏰ SCHEDULED), but the kitchen ticket prints at due time − prep time. They wait in their own lane. |
| Couriers | Skip driver status, DoorDash Dasher status and Uber courier details show on the order (name, car, arriving / at the store). Picked up → "Picked up"; delivered → "Completed". |
| Skip extras | Out-of-stock item after accepting → *Report missing item* (Skip adjusts the bill). Orders Skip sent straight to the tablet (backup flow) are recorded and alerted, never invisible. |
| Payouts | After each statement import and once a day: every order is checked against its commission plan and the statements. Missing, short-paid, error charges, refunds and paid orders Food Hub never received open dispute cases by themselves, and close by themselves when a later payout fixes them. Uber Eats statements can arrive by themselves (Reporting API). |

## Setup — once

### 1. Database (Supabase, free tier is fine)
Create a project at supabase.com → SQL Editor → paste **`supabase/INSTALL_ALL.sql`** → Run.

### 2. Keys — on your computer only
```bash
npm install
npm run setup     # asks for each key, writes .env.local, generates the webhook secrets
npm run dev       # http://localhost:3000  → "Create the owner account" with your email → enter the code
```
Never paste keys in a chat or an email. For hosting (Vercel), copy the same values into
Project → Settings → Environment Variables, and set `FOODHUB_PUBLIC_URL` to your domain.

### 3. Connect each platform

Everything you must give a platform (URLs and secrets) is on **Settings → Platforms & Clover**
(`/settings/channels`) → *Show secrets*.

**Clover** (orders into the kitchen + menu import + in-store sales)
1. Clover web dashboard → *Account & Setup* → *API Tokens* → create a token with
   **Inventory: read**, **Orders: read + write**, **Payments: read + write**, **Merchant: read + write**
   (payments + merchant are for the platform tenders and order types).
2. `npm run setup` → `CLOVER_MERCHANT_ID` (13 characters, in the dashboard URL) and `CLOVER_ACCESS_TOKEN`.
3. Other locations with their own Clover: `CLOVER_MERCHANT_TOKENS={"MERCHANT_ID":"token",...}`
   and pick that merchant on the store mapping.
4. Optional, instant 86 from Clover: in a Clover developer app, set the webhook URL shown on Channels
   (`/api/foodhub/webhooks/clover`), subscribe to *Inventory*; Clover sends a verification code that
   Food Hub shows on Channels — paste it back in Clover; put the auth code Clover then shows in
   `CLOVER_WEBHOOK_AUTH`. Without it, the same sync runs every few minutes.

**Uber Eats** (direct Marketplace API) — full owner checklist in [UBER_EATS_FINAL.md](UBER_EATS_FINAL.md)
1. developer.uber.com → create an app → request Uber Eats Marketplace access
   (scopes `eats.order`, `eats.store`, `eats.store.status.write`, `eats.pos_provisioning`, plus
   `eats.store.orders.read` for the missed-order check, `eats.report` for payment reports and
   `eats.store.status.notification` for store-status webhooks).
   Uber approves the app — this is on Uber's side.
2. `npm run setup` → Client ID + Client Secret.
3. In the Uber app settings: webhook URL `https://YOUR-DOMAIN/api/foodhub/webhooks/uber-eats`
   (Basic HMAC, Signing Key = `UBER_WEBHOOK_SIGNING_KEY` from Channels → Show secrets) and redirect URI
   `https://YOUR-DOMAIN/api/foodhub/uber-connect/callback` (both shown on Channels).
4. Food Hub → **Stores → Connect Uber Eats** → sign in with the Uber Eats Manager owner
   account → brand, location and Clover register are pre-filled → **Activate & link**. Food Hub then switches
   the order webhooks on and shows who receives each store's orders (Food Hub, moving, or still UrbanPiper);
   **Check with Uber** refreshes it.
5. **Menus → All Uber stores** → dry run (what each store will get), then publish. Stores marked
   *Do not touch* never receive a menu or an 86.

**DoorDash** (Marketplace API — DoorDash grants access per partner)
1. developer.doordash.com → request Marketplace API access → Developer ID, Key ID, Signing Secret.
   DoorDash gives you a `provider_type` when they approve the integration.
2. `npm run setup` → those 4 values.
3. Developer Portal → Webhook subscriptions, all with URL `https://YOUR-DOMAIN/api/foodhub/webhooks/doordash`
   (no trailing slash) and the Authorization header value (Channels → Show secrets): **Order** (Food Hub answers
   202 and confirms only once Clover has the order), **Order Cancel**, **Menu Status**, **Dasher Status**, and
   **Menu Request** (menu pull — DoorDash appends `/{location_id}` and gets the same menu, hours and holidays a
   Publish sends; DoorDash uses it to onboard each store).
4. For each store, agree a `merchant_supplied_id` with DoorDash (e.g. `NDG_MAIN-POPOULET`) and
   enter the same id on Stores.

**SkipTheDishes** (JET Connect — Skip is part of Just Eat Takeaway)
1. Ask your Skip partner manager for **JET Connect POS integration** for your own POS.
   They issue the `X-Flyt-Api-Key` → `npm run setup` → `SKIP_JET_API_KEY`.
2. Give Skip (Channels → Skip card): the order URL, cancel URL, offline URL, **driver status URL**,
   **failed order (backup flow) URL**, the **webhook HMAC secret** and the **API key for notifications**.
   The menu callback is automatic.
3. For each Skip restaurant, agree a `posLocationId` (e.g. `NDG-POPOULET`) and enter it on Stores.
4. Skip has no "order ready" call; couriers follow the collect time. If Skip sends a payload in a
   shape Food Hub does not know, it is kept under *Channels → Unparsed payloads* — nothing is lost.

**Too Good To Go**
TGTG has no public merchant API — bags are set in the TGTG Store app. At closing, enter the day on
**TGTG Bags** (bags offered, sold, price): it becomes a TGTG sale in the Command Center, analytics,
reports and reconciliation. If TGTG gives you an order feed, give them
`https://YOUR-DOMAIN/api/foodhub/webhooks/tgtg` and the token from Channels; bag orders then go to
Clover too, and the day log is not counted twice.

### 4. Hours, menu, stores, team, go live
1. **Store Hours** → opening hours for each location (several slots a day, overnight is fine),
   brand exceptions, and holidays (*Add Québec holidays* fills the fixed ones). Without hours a
   published menu shows 24/7.
2. **Menu Manager** → *Import from Clover* per brand → platform prices, descriptions, photos (link),
   tags, allergens, category schedules (e.g. lunch) → fix anything in *Menu check* → *Publish…*
   (now, or scheduled; all stores or chosen ones).
3. **Stores** → map every brand + location on each app (Uber is one click, see above); set the
   normal and busy prep time per location.
4. **Settings → Team** → managers (email or cell + PIN), staff (PIN); limit them to their location.
   **Settings → Tablets** → enrol each kitchen tablet. **Settings → Business** → each kitchen's phone.
5. **Menu Manager → Languages** → French names (item, category, option) and which language each
   app gets: Uber Eats “Français / English” by default (one text per name — Uber shows a single
   translation), DoorDash / Skip English or French.
6. **Payouts & Money → Commission Plans** → check your plan per app (Uber Eats and DoorDash
   rate cards are pre-filled; Skip and TGTG from your contract) and tick *Matches my contract*.
7. **Settings → Go-live** (`/settings/go-live`) shows what is left, computed from your real configuration: a progress ring
   (the share of the steps « À faire » that are done; « À vérifier » and « Optionnel » never hold it back) and one stage per
   group. At 100 % it celebrates once per device (confetti, none under reduced motion), and the banner goes away if a
   Re-check finds a step left; so do the first menu publish, the first time the Clover welcome page shows the register
   connected, and its « Tout est prêt » (the message stays on later visits, the confetti does not). A browser that blocks
   site data gets no celebration at all rather than one on every visit.
8. Last step: `LIVE_CONNECTORS_GLOBAL_ENABLED=true`. Before that, orders are received and shown,
   but nothing is sent back to the platforms. `SESSION_SECRET` (or `DASHBOARD_PASSWORD`) is required in production.

### 5. 24/7 status sync (optional)
Store statuses sync every 2 minutes while any screen is open. For sync even when no screen is open:
- `vercel.json` already schedules a daily sync (works on every Vercel plan). On Vercel Pro, change
  the schedule to `*/5 * * * *`.
- Or use any free pinger (e.g. cron-job.org): `GET https://YOUR-DOMAIN/api/foodhub/cron/sync`
  with header `Authorization: Bearer <CRON_SECRET>` every 5 minutes.

## Payouts & money — where is my money

1. **Statements** — import each payout statement (CSV or Excel). Uber Eats *Payment details* and
   DoorDash transaction exports are recognised; any other layout (Skip, TGTG) asks once which column
   is the order number and which is the net amount, then is remembered. Uber Eats can send its
   report by itself: *Request from Uber*. The same line imported twice is counted once.
2. **Orders vs payouts** — every order: what the customer paid, what you should get (sales + tax −
   commission − tax on commission), what the statement paid, the difference and why.
3. **Disputes** — missing orders, short payments, error charges and refunds, opened automatically
   with the amount. Note the platform's case number, then *Recovered* or *Written off*.
   "Paid order not in Food Hub" is a data gap (missed webhook / unmapped store), not money lost.
4. **Payouts & deposits** — each payout from its statement; enter the bank deposit to check it.
5. **Internal ledger** — one balanced journal entry per payout: bank, delivery sales, GST + QST
   collected, commissions, GST + QST paid on fees (input tax credits), promotions, refunds, ads.
   Drafts until you approve; nothing is posted anywhere. *Download CSV* for your accountant.

Finance covers every location's money, so it is only for logins that see all locations.

## Public pages (ON2GO.ca hub, indexable)

| Address | What | Sign-in |
| --- | --- | --- |
| `/hub`, `/en/hub` | TAKATAK Food Hub landing (French first, English twin), built around real console stills | none |
| `/hub/tarifs`, `/en/hub/pricing` | Pricing: 14-day free trial, then CAD $50/month per app; TAKATAK Food Hub extra brand CAD $15 per platform per month; TAKATAK Phone AI + CAD $0.25 per AI minute; plus taxes, billed by Clover (`lib/foodhub/pricing.ts`, numbers from `pos/clover-pricing.ts`) | none |
| `/hub/integrations/{uber-eats,doordash,skipthedishes}-clover` (+ `/en/…`) | One page per platform integration; noindex and out of the sitemap / llms.txt until the platform is in `FOODHUB_PUBLIC_LIVE_PLATFORMS` | none |
| `/hub/ecran-de-cuisine-clover`, `/en/hub/clover-kitchen-display` | Kitchen display | none |
| `/hub/telephone-ia-restaurant`, `/en/hub/ai-phone-for-restaurants` | TAKATAK Phone AI, the separate Clover app (automated assistant, press 0, its own price) | none |
| `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/og/*`, `/favicon.ico` | Crawlers, AI assistants, share images | none |
| `/hub-media/*` | The landing's console stills (WebP, `scripts/hub-shots.mjs` → `scripts/hub-media.mjs`): indexable, cached a day | none |
| `/legal/*` | Privacy, terms, support: `noindex, follow` while drafts; indexable, in the sitemap and llms.txt once `FOODHUB_LEGAL_APPROVED=true` | none |
| `/icons/*` | App icons; the Organization logo (`icon-512.png`) must be indexable | none |
| `/media/*` | Menu photos (also shown on on2go.ca through the directory feed): indexable, so they can appear in image search | none |
| `/commander/<slug>`, `/commander/sitemap.xml` | Storefront ordering pages (docs/STOREFRONT.md): indexable, listed in robots.txt with their own sitemap; `/commander/<slug>/suivi/…` stays noindex | none |

- Name: the public site says **TAKATAK Food Hub**, its Clover App Market name (owner's positioning of 2026-11-09,
  `docs/POSITIONNEMENT_ON2GO_FOODHUB.md`, which replaces the "ON2GO.ca" name of 2026-10-17): On2GO is only the local
  restaurant directory Food Hub connects to. The phone app stays "TAKATAK Phone AI". Words: `lib/foodhub/public-hub-content.ts`
  and the landing tour `lib/foodhub/public-hub-tour.ts` (every sentence matches its still or the listing); product facts reused from the Clover App Market listing
  (`lib/foodhub/clover-listing.ts`). Only shipped features; no hours claims, no aggregator names (`tests/public-hub.test.ts`).
  Prices are built from `lib/foodhub/pricing.ts`, the legal name from `FOODHUB_LEGAL_COMPANY`. Too Good To Go is only
  named with its condition ("when your account offers an order feed"), never in the tagline. Each shared FAQ question
  lives on one page (price on `/hub/tarifs`, approval and card payments on `/hub`).
- robots.txt blocks only `/api/`: private pages stay crawlable so their `X-Robots-Tag: noindex` is seen.
- Search Console, Software App report: "Either offers, review or aggregateRating should be specified" is **expected** on
  every page until `FOODHUB_APP_MARKET_URL` is set (then the Offer is published). Even with the Offer, the item stays
  flagged as missing a rating or review until genuine reviews exist on the Clover App Market: that warning is permanent
  until then. Never add `aggregateRating` or `review` by hand to clear it.
- Status wording, never ahead of the facts: both apps were submitted to the Clover App Market on 2026-10-17, so the
  default is "Les deux applications sont soumises au Clover App Market et en révision chez Clover";
  `FOODHUB_APP_MARKET_STATUS=soon` brings back "bientôt" (only if a listing is withdrawn). Prices are never "planned".
  `FOODHUB_PUBLIC_LIVE_PLATFORMS` (default: none; set `uber` once Uber grants production access) lists the platforms that approved the integration; the others show
  "Intégration en cours de certification avec …" and their page is not promoted.
- Public links always point at `https://foodhub.on2go.ca/hub` (its own canonical), never at the bare domain: `/`
  answers a temporary redirect (307, query string kept), because a permanent one would be cached by browsers and hide
  the console's `/` from a signed-in owner.
- In production, a `FOODHUB_PUBLIC_URL` that is not https (unset → localhost, or a typo) is replaced by
  `https://foodhub.on2go.ca` for canonicals, hreflang, the sitemap, robots.txt and the JSON-LD, with a warning in the
  log. `npm run verify:foodhub` checks that the `/hub` canonical starts with `FOODHUB_PUBLIC_URL`.
- The hub pages are sent with `Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`
  (`proxy.ts`): the same HTML for everyone, no cookie or session read.
- An anonymous visitor on `/` lands on `/hub` (`FOODHUB_PUBLIC_HOME=off` restores `/login`); kitchen tablets keep their
  PIN screen; signed-in users keep the console.
- Every other response carries `X-Robots-Tag: noindex` (console, `/login`, API): the console never reaches a search engine.
- `FOODHUB_APP_MARKET_URL` empty and `foodhub` not in `NEXT_PUBLIC_CLOVER_APPS_LIVE`: "Soumise au Clover App Market :
  en révision", no Offer in the structured data. Once Clover approves, adding `foodhub` (and `phone`) to
  `NEXT_PUBLIC_CLOVER_APPS_LIVE` turns on the badges (#78) on the hub pages too and links the TAKATAK Food Hub
  listing (Offer published); `FOODHUB_APP_MARKET_URL` overrides that link.
- `FOODHUB_PUBLIC_SAME_AS`: LinkedIn / YouTube links for the Organization's `sameAs`. The support email shown is
  `FOODHUB_SUPPORT_EMAIL`.
- No page-specific client component and no trackers on these pages (no consent banner needed); the root layout still
  ships its small boot script and the Next.js runtime. Owner after deploy: Search Console URL-prefix property
  `https://foodhub.on2go.ca/`, then submit `https://foodhub.on2go.ca/sitemap.xml`.

## Daily use

| Screen | Use it for |
|---|---|
| **Overview** `/` | What needs you now, sales today (delivery + in-store), platforms, kitchens and tablets, store health (brand × location), sales by hour, top brands. *More numbers → Connections & sync* (full view): platforms, Clover, database, sync, Watchtower, then e-mail, SMS & calls, AI and, once set up, the screens relay and the Too Good To Go mailbox, each with a live dot (the owner also sees which setting names are missing, never their values; these rows never change `/api/health`). |
| **Kitchen** `/kitchen` | Big cards for the line: Seen, Ready, +5 min, busy mode, full screen. |
| **Alerts** `/alerts` | Watchtower incidents with their escalation steps, explanation, *I'm on it* / *Fixed* / *Snooze*, text the customer; message log. |
| Orders `/orders` | Live board New → Preparing → Ready → Out (+ Scheduled), and History. Reject / cancel with a reason. |
| Order page | Full timeline, courier, customer (text / call), Clover id, ticket and reprint. |
| Menu Manager | Master menu per brand, platform prices, item details, category schedules, menu check, publish now or later. |
| 86 Board | Items **and options** off/on per location or everywhere, for a set time or until you turn them back. |
| Store Hours | Opening hours, brand exceptions, holidays → published to every platform. |
| Stores | Map store ids, connect Uber stores, pause/resume a whole location, prep time and busy mode. |
| Analytics | Sales, orders, average order, cancellations (who / when / why), items, busiest hours, accept & prep times, store uptime — vs the previous period. |
| Reports | 7 reports in CSV or Excel; *Email* sends one now, *Schedule* sends it daily / weekly / monthly (needs email set up: `SMTP_HOST` + `SMTP_USER` + `SMTP_PASS`, or `RESEND_API_KEY`, plus `REPORT_EMAIL_FROM` or `AUTH_EMAIL_FROM`; owner/manager only). The `vercel.json` reports cron runs at 13:05 UTC (08:05 EST / 09:05 EDT) and catches up: a late or missed run still sends the latest completed period. |
| Activity Log | Who paused, 86'd, published, changed hours or users, signed in — and whether the platform accepted it. |
| Settings | Profile + PIN, Team, Tablets, Manager PIN rules, Alerts, Platforms & Clover, Business, Go-live. |
| TGTG Bags | 10 seconds at closing: bags offered, sold, price per location. |
| Payouts & Money | Where is my money, orders vs payouts, disputes, deposits, internal ledger, statements, commission plans. |

**Kitchen tablet app.** Open Food Hub on the tablet → browser menu → *Add to Home Screen* /
*Install app*. It opens full screen, keeps the screen awake, shows a red bar if the connection drops, and
reports its health to the Watchtower. Enrol it once (Settings → Tablets).

**Kitchen printing.** Every order that reaches Clover prints a kitchen ticket on the Clover printer
(`FOODHUB_CLOVER_AUTOPRINT=on`, optional `CLOVER_PRINT_DEVICE_ID`); *Reprint* sends it again, and
*Print ticket* opens an 80 mm ticket for any receipt printer.

**Alerts on each screen.** Settings → Alerts → *This screen*: beep, full-screen pop-up, repeat, volume and
desktop notifications for that device (kitchen tablet and office PC can differ).

## Rules that never change
- Never accept an order Clover did not receive.
- Never show a platform action as done when it was not sent (`blocked` / `skipped` are shown as such).
- Store status checks are read-only; changes (pause, 86, menu, accept) need the live switch.
- Keys only through `npm run setup` or the host's environment variables — the dashboard never shows
  platform API keys; it only reveals the webhook secrets *you* give to platforms.

## Proof
```bash
npm run check                              # typecheck + lint + 285 unit tests (incl. sessions, PINs, approvals,
                                           # sign-in codes, Watchtower detection and escalation)
npm run build && npm run verify:foodhub    # 409 end-to-end checks against simulated Uber Eats (incl. Reporting API),
                                           # DoorDash, Skip (JET Connect), Clover, Resend, Twilio and a team chat
npm run demo:foodhub                       # same, then keeps running with a new order every 40 s
```

## Honest limits
- Each platform must approve API access (Uber app review, DoorDash Marketplace access, Skip JET
  Connect). Food Hub is ready; the approvals are on their side and are free.
- Payouts are only as complete as the statements: DoorDash, Skip and TGTG statements are imported by
  you (Uber Eats can send its own). Commission defaults are the public Canadian rate cards — confirm
  yours. GST/QST in the ledger is for your accountant to review.
- Clover payments cannot be deleted or refunded by API: an order cancelled *after* it was recorded
  paid is flagged on the order and in the Activity Log — refund it in the Clover app if needed.
- DoorDash and Skip do not let a store cancel an accepted order by API — cancel in their portal /
  tablet; Food Hub updates the order when they confirm. Prep time / busy mode is sent to DoorDash with
  each confirmation; for Uber Eats and Skip it is printed on the ticket only — set their prep time in
  their own store settings.
- Too Good To Go has no public store API: bags are logged, not synced.
- Texting a customer only works when the platform shares a real mobile number; Uber Eats and DoorDash
  usually give a relay number with an access code, which can be called but not texted.
- SMS and calls need your own Twilio account (pay-per-use on their side). Email needs either a mailbox on your own
  domain (SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` = the full mailbox address, `SMTP_PASS`, plus `AUTH_EMAIL_FROM`; port 465
  = TLS, 587 = STARTTLS; no extra account) or a Resend account (`RESEND_API_KEY`). SMTP is used whenever its three values
  are set. Without email and SMS, sign-in uses the owner recovery password and alerts stay on screen and in the team chat.
- The Watchtower needs a screen open, a long-running server, or the 1-minute cron call to watch
  24/7 (see *Keep the Watchtower running*).
- What Atlas has that is not built yet (combos, ratings and reviews, own-courier dispatch for phone
  orders, SSO) is listed in [ATLAS_PARITY.md](ATLAS_PARITY.md).
