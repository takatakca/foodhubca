# Platform screens (Écrans des plateformes)

The Uber Eats, DoorDash and Skip **order screens**, live inside Food Hub (Stores → Platform screens), running on a
**screen relay host** that stays wired and always on. It answers the tablet problem: a tablet that drops its Wi-Fi or
its sign-in loses orders without anyone noticing.

## What it is, and what it is not

- **Is:** each screen is a real Chromium browser on the relay host, signed in to the platform's own merchant web app
  (Uber Eats Orders, DoorDash Order Manager…). Food Hub shows it in a frame. Staff use it exactly like the tablet:
  accept, mark ready, answer the courier.
- **Watched:** a small agent next to each browser tells Food Hub every 20 s whether the screen is up, still signed in,
  and the page title (platforms put the number of waiting orders there, e.g. "(2) Orders"). A blank or crashed page is
  reloaded by itself, also when the relay host ran out of memory and the kernel killed it: the browser is asked which tab
  is dead, so a slow page is not taken for one (`deploy/screens/agent/dead-tab.mjs`). During opening hours, a screen that is offline, signed out or crashed opens a **Watchtower
  incident** (`screen_down`: screen beep → SMS → call → owner, like a tablet that is off).
- **The screens wall:** Stores → Platform screens shows every screen side by side: **1, 2, 4, 8, 12, 16, 20 or 24
  at a time** (pages beyond), **tabs** (one big screen, the others as tabs), or **custom** (tap "Arrange", then drag each
  screen anywhere on a 12 × 12 board and resize it from its corner; arrow keys move, Shift + arrows resize). Drag a
  screen's title bar onto another to swap places; double-click it to make it big. **Full screen** hides the console.
  The view, the order and the board are saved on each device; **Share layout** makes this device's layout the one every
  device without its own starts from, and **Shared layout** takes it on any device (`GET/PUT /api/foodhub/screens/layout`). Each tile shows its channel (switch DoorDash / Uber Eats /
  Skip right there: the screen opens that platform's sign-in page), its status, the orders waiting, Reload and
  "Sign-in page". The "orders waiting" banner names each screen: tap one to jump to it (its page, its tab).
- **Relay host address:** put the relay host on a sub-domain of Food Hub's own domain (e.g. `ecrans.on2go.ca` next to
  `foodhub.on2go.ca`): browsers block sign-in cookies inside a frame from another site. The relay kit's **gateway**
  (`deploy/screens/gateway/`) serves every screen under one address (`/s01/`…), asks the view password once and lets
  only Food Hub frame the screens (`FOODHUB_ORIGIN`).
- **Set up screens:** creates numbered screens `s01` … `s99` in one go (default 18 DoorDash, 18 Uber Eats, 18 Skip =
  54 accounts, one screen and one sign-in each) for one location, each at `<relay host>/sNN/` and opening its platform's
  sign-in page; "Start at number" splits them over several relay hosts. The relay host uses the same numbers.
- **List view:** every screen on one line — name it after the restaurant, switch its channel, pick its location and
  store numbers, see its status; no live view loads, so it stays fast with 54 screens.
- **Orders → Clover strip:** above the wall, how each platform's orders reach Clover (the platform's own Clover link, or
  Food Hub's connection, or "screen only") and when the last one came in.
- **Rings on one device:** Stores → Platform screens → **Ring on this device** turns any tablet or PC at the counter into
  the screens wall: it rings at every refresh (10 s) while orders wait on any online screen, rings an alarm when a
  screen drops, stays awake, and shows the waiting count in a banner. The choice is kept on that device.
- **Nobody answers:** orders waiting on an online screen longer than the Watchtower's "order waiting" delay, during
  opening hours, open a **`screen_waiting`** incident (critical: beep → SMS → call → owner).
- **Android mode (heartbeat v2):** a screen can be the platform's Android app (installed by the owner from the Play
  Store on the relay host) instead of a web page. Its agent reports which app is in front and how many notifications the
  order app shows (a count, never their text). Relay kit: lane B of `docs/ORDER_SCREENS_RESCUE.md`.
- **Stores shown:** each screen can list the platform store numbers its account shows. A protected store (Po Poulet NDG,
  DoorDash 27982486, and every locked DoorDash store) is marked "never act".
- **Passwords (owner directive 2026-12-14):** the owner enters each platform username/password **once** as secret
  relay-host variables (`FOODHUB_DOORDASH_USERNAME/PASSWORD`, `FOODHUB_UBER_USERNAME/PASSWORD`,
  `FOODHUB_SKIP_USERNAME/PASSWORD`), never in chat, GitHub or logs. On a manager's explicit **login-fill** command,
  the screen agent fills only its assigned provider's own HTTPS login page through CDP and hard-stops on any
  MFA/verification-code step. Food Hub's server never receives or stores the password. The browser profile is kept
  on the relay host's disk, so the session survives restarts. Route per platform
  (`FOODHUB_<PLATFORM>_LOGIN_ROUTE`, not a secret): `auto` (default) tries the provider form, then falls back to
  that page's own **Continue with Google** button if the provider rejects it — filling only on
  `accounts.google.com` reached by that click in the same invocation; `google` tries Google first; `provider`
  never uses Google. A login-fill command on a blank/unmatched tab first reopens the assigned portal entry
  instead of being dropped (agent 1.8.0, 2026-12-15: Skip sign-in host, Uber "Next" button, exact-text buttons
  so "Continue" never clicks "Continue with Google").
- **Is not an order integration.** The agent never clicks, accepts or reads orders. Reading orders off the screen
  and injecting them would break the platforms' merchant terms and could get the accounts suspended; the real
  integrations (Uber Eats API, DoorDash Drive/Marketplace, Skip/JET Connect, the Order Relay) stay the way orders enter
  Food Hub automatically.
- **"Clover" button on each tile (Enter in Clover):** a person types the order the screen shows (platform order
  number, customer first name, dishes from the brand's menu at the platform's price, options, notes, or a dish not in
  the menu with the price the screen shows). Food Hub creates the Clover order through the normal pipeline, accepts it,
  records it as **paid** with the platform tender ("Uber Eats", "DoorDash", "Skip": the register asks for no payment)
  and prints the kitchen ticket, headed `DOORDASH #A1B2C3 | MARIE | ENTRÉE À LA MAIN / ENTERED BY HAND`. The platform
  is never called about it (`viaHub: 'screen'`): accept, ready and cancel happen inside the platform screen; Cancel in
  Food Hub only closes it in Clover (already paid → flagged "refund in Clover"). The same order number twice never
  makes a second order or ticket. Refused for a platform linked through Clover (`FOODHUB_VIA_CLOVER`) and for
  protected stores. Code: `lib/foodhub/screen-entry.ts`, `POST /api/foodhub/screens/:id/entry` (`orders:act`).
- **Automatic capture (owner's directive 2026-12-07, off by default).** The typed entry above can be done by the
  relay agent: it reads the orders the platform's own page loads in a signed-in screen and posts them to
  `POST /api/foodhub/screens/orders`; each becomes the same Clover order (paid with the platform tender, ticket
  requested), once: the same order number typed by hand or captured again never makes a second one. An order that
  cannot be placed (store not told apart, dish without a price, protected store) is kept under Channels → Unparsed
  payloads. Two switches, both needed: `FOODHUB_SCREEN_CAPTURE_CHANNELS` in Coolify (`doordash,ubereats,skip`; empty =
  off; a platform linked through Clover is always refused) and, on the relay host, `SCREEN_ORDER_RULES=/path/rules.json`
  for the agent (format in `deploy/screens/agent/order-capture.mjs`). **No rule is shipped**: a rule names where one
  platform's page carries its orders and is written once from a real signed-in screen. **Risk the owner accepts when he
  turns it on:** reading orders off a merchant screen by software can break that platform's merchant terms (account
  suspension). The agent still never clicks, accepts or types anything. Web screens only for now: an Android app does
  not expose its orders to the agent. Code: `lib/foodhub/screen-capture.ts`, `tests/screen-capture.test.ts`.
  - **On the relay host** the kit carries it to every web agent: the rules live in `deploy/screens/capture/rules.json`
    (mounted read-only), `.env` holds `SCREEN_ORDER_RULES=/capture/rules.json`; both empty = off. The agent (1.6) reads
    Food Hub's switch again every 5 minutes, follows the platform Food Hub assigned to the screen, and stops reading as
    soon as Food Hub refuses a hand-over (409 / 503). Step by step: `docs/PLATFORM_SCREENS_RELAY.md`, "Automatic capture".
  - **Capture binding protocol (agent 1.6):** the heartbeat assignment includes `bindingRevision`, a fingerprint of
    the screen's creation, platform, account/view, store selection and resolved store → brand → kitchen → Clover
    destinations. It is not the screen editor's nullable revision UUID. The reader fixes this value and its rule
    when the merchant page starts each request, before reading its JSON, and sends it on every capture batch.
    Requests without it (including older agents) and stale revisions are refused with 409. A missing/unreadable
    assignment disables capture, while ordinary heartbeat supervision remains available. Ship `agent.mjs`,
    `capture-request.mjs` and the other agent modules from the same release; this code change activates no screen.
    The reader accepts JSON only from the exact assigned HTTPS origin. A rule may declare `origins: [...]` for
    exact additional HTTPS API origins on that **same provider** (DoorDash, Uber or Skip); it does not implicitly
    trust every subdomain. Request and response addresses are both checked, including redirects, before reading
    a body or calibrating its shape. Third-party origins and other providers are refused even if a URL regex matches.
    Before an extraction rule exists, `SCREEN_CALIBRATE=1` plus `SCREEN_CALIBRATION_ORIGINS` (comma-separated exact
    HTTPS origins on the same provider) can authorize **shape calibration only** for an API outside the page origin.
    Leave `SCREEN_ORDER_RULES` empty for that step. The calibration list never permits extraction or POSTs, even
    when a rule later exists; capture of that API separately needs the rule's explicit `origins`. All settings remain
    empty/off by default and the owner switch and verified screen assignment are still required.
  - **Reassignment while processing:** automatic capture persists its original destination on the order and checks
    it before each Clover HTTP mutation, including retries after 429, order-type/tender preparation, printing and
    payment. A contradictory store name or id never falls back to the only store. The old `screen-CODE` entry still
    deduplicates the same store, alongside the current shared manual/capture order id. If an earlier response was
    lost, reconciliation reads only the original register. A confirmed order/payment receipt, existing uncertainty
    and retry claim are retained; further effects are held for review and automatic retries stop. Fiscal
    reconciliation still follows the recorded original lifecycle. The first persisted receipt id/register wins a
    concurrent linkage; both references are recorded for review and no capture receipt is deleted to resolve it.
    If Clover confirmed a receipt but repeated conditional writes cannot link it, its reference is kept in a
    `pos_receipt_unlinked` event and further mutations remain held for manual reconciliation. A later response or
    generic mapping hold cannot silently replace that priority hold; the API never reports an unpersisted link as
    successful. Manual entries and other intake channels retain
    their existing policy. This is a recheck before dispatch, **not a distributed transaction** with Clover or the
    assignment editor: a remap may still occur after the final check or while a response is in flight. Such receipts
    are kept and must be reconciled. Local fixtures/CI do not prove a real screen, printer or kitchen received an order.
  - **Writing a rule without customer data:** `SCREEN_CALIBRATE=1` on the relay host makes the agent print, for the
    merchant window only, each JSON answer's address (origin + path, ids as `:id`, query **names**) and the **shape** of
    its payload (field names, value types, list lengths), never a value. It needs the owner's switch too. Tests:
    `tests/screen-capture-tools.test.ts`.
  - **What the wall shows:** each screen says whether capture is on (the owner's switch AND the agent's own report in
    its heartbeat), allowed but with no reader, or off, and names the last order capture really entered (number, time)
    or says there is none. Nothing is shown when Food Hub cannot read it.
  - **End-to-end proof:** `tests/screens-relay-capture-e2e.test.ts` runs the real agent and a real Chromium against a
    fake platform page: one Clover order, no second one after a reload or an agent restart.
- **Po Poulet NDG (DoorDash 27982486):** if a DoorDash screen shows that store, nobody acts on it from Food Hub.

## Setup (owner, about 30 minutes)

1. **A relay host.** A small Linux server or VPS with Docker (2 vCPU / 4 GB RAM handles 3–4 screens), wired, always
   on. A Windows PC also works (see the end).
2. **Token.** Generate one (`openssl rand -hex 24`). Put it in Coolify as `FOODHUB_SCREENS_AGENT_TOKEN` (runtime
   variable) and redeploy Food Hub. Until it is set, the heartbeat route answers 503 and the page shows a warning.
3. **Food Hub → Stores → Platform screens → Add a screen**, once per platform account: platform, name, location, and
   the screen's https address (step 5). Edit the screen to copy its id.
4. **On the relay host:** copy `deploy/screens/` there, `cp .env.example .env`, fill it (Food Hub URL, the same token,
   a view user and password for the relay host's own web view, the screen ids from step 3). Start: `docker compose up -d --build`.
   One pair of services (browser + agent) per screen; copy a pair for each extra account or location.
5. **Expose each screen over https** behind your reverse proxy (Traefik / Coolify / Cloudflare Tunnel), e.g.
   `https://screens.example.ca/uber-1/` → `127.0.0.1:3101`. Protect it (the view user + password, or better Cloudflare
   Access for your team's emails). Never put a user name or password in the address saved in Food Hub: it is refused.
6. **Sign in once in each screen** (open it in Food Hub or full screen), with the account's own email, and tick
   "remember this device" when the platform offers it. The page title and the green dot appear within 20 s.
7. Check the start addresses in `docker-compose.yml` (`CHROME_CLI` and `SCREEN_START_URL`) are the merchant web pages
   you use for orders; change them if your platform shows another address after sign-in.

## Settings

| Where | Name | Meaning |
|---|---|---|
| Food Hub | `FOODHUB_SCREENS_AGENT_TOKEN` | Shared secret of the relay agents (24+ characters). Off until set. |
| Food Hub | `FOODHUB_SCREENS_VIEW_HOSTS` | Recommended: the relay host name(s), e.g. `ecrans.on2go.ca`. Once set, a screen can only show that host (https), so nobody can put a look-alike sign-in page on the wall. Empty = any https address. |
| Food Hub | `FOODHUB_SCREEN_START_DOORDASH` / `_UBEREATS` / `_SKIP` | The page each channel opens (its sign-in page while signed out). Defaults built in; only the platforms' own https sites are accepted. |
| Relay host `.env` | `FOODHUB_URL` | Food Hub address. |
| Relay host `.env` | `FOODHUB_SCREENS_AGENT_TOKEN` | Same value as on Food Hub. |
| Relay host `.env` | `SCREENS_VIEW_USER` / `SCREENS_VIEW_PASSWORD` | Sign-in of the relay host's web view (not a platform password). |
| Relay host `.env` | `SCREEN_ID_*` | The ids of the screens added in Food Hub. |
| Agent | `SCREEN_START_URL` | The same merchant order page URL used to launch this browser profile. |
| Agent | `HEARTBEAT_SECONDS` | Default 20. |

## How it works (for developers)

- `lib/foodhub/screens.ts`: screens (`platform_screens` documents), status (`online`, `login_required`, `error`,
  `offline` after 120 s, `never`), view address check (https, no credentials), agent token check, heartbeat recording
  (v1, plus v2's optional `mode` web|android, `app` package, `waiting` count), `waitingSince` (set when orders appear,
  restarted when one is answered, cleared at 0), store numbers per screen and the protected ones, "reload" commands
  handed to the agent once (Android: bring the order app back to the front).
- `lib/ui/screens-ring.ts`: when the screens wall rings (pure, tested).
- Routes: `GET/POST /api/foodhub/screens` (view / `stores:map`), `PATCH/DELETE /api/foodhub/screens/:id` (`stores:map`),
  `POST /api/foodhub/screens/:id {action:"reload"}` (`orders:act`), `POST /api/foodhub/screens/heartbeat` (public in
  `proxy.ts`; `Authorization: Bearer <token>`).
- Watchtower: rules `screen_down` and `screen_waiting` in `lib/foodhub/watch/engine.ts`, only during the location's
  opening hours.
- Page: `app/(console)/stores/screens/page.tsx`. Relay kit: `deploy/screens/` (compose file + `agent/agent.mjs`).
- The web agent checks the configured merchant tab or a recognised sign-in redirect. An internal Chrome tab or an unrelated origin reports the screen as unavailable. A console `open` command selects a new target for the current agent process. Set the launcher URL for a provider change that should carry over to the next start. Agent 1.9.0 (2026-12-19): with no tab on the assigned portal it takes over an empty tab (or opens one) and returns to the portal, never replacing a tab on another site; a page that keeps failing is retried after 2, 4, 8, 16, then 30 checks; the relay log says once per change why a screen is blank or crashed (host only); Skip's sign-in realm (`api.skipthedishes.com/auth/realms/SkipTheDishes/`) is a sign-in page; each browser container keeps a fixed host name. vps2 plan: `docs/RELAIS_ECRANS_VPS2_2026-12-19.md`.
- Tests: `tests/platform-screens.test.ts`.

## Windows instead of Docker

Run Chrome once per screen with its own profile and debugging port, e.g.
`chrome.exe --user-data-dir=C:\screens\uber-1 --remote-debugging-port=9222 https://merchants.ubereats.com/orders`,
run `deploy/screens/agent/agent.mjs` with Node 22 for each (`CDP_URL=http://127.0.0.1:9222`, `SCREEN_START_URL` set to the browser's merchant order URL),
and use the existing private HTTPS desktop view if the store has one. On an installed PC, keep its assigned profile and port. If an old launch left a browser error on screen, use **Sign-in page** for the intended restaurant after the update. See the [provider entry points and instructions for Skip live orders](ORDER_SCREENS_RESCUE.md).

## Changing the restaurant assigned to a screen

A change to the kitchen, the live window address or the set of merchant store IDs invalidates the previous screen reading, including during a platform switch. This also applies when the last store is removed. The physical profile and screen ID stay in place. A name change or reordering the same stores preserves the reading. When only the platform changes, the relay waits for evidence from the new provider. A pending restaurant check still requires a manager.

On the screens wall, open the assigned portal and compare the restaurant name and address with the kitchen and stores in Food Hub. Use **Confirm the restaurant shown** once the correct account is visible. While confirmation is pending, the assigned manager can open the window to check the account and request an open/reload command, but its readings cannot supply an order count, escalate the old kitchen’s alert or authorize Clover entry. Confirmation starts the first-heartbeat timeout. The server accepts the first signal **received after confirmation**. The relay does not timestamp the browser observation on the wire, so a signal already in transit can arrive after the manager confirms. A positive count must qualify for the configured delay. To verify an actual order, trace its receipt in the intended kitchen. Silence beyond the ordinary offline threshold can open an outage incident during the kitchen’s service hours.

### Release and rollback

Deploy the server, Watchtower and screens wall together. Before moving stores or kitchens, verify the served revision. A mixed deployment with older processes cannot enforce the confirmation. The new fields require no database migration.

Before an owner rolls the server back to the previous release (including `42ab0a4`), freeze changes to kitchen/store assignments. On the guarded version, inspect the screens in every affected kitchen. A manager must verify each pending restaurant on its actual portal. Wait for a fresh signal **after** that confirmation and verify the intended screen and store list. Let a Watchtower run reconcile the historical incidents. Retain the verified profiles and keep assignments fixed for the entire period on the old release. An older Watchtower cannot distinguish account changes in the same kitchen, and its Clover entry route does not enforce a pending confirmation.

If an affected screen cannot be verified, keep the guarded server, Watchtower and wall in service for these operations. If a rollback of other features is needed, use a validated build retaining those guards. The previous release cannot safely run with pending, active relay screens. In a PostgreSQL rehearsal it stored a count of three from the old kitchen and its Watchtower requested a call naming the new kitchen. The restored candidate masked those readings again and required confirmation before accepting a fresh receipt. A call already dispatched remains in the provider history.

If a full rollback must happen before a restaurant can confirm, the owner can isolate that screen first. Preserve its configuration in the private project record, stop its relay and drain in-flight writes, then remove just the Food Hub screen registration on the guarded version. Preserve the browser profile. Verify that the registration is absent before starting old workers. In the rehearsal four old heartbeats received an unknown-screen reply with no recreated row or call. Keep that slot unregistered until the guarded version returns and the operator can re-enroll, verify the restaurant and check a fresh signal. Re-enabling a phone rule or restoring an older database snapshot cannot confirm which account is displayed on a restaurant PC.
