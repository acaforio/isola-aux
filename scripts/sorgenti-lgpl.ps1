# Isola Aux - packs the sources of the LGPL components to attach to every release, as the
# LGPL asks: dist\Isola-Aux-sorgenti-LGPL-<app version>.zip with
#   ffmpeg\      FFmpeg and LAME (scripts/build-ffmpeg.ps1)
#   libsndfile\  libsndfile (scripts/build-sndfile.ps1)
#   soxr\        python-soxr with libsoxr inside, the source package of the wheel we ship
# Stops when an archive does not match its fingerprint.
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sorgenti-lgpl.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'
$root = $env:ISOLA_ROOT
$stage = Join-Path $root 'dist\sorgenti-lgpl'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null

foreach ($c in @(@{ Name = 'ffmpeg'; From = 'tools\ffmpeg-lgpl' }, @{ Name = 'libsndfile'; From = 'tools\libsndfile' })) {
    $src = Join-Path $root $c.From
    $info = Join-Path $src 'COMPILAZIONE.txt'
    if (-not (Test-Path $info)) { throw "$($c.From) non trovato: compilarlo prima (build-ffmpeg.ps1, build-sndfile.ps1)" }
    $listed = @([regex]::Matches((Get-Content $info -Raw), '(?m)^\s+(\S+)\s+sha256 ([0-9a-f]{64})'))
    if ($listed.Count -eq 0) { throw "nessun componente in $info" }
    foreach ($m in $listed) {
        $file = Join-Path $src "sorgenti\$($m.Groups[1].Value)"
        if (-not (Test-Path $file)) { throw "sorgente mancante: $file" }
        if ((Get-FileHash -Algorithm SHA256 $file).Hash.ToLower() -ne $m.Groups[2].Value) { throw "impronta SHA-256 diversa: $file" }
    }
    $to = Join-Path $stage $c.Name
    New-Item -ItemType Directory -Force $to | Out-Null
    Copy-Item $info $to
    Copy-Item -Recurse (Join-Path $src 'licenze'), (Join-Path $src 'sorgenti') $to
}

# soxr: the version in uv.lock, with the fingerprint written there
$lock = Get-Content (Join-Path $root 'uv.lock') -Raw
$m = [regex]::Match($lock, 'name = "soxr"\r?\nversion = "[^"]+"[\s\S]*?sdist = \{ url = "([^"]+)", hash = "sha256:([0-9a-f]{64})"')
if (-not $m.Success) { throw 'soxr non trovato in uv.lock' }
$cache = Join-Path $root '.cache\soxr-sorgenti'
New-Item -ItemType Directory -Force $cache, (Join-Path $stage 'soxr') | Out-Null
$file = Join-Path $cache (Split-Path $m.Groups[1].Value -Leaf)
if (-not (Test-Path $file)) {
    & curl.exe -sSfL -o $file $m.Groups[1].Value
    if ($LASTEXITCODE -ne 0) { throw 'download dei sorgenti di soxr non riuscito' }
}
if ((Get-FileHash -Algorithm SHA256 $file).Hash.ToLower() -ne $m.Groups[2].Value) { Remove-Item $file; throw 'impronta SHA-256 diversa: soxr' }
Copy-Item $file (Join-Path $stage 'soxr')

$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
$zip = Join-Path $root "dist\Isola-Aux-sorgenti-LGPL-$version.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
Remove-Item -Recurse -Force $stage
Write-Host ("Sorgenti LGPL: {0:N1} MB in {1}" -f ((Get-Item $zip).Length / 1MB), $zip)
