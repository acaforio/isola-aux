# Isola Aux - packs the sources of the LGPL FFmpeg to attach to every release, as the LGPL
# asks: dist\FFmpeg-LGPL-sorgenti-<version>.zip with the exact source archives, the build
# scripts, the license texts and the build information (made by scripts/build-ffmpeg.ps1).
# Stops when an archive does not match the fingerprint written in COMPILAZIONE.txt.
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/sorgenti-ffmpeg.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$src = Join-Path $root 'tools\ffmpeg-lgpl'
$info = Join-Path $src 'COMPILAZIONE.txt'
if (-not (Test-Path $info)) {
    throw 'FFmpeg LGPL non trovato in tools\ffmpeg-lgpl: eseguire scripts\build-ffmpeg.ps1'
}

$listed = @([regex]::Matches((Get-Content $info -Raw), '(?m)^\s+(\S+)\s+sha256 ([0-9a-f]{64})'))
if ($listed.Count -eq 0) { throw 'nessun componente in COMPILAZIONE.txt' }
$version = ''
foreach ($m in $listed) {
    $name = $m.Groups[1].Value
    $file = Join-Path $src "sorgenti\$name"
    if (-not (Test-Path $file)) { throw "sorgente mancante: $name" }
    if ((Get-FileHash -Algorithm SHA256 $file).Hash.ToLower() -ne $m.Groups[2].Value) {
        throw "impronta SHA-256 diversa: $name"
    }
    if ($name -match '^ffmpeg-(.+)\.tar\.xz$') { $version = $Matches[1] }
}
if (-not $version) { throw 'versione di FFmpeg non trovata in COMPILAZIONE.txt' }

$zip = Join-Path $root "dist\FFmpeg-LGPL-sorgenti-$version.zip"
New-Item -ItemType Directory -Force (Split-Path $zip) | Out-Null
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $info, (Join-Path $src 'licenze'), (Join-Path $src 'sorgenti') -DestinationPath $zip
Write-Host ("Sorgenti di FFmpeg {0}: {1:N1} MB in {2}" -f $version, ((Get-Item $zip).Length / 1MB), $zip)
