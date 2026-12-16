# Isola Aux - texts shipped with the packages, in dist\licenze (see electron-builder.yml):
#   LICENZE-TERZI.txt      third-party licenses (scripts/genera-licenze.py)
#   CONDIZIONI-D-USO.txt   terms of use
#   LICENZA-INSTALLER.txt  installer license page: terms of use + Apache License 2.0
#                          (UTF-8 with BOM and CRLF, as the NSIS license page wants them)
# Called by build-portable.ps1 and build-installer.ps1. ASCII only.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'dist\licenze'
New-Item -ItemType Directory -Path $out -Force | Out-Null

& (Join-Path $root '.venv\Scripts\python.exe') (Join-Path $root 'scripts\genera-licenze.py') `
    --testi (Join-Path $out 'LICENZE-TERZI.txt')
if ($LASTEXITCODE -ne 0) { throw 'elenco delle licenze non riuscito' }

$terms = Join-Path $root 'CONDIZIONI-D-USO.txt'
$utf8 = New-Object System.Text.UTF8Encoding $true
$termsText = [IO.File]::ReadAllText($terms, [Text.Encoding]::UTF8)
$license = [IO.File]::ReadAllText((Join-Path $root 'LICENSE'), [Text.Encoding]::UTF8)

function Write-Crlf([string]$path, [string]$text) {
    $text = ($text -replace "`r`n", "`n") -replace "`n", "`r`n"
    [IO.File]::WriteAllText($path, $text, $utf8)
}

Write-Crlf (Join-Path $out 'CONDIZIONI-D-USO.txt') $termsText
$sep = "`n" + ('-' * 60) + "`n`nLicenza del programma: Apache License 2.0`n`n"
Write-Crlf (Join-Path $out 'LICENZA-INSTALLER.txt') ($termsText + $sep + $license)
Write-Host ("Testi pronti in {0} (condizioni: {1})" -f $out, $terms)
