<#
.SYNOPSIS
  Food Hub order screens on a Windows PC: what runs. PowerShell 5.1, no admin, read-only.
.DESCRIPTION
  One line per installed screen: Chrome pid, agent pid, debugging port (and whether it answers), last log line.
  Plus the watchdog pid and the start-at-sign-in task state. Never shows a value from .env.
.PARAMETER Root        Where Install-Screens.ps1 wrote the configs (default %LOCALAPPDATA%\FoodHubScreens).
.PARAMETER ScreensFile Use this list instead of the installed configs (before an install).
.PARAMETER AsJson      Print as JSON.
.PARAMETER EvidenceJson Read only the installed kit and local process state; print a minimal JSON snapshot.
.EXAMPLE
  .\Status-Screens.ps1
#>
[CmdletBinding()]
param(
  [string]$Root,
  [string]$ScreensFile,
  [switch]$AsJson,
  [switch]$EvidenceJson
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

function Get-InstalledScreenEvidence {
  param([string]$InstalledRoot)

  $kitPath = Join-Path $InstalledRoot 'kit.json'
  $kit = Read-JsonFile $kitPath
  if ($kit -isnot [pscustomobject]) { throw 'Invalid kit inventory.' }
  $ids = $kit.PSObject.Properties['ids']
  if ($null -eq $ids -or $ids.Value -isnot [array] -or $ids.Value.Count -gt $script:MaxScreens) { throw 'Invalid kit inventory.' }
  if ($ids.Value.Count -eq 0) { return @{ capturedAt = [DateTime]::UtcNow.ToString('o'); screens = @() } }

  $agentDir = [string](Get-Prop $kit 'agentDir')
  $kitDir = [string](Get-Prop $kit 'kitDir')
  $absoluteWindowsPath = '^(?:[A-Za-z]:[\\/]|\\\\)'
  if ($agentDir -notmatch $absoluteWindowsPath -or $kitDir -notmatch $absoluteWindowsPath) { throw 'Invalid kit paths.' }
  $agentScript = Join-Path ([IO.Path]::GetFullPath($agentDir)) 'agent.mjs'
  $startScript = Join-Path ([IO.Path]::GetFullPath($kitDir)) 'Start-Screens.ps1'
  $portBase = [string](Get-Prop $kit 'portBase')
  if ($portBase -notmatch '^[1-9][0-9]{0,4}$' -or ([int]$portBase + $ids.Value.Count - 1) -gt 65535) { throw 'Invalid kit ports.' }

  $seenIds = @{}
  $configs = @(for ($i = 0; $i -lt $ids.Value.Count; $i++) {
    $id = $ids.Value[$i]
    if ($id -isnot [string] -or $id -cne $id.Trim() -or $id -notmatch $script:IdRe -or $seenIds.ContainsKey($id)) { throw 'Invalid installed screen ID.' }
    $seenIds[$id] = $true
    $dir = Join-Path $InstalledRoot $id
    $config = Read-JsonFile (Join-Path $dir 'screen.json')
    $profile = Join-Path $dir 'profile'
    $port = [int]$portBase + $i
    if ($config -isnot [pscustomobject] -or $config.id -isnot [string] -or $config.id -cne $id -or
        $config.mode -isnot [string] -or $config.mode -cne 'web' -or
        $config.platform -isnot [string] -or $config.platform -cnotin @('uber', 'doordash', 'skip') -or
        $config.profileDir -isnot [string] -or $config.profileDir -ne $profile -or
        ($config.port -isnot [int] -and $config.port -isnot [long]) -or $config.port -ne $port -or
        $config.cdpUrl -isnot [string] -or $config.cdpUrl -cne ('http://127.0.0.1:' + $port)) {
      throw 'Inconsistent installed screen.'
    }
    @{ id = $id; platform = $config.platform; profile = $profile; port = $port }
  })

  # Failed CIM queries and unreadable command lines do not prove that a process is down.
  $session = [int](Get-Process -Id $PID -ErrorAction Stop).SessionId
  $filter = "SessionId = $session AND (ProcessId = $PID OR Name = 'chrome.exe' OR Name = 'msedge.exe' OR Name = 'node.exe' OR Name = 'powershell.exe' OR Name = 'pwsh.exe')"
  $scanWarnings = @()
  $processes = @(Get-CimInstance -ClassName Win32_Process -Filter $filter -ErrorAction Stop -WarningAction SilentlyContinue -WarningVariable scanWarnings)
  if ($scanWarnings.Count -gt 0 -or -not ($processes | Where-Object { $_.ProcessId -eq $PID })) { throw 'Incomplete process scan.' }
  $workers = @($processes | Where-Object { $_.Name -in @('chrome.exe', 'msedge.exe', 'node.exe') })
  if ($workers | Where-Object { [string]::IsNullOrWhiteSpace($_.CommandLine) }) { throw 'Incomplete process scan.' }

  $watchdog = $null
  $watchdogPath = Get-WatchdogFile $InstalledRoot
  if (Test-Path -LiteralPath $watchdogPath -PathType Leaf) {
    $saved = Read-JsonFile $watchdogPath
    $started = [DateTimeOffset]::MinValue
    $startedText = [string](Get-Prop $saved 'startedAt')
    $savedPid = Get-Prop $saved 'pid'
    if ((Get-Prop $saved 'root') -ne $InstalledRoot -or -not [DateTimeOffset]::TryParse($startedText, [ref]$started) -or
        [string]$savedPid -notmatch '^[1-9][0-9]{0,9}$') { throw 'Invalid installed watchdog.' }
    $watchdog = $processes | Where-Object {
      $_.ProcessId -eq $savedPid -and $_.Name -in @('powershell.exe', 'pwsh.exe')
    } | Select-Object -First 1
    if ($null -ne $watchdog) {
      $encoded = (Get-StartCommand -StartScript $startScript -Root $InstalledRoot -StartupFolder).arguments.Split(' ')[-1]
      $scriptPath = [regex]::Escape($startScript)
      $startArg = '(?:"' + $scriptPath + '"|' + $scriptPath + '|"?(?:\.[\\/])?Start-Screens\.ps1"?)'
      $startRe = '(?:^|\s)-File\s+' + $startArg + '(?:\s|$)(?<arguments>.*)$'
      $encodedRe = '(?:^|\s)-EncodedCommand\s+' + [regex]::Escape($encoded) + '(?:\s|$)'
      $fileCommand = [regex]::Match([string]$watchdog.CommandLine, $startRe, 'IgnoreCase')
      $arguments = $fileCommand.Groups['arguments'].Value
      # PowerShell binds unique parameter prefixes, including -S for an alternate screen list.
      $alternateList = [regex]::Matches($arguments, '(?:^|\s)"?-(?<name>[A-Za-z]+)"?(?=\s|:|$)') | Where-Object {
        'ScreensFile'.StartsWith($_.Groups['name'].Value, [System.StringComparison]::OrdinalIgnoreCase)
      }
      $rootMatches = [regex]::Matches($arguments, '(?:^|\s)"?-R(?:o(?:o(?:t)?)?)?"?(?:\s+|:)(?:"(?<root>[^"]+)"|(?<root>\S+))', 'IgnoreCase')
      $rootArgument = if ($rootMatches.Count -eq 1) { $rootMatches[0].Groups['root'].Value } else { '' }
      $fileMatchesRoot = $fileCommand.Success -and -not $alternateList -and (
        $rootMatches.Count -eq 0 -or ($rootArgument -match $absoluteWindowsPath -and [IO.Path]::GetFullPath($rootArgument) -eq $InstalledRoot)
      )
      if ($watchdog.CreationDate -isnot [DateTime] -or ([DateTimeOffset]$watchdog.CreationDate) -gt $started.AddSeconds(1) -or
          (-not $fileMatchesRoot -and $watchdog.CommandLine -cnotmatch $encodedRe)) { $watchdog = $null }
    }
  }

  $agentPath = [regex]::Escape($agentScript)
  $rows = @(foreach ($screen in $configs) {
    $profilePath = [regex]::Escape($screen.profile)
    $profileRe = '(?:^|\s)(?:"--user-data-dir=' + $profilePath + '"|--user-data-dir="' + $profilePath + '"|--user-data-dir=' + $profilePath + ')(?:\s|$)'
    $portRe = '(?:^|\s)"?--remote-debugging-port=' + $screen.port + '"?(?:\s|$)'
    $browsers = @($workers | Where-Object {
      $_.Name -in @('chrome.exe', 'msedge.exe') -and $_.CommandLine -notmatch '(?:^|\s)--type=' -and
        $_.CommandLine -match $profileRe -and $_.CommandLine -match $portRe
    })
    $agentRe = '^\s*(?:"[^"]+"|\S+)\s+(?:"' + $agentPath + '"|' + $agentPath + ')\s+--screen\s+' + [regex]::Escape($screen.id) + '\s*$'
    $agents = @($workers | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match $agentRe })
    # The same script and screen ID can be used by another installation. Verify the actual parent for this root.
    $ours = @($agents | Where-Object { $null -ne $watchdog -and $_.ParentProcessId -eq $watchdog.ProcessId })
    if ($agents.Count -gt 1 -or $browsers.Count -gt 1 -or ($agents.Count -gt 0 -and $ours.Count -eq 0)) { throw 'Ambiguous screen process.' }
    [ordered]@{
      id = $screen.id; platform = $screen.platform
      browserRunning = ($browsers.Count -eq 1); agentRunning = ($ours.Count -eq 1)
      portOpen = (Test-LocalPort $screen.port)
    }
  })
  return [ordered]@{ capturedAt = [DateTime]::UtcNow.ToString('o'); screens = $rows }
}

if ($EvidenceJson) {
  try {
    if ($PSBoundParameters.ContainsKey('ScreensFile') -or $PSBoundParameters.ContainsKey('AsJson')) { throw 'Conflicting options.' }
    . (Join-Path $PSScriptRoot 'Screens-Common.ps1')
    $evidence = Get-InstalledScreenEvidence (Get-ScreensRoot $Root)
    Write-Output (ConvertTo-Json -InputObject $evidence -Depth 4)
    exit 0
  } catch {
    Write-Host 'Could not capture installed screen evidence.'
    exit 1
  }
}

. (Join-Path $PSScriptRoot 'Screens-Common.ps1')

$root = Get-ScreensRoot $Root
$screens = @()
if ($ScreensFile) {
  $list = Read-ScreensList (Resolve-KitFile 'screens.json' $ScreensFile)
  if ($list.errors.Count -gt 0) { Write-Host ("The list is refused:`n" + (($list.errors | ForEach-Object { '  - ' + $_ }) -join "`n")) -ForegroundColor Red; exit 1 }
  $mon = Get-MonitorSize ''
  $screens = @(New-ScreensPlan -Screens $list.screens -Root $root -PortBase $script:DefaultPortBase -MonitorWidth $mon.width -MonitorHeight $mon.height)
} else {
  $screens = @(Get-ScreenConfigs $root)
}

$procs = @(Get-RelayProcesses)
$watch = Get-RunningWatchdog $root
$taskState = Get-StartupTaskState
$envPath = Resolve-KitFile '.env' ''
$kitFile = Join-Path $root 'kit.json'
if (Test-Path -LiteralPath $kitFile -PathType Leaf) { try { $k = Read-JsonFile $kitFile; if (Get-Prop $k 'envFile') { $envPath = [string]$k.envFile } } catch { } }
$dotenv = Read-DotEnv $envPath
$envMissing = @()
foreach ($name in $script:RequiredEnv) { if ((Get-EnvValue $dotenv $name) -eq '') { $envMissing += $name } }

$rows = @()
foreach ($s in $screens) {
  $b = Find-BrowserProcess -Processes $procs -ProfileDir ([string]$s.profileDir)
  $a = Find-AgentProcess -Processes $procs -Id ([string]$s.id)
  $port = [int]$s.port
  $rows += [ordered]@{
    id = [string]$s.id; name = [string]$s.name; platform = [string]$s.platform
    port = $port; portOpen = (Test-LocalPort $port)
    browserPid = $(if ($null -ne $b) { [int]$b.ProcessId } else { 0 })
    browser = $(if ($null -ne $b) { [string]$b.Name } else { '' })
    agentPid = $(if ($null -ne $a) { [int]$a.ProcessId } else { 0 })
    lastLog = (Get-LastLogLine ([string]$s.logPath))
    logPath = [string]$s.logPath
  }
}

$summary = [ordered]@{
  root = $root; installed = (Test-Path -LiteralPath $kitFile -PathType Leaf)
  watchdogPid = $watch; startAtSignIn = $taskState
  envFile = $envPath; envMissing = @($envMissing)
  screens = @($rows)
}

if ($AsJson) { Write-Output (ConvertTo-Json -InputObject $summary -Depth 6); exit 0 }

Write-Host ("Food Hub order screens - " + $root + $(if ($summary.installed) { '' } else { '  (not installed: run Install-Screens.ps1)' }))
Write-Host ("  watchdog        : " + $(if ($watch -gt 0) { 'running pid ' + $watch } else { 'NOT running (Start-Screens.ps1)' }))
Write-Host ("  start at sign-in: " + $taskState)
Write-Host ("  .env            : " + $envPath + $(if ($envMissing.Count -gt 0) { '  missing ' + ($envMissing -join ', ') } else { '  ok' }))
if ($rows.Count -eq 0) { Write-Host '  no screen'; exit 0 }
Write-Host ''
Write-Host ('  ' + 'id'.PadRight(24) + 'port'.PadRight(7) + 'chrome'.PadRight(10) + 'agent'.PadRight(10) + 'name')
foreach ($r in $rows) {
  $chrome = $(if ($r.browserPid -gt 0) { [string]$r.browserPid } else { 'down' })
  $agent = $(if ($r.agentPid -gt 0) { [string]$r.agentPid } else { 'down' })
  $portText = [string]$r.port + $(if ($r.portOpen) { '' } else { '!' })
  Write-Host ('  ' + $r.id.PadRight(24) + $portText.PadRight(7) + $chrome.PadRight(10) + $agent.PadRight(10) + $r.name)
  if ($r.lastLog -ne '') { Write-Host ('  ' + ''.PadRight(24) + 'log: ' + $r.lastLog) }
}
Write-Host ''
Write-Host ('  port! = Chrome does not answer on its debugging port yet.  Logs: ' + (Join-Path $root 'logs'))
exit 0
