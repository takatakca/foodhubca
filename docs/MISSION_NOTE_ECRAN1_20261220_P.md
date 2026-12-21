# ÉCRAN1 — Mission note P — 2026-12-21 05:25 UTC (00:25 EST)

Orders recorded: Matt's 22:08/22:14/22:26/22:28 EST orders (never disconnect ÉCRAN1; 90+ projects; PRs to zero; Allow always) and the 00:15–00:19 EST fact: Contabo says VPS2 vmi3681142 (209.145.49.63) was migrated to another host; retest still 000; Matt's approved answer was sent by Matt to support@contabo.com (ticket [support ticket no. withheld]). I send NO email. Hard bans unchanged (no email, no reset/force-push, no payment/cancel, no logout/Add account, no cloud/environment change). FoodHub HOLD kept; single register NDG [NDG register id withheld], never [read-only merchant id withheld]; orders NO-GO.

## Verified live 05:20Z (UTC) — with proxy caveat
- Allowed hosts, real slow failures (HTTP 000 after ~4.7 s, connection closed mid-exchange): foodhub.on2go.ca /api/release, /api/health, /hub; flexs.ca; qmaps.ca. Same VPS2 symptom on three apps.
- Allowed hosts answering 200: takatak.ca /api/health/ready (1.33 s), www.takatak.ca, mimt.ca, app.mimt.ca, r2nette.ca.
- NOT evidence of outage: ecrans.on2go.ca, bmbd.ca, pppmtl.com, on2go.ca, api.qmaps.ca, www.qmaps.ca returned 000 in ~0.03–0.33 s because this session's proxy refuses them (HTTP 403 "this session's network settings don't allow this host"); I did not change the environment. Coolify not reachable from here either.
- foodhubca main = 74c113c8 (#417 merged, NOT live; no deploy proof).

## foodhubca drafts (all on HOLD, none merged/deployed)
- #418 (mine, f0f32f42): per-screen mem_limit/memswap_limit 1536m. CI: verify success, Crash replay success, image success; public-release-proof FAILURE only because the live site is unreachable. Files disjoint from #419/#420 (deploy/screens/generate-lib.mjs, docker-compose.yml, one test).
- #419 (baf97759, "HOLD · Do not merge or deploy · Bound stalled Chromium heartbeat probes"): verify, Crash replay, image success; public-release-proof failure (site down). Files: agent.mjs, tests, WORKLOG, AGENT_HANDOFF.
- #420 (53bc731c, "HOLD · Do not merge or deploy · Release abandoned screen gateway requests"): verify, Crash replay, image success; public-release-proof failure (site down). Files: gateway.mjs, tests, WORKLOG, AGENT_HANDOFF. Codex: "No deployment or automatic merge"; "The two relay draft branches share handoff files. Preserve both entries if they ultimately land together."
Merge-ready by CI but forbidden by hold: memory cause/stability not proven.

## Memory-consumer inventory (what is known; operator measurement still missing)
Known consumers on VPS2 (11,960 MiB, no swap): six linuxserver/chromium containers (shm 1 GiB each, previously uncapped), their six agents, the gateway (retained 24 abandoned HTTP + 24 WebSocket requests in Codex's synthetic reproduction, #420), the Food Hub app, relay/control plane, Coolify. Candidate retention mechanisms with repo evidence: uncapped Chromium (#418), unbounded heartbeat probes (#419), abandoned gateway requests (#420). NOT measured: per-container RSS, real socket count, who holds swap/limits. Second production write source ("deuxième source d'écriture production") and the official Skip/Uber/DoorDash apps in virtual screens: not verifiable from this session (no VPS2/Coolify/DB access); recorded as blocked, not done.

## Other PRs (live)
qmaps #500 draft (118768c6, public-probes failure; qmaps.ca now also unreachable, same VPS2 symptom — not diagnosable by probes now), academytakatak #14 draft (9c439933), takatak-v1 #678 draft (64eb087a, do-not-merge until #675 receipt). Merged/closed by me: 0. takatak.ca live and 200; still 272 behind main (deploy needs #675 receipt).

## TAKTAK_DONE
NOT written: work is not finished (blocker: FoodHub/VPS2 down, operator measurements absent).

## Blockers word for word
- "Restore host headroom before rollout."
- "An authorized operator is needed for both and for merchant verification."
- "this session's network settings don't allow this host"
- "Sauvegarde Supabase vérifiée et restauration testée : NON."
- "GitHub access to this repository is not enabled for this session."

— signé : INFO HAVANA — info@havanaresort.ca — ÉCRAN1 — 2026-12-21 05:26 UTC
