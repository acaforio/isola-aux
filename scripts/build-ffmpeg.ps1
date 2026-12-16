# Isola Aux - builds FFmpeg under the LGPL from source (Fase 11), see build-ffmpeg.sh.
#   1. downloads the source archives into .cache\ffmpeg-build and checks their SHA-256
#   2. MSYS2 (compilers) in tools\msys2: unpacked from its archive, nothing installed in
#      the system; HOME, temporary files and package cache stay inside tools\msys2
#   3. compiles in tools\msys2\build (neutral paths in the programs)
#   4. result in tools\ffmpeg-lgpl:  bin\ffmpeg.exe, bin\ffprobe.exe, licenze\ (license
#      texts), sorgenti\ (the exact source archives and the build scripts, to attach to
#      every release as the LGPL asks), COMPILAZIONE.txt (versions and configuration)
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-ffmpeg.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
param([switch]$Rebuild)

. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'
$root = $env:ISOLA_ROOT
$cache = Join-Path $root '.cache\ffmpeg-build'
$msys = Join-Path $root 'tools\msys2'
$out = Join-Path $root 'tools\ffmpeg-lgpl'
$python = Join-Path $root '.venv\Scripts\python.exe'

# Exact versions and fingerprints (change them together, then run with -Rebuild)
$sources = @(
    @{ File = 'ffmpeg-9.1.tar.xz'; Url = 'https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz'
       Sha = '1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433' },
    @{ File = 'lame-3.100.tar.gz'; Url = 'https://downloads.sourceforge.net/project/lame/lame/3.100/lame-3.100.tar.gz'
       Sha = 'ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e' },
    @{ File = 'libogg-1.3.6.tar.xz'; Url = 'https://ftp.osuosl.org/pub/xiph/releases/ogg/libogg-1.3.6.tar.xz'
       Sha = '5c8253428e181840cd20d41f3ca16557a9cc04bad4a3d04cce84808677fa1061' },
    @{ File = 'libvorbis-1.3.7.tar.xz'; Url = 'https://ftp.osuosl.org/pub/xiph/releases/vorbis/libvorbis-1.3.7.tar.xz'
       Sha = 'b33cc4934322bcbf6efcbacf49e3ca01aadbea4114ec9589d1b1e9d20f72954b' },
    @{ File = 'zlib-1.4.tar.gz'; Url = 'https://zlib.net/fossils/zlib-1.4.tar.gz'
       Sha = '02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584' }
)
$msysArchive = @{ File = 'msys2-base-x86_64-20261120.tar.xz'
    Url = 'https://repo.msys2.org/distrib/x86_64/msys2-base-x86_64-20261120.tar.xz'
    Sha = 'bd267f65e3656706d5e3b27d4f7d6c498e8ee3a54fcc3be200b7079bfc01f74a' }
# compilers and tools inside MSYS2 (only what the build needs)
$packages = 'make nasm pkgconf diffutils mingw-w64-x86_64-gcc'

function Get-Verified($item) {
    $file = Join-Path $cache $item.File
    if (-not (Test-Path $file)) {
        Write-Host "Scarico $($item.File)"
        & curl.exe -sSfL -o $file $item.Url
        if ($LASTEXITCODE -ne 0) { Remove-Item $file -ErrorAction SilentlyContinue; throw "download non riuscito: $($item.Url)" }
    }
    $hash = (Get-FileHash -Algorithm SHA256 $file).Hash.ToLower()
    if ($hash -ne $item.Sha) {
        Remove-Item $file
        throw "impronta SHA-256 diversa per $($item.File): file cancellato, riprova"
    }
    return $file
}

New-Item -ItemType Directory -Force $cache | Out-Null
$srcDir = Join-Path $cache 'sorgenti'
New-Item -ItemType Directory -Force $srcDir | Out-Null
foreach ($s in $sources) {
    $f = Get-Verified $s
    Copy-Item $f (Join-Path $srcDir $s.File) -Force
}
# only the archives listed above are built
Get-ChildItem $srcDir -File | Where-Object { $sources.File -notcontains $_.Name } | Remove-Item

# MSYS2 inside the project
$bash = Join-Path $msys 'usr\bin\bash.exe'
if (-not (Test-Path $bash)) {
    $arc = Get-Verified $msysArchive
    $tmp = Join-Path $root 'temp\msys2-estrazione'
    if (Test-Path $tmp) { throw "cartella $tmp gia' presente: cancellala e riprova" }
    Write-Host 'Estraggo MSYS2 in tools\msys2'
    & $python -I -c "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')" $arc $tmp
    if ($LASTEXITCODE -ne 0) { throw 'estrazione di MSYS2 non riuscita' }
    Move-Item (Join-Path $tmp 'msys64') $msys
    Remove-Item $tmp
}
$env:MSYSTEM = 'MINGW64'
$env:CHERE_INVOKING = '1'
$env:MSYS2_PATH_TYPE = 'minimal'
$env:HOME = Join-Path $msys 'home\isola'
New-Item -ItemType Directory -Force $env:HOME | Out-Null

function Invoke-Msys([string]$command, [switch]$NoThrow) {
    & $bash -lc $command
    if ($LASTEXITCODE -ne 0 -and -not $NoThrow) { throw "comando MSYS2 non riuscito: $command" }
}

if (-not (Test-Path (Join-Path $msys 'mingw64\bin\gcc.exe'))) {
    Write-Host 'Aggiorno MSYS2 e installo i compilatori (solo dentro tools\msys2)'
    # the keys that check the packages (tools\msys2\etc\pacman.d\gnupg)
    if (-not (Test-Path (Join-Path $msys 'etc\pacman.d\gnupg\pubring.gpg'))) {
        Invoke-Msys 'pacman-key --init && pacman-key --populate msys2'
    }
    # the first update may close itself after updating the core: run it twice
    Invoke-Msys 'pacman -Syuu --noconfirm' -NoThrow
    Invoke-Msys 'pacman -Syuu --noconfirm'
    Invoke-Msys "pacman -S --needed --noconfirm $packages"
}

$exe = Join-Path $out 'bin\ffmpeg.exe'
if ((Test-Path $exe) -and -not $Rebuild) {
    Write-Host "FFmpeg LGPL gia' presente: $exe (usa -Rebuild per ricompilarlo)"
    exit 0
}

# compile (the script is copied next to the build so that no project path is involved)
$build = Join-Path $msys 'build'
New-Item -ItemType Directory -Force $build | Out-Null
# one build at a time in this folder (the lock goes away with this process, even if it is killed)
try { $lock = [IO.File]::Open((Join-Path $msys 'build.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
catch { throw "un'altra compilazione di FFmpeg e' in corso: attendi che finisca" }
Copy-Item (Join-Path $PSScriptRoot 'build-ffmpeg.sh') (Join-Path $build 'build-ffmpeg.sh') -Force
$srcUnix = (& (Join-Path $msys 'usr\bin\cygpath.exe') -u $srcDir).Trim()
$start = Get-Date
Invoke-Msys "sh /build/build-ffmpeg.sh '$srcUnix'"

# result
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force (Join-Path $out 'bin'), (Join-Path $out 'licenze'), (Join-Path $out 'sorgenti') | Out-Null
foreach ($f in @('ffmpeg.exe', 'ffprobe.exe')) { Copy-Item (Join-Path $build "out\bin\$f") (Join-Path $out 'bin') }
$s = Join-Path $build 'src'
$licenses = @{
    'FFmpeg-LGPL-2.1.txt'  = (Get-ChildItem $s -Directory -Filter 'ffmpeg-*')[0].FullName + '\COPYING.LGPLv2.1'
    'LAME-LGPL.txt'        = (Get-ChildItem $s -Directory -Filter 'lame-*')[0].FullName + '\COPYING'
    'libogg-BSD.txt'       = (Get-ChildItem $s -Directory -Filter 'libogg-*')[0].FullName + '\COPYING'
    'libvorbis-BSD.txt'    = (Get-ChildItem $s -Directory -Filter 'libvorbis-*')[0].FullName + '\COPYING'
    'zlib.txt'             = (Get-ChildItem $s -Directory -Filter 'zlib-*')[0].FullName + '\LICENSE'
}
foreach ($k in $licenses.Keys) { Copy-Item $licenses[$k] (Join-Path $out "licenze\$k") }
foreach ($x in $sources) { Copy-Item (Join-Path $srcDir $x.File) (Join-Path $out 'sorgenti') }
Copy-Item (Join-Path $PSScriptRoot 'build-ffmpeg.sh') (Join-Path $out 'sorgenti')
Copy-Item (Join-Path $PSScriptRoot 'build-ffmpeg.ps1') (Join-Path $out 'sorgenti')

$version = (& $exe -hide_banner -version | Select-Object -First 1)
$conf = (& $exe -hide_banner -buildconf) -join "`r`n"
$info = @(
    'FFmpeg di Isola Aux - licenza LGPL 2.1 o successiva',
    '',
    $version,
    '',
    'Compilato dai sorgenti in "sorgenti\" con build-ffmpeg.ps1 e build-ffmpeg.sh',
    '(MSYS2 MINGW64, collegamento statico). Componenti:'
)
foreach ($x in $sources) { $info += "  $($x.File)  sha256 $($x.Sha)" }
$info += @('', $conf)
[IO.File]::WriteAllLines((Join-Path $out 'COMPILAZIONE.txt'), $info)
$min = [math]::Round(((Get-Date) - $start).TotalMinutes, 1)
Write-Host "FFmpeg LGPL pronto in $out ($min minuti)"
