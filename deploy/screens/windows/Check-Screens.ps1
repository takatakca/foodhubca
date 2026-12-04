<#
.SYNOPSIS
  Find the Windows relay and save its minimal local process snapshot next to this launcher.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Screens-Common.ps1')

try {
  $found = (& (Join-Path $PSScriptRoot 'Find-Screens.ps1') -AsJson | Out-String) | ConvertFrom-Json
  $candidates = @($found.candidates)
  if ($candidates.Count -eq 0) {
    if ($found.complete) { Write-Host 'Aucune installation du relais trouvee pour cet utilisateur. / No relay installation found for this user.' }
    else { Write-Host 'Recherche incomplete. Ouvrez la session Windows qui heberge le relais et reessayez. / Search incomplete. Try the Windows account that runs the relay.' }
    exit 1
  }
  Write-Host 'Dossier(s) du relais / Relay installation folders:'
  for ($i = 0; $i -lt $candidates.Count; $i++) {
    Write-Host ('  [{0}] {1} ({2} ecrans / screens)' -f ($i + 1), $candidates[$i].root, $candidates[$i].screenCount)
  }
  $index = 0
  if ($candidates.Count -gt 1 -or -not $found.complete) {
    if (-not $found.complete) { Write-Host 'Recherche partielle / Some sources could not be checked.' }
    $choice = Read-Host 'Numero du dossier voulu, ou Entree pour annuler / Choose a folder number, or press Enter to cancel'
    if (-not [int]::TryParse($choice, [ref]$index) -or $index -lt 1 -or $index -gt $candidates.Count) {
      Write-Host 'Annule / Cancelled.'
      exit 1
    }
    $index--
  }
  $selected = $candidates[$index]
  [void](Get-LocatorItem $PSScriptRoot)
  $root = [string]$selected.root
  $manifest = Get-LocatorItem (Join-Path $root 'kit.json')
  $kit = Read-JsonFile $manifest.FullName
  if ($kit.ids -isnot [array] -or $kit.ids.Count -ne $selected.screenCount) { throw 'Inventory changed.' }
  foreach ($id in $kit.ids) {
    if ($id -isnot [string] -or $id -notmatch $script:IdRe) { throw 'Invalid screen.' }
    if ($null -eq (Get-LocatorItem (Join-Path (Join-Path $root $id) 'screen.json'))) { throw 'Incomplete screen.' }
  }
  [void](Get-LocatorItem (Get-WatchdogFile $root))
  $captured = & (Join-Path $PSScriptRoot 'Status-Screens.ps1') -Root $root -EvidenceJson
  if ($LASTEXITCODE -ne 0 -or -not $captured) { throw 'Status unavailable.' }
  # Older status exporters only know the configured platform. Keep the original JSON from
  # a portal-aware exporter, including its precise observation times.
  $report = ($captured -join [Environment]::NewLine) | ConvertFrom-Json
  $upgraded = $false
  foreach ($screen in $report.screens) {
    if ($screen.PSObject.Properties['platform']) {
      if ($screen.PSObject.Properties['installedPlatform'] -or $screen.PSObject.Properties['observedPlatform'] -or $screen.PSObject.Properties['observedAt']) {
        throw 'Inconsistent platform evidence.'
      }
      Add-Member -InputObject $screen -NotePropertyName 'installedPlatform' -NotePropertyValue $screen.platform
      Add-Member -InputObject $screen -NotePropertyName 'observedPlatform' -NotePropertyValue $null
      Add-Member -InputObject $screen -NotePropertyName 'observedAt' -NotePropertyValue $null
      $screen.PSObject.Properties.Remove('platform')
      $upgraded = $true
    }
  }
  if ($upgraded) { $captured = ConvertTo-Json -InputObject $report -Depth 4 }
} catch {
  Write-Host 'Releve indisponible. Verifiez la session Windows et le dossier du relais. / Snapshot unavailable. Check the Windows session and relay folder.'
  exit 1
}

# Use a temporary file and rename after a full write. Move fails if the final name already exists.
$stamp = [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
$output = Join-Path $PSScriptRoot "FoodHub-Screen-Evidence-$stamp.json"
$created = $false
$localTemp = $null
try {
  # Keep the rename on the same volume, including when the extracted kit is on another local disk.
  $localTemp = Join-Path $PSScriptRoot ([IO.Path]::GetRandomFileName())
  $stream = [IO.File]::Open($localTemp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  $created = $true
  try {
    $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($captured -join [Environment]::NewLine))
    $stream.Write($bytes, 0, $bytes.Length)
  } finally { $stream.Dispose() }
  [IO.File]::Move($localTemp, $output)
} catch {
  Write-Host 'Impossible d enregistrer. Extrayez le ZIP dans un dossier local accessible en ecriture et reessayez. / Extract the ZIP to a writable local folder and try again.'
  exit 1
} finally {
  if ($created) { Remove-Item -LiteralPath $localTemp -ErrorAction SilentlyContinue }
}
Write-Host "Releve local / Local snapshot: $output"
Write-Host 'Processus et ports sur ce PC. Le compte marchand et les commandes restent a verifier. / Local processes and ports only. Verify the merchant account and orders separately.'
