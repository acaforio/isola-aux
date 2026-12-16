# Isola Aux - builds libsndfile (LGPL) from source, see build-sndfile.sh for the reasons.
#   1. downloads the source archives into .cache\sndfile-build and checks their SHA-256
#   2. compiles with the MSYS2 of scripts\build-ffmpeg.ps1 (tools\msys2, run that first)
#   3. result in tools\libsndfile:  bin\libsndfile_x64.dll, licenze\, sorgenti\ (the exact
#      archives and the build scripts, to attach to every release), COMPILAZIONE.txt
# Usage (PowerShell):  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-sndfile.ps1
# (ASCII only: Windows PowerShell 5.1 reads BOM-less files as ANSI.)
param([switch]$Rebuild)

. (Join-Path $PSScriptRoot 'env.ps1')
$ErrorActionPreference = 'Stop'
$root = $env:ISOLA_ROOT
$msys = Join-Path $root 'tools\msys2'
$out = Join-Path $root 'tools\libsndfile'
$dll = Join-Path $out 'bin\libsndfile_x64.dll'
if ((Test-Path $dll) -and -not $Rebuild) {
    Write-Host "libsndfile gia' presente: $dll (usa -Rebuild per ricompilarla)"
    exit 0
}
$bash = Join-Path $msys 'usr\bin\bash.exe'
if (-not (Test-Path (Join-Path $msys 'mingw64\bin\gcc.exe'))) {
    throw 'compilatori non trovati in tools\msys2: eseguire prima scripts\build-ffmpeg.ps1'
}

# Exact versions and fingerprints (change them together, then run with -Rebuild)
$xiph = 'https://ftp.osuosl.org/pub/xiph/releases'
$sources = @(
    @{ File = 'libsndfile-1.2.2.tar.xz'; Url = 'https://github.com/libsndfile/libsndfile/releases/download/1.2.2/libsndfile-1.2.2.tar.xz'
       Sha = '3799ca9924d3125038880367bf1468e53a1b7e3686a934f098b7e1d286cdb80e' },
    @{ File = 'flac-1.5.0.tar.xz'; Url = "$xiph/flac/flac-1.5.0.tar.xz"
       Sha = 'f2c1c76592a82ffff8413ba3c4a1299b6c7ab06c734dee03fd88630485c2b920' },
    @{ File = 'opus-1.5.2.tar.gz'; Url = "$xiph/opus/opus-1.5.2.tar.gz"
       Sha = '65c1d2f78b9f2fb20082c38cbe47c951ad5839345876e46941612ee87f9a7ce1' },
    @{ File = 'libogg-1.3.6.tar.xz'; Url = "$xiph/ogg/libogg-1.3.6.tar.xz"
       Sha = '5c8253428e181840cd20d41f3ca16557a9cc04bad4a3d04cce84808677fa1061' },
    @{ File = 'libvorbis-1.3.7.tar.xz'; Url = "$xiph/vorbis/libvorbis-1.3.7.tar.xz"
       Sha = 'b33cc4934322bcbf6efcbacf49e3ca01aadbea4114ec9589d1b1e9d20f72954b' }
)
$srcDir = Join-Path $root '.cache\sndfile-build\sorgenti'
New-Item -ItemType Directory -Force $srcDir | Out-Null
foreach ($s in $sources) {
    $f = Join-Path $srcDir $s.File
    if (-not (Test-Path $f)) {
        Write-Host "Scarico $($s.File)"
        & curl.exe -sSfL -o $f $s.Url
        if ($LASTEXITCODE -ne 0) { Remove-Item $f -ErrorAction SilentlyContinue; throw "download non riuscito: $($s.Url)" }
    }
    if ((Get-FileHash -Algorithm SHA256 $f).Hash.ToLower() -ne $s.Sha) {
        Remove-Item $f
        throw "impronta SHA-256 diversa per $($s.File): file cancellato, riprova"
    }
}
# only the archives listed above are built
Get-ChildItem $srcDir -File | Where-Object { $sources.File -notcontains $_.Name } | Remove-Item

$env:MSYSTEM = 'MINGW64'
$env:CHERE_INVOKING = '1'
$env:MSYS2_PATH_TYPE = 'minimal'
$env:HOME = Join-Path $msys 'home\isola'
$build = Join-Path $msys 'build-sndfile'
New-Item -ItemType Directory -Force $build, $env:HOME | Out-Null
# one build at a time, shared with build-ffmpeg.ps1
try { $lock = [IO.File]::Open((Join-Path $msys 'build.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
catch { throw "un'altra compilazione e' in corso: attendi che finisca" }
Copy-Item (Join-Path $PSScriptRoot 'build-sndfile.sh') $build -Force
$cygpath = Join-Path $msys 'usr\bin\cygpath.exe'
$srcUnix = (& $cygpath -u $srcDir).Trim()
$pyUnix = (& $cygpath -u (Join-Path $root '.venv\Scripts\python.exe')).Trim()
$ErrorActionPreference = 'Continue'   # the compilers write their warnings on stderr
& $bash -lc "sh /build-sndfile/build-sndfile.sh '$srcUnix' '$pyUnix'"
$code = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($code -ne 0) { throw 'compilazione di libsndfile non riuscita' }

if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force (Join-Path $out 'bin'), (Join-Path $out 'licenze'), (Join-Path $out 'sorgenti') | Out-Null
Copy-Item (Join-Path $build 'out\libsndfile_x64.dll') (Join-Path $out 'bin')
$licenses = @{ 'libsndfile-LGPL-2.1.txt' = 'libsndfile-*\COPYING'; 'FLAC-BSD.txt' = 'flac-*\COPYING.Xiph'
    'Opus-BSD.txt' = 'opus-*\COPYING'; 'libogg-BSD.txt' = 'libogg-*\COPYING'; 'libvorbis-BSD.txt' = 'libvorbis-*\COPYING' }
foreach ($k in $licenses.Keys) {
    Copy-Item (Get-Item (Join-Path $build "src\$($licenses[$k])")).FullName (Join-Path $out "licenze\$k")
}
foreach ($s in $sources) { Copy-Item (Join-Path $srcDir $s.File) (Join-Path $out 'sorgenti') }
foreach ($n in 'build-sndfile.ps1', 'build-sndfile.sh') { Copy-Item (Join-Path $PSScriptRoot $n) (Join-Path $out 'sorgenti') }
$info = @(
    'libsndfile di Isola Aux - licenza LGPL 2.1 o successiva',
    '',
    'Compilata dai sorgenti in "sorgenti\" con build-sndfile.ps1 e build-sndfile.sh',
    '(MSYS2 MINGW64), senza MP3 (niente mpg123 ne'' LAME). Componenti:'
)
foreach ($s in $sources) { $info += "  $($s.File)  sha256 $($s.Sha)" }
[IO.File]::WriteAllLines((Join-Path $out 'COMPILAZIONE.txt'), $info)
Write-Host "libsndfile pronta in $out"
