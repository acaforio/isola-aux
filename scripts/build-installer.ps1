# Isola Aux - builds the Windows installer: dist\IsolaAux-Setup-<version>.exe (NSIS).
# Steps: UI + main process build, backend runtime (scripts/build-runtime.ps1, skipped with
# -SkipRuntime when dist\runtime is already there), third-party licenses, electron-builder.
# The installed app has no ISOLA-PORTABLE.txt: on first start it asks for its folders.
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-installer.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
param([switch]$SkipRuntime)

. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'
$root = $env:ISOLA_ROOT
Set-Location $root

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
Write-Host "Isola Aux installer $version"

npm run build
if ($LASTEXITCODE -ne 0) { throw 'build della UI non riuscita' }

if (-not $SkipRuntime -or -not (Test-Path (Join-Path $root 'dist\runtime\python\python.exe'))) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-runtime.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'runtime del backend non riuscito' }
}

# Backend code always up to date, also with -SkipRuntime (the runtime copies it only once)
$beCode = Join-Path $root 'dist\runtime\backend\isola_aux'
if (Test-Path $beCode) { Remove-Item -Recurse -Force $beCode }
Copy-Item -Recurse (Join-Path $root 'backend\isola_aux') $beCode
Get-ChildItem -Recurse -Directory -Filter '__pycache__' (Join-Path $root 'dist\runtime\backend') | Remove-Item -Recurse -Force
# FFmpeg LGPL always up to date too
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'copia-ffmpeg.ps1')
if ($LASTEXITCODE -ne 0) { throw 'copia di FFmpeg non riuscita' }

# native libraries: nothing GPL, nothing undeclared, missing license texts added
& (Join-Path $root '.venv\Scripts\python.exe') (Join-Path $root 'scripts\componenti-nativi.py') (Join-Path $root 'dist\runtime')
if ($LASTEXITCODE -ne 0) { throw 'librerie native del runtime da controllare' }

# Python files compiled with neutral paths, then a search for traces of this PC
& (Join-Path $root '.venv\Scripts\python.exe') (Join-Path $root 'scripts\compila-neutro.py') (Join-Path $root 'dist\runtime')
if ($LASTEXITCODE -ne 0) { throw 'il runtime contiene percorsi di questo PC' }

# license texts and terms of use shipped with the program (see electron-builder.yml)
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'prepara-testi.ps1')
if ($LASTEXITCODE -ne 0) { throw 'testi delle licenze non riusciti' }

$name = "IsolaAux-Setup-$version.exe"
$built = Join-Path $root "dist\pacchetti\$name"
if (Test-Path $built) { Remove-Item -Force $built }
npx electron-builder --win nsis --x64 --config electron-builder.yml 2>&1 |
    Where-Object { $_ -notmatch 'signing is skipped' }
if ($LASTEXITCODE -ne 0) { throw 'electron-builder non riuscito' }
if (-not (Test-Path $built)) { throw "installer non trovato: $built" }

$out = Join-Path $root "dist\$name"
if (Test-Path $out) { Remove-Item -Force $out }
Move-Item $built $out
$size = (Get-Item $out).Length / 1MB
Write-Host ("Installer: {0:N0} MB in {1}" -f $size, $out)
