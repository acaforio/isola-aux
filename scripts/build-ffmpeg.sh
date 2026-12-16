#!/bin/sh
# Isola Aux - a small FFmpeg under the LGPL (no --enable-gpl, no --enable-nonfree):
# ffmpeg.exe and ffprobe.exe, statically linked, with only what the app uses.
#   read:   the audio and video files the app imports (audio streams only) and cover art
#   write:  MP3 (LAME), M4A (AAC), WAV, FLAC, OGG (Vorbis); JPEG for covers and thumbnails
# Libraries built from source too: LAME (LGPL), libogg and libvorbis (BSD), zlib (zlib).
#
# Run inside MSYS2 MINGW64 by scripts/build-ffmpeg.ps1:  sh build-ffmpeg.sh <archives dir>
# The build happens in /build (inside the MSYS2 folder), so the paths written in the
# programs ("ffmpeg -buildconf") are neutral. Result: /build/out/bin/{ffmpeg,ffprobe}.exe
set -eu

ARCHIVES=$1
B=/build
P=$B/prefix
J=$(nproc)

rm -rf "$B/src" "$P" "$B/out"
mkdir -p "$B/src" "$P"
cd "$B/src"
for f in "$ARCHIVES"/*.tar.*; do
    echo "== estraggo $(basename "$f")"
    tar -xf "$f"
done

export PKG_CONFIG_PATH="$P/lib/pkgconfig"
export CFLAGS="-O2"

echo "== zlib"
cd "$B"/src/zlib-*
make -f win32/Makefile.gcc -j"$J" libz.a
make -f win32/Makefile.gcc install SHARED_MODE=0 \
    BINARY_PATH="$P/bin" INCLUDE_PATH="$P/include" LIBRARY_PATH="$P/lib"

echo "== LAME"
cd "$B"/src/lame-*
./configure --prefix="$P" --disable-shared --enable-static --disable-frontend \
    --disable-decoder --disable-gtktest
make -j"$J"
make install

echo "== libogg"
cd "$B"/src/libogg-*
./configure --prefix="$P" --disable-shared --enable-static
make -j"$J"
make install

echo "== libvorbis"
cd "$B"/src/libvorbis-*
./configure --prefix="$P" --disable-shared --enable-static --disable-docs \
    --disable-examples --disable-oggtest
make -j"$J"
make install

echo "== FFmpeg"
cd "$B"/src/ffmpeg-*
list() { echo "$*" | tr ' ' ','; }
DEMUXERS=$(list aac ac3 aiff asf avi caf dts eac3 flac matroska mov mp3 ogg wav w64 \
    pcm_f32le image2 image_jpeg_pipe image_png_pipe image_webp_pipe)
DECODERS=$(list aac aac_fixed aac_latm ac3 ac3_fixed eac3 alac dca flac mlp truehd \
    mp1 mp1float mp2 mp2float mp3 mp3float mp3adu mp3adufloat opus vorbis \
    wmav1 wmav2 wmapro wmalossless wmavoice \
    pcm_s8 pcm_u8 pcm_s16le pcm_s16be pcm_s24le pcm_s24be pcm_s32le pcm_s32be \
    pcm_f32le pcm_f32be pcm_f64le pcm_f64be pcm_alaw pcm_mulaw adpcm_ms adpcm_ima_wav \
    mjpeg png webp)
ENCODERS=$(list libmp3lame aac flac pcm_s16le pcm_f32le libvorbis mjpeg)
MUXERS=$(list mp3 ipod mp4 mov wav flac ogg pcm_f32le image2 webm matroska null)
PARSERS=$(list aac aac_latm ac3 dca flac mlp mpegaudio opus vorbis mjpeg png webp \
    h264 hevc mpeg4video vp8 vp9 av1)
FILTERS=$(list aresample aformat anull atrim format null scale trim copy)
BSFS=$(list aac_adtstoasc vp9_superframe null)

./configure --prefix="$B/out" --arch=x86_64 --target-os=mingw32 \
    --extra-version=isola-lgpl --pkg-config-flags=--static \
    --extra-cflags="-I$P/include" --extra-ldflags="-L$P/lib -static" \
    --disable-shared --enable-static --disable-debug --disable-doc --disable-ffplay \
    --disable-network --disable-autodetect --enable-w32threads \
    --disable-everything --enable-swresample --enable-swscale --enable-avfilter \
    --enable-zlib --enable-libmp3lame --enable-libvorbis \
    --enable-protocol=file,pipe \
    --enable-demuxer="$DEMUXERS" --enable-decoder="$DECODERS" \
    --enable-encoder="$ENCODERS" --enable-muxer="$MUXERS" --enable-parser="$PARSERS" \
    --enable-filter="$FILTERS" --enable-bsf="$BSFS"
make -j"$J"
make install
strip "$B"/out/bin/ffmpeg.exe "$B"/out/bin/ffprobe.exe
"$B"/out/bin/ffmpeg.exe -hide_banner -L | head -3
echo "== fatto: $B/out/bin"
