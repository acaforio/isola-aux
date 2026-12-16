# Isola Aux - environment check (read-only).
# Usage:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verifica-ambiente.ps1 [-Rapido] [-Aggiorna]
#   -Rapido   short output 
#   -Aggiorna also rewrites docs\AMBIENTE.md with the detected versions
# Exit code: 0 = all required pieces present, 1 = something missing.
param([switch]$Rapido, [switch]$Aggiorna)

. (Join-Path $PSScriptRoot 'env.ps1')
$root = $env:ISOLA_ROOT

function Get-Ver([string]$exe, [string[]]$a) {
    try { $o = & $exe @a 2>$null | Select-Object -First 1; if ($o) { return ($o.ToString().Trim()) } } catch {}
    return $null
}

$rows = @()
function Add-Row($nome, $versione, $percorso, $obbligatorio, $nota) {
    $script:rows += [pscustomobject]@{
        Componente = $nome; Versione = $(if ($versione) { $versione } else { 'MANCANTE' })
        Percorso = $percorso; Obbligatorio = $obbligatorio; Nota = $nota; OK = [bool]$versione
    }
}

# System tools: used, never modified
$node = (Get-Command node -ErrorAction SilentlyContinue)
Add-Row 'Node.js' (Get-Ver 'node' @('--version')) $(if ($node) { $node.Source } else { '' }) $true 'sistema (solo uso)'
$npmv = $null; try { $npmv = (& npm.cmd --version 2>$null) } catch {}
Add-Row 'npm' $npmv '' $true 'sistema (solo uso)'
$git = (Get-Command git -ErrorAction SilentlyContinue)
Add-Row 'Git' (Get-Ver 'git' @('--version')) $(if ($git) { $git.Source } else { '' }) $true 'sistema (solo uso)'

# Project-local tools
$uv = Join-Path $root 'tools\uv\uv.exe'
Add-Row 'uv' $(if (Test-Path $uv) { Get-Ver $uv @('--version') }) $uv $true 'tools\uv'
$pyDir = Join-Path $root 'tools\python'
$pyExe = $null
if (Test-Path $pyDir) { $pyExe = Get-ChildItem $pyDir -Recurse -Filter python.exe -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '\\Lib\\' } | Select-Object -First 1 }
Add-Row 'Python (privato)' $(if ($pyExe) { Get-Ver $pyExe.FullName @('--version') }) $(if ($pyExe) { $pyExe.FullName } else { $pyDir }) $true 'tools\python'
$venvPy = Join-Path $root '.venv\Scripts\python.exe'
Add-Row 'Ambiente .venv' $(if (Test-Path $venvPy) { Get-Ver $venvPy @('--version') }) $venvPy $true '.venv'
$ff = Join-Path $root 'tools\ffmpeg\bin\ffmpeg.exe'
$ffv = $null; if (Test-Path $ff) { $ffv = (Get-Ver $ff @('-version')) -replace '^ffmpeg version (\S+).*', '$1' }
Add-Row 'ffmpeg' $ffv $ff $true 'tools\ffmpeg'

# Disk
$drive = (Get-Item $root).PSDrive
$freeGB = [math]::Round($drive.Free / 1GB, 1)

# Caches that should NOT grow outside the root
$outside = @(
    (Join-Path $env:LOCALAPPDATA 'uv'),
    (Join-Path $env:APPDATA 'uv'),
    (Join-Path $env:USERPROFILE '.cache\torch'),
    (Join-Path $env:USERPROFILE '.cache\huggingface'),
    (Join-Path $env:LOCALAPPDATA 'electron\Cache'),
    (Join-Path $env:LOCALAPPDATA 'electron-builder\Cache'),
    (Join-Path $env:LOCALAPPDATA 'ms-playwright')
) | Where-Object { Test-Path $_ }

$missing = @($rows | Where-Object { $_.Obbligatorio -and -not $_.OK })

if ($Rapido) {
    $ok = ($rows | Where-Object OK | ForEach-Object { "$($_.Componente) $($_.Versione)" }) -join ' | '
    Write-Output "Ambiente: $ok"
    if ($missing.Count) { Write-Output ("MANCANTI: " + (($missing | ForEach-Object Componente) -join ', ') + "  -> eseguire scripts\setup.ps1") }
    if ($outside) { Write-Output ("ATTENZIONE cache fuori root: " + ($outside -join ', ')) }
    Write-Output "Spazio libero $($drive.Name): $freeGB GB"
} else {
    Write-Output "=== Isola Aux - verifica ambiente ==="
    Write-Output "Root progetto: $root"
    $rows | Format-Table Componente, Versione, Nota -AutoSize | Out-String | Write-Output
    Write-Output "Spazio libero su $($drive.Name): $freeGB GB"
    if ($freeGB -lt 10) { Write-Output "ATTENZIONE: meno di 10 GB liberi." }
    if ($outside) {
        Write-Output "ATTENZIONE - cartelle cache trovate FUORI dalla root (potrebbero essere precedenti al progetto):"
        $outside | ForEach-Object { Write-Output "  $_" }
    }
    if ($missing.Count) { Write-Output ("Mancano: " + (($missing | ForEach-Object Componente) -join ', ') + ". Eseguire scripts\setup.ps1") }
    else { Write-Output "Tutto presente." }
}

if ($Aggiorna -and (Test-Path (Join-Path $root 'docs'))) {
    $md = @()
    $md += '# Ambiente di sviluppo'
    $md += ''
    $md += "Generato da ``scripts/verifica-ambiente.ps1 -Aggiorna`` il $(Get-Date -Format 'yyyy-MM-dd HH:mm')."
    $md += ''
    $md += 'Regola: tutto dentro la root del progetto; Node.js e Git di sistema sono solo usati, mai modificati.'
    $md += ''
    $md += '| Componente | Versione | Dove |'
    $md += '|---|---|---|'
    foreach ($r in $rows) { $md += "| $($r.Componente) | $($r.Versione) | $($r.Nota) |" }
    $md += ''
    $md += 'Le versioni delle librerie sono fissate in `uv.lock` (Python) e `package-lock.json` (Node).'
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines((Join-Path $root 'docs\AMBIENTE.md'), $md, $utf8)
    Write-Output "docs\AMBIENTE.md aggiornato."
}

if ($missing.Count) { exit 1 } else { exit 0 }
