<# Build the portable Windows application using the .NET Framework compiler shipped with Windows. #>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
  $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
$sourceFiles = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | Sort-Object Name | ForEach-Object FullName)
if ($sourceFiles.Count -eq 0) { throw 'No Windows application sources found.' }
$icon = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..\..\public\favicon.ico')).Path
$guide = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'DEMARRER.txt')).Path
$destination = New-Item -Path $OutputDirectory -ItemType Directory -Force
$exe = Join-Path $destination.FullName 'FoodHub-Comptes.exe'
$relaySource = Split-Path -Parent $PSScriptRoot
$relayDestination = New-Item -Path (Join-Path $destination.FullName 'Relais') -ItemType Directory -Force
$options = @(
  '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/codepage:65001',
  '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll',
  '/reference:System.Windows.Forms.dll', '/reference:System.Web.Extensions.dll', '/reference:System.Management.dll',
  "/win32icon:$icon", "/out:$exe"
)
foreach ($name in 'Find-Screens.ps1', 'Screens-Common.ps1') {
  $source = Join-Path $relaySource $name
  $options += "/resource:$source,FoodHub.$name"
}
& $compiler @options @sourceFiles
if ($LASTEXITCODE -ne 0) { throw "Windows application compilation failed ($LASTEXITCODE)." }
if ([Reflection.AssemblyName]::GetAssemblyName($exe).Name -ne 'FoodHub-Comptes') { throw 'Unexpected application assembly.' }
Copy-Item -LiteralPath $guide -Destination (Join-Path $destination.FullName 'DEMARRER.txt') -Force
foreach ($name in 'Find-Screens.cmd', 'Find-Screens.ps1', 'Screens-Common.ps1') {
  Copy-Item -LiteralPath (Join-Path $relaySource $name) -Destination $relayDestination.FullName -Force
}
