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
  reloaded by itself. During opening hours, a screen that is offline, signed out or crashed opens a **Watchtower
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
- **Passwords:** Food Hub never asks for, stores or types a platform password. The owner signs in **once, inside the
  screen** (with the SMS code if the platform asks). The browser profile is kept on the relay host's disk, so the
  session survives restarts. Agents (people or AI) never type passwords or codes (CLAUDE.md §4).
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
- The web agent checks the configured merchant tab or a recognised sign-in redirect. An internal Chrome tab or an unrelated origin reports the screen as unavailable. A console `open` command selects a new target for the current agent process. Set the launcher URL for a provider change that should carry over to the next start.
- Tests: `tests/platform-screens.test.ts`.

## Windows instead of Docker

Run Chrome once per screen with its own profile and debugging port, e.g.
`chrome.exe --user-data-dir=C:\screens\uber-1 --remote-debugging-port=9222 https://merchants.ubereats.com/orders`,
run `deploy/screens/agent/agent.mjs` with Node 22 for each (`CDP_URL=http://127.0.0.1:9222`, `SCREEN_START_URL` set to the browser's merchant order URL),
and use the existing private HTTPS desktop view if the store has one. On an installed PC, keep its assigned profile and port. If an old launch left a browser error on screen, use **Sign-in page** for the intended restaurant after the update. See the [provider entry points and instructions for Skip live orders](ORDER_SCREENS_RESCUE.md).
