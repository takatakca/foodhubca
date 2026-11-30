<#
.SYNOPSIS
  Find existing Food Hub Windows relay installs for this user. PowerShell 5.1, read-only, no admin.
.PARAMETER Root
  An additional local root to check.
.PARAMETER AsJson
  Return the local roots and discovery results as JSON.
#>
[CmdletBinding()]
param([string]$Root, [switch]$AsJson)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Screens-Common.ps1')

$windowsPath = [IO.Path]::DirectorySeparatorChar -eq '\'
$roots = [ordered]@{}
$issues = [System.Collections.Generic.List[object]]::new()

function Add-Finding {
  param([string]$Source, [string]$Reason, [bool]$Incomplete)
  $issues.Add([pscustomobject]@{ source = $Source; reason = $Reason; incomplete = $Incomplete })
}

function Get-LocatorPath {
  param([string]$Path)
  if ($windowsPath) {
    if ($Path -notmatch '^[a-z]:[\\/]') { throw 'Expected a local absolute path.' }
    $pathBody = $Path.Substring(2)
  } else {
    if ($Path -notmatch '^/(?!/)') { throw 'Expected a local absolute path.' }
    $pathBody = $Path
  }
  if ($pathBody -match '[\x00-\x1f<>:"|?*]') { throw 'Unsupported path.' }
  $full = [IO.Path]::GetFullPath($Path)
  $base = [IO.Path]::GetPathRoot($full)
  if ($windowsPath -and [IO.DriveInfo]::new($base).DriveType -notin @('Fixed', 'Removable', 'Ram')) {
    throw 'Expected a local drive.'
  }
  if ($full.Length -eq $base.Length) { return $full }
  return $full.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
}

function Get-LocatorItem {
  # Inspect each component before entering it, so an offline share or junction is never followed.
  param([string]$Path)
  $full = Get-LocatorPath $Path
  $itemPath = [IO.Path]::GetPathRoot($full)
  $parts = @('') + @($full.Substring($itemPath.Length) -split '[\\/]' | Where-Object { $_ })
  foreach ($part in $parts) {
    if ($part) { $itemPath = Join-Path $itemPath $part }
    try { $item = Get-Item -LiteralPath $itemPath -Force } catch [System.Management.Automation.ItemNotFoundException] { return $null }
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected path.' }
  }
  return $item
}

function Add-LocatorRoot {
  param([string]$Path, [string]$Source)
  if (-not $Path) { return }
  try { $path = Get-LocatorPath $Path } catch { Add-Finding $Source 'unsupported_root' $true; return }
  if (-not $roots.Contains($path)) { $roots[$path] = [System.Collections.Generic.List[string]]::new() }
  if (-not $roots[$path].Contains($Source)) { $roots[$path].Add($Source) }
}

function Find-LauncherRoot {
  # Read the current and legacy Get-StartCommand shapes as text. A decoded Startup command is never invoked.
  param([string]$Arguments, [string]$Source)
  $options = '(?:-(?:NoProfile|NonInteractive|NoLogo)\s+|-(?:ExecutionPolicy|WindowStyle)\s+[a-z]+\s+)*'
  $arg = '(?:"[^"\r\n]+"|[^\s"\r\n]+)'
  $file = [regex]::Match($Arguments, "^\s*${options}-File\s+(?<script>$arg)(?:\s+-Root\s+(?<root>$arg))?\s*$", 'IgnoreCase')
  if ($file.Success) {
    $scriptPath = $file.Groups['script'].Value.Trim('"')
    $path = $file.Groups['root'].Value.Trim('"')
  } else {
    $encoded = [regex]::Match($Arguments, "^\s*${options}-EncodedCommand\s+([a-z0-9+/=]+)\s*$", 'IgnoreCase')
    if (-not $encoded.Success) { Add-Finding $Source 'unsupported_launcher' $true; return }
    try { $command = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($encoded.Groups[1].Value)) }
    catch { Add-Finding $Source 'unsupported_launcher' $true; return }
    $literal = "'(?:[^'\r\n]|'')+'"
    $launch = [regex]::Match($command, "^\s*&\s+(?<script>$literal)\s+-Root\s+(?<root>$literal)\s*$", 'IgnoreCase')
    if (-not $launch.Success) { Add-Finding $Source 'unsupported_launcher' $true; return }
    $scriptPath = $launch.Groups['script'].Value.Substring(1, $launch.Groups['script'].Length - 2).Replace("''", "'")
    $path = $launch.Groups['root'].Value.Substring(1, $launch.Groups['root'].Length - 2).Replace("''", "'")
  }
  if ($scriptPath -notmatch '(?:^|[\\/])Start-Screens\.ps1$') { Add-Finding $Source 'unsupported_launcher' $true; return }
  if (-not $path) { Add-Finding $Source 'legacy_implicit_root' $true; return }
  Add-LocatorRoot $path $Source
}

Add-LocatorRoot $Root 'explicit'
Add-LocatorRoot $env:FOODHUB_SCREENS_ROOT 'environment'

try {
  $tasks = @(Get-ScheduledTask -TaskName $script:TaskName -TaskPath '\')
  foreach ($task in $tasks) {
    $actions = @(Get-Prop $task 'Actions' | Where-Object { $_ })
    if ($actions.Count -eq 0) { Add-Finding 'scheduled_task' 'unsupported_launcher' $true }
    foreach ($action in $actions) {
      $exe = [string](Get-Prop $action 'Execute')
      if ($exe.Trim('"') -notmatch '(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$') {
        Add-Finding 'scheduled_task' 'unsupported_launcher' $true
        continue
      }
      Find-LauncherRoot ([string](Get-Prop $action 'Arguments')) 'scheduled_task'
    }
  }
} catch {
  if ($_.FullyQualifiedErrorId -notmatch '^CmdletizationQuery_NotFound(?:_TaskName|_TaskPath)?,Get-ScheduledTask$') {
    Add-Finding 'scheduled_task' 'unavailable' $true
  }
}

try {
  $shortcut = Get-LocatorItem (Get-StartupCmdPath)
  if ($null -ne $shortcut) {
    if ($shortcut.PSIsContainer -or $shortcut.Length -gt 64KB) { throw 'Unsupported Startup file.' }
    $lines = @([IO.File]::ReadAllLines($shortcut.FullName) | Where-Object { $_ -match '\S' -and $_ -notmatch '^\s*(?:@echo off|rem(?:\s|$))' })
    if ($lines.Count -eq 1 -and $lines[0] -match '^\s*start\s+""\s+/min\s+powershell\.exe\s+(?<args>.+)$') {
      Find-LauncherRoot $Matches['args'] 'startup'
    } else { Add-Finding 'startup' 'unsupported_launcher' $true }
  }
} catch { Add-Finding 'startup' 'unavailable' $true }

try { Add-LocatorRoot (Join-Path $env:LOCALAPPDATA 'FoodHubScreens') 'default' }
catch { Add-Finding 'default' 'unavailable' $true }

$candidates = @(
  foreach ($path in $roots.Keys) {
    $sources = @($roots[$path].ToArray())
    try {
      $manifest = Get-LocatorItem (Join-Path $path 'kit.json')
      if ($null -eq $manifest) {
        foreach ($source in $sources) { Add-Finding $source 'manifest_missing' $false }
        continue
      }
      if ($manifest.PSIsContainer -or $manifest.Length -gt 64KB) { throw 'Unsupported manifest.' }
      $kit = Read-JsonFile $manifest.FullName
      $idProperty = $kit.PSObject.Properties['ids']
      $kitDir = Get-Prop $kit 'kitDir'
      if ($kitDir -isnot [string] -or -not $kitDir -or $null -eq $idProperty -or $idProperty.Value -isnot [array] -or $idProperty.Value.Count -eq 0) {
        throw 'Unrecognized manifest.'
      }
      $ids = $idProperty.Value
      if ($ids.Count -gt $script:MaxScreens -or
          @($ids | Where-Object { $_ -isnot [string] -or $_ -notmatch $script:IdRe }).Count -gt 0 -or
          @($ids | Sort-Object -Unique).Count -ne $ids.Count) {
        throw 'Unrecognized screen list.'
      }
      [pscustomobject]@{ root = $path; sources = $sources; screenCount = $ids.Count }
    } catch {
      foreach ($source in $sources) { Add-Finding $source 'manifest_unverified' $true }
    }
  }
)

$complete = @($issues | Where-Object { $_.incomplete }).Count -eq 0
$status = if ($candidates.Count) { 'found' } elseif ($complete) { 'not_found' } else { 'inconclusive' }
if ($AsJson) {
  [pscustomobject]@{ status = $status; complete = $complete; candidates = $candidates; findings = $issues.ToArray() } | ConvertTo-Json -Depth 5
} else {
  Write-Output ("Windows relay locator: {0} (all sources checked: {1})" -f $status, $complete)
  foreach ($candidate in $candidates) {
    Write-Output ("  {0} ({1} configured screens; {2})" -f $candidate.root, $candidate.screenCount, ($candidate.sources -join ', '))
  }
  foreach ($issue in $issues) { Write-Output ("  {0}: {1}" -f $issue.source, $issue.reason) }
}
