# Isola Aux - builds the self-contained backend runtime for the portable app and the installer.
# Result: dist\runtime\  (python\ with the app libraries, backend\isola_aux, ffmpeg\)
# The private Python (tools\python) is copied and the locked dependencies (uv.lock, without
# the dev group) are installed into the copy: nothing outside the project root is touched.
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-runtime.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)

. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'

$root = $env:ISOLA_ROOT
$out = Join-Path $root 'dist\runtime'
$uv = Join-Path $root 'tools\uv\uv.exe'

$src = Get-ChildItem (Join-Path $root 'tools\python') -Directory |
    Where-Object { $_.Name -match '^cpython-3\.11\.\d+-windows-x86_64-none$' } |
    Sort-Object Name | Select-Object -Last 1
if (-not $src) { throw 'Python privato non trovato in tools\python: eseguire setup.ps1' }

Write-Host "Runtime in $out (Python da $($src.Name))"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Path $out | Out-Null

# 1. Python interpreter (tkinter and headers are not needed)
$py = Join-Path $out 'python'
Copy-Item -Recurse $src.FullName $py
foreach ($d in @('tcl', 'include', 'Lib\tkinter', 'Lib\idlelib', 'Lib\test')) {
    $p = Join-Path $py $d
    if (Test-Path $p) { Remove-Item -Recurse -Force $p }
}
# the copy is ours: let uv install into it
$marker = Join-Path $py 'Lib\EXTERNALLY-MANAGED'
if (Test-Path $marker) { Remove-Item -Force $marker }

# 2. Locked app dependencies (no dev group), from the uv cache when possible
# (compiled later, with neutral paths, by compila-neutro.py in the package scripts)
# --link-mode copy: by default uv hard-links the files of its cache, the same ones .venv uses.
# Changing a file of the package would change .venv too, and an open app would lock it.
$req = Join-Path $env:TEMP 'runtime-requirements.txt'
& $uv export --frozen --no-dev --no-hashes --no-emit-project --no-header -o $req | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'uv export non riuscito' }
& $uv pip install --python (Join-Path $py 'python.exe') --no-deps --link-mode copy `
    --index-strategy unsafe-best-match `
    --extra-index-url https://download.pytorch.org/whl/cpu `
    -r $req
if ($LASTEXITCODE -ne 0) { throw 'installazione delle librerie non riuscita' }

# console launchers (Scripts\*.exe) point at this build folder: useless once moved
$scripts = Join-Path $py 'Scripts'
if (Test-Path $scripts) { Remove-Item -Recurse -Force $scripts }

# torch ships ~800 MB of static libraries and headers, used only to build C++ extensions
$sp = Join-Path $py 'Lib\site-packages'
Get-ChildItem (Join-Path $sp 'torch\lib') -Filter '*.lib' | Remove-Item -Force
foreach ($d in @('torch\include', 'torch\testing\_internal\data')) {
    $p = Join-Path $sp $d
    if (Test-Path $p) { Remove-Item -Recurse -Force $p }
}

# Fixed module search path: the runtime ignores PYTHONPATH/PYTHONHOME and any other
# Python installed on the PC (python311._pth; paths are relative to python.exe)
$pth = @('python311.zip', 'DLLs', 'Lib', 'Lib\site-packages', '..\backend', 'import site')
[IO.File]::WriteAllLines((Join-Path $py 'python311._pth'), $pth)

# 3. Backend code
$be = Join-Path $out 'backend'
New-Item -ItemType Directory -Path $be | Out-Null
Copy-Item -Recurse (Join-Path $root 'backend\isola_aux') (Join-Path $be 'isola_aux')
Get-ChildItem -Recurse -Directory -Filter '__pycache__' $be | Remove-Item -Recurse -Force

# 4. ffmpeg: the LGPL build, only the two programs the backend uses
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'copia-ffmpeg.ps1')
if ($LASTEXITCODE -ne 0) { throw 'copia di FFmpeg non riuscita' }

$size = (Get-ChildItem -Recurse -File $out | Measure-Object -Sum Length).Sum / 1MB
Write-Host ("Runtime pronto: {0:N0} MB" -f $size)
