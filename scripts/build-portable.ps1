# Isola Aux - builds the portable version: dist\portable\Isola Aux\ and a .zip of it.
# Steps: UI + main process build, backend runtime (scripts/build-runtime.ps1, skipped with
# -SkipRuntime when dist\runtime is already there), electron-builder (folder), marker file.
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-portable.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
param([switch]$SkipRuntime, [switch]$NoZip)

. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'
$root = $env:ISOLA_ROOT
Set-Location $root

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
Write-Host "Isola Aux portable $version"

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

$unpacked = Join-Path $root 'dist\pacchetti\win-unpacked'
if (Test-Path $unpacked) { Remove-Item -Recurse -Force $unpacked }
npx electron-builder --win --x64 --config electron-builder.yml 2>&1 |
    Where-Object { $_ -notmatch 'signing is skipped' }
if ($LASTEXITCODE -ne 0) { throw 'electron-builder non riuscito' }

$portable = Join-Path $root 'dist\portable\Isola Aux'
if (Test-Path $portable) { Remove-Item -Recurse -Force $portable }
New-Item -ItemType Directory -Path (Split-Path $portable) -Force | Out-Null
# the antivirus may still be reading the files just written ("access denied"): try again
for ($i = 1; ; $i++) {
    try { Move-Item $unpacked $portable -ErrorAction Stop; break }
    catch {
        if ($i -ge 30) { throw }
        if ($i -eq 1) { Write-Host 'Cartella del programma ancora in uso (antivirus?): riprovo' }
        Start-Sleep -Seconds 2
    }
}

# the marker makes the app keep its data in the program folder (app/paths.ts)
$marker = @(
    'Isola Aux - versione portable',
    '',
    'Questa cartella contiene tutto: programma, brani, export e modelli.',
    'Avvia "Isola Aux.exe". I brani e le impostazioni vanno nella cartella "Dati",',
    'i file esportati in "Export". Per spostare o copiare l''app, sposta tutta la cartella.',
    'Non cancellare questo file: senza, l''app non saprebbe di essere portable.'
)
[IO.File]::WriteAllLines((Join-Path $portable 'ISOLA-PORTABLE.txt'), $marker)

$size = (Get-ChildItem -Recurse -File $portable | Measure-Object -Sum Length).Sum / 1MB
Write-Host ("Cartella portable: {0:N0} MB in {1}" -f $size, $portable)

if (-not $NoZip) {
    $zip = Join-Path $root "dist\Isola-Aux-portable-$version.zip"
    if (Test-Path $zip) { Remove-Item -Force $zip }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory(
        (Split-Path $portable), $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
    $zsize = (Get-Item $zip).Length / 1MB
    Write-Host ("Zip: {0:N0} MB in {1}" -f $zsize, $zip)
}
