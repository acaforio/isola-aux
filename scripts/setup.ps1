# Isola Aux - project setup (idempotent: safe to run again).
# Installs ONLY what is missing, ONLY inside the project root. Never touches system software.
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'
$root = $env:ISOLA_ROOT
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }

function Get-Zip([string]$url, [string]$dest) {
    $zip = Join-Path $env:TEMP ([IO.Path]::GetRandomFileName() + '.zip')
    Write-Host "    download: $url"
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    $tmp = Join-Path $env:TEMP ([IO.Path]::GetRandomFileName())
    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    Remove-Item $zip -Force
    return $tmp
}

Step 'Verifica strumenti di sistema (solo uso)'
foreach ($c in 'node', 'git') {
    if (-not (Get-Command $c -ErrorAction SilentlyContinue)) { throw "$c non trovato: va installato a parte (vedi README)." }
}
Write-Host "    node $(node --version), $(git --version)"

Step 'uv (tools\uv)'
$uvDir = Join-Path $root 'tools\uv'
$uv = Join-Path $uvDir 'uv.exe'
if (-not (Test-Path $uv)) {
    $tmp = Get-Zip 'https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip' $uvDir
    New-Item -ItemType Directory -Force -Path $uvDir | Out-Null
    Get-ChildItem $tmp -Recurse -Filter '*.exe' | Copy-Item -Destination $uvDir -Force
    Remove-Item $tmp -Recurse -Force
}
Write-Host "    $(& $uv --version)"

Step 'Python 3.11 privato (tools\python)'
& $uv python install 3.11
if ($LASTEXITCODE -ne 0) { throw 'uv python install fallito' }

Step 'ffmpeg (tools\ffmpeg)'
$ffDir = Join-Path $root 'tools\ffmpeg'
if (-not (Test-Path (Join-Path $ffDir 'bin\ffmpeg.exe'))) {
    $tmp = Get-Zip 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $ffDir
    $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
    if (Test-Path $ffDir) { Remove-Item $ffDir -Recurse -Force }
    Move-Item $inner.FullName $ffDir
    Remove-Item $tmp -Recurse -Force
}
Write-Host "    $((& (Join-Path $ffDir 'bin\ffmpeg.exe') -version | Select-Object -First 1))"

Step 'Ambiente Python del progetto (.venv)'
if (Test-Path (Join-Path $root 'pyproject.toml')) {
    Push-Location $root
    & $uv sync --python 3.11
    $rc = $LASTEXITCODE
    Pop-Location
    if ($rc -ne 0) { throw 'uv sync fallito' }
}

Step 'Dipendenze Node (se presenti)'
if (Test-Path (Join-Path $root 'package.json')) {
    Push-Location $root
    if (Test-Path (Join-Path $root 'package-lock.json')) { npm.cmd ci } else { npm.cmd install }
    $rc = $LASTEXITCODE
    # npm may skip Electron's postinstall: fetch the binary explicitly (cache in .cache/electron)
    if ($rc -eq 0 -and -not (Test-Path (Join-Path $root 'node_modules\electron\dist'))) {
        node node_modules/electron/install.js
        $rc = $LASTEXITCODE
    }
    Pop-Location
    if ($rc -ne 0) { throw 'npm install fallito' }
}

Step 'Hook Git'
Push-Location $root
if (-not (Test-Path (Join-Path $root '.git'))) { git init -b main | Out-Null }
git config core.hooksPath .githooks
Pop-Location
Write-Host '    core.hooksPath = .githooks'

Step 'Verifica finale'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'verifica-ambiente.ps1') -Aggiorna
if ($LASTEXITCODE -ne 0) { throw 'Ambiente incompleto' }
Write-Host "`nSetup completato." -ForegroundColor Green
