# Isola Aux - project environment.
# Dot-source this file before running any project command:  . .\scripts\env.ps1
# Rule: everything the project downloads, caches or writes stays inside the project root.
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)

$ErrorActionPreference = 'Stop'
$script:IsolaRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$env:ISOLA_ROOT = $script:IsolaRoot

function Join-IsolaPath([string]$rel) { return (Join-Path $script:IsolaRoot $rel) }

# Folders inside the root
$dirs = @('tools', '.cache', 'data', 'logs', 'temp')
foreach ($d in $dirs) {
    $p = Join-IsolaPath $d
    if (-not (Test-Path $p)) { New-Item -ItemType Directory -Path $p | Out-Null }
}

$cache = Join-IsolaPath '.cache'

# Python / uv
$env:UV_CACHE_DIR            = Join-Path $cache 'uv'
$env:UV_PYTHON_INSTALL_DIR   = Join-IsolaPath 'tools\python'
$env:UV_PYTHON_PREFERENCE    = 'only-managed'   # never use the system Pythons on C:
$env:UV_PROJECT_ENVIRONMENT  = Join-IsolaPath '.venv'
$env:UV_TOOL_DIR             = Join-IsolaPath 'tools\uv-tools'
$env:UV_TOOL_BIN_DIR         = Join-IsolaPath 'tools\uv-tools\bin'
$env:PIP_CACHE_DIR           = Join-Path $cache 'pip'
$env:PYTHONUTF8              = '1'
$env:PYTHONPATH              = Join-IsolaPath 'backend'
$env:PYTHONDONTWRITEBYTECODE = '1'

# Node / Electron / Playwright
$env:npm_config_cache         = Join-Path $cache 'npm'
$env:ELECTRON_CACHE           = Join-Path $cache 'electron'
# @electron/get (npm install of electron) reads only this name for its download cache
$env:electron_config_cache    = $env:ELECTRON_CACHE
$env:ELECTRON_BUILDER_CACHE   = Join-Path $cache 'electron-builder'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $cache 'playwright'

# AI models and generic caches
$env:TORCH_HOME     = Join-Path $cache 'torch'
$env:HF_HOME        = Join-Path $cache 'huggingface'
$env:XDG_CACHE_HOME = $cache

# Temporary files
$env:TEMP = Join-IsolaPath 'temp'
$env:TMP  = $env:TEMP

# Isola Aux app paths (development defaults)
$env:ISOLA_DATA_DIR = Join-IsolaPath 'data'
$env:ISOLA_LOG_DIR  = Join-IsolaPath 'logs'

# Project tools first on PATH (session only, never persisted)
$toolPaths = @(
    (Join-IsolaPath 'tools\uv'),
    (Join-IsolaPath 'tools\ffmpeg\bin'),
    (Join-IsolaPath 'tools\ffmpeg-lgpl\bin'),
    (Join-IsolaPath '.venv\Scripts'),
    (Join-IsolaPath 'node_modules\.bin')
)
foreach ($tp in $toolPaths) {
    if ((Test-Path $tp) -and (($env:PATH -split ';') -notcontains $tp)) { $env:PATH = "$tp;$env:PATH" }
}

$ErrorActionPreference = 'Continue'
