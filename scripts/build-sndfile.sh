#!/bin/sh
# Isola Aux - libsndfile (LGPL) as one DLL for the Python library "soundfile", in place of the
# ready-made one of its wheel: that one also contains mpg123 and LAME (LGPL) in versions that
# are not documented, so their exact sources could not be given. The app reads and writes
# only FLAC and WAV through it: FFmpeg does the rest.
# Libraries built from source and linked inside: FLAC, libogg, libvorbis, Opus (all BSD).
#
# Run inside MSYS2 MINGW64 by scripts/build-sndfile.ps1:  sh build-sndfile.sh <archives dir> <python.exe>
# Result: /build-sndfile/out/libsndfile_x64.dll
set -eu

ARCHIVES=$1
export PYTHON=$2   # the Python of the project: asked for by the configure of libsndfile
B=/build-sndfile
P=$B/prefix
J=$(nproc)

rm -rf "$B/src" "$P" "$B/out"
mkdir -p "$B/src" "$P" "$B/out"
cd "$B/src"
for f in "$ARCHIVES"/*.tar.*; do
    echo "== estraggo $(basename "$f")"
    tar -xf "$f"
done

export PKG_CONFIG_PATH="$P/lib/pkgconfig"
export PKG_CONFIG="pkg-config --static"
export CFLAGS="-O2"
export CPPFLAGS="-I$P/include -DFLAC__NO_DLL"
export LDFLAGS="-L$P/lib"
STATIC="--prefix=$P --disable-shared --enable-static"

echo "== libogg"
cd "$B"/src/libogg-*
./configure $STATIC
make -j"$J"
make install

echo "== libvorbis"
cd "$B"/src/libvorbis-*
./configure $STATIC --disable-docs --disable-examples --disable-oggtest
make -j"$J"
make install

echo "== FLAC"
cd "$B"/src/flac-*
./configure $STATIC --disable-cpplibs --disable-programs --disable-examples \
    --disable-doxygen-docs --disable-stack-smash-protection
make -j"$J"
make install

echo "== Opus"
cd "$B"/src/opus-*
./configure $STATIC --disable-doc --disable-extra-programs --disable-stack-protector \
    CFLAGS="-O2 -U_FORTIFY_SOURCE"
make -j"$J"
make install

echo "== libsndfile"
cd "$B"/src/libsndfile-*
# gnu17: its ALAC code defines "bool" by hand, not allowed by the C23 default of new compilers
./configure $STATIC --disable-mpeg --disable-alsa --disable-sqlite --disable-full-suite \
    CFLAGS="-O2 -std=gnu17"
grep -q "HAVE_EXTERNAL_XIPH_LIBS 1" src/config.h || { echo "FLAC non trovato"; exit 1; }
make -j"$J" src/libsndfile.la

# one DLL with everything inside; only the public functions (sf_*) are exported
NAMES=$(nm -g --defined-only src/.libs/libsndfile.a | awk '$2 == "T" && $3 ~ /^sf_/ {print $3}' | sort -u)
{ echo "LIBRARY libsndfile_x64.dll"; echo EXPORTS; echo "$NAMES"; } > "$B/sndfile.def"
gcc -shared -static -O2 -s -o "$B/out/libsndfile_x64.dll" "$B/sndfile.def" \
    -Wl,--whole-archive src/.libs/libsndfile.a -Wl,--no-whole-archive \
    -L"$P/lib" -lFLAC -lvorbisenc -lvorbis -lopus -logg -lm
objdump -p "$B/out/libsndfile_x64.dll" | grep "DLL Name" | sort -u
echo "== fatto: $B/out ($(echo "$NAMES" | wc -l) funzioni)"
