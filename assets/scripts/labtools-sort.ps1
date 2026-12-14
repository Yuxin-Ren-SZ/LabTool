<#
  LabTools — file flat-named downloads into folders (Windows PowerShell).

  Browsers that cannot write into folders download LabTools exports with the
  folder path in the name, e.g.
    LabTools__drug-dosage__logs__drug-dosage-log-mouse-20261213-1405.csv
  This script moves each such file to
    LabTools\drug-dosage\logs\drug-dosage-log-mouse-20261213-1405.csv
  next to it. It never overwrites: a taken name gets " (2)", " (3)" ... and it
  touches no other file.

  Usage (right-click > Run with PowerShell, or):
    powershell -ExecutionPolicy Bypass -File labtools-sort.ps1            # the folder this script is in
    powershell -ExecutionPolicy Bypass -File labtools-sort.ps1 -Folder "$HOME\Downloads"
#>
param([string]$Folder = $PSScriptRoot)

if (-not $Folder) { $Folder = (Get-Location).Path }
$moved = 0

Get-ChildItem -LiteralPath $Folder -File -Filter 'LabTools__*' | ForEach-Object {
  $rest = $_.Name.Substring('LabTools__'.Length)
  $parts = $rest -split '__'
  $name = $parts[$parts.Length - 1]
  $targetDir = Join-Path $Folder 'LabTools'
  for ($i = 0; $i -lt $parts.Length - 1; $i++) { $targetDir = Join-Path $targetDir $parts[$i] }
  New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

  $dest = Join-Path $targetDir $name
  if (Test-Path -LiteralPath $dest) {
    $stem = [System.IO.Path]::GetFileNameWithoutExtension($name)
    $ext = [System.IO.Path]::GetExtension($name)
    $n = 2
    while (Test-Path -LiteralPath (Join-Path $targetDir "$stem ($n)$ext")) { $n++ }
    $dest = Join-Path $targetDir "$stem ($n)$ext"
  }
  Move-Item -LiteralPath $_.FullName -Destination $dest
  $moved++
  Write-Host "-> $dest"
}

Write-Host "Filed $moved file(s) under $(Join-Path $Folder 'LabTools')"
