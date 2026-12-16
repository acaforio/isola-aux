# Isola Aux - fast checks (lint + type-check + fast unit tests). Target: under ~60 s.
# Used by the git pre-commit hook.
# Each check runs only if that part of the project exists yet.
# Exit code: 0 = all green, 1 = at least one failure.
param([switch]$Quiet)

. (Join-Path $PSScriptRoot 'env.ps1')
$root = $env:ISOLA_ROOT
Set-Location $root
$failed = @()
$ran = @()

function Run-Check([string]$name, [scriptblock]$block) {
    $script:ran += $name
    $out = & $block 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
        $script:failed += $name
        Write-Output "[FALLITO] $name"
        Write-Output ($out.Trim() -split "`n" | Select-Object -Last 40)
    } elseif (-not $Quiet) {
        Write-Output "[OK] $name"
    }
}

$venvBin = Join-Path $root '.venv\Scripts'
$ruff = Join-Path $venvBin 'ruff.exe'
$pytest = Join-Path $venvBin 'pytest.exe'

if (Test-Path $ruff) {
    Run-Check 'ruff lint (Python)' { & $ruff check --no-fix . }
    Run-Check 'ruff format (Python)' { & $ruff format --check . }
}
if ((Test-Path $pytest) -and (Test-Path (Join-Path $root 'tests'))) {
    # own temp folder: pytest empties it when it starts, and these checks (Stop hook, commit)
    # may run while a full test run is using temp\pytest
    Run-Check 'pytest veloci' { & $pytest -q -m 'not slow' --no-header -p no:cacheprovider --basetemp=temp/pytest-rapidi }
}

$pkg = Join-Path $root 'package.json'
if (Test-Path $pkg) {
    $scripts = (Get-Content $pkg -Raw | ConvertFrom-Json).scripts
    if ($scripts -and $scripts.PSObject.Properties.Name -contains 'typecheck') { Run-Check 'typecheck (TypeScript)' { npm.cmd run -s typecheck } }
    if ($scripts -and $scripts.PSObject.Properties.Name -contains 'lint')      { Run-Check 'lint (TypeScript)' { npm.cmd run -s lint } }
    if ($scripts -and $scripts.PSObject.Properties.Name -contains 'test:fast') { Run-Check 'test veloci (UI)' { npm.cmd run -s test:fast } }
}

if ($ran.Count -eq 0) { Write-Output 'Nessun controllo applicabile (progetto ancora vuoto).'; exit 0 }
if ($failed.Count) { Write-Output ("CONTROLLI FALLITI: " + ($failed -join ', ')); exit 1 }
Write-Output ("Controlli rapidi OK (" + ($ran -join ', ') + ")")
exit 0
