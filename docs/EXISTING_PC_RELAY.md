# Existing Windows PC screens — continuity findings

Use the existing PC installation first. No PC processes, profiles, scheduled tasks or settings were changed by this investigation. This Linux cloud session does not have a verified connection to the owner's Windows PC.

## Evidence found

- `foodhubca` commit `acd58d41097f434653d8618f0aec21bc95af0f62`, Oct 29, 2026 at 05:00 EDT: Windows kit built by Claude on the owner's PC. Its commit message records zero PowerShell parser errors, dry runs and a real install into a scratch root, with the token never written. It explicitly says the Scheduled Task was never registered on that PC during this test.
- Commit `f6dccb29397b37d338efc12807cce54e9701a73b`, Oct 29 at 05:07 EDT: Chrome 142 / Windows 11 behavior measured and `--restore-last-session` removed, retaining sign-ins through existing profile cookies.
- `tests/screens-relay-windows.test.ts` shows what the install validation did: three synthetic web screens under a temporary `foodhub-screens-*` root, `-NoTask -SkipNpm`; Start/Stop were dry runs; Status found zero browser/agent PIDs. The temporary root is removed after the test. This proves the installer was exercised, not that 54 real accounts were deployed or logged in.
- Public PR107 contains the Windows kit; PR110 is the Linux relay gateway; PR112 is the one-command Linux setup. Those Linux PRs do not establish the Windows PC's current state.
- `docs/REGISTRE_TAKATAK.md` section 4.2 lists the source changes as merged but leaves deployment, token/domain configuration, setup and owner sign-in as remaining steps. This note may predate a subsequent private/local installation; it does not disprove the user's report.
- Public agent board inspection is now complete for the retrieved snapshot: followed the actual public `?timeline_page=1`, `=2`, `=3` links and deduplicated 360 timeline nodes (matching the current totalCount), including 354 comments. The original snapshot had 358 nodes; two arrived during investigation. The source HTML and deduplicated comments are saved alongside this note. Board comment https://github.com/takatakca/foodhubca/issues/105#issuecomment-6492700891 explicitly confirms the Windows kit dry-run + real install test, with the task never registered there. No later public comment establishes real-account PC installation/current sessions. No Google Drive or ChatGPT-history connector is available in this session. The owner's local/private notes may have later installation evidence.

## Existing layout and preservation

Default installed state: `%LOCALAPPDATA%\FoodHubScreens`. An explicit `-Root` wins, then `FOODHUB_SCREENS_ROOT`, then the default.

- `<id>\profile`: persistent Chrome profile, including existing provider sessions; preserve it.
- `<id>\screen.json`: local screen configuration, no secret.
- `kit.json`: actual kit directory, manifest path, environment-file path, registered screen IDs and port base.
- `logs\<id>.log`: local heartbeat/watchdog logs.
- Windows Scheduled Task: `FoodHub Screens`; fallback is `FoodHub Screens.cmd` in the current user's Startup folder.

The documented `C:\FoodHub\screens\` source directory is an example, not a verified installation path. Resolve the actual path from `kit.json`.

The installer does not delete existing profile contents (`New-Item -Force` creates/reuses directories), but it rewrites `screen.json` and `kit.json`; changing the list also changes which IDs start. Therefore installation is not a read-only status check and should not be rerun before discovering existing state.

## Retrouver le dossier sur le PC Windows

Sur le PC qui servait aux écrans, ouvrez **Magasins → Tablettes virtuelles → Retrouver le relais Windows** et extrayez le ZIP. Double-cliquez sur `Find-Screens.cmd` pour retrouver le dossier. Si vous travaillez depuis le dépôt, les mêmes fichiers se trouvent dans `deploy/screens/windows`. La fenêtre conserve le résultat. Dans PowerShell, vous pouvez aussi lancer `.\Find-Screens.ps1` sur le compte Windows qui utilisait les écrans. Le script vérifie la tâche **FoodHub Screens**, son raccourci de démarrage, le dossier local par défaut et tout dossier indiqué par `FOODHUB_SCREENS_ROOT` ou `-Root`. Il affiche les dossiers avec un `kit.json` reconnu, les sources et le nombre d’écrans configurés. L’option `-AsJson` fournit le même résultat structuré.

`found` confirme l’emplacement d’une configuration. `not_found` signifie qu’aucune configuration n’a été trouvée aux emplacements vérifiés. `inconclusive` indique qu’une source n’a pas pu être vérifiée, par exemple un ancien raccourci sans chemin explicite. Le localisateur ne lance aucun script trouvé et ne lit ni profils, ni journaux, ni fichiers de configuration confidentiels. Gardez les chemins complets dans les notes privées. Pour relever les écrans de cette installation, double-cliquez sur `Check-Screens.cmd` dans le dossier extrait. Choisissez le dossier du relais si le programme le demande. Le fichier JSON horodaté indique la plateforme d’installation (`installedPlatform`), les processus et l’état du port. Si le kit a pu identifier un portail ouvert, `observedPlatform` et `observedAt` indiquent la plateforme observée et l’heure. Un ancien exporteur laisse ces deux valeurs à `null`, même si le navigateur fonctionne. En cas de retour à un ancien kit, gardez ses relevés comme inventaire du poste et refaites l’observation du portail avec le kit actuel. Pour confirmer le compte marchand et la livraison d’une commande, il faut ensuite les observer sur la tablette de la cuisine.

## Read-only checks on the existing PC

In PowerShell on that PC, determine the existing root and script location:

```powershell
$screenRoot = if ($env:FOODHUB_SCREENS_ROOT) { $env:FOODHUB_SCREENS_ROOT } else { Join-Path $env:LOCALAPPDATA 'FoodHubScreens' }
$manifestPath = Join-Path $screenRoot 'kit.json'
if (Test-Path -LiteralPath $manifestPath) {
    $kit = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    $statusScript = Join-Path $kit.kitDir 'Status-Screens.ps1'
    $state = & $statusScript -Root $screenRoot -AsJson | ConvertFrom-Json
    $state | Select-Object installed, watchdogPid, startAtSignIn, envMissing, @{Name='screenCount';Expression={@($_.screens).Count}}
    $state.screens | Select-Object id, platform, browserPid, agentPid, port, portOpen
} else {
    Write-Output 'No kit.json at this root; check the existing shortcut or Scheduled Task for its custom -Root before concluding it is missing.'
}
```

This reads status only. It does not restart browsers, change sessions, register tasks or print .env values. Keep any output containing real screen names/paths/logs private. `installed=true` establishes that configs exist; browser/agent PIDs and port responses show local process state; current Food Hub heartbeats and an owner view of each platform establish whether actual provider sessions work.

## Verify the 16 observed screen and tablet pairs

Use the existing Windows account and installation. Before collecting the time-sensitive files, observe which PC slot and Food Hub screen correspond to each physical tablet. On the tablet, its signed-in `/api/foodhub/devices` response identifies the enrolled device in `thisDevice`. Record the three IDs from the observation in a private `pairs.json`. A kitchen can have several tablets. The same kitchen or restaurant name alone cannot identify a pair.

```json
{"pairs":[{"pcScreenId":"SCREEN_ID_UBER_1","screenId":"s01","deviceId":"example-tablet-id","witnessedAt":"2026-12-01T15:08:12Z"}]}
```

This one-row example illustrates the different ID namespaces. A Windows slot can have a different Food Hub ID configured for its heartbeat. Keep the existing settings and record the association witnessed on the screens. Record the actual time of the physical observation in `witnessedAt` (ISO 8601 with timezone). After the screen moves to another kitchen or merchant store, confirm the restaurant in Food Hub, observe the PC slot and tablet again, and record the new observation time. A timestamp from the previous assignment cannot verify the new pair. Older three-ID witness lists still work for screens with no recorded change of kitchen or store. Store these files in a private folder outside the repository.

1. From an already authorized Food Hub console session with visibility of the intended kitchens, save the successful JSON responses of `GET /api/foodhub/screens` and `GET /api/foodhub/devices` as UTF-8 `screens.json` and `devices.json`. Obtain both immediately before sampling the PC, using synchronized clocks.
2. On the PC, run the reviewed script with the root of the current installation. The evidence mode reads the IDs in `kit.json`, their installed configs and the local process state. Retained profiles outside that manifest are excluded. It outputs the local ID, `installedPlatform`, and three booleans for the matching browser, matching agent and open local port. It also checks the local browser on the slot’s profile and debugging port for an identifiable merchant portal. The export records the provider in `observedPlatform` and the time in `observedAt`. If several tabs are present, the listener belongs to another process, or the page cannot be identified, the current platform remains unverified. Preserve the existing session and record the discrepancy for the operator. The export omits page addresses and titles. An ambiguous process or incomplete inventory can prevent the entire capture. Preserve the installation during investigation.
3. Run the comparison promptly in the same private working folder. With the kit checkout and installed root set as `$checkout` and `$screenRoot`, the commands are:

```powershell
$capture = & (Join-Path $checkout 'deploy/screens/windows/Status-Screens.ps1') -Root $screenRoot -EvidenceJson
if ($LASTEXITCODE -ne 0) { throw 'PC capture unavailable.' }
$capture | Set-Content -LiteralPath pc.json -Encoding UTF8
node (Join-Path $checkout 'deploy/screens/verify-pairs.mjs') --pc pc.json --screens screens.json --devices devices.json --pairs pairs.json
```

Use the capture script and comparator from the same checkout. Archived PC exports that contain only `platform` describe the initial installation. The current comparator returns `pc_provider_unobserved` for those records, even when the label matches the console. Capture again on the existing PC. After rolling back the tools, the earlier comparator cannot establish the current platform. Preserve archived files for their original date.

The default target is 16 observed pairs. Exit 0 means the supplied observations have matching platform and kitchen, distinct IDs, live PC processes and fresh Food Hub signals, including a tablet heartbeat after enrollment. Exit 1 reports discrepancies or stale evidence. Exit 2 means the inputs could not be read or validated. The PC portal observation and relay heartbeat must each be at most 120 seconds old at capture and review. The tablet heartbeat window is 90 seconds. For a confirmed reassignment, the physical witness and all three observations must follow confirmation. Additional screens outside the 16 witnesses are listed separately within the supplied scope. Keep per-device results private. Provider account identity, real order receipt, kitchen ticket and the shared-line call each require a separate observation.

## Extend the existing manifest without changing account identities

Keep the actual `screensFile` recorded in `kit.json` and its existing ID → provider assignments. A factory `screens.54.example.json` is for a new installation; replacing a mixed 18-screen manifest with that preset could redirect an existing Uber profile to DoorDash even though the profile directory remains intact.

Food Hub now proposes only missing accounts toward 18 per provider and appends their slot numbers. After the PC inventory is verified, append those exact new IDs/providers to the existing manifest; retain every existing entry, profile directory and relay address. Check the proposed plan with `-DryRun` before applying a PC-side update. Creating Food Hub screen records does not itself start new PC browsers/agents.

## Concrete compatibility fix

The Windows kit still capped manifests at 50 screens even though the hub and relay generator support 99 and the owner requires 54. Updated the Windows validation limit to the shared 99-slot capacity and added cross-contract plus Windows-native dry-run regression coverage for accepting 54, unique ports/profiles, and rejecting 100. This changes source validation only and does not upgrade or alter the existing PC installation. Windows-native tests must run on the PC/Windows CI; Linux tests cannot establish current PC readiness.

— signé : Codex (unified-platform-workspaces) @ Codex cloud · 2026-11-04
