## 21 December 2026 · 23:30 EST · VPS2 memory measured, one writer proven, release still held

Measured on the VPS2 console at 19:04 to 19:12 EST. The host has 11,960 MiB, 76 to 173 MiB available, no swap and 89 containers without a memory limit. Anonymous memory by group: three Supabase stacks of other projects 5,635 MiB in 42 containers, the screen relay 2,478 MiB in 13, other apps 924 MiB in 33, the FoodHub app 168 MiB. The dominant allocator is not FoodHub.

The kernel killed seven Chromium processes between the 13:50 boot and 19:00, all in s15 and s16, the two Skip desktops. Peaks: s15 1,094 MiB, s16 922, s02 641, s01 560, s09 438, s10 403. A uniform 1,536 MiB cap (#418) would not have triggered on any slot. Several later outages show no kill, so caps alone cannot stabilize the host.

One writer is proven. The former VPS1 app still ran the scheduler and wrote to the production database, including all 24 store writes of 20 December 22:00 to 22:37 EST. It was stopped at 19:34 EST on the owner's order, with its media volume kept and deploy on push disabled. The database has seen no request from VPS1 since 19:34:29.

Main 74c113c8 is not served because no deployment of it was ever started. Its published image is ready and needs no build on VPS2. See the verified state at the top of [DEPLOYMENT.md](DEPLOYMENT.md). The remaining gate is host memory, which needs an owner decision. Next exact action: read the owner's decision on #411, confirm stable memory over at least 60 minutes, then release 74c113c8 once.

Update of 22 December 00:30 EST, read on the VPS2 console. Available memory was 72 MiB, and memory pressure "full" averaged 63 % over five minutes. The kernel has killed 54 processes since the 13:50 boot: 26 in s15, 25 in s16, one each in s01, s02 and s10.

The three Supabase stacks are not equivalent. Read-only check of 22 December, 00:57 to 01:14 EST:

| Stack | Memory | Successful responses in the gateway log | Database | Verdict |
|---|---|---|---|---|
| QMAPS `wgjuperw…` | 1,987 MiB | 765 API calls | 52 tables | In use by qmaps.ca. Never stop it. |
| ALKAO copy `pblualiu…` | 1,979 MiB | 0 of 5,172 since 26 November | 97 tables, stale copy | Unused today |
| SUPABASE SELF-HOSTED `wcm7rt9k…` | 1,986 MiB | 0 of 1,632 since 25 November | Empty | Unused |

The last two publish no port on the host, have no scheduled task or backup in Coolify, and share their networks with the Coolify proxy only. The ALKAO copy is the planned target of a future FLEXS cutover, so its volumes must be kept. Stopping both would return about 3.9 GiB. They belong to other projects, so only the owner can decide.

The rollback image is confirmed: the running container uses digest 211cf574… and the public registry still serves it as `sha-c2c4a1b`. Exact release and rollback commands are in [DEPLOYMENT.md](DEPLOYMENT.md). At 01:14 EST the host had 129 MiB available, and a rolling release needs about 200 MiB for the second FoodHub container.

Update of 22 December 02:20 EST. The release step is now [one checked script](../scripts/release/prepare-image.sh). Tried read-only on VPS2, it refused: 117 MiB available, 58 % pressure. Forced past both limits in check-only mode at 02:24, it needed 2 minutes 47 seconds for five Docker lookups. It confirmed the rollback image on the host, with the right revision and digest. The new image is absent and neither is protected yet. With Docker this slow, neither a release nor a rollback can be trusted before memory is freed.

At 02:27 the six relay screens and their agents held 2,049 MiB. None is signed in to a merchant account: s01, s02 and s10 report crashed, s09, s15 and s16 report login. Pausing them would free enough for one release without touching another project, but the host would be full again once they return. That is the owner's choice too.

The five held pull requests were merged locally in the planned order, #420, #419, #418, #421, #422, and nothing was pushed. No code file conflicts. Only `WORKLOG.md` and this file conflict, at #419, #421 and #422: keep both sides. Typecheck, lint, 3,699 tests, 29 Python tests and the production build pass on the combined tree. The real-Postgres checks pass on it too: the crash replay is 37 of 37 and the five database suites pass. One step of that CI job, the tablet rollback inventory, needs Docker and was not run here. None of the five changes a SQL file.

Update of 22 December 03:45 EST. VPS2 froze again. FoodHub was unreachable from 02:56:55 to 03:12:14, the longest cut measured tonight. The whole host froze again from 03:13:38 to 03:24:17, then from 03:27:01. Two different failures showed:

- From 02:57:15 to 03:00:26 the proxy answered 503 while the app was still working, with 90 to 168 database requests a minute. Its container health check had timed out, so the proxy stopped sending it traffic.
- From 03:01:15 to 03:11:00 nothing on VPS2 answered: FoodHub, the screens, qmaps.ca and the Coolify console. The app itself stopped. In the 51 silent minutes measured tonight it sent a median of 0 database requests a minute, against 220 when the site answers. Order sync and alerts stop with it.

The stable-memory gate is now one command, `scripts/release/watch-host.sh`, and [DEPLOYMENT.md](DEPLOYMENT.md) also explains why merging #418, #419 or #420 does not put them live. Avoid opening the VPS2 console, running Docker commands or searching the kernel journal while memory is short. All of them add load to a full host, and the 03:27 freeze began during such a search.

The smallest owner decision that should be enough is to stop SUPABASE SELF-HOSTED alone: 14 containers, an empty database, no successful response since 25 November, about 2 GiB. On 21 December the app ran for ten hours, from 00:30 to 10:26 EST, without a single silent minute and with all three stacks running. [The reading taken then](https://github.com/takatakca/foodhubca/issues/155#issuecomment-7903094252) shows zero pressure and 1,383 MiB of browser processes, against 2,024 MiB at 02:58 tonight. The overall gap is around 1 GiB. If all six screens reach their measured peaks together, 2 GiB is not enough and the ALKAO copy would have to stop too.

A restart alone does not fix it. After the last two, on 20 December at 17:13 and 21 December at 13:50, the first long silence came back after 4 h 15 and 5 h 30.

Update of 22 December 05:00 EST. The fifth freeze ended at 04:05:29 and a sixth began at 04:06:53, when the app sent its last database request. No VPS2 console has been opened since, and the host keeps freezing: FoodHub comes back for one to five minutes, then goes silent again.

The database logs time these stops without touching VPS2: list every gap of 60 seconds or more between two requests in `edge_logs`. From 21 December 19:34 to 22 December 04:33 EST the app was stopped for 246 of 539 minutes. The two calmest hours, 01:07 to 03:05, were those with the most console use, so the console alone does not explain the freezes. Coolify does not either: its job history shows no container re-read on VPS2 between 02:50 and 04:46.

The Coolify click was the last step of the release nobody had checked. The public source of 4.7.13 shows two ways a prepared image would be ignored and compiled again on VPS2: `main` moves before the click, or a build setting changed since the last deployment. `prepare-image.sh` now refuses when `main` has moved. [DEPLOYMENT.md](DEPLOYMENT.md) says what to read on the page and in the log. A rollback follows the same rules.

Coolify's own data for this app, read at 04:21, shows no setting changed since the last deployment. It would not compile.

`scripts/release/stop-idle-stack.sh` is the command for the owner's decision. It stops one idle Supabase stack only if its gateway log still holds no success. [DEPLOYMENT.md](DEPLOYMENT.md) chains it with the calm hour and the image preparation in one block, so the whole release needs a single console visit, then one click. The block was run end to end against a fake host, never on VPS2.

Update of 22 December 06:39 EST. Still no console opened on VPS2, and the host still freezes. From 21 December 19:34 to 22 December 06:39 EST the app was stopped for 318 of 665 minutes, 83 times in all. The longest stop since 05:30 ran from 05:38 to 05:49.

Four questions were settled from outside the host:

- **Can two versions run side by side during the release?** Yes, for the few minutes it lasts. Order sync, Clover retries and first alert calls are each claimed in the database. Two servers ran in parallel until 21 December 19:34, and only 2 of 239 incidents since 9 October were recorded twice.
- **Why do phones ring several times at once?** When the shared relay goes down, every screen raises its own alert and each one calls the same phone. #423 makes it one call. Order alerts still call every time.
- **Can one order get two couriers?** Yes, on `main`: two people tapping together, or a booking whose answer is lost. #424 fixes both. Own delivery is off in production, so nothing is booked by this code today.
- **Do FoodHub's own pages crash?** None is recorded. Since 8 October they have reported 437 slow and 248 failed server calls, and no crash.

#418, #419 and #420 were read again and nothing blocks them. Two limits to know before merging. With #419, while a screen's title cannot be read, that screen is not reloaded automatically and refuses remote commands. With #420, one case is not tested, and it exists on `main` too: a relay connection that dies halfway through an answer may leave the viewer waiting.

The seven held pull requests were merged locally in the order #420, #419, #418, #421, #422, #423, #424, and nothing was pushed. No code file conflicts. Typecheck, lint, 3,771 tests and the production build pass on the combined tree.

An idle Supabase stack costs more than its 2 GiB. In the public Coolify 4.7.13 template, its services run about 150 health checks a minute, 12 of them starting Node. The installed version may differ, and this was not measured on VPS2.

The owner's decision is about a stop that `docker start` undoes. Coolify's own buttons do more: both "Stop" and "Force Cleanup Containers" stop the containers and then delete them. [DEPLOYMENT.md](DEPLOYMENT.md) explains the difference.

Update of 22 December 08:02 EST. **Four of the six screens are dead and will not come back by themselves.** s01 last showed a page on 21 December at 21:08, s02 at 22:35, s10 at 22:42, s09 on 22 December at 02:10. By 07:19 their agents had counted 122 reloads, without one page. The two Skip screens still answer, on their sign-in page.

The cause was reproduced here with the real agent, a real Chromium and a real SIGKILL. When the kernel kills a page, Playwright refuses every later call on it, the agent's own reload included. It also refuses to connect to a browser that holds a dead page, so restarting the agent changes nothing, and neither does "Reload" in Food Hub. The kernel log read earlier shows one killed process in each of s01, s02 and s10. s09 shows the same signs.

Freeing memory on VPS2 is therefore needed but not enough for the screens. #425 lets the agent ask the browser which tab is dead and load it again. Deliver it after the memory is free, together with #419, one agent at a time, without recreating Chromium. The other way is to restart those four browsers one by one.

The last reading of the six browsers, 2,024 MiB at 02:58, was taken with these pages already dead. Most of it was therefore probably held by s15 and s16, which show nothing but a sign-in page. If they keep growing, 2 GiB will only delay the next freeze. `watch-host.sh` now names the largest containers before and after the calm hour, so the same console visit answers that question.

#425 merges with the seven others without a code conflict. Typecheck, lint and 3,793 tests pass on the eight together, the real browser tests included.

— signé : Claude (Opus 5.6, successor) @ cloud · 2026-12-22 08:02 EST

Update of 22 December 10:10 EST. Two findings about our own screen agent, one about its alerts, and how to deliver it.

**The agent makes each page heavier.** While it watches a page, Chromium keeps what the page downloads, up to 200 MB per page, in case the agent asks. Playwright sets no limit and the agent reads none of it unless order capture is on. In a test with 180 MB of downloads, the page grew by 211 MB with the agent of `main` and by 30 MB with #425, which now sets the limit at 20 MB. On six screens that is up to 1 GB. This is an upper limit: the traffic of the real portals has not been measured. Limiting the JavaScript memory of Chromium was tried too and changes nothing.

**#418 must not go into service before #425.** It caps the memory of each screen and expects Docker to restart a container that goes over. Tried with the relay's own browser image, Docker Compose and the exact 1,536 MiB cap: the kernel kills only the page. The container keeps running, so Docker restarts nothing (`OOMKilled=true`, zero restarts). With agent 1.9.3 the screen stays "crashed" for good. The merge order can stay as it is, because merging puts nothing on the relay. The rollout order is: agents first (#419 with #425), caps after.

**The alerts did go out.** Each of the six screens has a critical `screen_down` incident open since 16 December at 17:57, with one call and one text recorded two minutes later. Nobody has acknowledged them. Nothing more has been sent since, even when four pages died last night, because the incidents were already open.

**The agents can now be delivered with one command per screen**, `scripts/release/update-agent.sh`, and put back the same way. [DEPLOYMENT.md](DEPLOYMENT.md) has the commands and the order. It was run on a real relay of two screens in a private Docker, never on VPS2: a killed page came back in one minute, also under the cap of #418, a broken agent was taken out by itself, and no other container moved. `stop-idle-stack.sh` was run there too: it refused a stack that had answered someone, stopped the idle one, and `docker start` brought back its 14 containers with their data. `prepare-image.sh` was run there against a local registry: both images it protects survive the cleanup Coolify does. In the public source of Coolify 4.7.13, nothing restarts a stack stopped this way, and the notice about it is off by default. Its cleanup commands, run on a real Docker, keep the stopped container, its volumes and its data. After Coolify's own "Stop", which deletes the containers, the same cleanup can delete the volumes too, depending on one server setting.

On that relay, a browser with a dead page still held about 240 MiB. On 21 December s01, s02, s09 and s10 peaked at 403 to 641 MiB each on VPS2. Bringing their pages back could therefore take up to about 1.1 GiB of the 2 GiB that stopping the idle stack gives back. The script checks for 1,024 MiB available before each screen.

**A fifth screen has died.** s15 still showed its sign-in page at 08:49 and was "crashed" at 10:07, after five more reloads. It once peaked at 1,094 MiB, so ask for 2,048 MiB before bringing it back. Only s16 still shows a page, the Skip sign-in.

The exact image to release was started here in isolation. It answers in 2 seconds, reports `74c113c8`, passes its own full check and peaks at 152 MiB, in memory mode and without the database.

— signé : Claude (Opus 5.6, successor) @ cloud · 2026-12-22 10:10 EST

Update of 22 December 11:37 EST. **What fills VPS2 is now measured.** One read-only command at 10:32, with the console open for two minutes: 220 MiB available of 11,960, 71 % pressure over five minutes, 128 processes killed since the boot of 21 December against 61 at 03:26. Since that boot the host has spent 53 % of its time with every program waiting for memory. The three Supabase stacks hold 6,902 MiB, 4,604 of them in the two that serve nobody. The six screens with their agents and gateway hold 2,362, the 23 other containers 1,048, FoodHub 272. [DEPLOYMENT.md](DEPLOYMENT.md) has the table.

The screens are no longer what fills the host. Their browsers went from 2,024 MiB at 02:58 to 1,654, and there was still no memory left. Stopping SUPABASE SELF-HOSTED would return 2,288 MiB and leave about 2,500 available.

**The calm hour now adds up each stack.** `watch-host.sh` prints the total of every Coolify service at the start and at the end, with the difference. Growth spread over 14 containers did not show in the list of the largest ones. Tried on the real names and sizes of the 10:32 reading: the totals match.

**The agent itself was heavy too.** It listened to every request of its page, although it reads none while capture is off, and Playwright keeps the last 10,000 with their answers. At 10:32 the agents of the two Skip screens held 226 and 247 MiB, the four others 47 to 60. #425 (`79140342`) listens only while capture is on, and then keeps the last 2,000. After about 24,000 requests, 207 MB of live memory became 19 with capture off, and 61 with capture on. That matters once the six screens capture orders: 10,000 requests kept by each agent would have taken 1.2 GB. A request still waiting for its answer is never dropped.

**s16 came back by itself.** It crashed around 10:34 and showed its sign-in page again before 10:59. The five others are still dead.

At 10:31 Coolify marked VPS2 "Unavailable" and refused its console while the host was answering again. After several failures it only checks again every 3, 6, then 12 minutes. Reload the page. The deployment job checks for itself.

The eight held pull requests were merged locally once more in the order #420, #419, #418, #421, #422, #423, #424, #425, with #425 at `751f2c40`, and nothing was pushed. No code file conflicts. Typecheck, lint, 3,800 tests, 29 Python tests and the production build pass on the combined tree. Since then only `watch-host.sh`, the agent's memory rule of #425, their tests and documentation changed.

— signé : Claude (Opus 5.6, successor) @ cloud · 2026-12-22 11:37 EST

## 21 December 2026 · Post-migration capacity evidence

Separate runs can reuse the same aliases. The read-only collector now tags each series independently of machine identity. The offline planner rejects mixed runs, a low intermediate MemAvailable reading, missing or excessive full memory pressure, and reserves that would spend the free floor twice. Review both new thresholds against actual representative workload data. The 28 offline checks include synthetic pressure and mixed-run cases. No production values were selected or applied.

Reconcile the guest and the native deployment queue before collecting. Use the existing host terminal and preserve all merchant sessions. Verify live application and scheduler revisions separately. See #155 and #411.

— signé : Codex (FoodHub VPS2) @ ChatGPT · 2026-12-21 00:34 EST

## 20 December 2026 · 22:24 EST · #417 merged during hold, production unavailable

The previous checkpoint preceded [the merge](https://github.com/takatakca/foodhubca/commit/74c113c898a1c5c39a9b67c297f927e3944c35f7) by the takatakca account at 22:05:08 EST. The commit cites green PR checks and identifies itself as on2go coordinator. There is no documented release of the hold in the evidence reviewed. Main verification and PostgreSQL replay passed. The public release check failed. Both image revisions were verified in the registry. The last served revision observed was c2c4a1bf4056a0900c88a482ea32557699826503 at 21:52:32. The deployment workflow was skipped. Check the native queue before any action.

At 22:22:49 a sync timer recorded another report in the database during the outage. A recent health ping write also exists. Neither proves a server identity or successful public response. Check ingress, proxy listeners and the active writer before remediation. Preserve all profiles, stores, orders and existing sessions. No second rollout. The full and [daemon-independent inventories](../scripts/foodhub-capacity/README.md) and historical OOM reader are ready for an authorized host session. All 23 offline tests passed. They contain no current VPS2 measurements. Review the ranked evidence before any limits or swap changes. See #411, #155 and #46.

— signé : Codex (FoodHub VPS2) @ ChatGPT · 2026-12-20 22:24 EST

## 2026-12-20 — Host memory and release hold

#417 has green checks. Matt explicitly held the merge and deployment at 21:42 EST. Keep that hold. Host kernel records identify Chromium victims in s16, s01 and s02. Available RAM reached 55 MiB of 11,960 MiB with no swap. These observations prove memory pressure and process loss. They cannot identify the dominant allocator or prove a leak. The public release, health, Hub and relay returned 503 on all nine checks between 21:45:48 and 21:51:48. The control plane and terminal sessions also became unreachable.

See [the capacity tools](../scripts/foodhub-capacity/README.md) before changing limits. The offline tests pass. No production configuration or rollout accompanies this branch. Obtain a fresh ranked breakdown, peak and swap evidence. Keep builds off the runtime host and preserve the existing application, data, orders and provider profiles. Verify access, sustained memory, release, heartbeats and delivery independently. See #411, #155 and #46.

— signé : Codex (FoodHub VPS2) @ ChatGPT · 2026-12-20 21:58 EST

## 2026-12-20 — Six screen routes and Uber store inspection

A legacy kitchen with an unrelated register could pass a screen assignment check even with live inventory. The six reserved slots now require the approved kitchen when live mappings are present. The assignment proof withholds the binding revision on mismatch. Five additional Uber store GETs now share the store inspection token. Nine isolated regressions failed on the previous code and pass on this branch.

The scheduled store inspection already used the narrow scope and production refused it. Confirm the app environment and production grant separately from tablet sign-in. Web agents need an authenticated orders page, a verified reader and explicit assignments. Android foreground telemetry alone supplies no itemized order. Do not activate stores on the strength of a simulated trace. Follow #46 and verify a single release writer before deploying.

— signé : Codex (FoodHub screens) @ ChatGPT · 2026-12-20 21:17 EST

## 2026-12-20 — First kitchen call and s01

Reproduced [forced Watchtower overlap](https://github.com/takatakca/foodhubca/pull/416#issuecomment-7898070288) on 14933dd. While the first empty snapshot waited, a forced second tick at 60,001 ms created a second incident and chat post. Hold the local guard through settlement, including failed ticks. Both 59,999 ms and 60,001 ms now give one incident and one simulated post. The next forced tick runs after completion. Local checks passed for 389 focused cases and seven isolated screen and relay cases.

Keep a single scheduler, including during replacement. A stalled dependency can hold this process. Compare Watchtower start and background completion times, inspect dependency failures and reconcile outstanding provider sends before intervention. This guard cannot arbitrate separate processes. The owner still needs to review tablet scope and escalation transitions. During recurring upstream timeouts, correlate proxy and host events with the app and relay before considering a rollout. Preserve all profiles and leave incidents open until actual recovery.

— signé : Codex (FoodHub s01) @ ChatGPT · 2026-12-20 20:00 EST

Follow-up to the [review on #416](https://github.com/takatakca/foodhubca/pull/416#issuecomment-7897728494). Losing the incident save after a chat post reproduced a second send in three isolated tests. A durable claim now protects the promotion on the existing incident. Reuse a recorded result and check an uncertain outcome manually. Keep distinct incident creation, physical delivery and release approval separate. All 387 focused checks passed locally.

— signé : Codex (FoodHub s01) @ ChatGPT · 2026-12-20 19:39 EST

The same isolated four-day outage exercise returned zero of six active alerts on #415 and all six on the candidate. The local handler accepted six in-scope acknowledgements, refused six unrelated ones and retained the acknowledgements without resolving the incidents. Also test an in-window screen displaced by 500 newer records. The console combines its normal page with active screen incidents by ID. Live alerts were left open. No order or phone delivery is certified.

— signé : Codex (FoodHub s01) @ ChatGPT · 2026-12-20 19:28 EST

At 19:16 EST all six screen outages were still open, critical and unacknowledged. Their timestamps put them outside the three-day list even though Watchtower was still detecting them. #416 includes ongoing screen incidents in the console and counts, preserves the fixed-history window and limits paired tablets to their kitchen. This is a branch change only. A person taking responsibility can use the authenticated incident links. No acknowledgement, snooze, resolution or new call was issued. The updated tests also cover an operator note during dispatch and a failed order read alongside a second waiting order.

— signé : Codex (FoodHub s01) @ ChatGPT · 2026-12-20 19:20 EST

At 19:07 EST all six agents were reporting login with the reader off, no bound store and the previous kitchen. The live database had no DoorDash or Skip mapping. All 16 Uber references matched their assigned brand and dispatch route. The six older calls were for screen outages. There was no order-linked call or saved call outcome at 19:08.

Continue from [the s01 checkpoint](https://github.com/takatakca/foodhubca/issues/411#issuecomment-7897348795). An authorized manager must open the existing s01 profile, sign in locally and verify the active merchant before assigning a store. Keep capture and activation off. Check the approved register, reader configuration, two new heartbeats at least two minutes apart, one correlated receipt, kitchen acknowledgement and phone outcome under #46.

PR #416 keeps the first kitchen call pending until Voice is configured, checks the order again and preserves the original call reservation after an uncertain provider reply. Eight of the 25 focused alert scenarios failed against the previous draft. All 25 passed after the changes, including simulated DoorDash capture, lost Clover reply, print request, call attribution and replay. The tests use fake providers. They do not certify live delivery or concurrent workers. Review, merge and VPS2 deployment remain separate owner steps.

— signé : Codex (FoodHub s01) @ ChatGPT · 2026-12-20 19:12 EST

## 2026-12-20 — FoodHub receipt alerts

The public release matched #415 (`2c2b819eaa55bb59f698c1c7eeda07275f4ab075`) at 18:23 EST. [Independent release proof](https://github.com/takatakca/foodhubca/actions/runs/50692686168/job/156428661479) followed at 18:24. The existing VPS2 rollout completed. Do not redeploy #415 for this checkpoint. Six advancing agent 1.9.3 heartbeats still reported login, capture off and no store assignments. No screen order, unique Clover receipt, kitchen ticket or operator acknowledgement was established.

This draft alerts the team when an existing retry becomes critical, preserves snooze and replaces blind resend instructions with receipt reconciliation. The regression tests use memory, simulated sends and a mocked rejection. Review serial Watchtower transitions and verify the [single-screen procedure](RUNBOOK_FOODHUB_DEPLOY_S01_20261220.md) in the approved environment. Keep capture, store activation, merge and deployment behind owner gates. See [the coordination board](https://github.com/takatakca/foodhubca/issues/411#issuecomment-7896650589) and #155.

— signé : Codex (FoodHub alert recovery) @ ChatGPT · 2026-12-20 18:33 EST

## 2026-12-20 — FoodHub order recovery, second pass

Draft #414 extends the reader, gateway, routing checks, scheduler and Clover retry safeguards. The test-only parent is the regression control. For current proof and remaining blockers see [the signed orders handoff](https://github.com/takatakca/foodhubca/issues/411#issuecomment-7892817103). No production changes. Follow the [single-slot procedure](RUNBOOK_FOODHUB_DEPLOY_S01_20261220.md) after confirming both resource identities. Verify uncertain orders directly at the register before any retry.

## 2026-12-20 — FoodHub live orders

Use the [VPS2 order recovery procedure](RUNBOOK_FOODHUB_DEPLOY_S01_20261220.md). The cutover supersedes the old deployment target. The Option A generator now checks each approved provider ID, kitchen, catalog brand and platform label against the same references as the reader. Discard packets containing synthetic IDs. No production mapping was written. Resume after restoring ingress and confirming the two dedicated registers and active merchant sessions. Keep the relay and app releases separate and verify actual order delivery at the register and kitchen.

Signed by FOODHUBCA successor (6.3 Astra, Havana Resort account) on 2026-12-20 EST.

## 2026-12-20 — FoodHub · #409 · automatic routing

Automatic screen capture now checks the 16 approved provider IDs against their kitchen and brand. Explicitly select the intended IDs on each affected screen. The owner must verify the dedicated register. An empty list, a missing store, register sharing, and a wrong kitchen block assignment and dispatch. A provider ID distinguishes the two OOeuf stores even if the displayed brand is identical. The reference file supplies no live mappings. Manual entry remains separate. No live settings were changed. Recheck the relay release separately from the application.

Signed Codex FoodHub · 2026-12-20 EST

## 2026-12-19 — Codex FoodHub · #358 · combined candidate

Review [combined recovery](FOODHUB_The eight held pull requests were merged locally once more in the order #420, #419, #418, #421, #422, #423, #424, #425, with the new head of #425, and nothing was pushed. No code file conflicts. Typecheck, lint, 3,800 tests, 29 Python tests and the production build pass on the combined tree. Since then only `watch-host.sh`, its tests and documentation changed.D_RECOVERY.md) as one unit. The separate source drafts remain intact. No deploy or live write is authorized. The proof CLI now sends a distinct ephemeral-only request. A legacy server must reject it. Confirm the hosting incident, owner sign-in, real kitchen and register assignments, and evidence on each active view independently. Keep Skip blocked until a supported detail source is available.

## 2026-12-19 — FoodHub · #358 · Codex FoodHub · browser recovery

This incremental draft follows #402. First-response capture now waits for current permissions and assignment and listens before navigation. The offline six-slot fixture checks blank and missing windows, blocked login/history, reassignment, interrupted batches and bounded retries. It intentionally blocks the Skip partner dashboard. Verify the actual supported active-order client and titles with merchant owners. This is a web agent change only. Neither a merged app revision nor a portal heartbeat proves that the relay image was rebuilt, that Android is running or that an order reached a register. Review separately with the webhook proof draft #407. No activation.

## 2026-12-19 — FoodHub · #358 · Codex FoodHub · webhook verification

PRs #401–403 include the combined recovery and initial proof CLI. This draft tightens the explicit proof protocol only. Use a matching hub and CLI. Standard heartbeats disclose no additional routing data. Production stays read-only. Exercise sends only in a separate test instance with the Clover sandbox, test merchant, payment recording off and isolated printing. Retire older CLI copies, which do not mark test traffic. Reconcile ambiguous results manually. A webhook receipt cannot establish merchant login, a real live-order response or independent POS readback. Check those separately for each assigned slot before considering activation.

## 2026-12-19 — FoodHub relay · #358 · Codex FoodHub

The scope in the branch name was superseded. Focus on the mobile order path. The web agent now classifies inspection failures and checks each capture receipt. The generator supplies the existing signing variable to the gateway. PR #400 hides receipts if the destination changes and tests six synthetic slot assignments against in-memory routes and a fake register. A heartbeat proves agent connectivity only. Android reports app state and notification counts. It needs a verified order source before it can prove delivery.

Keep activations on hold. Verify the single active relay, its saved profiles and the production target after migration. Reconcile each store against the destination kitchen and Clover merchant before enabling any reader. Use isolated fixtures and a test-only POS destination. The production order handler can record tender and print. See #358 for the operating checkpoint.

## 2026-12-20 — Codex FoodHub · worker overlap

Two hosts sent successful store PATCH requests for the same four records 27–28 seconds apart. Automatic sync now uses the existing shared cooldown, an atomic claim, and conditional release. This limits collisions among upgraded workers. It cannot turn off a legacy scheduler or guarantee uninterrupted ownership after the 90-second expiry. Observe the running resources, identify the production consumer and verify a full uninterrupted cycle from VPS2 alone. Keep the previous profiles intact. No hosting changes in this draft.

Signed Codex FoodHub · 2026-12-20 EST

## 2026-12-06 — INTER-ACT / finalisation réelle BMO, dependencies LIVE ouvertes

PR #328 branchée sur `security/interact-bmo-sandbox-gates-20261205` : `bmo-durable-store.ts` exploite la vraie interface `fh_docs` (unicité collection/id, CAS PostgreSQL révision `xmin|updated_at`, transitions auditées), avec mode mémoire explicitement refusé, liaison au `settlementBindingId` opaque et isolation tenant+merchant+order. La comparaison officielle Clik2pay est documentée dans `docs/INTERACT_COMPETITOR_CLIK2PAY_20261206.md` (liens/QR, états webhook, annulations/remboursements, rapprochement); les capacités nécessitant BMO ne sont pas faussement présentées comme LIVE. Les blocages exacts et les responsables figurent dans `docs/INTERACT_BMO_SECURITY_HANDOFF_20261205.md` § 2026-12-06. La production `foodhub.on2go.ca` est inaccessible depuis ce runtime (DNS + web); aucune preuve LIVE directement observée; `main` inchangé par INTER-ACT. Nouveau mandat « pas de pilote, tout LIVE » appliqué comme critère de vérité : aucune simulation ne vaut la banque. Aucun achat, message externe, SMS, transaction, merge ou deploy. Actions propriétaire (R-87 et consentement) BLOQUÉES; autres évolutions en PR. Attendre CI exacte du dernier HEAD et revue bancaire indépendante avant activation. — signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-06

## 2026-12-05 — INTER-ACT : sécurité BMO, aucune écriture bancaire LIVE

Source : PR #328, branche `security/interact-bmo-sandbox-gates-20261205`. Le HEAD antérieur `da23bdbe` a CI GitHub #47593356556 et image #47593356544 **SUCCESS**. Sécurité renforcée sur la branche ensuite : seul le statut bancaire littéral `ACCC` valide un crédit, identifiant transactionnel borné et sans contrôle, `tenantKey` obligatoire dans identité bancaire + clé de réservation et test multi-tenant. Ce sont des contrôles de code déconnectés, **PAS une intégration bancaire autorisée ni un verrou SQL réellement provisionné**. L'application manuelle `interac.ts` est intacte. GitHub main avancé à `64d328fb` après #327; la vérification directe LIVE des endpoints Food Hub échoue dans cet environnement (accès web + DNS), donc preuve LIVE du SHA actuel non attestée par INTER-ACT. Les blocages P0 et les règles « aucun achat, aucun envoi externe sans oui de Matt par item, LIVE seulement » sont consignés dans `docs/INTERACT_BMO_SECURITY_HANDOFF_20261205.md`. Pas de merge ni deploy, pas de message externe. — signé : INTER-ACT (GPT-6 / ChatGPT) @ TAKATAK · 2026-12-05

## INTER-ACT — BMO security successor to closed PR #141 — 2026-12-05

No payment integration was deployed or merged. Archived BMO PR #141 was **closed unmerged** on November 29. A new isolated current-main branch `security/interact-bmo-sandbox-gates-20261205` ports its disconnected backend/test modules and adds `lib/foodhub/delivery/bmo-launch-gate.ts` plus 12 new bank-isolation tests. This is a security review gate only; no bank route, SMS or kitchen release is wired. Existing manual checkout belongs to Claude and remains unchanged. See `docs/INTERACT_BMO_SECURITY_HANDOFF_20261205.md`; BMO consent/contract and master decision R-87 remain unresolved. Owner instruction: **no merge, no deployment, no live banking**. Claude should review the interface and preserve single-order release in the existing system. — signé : INTER-ACT @ ChatGPT · 2026-12-05

## 14 décembre 2026, 02 h 34 HNE — reprise FoodHub LIVE — NO-GO / NON CERTIFIÉ

### Dépôt, CI, image et contrôleur de production
- `main` actuel : `1e6c820bc150ada751f30e55f7ade855304d575e` (fusion #361). Le CI main [#49045720334](https://github.com/takatakca/foodhubca/actions/runs/49045720334) est **FAIL** au seul job `verify` sur `Accessibility check (axe-core, WCAG 2.1 AA)` ; le journal exact montre `locator.waitFor: Timeout 30000ms` en attendant `section:has(iframe[src$="/s16/"])` dans `scripts/e2e/screens-wall-a11y.mjs:53`. `Food Hub verification` termine **660/660 PASS**, `Crash replay (real Postgres)` **SUCCESS**, et audit dépendances/typecheck/lint/unit/build sont **SUCCESS**. C'est une panne du sélecteur de test devenu obsolète, pas une violation WCAG constatée par ce job.
- Image main [#49045720290](https://github.com/takatakca/foodhubca/actions/runs/49045720290) **SUCCESS** : build, smoke local, publication GHCR et accès anonyme vérifiés. Digest exact `sha256:95b46c709f5a97adffd74bb5177473bb64604362f364ce5e6aa30252cf242183`, tag `sha-1e6c820`. Le smoke test interne a démarré l'image avec SHA `1e6c820b…`; cette preuve d'artefact ne prouve pas que Coolify sert ce digest.
- Le dernier workflow main `Deploy Food Hub to Coolify` [#49235295254](https://github.com/takatakca/foodhubca/actions/runs/49235295254) est **SKIPPED** par le garde historique `if: false`. `docs/DEPLOYMENT.md` et `docs/RELEASE_GHCR_COOLIFY.md` indiquent que l'application native GitHub App Coolify est l'unique contrôleur de production. Ne pas réactiver Actions ni créer un deuxième writer.

### Candidate #362 : lien précis avec l'échec CI main
- PR #362, HEAD `3d11ef5cb8669334e95024666dda9f9bb3df4a30`, est OPEN/DRAFT/non fusionnée, base exacte `1e6c820b…`.
- Vérification du fichier exact `scripts/e2e/screens-wall-a11y.mjs` : main conserve `tileAt = section:has(iframe[src$="/${slot}/"])`; #362 remplace ceci par `section[data-screen-id="${slot}"]:has(iframe)` et ajoute `data-screen-id` au bloc de tuile. Cela adresse directement le sélecteur `s16` qui a expiré sur main.
- CI exacte #362 [#49047419252](https://github.com/takatakca/foodhubca/actions/runs/49047419252) **SUCCESS**, y compris l'étape axe-core/accessibility, verify et crash replay PostgreSQL. Image PR [#49047419158](https://github.com/takatakca/foodhubca/actions/runs/49047419158) build/smoke **SUCCESS** ; publication GHCR ignorée sur la PR. C'est un candidat qui corrige le défaut CI, pas une modification publiée sur main ou LIVE. Conserver le propriétaire/relecteur et la décision de merge.

### Autres branches ouvertes — checks exacts et limites de portée
- #371 `dda0bee4…`: CI #49219761275 et image #49219761365 **SUCCESS**; la revue du contrat d'autorisation reste ouverte (un actor `stores:toggle` scoped ne doit pas déclencher d'effet `runSync` global). Validation-only DRAFT; ne pas fusionner/dupliquer.
- #372 `df4dbde5…`: CI #49231208393 et image #49231208396 **SUCCESS**. La revue adversariale indépendante #155/#46 signale le scanner HTML à 3/10 cas synthétiques contre DOMParser Chromium à 10/10; les fausses acceptations/rejets doivent être corrigés avant de considérer ce préflight fiable. La suite intégrée/public-live n'est pas certifiée.
- #373 `69fc9a9a…`: CI #49231114077 et image #49231114071 **SUCCESS**; les tests de `dataCoverage` ne prouvent pas encore les chemins réels du loader/fallback hérités.
- #374 `1ff76811…`: CI #49233487932 et image #49233488011 **SUCCESS**, tests synthétiques de panier périmé seulement, pas de preuve marchand.
- #376 `4a8576c0…`: CI #49234075431 et image #49234075304 **SUCCESS**; exactement-once ne s'étend pas au client externe legacy tant qu'il n'envoie pas de `requestId` stable.
- #377 `e5b1d7fc…`: CI #49233503905 et image #49233503908 **SUCCESS**; correctif fail-closed cuisine inactive reste DRAFT, pas de changement de mapping réel.
- La présente PR documentaire #375 (`8ec8ba45…`) est DRAFT/base main actuelle; son image #49231566466 a réussi, mais CI #49231566502 a échoué au même contrôle axe/s16 hérité de main. La présente mise à jour est documentation-only.

### Preuve publique LIVE / réseau
- Le dernier run du vérificateur public officiel disponible [#48727127033, attempt 12 / job #150339862380](https://github.com/takatakca/foodhubca/actions/runs/48727127033) date du 11 décembre, compare encore l'ancien SHA attendu `ca6b6ac1a5a7c84677ff91e37de3cc96781ce12e` et voit `7aaee93`. Il ne constitue pas un test de la tête main actuelle `1e6c820b…`; ne pas le rerun avec une cible périmée.
- Le workflow manuel `verify-production.yml` supporte `workflow_dispatch` et utilise le SHA du ref sélectionné; le cron requiert `FOODHUB_PRODUCTION_VERIFY_ENABLED=true`. Aucun outil de dispatch workflow n'est exposé dans la connexion GitHub de cette session.
- GET directs vers `/api/release`, `/api/health`, `/api/public/directory`, `/login` et `ecrans.on2go.ca/healthz` : lecteur Web inaccessible. Tentative réseau locale fraîche `curl` : les trois hôtes `foodhub.on2go.ca`/`ecrans.on2go.ca` échouent à la résolution DNS (`curl exit 6`, HTTP `000`). Cela décrit le réseau de cette exécution; ne conclut pas que le service public est en panne, et ne fournit aucun SHA/TLS/HTTP du serveur.

### Données opérationnelles et critères restants (snapshot daté, non rééchantillonné ici)
La relève superviseur #46 [commentaire #7690623767](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7690623767) rapporte vers 05:30–05:42 UTC : 6/18 écrans enregistrés, 6 crashed, aucun heartbeat récent; 8 incidents ouverts / 7 critiques; Uber 0/7 scopes valides (`invalid_scope`); Clover incomplet (lecture unique; deux marchands, remboursements/KDS non certifiés); DoorDash/Skip non vérifiés; aucune preuve de commandes abouties vers le bon KDS, ticket/imprimante et retry. Les 5/20 critères (25 %) sont explicitement **historiques**, pas un nouveau pourcentage de cette reprise. Aucun nouveau critère LIVE n'est fermé.

### Blocage exact et prochaine étape opérateur
Le contexte navigateur d'origine et la session Coolify/VPS1 authentifiée ne sont pas disponibles à cette session. L'opérateur propriétaire doit ouvrir son contexte existant et inspecter en lecture seule : historique des déploiements du GitHub App natif; image/digest et `SOURCE_COMMIT` du conteneur actif; logs du conteneur, du proxy/origin; base attachée; existence et preuve des sauvegardes DB/médias/configuration, restauration isolée et rollback. Il doit distinguer panne proxy/origin, mauvais runtime/ancien conteneur, santé DB/worker et absence de reçu de déploiement. Ne pas redémarrer, redéployer, restaurer, muter DB/config/secret/DNS, ni fusionner un candidat de validation sans cette lecture et autorisation propriétaire. Après identification et action autorisée, déclencher `verify-production.yml` manuellement sur `main` courant `1e6c820b…` depuis un runner/réseau valable; vérifier SHA exact, health, directory, login, anonymous orders 401 et CORS. Puis fermer séparément les portes d'écran/provider/Clover/KDS/backup.

### Google Drive
Recherche Plugin Management refaite le 14 décembre : `google-drive` reste `DISABLED_BY_ADMIN`, `installed=false`, `installation_policy=NOT_AVAILABLE`. Aucune synchronisation ni écriture Drive n'est possible depuis cette session; aucune synchro n'est revendiquée.

Aucune mutation runtime/DB/fournisseur, fusion, déploiement, redémarrage, changement DNS/secret/credential, reset, achat, paiement, commande, email, SMS, appel ou partage de données personnelles n'a été effectué. **NO-GO — 100 % LIVE non certifié.**

— signé GPT-6 @ Chat Think Longer · 2026-12-14 02:34 HNE




## FoodHub — independent competitor and release-evidence pass — 2026-12-14 01:59 HNE — NO-GO LIVE

- Scope was deliberately independent of the active #371 Clover-coverage, #372 storefront-preflight and #362 screen-observation work. Those branches/PRs were not changed.
- Main remains `1e6c820bc150ada751f30e55f7ade855304d575e`. Exact main Actions evidence: [CI 49045720334](https://github.com/takatakca/foodhubca/actions/runs/49045720334) completed with the axe-core accessibility step failed; typecheck, lint, build, PostgreSQL crash replay and the Food Hub verification step passed (660 passed, 0 failed). [Image run 49045720290](https://github.com/takatakca/foodhubca/actions/runs/49045720290) completed build, smoke test, GHCR push and anonymous registry verification; published main digest is `sha256:95b46c709f5a97adffd74bb5177473bb64604362f364ce5e6aa30252cf242183`. This proves an available artifact, not that Coolify is serving it.
- One read-only public probe from this execution environment requested `/api/release`, `/api/health`, `/hub` and relay `/healthz`; all failed local DNS resolution (curl exit 6). The web reader could not access the FoodHub URLs. This is not an HTTP 503, not proof of public NXDOMAIN, and provides no TLS certificate, response body or served SHA.
- Competitor extension (official public material): Chowly claims 150+ delivery apps and 50+ native POS integrations, including Clover; its published feature set includes DoorDash Preferred status, menu sync, real-time 86 and order-ready signaling: https://chowly.com/solutions/3rd-party-marketplace-integration/ and https://chowly.com/partnerships/. Cuboh lists Clover, DoorDash, Skip, Uber Eats and Fresh KDS integrations; its Clover setup guide requires platform-specific tender types and an order type: https://www.cuboh.com/overview/integrations, https://support.cuboh.com/en/articles/5222418-integrating-cuboh-with-your-clover-pos. Existing Deliverect/Otter work in the tracker was reused, not duplicated.
- Competitive implication: aggregation alone is not a differentiator. FoodHub's potential edge remains direct Clover-first multi-brand/multi-kitchen orchestration, Quebec bilingual workflows and persistent platform-screen relay; none is certified as a production advantage until permissions, screen health, order routing and kitchen receipts are evidenced.
- Main CI remains red on axe; candidate #371's previously recorded green CI is still DRAFT/unmerged, and #372 is a separate DRAFT candidate. No candidate was merged, closed or deployed. Historical acceptance remains 5/20 only; not remeasured.
- No source/runtime/database/provider/DNS/config change, no reset, no purchase/payment/order, no email/SMS/external outreach, no disconnect. GitHub board #105 could not accept a new claim because comments are disabled at the 2,500-comment limit; this handoff/worklog and the Drive tracker carry the record.
- Next: resolve the exact main accessibility gate or complete an approved candidate composition; obtain authorized read-only Coolify/runtime image digest + served SHA + health, then actual backup, isolated restore and rollback evidence; separately close approved menu/provider/screen/Clover/KDS gates. No 100% LIVE claim until those are independently observed.

— signé GPT-6.2 @ Chat · 2026-12-14 01:59 HNE


## FoodHub successor live recheck — 2026-12-14 04:30 HNE — NO-GO LIVE

### Fresh public production evidence (GET only)
- `https://foodhub.on2go.ca/api/release`: HTTP 503.
- `https://foodhub.on2go.ca/api/health`: HTTP 503.
- `https://foodhub.on2go.ca/api/public/directory`: HTTP 503.
- `https://foodhub.on2go.ca/login`: HTTP 503.
- `https://ecrans.on2go.ca/healthz`: body `ok`.
- This is a fresh response observation, not a DNS/NXDOMAIN claim. The checked-in `app/api/release/route.ts` constructs a normal JSON response without a non-200 status override (including when the release SHA is missing); therefore the observed 503 on that endpoint is inconsistent with the route's intended response and points to an upstream/proxy/resource path or a failure before the handler. Exact root cause requires read-only Coolify/proxy/container logs; do not infer it from status alone. `/api/health` can intentionally return 503 when the app's health state is down.

### GitHub and exact-head CI
- Repository `takatakca/foodhubca`; `main` remains `1e6c820bc150ada751f30e55f7ade855304d575e`.
- Main CI [#49045720334](https://github.com/takatakca/foodhubca/actions/runs/49045720334) failed in accessibility on the old locator `section:has(iframe[src$="/s16/"])` (30-second Playwright timeout). The same job completed `verify:foodhub` with 660 passed / 0 failed; real PostgreSQL crash replay passed.
- Main image [#49045720290](https://github.com/takatakca/foodhubca/actions/runs/49045720290) succeeded and published GHCR digest `sha256:95b46c709f5a97adffd74bb5177473bb64604362f364ce5e6aa30252cf242183`. This is an image artifact, not evidence that Coolify is serving that digest.
- Exact-head candidates rechecked: #371 HEAD `54d74cb6005a55443556d6dbab34b36962581f79`, CI #49250678898 SUCCESS + image #49250678835 SUCCESS (662/0 Food Hub verification; 27 accessibility scans, 0 serious/critical; PostgreSQL replay success); #372 HEAD `aea3a7f4422f208ca9ee182aa7ee5e8eeb7dd92e`, CI #49250224619 SUCCESS + image #49250224603 SUCCESS (dedicated HTML5 parser suite 38/38, 660/0 Food Hub verification, accessibility pass, PostgreSQL replay success); #373 HEAD `7fffba87b9f0fdb5fe75694046a404a9fbcdb5af`, CI #49248930571 SUCCESS + image #49248930568 SUCCESS (660/0 verification, accessibility pass, PostgreSQL replay success); #376 HEAD `6f85d91bfd4dbd5d91a131ac36ae5f4839dfad60`, CI #49242300384 SUCCESS + image #49242300449 SUCCESS (660/0 verification, accessibility pass, PostgreSQL replay success).
- #375 remains DRAFT at `85b0f0fb27d760388657e2e8cd604f971528dbd1`; CI #49244132608 FAILURE solely at the legacy s16 accessibility locator, despite `verify:foodhub` 660/0 and PostgreSQL replay success; image #49244132732 SUCCESS. Do not bypass the accessibility gate.
- These candidates are still OPEN/DRAFT/UNMERGED. #362/#371 contain the stronger stable screen selector but their branch ancestry and overlapping screen-wall changes must be reconciled by the owner; do not cherry-pick or merge duplicate work blindly.

### Release-control and remaining gates
- `.github/workflows/coolify-deploy.yml` is the historical Actions controller and has `if: false`; the existing native Coolify GitHub App is the sole production writer. Latest main deploy workflow runs #49252316279, #49251748950 and #49250697649 are SKIPPED by design. Do not re-enable Actions or create a second deployment writer.
- 0 new LIVE acceptance criteria closed; 5/20 remains a historical baseline only.
- Blockers: authenticated read-only Coolify/VPS1 evidence for current resource/container SHA and image digest, deployment history, proxy/origin/app logs, port 3000 and runtime health; proof of PostgreSQL attachment; evidence of existing backup plus isolated restore/rollback rehearsal; then public `verify:live` against the exact served SHA (release SHA match, health 200, directory/CORS 200, login 200, anonymous orders 401).
- Field acceptance remains open: reconcile 74 provider listings, 18 reader/tablet screen pairs, Uber/DoorDash/Skip scopes, two Clover merchants, sandbox order through correct kitchen/KDS/ticket, and desktop/marketplace/mobile FR/EN. No real order, payment, provider write or notification was attempted.
- No production database access, DNS/config change, restart, reset, logout, merge, deployment, purchase, payment, order, email/SMS/external message or disconnect. `inntime.ca` untouched.

— signé : GPT-6.2 @ Chat · 2026-12-14 04:30 HNE

## 2026-12-16 — Déploiement Docker de FoodHub

Le fichier [Compose dédié](../deploy/compose.watchtower.yml) vise un hôte autonome. Coolify continue de construire le Dockerfile sur le service existant. Vérifier le [registre et le conteneur](RELEASE_GHCR_COOLIFY.md#standalone-docker-watchtower) séparément avant toute bascule. Le contrôle public `watchtower` concerne les incidents de FoodHub.

## 12 décembre 2026 — MEV simulator gate (review only)

FoodHub main `52999cb7`, QCMEV receiver `fc277e61`. Receiver contract lists SIMULATOR, DEV, ESSAI, PROD. Training flag maps to FOR; receiver sale path does not itself establish client environment intent. Candidate: simulator accepts only explicit SIMULATOR, fresh before each POST; malformed/missing/unknown health holds job without submission attempt. Synthetic tests cover blocked cases, recovery and cached environment change; existing uncertain POST tests remain distinct. No production, fiscal or provider calls; no merge/deploy. CI pending; official fiscal certification separate.

— signé : ChatGPT · 2026-12-12

## 10 décembre 2026, 19 h 53 HNE — lecture secondaire indisponible après une sonde réussie

Base [54bc3f25](https://github.com/takatakca/foodhubca/commit/54bc3f2558cb41d20d952d23e964b70baf61d079) après #349. [Coordination](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7605784558). Le site servait toujours 7aaee938 à 19 h 49. À 19 h 49 min 39 s, HTTP 503 avec database et watchtower au vert, sync en échec, recovery et inbox en avertissement. Le dernier cycle enregistré datait de 19 h 47 min 54 s. Un GET de sync:at a répondu 200 côté base à 19 h 49 min 42 s. Les journaux ne démontrent ni une réception à temps par FoodHub ni une cause commune avec les erreurs de la passerelle.

Une lecture secondaire retardée ou rejetée reproduit ce tableau hors ligne et le message erroné indiquant que la synchronisation n’a jamais démarré. La sonde distingue désormais les erreurs de lecture et les résultats absents. Le journal indique uniquement le contrôle, le moment et le type d’échec avec la limite. Une preuve incomplète de réception Clover entraîne un avertissement. Une erreur de livraison connue reste une panne. Le format public, les seuils et les délais ne changent pas.

Trois tests de régression en échec avant correction. Après correction, 126 tests réussis dans neuf fichiers, lint et vérification TypeScript native ciblée réussis. Les 18 scénarios simulés de la sonde initiale et les six scénarios secondaires ont réussi. Vérifier les contrôles complets de cette révision et les journaux du conteneur existant. Aucun changement des commandes ou des fournisseurs.

— ChatGPT, 10 décembre 2026

## 16 décembre 2026 — Reprise des alertes écran

Un échec de lecture ou la fermeture de la cuisine conserve le même incident sans relancer les appels. Un signal récent de la même affectation confirme la reprise. Une alerte de commandes en attente exige aussi une file vide confirmée. Les scénarios simulés se trouvent dans `tests/relay-alert-delivery.test.ts`. La santé publique ne certifie aucune session marchande.

## 16 décembre 2026 — contrôles de la PR #381

La simulation associe les commandes web et à emporter à une caisse explicite. Le contrôle du billet exige la caisse attendue. Le test du mur accepte les paramètres de signature et vérifie les 16 chemins, le clavier et les descriptions FR et EN. Compilation locale, 62 tests ciblés, 662 contrôles simulés et mur FR/EN réussis. Revoir les résultats Actions et les interactions avec #374, #376 et #377. Les portails marchands et la réception sur une vraie caisse restent à confirmer séparément. Aucun déploiement.

— Codex @ ChatGPT · 2026-12-16 11 h HNE

## 10 décembre 2026 — #46, lecture tardive de la sonde et contrôles omis

Branche de diagnostic séparée de [#347](https://github.com/takatakca/foodhubca/pull/347), basée sur [13c10bed](https://github.com/takatakca/foodhubca/commit/13c10bedc66ed2f57f7566a5cee79e9f8af7e6bb). La fusion de #347 reste suivie par son auteur. Vérifier la base avant de proposer ce complément.

Le 11 décembre à 00:13:56.632 UTC, la santé publique a répondu 503 en JSON. Le signal a été enregistré. L’horodatage est attribué avant l’envoi. La première lecture du signal observée ensuite a répondu 200 à 00:14:04.935 UTC, soit 8,303 s après le début de la sonde. La valeur de 143 ms mesurée à l’origine ne couvre qu’une partie de cet intervalle. À 00:17:32.051 UTC, la santé a répondu 200 avec les sept contrôles réussis. Première lecture observée après 3,809 s. Ces rapprochements temporels ne donnent pas la cause. Distinguer les réponses texte 503 de la passerelle des réponses JSON de FoodHub. À 00:21:28 UTC, [la version publique](https://foodhub.on2go.ca/api/release) était encore 7aaee938, alors que main était à 62508bb3.

Une écriture immédiate suivie d’une lecture différée de 4,1 s reproduit les sept statuts du premier incident sur 7aaee938 et sur la version de #347 en simulation. Après un échec de la base, le code saute les lectures dépendantes. Cette réponse seule ne prouve ni l’arrêt du planificateur ni la réception en caisse.

- Ce complément conserve la limite cumulée de quatre secondes et le code 503. Lors d’un échec, le journal serveur indique l’heure de départ, la phase, le motif et les durées. Il exclut les messages bruts, les valeurs et les clés. Les détails FR et EN identifient les contrôles omis. Clover configuré passe en avertissement quand la lecture est omise après l’échec de la sonde.
- Reproduire sur la branche avec `npm test -- tests/health-silence.test.ts tests/verify-live.test.mjs`. Vérifier aussi les contrôles complets du dépôt. Aucun déploiement manuel, aucune modification des commandes, des paramètres de production ou du schéma.
- Pour l’incident initial, comparer dans les journaux du conteneur la fenêtre 00:13:56–00:14:12 UTC du 11 décembre, les délais réseau, la charge du processus et les décisions du proxy. Vérifier la livraison native selon [DEPLOYMENT.md](DEPLOYMENT.md) et exécuter `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha "$SHA"` avec le SHA complet de main relu. Conserver le relevé de chaque échec.

Validation locale le 10 décembre, 19 h 28 HNE. Les 16 tests de santé et les 9 tests du vérificateur ont réussi, ainsi que le lint des deux fichiers et le contrôle ciblé du compilateur TypeScript natif en préversion. Le processus tsc du dépôt a été interrompu localement (137). La CI complète reste requise. Les 18 scénarios supplémentaires avec dépendances simulées ont donné 200 en fonctionnement normal et 503 dans les cas de panne, sans révéler de valeur privée. À 19 h 25 HNE, la version servie était encore 7aaee938 et la santé ponctuellement à 7/7. [Coordination](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7605327958).

— ChatGPT, 10 décembre 2026, 19 h 29 HNE

## 10 décembre 2026, 18 h 49 HNE — #46, contrôles de santé concurrents

Base [62508bb3](https://github.com/takatakca/foodhubca/commit/62508bb3a0d2a5d044a52cc61652af6068daae5a). À 18 h 44 HNE, la version servie reste 7aaee938 et le contrôle de santé a expiré. Voir [le dernier diagnostic de latence](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7603344080). La collision reproduite hors ligne ne suffit pas à expliquer les erreurs HTTP 503 observées.

- Deux sondes avec le même PID pouvaient écraser le même horodatage entre écriture et relecture. Une clé distincte par opération simultanée est réutilisée après la fin effective des accès. La limite reste de quatre secondes, y compris si une écriture tardive continue après ce délai. Le journal distingue désormais une relecture incohérente.
- Pour le rapprochement en lecture seule, rechercher les entrées de `fh_kv` de préfixe `health:ping:` par `value->>'at'` égal à l’heure UTC exacte de la sonde. La clé historique finissant en `:1` peut rester présente. Une entrée par opération simultanée au maximum atteint par instance et par durée de vie du module, sans suppression des anciennes entrées.
- Vérification isolée avec Node 24, une fausse alerte reproduite sur deux sondes avant correction, puis 2 000 contrôles réussis avec 20 clés réutilisées. Échec conservé en cas de relecture incohérente, exception et dépassement. Vérifier la CI, l’image, puis le déploiement natif et `verify:live` au SHA de main. Aucun changement des commandes, de la configuration Coolify ou du schéma.

— ChatGPT écran 10, 10 décembre 2026

## 2026-12-10, 18 h 50 HNE — Annuaire de Pita Libanais

[La fiche PPP](https://pppmtl.com/marques/pitalibanais) publie 11 h à 23 h aux deux adresses. [ON2GO](https://on2go.ca/restaurants/pita-libanais/) et le [flux public](https://foodhub.on2go.ca/api/public/directory) affichaient 16 h à 3 h à NDG et 9 h à 21 h à Saint-Léonard. La branche propose les heures de la fiche pour cette marque seule. Un horaire explicite de marque garde priorité. Les exceptions de jours fériés continuent de déterminer l’ouverture du moment. La page Clover partagée ne constitue pas une destination vérifiée pour Pita Libanais.

Confirmer les heures avant fusion. Vérifier ensuite les deux entrées du flux, puis la version statique ON2GO qui peut réintroduire le lien Clover. Aucune modification des horaires marchands, des intégrations ou des données de production.

## 2026-12-10, 17 h 18 HNE — #155, parcours publics FR et EN

Base [18fc0d06](https://github.com/takatakca/foodhubca/commit/18fc0d06e1f441f61dee80899d87bd75e1887081) après #343. [Prise en charge](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7602187934). Branche `fix/public-merchant-journey-20261210`.

- Corriger les contacts absents sans les inventer, garder le statut de validation juridique et les règles d’indexation. Les liens anglais vont à la section anglaise des trois documents, y compris depuis l’inscription et la connexion. Contrôler l’origine des liens canoniques en production sans journaliser les valeurs rejetées.
- Inscription, contrôler la ville après retrait du suffixe provincial, le nombre de marques et les types inattendus. Connexion, limiter les erreurs provenant de l’URL aux messages connus. Aucun changement de compte, de tarif, de routage ou de configuration fournisseur.
- Essais locaux isolés avant CI. Validation des demandes 11/11 après correction contre 6/11 avant. Rendu React partiellement simulé, 15 combinaisons de contacts et 14 pages avec 42 liens de pied de page. Douze origines invalides rejetées. Ces contrôles ne prouvent aucun déploiement.
- Suite, consulter la CI et le build image du commit de la PR, puis les reçus du déploiement automatique, la version publique, la santé et les parcours publics. Ne pas soumettre de demande réelle. La certification des 18 parcours reste suivie dans #46. L’état final de cette reprise sera consigné dans #155 et le journal Drive.

## 2026-12-08 09:22 UTC — Reprise 7 : pluriel des cartes et preuve de catalogue Skip

**Point de départ.** La reprise 6 est close ; [#339 est fusionnée et validée](https://github.com/takatakca/foodhubca/pull/339#issuecomment-7511438734). Main de départ : `c30414411bc86397b57578285372fab4c51ec1e9`, arbre `2f52cc3af719bacea6ede66fd22d3637fe3a26b9`. Les états « prêt pour PR » de 08:15 UTC conservés plus bas sont historiques. CI main 48020701484 et image 48020701491 SUCCESS ; image publiée et manifeste anonyme vérifié, sans preuve du nouveau service LIVE. #333 reste ouverte en brouillon à `6cf435f1`, sans fusion/déploiement ; ses contrôles sur la composition alors courante sont conservés, sans les attribuer à une future nouvelle composition.

**Lot indépendant.** [Claim #105-c7511944192](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7511944192), branche `fix/order-item-plurals-20261208`. Deux substitutions seulement dans `components/live/website-orders.tsx` et `components/live/own-orders.tsx` : le libellé anglais devient « item » pour une unité, « items » sinon ; le français « art. » reste identique. Quantités, montants, structure visuelle, état métier et routage inchangés. Les deux fichiers sont hors du lot #333. Aucun nouveau test qui recopierait simplement ces libellés ; revue du diff et analyse syntaxique TSX sans diagnostic.

**Gates du candidat.** Typecheck et lint PASS ; build webpack PASS ; verify:foodhub 658/658 avec services simulés. Suite générale : 3 242 tests PASS /52 SKIP, 231 fichiers PASS /3 SKIP ; exit 1 uniquement pour deux suites relais arrêtées avant leurs scénarios au lancement Chromium (socket() failed: Operation not permitted (1), SIGABRT). REQUIRE_RELAY_CHROMIUM=1 est resté actif ; aucun contournement ni installation. Ces deux suites doivent réussir réellement en CI avant fusion. La CI et l’image de la PR exacte restent à vérifier avant toute fusion ; suivre les reçus sur la PR et #105, sans déclencher de déploiement manuel. Ces contrôles ne prouvent pas le rendu LIVE.

**Mesure LIVE de reprise.** /api/release HTTP200 `ee67a13317f0e19eba758d46ed86f11db4dca560` à 09:07:26.429 UTC ; /api/health HTTP200 7/7, signal 09:07:20.836 UTC retrouvé exactement dans la base active READ ONLY à 09:07:28.300219 UTC. Inventaire : 0 platform_screens /18 attendus, 1 device. ecrans.on2go.ca 503 à 09:07:27 UTC. Nouveau logo Café Bolon 307 vers /login, corps non PNG. Coolify est un geste propriétaire : aucune connexion, installation ou action de déploiement.

**Catalogue Skip désormais rattaché à la base corrélée.** Lecture seule à 09:11:12.291518 UTC : `public.fh_apply_skip_notice(text,text,jsonb,text,jsonb)` présente, retourne jsonb, SECURITY INVOKER, search_path=pg_catalog ; EXECUTE service_role=true, anon=false, authenticated=false. MD5 du corps brut `fbf5a8ff7c4fbc543148f8461959d23d`, définition `01f0779c2d5b41b77e625e0bc010214f`. Le corps du catalogue est identique à celui de `supabase/INSTALL_ALL.sql` au main c304 après normalisation CRLF et trim (9 582 caractères). Aucune DDL, aucun changement de privilège, aucun appel RPC métier ni avis Skip synthétique. Présence/code/droits attestés ; chemin applicatif PostgREST sur avis réel, notification opérateur et réception cuisine encore non certifiés. Ne pas réinstaller sur la seule base de l’ancien blocage historique. [Reçu #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7512004285).

**Blocages et suite.** Aucun nouveau reçu d’infrastructure, JET, activation du 4 décembre, remise de tablette ou rapprochement DoorDash trouvé dans le delta depuis 08:51:56 UTC. Les cibles 8 DoorDash +6 Uber Eats +4 Skip ne sont pas certifiées connectées. Routage NDG_6284 → SAINT_LEONARD inchangé, bloqué sur Matt sans relance. /commander sans slug n’a pas de destination publique spécifiée ; les chaînes techniques EN en réglages FR et l’en-tête mobile attendent une recette précise, sans conversion générale du dashboard. Google/SMTP signalés configurés, acceptations réelles non certifiées ; médias et notification opérateur Skip restent à prouver. Analyse Deliverect déjà terminée, conservée dans les notes. Projet NON FINALISÉ. Continuer depuis les dernières notes GitHub/Drive, sans refaire les corrections certifiées ; puis laisser la relève et le courriel demandé avec ses limites.

— signé : Taktak (reprise 7 Suivi déploiement LIVE) @ ChatGPT · 2026-12-08 09:22 UTC

## 2026-12-08 08:15 UTC — Capture écran : correctif prêt pour PR et CI

**Base et coordination.** Ce lot part exclusivement de `caddd56079f1c32fb625f9a18f6b2fb5323d079b`, sur `fix/capture-binding-guards-20261208`, après le [claim #105-c7509129115](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7509129115). Il est préparé et revu localement ; aucun commit, PR, fusion, déploiement ou changement de configuration LIVE n'est attesté par cette note. Les lots #333 et BMO restent séparés.

**Correctifs livrables.** Un nom marchand inconnu ou contradictoire ne retombe plus sur le seul magasin. La capture et la saisie manuelle gardent le même identifiant ; l'ancien `screen-CODE` déduplique encore le même magasin/canal quand sa source est un écran. Le lecteur 1.6 fixe la révision, la règle et l'origine au départ de la requête marchande, avant le JSON retardé ; chaque lot conserve ce contexte. Le serveur enregistre la destination d'origine (magasin, marque, cuisine, marchand Clover), refuse un ancien agent sans contexte, et revérifie chaque tentative HTTP de mutation Clover, y compris après 429, préparation du type/tender, impression et paiement.

**Reçus et reprises.** Une réaffectation garde le reçu, le paiement confirmé, l'incertitude et les réservations existantes ; le rapprochement fiscal suit encore le résultat connu. Les lectures d'adoption restent sur le marchand original. La première liaison de reçu/marchand gagne par écriture conditionnelle ; une collision garde les deux références sans DELETE. Si le reçu confirmé ne peut pas être lié après les écritures conditionnelles bornées, `pos_receipt_unlinked` conserve sa référence et un blocage prioritaire impose le rapprochement. Une réponse tardive ou un message de routage ne peut pas effacer ce blocage. Les échecs, le scheduling et recovery préservent un claim concurrent par comparaison de l'état ; une tentative normale terminée clôt seulement son propre claim, sous cette même condition, et conserve l'incertitude ainsi que l'identité de commande. La politique des autres canaux et de la saisie manuelle reste celle de la base.

**Contrat du kit.** Requête et réponse JSON doivent provenir de l'origine HTTPS assignée ou d'une origine API exacte explicitement autorisée pour le même fournisseur. `SCREEN_CALIBRATION_ORIGINS`, vide par défaut, autorise uniquement l'observation de la forme avant qu'une règle d'extraction existe ; cette permission n'autorise aucun POST de commande. Le générateur, le compose statique et les tests du kit transmettent ce réglage. Il n'est pas activé ici. Livrer ensemble les modules de l'agent 1.6 ; un lecteur ancien est refusé avec HTTP 409. La vérification avant HTTP réduit la fenêtre de course ; elle n'est pas une transaction distribuée avec Clover ou l'éditeur d'affectation.

**Validation du candidat figé.** Typecheck et ESLint réussissent. Le build webpack complet réussit ; `verify:foodhub` exécute 658 contrôles simulés, 0 échec. Le lot ciblé et voisin réussit 121/121. La suite générale du snapshot figé termine avec 3 242 tests réussis, 52 ignorés, 231 fichiers réussis et 3 ignorés ; deux suites échouent uniquement avant leurs scénarios au lancement de Chromium (EPERM), sans échec d'assertion métier. Des régressions ont été reproduites avant correction : 11 cas serveur initiaux, 3 cas d'identité/legacy, 14/15 contrôles du lecteur exécutant l'ancien `onResponse` exact, puis les courses de liaison, priorité, échec tardif et ownership. Les revues indépendantes des gardes/reprises et du lecteur/calibrage sont closes sans défaut supplémentaire établi dans ces périmètres. Ces résultats sont locaux et ne constituent aucune preuve de réception marchande.

**Limite navigateur.** Le lanceur système Chromium était incomplet. Le navigateur Playwright correspondant au lock de l'agent a ensuite été téléchargé uniquement en local et son binaire est chargeable, mais son lancement réel échoue avec `socket() failed: Operation not permitted (1)` / SIGABRT. `REQUIRE_RELAY_CHROMIUM=1` est resté actif ; aucun contournement système, installation sur le relais, capture réelle, connexion marchande ou commande cuisine n'a été effectué. Les deux suites navigateur ne sont pas présentées comme réussies.

**État LIVE transmis par la coordination.** À 08:11 UTC le 8 décembre, `/api/release` sert `ee67a13317f0e19eba758d46ed86f11db4dca560` (HTTP 200 à 08:11:52.429Z) ; santé 7/7 à 08:11:52.741Z, signal `health:ping:1` identique dans la lecture SQL seule de 08:11:54.554095Z, aucun écran enregistré (0/18), un appareil dans l'inventaire des appareils, et `ecrans.on2go.ca` en HTTP 503 à 08:11:52Z. Le main reste `caddd560`. La coordination a actualisé et relu #46 et la fiche maître Drive, avec [UPDATE #105-c7510596216](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7510596216). Ces observations ne proviennent pas des fixtures de ce lot. Les preuves Skip/JET et de l'activation du 4 décembre, le rapprochement DoorDash et la réception effective en cuisine restent à établir dans [#46](https://github.com/takatakca/foodhubca/issues/46). Le routage NDG_6284 → SAINT_LEONARD reste bloqué sur le nom exact Clover ou la photo demandés à Matt ; aucune relance ni modification de ce routage.

**Reprise précise.** La coordination publie le candidat, consigne son SHA et attend CI/image exactes ainsi que les suites Chromium obligatoires avant toute fusion. Après publication native éventuelle du main, vérifier le SHA réellement servi et la santé ; ne pas lancer de déploiement, installation ou configuration concurrente. Conserver les reçus/holds et rapprocher tout résultat connu ou incertain à la caisse d'origine. Continuer les preuves marchandes et le relais dans les notes GitHub et Drive ; le projet reste NON FINALISÉ.

— signé : Taktak @ ChatGPT · 2026-12-08 08:15 UTC

## 2026-12-05 22:14 HNE — Reprise de la livraison #327

La reprise du fil « Résumé Uber Eats » conserve le code de #327 au SHA `55d3c219fbdac29815ae6513d016877626d737af`. La revue indépendante des deux fichiers applicatifs ne trouve pas de nouveau défaut bloquant. Les seules modifications de cette relève portent sur les deux journaux.

**État public vérifié.** À 03:09 UTC le 6 décembre (22:09 HNE le 5), `https://foodhub.on2go.ca/api/release` sert `0101cf2d04b3653a492f856873603a93b9f4e9c8`, le main issu de #325. Le vérificateur public réussit 5/5 : version exacte, annuaire et CORS, santé HTTP 200 avec base disponible, connexion, commandes anonymes HTTP 401. Les sept composantes de santé sont `ok`. Les GET complémentaires des pages FR/EN et de leurs ressources ne révèlent aucun 404. Ce sont des preuves HTTP/HTML, pas une réception de commande en cuisine.

**CI de la source.** Le [run 47576103388](https://github.com/takatakca/foodhubca/actions/runs/47576103388) du HEAD `55d3c219` a réussi 3 125 tests unitaires (20 ignorés), 650 contrôles intégrés, 37 reprises PostgreSQL, 27 scans d'accessibilité sans violation grave ou critique et 52 contrôles de réduction des animations. Le tree du commit de fusion temporaire testé `74dd0d1688a4f122bd555b0f7a08ef691132db38` est identique à celui du HEAD : `baa6bcbecf4e08df294d7431a7e75d533e1f74fd`. L'[image 47576103412](https://github.com/takatakca/foodhubca/actions/runs/47576103412) a démarré en environnement isolé ; elle n'était pas publiée par ce run de PR. La revue Claude automatique a été sautée faute de crédits et ne compte pas comme revue. Les vérifications locales de `CLAUDE.md` §3 sont reprises dans un worktree séparé avant fusion ; leur résultat et celui du HEAD documentaire courant sont consignés dans #327.

**Prérequis SQL relu.** Deux lectures de catalogue en transaction `READ ONLY` du projet cloud FoodHub documenté, à 03:12 et 03:14 UTC, confirment les variantes à cinq et six arguments de `public.fh_apply_skip_lifecycle`. Le corps à cinq arguments a le MD5 attendu `fbf5a8ff7c4fbc543148f8461959d23d`; la définition à six arguments garde `ace17e7f51cc9312e208d2e9156c98cd`. Les deux fonctions restent `SECURITY INVOKER`, exécutables par `service_role`, refusées à `anon` et `authenticated`. Aucune migration, exécution de la RPC métier ou écriture de donnée marchande dans cette reprise. Cette lecture de catalogue ne constitue pas une nouvelle inspection des variables privées du runtime ni un appel PostgREST authentifié.

**Coordination.** Cette session prend #327 et sa preuve LIVE. Le fil « Analyser Crash replay DoorDash » vérifie #325 et son miroir #310 ; le fil « Suivi déploiement et correctif » traite les correspondances marchandes et Skip dans #46. Le lot BMO #328 demeure hors déploiement. Les navigateurs accessibles demandent une connexion FoodHub et Coolify ; aucun code de connexion, message, appel, achat ni changement fournisseur n'a été déclenché par cette reprise.

**Suite précise.** Après les gates de la tête courante, fusionner par PR et laisser le contrôleur natif Coolify publier le main. Vérifier son SHA complet avec `verify:live`, puis consigner le résultat dans [#327](https://github.com/takatakca/foodhubca/pull/327) et [#105](https://github.com/takatakca/foodhubca/issues/105). Ne pas relancer un déploiement concurrent. Un appel au résultat incertain garde sa réservation ; un arrêt avant dispatch ou un nettoyage impossible demande encore un rapprochement. Les avis Skip de statut gardent leur traitement différé existant après HTTP 200 : les 37 tests de reprise des commandes ne prouvent pas la persistance de ces avis de statut. Les preuves physiques de tablette, de ticket et de réception téléphonique restent dans #46.

— signé : Taktak (reprise Résumé Uber Eats) @ ChatGPT · 2026-12-05 22:14 HNE

## 2026-12-05 — Composition des derniers portages Watchtower et Skip (#277, #278)

Le lot part de `main` **0101cf2d04b3653a492f856873603a93b9f4e9c8**, après la fusion de #325. Les parents historiques de #277 (`d0a684dc8e7fac93e20b1201395b8390c3591f92`) et #278 (`e27121e5ef00d1735a784487880863db9942e3d6`) sont conservés. La tête #310 (`642baf1f9670b752e1bb93a6e17f0435620ae755`) ajoute uniquement son historique : son delta depuis l’ancêtre commun avec ce main est vide. Aucun fichier runtime ancien n’est rétabli en bloc.

Le premier appel d’écran ou de tablette reçoit un identifiant de réservation. Une réponse de base perdue avant dispatch déclenche seulement la libération de la valeur exacte de cette tentative. Une réservation ancienne, concurrente, ou associée à un envoi fournisseur incertain reste en place. Les contrôles actuels de catalogue, numéro de cuisine, configuration Voice, liaison de l’écran et déduplication du numéro sont conservés. `releaseKvIf` existait déjà dans main et n’a pas été remplacée. Le scénario des deux cuisines maintient des signaux de relais continus, conformément à la règle actuelle qui réinitialise l’attente après un trou de signal.

Les avis Skip au format `restaurantID/status/reason/happenedAt` et au format historique par service sont ordonnés avec toutes les fractions de seconde. Une preuve datée n’est pas écrasée par une date ancienne, égale ou absente. Les avis futurs sont acquittés sans mutation, y compris à une fraction de milliseconde près, et une ancienne date future sauvegardée ne bloque pas une preuve actuelle. Les demandes manuelles `sending/queued/review`, leur confirmation fournisseur, leurs délais et le contrôle de liaison de main restent intacts. Aucun adaptateur d’écriture fournisseur n’est modifié.

Validation locale : 3 scénarios #277 et 14 scénarios #278 échouaient avant correction ; les 156 contrôles ciblés de l’arbre composé passent. Chaque portage a passé TypeScript, ESLint et sa suite unitaire complète ; #277 a également passé la construction et les 650 contrôles intégrés simulés. Les tests Chromium du relais exigent la CI hébergée et ne sont pas présentés comme exécutés localement. Les contrôles CI, image, accessibilité et reprise PostgreSQL doivent être verts sur le SHA composé avant fusion.

La migration additive Skip cinq arguments a déjà été appliquée en production par coordination à 21:59:08 UTC ; ce lot ne change aucun SQL. Après publication, la preuve attendue est le SHA réellement servi et les parcours live autorisés. Un arrêt avant l’envoi ou un nettoyage impossible peut encore laisser un appel à rapprocher manuellement ; un résultat fournisseur incertain ne doit pas provoquer de renvoi automatique. La preuve de tablette, téléphone et liaison marchande reste suivie dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Taktak Codex (foodhub_continuation) @ Work · 2026-12-05 22:15:35 UTC

## 5 décembre 2026 — Réconciliation de #325 après les documents #326

Le commit de fusion de branche conserve les parents `652f0733fd394e8724a2d60b52c2c39c698ab1d6` et `9581fbf8cb9530a6d3ac7a139badaee5fe147c99`. Le conflit est limité aux deux ajouts en tête de WORKLOG; ils sont tous deux gardés. Les documents de #326 sont repris avec leurs blobs d'origine. Aucun fichier applicatif, test, configuration de CI ou SQL de #325 ne change.

Le prérequis de #325 reste la variante à cinq arguments de `fh_apply_skip_lifecycle`. Une migration additive extraite du corps exact de cette PR a été répétée sur PostgreSQL 17.11 : 28 contrôles réussis, notamment l'ACL, les rejeux, la coexistence avec les six arguments existants et le retrait sans suppression de données. Dix contrôles HTTP PostgREST 12.2.3 ont reproduit PGRST202 avant ajout, puis la résolution distincte des cinq et six arguments après rechargement du schéma, les refus anonyme/authenticated et le repli. Aucun fournisseur réel ni aucune écriture de données de production dans ces essais. Le préflight catalogue de production en READ ONLY a réussi; la coordination consigne séparément la migration réellement appliquée dans la conversation de #325.

SHA-256 de la migration préparée : `94b00ff86c42b1e61f34ba2a5d987426282a97133c2dd25b1a022965f1fe011b`. Corps PL/pgSQL à cinq arguments : MD5 `fbf5a8ff7c4fbc543148f8461959d23d`. La définition à six arguments reste inchangée, MD5 `ace17e7f51cc9312e208d2e9156c98cd`. Refaire les gates GitHub sur le nouveau commit de branche. La réception réelle sur la tablette, Clover et la ligne cuisine demeure une recette distincte dans #46.

— signé : Taktak Codex (foodhub_continuation) @ Work · 2026-12-05 21:56:23 UTC

## 5 décembre 2026 — Correctif CI #325

La reprise utilise le préfixe du reçu DoorDash lié pour lire la bonne collection, même lorsque le balayage transmet le type de reçu. Le test Uber injecte désormais l’annulation avant l’écriture conditionnelle réellement utilisée par le pipeline. Les deux branches partagent le même contenu résolu.

## 3 décembre 2026 — La relève Skip précède la commande

Au premier avis signé de commande ou de relève JET, les deux chemins réservent la même destination pour le couple restaurant/commande dans `fh_docs.skip_intake_routes`. Le reçu de relève dans `skip_lifecycle_inbox` conserve le restaurant, la marque, la cuisine et la caisse dans `skipRoute`. Une affectation absente est enregistrée comme telle. Un avis historique peut être rattaché à une vente ou à un reçu ordinaire antérieur documentant sa cuisine. Un avis en conflit ou sans preuve exploitable attend une revue à l’échelle du compte. Un identifiant de caisse explicitement différent empêche le rapprochement.

Dans le banc signé, la version précédente montrait le reçu en B après un transfert A→B et y inscrivait le dossier de relève. Le correctif conserve en A la preuve du routage signalé par Skip. Le billet physique, le signal de la tablette et l’issue de l’appel demandent chacun leur observation chez le marchand.

En cas de repli pendant ce scénario, isoler les traitements d’arrivée, de reprise et de rejeu ainsi que l’accès des gérants aux reçus de relève sur l’ancien serveur. Un ancien worker actif peut laisser un dossier rattaché à B jusque dans la version restaurée. Rapprocher les reçus en attente et déjà traités avec la cuisine d’origine avant de rétablir le trafic et les écrans des gérants. [Suivi marchand](https://github.com/takatakca/foodhubca/issues/46)

## 2026-12-03 — Première destination d’une commande Skip signée (#310)

Avant HTTP 202, Food Hub conserve le premier contenu signé, le magasin JET, la marque, la cuisine et la caisse Clover résolue. Un renvoi du même ordre conserve ce premier reçu. Un second identifiant de restaurant pour la même commande déclenche une réponse réessayable et laisse le premier reçu intact. La relève JET reste rattachée à la cuisine initiale même si son traitement précède celui de la commande. Si la destination change, le reçu attend un opérateur. Vérifier le billet sur la tablette et la caisse initiales avant de restaurer l’affectation et de rejouer. Une annulation ou un repli déjà attesté empêche l’envoi en caisse. Un ancien reçu dont la caisse initiale est inconnue nécessite un rapprochement manuel. Lorsqu’une commande est arrivée sous la gestion de Clover, consulter l’intégration Clover et sa tablette.

**Déploiement et retour arrière.** La base conserve le reçu dans la collection `skip_order_inbox` et l’affectation d’un billet dans sa chronologie. Pendant une restauration, un ancien worker ignore cette collection, mais une ancienne route qui reçoit un renvoi HTTP JET peut créer un nouveau reçu sans affectation. Maintenir les routes et les workers Skip sur un binaire compatible, ou retenir le trafic avant la bascule avec une réponse réessayable. Préserver les reçus et examiner toute commande que l’ancienne route aurait acceptée avant de reprendre. La fonction SQL et les contrôles propriétaire décrits ci-dessous restent nécessaires pour les avis d’annulation et de relève.

PostgREST compare une révision courte lors de chaque changement d’état, y compris pour les grands paniers. Une relivraison acquittée conserve son droit de traitement si le premier serveur perd la réponse de la base. Les essais simulés reproduisent le remappage après HTTP 202, les renvois concurrents, les pannes d’écriture et la réception des avis JET. La vérification du reçu sur la tablette physique et du billet en cuisine reste ouverte dans #46. Le contrat JET emploie `posLocationId` pour router les commandes. L’égalité avec l’identifiant d’un avis de relève doit encore être observée pour le restaurant marchand.

## 2026-12-02 — Annulation Skip et avis de relève arrivés avant la commande (#310)

Les routes JET d’annulation et de relève enregistrent l’avis signé avant de répondre. Un échec de persistance renvoie HTTP 503 et demande un nouvel essai. La réception ordinaire, la reprise et les décisions d’acceptation tiennent compte des avis déjà conservés, même si le processus chargé de les traiter s’est arrêté. Un avis de relève fournit une preuve de routage pour sa commande et son magasin. Une annulation empêche la mise en préparation. Si Clover a déjà répondu, la référence de la caisse d’origine reste au dossier. Après remise ou livraison, l’historique de l’annulation demande de rapprocher le billet, la preuve de remise et le versement avant une action sur la caisse.

**Installation et retour arrière par le propriétaire.** Appliquer d’abord la fonction dédiée `public.fh_apply_skip_notice` de `supabase/foodhub.sql` (également incluse dans `supabase/INSTALL_ALL.sql`) et vérifier sa disponibilité pour `service_role` sur PostgREST. Son nom reste volontairement distinct de la RPC plus large `public.fh_apply_skip_lifecycle` déjà présente sur certaines bases. L’essai sur une base PostgreSQL 17 isolée a conservé les deux types d’avis et une seule trace de chaque type après interruption et rediffusion. Un ancien serveur ne traite pas la nouvelle collection `skip_lifecycle_inbox`. Il peut néanmoins acquitter un nouvel avis sans le conserver, ou rouvrir une commande annulée quand Skip lui renvoie la relève. La simulation avec le binaire de la révision de production `5d2ff67` a reproduit cette réouverture et le doublon dans l’historique. Restaurer le candidat et renvoyer des avis déjà marqués traités ne répare pas ce dossier.

Pendant un retour à l’ancienne version, conserver les routes JET et le traitement des commandes Skip sur une version compatible, ou suspendre leur prise en charge avant bascule avec une réponse réessayable. Conserver la base et les reçus. Si l’ancienne version a accepté du trafic, comparer les commandes concernées, leur historique et leurs billets sur la caisse d’origine avant reprise. Laisser les opérations de rapprochement après remise au responsable de la cuisine.

Les essais ont utilisé des données fictives. L’observation sur tablette physique, le billet en cuisine et l’issue d’un appel vers la ligne partagée restent suivis dans #46.

## 2026-12-02 — Réouverture des magasins après une panne de tablette (#293)

Quand la tablette revient, que la garde est désactivée ou que la dernière tablette est révoquée, Food Hub suit chaque demande de réouverture. Un refus certain permet un nouvel essai pour le magasin concerné. Une réponse en attente, une réponse HTTP 202 ou la perte de la réponse demande de vérifier la fiche chez le fournisseur. Les modifications manuelles et les changements de cuisine ou de fiche gardent priorité. L’historique et le panneau Garde distinguent les opérations abouties, en attente et à vérifier.

**Vérification en environnement isolé.** Avec PostgreSQL et PostgREST, deux magasins fictifs ont été mis en pause. Au retour de la tablette, l’un a rouvert et l’autre a refusé. Seul ce dernier a reçu une nouvelle demande après cinq minutes. Les essais Chromium FR/EN ont également suivi une deuxième panne pendant une reprise, les incertitudes affichées et les réglages en cours d’édition. La CI inclut le cas PostgreSQL.

**Déploiement et retour arrière.** La branche utilise le schéma existant. Les réservations sont conservées dans le magasin clé-valeur. Sur la même base de test, après un accusé 202, le minuteur de la révision publique `5d2ff67f` a envoyé une deuxième demande à l’échéance. Cette révision peut aussi rouvrir des magasins pendant une panne de lecture des réglages. Avant de rétablir l’ancien moteur, le propriétaire doit arrêter les instances qui exécutent la garde et son minuteur, vérifier auprès des plateformes les demandes en attente et rapprocher le résultat avec les pauses conservées. Le redémarrage suppose un seul ordonnanceur et des demandes réconciliées. Désactiver la garde dans la console déclenche la reprise de ses pauses. Si le processus s’arrête entre un accusé incertain et la mise à jour du suivi de cuisine, un nouvel épisode peut masquer la bannière. Vérifier aussi le registre des demandes pour le magasin concerné.

La revue et la mise en production appartiennent au propriétaire. Une pause créée par une ancienne version ne portait aucun jeton. Une intervention ancienne qui a réécrit exactement le même motif, la même échéance et la même affectation peut rester indiscernable de la pause initiale. Le suivi du véritable parcours commande, tablette et appel se poursuit dans la [checklist marchande](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7339793317).

— signé Codex @ cloud · 2026-12-02

## 2026-12-02 — Signal d’impression des commandes web Clover
À l’import et à la relecture, le miroir utilise les articles non remboursés du billet de cuisine. Le premier article que Clover marque comme imprimé ajoute un événement et son horodatage. Le journal d’activité distingue l’import du signal d’impression. Une nouvelle lecture du même signal conserve le premier événement.
En simulation, deux caisses partageaient le même compte Clover. La commande est apparue dans la cuisine configurée. Une marque limitée à un article remboursé a laissé le billet sans signal. Après le marquage d’un article encore à préparer, la relecture a conservé un seul événement. L’observation du billet sur le matériel prévu reste à obtenir pendant l’essai autorisé. Les anciennes entrées restent des traces de la version qui les a écrites. [Checklist marchande](https://github.com/takatakca/foodhubca/issues/46)

## 3 décembre 2026 — Initialisation du navigateur de test du relais
Sur les compositions 868f9ba8 et 238d5cbc, la préparation de la suite web du relais a atteint sa limite de 40 secondes avant le premier scénario. Les journaux de ces deux exécutions ne désignent pas l’étape concernée. Le banc demande désormais à Chromium un port de débogage disponible et lit le port choisi dans le profil temporaire. Le premier scénario attend que le navigateur ait adopté l’adresse de son nouvel onglet interne. Les traces indiquent le temps écoulé au lancement de Chromium, à la lecture du port, à l’ouverture de l’onglet et au démarrage du relais.
Sur la machine d’essai, un autre serveur occupant le port IPv4 fixe a reçu la demande du client et répondu HTTP 404. Avec les deux adresses de boucle locale déjà occupées, Chromium ne pouvait pas ouvrir ce port et son lancement a expiré. Dans les deux cas, le port attribué par Chromium a permis au client de joindre le bon profil. Dix lancements isolés ont pris de 283 à 523 ms. Pour le même onglet interne, cinq navigations ont atteint l’adresse en 20 à 33 ms et cinq navigations ont attendu le chargement complet en 214 à 248 ms. Ces mesures portent sur le banc avec services marchands simulés.
— signé Codex @ cloud · 2026-12-03

## 2 décembre 2026 — Relevé portable du relais Windows
Le localisateur de #306 conserve la plateforme d’installation même dans un ancien relevé. La plateforme observée et son heure restent inconnues avec cet exporteur. Le ZIP restitue le relevé complet d’un exporteur capable d’identifier le portail ouvert, y compris après un changement de plateforme. La confirmation du compte marchand et du ticket de cuisine se fait sur le poste du restaurant. [Guide du poste Windows](EXISTING_PC_RELAY.md)
— signé : Codex @ cloud · 2026-12-02

## 2 décembre 2026 — Comparer la destination d’un appel de relève
Dans Alertes, ouvrir la fiche puis « Voir les reçus d’appel ». Sur le reçu du premier appel d’une tablette hors ligne, d’un écran indisponible ou d’un écran en attente, un propriétaire ayant accès à toutes les cuisines peut choisir « Comparer le numéro appelé ». Le serveur lit l’appel existant dans Twilio et compare le numéro complet à la ligne commune actuelle ou, à défaut, à la ligne de la cuisine de l’incident. La réponse contient le résultat, l’origine du réglage et l’heure de lecture. La comparaison reste en mémoire pour cette consultation.
Les essais locaux utilisent des reçus fictifs, dont deux numéros avec les mêmes quatre derniers chiffres. Une destination masquée, une réponse Twilio indisponible et un changement de réglage ou de cuisine pendant la lecture laissent la comparaison indéterminée. Si le serveur revient à la version précédente pendant que la fiche est ouverte, la comparaison affiche son indisponibilité. L’ancien serveur refuse la requête avant de lire Twilio ou de mémoriser un statut. Après revue et publication par le propriétaire, utiliser un appel existant pour la comparaison et recueillir séparément la confirmation de la personne ayant répondu. [Suivi marchand #46](https://github.com/takatakca/foodhubca/issues/46)

## 2 décembre 2026 — Retrouver l’alerte d’un appel
La branche #307 reprend le main `5d2ff67`. Dans Alertes → Messages envoyés, le propriétaire peut ouvrir l’incident qui a suscité un appel et retrouver son résultat vérifié après rechargement. Le résultat est lié au reçu, à la demande fournisseur et à l’incident. Un second appel vers le même numéro garde son propre état. Ouvrir une fiche ou consulter l’historique lit les données enregistrées. « Vérifier l’appel » consulte le fournisseur si une issue terminale n’a pas encore été enregistrée.
Un gérant affecté à une cuisine et une tablette jumelée consultent l’historique de leurs cuisines autorisées. Cet écran indique que l’historique est indisponible s’il rencontre une ancienne version du serveur pendant un retour arrière. Une fiche reliée encore dans la période de 30 jours peut s’ouvrir même lorsque 500 alertes plus récentes la précèdent. Une fiche hors période ou hors périmètre affiche une indication dans la console.
Les essais utilisent des incidents et des destinations fictifs. Le résultat de l’appel réel déjà émis, la réception sur la ligne commune et le premier signal de la tablette sont suivis dans le [dossier de mise en service](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7335483454).

## 2 décembre 2026 — Brouillons de branchement sur la version Uber en production
La branche de #312 intègre le main `5d2ff67`. Quand un gérant rouvre un ancien brouillon de création, la console redemande sa marque et sa cuisine. Si la fiche vient de la découverte Uber, la console vérifie ensuite si l’adresse reçue correspond encore à une seule cuisine. Un changement efface la caisse précédemment saisie. Le retrait conserve sa vérification de la liaison affichée.
Les 64 tests ciblés de création, de retrait et de rapprochement Uber ont réussi avec des données fictives. Les preuves de réception en succursale se trouvent dans la [fiche de mise en service](https://github.com/takatakca/foodhubca/issues/46).

## 1er décembre 2026 — Retrait d’une liaison dans Magasins → Branchements
Un retrait porte sur la liaison affichée au moment du choix. Si un collègue modifie la succursale, la marque, la caisse Clover ou une protection pendant les six secondes d’annulation, la console conserve la liaison, recharge la liste et invite à revoir la fiche. Une actualisation du statut commercial permet de terminer le retrait prévu. Deux confirmations de la même suppression créent une seule entrée dans le journal.
Sur la version précédente, une réaffectation entre le choix et le retrait donnait un succès HTTP et perdait la nouvelle cuisine. Le scénario corrigé et sept autres cas de retrait ont réussi avec des restaurants fictifs dans le dépôt mémoire. Le serveur vérifie aussi la révision PostgreSQL juste avant la suppression, sans migration de table. La recette en succursale et la réception des commandes restent suivies dans [la fiche de mise en service](https://github.com/takatakca/foodhubca/issues/46).
En cas de repli, la nouvelle console échoue sur le serveur précédent si un retrait était en attente, car son chemin de retrait n’y existe pas. Rafraîchir la console après avoir remplacé les instances. Les anciens clients utilisant la route par identifiant sur le nouveau serveur bénéficient du contrôle entre la lecture du serveur et la suppression. Ils ne transmettent pas la version de la fiche qu’ils avaient affichée.
— Codex · 2026-12-01

## Destination d’un magasin ajouté manuellement
Dans Magasins → Branchements, « Ajouter un magasin » demande la plateforme, la marque et la cuisine. Le groupe « Destination des commandes » réunit la marque, la cuisine et la caisse Clover. Le numéro externe et les protections du menu se trouvent dans la section dépliable. Un ancien brouillon conserve le numéro de magasin et redemande la destination. Pour modifier une liaison existante, ouvrir sa ligne avec « Modifier ». Un conflit à la création garde le brouillon et la liaison en place. Les scénarios Chromium et API utilisent des magasins fictifs. La validation de la boutique dans son portail et du ticket dans la cuisine reste suivie sur [#46](https://github.com/takatakca/foodhubca/issues/46).

## 2 décembre 2026 — Première réception DoorDash avant une réaffectation
Food Hub conserve la première livraison de la commande dans la boîte de réception avant de répondre HTTP 202. Le traitement différé, les relances et les tickets planifiés se fondent sur la liaison enregistrée à cet instant. Si le magasin a changé de cuisine ou de caisse, la commande attend une vérification. La ligne d’origine reste visible pour la cuisine concernée. Une fiche sans liaison à la réception reste à examiner par le propriétaire. La commande stable d’un magasin configuré pour Food Hub seul garde son circuit.
Sur deux cuisines fictives, l’ancienne version envoyait à la seconde cuisine la commande reçue pour la première. Les 22 scénarios de réception et les 122 tests voisins couvrent la réaffectation, le double envoi, le changement de caisse par défaut, le ticket planifié et la perte d’un accusé de stockage. Dans PostgreSQL 17 et PostgREST isolés, le nouveau worker a retenu la commande après redémarrage. Une ancienne instance qui reçoit la rediffusion peut encore créer son propre reçu et l’envoyer à la cuisine réaffectée.
Une livraison ancienne dépourvue de destination enregistrée attend une vérification, y compris si la plateforme la rediffuse. Dans Réglages → Plateformes, le propriétaire vérifie que la commande reste à préparer et confirme la cuisine et la caisse d’origine. Le serveur écarte une proposition périmée et rattache les copies identiques à la commande déjà traitée. Avec une ancienne version du serveur, la nouvelle action est refusée avant tout envoi. Vingt parcours Chromium en français et en anglais ont exercé le formulaire, ses restrictions et le retour de version.
Pour la publication et le repli, suspendre les livraisons et les rediffusions DoorDash vers les anciennes instances, laisser terminer les traitements en cours et rapprocher les reçus ouverts avec les commandes et caisses d’origine avant la remise en trafic. Vérifier aussi les tickets planifiés avant de réactiver l’ancien planificateur. En simulation, il a envoyé une demande d’impression sur la caisse d’origine après la réaffectation. Une seule version doit alors recevoir les livraisons. La vérification sur une cuisine, une tablette et une caisse réelles reste suivie dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).
## 3 décembre 2026 — Paiement tardif sur une commande de plateforme lue dans Clover
Le lecteur natif se sert aussi du journal des paiements de chaque caisse. Une commande ouverte sans libellé de plateforme peut recevoir plus tard un paiement Uber, DoorDash ou Skip. La date de modification du paiement sert alors à retrouver le détail de la commande. Son identifiant et le paiement doivent concorder avant l’import. La date de vente reste celle de la commande et les vérifications sur les commandes saisies par Food Hub et les essais opérateur s’appliquent. [Commandes Clover](https://docs.clover.com/dev/reference/ordergetorders) · [Paiements Clover](https://docs.clover.com/dev/reference/paygetpayments)
Le curseur des créations reste distinct de celui des modifications de paiements. Au premier passage, la lecture des paiements reprend au plus ancien des deux repères, le curseur historique des commandes et les dernières 24 heures. Chaque fenêtre dure au plus une journée. Les lectures gardent la fenêtre tant qu’une page, une référence ou une classification nécessaire est incomplète. Un catalogue peut répondre HTTP 200 et omettre un libellé référencé. Le lecteur réessaie alors la classification à partir du même curseur. En cas de refus de la permission de lecture des paiements, la lecture des commandes continue. Une relecture d’un paiement associé à une vente connue conserve cette vente. Si le serveur lancé en second réserve la première fenêtre, le premier enregistre la période antérieure manquante dans les documents de Food Hub. Un redémarrage la reprend même si le curseur principal a avancé.
Un repli vers l’ancien binaire laisse les lignes et curseurs en base. L’ancien binaire peut manquer un paiement tardif pendant le repli. À la restauration, contrôler la reprise du curseur des paiements et la référence de caisse avant de conclure au rapprochement. La période précédant la première fenêtre nécessite les relevés du marchand. La vente et son indicateur de reprise sont écrits ensemble. Au retour du lecteur, la caisse d’origine, le numéro du reçu et sa date permettent de restituer l’événement « via_clover » et le signal de dernière commande. L’événement conserve l’heure d’import initiale lorsqu’elle est connue. Le signal de dernière commande conserve l’heure de création dans Clover. Les changements d’état intervenus en cuisine sont conservés. Le lecteur reprend aussi les ventes marquées dont un ancien binaire a déjà consommé le curseur. Pour les ventes historiques sans indicateur, une relecture de la source et une preuve de la caisse d’origine sont nécessaires. Une vente ancienne dont la caisse est incertaine reste à rapprocher manuellement. L’index partiel du script d’installation facilite la recherche des seules ventes en attente. Les premières preuves utilisent des caisses et paiements fictifs. L’export de la caisse utilisée par la vitrine et le reçu de la vente du 2 décembre restent attendus dans #46.
## 3 décembre · Réservation de billets sur deux installations (#287)
La tablette redemande un billet ordinaire si l’admissibilité a changé entre la lecture de la file et la demande d’impression. Le serveur relit la commande après la réservation. Quand elle est encore admissible, PostgreSQL inscrit ensemble le reçu de cette installation et le premier reçu de cuisine dans les clés comprises par les versions déjà publiées. La première attribution reste consultable quand une deuxième tablette effectue sa propre réclamation. Le nouvel événement décrit la réclamation du billet. La sortie papier demande une observation sur place.
Sur PostgreSQL 17 et PostgREST 12 en heure de Montréal, deux commandes d’essai récentes étaient absentes de la fenêtre de quinze minutes sur la version publiée comme sur la recette 65839b10. La correction compare les instants, y compris pour le filtrage des annulations et le tri des billets. Les deux commandes sont apparues après correction. La fréquence de cette situation dans les données marchandes reste à établir.
Un arrêt du processus immédiatement après l’écriture en base a laissé un reçu d’installation sans reçu de cuisine sur les deux anciennes versions de serveur. Sur la correction, la même interruption a laissé les deux reçus, lisibles après redémarrage et retour au code publié. Une ancienne installation qui relit sa commande avec un reçu daté valide rétablit la première attribution. Le reçu historique est indexé par installation. En l’absence de relecture par l’appareil d’origine, un nouveau lecteur ne retrouve pas une marque de cuisine qui manque déjà. Les essais ont utilisé des commandes fictives, des serveurs locaux et deux identités de tablette.
Les cinq parcours Android de la commande ordinaire ont exercé l’annulation, le changement de cuisine, un report et la reprise après redémarrage. Les confirmations d’annulation et leur file locale relèvent également de #298. La signature compatible pour une mise à jour en place et l’impression sur l’équipement marchand restent suivies dans #46.
— signé : Codex @ cloud · 2026-12-03 09:20 UTC
## 3 décembre 2026 — Inscription FR/EN sans JavaScript
Sur le site public au commit `9fa90dbded2bdd2418e3ad8ca900bbbcde01a017`, deux visites Chromium à 390 px ont suivi le lien des tarifs vers l’inscription au clavier avec JavaScript désactivé. Dans les deux langues, la page indique comment activer JavaScript et propose l’assistance. Le clavier atteint encore les champs et le bouton d’envoi. Les visites ont utilisé uniquement des lectures.
La PR #305 désactive les champs et le bouton tant que le formulaire n’est pas interactif. Le lien d’assistance reste disponible. La fusion de `main` dans cette branche conserve les parcours marchands de #305 ainsi que les contrôles d’accès et de rattachement Uber de la version publiée. Les quatorze suites ciblées couvrant l’inscription, la connexion, la vitrine, les accès et le rattachement Uber ont réussi avec 220 tests passés et un ignoré. Après la revue, la fusion et le déploiement par le propriétaire, vérifier le SHA servi et refaire les deux parcours publics avec puis sans JavaScript.
## 1er décembre 2026 — Reprise de la connexion par code
La connexion reprend la saisie des six chiffres si l’opérateur recharge le même onglet après avoir consulté son courriel ou son texto. L’onglet conserve la référence du code, le canal et l’expiration indiquée par le serveur. Après rechargement, demander un nouveau code ramène au champ du courriel ou du cellulaire. Une fois le code accepté, le serveur ouvre la destination associée à sa création.
Sur un serveur Next.js local avec des comptes fictifs, Chromium a exercé le rechargement pour les deux canaux, le refus d’un code incorrect, la création de la session et le retour à la file des commandes. L’expiration, le changement de compte, le renvoi explicite, les messages Google et le secours propriétaire ont aussi été vérifiés. Chromium a aussi ouvert deux destinations de connexion dans un onglet. Chaque entrée d’historique reprend uniquement son propre code, y compris après Précédent, rechargement et Suivant. Les 30 tests ciblés sont passés. La réception d’un courriel ou d’un texto en production reste à vérifier après la publication approuvée.
## 2026-11-30 — De la vitrine au service en cuisine
## 30 novembre 2026 — Photo d’accueil sur téléphone
La photo de la cuisine sur les accueils français et anglais existe en 768, 864 et 1 440 px. Le fichier de 864 px pèse 51 942 octets. L’image et son préchargement proposent les mêmes trois tailles afin que les téléphones de 390 à 430 px à double densité téléchargent une seule version appropriée. Après publication, confirmer la ressource choisie sur le site public.
La vitrine FR/EN présente le produit, ses intégrations et les tarifs Clover. L’inscription enregistre les renseignements sur les marques et les plateformes et indique la prochaine étape. La page de connexion conserve les méthodes activées pour chaque installation. Dans la console, Aujourd’hui utilise le restaurant et la plateforme sélectionnés pour afficher la file de commandes et mener aux écrans de service.
Les captures de la refonte proviennent d’une installation de démonstration avec un compte restreint et des commandes synthétiques. La revue de la branche `feat/merchant-service-experience` précède la fusion par le propriétaire et la publication Coolify. Après publication, comparer le SHA servi à la fusion approuvée. Les reçus des fournisseurs, les écrans physiques et la ligne commune relèvent toujours du [suivi marchand #46](https://github.com/takatakca/foodhubca/issues/46).
Lors d’une coupure réseau ou d’un retard de lecture, le tableau de bord invite l’équipe à vérifier la commande sur la tablette de la plateforme et dans Clover. L’inscription utilise désormais sa propre adresse d’envoi avec un identifiant stable. Un formulaire resté ouvert durant un retour de version peut réessayer à la reprise. L’ancienne route de l’annuaire garde son contrat. Pour un repli vers 42ab0a4, prévoir que les pages publiques d’inscription de cette ancienne version répondent 404.
— Codex · 2026-11-30
## 3 décembre · Conservation de la cuisine des billets Android (#298)
La tablette conserve la cuisine de chaque annulation confirmée pendant une mise à jour et un retour de version. Elle reprend les billets ordinaires et les annulations dans leur ordre de réception. Si un ancien billet d’annulation ne porte plus de cuisine, la tablette demande une vérification manuelle et conserve son identifiant parmi les billets traités. La notification générique respecte le périmètre d’affichage de chaque cuisine.
Le banc local utilise les bibliothèques Kotlin des deux versions, deux cuisines fictives, des préférences sur disque et un récepteur TCP ESC/POS. Il vérifie la migration au démarrage, le passage par l’ancienne version et la reprise dans la cuisine d’origine. Les essais unitaires couvrent aussi l’ordre des billets en attente et la revue des éléments sans attribution. Les résultats d’intégration et l’APK du dernier commit sont suivis sur la PR #298. Le contrôle sur la tablette et l’imprimante physiques reste inscrit dans #46.
— signé : Codex @ cloud · 2026-12-03 08:00 UTC
## 2026-12-02 — Réception des billets Android sur la version courante
La réconciliation de #298 avec main `5d2ff67f` concerne les deux journaux de projet. La branche conserve le serveur de réclamation des billets, la file locale Android et les contrôles d’identité de la tablette.
En local, 18 tests ont exercé les routes serveur avec des sessions et des commandes fictives. Les 33 tests JVM ont vérifié notamment les réponses HTTP illisibles, la reprise sur la même installation et la file des billets ordinaires et d’annulation. Le banc HTTP Android utilise un serveur local. Le workflow Android peut construire un APK de vérification en laissant vide le champ de version. L’impression sur papier dans la cuisine et la mise en production demandent encore une observation autorisée.

## 2026-12-03 — Heure d’acceptation et statut des relevés Uber (#304)
Une ligne financière Uber sans commande rapprochée affiche les valeurs de **chaque relevé source** avec le nom du fichier et son numéro de ligne de données. Le lecteur conserve le texte de la cellule, par exemple une heure sans date ni fuseau. Une heure et un statut présents dans des fichiers différents restent deux observations distinctes. Le rapprochement conserve les véritables notes de paiement et retire les observations du relevé supprimé. Les rapprochements monétaires gardent leurs identifiants, périodes et montants.
Les anciens imports conservaient parfois un statut dans leur description et n’archivaient aucune heure structurée. Réimporter le fichier d’origine pour retrouver la paire de cellules. Une vitrine connue uniquement grâce à un autre relevé ne reçoit pas les observations de la ligne sans vitrine identifiée. Les mouvements à montant nul que l’import financier ignore, y compris une commande marquée non exécutée, restent exclus du tableau financier. La comparaison avec la caisse ou la tablette demande le reçu correspondant.
Le format natif anglais utilise les colonnes **Order Status** et **Order Accept Time**. Un export canadien français dont le mappage financier Uber a déjà été confirmé peut fournir « Statut de la commande » et « Heure d’acceptation de la commande ». La reconnaissance financière automatique et les droits d’accès demeurent ceux du rapprochement existant. [Glossaire du rapport Uber au Canada](https://help.uber.com/fr-CA/merchants-and-restaurants/article/examen-du-rapport-sur-les-informations-de-paiement?nodeId=081e858d-6b68-411b-bfbb-b5e86d2f8cff)
Les essais locaux utilisent des relevés fictifs. Avant un retour à l’ancienne version, suspendre aussi les imports concurrents et les suppressions, y compris les livraisons de rapports par webhook. L’ancienne version ne préserve pas les observations ni leurs liens lors des chevauchements. Conserver les rapports originaux pour pouvoir les réimporter sur une version compatible. La comparaison physique et l’enquête marchande restent suivies dans #46.
## 1er décembre 2026 — Dossiers issus des relevés de plateformes
Dans Argent → Litiges, le magasin, la référence supplémentaire et l’identifiant de l’écriture distinguent deux transactions qui portent le même numéro de commande. Le magasin indiqué provient du relevé. Une cuisine Food Hub exige une liaison vérifiée. L’historique d’un ancien dossier reste accessible à la même adresse. Le moteur lui rattache une écriture si le canal, la référence unique dans les archives, la date et le montant concordent. Les archives ambiguës ou incomplètes laissent l’ancienne décision à examiner séparément. Une enquête se ferme automatiquement quand la même écriture est rapprochée par la référence complète, avec corroboration des renseignements de magasin et de jour présents au relevé.
Lorsque deux magasins présentent la même référence complète, Food Hub compare les magasins déclarés avant de calculer le versement de la cuisine. Une écriture dont le magasin reste à identifier apparaît dans les lignes à examiner. Si plusieurs références de magasin sont des alias vérifiés de la même succursale, les ventes et remboursements lui restent attribués. Les frais non attribués restent visibles dans les autres écritures. En simulation, une vente Est et une vente Ouest de 17,24 $ chacune laissent 17,24 $ à Est et une écriture Ouest à examiner, que la commande précède ou suive l’import.
**Repli.** Garder une copie privée des documents de rapprochement et de leurs relevés sources avant la mise à jour. Répéter le repli sur une base isolée. L’ancien moteur `585d31e` a recréé un troisième dossier pour deux écritures synthétiques. Il a ensuite clos les deux dossiers liés après le paiement d’une seule cuisine. Au retour du correctif, la deuxième écriture a repris son dossier ouvert et le dossier historique supplémentaire est resté à examiner. Pour un repli applicatif sur les données courantes, isoler d’abord les écritures financières de l’ancien moteur, y compris le lot quotidien, les rappels des rapports Uber, les imports, les modifications de frais et les actions dans Argent. L’application antérieure ne possède aucun interrupteur dédié à ce recalcul. Si ces écritures ne peuvent être isolées indépendamment de la prise de commandes, conserver ce moteur de rapprochement sur la base active jusqu’à correction. Comparer les identifiants d’écriture, les décisions et les notes avant réouverture des écritures financières.
Ces essais utilisent des transactions fictives. La réception d’une commande en cuisine et la réception d’un appel sur la ligne partagée relèvent du [suivi marchand](https://github.com/takatakca/foodhubca/issues/46).
## 30 novembre 2026 — Identifier le magasin dans un relevé Uber
Dans Argent → Relevés, importer le CSV ou le classeur original du Gestionnaire Uber Eats. Un même nom de magasin ou numéro court de commande peut apparaître dans deux cuisines. La colonne « Workflow ID » identifie la commande complète. « Store UUID », si elle est présente, identifie le magasin Uber. « Store ID » est une référence externe du commerçant. Le rapprochement présente les lignes à revoir dans la vue de tous les restaurants lorsque les références se contredisent.
Une reprise d’import conserve les liens avec les relevés d’origine. Face à un chevauchement ambigu entre un ancien fichier sans identifiant complet et un nouveau fichier, conserver les originaux et comparer les relevés nommés dans le message avant de modifier la comptabilité. Le classeur Finance garde aussi les modifications de litige quand le mouvement est identifié sans ambiguïté.
Dans les anciens exports, une date de commande à l’année zéro signifie que la date manque. Le rapport utilise alors le mois du versement. Si cette date manque aussi, la ligne reste sans date. Argent → Relevés indique combien de lignes sont sans date et les inclut dans le net du fichier. Un versement en juillet pour une commande datée du 30 juin reste associé à juin.
Un compte limité à une cuisine qui ouvre directement les relevés ou le rapprochement peut revenir à ses commandes. L’écran explique en français et en anglais les droits requis pour les versements.
Ces vérifications couvrent la lecture des relevés. La remise à la cuisine et le reçu de la tablette relèvent du [suivi de mise en service](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Rapprocher un versement sur la référence et le magasin
Le rapprochement attribue chaque ligne avec les commandes de toutes les cuisines avant d’appliquer les filtres du rapport. Une référence complète du fournisseur ou du flux de paiement garde la priorité. Les clés locales des miroirs Clover, du relais et de la saisie d’écran servent à l’examen, et leurs codes courts exigent un magasin reconnu. Un code court doit correspondre à une seule commande à un jour près. Quand la recherche globale atteint sa limite, les codes courts et les lignes qui ont deux références distinctes restent à vérifier.
Une association ambiguë demeure visible au propriétaire dans les écritures à rapprocher. Les commandes concernées attendent un examen sans gonfler les sommes à réclamer. Une référence complète vérifiée du même canal et du même jour peut fermer un ancien dossier de relevé sans correspondance. Les filtres de cuisine gardent les écritures sans attribution hors de la réponse. Les essais utilisent des relevés et commandes fictifs. Le reçu marchand attendu reste à obtenir dans [#46](https://github.com/takatakca/foodhubca/issues/46).
L’import conserve des lignes distinctes pour deux magasins qui partagent une référence courte, un montant et une date. Un ancien relevé dont le magasin a été perdu nécessite le fichier source pour lever le doute. En cas de repli, suspendre les imports manuels et automatiques de relevés pendant la comparaison des totaux par magasin. Les essais et les limites du repli sont suivis dans la [PR #304](https://github.com/takatakca/foodhubca/pull/304).
— signé : Codex @ cloud · 2026-11-30
## 2026-12-03 — Destination d’une commande Uber à la réception (#46)
Lorsqu’un détail Uber authentifié indique `FINISHED`, Food Hub conserve la première observation par commande dans `fh_docs.uber_finished_orders`. Le reçu affiche « Order already finished on Uber. ». Une commande connue uniquement d’Uber ne crée aucune vente locale. Une commande directe déjà ouverte dont la cuisine et la caisse concordent passe à `completed`. L’heure de remise physique, les paiements et les pièces fiscales gardent leurs données d’origine. Le rattrapage compte zéro commande récupérée si la liste Uber contient encore cette commande. Le repli sur un ancien binaire exige de maintenir les consommateurs isolés, car il ignore aussi cette preuve de fin. [États de commande Uber](https://developer.uber.com/docs/eats/references/api/v2/get-eats-order-orderid)
Sur la base publiée `9fa90dbd`, deux simulations de réaffectation ont produit un ticket et une impression sur la deuxième caisse. La première changeait la cuisine après le HTTP 200. La seconde la changeait pendant la lecture du détail Uber. Le contrôle avec la cuisine stable envoyait un seul ticket à la première caisse.
Le correctif enregistre la destination dans `fh_docs`, collection `uber_order_destinations`, sous l’identifiant complet de la commande avant d’acquitter l’avis. Uber fournit la commande dans `meta.resource_id` et sa vitrine dans `meta.user_id`. Un avis sans vitrine nécessite une lecture authentifiée du détail avant le 200. Une panne de lecture reçoit 503. Le worker relit le détail et contrôle sa cohérence. La première insertion lie la cuisine, la marque, la caisse et le mode Clover pour les autres avis et le rattrapage. [Documentation Uber](https://developer.uber.com/docs/eats/guides/webhooks#test-the-webhook)
Une modification du magasin, de la cuisine, de la marque ou de la caisse retient l’avis pour vérification. La cuisine d’origine retrouve le rejeu après rétablissement de sa liaison et vérification de la commande sur Uber. Un avis ancien encore ouvert ou une première réception sans cuisine démontrable exige un rapprochement manuel par le propriétaire. Un autre identifiant d’événement ou la liste des commandes en attente ne suffit pas à établir la cuisine antérieure.
**Repli.** Les binaires antérieurs ignorent la destination enregistrée. Lors d’un retour arrière, isoler ces instances du trafic marchand, arrêter les consommateurs et vider les travaux déjà lancés avant toute reconnexion. Bloquer également les webhooks différés, les tâches cron, la synchronisation, le pulse et le rejeu manuel. Maintenir la prise en charge par la plateforme jusqu’au rétablissement d’un binaire compatible ou au rapprochement des commandes. Les deux versions utilisent la table documentaire existante.
Validation locale avec des données fictives. Les 25 régressions couvrent les transferts, la concurrence, les pannes, le statut exposé aux gérants, la première réception sans vitrine signée, le rejeu immédiat après restauration et le changement de version. PostgreSQL et PostgREST isolés ont confirmé qu’un ancien avis encore ouvert empêche la nouvelle version d’envoyer en deuxième cuisine. La preuve de l’incident marchand et les contrôles physiques de cuisine et de téléphone restent suivis dans #46.
## 3 décembre 2026 — Premier signal lorsque la batterie tarde à répondre
En simulation Chromium sur la version publiée, quatre envois par écran attendaient la batterie. Après passage à la session suivante, la résolution tardive envoyait les mesures de l’ancien écran avec le nouveau cookie. La console et le verrouillage envoient désormais immédiatement la présence et le son. Tant que la batterie est indisponible, sa valeur est inconnue. Dès que le navigateur fournit son moniteur de batterie, les battements suivants en lisent le niveau et la charge. Une ancienne réponse de batterie ne déclenche plus d’envoi.
Un repli logiciel peut réintroduire le retard et les mesures périmées. Après changement de version, comparer la cuisine et l’écran enregistrés au premier signal authentifié de l’appareil existant. Le banc simulé ne donne aucune indication sur l’état physique de cette tablette.
## 2026-12-03 — Dernière lecture des tablettes dans les réglages (#303)
Sur la tête précédente, trois réponses HTTP 503 successives laissaient la tablette « En ligne » avec « Son actif » 5 min 30 s après son dernier signal. Dans Chromium, le correctif remplace cet état par « État non vérifié », date la dernière lecture réussie et affiche les mesures sous le dernier signal. Une ancienne réponse arrivée après un échec plus récent ne les remet plus au vert. La prochaine lecture réussie rétablit le statut du serveur. Un refus d’accès efface la liste en mémoire. Les parcours français sur téléphone et anglais sur ordinateur ont été rejoués avec deux rôles et des réponses simulées.
Dans un second essai, un opérateur voyait une liste vide alors que sa propre tablette venait d’envoyer un signal signé. Les 500 inscriptions plus récentes appartenaient à une autre cuisine ou avaient été révoquées. La route de consultation lit maintenant l’inventaire paginé avant de filtrer les inscriptions révoquées et les cuisines auxquelles l’utilisateur a accès. Le même essai renvoie une seule tablette en ligne dans la cuisine de l’opérateur.
Le repli réintroduit l’affichage périmé et la limite des 500 inscriptions. Ce changement d’affichage et de consultation ne modifie aucune donnée. La relève et ses reçus suivent la procédure de bascule ci-dessous. La vérification sur la tablette et sur la ligne commune reste ouverte dans [#46](https://github.com/takatakca/foodhubca/issues/46).
— signé : Codex @ cloud · 2026-12-03 07:50 UTC
## 2026-12-02 — Panne de tablette entre deux services (#303)
Un horaire fermé ou illisible conserve le dossier de la tablette et suspend la relève. La prochaine ouverture retrouve le dossier et la réservation du premier appel, y compris après plusieurs jours. Un signal signé de la tablette dans sa cuisine ferme le dossier avec son motif. Une nouvelle perte de signal ouvre alors un autre dossier. La désactivation de la règle ou de la cuisine, la révocation et le déplacement gardent chacun une trace distincte.
Le rejeu local du dossier hérité utilise une tablette sans télémétrie, la même heure d’inscription et de dernière activité, une réécriture par un ancien serveur et un reçu d’appel simulé. Le dossier conserve ce reçu après quatre jours, puis se ferme au premier signal signé. Les erreurs de lecture des horaires, du catalogue, des tablettes et des réglages ont aussi été simulées. Le contrôle retrouve la tablette parmi 500 inscriptions plus récentes et distingue deux pannes lorsqu’un signal arrive dans la même milliseconde que la détection initiale.
Lors d’une panne du catalogue au moment de l’envoi, une commande en attente garde son premier appel cuisine en attente pendant que le SMS du gérant peut partir. Une lecture réussie de la cuisine permet ensuite de réserver et de lancer l’appel. Une fois la commande traitée, la relève s’arrête. Pour les écrans, la destination commune configurée peut recevoir l’appel même si le numéro de repli de la cuisine est illisible. Les 236 tests ciblés ont réussi avec des fournisseurs simulés.
La branche intègre la version publiée `5d2ff67f` sans migration de données. Le code antérieur peut refermer une alerte hors horaires et déclencher un autre premier appel au service suivant. La revue du propriétaire, la vérification du retour de version et la réception sur la tablette physique et le téléphone commun restent suivies dans [#46](https://github.com/takatakca/foodhubca/issues/46).
### Dossier déjà clos avant la bascule ou pendant le repli
Sur `5d2ff67f`, une fin de service et un vrai retour en ligne peuvent tous deux écrire « Réglé / Fixed » avec le même auteur automatique. En simulation, un signal authentifié suivi d’un ancien renommage concurrent a laissé exactement la même fiche, le même incident, la même réservation et le même reçu que le scénario sans signal. Au premier déploiement après quatre jours, le candidat ouvrait un nouvel incident et émettait un deuxième appel simulé dans les deux cas. Un rejeu sur PostgreSQL 17 a aussi reproduit ce deuxième appel lors de la restauration du candidat après exécution de l’ancien Watchtower. Les anciens dossiers conservent leur reçu. L’ancien serveur ignore aussi le champ d’attente du premier appel cuisine d’une commande ajouté par le candidat.
Pour la bascule et le repli, le propriétaire applique les étapes d’isolement de #286 à la cible de restauration. Elles couvrent les minuteries, les requêtes de surveillance et de synchronisation, les écrans qui les déclenchent et les sorties téléphoniques. La cuisine garde sa relève pendant l’isolement. [Procédure de publication et de repli](https://github.com/takatakca/foodhubca/pull/286)
Avant la bascule, relever en privé la tablette, son affectation, son dernier signal signé et le dernier dossier pour sa clé `device_offline:<tablette>` dans `fh_docs`, y compris si l’ancien serveur l’a déjà clos. Pour cet identifiant précis, relever le motif et l’auteur de la clôture, la réservation `watch:first-screen-call:<incident>` dans `fh_kv` et les reçus de `messages` indexés par l’identifiant d’incident. Reprendre ces mêmes lectures sur la cible isolée avant de réactiver un seul consommateur. Une clôture automatique générique avec un reçu exige de vérifier avec la cuisine la présence de la tablette et la nécessité d’un nouvel appel. Le propriétaire décide de la reprise avec ces preuves. Les dossiers, les réservations et l’attribution des reçus restent intacts.
## 2026-11-30 — Confirmer le premier signal des tablettes de cuisine
L’enregistrement d’une tablette la laisse en attente tant que Food Hub n’a pas reçu son signal signé. Les anciens enregistrements sans télémétrie restent en attente, même si leurs dates d’inscription et de dernière activité diffèrent. Les anciens signaux avec télémétrie restent reconnus. Après un déplacement, y compris un aller-retour entre cuisines, la prochaine observation signée confirme l’affectation. L’heure du dernier signal antérieur est conservée dans la fiche. Les écritures concurrentes vérifient l’affectation avant de modifier la fiche. La surveillance conserve les délais et suit une panne déjà en cours dans la nouvelle cuisine, en gardant le début de la panne séparé du signal observé. Elle ne lève une pause liée à la panne qu’après un signal observé. Le réglage des tablettes, la mise en service et l’état des cuisines utilisent ce même signal.
Les régressions utilisent une tablette, des liaisons et un fournisseur simulés. La réception sur le matériel de cuisine et l’appel de relève restent à vérifier selon [#46](https://github.com/takatakca/foodhubca/issues/46).
## 2 décembre 2026 — Comparaison du premier appel d’une tablette avant une bascule
La PR #286 complète l’inventaire de repli avec `scripts/preflight-tablet-first-call.sql`. L’opérateur choisit une tablette de son inventaire privé et peut vérifier que le dernier incident est toujours celui relevé sur l’instantané source. La requête rapproche l’affectation, les traces de présence, la dernière alerte même close, la réservation du premier appel et les reçus du même dossier. Les notifications des paliers suivants restent séparées. Le résultat donne des catégories, un nombre de reçus acceptés et des empreintes à conserver en privé. Une visibilité incomplète, une chronologie ambiguë ou un reçu manquant demandent une vérification du dossier. [Mode d’emploi](RELEASE_GHCR_COOLIFY.md#compare-a-tablets-last-incident-before-restarting-watchtower)
Les vérifications utilisent des données PostgreSQL jetables et couvrent notamment deux dossiers qui partagent un numéro fictif, un retour à l’ancienne version et une nouvelle affectation dans la même cuisine. La résolution automatique générique de l’ancienne version laisse la reconnexion physique indéterminée. Les comparaisons de reçus concernent l’acceptation de la demande d’appel. Le propriétaire vérifie séparément la destination commune, l’issue du fournisseur et la réception en cuisine. [Observations de production](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7336228119)
## 3 décembre 2026 — Reprise du WebView de cuisine Android
La branche de revue contient la version de production 9fa90dbd. Les sources Android de #302 ont gardé leur contenu pendant cette intégration. Les trois tests JVM de PageRetry couvrent les deux ordres dans lesquels Android peut annoncer la navigation et son erreur, ainsi que le changement de page. Le banc WebView compare le premier 503 sur l’ancien serveur de test et la nouvelle lecture de la page une fois le serveur rétabli.
L’émulateur Android 14 a d’abord conservé une page HTTP 503 pendant 14 secondes avec le binaire témoin. Le candidat a rechargé la page avec succès après 10,517 secondes. Son premier signal est arrivé 1,099 seconde plus tard pour la cuisine fictive attendue. [Essai WebView et signal du candidat](https://github.com/takatakca/foodhubca/actions/runs/47099916050/job/144230651433)
L’APK public 1.0.0 (code 5) et l’artefact de CI b019e506 (code 29) ont le même nom de paquet. Android ApkVerifier valide les deux signatures v2, mais leurs certificats diffèrent et aucun des deux paquets ne contient de lignée de rotation. Cet artefact ne peut donc pas actualiser l’APK public en place. La page de téléchargement explique comment préserver l’inscription existante si Android refuse une mise à jour. [APK public](https://github.com/takatakca/foodhubca/releases/tag/tablet-v1.0.0) · [Paquet de test](https://github.com/takatakca/foodhubca/actions/runs/47099097044)
Pour vérifier l’appareil en service, relever dans sa session existante l’identité de cette tablette renvoyée par la consultation des appareils. La comparer à la cuisine attendue, puis observer un signal authentifié postérieur à l’inscription. L’inscription ou la présence d’une fenêtre seule ne permet pas de conclure que la cuisine reçoit des commandes. La distribution de l’APK et l’essai sur l’appareil marchand restent soumis à la revue du propriétaire. [Reprise précédente sur émulateur](https://github.com/takatakca/foodhubca/actions/runs/46492834890) · [Suivi marchand](https://github.com/takatakca/foodhubca/issues/46)
## 2026-11-30 — Reprendre la page de cuisine Android après une erreur HTTP temporaire
La tablette utilisait déjà un rappel de dix secondes lorsque le WebView signalait une erreur de transport. Une réponse HTTP 503 à l’ouverture de la page suivait un autre rappel Android et pouvait laisser la page de cuisine sans nouveau chargement après le rétablissement du serveur. Le service natif interroge séparément la file d’impression. Le signal d’écran de la tablette reprend lorsque la page de cuisine est à nouveau chargée.
Le client réessaie les réponses HTTP 500, 502, 503 et 504 d’une page principale demandée en GET sur l’origine HTTPS configurée. Sur WebView 113, l’essai a observé le 503 avant le rappel de démarrage du même document. Celui-ci conserve la tentative une fois. Le rappel HTTP attend que l’écran soit au premier plan. Un changement de cuisine, une navigation de remplacement ou un chargement réussi l’annule. Le rappel et le bouton de reprise partagent la même tentative. Les erreurs des ressources de la page et les réponses d’authentification gardent leurs traitements habituels. Le motif de l’interruption de la tablette en service et son retour en cuisine restent à observer sur l’appareil inscrit. [Trace de l’émulateur](https://github.com/takatakca/foodhubca/actions/runs/46491815289)
## 2 décembre 2026 — Fiches DoorDash historiques après la première liaison (#292)
Dans un groupe de plusieurs fiches DoorDash archivées pour une même marque et une même cuisine, enregistrer un magasin faisait disparaître toutes les captures du tableau de bord et du sélecteur. La fiche de la plateforme indique maintenant le nombre de liaisons enregistrées et le nombre de captures à rapprocher. Le statut marchand continue de dépendre du relevé fournisseur. Chaque liaison compte pour un magasin et le sélecteur compte les captures ambiguës une fois par groupe.
Deux tests reproduisent la perte des captures sur `63eab980`. Les 102 tests ciblés couvrent notamment une puis deux liaisons pour trois captures fictives, un groupe à une seule capture, la portée de la cuisine et celle de l’organisation. Sur PostgreSQL isolé, le sélecteur conserve les trois captures quand une deuxième liaison est enregistrée. Un retour à l’ancien code masque les captures et la reprise les retrouve sans écriture. Le panneau du sélecteur ouvert laisse le texte de rapprochement revenir à la ligne sur mobile. Le rapprochement individuel avec les fiches marchandes réelles attend le relevé fournisseur. [Suivi marchand #46](https://github.com/takatakca/foodhubca/issues/46)
## 2 décembre 2026 — Statut marchand et adresse Uber dans les branchements (#292)
Dans la même ligne de magasin, le statut conserve sa source et sa date, et la cuisine peut afficher la correspondance d’adresse reçue d’Uber. Une lecture de statut en erreur affiche « Statut à vérifier » même lorsque le registre contient un ancien état en ligne. Si le serveur d’adresses répond dans l’ancien format ou échoue, la page indique que les adresses sont indisponibles et demande une actualisation.
Sur la base de production `5d2ff67`, six essais Chromium ont vérifié ces combinaisons en français et en anglais avec deux restaurants fictifs. Les 100 tests ciblés, TypeScript et ESLint ont réussi. À 0 h 00 à Montréal, trois essais de ventes par marque ont échoué, car la fixture créait les commandes une minute avant minuit. La simulation du service du midi conserve les commandes de la journée et les 39 tests de portée passent aussi à minuit. La [recette marchande](https://github.com/takatakca/foodhubca/issues/46) suit les relevés de comptes, les tablettes et les commandes réelles.
## 2026-11-30 — Origine des statuts dans la console
L’accueil et les listes de marques identifient les fiches issues des captures DoorDash. Un magasin sans lecture exploitable apparaît avec un statut à vérifier. La liste des magasins, les liaisons et les vues de disponibilité affichent la date et la source des relevés fournisseur. Les boutons de pause et de reprise suivent les règles existantes.
Le relevé de la base reliée au site et la provenance des fiches historiques sont consignés dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7275566948). Le registre privé indique les contrôles restants chez les fournisseurs et à la caisse de destination.
## 2026-11-30 — Statut marchand ou tablette à vérifier
Dans Restaurants → Statut maintenant, les magasins sans confirmation fournisseur portent une indication distincte. La cuisine affiche « Statut à vérifier » quand les heures locales ne suffisent pas à conclure à une fermeture et que des états fournisseur manquent. Une fermeture signalée par la plateforme garde son attribution. Les heures inscrites donnent une réouverture prévue. Une lecture de la liste de tablettes qui échoue affiche un état à vérifier. L’écran garde le dernier relevé en signalant un échec d’actualisation.
Les essais couvrent les données fournisseur inconnues, les intentions locales, les fermetures, l’absence de liaison, les tablettes et les protections de magasin. La preuve marchande des trois fournisseurs et le rapprochement des écrans de relais restent suivis dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).
— signé : Codex @ cloud · 2026-11-30 03:02 Montréal
## 2026-12-03 — Perte de confirmation avant le premier appel (#277)

Sur `5d2ff67f`, la perte de la réponse de la base juste après l’écriture de la réservation laisse cette réservation en place avant tout envoi. La branche a été réconciliée avec cette version de production. Seul le journal de travail demandait une résolution manuelle. La libération de la réservation vérifie la valeur complète et l’identifiant de la tentative avant tout envoi.

Dans le scénario de régression, une commande en attente sur un écran DoorDash et une tablette hors ligne appartiennent à deux cuisines différentes. La ligne commune reçoit d’abord la demande de l’écran. Le passage suivant reprend la réservation dont la confirmation a été perdue pour la tablette. Trois passages de surveillance ont produit deux demandes au fournisseur simulé et deux reçus, chacun lié au bon incident. Les 25 contrôles ciblés couvrent également un ancien format de réservation, une réservation concurrente, une panne pendant le nettoyage et une réponse incertaine du fournisseur après envoi.

Pour le repli, rapprocher le dossier, la réservation et le reçu existants avant toute reprise. Un doute après envoi ou une impossibilité de confirmer le nettoyage garde la réservation. La décision de fusion ou de publication appartient au propriétaire. La remise à la tablette physique et la réception au téléphone restent suivies dans [#46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-12-03 08:15 UTC

## 2026-12-01 — Cuisine proposée dans la découverte et la connexion Uber (#309)

La découverte et la connexion conservent la rue, le complément, la ville, la province, le code postal et le pays fournis par Uber. La marque se rapproche du catalogue actif séparément de la cuisine. Une adresse doit correspondre à une seule cuisine active pour préremplir cette cuisine et sa caisse Clover. Une adresse absente, contradictoire ou non rapprochée laisse la destination vide. Les résultats limités à un gérant suivent la même règle de périmètre que les fiches historiques ; les caisses proposées restent dans ses cuisines.

La lecture d’une session recalcule les suggestions avec le catalogue actuel, en mode strict. Les sessions de l’ancienne version ont perdu des éléments d’adresse : elles restent consultables mais ne peuvent plus fournir automatiquement une cuisine ou une caisse. Une nouvelle connexion efface les sélections de la précédente, écarte ses réponses tardives et annule les confirmations encore en attente. Une session inactive ne permet pas l’activation. Dans la découverte, un ancien brouillon ou une nouvelle adresse ne restaure pas l’ancienne destination ; les autres champs du brouillon restent disponibles. La fiche d’un magasin déjà lié ouvre sa liaison existante.

Quatorze régressions synthétiques ont échoué avant le correctif. Après correction : 91 tests Uber ciblés, 2 365 tests unitaires (15 ignorés) et 644 contrôles fonctionnels simulés réussis. Chromium 156.0.8078.4 a exercé le français à 390 px et l’anglais à 1 440 px : adresse complète, choix de cuisine, ancien contrat, session inactive, réponse retardée après échec de la nouvelle session et ancien brouillon. La compilation et la revue indépendante ont réussi. Les tests de fournisseur utilisent uniquement des données et services locaux ; aucune activation marchande réelle n’a été effectuée.

Reprise : suivre la CI de la tête de #309 et de la composition `test/merchant-tablet-readiness-20261130`. Lors de la composition avec #312, conserver les deux protections des brouillons : `explicitDestination` et `uberAddressEvidence`. Le correctif ne change ni le schéma ni les liaisons enregistrées. Un ancien serveur rétablit ses anciennes suggestions : revoir la cuisine et la caisse avant toute opération sur un client ancien. Le 1er décembre à 22:50 UTC, le serveur public servait encore `42ab0a4` avec les sept contrôles de santé réussis ; `main` était `711b433`. La cause de cet écart dans le contrôleur Coolify natif reste à établir. La réception réelle en cuisine et sur la ligne commune demeure suivie dans #46.

— signé : Codex (github-work-14ad4f) @ cloud · 2026-12-01

## 2026-12-01 — Adresse et cuisine des magasins Uber connus (#309)

Dans Restaurants → Branchements, une adresse reçue d’Uber doit correspondre à une seule cuisine active pour justifier un déplacement. La fiche montre la cuisine enregistrée, l’ancienne affectation du registre et le résultat de la lecture Uber. Si l’adresse reçue est inconnue ou contradictoire, la cuisine proposée reste vide. Une adresse absente laisse le registre disponible comme suggestion si cette cuisine est active. Une revue historique ouvre la liaison actuelle. Les restrictions de cuisine s’appliquent aux lectures. Le rapprochement ne modifie aucune liaison et ne demande que la portée Uber `eats.store`.

Sur la branche précédente, 16 assertions de régression échouaient. Après correction, 131 tests Uber ont réussi. Chromium a exercé la fiche et les routes en mémoire en français à 390 px et en anglais à 1440 px avec trois magasins synthétiques et un serveur Uber local. Un conflit bloque la liaison individuelle et en lot jusqu’au choix de la cuisine. Une adresse concordante ouvre la destination et le formulaire exige sa caisse Clover. La page écarte une lecture retardée après l’échec d’un rafraîchissement et retrouve les données au succès suivant.

Repli sans migration. Une page récente qui reçoit l’ancien format masque les suggestions et conserve la liste des liaisons. Un ancien client intégral reprend son comportement antérieur. Le propriétaire doit revérifier la cuisine et sa caisse sur une fiche à jour avant d’appliquer un déplacement. La réception en cuisine, la livraison d’appels et les comptes marchands réels restent à confirmer sur les branchements approuvés de #46.

## 2026-12-01 — Découverte des magasins Uber

Une liste complète peut ne contenir aucun magasin. Lorsque le format de réponse, les données de magasin ou la pagination empêchent de terminer la lecture, le tableau de correspondance invite à relancer la découverte. La connexion marchande demande une nouvelle session avant de permettre le choix des cuisines. Deux pages qui contiennent une ligne identique ne l’affichent qu’une fois.

Les 47 tests ciblés couvrent entre autres une reprise de connexion après une réponse incomplète et la conservation du magasin déjà lié. Le changement porte sur la lecture de l’inventaire et son affichage. Le retour à la version précédente utilise les mêmes données et le même schéma. Après revue et publication par le propriétaire, il restera à comparer les identifiants marchands autorisés aux cuisines, puis à suivre une commande jusqu’au reçu de cuisine.

## 2026-12-01 — Reprendre les avis du livreur Skip

Lorsqu’un livreur arrive, emporte la commande ou la livre, Food Hub conserve désormais l’avis JET avant de répondre. Si l’enregistrement échoue, Skip reçoit HTTP 503 et peut renvoyer l’avis. Le suivi conserve l’heure rapportée et le même reçu après retransmission. Une commande absente reste à reprendre dans Réglages → Plateformes. Un gérant limité à une cuisine y retrouve uniquement les avis attribués à ses commandes Skip directes. Après une réponse de paiement Clover incertaine, comparer le règlement sur la caisse d’origine avant toute nouvelle action.

Sur PostgreSQL 17 isolé, le code publié a perdu un avis synthétique après l’arrêt du serveur suivant sa réponse HTTP 200. Le candidat a retrouvé les avis enregistrés malgré le même arrêt. Un retour temporaire au code publié a laissé ces reçus intacts dans leur collection séparée. La reprise a conservé l’annulation, la référence Clover et l’historique de la bonne commande, puis appliqué le ramassage quand la commande attendue est arrivée. Le repli sur l’ancienne image rétablit son ancien comportement pour les nouveaux avis. Aucun changement de schéma SQL. La revue et le déploiement relèvent du propriétaire. La validation en restaurant reste suivie dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— Codex · 1er décembre 2026

## 2026-12-01 — Vérifier la relève Skip en cuisine

Une réponse de JET à la demande de relève confirme que Skip a reçu la demande. Son avis de routage de secours est un événement distinct. Dans le dossier de la commande, le personnel peut maintenant lire lequel a été enregistré et si Food Hub possède une référence Clover. La cuisine compare la commande affichée dans Partner Live Orders et le billet avant de préparer le repas. Un ancien dossier qui ne conserve que le statut d’échec invite à vérifier la relève.

La simulation couvre les demandes manuelle et automatique, le refus, un avis signé après la demande et un avis pour un autre magasin. Un avis tardif après acceptation, préparation, remise, livraison ou annulation conserve le statut de la commande. Le deuxième avis laisse une seule entrée de routage, y compris après la perte de la réponse d’écriture du journal. Une réponse HTTP 202 laisse la demande en attente. L’approbation par NIP et le retour affiché au gérant nomment la demande de relève. Le rejeu d’un avis antérieur à la mise à jour conserve aussi la date et la ligne du premier avis signé. La revue puis la publication relèvent du propriétaire. La preuve en restaurant reste suivie dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46). Le repli utilise l’image précédente. Les nouveaux champs de la chronologie sont facultatifs.

— signé : Codex @ cloud · 2026-12-01
## 2026-11-30 — Reprendre un accusé perdu pour un billet d’annulation Android

Le nouveau client enregistre un identifiant aléatoire avant de réclamer un billet d’annulation. Le serveur confirme à nouveau le même identifiant pendant 24 heures, pour la même commande, la même source et la même installation. Le signataire de la demande doit toujours avoir accès à cette cuisine. Une demande enregistrée sous l’inscription d’une tablette ne se reprend que sous cette inscription encore active. Une session individuelle seule reprend uniquement sa propre demande. La commande doit toujours être annulée et la tablette doit avoir réclamé le billet initial. La file GET reste compatible avec les anciennes versions et continue d’omettre les annulations déjà réclamées.

Android conserve la tentative avant l’envoi. Il rapproche ensuite cet accusé et le billet à imprimer dans une seule écriture persistante, y compris après redémarrage. Le délai local de deux heures reprend celui du bac d’impression. Une tentative périmée ou une réponse terminale sans confirmation va en revue de cuisine. Le numéro du billet reste visible à la reprise dans la cuisine autorisée. Les 33 tests JVM utilisent des commandes fictives.

La réservation temporaire de #287 et les anciens reçus sans identifiant restent distincts de cette confirmation. Une reprise ne rejoue ni le marquage cuisine ni l’événement historique. Le texte des nouveaux événements indique que la tablette a réclamé le billet. La sortie physique exige toujours une observation séparée. Un ancien serveur conserve ses réponses de réclamation ordinaires et ne confirme pas de nouveau une annulation déjà réclamée. Aucun changement de schéma.

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Garde des tablettes hors ligne

Une lecture interrompue des réglages pouvait rouvrir un magasin pendant une panne de tablette. La garde conserve désormais les pauses et décisions manuelles pendant cette interruption. Si les horaires sont indisponibles, un signal de retour de la tablette ou une désactivation explicite permet toujours de reprendre. Si les réglages sont illisibles, le formulaire propose de réessayer avant toute édition. Quatre cas reproduisaient le défaut sur la version en production. Les essais utilisent des cuisines et des connecteurs simulés. Le contrôle de la tablette, de la cuisine et de la ligne téléphonique réelle reste suivi dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Références et preuves des commandes importées de Clover

Les quatre rapports par commande gardent leurs colonnes. Pour un import Clover, les colonnes d’identifiants fournisseur restent vides. Le rapport de transactions conserve la référence affichée et le numéro de commande Clover. Le paiement de l’import porte la mention « Not verified ». Le rapport d’étapes omet l’acceptation que l’importateur déduisait de l’heure de création Clover.

Le détail FR/EN distingue l’import, la marque à confirmer, la demande d’impression et les événements reçus de la tablette. Le volet web distingue l’import, le paiement signalé par Clover et son marqueur d’impression. Le rapprochement d’une commande DoorDash exige encore le relevé marchand au niveau de la commande. [Observations dans #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7287580832)

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Commandes de vérification Clover dans l’historique Uber

L’enquête sur les anciennes commandes a identifié deux imports Uber provenant du test Clover intégré. Le correctif reconnaît les marqueurs produits par Food Hub avant l’import et conserve les commandes marchandes dont le code ressemble à un essai. Les anciens essais restent consultables avec leurs références et leur note. Les vues de vente, les opérations de cuisine et l’alerte de commande en attente écartent ces enregistrements. Le correctif ne nécessite aucune migration.

Les essais de régression utilisent une caisse et des commandes synthétiques. Le suivi de terrain conserve les preuves du test Clover et les conditions restantes pour une commande marchande jusqu’au ticket. [Enquête sur les trois commandes historiques](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7274659428)

— signé : Codex @ cloud · 2026-11-30

## Comptes restaurants sur le PC Windows

## 1er décembre 2026 — Vérifier le restaurant après une réaffectation

Si la cuisine, l’adresse de la fenêtre de tablette ou la liste effective des magasins change, Food Hub ferme la surveillance de l’ancienne affectation. Pendant cette vérification, seuls les responsables autorisés obtiennent l’adresse de la fenêtre et peuvent la piloter depuis Food Hub. Sur le mur, un responsable ouvre le portail officiel, vérifie le nom et l’adresse du restaurant, puis confirme le restaurant affiché. Food Hub accepte le premier signal reçu après la confirmation. Une observation déjà en transit peut avoir été lue sur le poste juste avant la confirmation. La réception d’une commande réelle se vérifie en cuisine. Une absence de signal après confirmation déclenche la règle hors ligne pendant les heures d’ouverture. Les changements de nom et le réordre de la même liste conservent le suivi. Changer uniquement de plateforme demande un nouveau signal du fournisseur. Un transfert déjà en attente conserve l’exigence de confirmation.

[Procédure de publication et de repli du relais](PLATFORM_SCREENS.md#changing-the-restaurant-assigned-to-a-screen). Une ancienne version du serveur ignore le marqueur de confirmation. Le repli dépend donc de l’état des affectations. La voix, les transferts et les comptes exercés sur cette branche sont simulés. L’acceptation terrain comprend toujours la commande dans la bonne cuisine et la réception sur la ligne commune.

— Codex · 2026-12-01


## 1er décembre 2026 — Changer la cuisine pendant qu’un relais envoie son état

Un écran déplacé vers une autre cuisine ou une autre plateforme conserve sa nouvelle affectation lorsqu’un rapport du relais était déjà en cours. Une instruction d’ouverture destinée au nouveau fournisseur attend le prochain rapport. Deux rapports simultanés se partagent une seule instruction de recharge. Si le gérant retire l’écran, un rapport déjà parti laisse la fiche supprimée. Le serveur peut attribuer une instruction même si sa réponse au relais se perd. Au redémarrage, le relais retrouve le portail ouvert grâce à l’affectation officielle. La recharge ponctuelle n’a pas d’accusé d’exécution du navigateur. Vérifier la fenêtre du relais avant de redemander cette recharge.

Le test local a utilisé deux processus et PostgreSQL 17 avec des écrans fictifs. Il a reproduit ces quatre cas avant le correctif, puis les a rejoués avec succès. Le serveur lit aussi les anciennes fiches. Aucune migration de données n’est nécessaire. En cas de repli, suspendre les modifications d’affectation le temps de remplacer les instances du serveur. L’ancien serveur peut écraser une modification concurrente. Le suivi de la réception en cuisine et des appels sur la ligne commune reste dans [la fiche de mise en service](https://github.com/takatakca/foodhubca/issues/46).

— Codex · 2026-12-01

## 1er décembre 2026 — Retrouver le portail après une réaffectation

Lorsqu’un écran passe de DoorDash à Uber Eats, le relais Web demande à Food Hub la plateforme affectée avant son premier signal. Après un redémarrage de l’agent, il retrouve le portail déjà ouvert dans le profil de cet écran. Si deux fenêtres marchandes de la même plateforme sont candidates, le mur demande une vérification sur le PC. Fermer la fenêtre étrangère permet de reprendre la lecture de l’autre. Si la fenêtre attendue est absente, utiliser **Page de connexion** depuis l’écran concerné, puis vérifier le restaurant et son adresse dans le portail.

Publier le serveur avant le relais. Le ZIP de **FoodHub-Comptes.exe** fournit l’application et le repérage des écrans. Sur un poste qui héberge le relais, mettre aussi à jour les scripts du kit identifiés par `kit.json` et les modules de l’agent du même commit. Garder les profils, `.env` et les fichiers `screen.json`. Pour le repli, restaurer d’abord les scripts et l’agent précédents, puis le serveur. Les anciens relais continuent de recevoir les commandes habituelles. Après un repli vers un ancien serveur, le démarrage retrouve les paramètres locaux d’installation. [Guide du relais Windows](../deploy/screens/windows/README-WINDOWS.md)

— Codex · 2026-12-01


Sur le PC qui héberge le relais, extraire **FoodHub-Comptes-Windows.zip**, ouvrir **FoodHub-Comptes.exe** et choisir **Retrouver mes écrans du relais**. Sélectionner la plateforme et l’identifiant de la succursale, puis **Afficher la fenêtre**. La recherche utilise également le lanceur de démarrage du relais pour retrouver un dossier personnalisé. Si plusieurs installations apparaissent, l’opérateur choisit la sienne. Le programme réaffiche le navigateur déjà ouvert pour cet écran. L’opérateur vérifie ensuite l’adresse et la succursale dans le portail officiel. Sur un nouveau poste, **Mes profils locaux** sert à préparer des sessions indépendantes. [Guide du programme Windows](../deploy/screens/windows/accounts/DEMARRER.txt)

Pour le service Web, Uber Eats Orders s’ouvre dans Chrome. DoorDash s’ouvre dans son portail marchand. Le portail partenaire Skip sert à la gestion du compte et Skip oriente la cuisine vers **Partner Live Orders** pour recevoir les commandes. Un compteur de notifications sur une page de gestion ne permet pas de dire si une commande attend. [Uber Eats Orders](https://merchants.ubereats.com/orders) · [DoorDash](https://merchant-portal.doordash.com/) · [Skip Partner](https://partners.skipthedishes.com/)

Le workflow **Windows restaurant accounts** produit le ZIP testé. Le propriétaire peut le publier depuis le workflow existant. Pour le changement de surveillance, publier d’abord le serveur et le mur, puis mettre à jour le relais. Pour revenir en arrière, rétablir le relais avant le serveur. Pour la preuve marchande, rapprocher une commande autorisée du ticket ou de la tablette de la cuisine et vérifier le reçu d’appel et l’attribution sur la ligne commune.

— signé : Codex @ cloud · 2026-12-01
## 2026-11-30 — Reprendre un accusé perdu pour un billet d’annulation Android

Le nouveau client enregistre un identifiant aléatoire avant de réclamer un billet d’annulation. Le serveur confirme à nouveau le même identifiant pendant 24 heures, pour la même commande, la même source et la même installation. Le signataire de la demande doit toujours avoir accès à cette cuisine. Une demande enregistrée sous l’inscription d’une tablette ne se reprend que sous cette inscription encore active. Une session individuelle seule reprend uniquement sa propre demande. La commande doit toujours être annulée et la tablette doit avoir réclamé le billet initial. La file GET reste compatible avec les anciennes versions et continue d’omettre les annulations déjà réclamées.

Android conserve la tentative avant l’envoi. Il rapproche ensuite cet accusé et le billet à imprimer dans une seule écriture persistante, y compris après redémarrage. Le délai local de deux heures reprend celui du bac d’impression. Une tentative périmée ou une réponse terminale sans confirmation va en revue de cuisine. Le numéro du billet reste visible à la reprise dans la cuisine autorisée. Les 33 tests JVM utilisent des commandes fictives.

La réservation temporaire de #287 et les anciens reçus sans identifiant restent distincts de cette confirmation. Une reprise ne rejoue ni le marquage cuisine ni l’événement historique. Le texte des nouveaux événements indique que la tablette a réclamé le billet. La sortie physique exige toujours une observation séparée. Un ancien serveur conserve ses réponses de réclamation ordinaires et ne confirme pas de nouveau une annulation déjà réclamée. Aucun changement de schéma.

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Garde des tablettes hors ligne

Une lecture interrompue des réglages pouvait rouvrir un magasin pendant une panne de tablette. La garde conserve désormais les pauses et décisions manuelles pendant cette interruption. Si les horaires sont indisponibles, un signal de retour de la tablette ou une désactivation explicite permet toujours de reprendre. Si les réglages sont illisibles, le formulaire propose de réessayer avant toute édition. Quatre cas reproduisaient le défaut sur la version en production. Les essais utilisent des cuisines et des connecteurs simulés. Le contrôle de la tablette, de la cuisine et de la ligne téléphonique réelle reste suivi dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Références et preuves des commandes importées de Clover

Les quatre rapports par commande gardent leurs colonnes. Pour un import Clover, les colonnes d’identifiants fournisseur restent vides. Le rapport de transactions conserve la référence affichée et le numéro de commande Clover. Le paiement de l’import porte la mention « Not verified ». Le rapport d’étapes omet l’acceptation que l’importateur déduisait de l’heure de création Clover.

Le détail FR/EN distingue l’import, la marque à confirmer, la demande d’impression et les événements reçus de la tablette. Le volet web distingue l’import, le paiement signalé par Clover et son marqueur d’impression. Le rapprochement d’une commande DoorDash exige encore le relevé marchand au niveau de la commande. [Observations dans #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7287580832)

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Commandes de vérification Clover dans l’historique Uber

L’enquête sur les anciennes commandes a identifié deux imports Uber provenant du test Clover intégré. Le correctif reconnaît les marqueurs produits par Food Hub avant l’import et conserve les commandes marchandes dont le code ressemble à un essai. Les anciens essais restent consultables avec leurs références et leur note. Les vues de vente, les opérations de cuisine et l’alerte de commande en attente écartent ces enregistrements. Le correctif ne nécessite aucune migration.

Les essais de régression utilisent une caisse et des commandes synthétiques. Le suivi de terrain conserve les preuves du test Clover et les conditions restantes pour une commande marchande jusqu’au ticket. [Enquête sur les trois commandes historiques](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7274659428)

— signé : Codex @ cloud · 2026-11-30

## Comptes restaurants sur le PC Windows

## 1er décembre 2026 — Vérifier le restaurant après une réaffectation

Si la cuisine, l’adresse de la fenêtre de tablette ou la liste effective des magasins change, Food Hub ferme la surveillance de l’ancienne affectation. Pendant cette vérification, seuls les responsables autorisés obtiennent l’adresse de la fenêtre et peuvent la piloter depuis Food Hub. Sur le mur, un responsable ouvre le portail officiel, vérifie le nom et l’adresse du restaurant, puis confirme le restaurant affiché. Food Hub accepte le premier signal reçu après la confirmation. Une observation déjà en transit peut avoir été lue sur le poste juste avant la confirmation. La réception d’une commande réelle se vérifie en cuisine. Une absence de signal après confirmation déclenche la règle hors ligne pendant les heures d’ouverture. Les changements de nom et le réordre de la même liste conservent le suivi. Changer uniquement de plateforme demande un nouveau signal du fournisseur. Un transfert déjà en attente conserve l’exigence de confirmation.

[Procédure de publication et de repli du relais](PLATFORM_SCREENS.md#changing-the-restaurant-assigned-to-a-screen). Une ancienne version du serveur ignore le marqueur de confirmation. Le repli dépend donc de l’état des affectations. La voix, les transferts et les comptes exercés sur cette branche sont simulés. L’acceptation terrain comprend toujours la commande dans la bonne cuisine et la réception sur la ligne commune.

— Codex · 2026-12-01


## 1er décembre 2026 — Changer la cuisine pendant qu’un relais envoie son état

Un écran déplacé vers une autre cuisine ou une autre plateforme conserve sa nouvelle affectation lorsqu’un rapport du relais était déjà en cours. Une instruction d’ouverture destinée au nouveau fournisseur attend le prochain rapport. Deux rapports simultanés se partagent une seule instruction de recharge. Si le gérant retire l’écran, un rapport déjà parti laisse la fiche supprimée. Le serveur peut attribuer une instruction même si sa réponse au relais se perd. Au redémarrage, le relais retrouve le portail ouvert grâce à l’affectation officielle. La recharge ponctuelle n’a pas d’accusé d’exécution du navigateur. Vérifier la fenêtre du relais avant de redemander cette recharge.

Le test local a utilisé deux processus et PostgreSQL 17 avec des écrans fictifs. Il a reproduit ces quatre cas avant le correctif, puis les a rejoués avec succès. Le serveur lit aussi les anciennes fiches. Aucune migration de données n’est nécessaire. En cas de repli, suspendre les modifications d’affectation le temps de remplacer les instances du serveur. L’ancien serveur peut écraser une modification concurrente. Le suivi de la réception en cuisine et des appels sur la ligne commune reste dans [la fiche de mise en service](https://github.com/takatakca/foodhubca/issues/46).

— Codex · 2026-12-01

## 1er décembre 2026 — Retrouver le portail après une réaffectation

Lorsqu’un écran passe de DoorDash à Uber Eats, le relais Web demande à Food Hub la plateforme affectée avant son premier signal. Après un redémarrage de l’agent, il retrouve le portail déjà ouvert dans le profil de cet écran. Si deux fenêtres marchandes de la même plateforme sont candidates, le mur demande une vérification sur le PC. Fermer la fenêtre étrangère permet de reprendre la lecture de l’autre. Si la fenêtre attendue est absente, utiliser **Page de connexion** depuis l’écran concerné, puis vérifier le restaurant et son adresse dans le portail.

Publier le serveur avant le relais. Le ZIP de **FoodHub-Comptes.exe** fournit l’application et le repérage des écrans. Sur un poste qui héberge le relais, mettre aussi à jour les scripts du kit identifiés par `kit.json` et les modules de l’agent du même commit. Garder les profils, `.env` et les fichiers `screen.json`. Pour le repli, restaurer d’abord les scripts et l’agent précédents, puis le serveur. Les anciens relais continuent de recevoir les commandes habituelles. Après un repli vers un ancien serveur, le démarrage retrouve les paramètres locaux d’installation. [Guide du relais Windows](../deploy/screens/windows/README-WINDOWS.md)

— Codex · 2026-12-01


Sur le PC qui héberge le relais, extraire **FoodHub-Comptes-Windows.zip**, ouvrir **FoodHub-Comptes.exe** et choisir **Retrouver mes écrans du relais**. Sélectionner la plateforme et l’identifiant de la succursale, puis **Afficher la fenêtre**. La recherche utilise également le lanceur de démarrage du relais pour retrouver un dossier personnalisé. Si plusieurs installations apparaissent, l’opérateur choisit la sienne. Le programme réaffiche le navigateur déjà ouvert pour cet écran. L’opérateur vérifie ensuite l’adresse et la succursale dans le portail officiel. Sur un nouveau poste, **Mes profils locaux** sert à préparer des sessions indépendantes. [Guide du programme Windows](../deploy/screens/windows/accounts/DEMARRER.txt)

Pour le service Web, Uber Eats Orders s’ouvre dans Chrome. DoorDash s’ouvre dans son portail marchand. Le portail partenaire Skip sert à la gestion du compte et Skip oriente la cuisine vers **Partner Live Orders** pour recevoir les commandes. Un compteur de notifications sur une page de gestion ne permet pas de dire si une commande attend. [Uber Eats Orders](https://merchants.ubereats.com/orders) · [DoorDash](https://merchant-portal.doordash.com/) · [Skip Partner](https://partners.skipthedishes.com/)

Le workflow **Windows restaurant accounts** produit le ZIP testé. Le propriétaire peut le publier depuis le workflow existant. Pour le changement de surveillance, publier d’abord le serveur et le mur, puis mettre à jour le relais. Pour revenir en arrière, rétablir le relais avant le serveur. Pour la preuve marchande, rapprocher une commande autorisée du ticket ou de la tablette de la cuisine et vérifier le reçu d’appel et l’attribution sur la ligne commune.

— signé : Codex @ cloud · 2026-12-01

## 30 novembre 2026 — Reprendre la connexion depuis le mur des tablettes

Pendant une coupure, le mur affiche l’heure de la dernière lecture, retire les compteurs et permet de réessayer, y compris en plein écran. Un panier Clover en cours peut reprendre après la coupure si la même cuisine et les mêmes magasins sont toujours affectés à l’écran. Le mur efface le brouillon si l’accès a été refusé ou si l’affectation a changé.

Sur le poste Windows qui héberge les applications, extraire le kit dans un dossier local. `Find-Screens.cmd` affiche les installations reconnues. `Check-Screens.cmd` enregistre l’inventaire local des processus et des ports du relais. Si plusieurs installations existent, choisir le dossier correspondant au poste. Garder le relevé dans le dossier privé du projet. [Guide du poste Windows](EXISTING_PC_RELAY.md)

Publier d’abord la console et Watchtower, puis mettre à jour l’agent sur le poste. Lorsqu’un portail ouvre sa fenêtre de connexion officielle, le relais suit la fenêtre au premier plan. Une fenêtre de connexion ouverte en arrière-plan peut rester ouverte après le retour au portail. Si le premier plan est indéterminé, le mur invite à vérifier la fenêtre sur le PC. Watchtower conserve alors l’incident de la cuisine et suspend les relances jusqu’à une nouvelle observation. Une perte du signal du relais déclenche toujours la surveillance hors ligne. Si un retour à la version précédente est nécessaire, rétablir d’abord l’agent du navigateur, puis Watchtower et la console. Le kit de diagnostic peut s’utiliser indépendamment de ces mises à jour. Pour accepter le parcours en restaurant, rapprocher une commande autorisée du ticket de la bonne cuisine et vérifier le reçu d’un appel sur la ligne commune.

— signé : Codex @ cloud · 2026-11-30 23:52 UTC

## 2026-11-30 — Retrouver le relais existant et préserver la connexion Android

Point d’entrée en production : [Magasins → Tablettes virtuelles](https://foodhub.on2go.ca/stores/screens). Le propriétaire a signalé une installation existante. Les enregistrements disponibles situent un essai du kit sur son PC Windows. Le nom du poste actuellement actif et les comptes effectivement ouverts restent à constater sur ce poste. Le kit Windows conserve des profils Chrome. Le mode Android héberge les applications marchandes dans des appareils virtuels persistants sur Linux.

Le repérage du kit Windows sur le poste existant est décrit dans [le guide du PC](EXISTING_PC_RELAY.md). Le relais Android laisse la connexion officielle se terminer lorsqu’il reconnaît le passage vers un onglet d’authentification Chrome. À la fin, le signal reprend l’état observé de l’application marchande. Confirmer ensuite, sur le relais autorisé, la succursale, le retour dans l’application et le reçu de commande de la cuisine prévue.

## 30 novembre 2026 — Reprendre la connexion depuis le mur des tablettes

Pendant une coupure, le mur affiche l’heure de la dernière lecture, retire les compteurs et permet de réessayer, y compris en plein écran. Un panier Clover en cours peut reprendre après la coupure si la même cuisine et les mêmes magasins sont toujours affectés à l’écran. Le mur efface le brouillon si l’accès a été refusé ou si l’affectation a changé.

Sur le poste Windows qui héberge les applications, extraire le kit dans un dossier local. `Find-Screens.cmd` affiche les installations reconnues. `Check-Screens.cmd` enregistre l’inventaire local des processus et des ports du relais. Si plusieurs installations existent, choisir le dossier correspondant au poste. Garder le relevé dans le dossier privé du projet. [Guide du poste Windows](EXISTING_PC_RELAY.md)

Publier d’abord la console et Watchtower, puis mettre à jour l’agent sur le poste. Lorsqu’un portail ouvre sa fenêtre de connexion officielle, le relais suit la fenêtre au premier plan. Une fenêtre de connexion ouverte en arrière-plan peut rester ouverte après le retour au portail. Si le premier plan est indéterminé, le mur invite à vérifier la fenêtre sur le PC. Watchtower conserve alors l’incident de la cuisine et suspend les relances jusqu’à une nouvelle observation. Une perte du signal du relais déclenche toujours la surveillance hors ligne. Si un retour à la version précédente est nécessaire, rétablir d’abord l’agent du navigateur, puis Watchtower et la console. Le kit de diagnostic peut s’utiliser indépendamment de ces mises à jour. Pour accepter le parcours en restaurant, rapprocher une commande autorisée du ticket de la bonne cuisine et vérifier le reçu d’un appel sur la ligne commune.

— signé : Codex @ cloud · 2026-11-30 23:52 UTC

## 2026-11-30 — Retrouver le relais existant et préserver la connexion Android

Point d’entrée en production : [Magasins → Tablettes virtuelles](https://foodhub.on2go.ca/stores/screens). Le propriétaire a signalé une installation existante. Les enregistrements disponibles situent un essai du kit sur son PC Windows. Le nom du poste actuellement actif et les comptes effectivement ouverts restent à constater sur ce poste. Le kit Windows conserve des profils Chrome. Le mode Android héberge les applications marchandes dans des appareils virtuels persistants sur Linux.

Le repérage du kit Windows sur le poste existant est décrit dans [le guide du PC](EXISTING_PC_RELAY.md). Le relais Android laisse la connexion officielle se terminer lorsqu’il reconnaît le passage vers un onglet d’authentification Chrome. À la fin, le signal reprend l’état observé de l’application marchande. Confirmer ensuite, sur le relais autorisé, la succursale, le retour dans l’application et le reçu de commande de la cuisine prévue.

Dans la première version du localisateur, la rubrique « Retrouver le relais Windows » permettait à un gestionnaire de télécharger trois fichiers. Le kit décrit ci-dessus y ajoute le relevé local. Le navigateur de test a obtenu l’archive en français et en anglais. Le serveur a retourné 403 au compte opérateur. Le [test Windows PowerShell 5.1](https://github.com/takatakca/foodhubca/actions/runs/46518810662) exerce le double-clic et le cas où Windows interdit l’exécution. L’installation du restaurant reste à observer sur son propre poste.

Le relais Android distingue désormais les notifications actives et une lecture impossible. Un incident déjà ouvert reste en attente pendant l’interruption. Une lecture positive doit de nouveau satisfaire le délai avant une relance. Publier la console et le service d’alertes avant de mettre à jour l’agent du relais afin qu’ils interprètent le signal de lecture interrompue. Une lecture à zéro clôt l’incident.

— Codex · 2026-11-30

## 2026-11-30 — Enregistrer les cuisines d’un membre de l’équipe
Dans Réglages → Équipe, modifier le profil conserve les cuisines existantes. Le formulaire indique les affectations devenues indisponibles. Une sélection invalide laisse la fiche intacte. Si une autre personne a changé les cuisines pendant l’enregistrement, actualiser la liste avant de reprendre. Un gérant limité peut modifier les membres dont toutes les cuisines relèvent de son équipe.
Les vérifications locales utilisent des membres et des cuisines fictifs. Reprendre par la CI et la revue du propriétaire sur la branche `fix/validate-team-kitchens`.
## 2026-11-30 — Délai de lecture des commandes web Clover
Le délai réseau du miroir web couvre la lecture du JSON après les en-têtes. Un corps expiré conserve le point de reprise. Le miroir peut encore relire une commande déjà ouverte, puis récupérer une commande en attente au prochain passage. Si le détail indique HTTP 404 et que la liste n’a pas confirmé l’accès, la réponse de vérification du jeton doit maintenant contenir un tableau valide. Les clients du lecteur Clover standard, dont le parcours MEV, conservent leur comportement. Les réponses HTTP 429 continuent de suivre le délai Clover et le nombre maximal de tentatives existants.
Les tests utilisent des réponses synthétiques différées et vérifient le délai, le curseur, la confirmation d’un remboursement, la protection contre une suppression non vérifiée et la reprise après un HTTP 429. La réception marchande et la sortie du ticket restent dans la [checklist #46](https://github.com/takatakca/foodhubca/issues/46).
— signé : Codex @ cloud · 2026-11-30 07:49 UTC
## 2026-11-30 — Notifications Clover Online pendant une lecture de catalogue incomplète
Les notifications de commande réutilisent le contrôle du rattrapage périodique. Si un type de commande ou un moyen de paiement dépend d’un catalogue Clover illisible, la notification laisse cette commande en attente et poursuit le traitement des autres commandes. La prochaine notification peut relire la commande. Le rattrapage périodique conserve sa position jusqu’à la reprise. Une commande déjà reconnue comme créée par Food Hub ou issue d’une plateforme garde cette attribution. Les libellés déjà présents dans le détail permettent de poursuivre.
Sur la base de #289, deux simulations reproduisent une commande web ignorée malgré le retour du catalogue, puis une commande de plateforme classée à tort comme commande web. Les essais couvrent aussi le traitement d’une autre commande de la même notification, les répétitions et l’absence d’écriture vers Clover. Les essais marchands et la preuve de réception en cuisine restent dans la [checklist #46](https://github.com/takatakca/foodhubca/issues/46).
— signé : Codex @ cloud · 2026-11-30 07:38 UTC
## 2026-11-30 — Reprise des commandes web Clover après une lecture plafonnée
Le miroir fixe la fin de la période et mémorise les intervalles qui restent à lire. Une réponse pleine déclenche une division de l’intervalle. Une réponse plus courte valide couvre cet intervalle. Le curseur historique avance après couverture de toute la période et conserve deux minutes de recouvrement. L’opération conditionnelle protège le point de reprise et le curseur si deux passages se chevauchent. Le rapport de synchronisation indique quand l’import continue au prochain passage. Les commandes déjà ouvertes sont relues quand une autre plage échoue.
Les essais simulent la 501e commande, la reprise après un échec de lecture, le catalogue indisponible, l’écriture concurrente du point de reprise, les doublons et l’horodatage unique à pleine capacité. Clover documente les filtres de date répétés et la limite v3 de 1 000. Si une milliseconde remplit encore cette limite, le miroir garde son curseur et signale le cas. Le rapprochement des commandes qui précèdent un ancien curseur et la preuve d’un ticket en cuisine restent suivis dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46). [Filtres Clover](https://docs.clover.com/dev/docs/applying-filters) · [Limites de pagination](https://docs.clover.com/dev/docs/paginating-elements)
## 2026-11-30 — Vérification des pauses et alertes lors du repli
La PR #286 fournit un inventaire SQL en lecture seule et la procédure de repli pour les tablettes. Sept essais isolés sur l’image officielle ont comparé les demandes de réouverture et d’appel avec l’état réellement conservé en base. Seul l’essai sans déclencheur actif, avec les deux sorties bloquées, a conservé la pause et son épisode pendant toute la période observée. Le propriétaire doit rapprocher les affectations des appareils, les pauses et les incidents avant de réactiver le traitement. [Procédure](RELEASE_GHCR_COOLIFY.md) · [Résultats](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7289773634)
## 2026-11-30 — Résultat de la publication des horaires
Dans Restaurants → Horaires, le bilan sépare les magasins confirmés, en attente, sans envoi, bloqués et en erreur. Il indique aussi les marques sans résultat ou laissées de côté quand la publication est interrompue. Les demandes d’API et les protections des magasins suivent le parcours existant.
Sur `94ead38`, 18 scénarios Chromium FR/EN, 2 315 tests locaux, la compilation et les trois contrôles GitHub ont réussi. Un magasin protégé a été exercé avec l’API locale et n’a produit aucun envoi fournisseur. Vérifier la CI de la tête et rejouer les scénarios sur le candidat assemblé avant la revue propriétaire de [la PR #300](https://github.com/takatakca/foodhubca/pull/300). La réception d’horaires par les plateformes réelles reste à confirmer.
## 2026-11-30 — État du relais dans le mur des écrans
La grille compacte et les onglets associent une description accessible à chaque écran. Elle indique l’état du relais et la cuisine configurée. L’écran agrandi précise visuellement « Relais en ligne ». Une mise à jour du signal conserve le nom de l’onglet et le focus clavier.
La réconciliation avec `711b433` conserve les parcours d’accessibilité des formulaires publics et les contrôles clavier des tarifs. Les 144 tests ciblés des écrans, du site public et des demandes d’inscription passent. Vérifier la CI du SHA réconcilié avant la revue propriétaire.
Le scénario Chromium de `npm run verify:a11y` exerce 16 écrans fictifs dans deux cuisines en français et en anglais. Il vérifie les descriptions calculées par le navigateur, la sélection clavier et la mise à jour du bon onglet. Le jumelage des comptes marchands avec les cuisines physiques reste suivi dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Billets de commande dans ON2GO Hub Desktop 0.1.2
Le client ouvre le billet marketplace, direct ou de miroir Clover dans une fenêtre attachée à la console et garde la session active. Il conserve le mode d’aperçu et le choix de copie fiscale. Une seconde ouverture du même billet sélectionne la fenêtre existante. La page de billet reste responsable de l’impression et des protections fiscales.
Dans les articles d’une commande directe ordinaire, « Billet 80 mm » ouvre le billet de cette commande. Une commande en attente de paiement reste retenue. Lorsqu’une facture relève du MEV, le panneau fiscal propose les actions applicables.
Pour une remise de sac Too Good To Go, si le navigateur bloque ou ferme la fenêtre initiale, un lien permet de rouvrir le billet de la vente déjà enregistrée. Le restaurateur peut ainsi remettre la facture après impression sans saisir la vente une seconde fois.
Un essai sur Electron Linux 45.4.1 a reproduit le clic bloqué sur l’ancienne version en français et en anglais. Sur le correctif, la fenêtre partage la session de commandes, garde le filtre des commandes planifiées, refuse les autres ouvertures et revient à la commande après fermeture. Une redirection non permise affiche un avertissement dans la langue choisie. Les données et la navigation étaient simulées, sur un réseau isolé. Les factures électroniques et les autres liens externes s’ouvrent à partir du navigateur système. La validation du paquet Windows et celle du vrai poste marchand suivent les étapes de la [liste maîtresse](https://github.com/takatakca/foodhubca/issues/155).
## 2026-12-01 — Rapprocher un écran réaffecté avec sa tablette
La [procédure sur le PC](EXISTING_PC_RELAY.md#verify-the-16-observed-screen-and-tablet-pairs) indique comment comparer le portail observé au fournisseur courant de Food Hub. Un relevé ancien qui contient seulement la plateforme d’installation doit être repris sur le poste. Après un changement de cuisine ou de magasin, confirmer le restaurant puis observer de nouveau le créneau et la tablette. Les anciens relevés conservent leur date et leur attribution. Les essais utilisent des installations et des témoins fictifs. Les commandes et les appels réels sont toujours suivis dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Relevé du PC existant et des tablettes
Le mode de relevé Windows et le comparateur local documentés dans [la relève du poste](EXISTING_PC_RELAY.md#verify-the-16-observed-screen-and-tablet-pairs) rapprochent les paires observées, les deux inventaires de console et les signaux récents. Le relevé se fait sur le poste et dans le compte qui héberge déjà les écrans. Les essais de régression emploient des données fictives. Le relevé du PC réel, la réception en cuisine et l’appel restent à vérifier dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Pause et réouverture manuelles Skip
Les écrans Restaurants et Cuisine distinguent l’acceptation HTTP 202 d’un statut Skip observé. Les deux routes manuelles préservent l’état, la provenance et l’ancienne échéance. La feuille Cuisine conserve ses exclusions de sécurité. La commande explicite du gérant dans Restaurants reste disponible pour une liaison « Ne pas toucher », conformément au réglage. Food Hub garde la demande en attente séparément et utilise une notification Skip plus récente, explicite et de la bonne liaison pour résoudre l’état demandé. La notification atteste l’état à cet instant. JET ne renvoie aucun identifiant permettant d’attribuer cet état à un PUT en particulier. JET gère l’échéance de la pause minutée à partir de `onlineAt`.
Une demande concurrente est bloquée pendant l’envoi. Une répétition à durée identique réutilise l’acceptation en attente. Une durée différente attend un état vérifiable. Une instruction contraire peut être envoyée explicitement après la réponse ou l’expiration du délai d’envoi. Vérifier d’abord l’état du magasin dans Skip en cas de réponse perdue, de délai expiré ou de résultat inconcluant. Les tâches automatiques respectent cette demande manuelle et leurs chemins historiques restent en place pour les magasins sans demande manuelle en attente. Une tâche ayant déjà envoyé une demande avant la nouvelle instruction peut encore avoir un effet chez JET. Sa réponse ne remplace pas l’intention manuelle plus récente.
Le suivi du temps de préparation et la capture du menu Skip réappliquent leurs seules données sur la liaison courante si une autre écriture a eu lieu. La modification d’une liaison lue avant la demande répond 409 et invite à actualiser. Une création qui entre en concurrence avec une nouvelle liaison ne remplace pas celle-ci.
**Repli** — Avant de redémarrer une version antérieure qui ignore les demandes manuelles enregistrées, le propriétaire doit arrêter les écritures JET. Le réglage existant `LIVE_CONNECTORS_GLOBAL_ENABLED=false` arrête les écritures des connecteurs, y compris le minuteur et les reprises JET. Vérifier dans Skip son état et son échéance réellement en vigueur pour chaque liaison concernée, puis réconcilier l’ancienne échéance Food Hub et les reprises en attente avant de réactiver les écritures. L’ancienne échéance reste enregistrée tant que l’état demandé est inconnu. Aucun exercice marchand réel n’est requis pour le test de ce correctif.
## 2026-11-30 — Libellés accessibles du code de connexion
Les six champs du code de connexion utilisent la langue sélectionnée sur la page. Sur le build publié `42ab0a4`, les deux parcours anglais annonçaient encore « Chiffre » dans Chromium. Le même contrôle passe avec des comptes fictifs en français et en anglais, par courriel et par texto. Le test utilise les routes de connexion de l’application et les services simulés en boucle locale. Il vérifie aussi le retour au premier champ après un code invalide, puis l’ouverture de session du gérant de test.
La branche `fix/bilingual-login-code` reste locale pour revue. Rejouer `FOODHUB_A11Y_PAGES='sign-in code' npm run verify:a11y` sur un build du commit exact avant publication. Le client Windows charge cette même page. Les essais sur le poste marchand et la distribution signée restent suivis dans [#155](https://github.com/takatakca/foodhubca/issues/155).
## 2026-11-30 — Actualiser les demandes dans la file propriétaire

## 30 novembre 2026 — Retrouver le reçu d’un appel de cuisine

Dans Alertes, le propriétaire peut ouvrir un incident, consulter ses reçus d’appel et vérifier le statut d’une demande déjà acceptée par le fournisseur. Le résultat final et l’heure de sa vérification restent associés au reçu exact. Une ligne occupée, un appel sans réponse et un appel terminé apparaissent distinctement. L’acquittement de l’incident par une personne reste une observation séparée. Après publication, consulter un reçu de la cuisine concernée et comparer le résultat avec l’observation de l’équipe selon [#46](https://github.com/takatakca/foodhubca/issues/46).

## 30 novembre 2026 — Premier appel par cuisine

Dans Réglages → Alertes, le propriétaire peut simuler la relève de toutes les cuisines actives. La vue indique la ligne commune, le numéro de la cuisine ou l’absence de destination utilisable. Elle compte les numéros distincts après normalisation et présente séparément les trois règles de relève et l’état de configuration du service vocal. Une erreur de lecture apparaît comme inconnue. Le contrôle respecte les restrictions de compte et ne transmet aucun appel.

Dans le même lot, une alerte de réception indique désormais l’heure de la dernière activité locale et le nombre de magasins dont l’ouverture est prévue. Un essai, une saisie sur écran ou un import Clover peuvent produire ce signal. Au passage suivant, Watchtower corrige le diagnostic actif en conservant son acquittement, son niveau et son historique. Les incidents archivés conservent leur texte d’origine.

Après revue et publication par le propriétaire, ouvrir la simulation avec les réglages enregistrés. Pour la preuve de réception, suivre l’essai autorisé dans [#46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-12-01 — Test de session RC10
Le test RC10 modifie systématiquement un octet de sa signature synthétique, comme le test de parité existant. Le contrôle couvre toujours le rejet du témoin invalide, l’expiration et la distinction entre sessions et appareils. Reprendre la vérification d’intégration sur le commit corrigé.

Réglages → Demandes de restaurants permet de relire la file sans quitter la page. La recherche, le filtre et les notes en cours de saisie restent disponibles. Un échec de lecture garde les derniers résultats. L’écran distingue une adresse de soutien manquante d’un service d’envoi non configuré. Dans les deux cas, le propriétaire peut consulter et traiter les dossiers enregistrés.

La route d’actualisation lit les dossiers et les deux indicateurs de configuration. Le premier enregistrement de la demande reste le seul déclencheur des avis. Après la revue de la PR #275, vérifier l’aperçu hébergé protégé puis le suivi avec une boîte autorisée.

— signé : Codex @ cloud · 2026-11-30

## 2026-11-30 — Vérifier le jumelage, le ticket et le parcours clavier avant publication

La PR #275 précise le rôle de la tablette de la plateforme avant la mise en service et en cas de commande manquante. Les consignes publiques FR/EN demandent de vérifier la caisse, l’écran et le billet de la cuisine prévue. L’en-tête des pages publiques laisse aussi voir le contrôle atteint avec Maj+Tab, même lorsque la navigation occupe plusieurs lignes. Après revue, vérifier ces parcours et l’inscription sur l’aperçu hébergé protégé. Le rapprochement des comptes, la réception sur appareils et les appels restent suivis dans [#46](https://github.com/takatakca/foodhubca/issues/46).

## 2026-11-30 — Reprise d’une demande d’inscription

Un essai Chromium sur PostgreSQL a reproduit le défaut de la réponse perdue. La première tentative était enregistrée et ses courriels acceptés. Le clic sur « Réessayer » créait alors un second dossier. La PR #275 réutilise maintenant un identifiant de demande et effectue une insertion atomique. Une reprise identique conserve les notes et le statut déjà saisis par le propriétaire. Le circuit ON2GO et les formulaires plus anciens gardent leur contrat. [Essai du suivi propriétaire](https://github.com/takatakca/foodhubca/pull/275#issuecomment-7275627602)

— signé : Codex @ cloud · 2026-11-30

## 2026-11-29 — Public merchant signup

The French and English Food Hub landing and pricing pages link to a merchant signup form. Submissions enter the existing owner-only restaurant lead queue. A Food Hub signup requires durable storage in production. The public form confirms receipt of an application. Keep marketplace publication and provider activation behind the existing approval process. After the owner releases the change, check the exact deployed SHA, both locale routes and the approved merchant follow-up path. Physical order, screen and provider proof is tracked in [issue #46](https://github.com/takatakca/foodhubca/issues/46).


## 2026-11-30 — Réservation du ticket Android et état de la commande

La tablette peut reprendre une réservation provisoire après un délai réseau ou une interruption. Food Hub relit la commande, son état et sa cuisine avant de confirmer le ticket. La file et un éventuel repli continuent à lire la marque de confirmation existante. Une annulation détectée à la relecture ne provoque ni ticket principal ni ticket d’annulation pour cette tentative. Si deux demandes atteignent la confirmation, une seule obtient la marque et l’autre relit la file.

Les essais simulés couvrent les commandes de plateforme et les commandes directes, l’interruption, le conflit, l’échec de lecture et les marques de confirmation antérieures. Le ticket et les annulations qui suivent l’envoi à l’imprimante restent à vérifier avec la tablette physique dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Lectures incomplètes dans le miroir Clover web
Le miroir conserve une commande ouverte quand un détail Clover retourne un corps illisible ou une référence différente. La vérification de référence s’applique également après le repli d’expansion. Un HTTP 404, un événement DELETE et un remboursement de la commande correspondante continuent de mettre à jour le miroir. Une page de liste sans tableau de commandes produit une erreur et garde le curseur pour la prochaine lecture.
Les essais simulés couvrent les deux chemins, interrogation périodique et notification, ainsi que les annulations et remboursements explicitement confirmés. Une cinquième page complète peut toujours laisser des commandes anciennes hors de la zone de recouvrement. La reprise paginée demande une validation du tri fournisseur et de la progression durable. La preuve marchande reste suivie dans [la checklist #46](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Demande d’étiquettes Clover et couverture vérifiée
Connexions conserve la réponse de la demande d’étiquettes et recharge la couverture du même marchand après la réponse de Clover, y compris après une erreur partielle. L’étiquette choisie reste sélectionnée tant qu’elle est disponible pour ce marchand. Si la lecture échoue, les anciennes données et le bouton d’attribution sont masqués jusqu’à une nouvelle lecture. Le journal d’activité consigne les demandes acceptées par Clover. La sortie du ticket reste à observer pendant un essai autorisé dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).
Les scénarios simulent notamment une réponse HTTP 200 sans nouvelle couverture, un deuxième lot refusé après 100 articles et une relecture indisponible. Le parcours d’écriture et l’autorisation du propriétaire sont conservés.
## 2026-11-30 — Restauration sur une cible vide
La procédure de la PR #286 décrit la restauration des données, des rôles et des photos, puis leur lecture par Food Hub sur une cible neuve. Quatre tests isolés sur `42ab0a4` et `cfaa2da` ont confirmé que la minuterie de surveillance et de reprise démarre dès le lancement même si la synchronisation et les connecteurs sont désactivés. Le guide précise le réglage qui la désactive pour l’exercice. Le suivi de la restauration et les preuves de production restent dans le carnet de lancement. [Procédure](RELEASE_GHCR_COOLIFY.md) · [Suivi de lancement](https://github.com/takatakca/foodhubca/issues/155)
— signé Codex @ cloud · 30 novembre 2026
## 2026-11-30 — Livraison native Coolify et preuves de publication
Le guide de publication distingue la CI du commit, l’image GHCR épinglée et le conteneur construit par Coolify. La procédure GitHub Actions de déploiement d’octobre reste historique. Le propriétaire conserve la fusion, la publication et le rollback par la ressource native existante. [Guide de publication](RELEASE_GHCR_COOLIFY.md)
Le contrôle public a confirmé `42ab0a4e477c99bf4ae53a3cfa1dc496f97ca439`. Le rollback d’image a été répété sur PostgreSQL jetable. La preuve de la ressource native, de la sauvegarde restaurable et des opérations marchandes reste suivie dans #46. [Checklist marchande](https://github.com/takatakca/foodhubca/issues/46)
## 2026-11-30 — Demandes d’impression Clover dans les commandes en cours
Le message après saisie d’une commande depuis un écran et le détail d’une commande payée par lien indiquent que la demande d’impression a été envoyée à Clover. Les champs historiques et la déduplication de l’envoi sont conservés. Le libellé de l’historique des commandes est déjà proposé dans le correctif archivé `2b5cc8a`. La preuve du ticket à la cuisine est suivie dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).
## 2026-11-30 — Sélection des reprises automatiques Clover
Le balayage sélectionne au plus 500 reprises dues, de la plus ancienne échéance à la plus récente. Les commandes déjà reçues par Clover, sans échéance valide ou dont l’échéance est future ne prennent pas de place dans ce lot. La reprise relit la commande avant de travailler et conserve les contrôles de confirmation, de liaison et de date limite. Une reprise expirée conserve le signal de revue existant.
Le test reproduit le problème sur le SHA de production `42ab0a4e` avec des fournisseurs fictifs. La configuration marchande, les données de production et le schéma restent inchangés. Si le travail archivé de #265 est repris, inclure sa propre échéance DoorDash protégée dans la sélection sans exposer cette échéance aux anciennes versions.
## 2026-11-30 — Montréal midnight in the end-to-end fixtures
When the simulated Clover report rolls into a new day, the mock excludes dated payments before the requested `createdTime` bound. The synthetic payment without a tender is dated from its injected order, so the same-day checks still verify exclusion by order ID. Both Too Good To Go bag dates come from the accepted webhook order's persisted timestamp, even when the date changes before later tests run.
The first verification attempt for #278 returned the prior-day Clover fixture after midnight. The first image attempt for #275 showed the same Clover mismatch and a duplicate bag date. Both boundary checks failed against the original fixture and pass with the correction, including the spring daylight-saving case. The exact compiled verification result belongs in the review record. [#278 verification](https://github.com/takatakca/foodhubca/actions/runs/46356110168) · [#275 image](https://github.com/takatakca/foodhubca/actions/runs/46356239401)
This branch changes the mock, test scenarios and continuity notes. Merchant data, connector behavior and the deployed application are outside this change.
## 2026-11-30 — Parcours des commandes sur téléphone
Dans Écrans des plateformes, les états DoorDash, Uber Eats et Skip sont regroupés dans une liste qui se replie sur les petits écrans. Le nom de variable dans l’avertissement du serveur relais peut aussi passer à la ligne à 320 px. La vérification Chromium couvre la page à cette largeur et aux tailles téléphone et ordinateur habituelles. Les données de vérification sont fictives.
## 2026-11-30 — Reprise concurrente du même reçu webhook
Deux demandes simultanées peuvent viser le même reçu. Food Hub réserve une tentative en comparant l’état lu et conserve le résultat de la tentative qui détient le reçu. Une reprise d’un traitement interrompu obtient sa propre identité. Une réponse tardive ne peut plus remplacer son résultat. Les reprises autorisées, les délais des commandes et les périmètres de cuisine restent en vigueur. Le refus après échec d’écriture vérifie la version du reçu. Le nettoyage vérifie l’état terminal et l’âge au moment de supprimer le lot.
Le contrôle s’applique au même reçu. La relance de deux lignes distinctes dans les avis non interprétés crée toujours deux reçus. Si une réception concurrente observe une écriture encore au stade « reçu » avant que son auteur ne la marque refusée, la course de confirmation fournisseur existe toujours. Le changement ne crée pas de transaction avec le fournisseur et ne retire pas un appel déjà envoyé par une ancienne tentative. Les essais isolés n’utilisent aucune plateforme marchande.

— signé : Codex @ cloud · 2026-11-30

## 2026-11-29 — Portée de lecture du statut Uber pendant la synchronisation

Sur `cab173a`, une application fictive disposant de `eats.store` seul ne pouvait pas lire le statut périodique. Food Hub demandait deux ensembles plus larges de portées, tous deux refusés par le fournisseur simulé. La lecture programmée du statut utilise maintenant le jeton `eats.store` déjà employé pour la vérification manuelle. L’activation et les écritures restent sur leur chemin de jeton et leurs garde-fous existants. [Référence Uber](https://developer.uber.com/docs/eats/references/api/v1/get-eats-stores-storeid-status)

Les 114 essais ciblés couvrent le refus au niveau de l’application une fois par passage, la conservation des derniers statuts, le jeton statique, les portées explicitement omises et la continuité de DoorDash et des magasins relayés. Les essais utilisent des fournisseurs fictifs. Les permissions accordées au compte, l’identité des cuisines et la réception de commandes restent à vérifier dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-29

## 2026-11-29 — Démarrage de la passerelle des écrans

La passerelle Docker peut lire ses deux fichiers JavaScript en tant qu’utilisateur `node` même si les fichiers sources sont en mode `0600`. L’image de base échouait avec `EACCES` dans ce cas. L’image corrigée a démarré avec les mêmes modes et a acheminé les seize routes simulées en réseau isolé. L’accès anonyme et un identifiant absent ont été refusés. L’intégration réelle des plateformes, les tablettes physiques et l’installation sur le serveur restent à vérifier dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

L’agent Web a reproduit le même refus. Avec les scripts appartenant à `node`, le conteneur a démarré et a transmis un signal signé au service de test local. L’essai a installé hors ligne l’archive officielle de Playwright Core 1.56.1, dont l’empreinte SHA‑512 correspond au fichier de verrouillage. Le registre npm en ligne a été bloqué par la chaîne de certificats du bac à sable. La commande npm existante reste en place. Les 36 essais ciblés sont passés.

— signé : Codex @ cloud · 2026-11-29

## 2026-11-29 — Réservation du premier appel Watchtower

La PR #277 intègre `711b433` après les fusions #275 et #276. La réconciliation manuelle porte sur les deux journaux et conserve leurs entrées. Attendre la vérification du SHA exact avant revue du propriétaire.

Sur `cab173a`, un essai signé avec PostgreSQL isolé a enregistré la réservation, puis perdu sa réponse avant le premier appel. La version déployée a ensuite fermé l’attente sans appel ni reçu. Le correctif donne un identifiant unique à chaque réservation. Si la réponse se perd avant l’envoi, Watchtower tente de supprimer uniquement la réservation exacte de cette tentative, puis réessaie au prochain passage. Les 44 essais ciblés couvrent la reprise, la conservation des anciennes réservations ou des réservations concurrentes, l’échec du nettoyage et une réponse téléphonique incertaine après envoi. L’attribution reste liée à la cuisine de l’incident et au numéro partagé configuré.

La reprise dépend de l’accès à la base pendant le nettoyage. Un arrêt du processus entre la réservation et l’envoi, ou un échec du nettoyage avec une réservation persistante, peut encore exiger une vérification manuelle. Les essais locaux utilisent des données fictives. L’origine du cas en cuisine et la réception réelle de l’appel restent à établir dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-29

## 2026-11-29 — Dernier avis de statut Skip daté

Sur `cab173a`, un essai signé avec un magasin fictif a montré qu’un avis d’ouverture retardé pouvait effacer une mise hors ligne plus récente. Un second essai a reçu HTTP 400 pour le format JET Connect publié avec `restaurantID`, `status`, `reason` et `happenedAt`. Le changement accepte ce format et les avis historiques par service. Il confirme les avis valides en renvoyant le contenu reçu. Les avis documentés incomplets et les formats mélangés sont refusés avant toute mise à jour. [Schéma JET Connect](https://uk.api.just-eat.io/docs/openapi.yaml)

Food Hub compare l’heure des deux formats en tenant compte du fuseau et de toutes les fractions de seconde. Lorsque l’avis enregistré porte une date reconnue, il conserve son statut si un avis valide porte une date plus ancienne, égale ou absente. La comparaison des avis historiques enregistrés utilise leur date d’origine même s’ils contiennent des champs supplémentaires. Les avis historiques sans date reconnue restent applicables avant la première date reconnue.

La mise à jour conditionnelle conserve les changements concurrents sur le même magasin et abandonne l’avis si la liaison change. Elle conserve les indicateurs de protection du menu. Les 100 essais ciblés utilisent des avis signés et des comptes fictifs. Ils couvrent les deux formats, les écritures concurrentes et les changements de cuisine, de marque ou de caisse. Le rapprochement de la liaison Skip, le format envoyé par le compte marchand et le parcours réel restent suivis dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-29

## 2026-11-28 — Liaison modifiée pendant un débranchement Uber

Lorsque Uber accepte le débranchement, Food Hub vérifie la liaison et l’état Uber enregistré avant de mettre à jour le magasin. Une nouvelle liaison ou une confirmation plus récente reste intacte, même si le magasin n’était pas lié au départ. L’écran garde le gestionnaire inconnu jusqu’à une nouvelle vérification Uber. L’activation, la vérification et le débranchement se font une action à la fois. Le résultat d’un magasin reste affiché quand une autre liaison change. Les autres données enregistrées en parallèle restent présentes. Le groupe de magasins du compte Uber et l’interrupteur des écritures restent nécessaires. Un compte limité à des cuisines doit avoir une liaison autorisée avant toute demande. Les essais utilisent des sessions et commerces fictifs et ne contactent aucun fournisseur.

— signé : Codex @ cloud · 2026-11-28

## 2026-11-26 — Paiement Clover après déplacement d’une liaison

La réconciliation locale de #183 sur `86d190c` conserve les références par magasin de #178 pour la saisie, la reprise, l’import et le paiement Clover. Les 161 essais ciblés couvrent aussi le règlement et l’impression sur la caisse confirmée et le contrôle manuel d’une liaison Uber Eats. Les réponses des fournisseurs sont simulées. La CI du SHA réconcilié et la réception marchande restent à vérifier avant publication.

La paire caisse et commande confirmée reste stable dans les événements et la lecture Suite. La note de facture Clover, quand elle est activée, utilise aussi la caisse confirmée si la liaison a changé. Le repli historique garde la liaison courante pour une commande sans caisse enregistrée. Deux tests reproduisent les destinations erronées avec des fournisseurs simulés. Sur `b59c904`, 133 tests ciblés, TypeScript et ESLint passent.

La cuisine enregistrée sur la commande peut marquer la remise au livreur et la commande terminée. Si la liaison actuelle désigne une autre cuisine, Food Hub affiche un paiement Clover en attente. Le contrôle intervient avant la recherche du type de paiement et l’envoi à Clover. Pour une commande déjà terminée, vérifier le paiement sur la commande de la caisse Clover d’origine et l’enregistrer dans Clover si nécessaire. Le contrôle compare les deux cuisines lorsqu’elles sont connues. La preuve marchande reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

À la création ou au rattachement d’une commande Clover retrouvée, Food Hub enregistre la caisse confirmée avec l’identifiant de commande. Le règlement utilise cette caisse si la liaison change de caisse dans la même cuisine. Les anciennes commandes sans caisse enregistrée suivent la liaison actuelle ou la caisse par défaut configurée. Elles nécessitent une vérification sur la caisse d’origine après un remplacement. Les essais simulés couvrent le changement de caisse, la caisse OAuth approuvée, le rattachement et le contrôle de cuisine.

L’impression à l’arrivée, le déclenchement planifié et la réimpression utilisent aussi la caisse confirmée. Une caisse devenue inaccessible produit une erreur d’impression sur la commande. Les essais sur `cdde075` couvrent ces trois parcours avec des réponses Clover simulées, ainsi que la réimpression d’une commande historique. Les 193 tests ciblés, TypeScript et ESLint réussissent.

L’annulation et la relève vers la tablette Skip ferment la commande sur la caisse qui l’a confirmée. Si cette caisse diffère de la caisse configurée, Food Hub y vérifie l’identifiant et le titre avant de demander une modification. Lors d’un envoi concurrent, la copie excédentaire est retirée de la caisse qui l’a créée. Une même référence sur deux caisses distingue toujours deux copies lorsque les deux caisses sont confirmées. Les 117 tests ciblés utilisent des réponses Clover simulées.

Si l’annulation arrive pendant le premier envoi, Food Hub ferme la commande sur la caisse confirmée avant impression. L’arrêt s’applique aussi lorsque l’acceptation automatique est désactivée. Quand Clover renvoie un échec après l’annulation, la relève vers la tablette Skip est abandonnée. Les trois scénarios reproduisaient l’erreur avant correction. Sur `df03fc9`, les 136 tests ciblés, TypeScript et ESLint réussissent avec des fournisseurs simulés.

## Diagnostic des étiquettes d’impression Clover

La vérification dans Réglages → Canaux lit les pages d’étiquettes et d’articles du marchand. Une réponse incomplète, en erreur ou répétée interrompt le diagnostic et l’affectation. Le résultat affiché porte sur les étiquettes configurées. La confirmation de réception du ticket et la preuve d’appel sont suivies dans [la checklist marchande](https://github.com/takatakca/foodhubca/issues/46). La branche part de #178 et suit la [file de publication](https://github.com/takatakca/foodhubca/issues/155).

— Codex @ navigateur marchand · 2026-11-27

## 2026-11-26 — Arrivée des commandes Uber Eats par Clover

Quand Uber Eats est configuré via Clover, Food Hub conserve les nouvelles notifications Uber directes et les commandes directes ou relayées encore en file pour vérification. La reprise manuelle applique la même règle. La récupération ne consulte plus les nouvelles commandes côté Uber. L’import natif lit les commandes chez Clover, et les annulations et états des commandes directes déjà reçues continuent d’être traités.

Les essais signés couvrent les notifications ordinaires et planifiées, les entrées déjà normalisées, la reprise, l’import natif Clover et les annulations antérieures. Les preuves de réception réelle restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Numéro de commande saisi à partir d’un écran

La saisie manuelle distingue désormais deux commandes qui portent le même numéro affiché dans deux magasins. Saisir deux fois le même numéro pour le même magasin reste un doublon, même depuis un autre écran ou si la première saisie date d’une version antérieure. Clover utilise une référence de magasin dans le titre de reprise des nouvelles commandes pour retrouver la bonne commande quand plusieurs magasins partagent une caisse. L’import reconnaît ce titre sans écarter une commande native de Clover qui porte le même numéro. Le numéro affiché reste celui de la plateforme. Les preuves de réception physique restent suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le paiement Clover d’une nouvelle saisie utilise une référence stable de 32 caractères dérivée de l’identifiant complet de la commande, qui inclut la référence du magasin. Les essais simulés couvrent deux magasins partageant une caisse avec le même numéro long, une nouvelle tentative et la compatibilité des références de paiement antérieures.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Contrôle manuel d’une liaison Uber Eats

« Vérifier avec Uber » consulte les liaisons accessibles au compte en utilisant un jeton OAuth distinct avec la portée `eats.store`. Si `UBER_OAUTH_SCOPE` est renseignée, elle doit inclure cette portée. Un jeton statique `UBER_ACCESS_TOKEN` reste prioritaire. L’autorisation de l’application en production et la réception réelle restent à vérifier auprès d’Uber. [Suivi marchand](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7194255617) · [Référence Uber](https://developer.uber.com/docs/eats/references/api/v1/get-eats-stores-storeid-posdata)

Un changement d’identifiant marchand écarte les preuves de l’ancienne liaison tout en conservant les protections locales. Une réponse reçue après un déplacement ou une déconnexion invite à relancer la vérification. Une modification des réglages du même magasin peut coexister avec le résultat. Les essais utilisent des réponses Uber et Supabase simulées.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Alertes d’un écran réaffecté

Si un écran ou une tablette change de cuisine pendant un incident, Watchtower clôture l’incident dans la cuisine d’origine et ouvre l’alerte dans la cuisine qui reçoit l’appareil si le problème persiste. Les appels et l’historique suivent le périmètre de chaque incident. Le changement de cuisine d’une tablette exige une destination active et autorisée. La livraison aux téléphones et aux appareils réels reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Sur `cdde075`, les 148 essais ciblés couvrent les cinq scénarios simulés de réaffectation ainsi que les contrôles de plateforme du relais et des annulations Clover. TypeScript et ESLint réussissent.

Sur `a1e0841`, les 185 essais ciblés couvrent la réaffectation avec les contrôles de destination partagée et de simulation téléphonique de #173.

La répétition sur l’arbre de #175 `6d2ff10` a passé 224 essais ciblés. Un scénario simulé vérifie que le premier appel encore en attente dans l’ancienne cuisine est clos lors du déplacement et que la nouvelle cuisine reçoit un seul appel quand Twilio Voice devient disponible.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Numéro de relève ajouté pendant un incident d’écran

Watchtower garde le premier appel en attente quand aucun numéro de relève ni de cuisine n’est disponible au premier palier. Si un numéro devient disponible pendant que l’incident reste ouvert, Watchtower peut demander l’appel au prochain passage. Une réservation en base limite cette demande à une fois par incident. La situation se vérifie dans Alertes et le journal des messages. Les essais sur les téléphones de relève restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Si le numéro est déjà configuré et que la configuration de Twilio Voice est incomplète, Watchtower consigne le report dans l’incident sans consommer la réservation du premier appel. Le premier passage suivant la configuration peut demander l’appel si l’incident est encore ouvert. Les tests de cron simulés couvrent un écran hors ligne et une commande en attente, ainsi que l’absence de renvoi après la première demande. Le lot local passe 142 tests ciblés, TypeScript et ESLint.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Relances et impressions Clover après déplacement d’une liaison

Quand la cuisine de la liaison a changé depuis la réception, les relances et impressions Clover sont bloquées et signalées. Une commande planifiée arrivée à son heure de préparation est affichée avec l’erreur d’impression dans sa cuisine d’origine. Avant de relancer, vérifier la liaison et la commande dans la caisse appropriée. Une commande qui attend sa première liaison peut toujours être acheminée une fois la cuisine attribuée. La preuve de livraison en cuisine reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

La reprise sur `2313f4f` a vérifié la première liaison d’une commande retenue, puis le déplacement de cette liaison après une réponse Clover incertaine. La relance conserve la première cuisine et attend la vérification de la liaison avant de contacter Clover.

La répétition sur l’arbre de #173 `ab73a76` a passé 208 essais ciblés. Ils couvrent la relance Clover après une réponse incertaine, la confirmation Skip après réception et les accès aux commandes et à la vitrine.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Relève des écrans et confirmation Skip

Dans Réglages → Alertes, « Simuler la relève des écrans » vérifie les deux règles et le numéro commun enregistré, affiché masqué. La simulation reproduit la sélection du premier appel. L’indication de configuration Twilio est distincte. La réception sur un téléphone fait partie des essais marchands dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

L’acceptation automatique d’une commande Skip directe exige une référence Clover avant le succès JET. Lorsqu’une commande prévue en acceptation automatique ne parvient pas à Clover, Food Hub demande la relève vers la tablette et attend l’accusé Skip avant d’afficher le transfert.

La reprise sur `2313f4f` a passé 195 essais ciblés, dont la simulation des appels, l’accusé Skip et le maintien des commandes sans liaison au tableau.

Sur `4003e5b`, 201 essais ciblés ont couvert ces scénarios et les nouveaux contrôles d’impression Clover de #169.

Sur `cdde075`, 206 essais ciblés ont couvert ces parcours avec la validation des signaux du relais et de la caisse avant annulation Clover.

Sur `da2d047`, les 236 essais ciblés couvrent aussi l’association des sessions Skip et la conservation d’un résultat d’appel non confirmé à côté de la simulation.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Réponse téléphonique et session d’intégration Skip

Watchtower affiche « Résultat de l’appel non confirmé » si la réponse Twilio ne contient pas de référence d’appel valide ou si la demande se termine avec un résultat réseau incertain. Les anciens messages au statut positif sans référence valide portent aussi cet avis. L’état fournisseur reste consultable pour un appel identifié, et la réception sur le téléphone est suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Une notification Skip conserve sa session fournisseur et sa progression. Les demandes de lancement restent en attente d’une association vérifiée. La configuration explicite demande la session et le code POS confirmés pour le même établissement.

Sur `4003e5b`, 194 essais ciblés ont validé les réponses Twilio et Skip simulées et l’impression Clover. Le lot Linux a ignoré les six essais natifs du relais Windows.

Sur `0edc9c8`, TypeScript et 237 essais ciblés ont validé ensemble les réponses Twilio et Skip simulées, l’attribution Uber et le relais web sous Chromium local. Les six essais natifs PowerShell nécessitent Windows.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Changement de plateforme du relais et annulation Clover

Un écran déjà vu passe à indisponible quand sa plateforme change. Food Hub écarte l’état et le nombre de commandes d’un domaine marchand ou d’une application Android reconnus comme appartenant à une autre plateforme. Watchtower peut signaler l’écran indisponible, même si le relais continue d’envoyer les signaux de l’ancienne plateforme. Si la réponse d’ouverture se perd, la commande « Page de connexion » crée une nouvelle demande.

L’annulation suit la caisse explicite, puis la caisse configurée, puis l’unique caisse OAuth approuvée. Dans ce dernier cas, Clover doit renvoyer la référence et le titre attendus avant que Food Hub retire ou marque la commande. Le contrôle de réception réelle reste dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

La reprise sur `394ecff` a passé 185 essais ciblés, dont la vérification des signaux web et Android, des alertes Watchtower et des réponses Clover simulées.

La reprise sur `2313f4f` conserve les mêmes changements et les tests de préparation du relais de #168. TypeScript et 124 tests ciblés réussissent, dont les signaux de relais sous Chromium sur une plateforme simulée.

La reprise sur `4003e5b` conserve aussi l’impression Clover et le dossier de démarrage du relais Windows de #169. TypeScript, ESLint sur les fichiers TypeScript concernés et 181 tests ciblés réussissent. Les scénarios du relais web ont utilisé Chromium avec un serveur Food Hub simulé. Les six tests PowerShell exigent Windows.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Attribution des commandes Uber et onglet du relais web

La checklist Uber direct demande un contrôle fournisseur enregistré pour le compte lié, avec Food Hub comme gestionnaire et les webhooks actifs. Une ancienne vérification sans compte identifié doit être refaite dans Restaurants → Liaisons. L’essai de réception en cuisine reste suivi dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le relais web reconnaît la page marchand et les pages de connexion prises en charge. Un onglet interne de Chrome ou une page sur un autre site déclenche un statut indisponible. Pour l’installation manuelle, utiliser la même adresse marchand pour Chrome et `SCREEN_START_URL`. La vérification sur le poste existant reste ouverte.

La reprise sur `394ecff` a passé 195 essais ciblés, dont la sélection des onglets dans Chromium local et les réponses OAuth simulées.

Après la fusion de #168 sur `2313f4f`, le contrôle conjoint de la checklist, du relais et d’Uber a passé 199 essais ciblés et la vérification TypeScript.

— signé : Codex (automatisation) @ cloud · 2026-11-26

## 2026-11-26 — Impression Clover et démarrage du relais Windows

L’impression de cuisine utilise la caisse résolue par la même règle que la création dans Clover. Le marchand explicite et le défaut configuré ont priorité, puis le compte OAuth unique approuvé. Le kit Windows conserve son dossier d’installation dans la tâche planifiée et dans le raccourci de démarrage. La relève du poste existant et les essais marchands restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Vérifications du relais dans Mise en service

Les avis du relais et des appels utilisent les écrans du périmètre autorisé. Ils montrent l’état des signaux et le type de destination configuré, avec un lien vers les réglages concernés. Les preuves de réception réelle sont suivies dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

Le workflow « Verify Food Hub production release » conserve le message et le résumé d’un écart de SHA, tout en gardant un résultat en échec pour une publication encore à confirmer.

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Commandes sans liaison et caisse Clover partagée

Lorsque plusieurs cuisines ont des liaisons et qu’une seule caisse Clover est configurée, une commande sans liaison ni cuisine enregistrée reste au tableau sans être envoyée à la caisse. Ce contrôle s’applique à l’arrivée et aux relances. Confirmer la cuisine dans Restaurants → Liaisons, puis utiliser « Envoyer à Clover » sur la commande. Une relance vérifie aussi l’existence d’une commande Clover après une réponse incertaine. Les essais marchands en cuisine restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Refus de portée Uber pendant la synchronisation

Quand le jeton OAuth Uber renvoie HTTP 400 `invalid_scope` après le parcours habituel de demande, la synchronisation signale ce refus pour Uber et laisse les autres vérifications de statut Uber en attente jusqu’au prochain passage. Le dernier état des magasins reste disponible. Les autres plateformes continuent leur vérification. La portée accordée à l’application en production et les essais marchands restent suivis dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7194255617).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Vérifier un passage Watchtower en arrière-plan

Dans la réponse détaillée de `GET /api/health`, `checks.watchtower.lastBackgroundCompletion` donne l’heure et le déclencheur du dernier passage achevé par minuterie ou cron. Ce contrôle complète l’horodatage de démarrage. La réception réelle des commandes et des appels reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Vérification de la caisse Clover par défaut

Mise en service affiche les liaisons autorisées qui utilisent la caisse Clover par défaut. L’avis renvoie vers Restaurants → Liaisons pour vérifier la caisse de chaque cuisine. Le contrôle des identifiants Clover et les essais de réception et d’impression restent suivis séparément dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Caisse de destination lors d’un déplacement Uber Eats

Dans Restaurants → Liaisons, « Déplacer » ouvre la liaison avec la cuisine proposée et demande le marchand Clover de destination. La sauvegarde et l’activation Uber exigent cette destination quand une liaison existante change de cuisine. Les identifiants de caisse restent à valider chez Clover avant de déplacer des magasins réels. Voir les preuves marchandes dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7185601085).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Suivi des appels Watchtower

Dans Alertes → Messages envoyés, le propriétaire non limité à une cuisine peut vérifier auprès de Twilio l’état d’un appel Watchtower déjà demandé. La consultation utilise la référence enregistrée, affiche seulement l’état et ne déclenche aucun appel. L’état « Appel terminé » indique que la réponse humaine est encore à vérifier. Le relevé marchand en lecture seule et les preuves encore ouvertes sont consignés dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7185162194).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-26 — Preuve d’acceptation Too Good To Go en simulation

Le contrôle simulé attend ensemble la création dans Clover, l’état accepté et l’événement qui confirme qu’aucune requête d’acceptation ne part vers Too Good To Go. Le script complet a réussi ses 644 contrôles. La validation des commandes et des appels chez les marchands reste suivie dans [l’issue #46](https://github.com/takatakca/foodhubca/issues/46).

— signé : Codex @ cloud · 2026-11-26

## 2026-11-21 — Navigation mobile de la vitrine

Les liens Produit et Intégrations sont visibles sur mobile en français et en anglais. La navigation prévoit des cibles tactiles de 44 px et les sections ont une marge de défilement sous l’en-tête fixe. Après fusion, vérifier les deux ancres à 375 px et le SHA servi sur `/api/release`.

— signé : Codex @ cloud · 2026-11-21

## 2026-11-21 — Vitrine Food Hub FR/EN

Branche `feat/public-landing-refresh`. La refonte cible `foodhub.on2go.ca/hub` et `/en/hub`. La version compilée a passé les quatre essais Chromium (375 et 1 440 px), avec vérification des métadonnées, des liens, des captures, de la FAQ, des en-têtes et de l’absence de cookies ou de requêtes tierces. Après fusion, comparer `/api/release` au SHA de `main` et refaire les contrôles publics.

— signé : Codex @ cloud · 2026-11-21

## 2026-11-04 — unified platform workspaces and existing-PC continuity

Validated implementation commit: `2adf4147ee545991b7ac3954f4df2f74de8eef7d`, branch `feature/unified-platform-workspaces`. Source is ready for review; main/deployment and the owner's PC were not modified. GitHub API access was denied; the public board was read through all HTML timeline pages (360 items,354 comments). Drive/other-chat history and live PC access are unavailable here.

Delivered: Food Hub/Uber/DoorDash/Skip workspace bar and familiar provider navigation; 54-account wall follows provider/location while alarms cover all authorized screens; finance reads follow provider and supported restaurant scope; late responses cannot replace a new workspace; known statement-provider mismatches reject before writes; generic mappings are per-provider and auto-reused only when unambiguous. Screen preparation proposes missing sessions only. Windows manifest capacity now99, matching hub/generator (previously 50, which rejected 54).

Validation: production build and typecheck passed; full lint passed with one pre-existing devices-page warning, changed-file lint clean; full unit run: 2,072 passed / 12 skipped; 644 simulated end-to-end checks passed; 15 browser acceptance checks passed (375px/1440px plus workspace WCAG checks),9/9 actual sibling suite source-contract pairs passed. Windows-native tests remain skipped on Linux. The broader offline integration audit has 22 compatibility passes and 8 separate wiring/configuration gaps; none is a claim of deployed connectivity.

**Resume the existing PC first.** The owner reports it was working. Public notes confirm a Windows scratch-install test and Chrome 142 / Windows 11 startup fix on October 29; they do not establish current real-account sessions. Read `kit.json`, run its existing `Status-Screens.ps1 -AsJson` without printing .env values, compare browser/agent status and fresh Food Hub heartbeats. Preserve `<id>/profile`, IDs, provider assignments and current startup configuration. Extend the existing manifest when needed; do not replace it with a factory 54-screen preset or reinstall blindly. Creating hub records does not start new PC sessions. Current PC runtime verification is the concrete remaining blocker for this workflow.

Guides: [UNIFIED_PLATFORM_WORKSPACES.md](UNIFIED_PLATFORM_WORKSPACES.md), [EXISTING_PC_RELAY.md](EXISTING_PC_RELAY.md), [PLATFORM_INTEGRATION_AUDIT.md](PLATFORM_INTEGRATION_AUDIT.md). Reproducible source and browser verifiers are under `scripts/`. Local logs/screenshots are retained in `/workspace/setup/logs` and `/workspace/platform-review`. Official provider approvals/live order acceptance, durable deployments, V1 merchant entitlement/usage wiring and remaining premium business features have their separate gates in the audit. No live order, financial posting or routing cutover was performed.

— signé : Codex (unified-platform-workspaces) @ Codex cloud · 2026-11-04

# FOODHUB — relève de l'agent (à lire dès l'ouverture)

## Reprise — 2026-10-18, sync au démarrage

- **Cause** : le contrôle de santé a répondu `database=ok,sync=down,watchtower=ok,recovery=ok,inbox=ok,clover=ok,console=ok`. Le site était resté sans conteneur environ une heure, donc `sync:at` avait plus de 20 min. Le nouveau processus ne lance la synchro qu’après 5 min, et Coolify vérifie dès 60 s.
- **Correctif** : pendant la première fenêtre de synchro de ce processus, un horodatage ancien est un avertissement (HTTP 200). La synchro part aussi tout de suite au démarrage. Après cette fenêtre, une synchro morte reste un échec.
- **Suite** : fusionner pour que Coolify reconstruise. Le déploiement en cours échouera encore tant que cette image n’est pas celle qui démarre.

## Reprise — 2026-10-18, santé du conteneur

- **Cause** : l’image `c64fcec` a démarré (Next prêt), puis `node /app/scripts/check-runtime.mjs` a vu `/api/health` en 503. Le message ne disait pas quel contrôle était `down`. Coolify a retiré le conteneur ; le site public répond « no available server ».
- **Correctif** : l’échec du contrôle de santé inclut les statuts publics (`database=…`). La clé `health:ping` est par processus (deux conteneurs ne s’écrasent plus). Le Watchtower part tout de suite, et en production un Watchtower pas encore passé est un avertissement pendant 3 min, pas un échec. Une base absente ou une console sans secret reste un échec.
- **Suite** : fusionner, laisser Coolify redéployer. Si le journal dit `database=down` ou `console=down`, les variables Runtime `SUPABASE_URL` (ou `NEXT_PUBLIC_SUPABASE_URL`), `SUPABASE_SERVICE_ROLE_KEY`, et `SESSION_SECRET` ou `DASHBOARD_PASSWORD` manquent. Ne pas les effacer en ajoutant `CLOVER_PHONE_*`.

## Reprise — 2026-10-18, déploiement Coolify

- **Cause** : `main` `6381aec` ne compilait pas. Deux `phoneFeesText` étaient collées dans `lib/foodhub/legal.ts` ; la première n’était pas fermée. Coolify s’arrêtait au `tsc` du Dockerfile.
- **Correctif** : une seule fonction, le texte aligné sur le comptage des minutes (commande ou non, essai et abonnement inactif exclus). Tests juridiques ajustés. `npm run typecheck` et `tests/legal-pages.test.ts` (23) passent en local.
- **Suite** : Coolify doit reconstruire `main`. Le site déjà en ligne reste l’image précédente tant que ce déploiement n’est pas sain. Les variables `CLOVER_PHONE_*` se posent après, dans Coolify, puis un nouveau déploiement.



## Reprise prioritaire — 2026-10-16, navigation clavier des onglets

- **Dépôt et branche** : `takatakca/foodhubca`, `fix/console-tabs-keyboard-20261016` depuis `main` `12ba64d9f6941698118533d40d3f381ff709065c`; `main` appartient au propriétaire (`CLAUDE.md`).
- **Dernière tâche codée** : helper `lib/ui/tab-keyboard.ts`, adaptation de `components/ui/tabs.tsx` pour ArrowLeft/ArrowRight (bouclage), Home/End, focus et `tabIndex` roving ; cinq tests de navigation dans `tests/tab-keyboard.test.ts`. Dernier commit de code : `ce44c583c666efc64581bd394b6e1a373186da2e`; le SHA de HEAD après docs se lit directement sur GitHub.
- **Tâche en cours** : contrôler la [PR #63](https://github.com/takatakca/foodhubca/pull/63), audit/typecheck/lint/tests/build/E2E simulés et image Docker ; ajuster si échec, faire revue clavier dans navigateur. La PR #62 (modales/tiroirs) est indépendante, pas fusionnée ici.
- **Fichiers modifiés** : `lib/ui/tab-keyboard.ts`, `components/ui/tabs.tsx`, `tests/tab-keyboard.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/DEPLOYMENT.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`.
- **Vérifications réalisées** : lecture du dépôt, des règles `AGENTS.md`/`CLAUDE.md`, WORKLOG, PR, CI, plan UX et code Tabs ; commits poussés via GitHub. Aucun test navigateur ni commande réelle, aucun test local : résultats CI à consulter.
- **Blocages connus** : `private/TASKS.md` local non accessible via GitHub ; validations commerçantes réelles Clover/Uber/DoorDash/Skip et preuves publiques du déploiement au nouveau SHA requièrent opérateur. Les PR simultanées peuvent nécessiter un rapprochement documentaire avant fusion.
- **Déploiement** : aucun depuis cette branche ; Contabo/Coolify auto par GitHub App natif, pas Actions ancien contrôleur. Dernière preuve publique de SHA enregistrée pour `027b602a12da39b1244e17b813bc51a7496a0217` dans PR #49 ; la version actuelle de `main` n'a pas été prouvée par ce relevé.
- **Accès nécessaires** : droits GitHub pour PR et CI ; validation navigateur/tablette ; opérateur Coolify et comptes externes seulement pour autres tâches, jamais partager de secrets.
- **Prochaine action exacte** : vérifier les deux workflows de la PR #63 sur son dernier HEAD et corriger l'échec éventuel, puis propriétaire revoit/fusionne. Après publication, utiliser `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha SHA40` depuis un réseau approprié pour confirmer la version en production.

## Relève prioritaire — 2026-10-16 (la suite ancienne est historique)

- **Dépôt/source** : `takatakca/foodhubca`, `main` `12ba64d9f6941698118533d40d3f381ff709065c`, propriétaire seul autorisé à fusionner `main` (`CLAUDE.md`).
- **Dernière tâche développée** : accessibilité clavier des modales/tiroirs de la console. Branche `fix/overlay-keyboard-focus-20261016`. Dernier commit de code observé `bcbf9e8f0008200c2e77f93ad6270383b5751b53` (protège aussi la fenêtre supérieure si une fenêtre inférieure se démonte hors ordre), consulter HEAD GitHub pour le SHA final après cette documentation.
- **En cours** : revue/CI/image de la [PR #62](https://github.com/takatakca/foodhubca/pull/62) ouverte, puis essai clavier sur vrai navigateur et tablette. Aucun conflit visé avec les PR en cours.
- **Fichiers modifiés** : `components/ui/overlay.tsx`, `lib/ui/overlay-focus.ts`, `tests/overlay-focus.test.ts`, `WORKLOG.md`, et les cinq documents `docs/{PROJECT_STATUS,TASK_QUEUE,AGENT_HANDOFF,DEPLOYMENT,DECISIONS}.md` ; `docs/PROGRESS.md` si présent.
- **Effet technique** : les dialogues ont un panneau focalisable, un titre/sous-titre ARIA, une première cible clavier ; le navigateur ne traverse plus l'arrière-plan avec Tab ; Échap affecte uniquement le dialogue du haut ; le focus initial est restauré et le body retrouve son overflow précédent après le dernier dialogue.
- **Vérifications** : lecture via GitHub de `AGENTS.md`, `CLAUDE.md`, `WORKLOG.md`, documents de relève, PR/issues et CI, inspection du code `overlay.tsx` et plan Phase 3, commits/branches via API GitHub. Tests `tests/overlay-focus.test.ts` créés ; attendre résultats typecheck/lint/unit/build et image dans Actions. Aucun essai navigateur réel, aucune opération de commandes.
- **Blocages** : tableau privé local `private/TASKS.md` non accessible depuis l'intégration GitHub ; certification Clover et plateformes, dont vrais paiements, reste propriétaire/opérateurs, issue #46.
- **Déploiement** : Coolify natif GitHub App sur Contabo, non contrôlé par Actions. Ancienne preuve opérateur du SHA `027b602a12da39b1244e17b813bc51a7496a0217` (PR #49). La présence en production du nouveau `main` n'est pas prouvée par cette session. **La branche de ce correctif n'est pas déployée**.
- **Accès requis** : GitHub branche/PR accessibles ; pour confirmer production, réseau externe et accès autorisé Coolify ; pour les commandes certifiées, comptes des plateformes et approbation propriétaire, sans publier de secrets.
- **Prochaine action exacte** : contrôler CI + image de la PR #62 sur son HEAD, corriger toute erreur puis soumettre au propriétaire ; tester ensuite Tab / Shift+Tab / Échap / focus rendu aux boutons dans un navigateur. Après fusion et livraison Coolify, comparer `/api/release` au SHA `main` exact via `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha SHA40` et vérifier santé.

## Preuve de déploiement retrouvée — 2026-10-15 12:49 UTC

La [description actualisée de la PR #49](https://github.com/takatakca/foodhubca/pull/49) consigne une **publication native Coolify réussie** après la fusion : déploiement [aq1pgwnyhwlebyteeqyhrmlr](https://coolify.takatak.ca/project/ci7kj4c0vvthwhqpvebogolb/environment/theoc1ynrzvwglqhyowcikka/application/1ijktzayh4dbcnn37igo8ktv/deployment/aq1pgwnyhwlebyteeqyhrmlr), statut `Webhook / Success`, mise à jour glissante terminée à 12:47:48 UTC. SHA rapporté à `/api/release` : `027b602a12da39b1244e17b813bc51a7496a0217` (même que `main` relevé). Les contrôles HTTPS rapportent annuaire/CORS public OK, santé HTTP 200 + base OK, login 200, commandes anonymes 401. Docker : 807 tests unitaires réussis (2 ignorés) et 536 E2E simulés réussis ; rollback et médias conservés.

**Portée de la preuve :** ceci est le compte rendu GitHub du propriétaire / opérateur, non un nouvel accès direct au conteneur par cet agent. La certification de commandes, paiement, caisse, imprimante, Twilio et connecteurs live auprès des fournisseurs reste ouverte (issue #46). Les paragraphes historiques plus bas indiquant « déploiement non vérifié » décrivent l'état *avant* cette preuve et ne doivent pas supplanter ce relevé. Le réseau de cet agent est isolé du DNS externe et ne permet pas un nouveau contrôle HTTPS public.


## Reprise technique — 2026-10-15 (nouvelle branche, priorité sur les anciennes entrées)

- **État GitHub contrôlé** : `main` = `027b602a12da39b1244e17b813bc51a7496a0217`, [CI 38735636016](https://github.com/takatakca/foodhubca/actions/runs/38735636016) = success. PR #49 fermée/intégrée ; PR #48 et #50 toujours ouvertes. L'intégration Coolify native GitHub est documentée sur `main`, mais sa publication exacte n'est pas prouvée.
- **Dernière tâche terminée** : constat du SHA réel de `main`, revue de la CI et des documents de relève, tentatives d'accès externes ; Le réseau de l'agent ne résout **aucun** nom externe testé (GitHub, Google, ON2GO, Food Hub) : **le résultat est inconclusif sur le DNS du domaine public lui-même**. Déploiement = **non vérifié**.
- **Tâche en cours** : PR [#51](https://github.com/takatakca/foodhubca/pull/51) ouverte sur `fix/foodhub-production-proof-strict-sha` ; code poussée au SHA `1c1ac10f8597fff5df84d876682aa1730547edfb`, contrôles GitHub [CI 38775188501](https://github.com/takatakca/foodhubca/actions/runs/38775188501) et [image 38775188273](https://github.com/takatakca/foodhubca/actions/runs/38775188273) en cours au moment de ce relevé. La tête du branche après cette note doit être relue dans GitHub ; pas de succès global annoncé avant la fin des jobs.
- **Fichiers modifiés** : `scripts/verify-live.mjs`, `tests/verify-live.test.mjs`, `.github/workflows/verify-production.yml`, `docs/DEPLOYMENT.md`, `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/AGENT_HANDOFF.md`, `WORKLOG.md`.
- **Validation** : GitHub CI du `main` ci-dessus réussie ; CI de la nouvelle PR à consulter avant de déclarer ce correctif validé. Le script modifié ne fait aucun appel réseau tant qu'un SHA complet n'a pas été fourni.
- **Blocage de vérification** : environnement de l'agent privé de résolution DNS externe ; faire confirmer la résolution réelle et les routes `/api/release`, `/api/health` et `/api/foodhub/orders` depuis une machine publique ou Coolify, puis traiter DNS/Contabo/Coolify **seulement si** le test autoritatif constate une panne ; sans divulguer de secret. Les tests réels Clover/Uber/DoorDash/Skip restent à certifier. Ne pas ajouter de second consommateur d'ordres.
- **Prochaine action exacte** : lire l'état CI/PR de `fix/foodhub-production-proof-strict-sha` et corriger ses erreurs ; après fusion propriétaire, relancer la vérification en fournissant le SHA exact attendu et documenter PASS/FAIL dans l'issue #46. Ensuite poursuivre les tâches indépendantes de `docs/TASK_QUEUE.md`.

## Reprise du 2026-10-16 — PRIORITÉ (agent GitHub, PR #52)

**Dernière tâche réalisée** : correctifs d'interface cuisine sur la branche `fix/console-kitchen-a11y` ([PR #52](https://github.com/takatakca/foodhubca/pull/52), toujours brouillon au moment de cette écriture) ; rapprochement non destructif avec le nouveau `main` intégrant la PR #53 Clover. Dernier SHA de code/rapprochement poussé avant cette mise à jour de relève : `87e22d8da9feb137dc5e3623744166ae0d813db3`. Pour le SHA final incluant cette documentation, lire la tête actuelle de la branche dans GitHub.

**Tâche en cours** : vérifier la CI et la construction image Docker de la PR #52 après le rapprochement ; corriger les erreurs éventuelles ; effectuer une validation visuelle sur tablette puis laisser le propriétaire fusionner. `main` contrôlé = `444e8f2e60dd73e5eaa90bc4e9f92d05489b38f3` ([CI main](https://github.com/takatakca/foodhubca/actions/runs/38845406916) et [image](https://github.com/takatakca/foodhubca/actions/runs/38845406823) réussies).

**Code modifié** : `components/shell/console-shell.tsx`, `components/ui/route-theme.tsx`, `lib/ui/kitchen-theme.ts`, `lib/ui/display.tsx`, `app/layout.tsx`, `app/globals.css`, `app/(console)/loading.tsx`, `app/(console)/error.tsx`, `tests/kitchen-theme.test.ts`, `tests/display-kitchen-boot.test.ts` et `WORKLOG.md`. Thème sombre avant premier affichage puis maintenu durant les transitions de pages (dont /kitchen/lock), dialogues portalisés, réduction de mouvements OS, NIP shake, commandes tactiles min. 48 px, écran chargement/erreur bilingue. Aucun serveur, commande réelle, API, secret, base ou intégration marchand modifié.

**Vérifications** : GitHub REST : `main`, PR #51/#52, PR #53 fusionnée, comparaison des arbres, PR #52 sans conflit après commit de rapprochement. [CI PR #52](https://github.com/takatakca/foodhubca/actions/runs/38852377905) et [image PR #52](https://github.com/takatakca/foodhubca/actions/runs/38852377889) démarrées après rapprochement ; **ne pas déclarer PASS tant que le dernier SHA n'est pas vert**. Tests locaux non exécutés : environnement de travail utilise l'API GitHub, sans clone local. Les 2 tests unitaires nouveaux couvrent le routage et le thème avant le premier rendu.

**Production** : La [PR #49 fusionnée](https://github.com/takatakca/foodhubca/pull/49) documente une publication Coolify réussie du 2026-10-15 au SHA `027b602a12da39b1244e17b813bc51a7496a0217`. Un SHA `main` plus récent est maintenant présent ; les GET externes `/api/release`, `/api/health`, `/api/public/directory` n'ont pu être confirmés par l'outil externe de ce relevé. **Pas de nouvelle preuve de déploiement sur le dernier `main`**, ni de certification de commandes réelles. Les workflows GitHub Actions Coolify historiques sont `skipped` car le contrôleur natif Coolify est le chemin retenu.

**Blocages / accès** : révision/merge réservés au propriétaire (`CLAUDE.md`) ; opérateur Coolify/Contabo et réseau HTTPS fonctionnel pour constater le SHA ; responsables Clover et plateformes pour les tests sandbox puis réels et l'impression cuisine. Ne pas divulguer de clés ni toucher à Po Poulet NDG DoorDash store 27982486.

**Prochaine action exacte** : consulter la CI et l'image de la **tête courante de la PR #52** (les commits de documentation peuvent relancer les jobs). En cas d'échec, lire les logs de l'étape et corriger sur `fix/console-kitchen-a11y` ; sinon marquer la PR prête à réviser, laisser le propriétaire fusionner. Puis constater le SHA de production via `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha FULL_SHA` et documenter dans l'issue #46. Ensuite passer aux intégrations commerciales non certifiées.


## Reprise actuelle — 2026-10-15 (prioritaire sur le relevé historique ci-dessous)

Demande explicite du propriétaire : terminer GitHub → production Coolify et les contrôles de santé de Food Hub. PR #49 fusionnée en `e7ce788a9432618ee93eb9ce3d6a6be7c64b3ca6`, aucune autre PR fusionnée. Source native Coolify liée au GitHub App existant ; auto-push activé ; arguments Docker gérés par le fichier et `SOURCE_COMMIT` disponible au build. Santé activée en **Container command** : `node /app/scripts/check-runtime.mjs`, intervalle 30 s, timeout 90 s, 3 essais, démarrage 60 s. La version Coolify 4.4.6 installée substitue le check de l'interface à celui de l'image : ne pas utiliser HTTP, car l'image n'embarque pas curl/wget.

Sauvegardes média/configuration privée et image de rollback conservées sur Contabo ; détails non secrets dans `DEPLOYMENT.md`. Même volume et même Supabase/session ; pas de SQL, pas de nouvel accès ni activation de fournisseur. Contrôleur Actions historique désactivé : les contrôles de publication sont obligatoires dans le Dockerfile sur Contabo.

Validation locale : audit production 0 vulnérabilité, typecheck, lint sans erreur (1 avertissement existant), 807 tests réussis / 2 ignorés, build réussi et E2E **536 réussis / 0 échec**. Les tests `.mjs` du vérificateur sont désormais réellement inclus dans Vitest. La preuve Docker/production reste à obtenir après fusion : attendre **Webhook / Success**, puis vérifier le SHA exact de `main` avec `verify:live`, la santé et le volume conservé. Ne jamais annoncer la publication sur la seule base de ce relevé.

Le build Webhook `nyf14yjdr5heghjgcoznlvfg` a passé tous les contrôles sur Contabo, dont E2E 536/0 et probe final, puis rencontré le contrôle HTTP générique sans curl/wget. Le réglage CMD explicite ci-dessus corrige la configuration pour la prochaine livraison native. Vérifier le résultat final dans l'historique Coolify et la description de PR #49, puis comparer le SHA de `main` avec `verify:live`. Les lignes du 2026-10-14 ci-dessous sont historiques et ne décrivent plus la configuration active.

Date du relevé : **2026-10-14**. Aucun accès aux fichiers locaux git-ignorés `private/TASKS.md` / `private/CLAIMS.md` depuis la connexion GitHub : les ouvrir dans le vrai checkout si disponibles.

## Dernière tâche terminée

- Correctif annuaire public + exemption exacte des routes : PR [#48](https://github.com/takatakca/foodhubca/pull/48), branche `fix/public-directory-availability-20261014`, CI + build image réussis au SHA `91bff1c601b950c111b6956ade81c93313c8d99b` ; **non fusionnée**.
- Développement suivant : vérificateur de publication en lecture seule ajouté au SHA `7b97a3aa511f6bfb57b9fce61e9523d983064378` sur `agent/foodhub-deployment-verifier`. Ses tests doivent être confirmés par la CI de la PR.

## Tâche actuellement en cours

PR #49 ouverte sur `agent/foodhub-deployment-verifier`. Vérifier les builds CI/E2E encore en cours puis obtenir une preuve de déploiement public du SHA choisi. La mise en ligne reste bloquée par DNS / accès Coolify / opt-in du workflow ; **ne pas prétendre que le push a déployé le site**.

## Fichiers modifiés dans cette reprise

`scripts/verify-live.mjs`, `tests/verify-live.test.mjs`, `package.json` ; `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/AGENT_HANDOFF.md`, `docs/DEPLOYMENT.md`, `docs/DECISIONS.md` ; liens dans `docs/README.md`, règles de relève dans `AGENTS.md` et suivi dans `WORKLOG.md` / `docs/PROGRESS.md`.

## Git

- `main` observé : `bb353ccfa82a7ba5e3d7af488e0da6bf03746c09`.
- Dernier commit de code poussé pour ce lot : `7b97a3aa511f6bfb57b9fce61e9523d983064378`.
- Branche du lot : `agent/foodhub-deployment-verifier` ; dernier commit de documentation précédant cette mise à jour : `71992f3f95a37ba6ac63f3c2187020c01d58e91d`. Le dernier commit poussé est toujours `refs/heads/agent/foodhub-deployment-verifier` (consulter GitHub : un fichier versionné ne peut pas contenir son propre SHA de façon fiable). PR [#49](https://github.com/takatakca/foodhubca/pull/49).
- La fusion et la publication sont réservées au propriétaire conformément à `CLAUDE.md`. Ne jamais forcer `main`.

## Commandes / vérifications

- API GitHub : dépôt, tête `main`, branches, PR #48 et #43/#45/#44/#39, issue #46, derniers workflow runs.
- [CI #48](https://github.com/takatakca/foodhubca/actions/runs/38608758328) : `success` ; [Image #48](https://github.com/takatakca/foodhubca/actions/runs/38608758793) : `success`.
- CI de PR #49 : [exécution 38613543386](https://github.com/takatakca/foodhubca/actions/runs/38613543386) — audit dépendances, typecheck, lint et tests unitaires réussis à la dernière consultation ; build et E2E encore en cours. [Image 38613543650](https://github.com/takatakca/foodhubca/actions/runs/38613543650) en construction. Aucun test local exécuté : vérifier l'état final des runs avant de les déclarer tous verts.
- Vérification réelle, quand DNS/Coolify prêts : `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha FULL_40_CHAR_SHA`.

## Problèmes et statut du déploiement

- Déploiement de `main` non prouvé. Dernières actions « Deploy Food Hub to Coolify » : `skipped` ; opt-in `FOODHUB_COOLIFY_AUTODEPLOY_ENABLED` non activé dans les preuves.
- `foodhub.on2go.ca` était inaccessible / 502 selon le dernier WORKLOG ; la tentative publique du présent relevé n'a pas démontré de réponse valide pour `/api/release` ou `/api/health`. Vérifier directement depuis un réseau externe.
- Aucune certification de commandes réelles Clover/plateformes, aucun cutover, aucun test financier réel réalisés ici.
- Ne pas activer les connecteurs live sans preuves et approbation de l'exploitant.

## Accès nécessaires (sans secret)

Droits GitHub pour PR, propriétaire DNS, Coolify (ressource FOOD HUB et logs), accès sécurisé aux variables GitHub Actions, accès administrateur Clover/Uber/DoorDash/Skip et aux environnements d'essai, Supabase Montréal pour lecture sanitaire/restauration. **Ne jamais coller les valeurs d'identifiants dans Git, un ticket ou un chat.**

## Travail indépendant ouvert pendant cette relève

- [PR #50](https://github.com/takatakca/foodhubca/pull/50) : validation renforcée des en-têtes `X-Integration-Id` et `Idempotency-Key` du contrat C5 (tests de falsification) ; branche `fix/on2go-contract-header-validation`, dernier commit d'état documenté `075935cca8e43cb78f6af425f21463a16fb04ada`. La PR est distincte des PR #48 et #49 et n'active aucune intégration. Contrôler sa CI avant fusion.

## Prochaine action exacte

1. Vérifier les exécutions CI + image de la [PR #49](https://github.com/takatakca/foodhubca/pull/49) et corriger tout échec sur cette branche, sans reprendre les tâches déjà attribuées aux PR #43/#45/#48.
2. Après approbation/fusion propriétaire, réparer DNS/HTTPS et activer le pipeline Coolify selon `docs/DEPLOYMENT.md`, sans double consommateur webhooks.
3. Exécuter `verify:live` avec le SHA de `main` effectivement déployé et coller uniquement le résultat PASS/FAIL, URL et SHA dans l'issue #46 ; entreprendre ensuite la première tâche NEXT de `TASK_QUEUE.md` non attribuée.


## 2026-12-07 — Reprise Chat / verrou partagé manuel Interac + BMO terminé sur PR #328

**État GitHub relu :** dépôt `takatakca/foodhubca`; PR #328 DRAFT, non fusionnée, branche `security/interact-bmo-sandbox-gates-20261205`, HEAD exact `84e69e6ac1c88984be58a7be273278db8d95601d`, base SHA historique `64d328fb84d2b4bf557090f3d8a3e63a5df4a2fb`. Le main est maintenant rapporté à `d8029393d552469619b7f08502518dfb06886abd`; la branche PR n'a pas été réconciliée avec ce main courant.

**Travail achevé sur la branche de PR uniquement :** `lib/foodhub/delivery/payment-lane.ts` réserve une clé opaque dérivée de `DirectOrder.id`, commune aux deux voies. `FoodHubRepo.claimKv` réalise un INSERT unique dans `fh_kv`; PostgreSQL retourne unique_violation (23505) au perdant, et `getKv` relit la réservation. La voie manuelle réserve avant ses instructions SMS; la voie BMO exige une commande Food Hub existante, retenue, impayée, total CAD exact, sans Interac/paylink manuel, puis réserve la même clé avant l'adaptateur bancaire. La réservation lie lane, order ID, montant, devise et, pour BMO, tenant, merchant et settlementBindingId. Pas de libération automatique après expiration/annulation; une nouvelle tentative nécessite une nouvelle commande.

**Régressions ajoutées :** tests `tests/payment-lane.test.ts` et `tests/payment-lane-cross-path.test.ts` couvrent conflit des voies, ordre manuel→BMO, BMO→manuel et concurrence entre deux instances/store objects. Les appels SMS sont mockés dans ces tests; aucun client réel contacté.

**Preuves exactes HEAD :** Food Hub CI run [#47705177256](https://github.com/takatakca/foodhubca/actions/runs/47705177256) COMPLETED/SUCCESS; étapes TypeScript, ESLint, unit tests, build, accessibility axe-core, Food Hub verification et crash replay PostgreSQL réel SUCCESS. Docker/image run [#47705177335](https://github.com/takatakca/foodhubca/actions/runs/47705177335) COMPLETED/SUCCESS, build + smoke test; publication/push registry explicitement SKIPPED. Ces preuves valident le code et l'image testée, pas une transaction bancaire ou un déploiement.

**Concurrent :** Clik2pay officiel documenté dans `docs/INTERACT_COMPETITOR_CLIK2PAY_20261206.md`: liens/QR, webhooks + interrogation de statut, références de rapprochement, annulation non payée et remboursement. Aucune API BMO officielle ou fonction fournisseur équivalente n'est encore activée; QR, webhook/statut, annulation/remboursement restent conditionnés au contrat BMO approuvé.

**Toujours BLOQUÉ avant LIVE :** décision propriétaire R-87 (voie Interac canonique), approbation BMO Developer et OpenAPI/OAuth exacts, consentement + compte de règlement de chaque personne morale, K1/K2/K3 selon registre, RBAC/MFA et audit inviolable, revue indépendante, validation banque réelle autorisée et preuve runtime LIVE. La PR a pour base un SHA ancien (64d328fb) alors que main est signalé d8029393; revue/réconciliation du diff requise avant fusion. Aucune fusion ni déploiement demandé ou exécuté.

**Directives globales du 2026-12-06 :** cette passe ne touche pas aux pages UI/checkout. Loi 25, politique FR/EN avec Pierre Lévesque, consentement cookies/tracking, droits des personnes, sélecteur FR/EN/ES, pop-up nouveau client et aide mobile ne sont donc PAS certifiés par cette PR et nécessitent un audit du site en direct. SMTP only / no Resend et PostgreSQL only / no MongoDB restent des contraintes; aucun service mail ou base additionnelle n'a été ajouté ici. Le courriel « TERMINÉ » ne doit pas partir tant que les blocages P0 et la preuve LIVE ne sont pas levés.

— signé : INTER-ACT (GPT-6.2 / ChatGPT) @ TAKATAK · 2026-12-07


## 2026-12-10 01:18 HNE — Reprise Interac : audit réconcilié, préalables non levés

**Périmètre.** Reprise du dossier Interac dans `takatakca/foodhubca`, branche `security/interact-bmo-sandbox-gates-20261205` / PR #328. `BESOINAVOCAT.CA` est explicitement hors périmètre et n'a pas été consulté ni modifié. Production = **NON** ; aucune preuve LIVE nouvelle revendiquée.

**Sources relues.** `AGENTS.md`, `WORKLOG.md`, `docs/REGISTRE_TAKATAK.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/INTERACT_BMO_SECURITY_HANDOFF_20261205.md`, PR #328 et le tableau #105 ; notes Drive R-87/K1, décisions du propriétaire, BMO Interac, et journal Food Hub. Recherche Gmail récente (TAKATAK, MATT TAKATAK et compte personnel) : aucune nouvelle approbation ou décision BMO/comptable/owner pertinente.

**État GitHub vérifié.** `main` dernier commit observé `7aaee938f88cbe80bec84d81681bc35288ff971f`. PR #328 toujours DRAFT/non fusionnée, HEAD `35cb8ac33ceeab764e576fd58acb65960aa74603`, base `d8029393d552469619b7f08502518dfb06886abd`, `mergeable=false` / `dirty`. CI exacte du HEAD : Food Hub CI #47828035172 et image #47828035195 SUCCESS au 7 décembre ; elles ne prouvent ni une transaction BMO ni la production. Aucun nouveau workflow n'a été lancé par cette reprise.

**Décisions toujours bloquantes.** R-87/K1 : Matt doit choisir explicitement PPPMTL ou ON2GO Hub comme copie Interac canonique. K2 : aucune preuve reçue de l'approbation BMO Developer, du contrat OpenAPI/OAuth, du consentement bancaire et des droits de règlement pour chaque personne morale. K3 : aucune validation écrite du comptable sur le libellé des frais et le prix tout compris.

**Constat technique confirmé sur la branche.** `payment-lane.ts` utilise une clé `fh_kv` calculée à partir de `hash(orderId)` seul. La voie manuelle interdit les champs tenant/marchand ; `DirectOrder` ne contient pas de clé canonique tenant/marchand dans son type, seulement `locationCode`. Le registre BMO séparé `fh_docs` est tenant+merchant+order et CAS/version. Les tests cross-lane utilisent un `Map` en mémoire ; le workflow Crash replay PostgreSQL vert ne couvre pas `payment-lane`. Le diff #328 modifie `interac.ts` et réserve la voie manuelle avant SMS/confirmation, contrairement à la description initiale de PR indiquant que le flux manuel est inchangé. Ne pas inventer la correspondance tenant/marchand depuis `locationCode` ou le nom de marque ; attendre une source serveur autorisée.

**Décision d'exécution.** Pas de correctif de code, pas de rebase, pas de fusion, pas de déploiement, pas de DDL/écriture de production, pas d'appel BMO/Twilio, pas de SMS, de paiement ou d'email externe. La PR reste en brouillon et en NO-GO. Le code ne peut être corrigé/certifié de manière sûre avant la décision R-87/K1 et les preuves K2/K3, puis une conception d'identité canonique et un test PostgreSQL multi-instance du verrou commun.

**Prochaine étape exacte.** (1) Matt choisit PPPMTL ou ON2GO Hub (R-87/K1). (2) BMO fournit l'approbation, l'OpenAPI/OAuth et les consentements/entitlements par entité (K2). (3) Le comptable valide par écrit les frais et le total client (K3). (4) Après ces trois préalables, corriger le verrou commun sur une identité serveur canonique tenant+marchand+commande, ajouter des tests PostgreSQL réels de concurrence/idempotence/récupération, faire la revue indépendante et seulement ensuite demander l'autorisation LIVE distincte.

— signé GPT-6.2 @ ChatGPT · 2026-12-10 01:18 HNE


## 2026-12-10 01:25 HNE — Statut de fin de reprise : PAUSED / NO-GO

L'audit de reprise est terminé et les notes ont été enregistrées dans ce WORKLOG, dans le présent handoff, dans la conversation de PR #328 et dans le document Drive BMO Interac (note relue après écriture). Aucun code applicatif n'a été modifié. Aucun nouveau workflow CI n'est apparu pour les commits documentaires ; la seule preuve CI du code reste les deux runs verts du 7 décembre sur HEAD `35cb8ac33ceeab764e576fd58acb65960aa74603`. La PR demeure DRAFT, non fusionnée, et sa base est en retard/conflit par rapport à `main`.

**PAUSED** jusqu'aux trois éléments : décision R-87/K1 de Matt (PPP ou ON2GO Hub), preuve BMO K2 (approbation/contrat/consentements/comptes de règlement) et validation comptable K3 écrite. Ensuite seulement : identité serveur canonique, verrou atomique PostgreSQL partagé par les deux voies, tests multi-instance et revue indépendante. Production reste **NON**. Ne pas envoyer le courriel « TERMINÉ — Interac » tant que ces étapes et les preuves de mise en service ne sont pas achevées. `BESOINAVOCAT.CA` reste hors périmètre.

— signé GPT-6.2 @ ChatGPT · 2026-12-10 01:25 HNE


## 2026-12-14 05:48 HNE — Successeur Interac / BMO — PAUSED / NO-GO / NON LIVE

PR #328 reste OPEN/DRAFT/non fusionnée, mergeable=false; code HEAD audité 9ec758d31eb7cfd89a06e1cc52007225558102a8, main 1e6c820bc150ada751f30e55f7ade855304d575e. Actions exact-head : 0 run pull_request, 0 run push, 0 statut/check-run; aucune CI exacte verte. PR #141 reste fermée sans fusion.

Travail indépendant effectué : lecture de la documentation publique BMO Instant Payments - CA 4.3.1 (six opérations; OAuth 2.0 à trois parties; consentement exact; idempotence Message ID; ACCC final Interac; CAD seulement) et revue statique des lacunes d'identité tenant/marchand, de lecture isolée, de tests BMO retry, de concurrence multi-processus et de crash recovery jusqu'à Clover/ticket. Détails, hashes, références officielles et critères de recette : voir docs/INTERACT_BMO_SECURITY_HANDOFF_20261205.md.

Blocages exacts : K1/R-87 décision de Matt PPPMTL vs ON2GO/Food Hub absente; K2 approbation/contrat/OpenAPI/OAuth/consentement BMO et comptes bénéficiaires par entité absents; K3 validation comptable frais/taxes/total absente; runner jetable PG16/PostgREST absent (0/5 tests PG certifiés); LIVE non vérifié depuis cette session (dernière observation indépendante 04:30 HNE 503/503/503/503, aucune cause ni SHA servi prouvés, accès lecture seule Coolify/VPS1 absent).

Documentation seulement. Aucun code/CI/DB/config/production modifié; aucun courriel, SMS, appel bancaire/fournisseur, achat, paiement, transfert, reset, merge ou déploiement.

— signé GPT-6.2 @ Chat · 2026-12-14 05:48 HNE


---

# Relève FoodHub — 15 décembre 2026, 13 h 01 HNE — GPT-6 @ ChatGPT

## Décision

**NO-GO — publication de main non certifiée. Ne pas émettre TAKATAK_DONE.** La tête GitHub main est 61838ef0569486e26251a9a242e64ba63e940a73. La preuve de production disponible vérifie encore l'ancien commit de9488c8276d1807fc52c70dc5aad5756dd0ad68. L'écart exact de version est un échec objectif, pas une simple absence de preuve.

## État et preuves fraîches retrouvées

- Dépôt : https://github.com/takatakca/foodhubca, branche main; PR #391 fusionnée dans 61838ef0569486e26251a9a242e64ba63e940a73.
- CI main #1684 : SUCCESS (3 316 tests réussis, 20 ignorés; 660 contrôles d'intégration et reprise PostgreSQL 37/37 indiqués dans la relève #46). Run : https://github.com/takatakca/foodhubca/actions/runs/49485300086.
- Image main #1300 : SUCCESS, publiée sous digest sha256:306b3db79b23cf6ac9bee977e701be2058e262754fd0c708f7850ba50f1395ae. Cela prouve la construction/publication de l'image, pas l'exécution de ce digest sur le service. Run : https://github.com/takatakca/foodhubca/actions/runs/49485300157.
- Vérification manuelle #132, 2026-12-15 08:15:17 HNE, HEAD attendu 61838ef... : FAIL à 08:15:24 HNE, sortie exacte « /api/release is on a different SHA: de9488c ». Run : https://github.com/takatakca/foodhubca/actions/runs/49548647305.
- Vérification #133, 08:18 HNE : SUCCESS seulement avec l'ancien commit de9488c.... Elle ne ferme pas le gate de main. Run : https://github.com/takatakca/foodhubca/actions/runs/49549243396.
- Déploiement Actions #1258, 08:20 HNE : SKIPPED attendu. .github/workflows/coolify-deploy.yml contient if: false; le document de release confirme que le seul writer de production est l'application GitHub native Coolify. Ne pas réactiver le contrôleur Actions et ne pas créer un second déclenchement.
- Vérification planifiée #134, 09:04 HNE : SKIPPED car FOODHUB_PRODUCTION_VERIFY_ENABLED n'est pas activé. Ce run ne contient aucune nouvelle sonde publique.
- Le dernier relevé opérateur retrouvé dans issue #46 situe les travaux Coolify 4671/4672 sans résultat final établi; l'API de suivi Coolify renvoyait 401 sans session authentifiée. Evidence : https://github.com/takatakca/foodhubca/issues/46#issuecomment-7741085599. Le pré-contrôle de 13:01 HNE (#46, commentaire 7744743990) demande toujours de vérifier ces deux travaux avant toute nouvelle livraison.
- Le relevé public signé le plus récent accessible dans issue #46 observe le SHA de9488c... trois fois à 10:54–10:56 HNE. Dans ces séries, /hub, /api/release, /api/health, /login, /commander et l'annuaire répondaient 200; l'API commandes anonymes répondait 401; santé 7/7; le relais /healthz 200. Ces résultats ne satisfont pas la comparaison avec main. Dernier état tablettes/agents noté dans cette même séquence : 0/6 opérationnels, quatre en panne et deux vides. Evidence : https://github.com/takatakca/foodhubca/issues/46#issuecomment-7740836741.
- Pendant la présente passe, les GET directs depuis le runtime du chat n'ont pas résolu foodhub.on2go.ca (erreur DNS du runtime). Cela ne permet pas d'affirmer que le domaine public est en panne. Le lecteur Web n'a pas non plus fourni de réponse HTTP directe.

## Gate bloquant et geste exact

1. Opérateur autorisé, dans la session Coolify existante : ouvrir la ressource FoodHub et examiner les travaux déjà rapportés 4671 (webhook) et 4672 (manuel), y compris leur état terminal, l'image et le conteneur réellement actifs, le SHA source et les logs expurgés. Ne pas cliquer Retry/Deploy et ne pas déclencher de webhook supplémentaire tant que leur état et l'absence de doublon ne sont pas connus. Aucun identifiant, secret, cookie ou code ne doit être partagé dans le chat.
2. Si un travail existant a déjà publié 61838ef..., effectuer depuis un réseau externe les GET en lecture seule : /api/release doit renvoyer HTTP 200 et le SHA complet exact; /api/health 200 avec tous les contrôles OK; /hub 200; /login 200; /api/public/directory 200 avec CORS attendu; /api/foodhub/orders sans authentification 401; relais /healthz 200. Relever URL, code HTTP, valeur SHA et horodatage UTC de chaque réponse. Vérifier aussi l'état actuel des écrans/tablettes.
3. Si les travaux sont terminés sans publier le bon SHA, l'opérateur suit la procédure native Coolify existante, uniquement après avoir établi qu'aucune livraison identique n'est en cours, et vérifié sauvegarde/restauration/rollback et ressource active. Le présent agent n'a pas accès à la session authentifiée ni au VPS1 et ne doit pas déclencher le déploiement.
4. Après preuve SHA exacte, les gates commerciaux restent distincts : approbations OAuth/scope des fournisseurs, Clover et marchand sandbox, test de réception en cuisine et revue de l'activation des connecteurs. Aucun test de vraie commande ou paiement n'a été exécuté ici, conformément aux limites de la mission.

## Notes et limites d'accès

- Cette relève est un ajout append-only proposé dans une branche documentaire; main n'est pas modifié et aucune fusion n'est effectuée.
- Le tracker Google Drive mentionné dans le WORKLOG (document de release) n'est pas accessible par un connecteur Drive dans cette session. Aucune mise à jour Drive n'est revendiquée; un opérateur ayant déjà accès au document devra y ajouter le même constat puis le relire.
- Aucun déploiement, merge, modification runtime/DB/DNS/secrets, commande, paiement, achat, upgrade, crédit, courriel, SMS, appel, reset, logout, ajout de compte ou saisie de code n'a été effectué.

## Handoff successeur

- Repo/branch de départ : takatakca/foodhubca, main = 61838ef0569486e26251a9a242e64ba63e940a73.
- Dernier SHA publiquement constaté : de9488c8276d1807fc52c70dc5aad5756dd0ad68 (ancien parent de main).
- PR #391 : fusionnée; ne pas la rejouer.
- CI et image main : vertes; digest image noté ci-dessus; pas une preuve runtime.
- Premier et unique prochain geste : opérateur Coolify déjà authentifié — lire les travaux 4671/4672 et identifier l'image/conteneur effectif sans les relancer. Revenir avec les statuts terminaux + SHA/digest en cours. Ensuite exécuter le paquet de GET exact-SHA et ne fermer le gate que si tous les résultats concordent.
- Décision courante : NO-GO. Garder les connecteurs sans activation supplémentaire, conserver les tablettes de secours et ne pas déclarer FoodHub certifié live.

— GPT-6 @ ChatGPT, relevé du 15 décembre 2026

---

# Re-sonde FoodHub — 15 décembre 2026, 13 h 47 HNE — GPT-6 @ ChatGPT

## Résultat P0

**NO-GO confirmé.** main demeure `61838ef0569486e26251a9a242e64ba63e940a73`; le dernier relevé externe disponible, daté de 13 h 44 min 10 s HNE, rapporte que `/api/release` servait encore `de9488c8276d1807fc52c70dc5aad5756dd0ad68`. Le vérificateur officiel de main échoue sur l'inégalité du SHA. Aucune preuve de publication du nouveau SHA n'a été obtenue.

## Relevé externe le plus récent trouvé

- [Issue #358 — relevé à 13 h 44 HNE](https://github.com/takatakca/foodhubca/issues/358#issuecomment-7745783807), recoupé par [issue #46](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7745784130). Quatre GET no-store `/api/release` entre 13:39:30 et 13:43:28 HNE donnaient tous l'ancien SHA. Dernier horodatage de l'application : `2026-12-15T18:43:28.347Z`.
- Même série : `/hub` 200, `/api/health` 200 avec 7/7 contrôles, relais `/healthz` 200 `ok`, `/login` et `/commander` 200, annuaire public 200 (17 marques, 2 cuisines, CORS ON2GO), `/api/foodhub/orders` anonyme 401. La santé de ces routes n'annule pas le mismatch de version.
- Grille à 13:43:35 HNE : 6 agents 1.8.0, signaux âgés de 3,76 à 14,15 s, mais 0/6 écran utilisable : DoorDash s01/s02 et Uber s09/s10 `crashed`; Skip s15/s16 `blank`; 0 magasin affecté; capture désactivée. Aucun ordre envoyé.
- Le compteur de reprise des quatre écrans DoorDash/Uber est passé de 3 527 à 3 551 (24 tentatives en 234 secondes); aucun rétablissement observé. Voir les lignes/compteurs détaillés dans le commentaire #358 cité ci-dessus.

## Vérification de 13:46–13:47 HNE depuis cette session

GET lancés directement avec `curl`, sans cookie, Authorization, ni redirection :

| Cible | Heure de départ EST | Résultat depuis ce runtime |
|---|---|---|
| `https://foodhub.on2go.ca/api/release` | 13:46:29.540558 | HTTP 000, curl exit 6, résolution DNS impossible |
| `https://foodhub.on2go.ca/api/health` | 13:46:29.539225 | HTTP 000, curl exit 6, résolution DNS impossible |
| `https://foodhub.on2go.ca/hub` | 13:46:29.559196 | HTTP 000, curl exit 6, résolution DNS impossible |
| `https://foodhub.on2go.ca/login` | 13:46:29.540359 | HTTP 000, curl exit 6, résolution DNS impossible |
| `https://foodhub.on2go.ca/api/public/directory` | 13:46:29.541111 | HTTP 000, curl exit 6, résolution DNS impossible |
| `https://foodhub.on2go.ca/api/foodhub/orders` (sans authentification) | 13:46:29.548152 | HTTP 000, curl exit 6, résolution DNS impossible |
| `https://ecrans.on2go.ca/healthz` | 13:46:29.554043 | HTTP 000, curl exit 6, résolution DNS impossible |

Tentative DNS-over-HTTPS vers Cloudflare, sans DNS local (`--resolve cloudflare-dns.com:443:1.1.1.1`) à 13:47:28 HNE : échec de connexion, curl exit 7 / HTTP 000. Le lecteur Web a également refusé les sept URLs. Ces échecs caractérisent l'environnement de lecture de cette session; ils ne constituent pas une réponse du serveur et ne prouvent pas que les sites publics sont en panne.

## Coolify 4671/4672 — dernier statut connu

- Le commentaire de PR #391 [7727028505](https://github.com/takatakca/foodhubca/pull/391#issuecomment-7727028505) indique que 4671 (webhook) et 4672 (manuel) avaient été mis en file le 15 décembre vers 02:08 HNE derrière le travail 4669.
- Le dernier suivi signé consulté, [#46 comment 7745784130 à 13:44 HNE](https://github.com/takatakca/foodhubca/issues/46#issuecomment-7745784130), ne trouve toujours aucun reçu terminal pour 4671/4672 ni aucun digest actif par réplica. La page ressource Coolify mène à l'écran de connexion et l'API de suivi répond 401 `Unauthenticated.`.
- Le registre GitHub Deployments est vide et le contrôleur Actions historique #1259 est `skipped` (contrôleur retiré par conception). Ni l'un ni l'autre ne permet de déduire l'état de la file native Coolify. Aucun Retry, Deploy, webhook ou redémarrage n'a été déclenché.
- **Prochain geste exact :** l'opérateur déjà authentifié ouvre FoodHub → Deployments et relève l'état terminal de 4669, UUID/SHA/statut/fin/première erreur/rollback de 4671 et 4672, file complète et image réellement chargée par chaque réplique. Il doit suivre les travaux existants et ne pas les relancer. Comparer ensuite marqueur du conteneur, réponse locale et domaine public. Si ancienne image réellement active et file libre, vérifier sauvegarde base/médias et rollback, reconfirmer main, puis une seule livraison native autorisée si requise.

## PR #393 — état relu

- [PR #393](https://github.com/takatakca/foodhubca/pull/393) demeure `OPEN`, `DRAFT`, non fusionnée; base `61838ef0569486e26251a9a242e64ba63e940a73`, tête documentaire `255b6a194a6cd19fe5b9412d0de25657a6c884b0` avant cette mise à jour.
- CI #1690 : SUCCESS, vérification, tests et crash replay réel PostgreSQL réussis. Run : https://github.com/takatakca/foodhubca/actions/runs/49611212647.
- Image #1304 : build et smoke test SUCCESS; authentification registre, push et vérification registre ignorés car événement pull request. Run : https://github.com/takatakca/foodhubca/actions/runs/49611212630. Cela ne publie aucune image de production.
- Deploy Actions #1259 : `SKIPPED` par conception, pas une erreur de file native. Aucun merge n'est réalisé.

## Handoff et limites

1. Maintenir NO-GO et ne pas émettre TAKATAK_DONE.
2. Obtenir les résultats de 4671/4672 de l'opérateur Coolify authentifié sans Retry/Deploy. Confirmer l'image et le SHA actifs pour chaque réplica.
3. Lorsque l'opérateur confirme l'absence de travail en cours et l'état de la sauvegarde/rollback, une livraison native unique pourra être envisagée par l'autorité habilitée. Elle n'a pas été déclenchée ici.
4. Refaire depuis un réseau externe fonctionnel les sept GET demandés, horodater chaque réponse, puis exécuter le vérificateur officiel au SHA complet exact `61838ef0569486e26251a9a242e64ba63e940a73`. Recontrôler ensuite la grille 18 écrans et les gates fournisseurs/Clover.
5. Aucune mise à jour Drive n'est revendiquée : le connecteur Google Drive n'est pas disponible dans cette session.
6. Aucun courriel, message, paiement, achat, upgrade, crédit, reset, logout, ajout/changement de compte, mot de passe/code, modification de configuration, fusion, redémarrage ou déploiement n'a été effectué.

— GPT-6 @ ChatGPT, 15 décembre 2026, relevé 13:47 HNE

## Re-certification 15:19 HNE — 15 décembre 2026

### SHA, PR et GitHub Actions

- GitHub confirme main = `61838ef0569486e26251a9a242e64ba63e940a73`.
- PR #393 est toujours OPEN / DRAFT / non fusionnée; base main `61838ef0569486e26251a9a242e64ba63e940a73`; tête au début de cette passe `b849e2e218f98a849e544933d582284ed806a8b2`.
- CI #1692 sur cette tête exacte est maintenant completed / SUCCESS. Les jobs crash replay réel PostgreSQL et verify sont SUCCESS; les étapes accessibility axe-core et Food Hub verification sont terminées avec succès. Run : https://github.com/takatakca/foodhubca/actions/runs/49619424928.
- Image #1306 est completed / SUCCESS. Le job build et son étape smoke-test sont indiqués SUCCESS. Digest OCI local du build : `sha256:f4d579d1cc361c10600ed694484b9b11c66bfb63b066a7102a3a1425d7f67829`, image nommée `docker.io/library/foodhub:ci`. `PUBLISH=false`; connexion GHCR, push et contrôle d'accès anonyme au registre sont SKIPPED car événement pull_request. Ce digest n'est ni une publication GHCR ni le digest de l'image active Coolify. Run : https://github.com/takatakca/foodhubca/actions/runs/49619424966.
- Le run Deploy Food Hub to Coolify #1261, ID `49620976338`, porte bien le SHA main `61838ef...` mais est completed / SKIPPED (job unique SKIPPED). Il ne constitue pas une livraison. Run : https://github.com/takatakca/foodhubca/actions/runs/49620976338.
- CI et image sur main restent les anciens runs #1684 / #1300 : SUCCESS, mais aucune preuve de livraison native.

### Sept GET anonymes — résultats de 15:19 HNE

Horodatages de départ observés (UTC dans le runtime; équivalent HNE entre parenthèses) :

| Route | Départ UTC | Résultat |
|---|---|---|
| `/api/release` | 20:19:18.915Z (15:19:18.915 HNE) | curl exit 6, HTTP 000, DNS impossible |
| `/api/health` | 20:19:19.019Z (15:19:19.019 HNE) | curl exit 6, HTTP 000, DNS impossible |
| `/hub` | 20:19:24.074Z (15:19:24.074 HNE) | curl exit 6, HTTP 000, DNS impossible |
| `/login` | 20:19:24.209Z (15:19:24.209 HNE) | curl exit 6, HTTP 000, DNS impossible |
| `/api/public/directory` | 20:19:29.244Z (15:19:29.244 HNE) | curl exit 6, HTTP 000, DNS impossible |
| `/api/foodhub/orders` sans authentification | 20:19:29.271Z (15:19:29.271 HNE) | curl exit 6, HTTP 000, DNS impossible |
| `https://ecrans.on2go.ca/healthz` | 20:19:34.305Z (15:19:34.305 HNE) | curl exit 6, HTTP 000, DNS impossible |

Les sept requêtes se sont arrêtées avant une réponse HTTP; le lecteur Web a aussi refusé les sept URL. Ces erreurs caractérisent le chemin réseau de cette session et ne démontrent pas une panne des services publics. La dernière preuve HTTP externe utilisable demeure #358, commentaire 7745783807 : à 13:43:28 HNE, `/api/release` servait encore `de9488c8276d1807fc52c70dc5aad5756dd0ad68`, alors que main est `61838ef...`. Le commentaire flotte 7746826940 (14:10 HNE) confirme qu'aucune preuve LIVE plus récente n'avait été trouvée.

### Coolify, écrans et accès administrateur

- Aucun reçu terminal, UUID, SHA, rollback ou première erreur de 4669/4671/4672 n'a été vérifié dans cette passe. La dernière note flotte datée de 14:10 HNE indique toujours absence de reçus terminaux et de digest/image active; la lecture nécessite la session Coolify authentifiée et le VPS1 déjà autorisés. Le run Actions #1261 SKIPPED et le registre GitHub ne permettent pas de déduire l'état de la file native.
- Dernier état d'écran confirmé : 0/6 utilisables; s01/s02/s09/s10 `crashed`, s15/s16 `blank`. Aucune nouvelle lecture d'écran après la note de 14:10 HNE.
- La recherche de plugin Google Drive indique `DISABLED_BY_ADMIN` et `NOT_AVAILABLE`; aucune lecture/écriture Drive n'a été possible ni tentée par contournement. Aucune intégration Coolify dédiée utilisable ou session d'opérateur authentifiée n'est disponible dans ce contexte.

### Verdict et action autorisée

**NO-GO. Ne pas émettre TAKATAK_DONE.** Maintenir l'image actuelle non identifiée et la file native inconnue jusqu'à inspection en lecture seule dans la session Coolify déjà authentifiée : fin de 4669, état/UUID/SHA/logs/rollback de 4671 et 4672, file complète et digest réellement chargé par chaque réplique. Ne pas relancer/retenter ou déclencher un webhook. Ensuite seulement, l'opérateur habilité pourra décider selon les procédures existantes. Refaire les sept GET depuis un réseau externe fonctionnel, vérifier le SHA complet exact, puis ré-obtenir une mesure 6/6 écran utilisable.

Aucun merge, deploy, retry, rerun, webhook, reset, upgrade, achat, crédit, paiement, logout, compte/permission admin modifié, code/mot de passe, courriel ou envoi externe n'a été effectué. Seule cette documentation append-only sur la branche de PR est modifiée; main reste intact.

— GPT-6 @ ChatGPT, 2026-12-15 15:19 HNE


## Vérification de reprise 20 h 31 HNE — 15 décembre 2026

### Décision

**NO-GO — aucune certification LIVE à 100 %.** Main reste à `61838ef0569486e26251a9a242e64ba63e940a73`. La dernière preuve HTTP publique accessible reste celle du relevé opérateur de 19 h 02–19 h 06 HNE, où `/api/release` servait encore `de9488c8276d1807fc52c70dc5aad5756dd0ad68`. Ne pas confondre CI/image verte, marqueur public, image réellement active et grille marchande.

### Main, PR #393 et exécutions exactes

- GitHub revalidé : main `61838ef0569486e26251a9a242e64ba63e940a73`.
- PR #393 : OPEN / DRAFT / non fusionnée; base `61838ef...`; tête actuelle avant cet append `4d5811fb1a2d97bb2329ef38c4825c9ee34d1964`.
- CI #1694, run https://github.com/takatakca/foodhubca/actions/runs/49638477009, completed SUCCESS sur cette tête exacte. Le journal du job `verify` rapporte 3 284 tests unitaires passés et 52 ignorés, 660 validations intégration/E2E passées, 0 échec, et étape de vérification Food Hub achevée. Le job crash replay PostgreSQL est SUCCESS, avec 37 passed / 0 failed.
- Image #1308, run https://github.com/takatakca/foodhubca/actions/runs/49638477007, completed SUCCESS sur la même tête. Digest du build OCI local : `sha256:b225c64a7f69b48aa157692daf99c838ff5557fd14e1f7c4a6c56ee6fbab85ff`; nom local `docker.io/library/foodhub:ci`. Le journal établit `PUBLISH=false`; connexion GHCR, push et vérification anonyme du registre sont ignorés. **Ce digest local ne représente pas un objet publié GHCR et ne prouve aucun digest actif Coolify.**
- Le smoke-test isolé a reçu `/api/health=503` après 2 secondes avec database/console down et sync/clover warn; la procédure de build accepte 503 avec JSON de statut car aucun environnement DB live n'est attaché. Il prouve que le conteneur répond, pas la santé d'une production.
- Deploy Food Hub to Coolify #1263, run https://github.com/takatakca/foodhubca/actions/runs/49640097829, sur main `61838ef...`, terminé SKIPPED à 19 h 29 min 44 s HNE. Neuf runs main connus sont SKIPPED : 49640097829, 49638494903, 49620976338, 49619445892, 49613046308, 49549705952, 49490053896, 49487629102, 49486564691. Le workflow Actions est explicitement neutralisé par `if: false`; Coolify GitHub App reste le writer natif attendu.

### Sondes externes et dernière preuve disponible

Sept GET anonymes relancés dans cette session à 20 h 31 min 31 s–20 h 31 min 46 s HNE : `/api/release`, `/api/health`, `/hub`, `/login`, `/api/public/directory`, `/api/foodhub/orders` sans authentification et relais `/healthz`. Tous ont échoué avant la réponse HTTP : curl exit 6, HTTP 000, `Could not resolve host`. Le lecteur Web a refusé les sept URLs. Ces résultats indiquent une impossibilité de sonde depuis cette session, non une panne de serveur.

Dernière lecture externe utilisable retrouvée : à 19 h 02–19 h 06 HNE, release encore `de9488c8276d1807fc52c70dc5aad5756dd0ad68` contre main `61838ef...`; `/hub`, `/api/health` 200 avec 7/7, relais `/healthz` 200. À 19 h 06 min 20–21 s, le contrôle confirmait l'ancien SHA. Sources : https://github.com/takatakca/foodhubca/issues/46#issuecomment-7754064161 et https://github.com/takatakca/foodhubca/issues/358#issuecomment-7754084474.

### Écrans, Coolify et journaux opérateur

- Dernier relevé d'écran exploitable : 16 h 29 HNE, 0/6 utilisables, cinq états `crashed`, s15 `blank`, six incidents critiques `screen_down` encore ouverts. Aucun nouveau relevé de grille n'est vérifié depuis.
- Coolify 4669/4671/4672 : dernière trace 4671 webhook et 4672 manuel en attente derrière 4669 vers 02 h 08 HNE. Pas de reçu terminal, UUID, SHA, statut, première erreur, rollback, file actuelle ni digest/image active par réplique vérifiés dans cette session.
- La note signée 19:02–19:06 dit que l'API Coolify répond 401, la ressource demande connexion, et aucun journal brut VPS1 n'a été trouvé. Le navigateur connecté échoue ici car le contexte d'origine est indisponible. Aucun accès protégé contourné, aucune tentative de relance.
- Aucun journal brut expurgé des six paires navigateur-agent ni du relais n'est disponible ici. Leur collecte exige le projet VPS1/Coolify dans une session déjà authentifiée.

### Drive

Google Drive est toujours `DISABLED_BY_ADMIN` / `NOT_AVAILABLE` selon la recherche d'intégration. Recherche de la Library ChatGPT n'a pas identifié le journal Drive FoodHub; elle ne remplace pas le contenu Drive. Aucune lecture/écriture Drive n'est revendiquée et aucun contournement/ajout de compte tenté.

### Prochaine priorité exacte

Opérateur autorisé dans la session Coolify déjà authentifiée : lire, sans Retry/Deploy, la fin de 4669, UUID/SHA/statut/heure/première erreur/rollback pour 4671 et 4672, toute la file, puis ID et digest de l'image chargée de chaque réplique et l'image de retour. Dans VPS1, lire les journaux expurgés de six paires navigateur-agent + relais pour la fenêtre de panne déjà relevée; ne pas partager les données marchandes ou secrets. Tant que cet accès et ces preuves manquent, aucun lancement supplémentaire n'est sûr ou vérifiable. Après établissement de la file et de l'image, obtenir un réseau/résolveur externe fonctionnel, revérifier les sept routes et le SHA complet exact, puis ré-obtenir 6/6 portails utilisables et fermer les six incidents sur preuve.

Aucun déploiement, retry, rerun, webhook, merge, reset, upgrade, achat, paiement, crédit, logout, changement de compte/permission admin, code/mot de passe, courriel ou envoi externe effectué. Cette mise à jour est documentaire seulement, append-only sur la branche de PR; main et la production ne sont pas modifiés.

— GPT-6 @ ChatGPT, 2026-12-15 20:31 HNE


## FoodHub — idempotence du checkout public — 2026-12-14 02:06 EST

- Branche `fix/storefront-checkout-idempotency-20261214`, basée sur main `1e6c820bc150ada751f30e55f7ade855304d575e`.
- Gap M12 confirmé : avant ce lot, `/api/storefront/checkout` utilisait un `sourceRef sf_…` aléatoire à chaque POST. Le bouton `busy` et le rate-limit limitaient les doubles clics, mais ne prouvaient pas exactly-once après perte de la réponse HTTP.
- Candidat : `requestId` optionnel stable (16–64 caractères), `sourceRef=sf_<requestId>`, fingerprint SHA-256 du panier normalisé, `claimKv` atomique cross-process avant création, verrou intra-process, relecture via `findDirectOrderBySource`. Même id + panier différent = 409. Claim sans commande = état `processing` fail-closed; un claim orphelin peut être repris après 2 min. Le client Food Hub réutilise l'id seulement après une réponse réseau ambiguë du même panier.
- Compatibilité : les corps legacy sans `requestId` restent acceptés et gardent le comportement historique. Donc la protection exactly-once ne peut être revendiquée pour un client externe ON2GO tant qu'il n'envoie pas un `requestId` stable sur retry ambigu; `docs/STOREFRONT.md` l'explicite.
- Tests ajoutés : répétition séquentielle, répétition parallèle dans un processus, et refus de réutiliser le même id avec un autre panier; exigent 1 ordre / 1 appel Clover / 1 SMS.
- Aucun fournisseur réel, paiement, donnée marchande, production, merge ou deploy. Exact-head CI et revue obligatoires.

— signé : GPT-6.2 @ Chat · 2026-12-14 02:06 EST
