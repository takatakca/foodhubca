# Exercise the distributed executable and its account form on a Windows runner.
[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$ExePath)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$exe = (Resolve-Path -LiteralPath $ExePath).Path
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('foodhub-account-test-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $tempRoot
$appProcess = $null
try {
    # Keep the fixture and its referenced managed assembly together for the CLR loader.
    $app = Join-Path $tempRoot 'FoodHub-Comptes.exe'
    Copy-Item -LiteralPath $exe -Destination $app
    Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $exe) 'Relais') -Destination $tempRoot -Recurse
    $compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
    $driver = Join-Path $tempRoot 'RestaurantAccountsFixture.exe'
    $fixture = Join-Path $PSScriptRoot 'restaurant-accounts-fixture.cs'
    $native = Join-Path $PSScriptRoot 'restaurant-accounts-native.cs'
    $relay = Join-Path $PSScriptRoot 'restaurant-accounts-relay.cs'
    & $compiler /nologo /codepage:65001 /target:exe /platform:anycpu /r:System.Management.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll "/r:$app" "/out:$driver" $fixture $native $relay
    if ($LASTEXITCODE -ne 0) { throw 'Could not build the isolated Windows fixture.' }

    # Start the actual entry point, without switches or saved accounts. It must open and close normally.
    $appProcess = Start-Process -FilePath $app -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(25)
    do {
        Start-Sleep -Milliseconds 100
        $appProcess.Refresh()
    } while (-not $appProcess.HasExited -and $appProcess.MainWindowHandle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline)
    if ($appProcess.HasExited -or $appProcess.MainWindowHandle -eq [IntPtr]::Zero) { throw 'The shipped EXE did not show a Windows form.' }
    if (-not $appProcess.CloseMainWindow() -or -not $appProcess.WaitForExit(10000) -or $appProcess.ExitCode -ne 0) {
        throw 'The shipped EXE could not close its main window cleanly.'
    }
    Write-Output 'PASS  The distributed Windows executable opened and closed its main window.'

    # The fixture uses the production form and storage with an in-memory browser adapter.
    # It never opens a merchant website or needs account credentials.
    $failures = @()
    foreach ($scenario in 'seed', 'reopen', 'relay-form', 'relay-native', 'native') {
        if ($failures -contains 'seed' -and $scenario -in 'reopen', 'relay-form') {
            Write-Warning "Skipping $scenario because its account fixture failed to seed."
            continue
        }
        & $driver $scenario $tempRoot
        if ($LASTEXITCODE -ne 0) {
            $failures += $scenario
            Write-Warning "Windows scenario failed: $scenario"
        }
    }
    if ($failures.Count) { throw ('Windows account scenarios failed: ' + ($failures -join ', ')) }
} finally {
    if ($null -ne $appProcess) {
        if (-not $appProcess.HasExited) { $appProcess.Kill(); $appProcess.WaitForExit() }
        $appProcess.Dispose()
    }
    Remove-Item -LiteralPath $tempRoot -Recurse -Force
}
