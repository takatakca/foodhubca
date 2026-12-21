# ÉCRAN1 — Mission note T — 2026-12-21 07:10 UTC (02:10 EST) — 30-min stability result + HANDOFF TO PC ÉCRAN1

Orders recorded: Matt 01:34 EST: no more cloud; this Cloud session cannot change environments; finish the series, write this handoff, then STOP all Cloud work and wait for the PC ÉCRAN1 session. Hard bans: no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change. Orders NO-GO; the single NDG register only (ids are kept out of this public repo; see Matt's private record).

## 1. 30-minute FoodHub stability series — COMPLETE (read-only GETs)
- Window 06:34:50Z → 07:05:30Z (30 min 40 s): 87 rounds × 3 endpoints (/api/health, /api/release, /hub) = 261 requests: **261/261 HTTP 200, 0 non-200**, latency max 0.97 s, mean 0.39 s. Every round reported shortSha c2c4a1b.
- Earlier series agree: 05:42–05:44Z 36/36 and 06:09–06:17Z 22 rounds, 0 failures. No failed GET since recovery at or before 05:42Z (~85 minutes of observation in three series).
- /api/health 06:34:42Z: ok, 7/7 (database, sync, watchtower, recovery, inbox, clover, console).
- /api/release 07:06:18Z: sha c2c4a1bf4056a0900c88a482ea32557699826503 (the #416 merge). `npm run verify:live` (read-only) on that SHA at 05:44Z: 6 PASS.
- Claim limit: proves no failed GET for 30+ minutes. It does NOT prove the memory cause, orders, kitchen or Clover binding.
- Raw files lived in the cloud scratchpad and will vanish; the numbers above are the record.

## 2. State at handoff
- main foodhubca = 74c113c8 (#417 merged 03:05Z) but NOT live: production serves c2c4a1bf. #417 live needs an authorized native Coolify deploy (agents are NO-GO on Coolify/VPS2/Contabo; never deploy by hand).
- #418 (mine: mem_limit/memswap_limit 1536m per web screen, head f0f32f42), #419 (baf97759), #420 (53bc731c): drafts, HOLD by Matt. CI: verify/Crash replay/image success; public-release-proof red. Disjoint files except #419/#420 sharing WORKLOG.md and docs/AGENT_HANDOFF.md (keep both entries). Reconcile #418 with Codex branch 27e0b90 (offline capacity plan).
- Codex #411 05:37Z (quote): "New evidence at 00:33:32 EST. FoodHub database traffic returned from the VPS2 network origin, including writes to documents and KV. The historical timer is also active. Two conditional lock updates at 00:33:35 showed no affected row." Possible SECOND WRITE SOURCE (old VPS2 origin plus the serving host). Same comment: "Preserve the no-restart and no-second-rollout order. Check both schedulers, guest, ingress, native deployment queue and measured RAM before any redelivery or deployment."
- Memory evidence (#411, Codex, 2026-12-20 EST): kernel global OOM kills of Chromium s15 19:45:19, s16 19:55:40, s16 20:39:28, s01 21:26:24, s02 21:35:04; 55 MiB available of 11,960 MiB, no swap, load 177.70 at 21:28:20. Repo: deploy/screens/docker-compose.yml had no mem_limit (cap exists only in draft #418). #419 = unbounded heartbeat probes; #420 = abandoned gateway requests retained (24 HTTP + 24 WebSocket in reproduction). NOT measured: per-container RSS, real sockets, swap/limits applied, which screen grew, outage cause (memory vs guest/network vs host).
- qmaps #500 draft (public-probes red; API serves old 8e6ffa90; /api/v1/collections 404; deploy qmaps main 439fb2e2 first). academytakatak #14 draft (closed-unmerged base; owner decision; no Coolify proof). takatak-v1 #678 draft ("NE PAS FUSIONNER avant le reçu #675"; #675: "Sauvegarde Supabase vérifiée et restauration testée : NON."). takatak.ca live 200, 272 commits behind main. review.takatak.ca no public DNS. TAK Auth/KnowledgeAI decision package final (knowledgeAI 4f87813e), nothing activated. Rapide r2fca outside scope.
- cake-concierge (attached): #7 NOT merged — Matt: no merge without proven green CI; its CI jobs have 0 steps / no runner (Actions budget block); wait for runner/billing. #6 draft untouched. seotakatak: documented not live (NXDOMAIN, NS mismatch); unprobeable from the cloud proxy.
- Law 25/visual PRs (compassion-connect #3, on2goca #40/#42, rentautoca #48, r2fca #16, promohavanaca #61): not touched.

## 3. HANDOFF — exact next steps for PC ÉCRAN1, in order
1. Re-read, don't trust: `git fetch`; `gh pr list` on foodhubca, qmaps, ACADEMYTAKATAK, takatak-v1, cake-concierge; timestamped curl of /api/release, /api/health, /hub.
2. Repeat the 30-min series from the PC. Cloud-proxy refusals (ecrans.on2go.ca, bmbd.ca, pppmtl.com, on2go.ca, api.qmaps.ca, seotakatak hosts) were NOT outages.
3. VPS2 measurements (operator/PC): `docker stats --no-stream`, `free -m`, swap, `dmesg | grep -i oom`, per-container limits, gateway socket counts, which scheduler(s) run — answers memory cause and the second-write-source question. No fleet restart, no redeploy.
4. Second write source: confirm exactly one scheduler/origin writes; compare lock-update logs; decide which origin is authoritative before any deploy.
5. Only after 3–4 and Matt's go: #417 live via native Coolify deploy of 74c113c8, then `npm run verify:live -- --url https://foodhub.on2go.ca/ --sha 74c113c898a1c5c39a9b67c297f927e3944c35f7` (expect 6 PASS) and the verify-production workflow. Merged ≠ live.
6. #418/#419/#420 stay HOLD until cause/stability proven; then #418 → #419 → #420 with green CI and Matt's yes.
7. Official Skip/Uber/DoorDash apps in virtual screens; Clover binding/capture/proof order for the single NDG register (never the read-only dormant merchant): PC/operator work; orders NO-GO until complete proof.
8. cake-concierge #7: re-run CI when a runner returns; merge only if green.
9. Write TAKTAK_DONE only when all of the above is verified. This note does NOT contain it.

## Blockers word for word
- "A cloud session can't change environments once it starts" (Matt's screen check)
- "Restore host headroom before rollout."
- "Preserve the no-restart and no-second-rollout order."
- "An authorized operator is needed for both and for merchant verification."
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "this session's network settings don't allow this host"
- cake-concierge CI: 0 steps, no runner.

## Housekeeping
Notes P–S had a support ticket number and merchant ids; I redacted the current files in commit 910f44f0 (git history of the branch still contains them; no history rewrite, by rule). Drive copies P–S still contain them (private Drive, owner's call).

## STATUS
Cloud ÉCRAN1 work STOPPED after this note. TAKTAK_DONE: NOT written (mission continues on PC). Handoff id: ECRAN1-CLOUD-HANDOFF-20261221-T.

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 (Cloud) — 2026-12-21 07:11 UTC
