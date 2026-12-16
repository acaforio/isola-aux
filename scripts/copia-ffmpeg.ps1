# Isola Aux - copies the LGPL FFmpeg (scripts/build-ffmpeg.ps1) into dist\runtime\ffmpeg:
# the two programs the backend uses, the license texts and the build information.
# The ready-made GPL build in tools\ffmpeg is for development only and never shipped.
# Called by build-runtime.ps1, build-portable.ps1 and build-installer.ps1. ASCII only.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$src = Join-Path $root 'tools\ffmpeg-lgpl'
if (-not (Test-Path (Join-Path $src 'bin\ffmpeg.exe'))) {
    throw 'FFmpeg LGPL non trovato in tools\ffmpeg-lgpl: eseguire scripts\build-ffmpeg.ps1'
}
$ff = Join-Path $root 'dist\runtime\ffmpeg'
if (Test-Path $ff) { Remove-Item -Recurse -Force $ff }
New-Item -ItemType Directory -Path $ff | Out-Null
foreach ($f in @('ffmpeg.exe', 'ffprobe.exe')) { Copy-Item (Join-Path $src "bin\$f") $ff }
Copy-Item -Recurse (Join-Path $src 'licenze') (Join-Path $ff 'licenze')
Copy-Item (Join-Path $src 'licenze\FFmpeg-LGPL-2.1.txt') (Join-Path $ff 'LICENSE.txt')
Copy-Item (Join-Path $src 'COMPILAZIONE.txt') $ff
Write-Host "FFmpeg LGPL copiato in $ff"
