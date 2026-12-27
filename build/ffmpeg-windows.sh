#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
S="$V/src"
FF=9.0.3
D1=1.5.3
LM=3.100
T=x86_64-w64-mingw32
sum(){ if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
KEY="$(sum "$0" | cut -c1-12)"
OUT="$V/ffmpeg-$FF-windows-x64-$KEY"
echo "$OUT"
[ -f "$OUT/ffmpeg.exe" ] && [ -f "$OUT/ffprobe.exe" ] && exit 0
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
JOBS="$(getconf _NPROCESSORS_ONLN)"
get(){ [ -f "$S/$2" ] || { curl -fsSL --retry 5 -o "$S/$2.part" "$1"; mv "$S/$2.part" "$S/$2"; }; [ "$(sum "$S/$2")" = "$3" ] || { echo "Checksum mismatch: $2" >&2; exit 1; }; }
mkdir -p "$S"
get "https://ffmpeg.org/releases/ffmpeg-$FF.tar.xz" "ffmpeg-$FF.tar.xz" ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da
get "https://downloads.videolan.org/pub/videolan/dav1d/$D1/dav1d-$D1.tar.xz" "dav1d-$D1.tar.xz" 732010aa5ef461fa93355ed2c6c5fedb48ddc4b74e697eaabe8907eaeb943011
get "https://downloads.sourceforge.net/project/lame/lame/$LM/lame-$LM.tar.gz" "lame-$LM.tar.gz" ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/out"
cd "$W"
for A in "ffmpeg-$FF.tar.xz" "dav1d-$D1.tar.xz" "lame-$LM.tar.gz"; do tar xf "$S/$A"; done
"$UV" venv -q tools
"$UV" pip install -q --python tools/bin/python meson==1.9.1 ninja==1.13.0 pkgconf==2.5.1.post1
export PATH="$W/tools/bin:$PATH" PKG_CONFIG_LIBDIR="$W/out/lib/pkgconfig" PKG_CONFIG_PATH="$W/out/lib/pkgconfig" ZERO_AR_DATE=1 SOURCE_DATE_EPOCH=1766448000
cat > cross.ini <<E
[binaries]
c = '$T-gcc'
ar = '$T-ar'
strip = '$T-strip'
windres = '$T-windres'
nasm = 'nasm'
[host_machine]
system = 'windows'
cpu_family = 'x86_64'
cpu = 'x86_64'
endian = 'little'
E
{
  (cd "dav1d-$D1" && meson setup b --cross-file "$W/cross.ini" --prefix="$W/out" --default-library=static --buildtype=release -Denable_tools=false -Denable_tests=false && ninja -C b install)
  (cd "lame-$LM" && sed -i.bak '/lame_init_old/d' include/libmp3lame.sym && ./configure --host=$T --prefix="$W/out" --disable-shared --enable-static --disable-frontend --disable-decoder && make -j"$JOBS" install)
  cd "ffmpeg-$FF"
  ./configure --prefix=/orsted --target-os=mingw32 --arch=x86_64 --cross-prefix=$T- --enable-cross-compile --disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug --disable-ffplay --enable-static --disable-shared --pkg-config=pkgconf --pkg-config-flags=--static \
    --enable-w32threads --enable-d3d11va --enable-mediafoundation --enable-libdav1d --enable-libmp3lame --extra-cflags="-I../out/include" --extra-ldflags="-L../out/lib -static" \
    --enable-protocol=file,pipe --enable-demuxer=mov,matroska,mp3,aac,ogg,wav,flac,mpegts,flv,concat --enable-muxer=mp4,mov,ipod,mp3,wav,null,matroska \
    --enable-decoder=h264,hevc,vp8,vp9,libdav1d,aac,aac_latm,mp3,mp3float,opus,vorbis,ac3,eac3,flac,alac,pcm_s16le,pcm_s24le,pcm_f32le,prores,wrapped_avframe,rawvideo \
    --enable-encoder=h264_mf,prores_ks,aac,libmp3lame,pcm_s16le,pcm_s24le,wrapped_avframe,rawvideo \
    --enable-parser=h264,hevc,vp8,vp9,av1,aac,aac_latm,mpegaudio,opus,vorbis,ac3,flac \
    --enable-bsf=aac_adtstoasc,h264_mp4toannexb,hevc_mp4toannexb,extract_extradata,vp9_superframe,vp9_superframe_split,av1_frame_split,av1_frame_merge,opus_metadata,null \
    --enable-filter=scale,fps,format,setpts,asetpts,aresample,aformat,atrim,trim,null,anull,setsar,transpose,hflip,vflip,rotate,apad,pad,buffer,buffersink,abuffer,abuffersink,testsrc2,sine,color --enable-indev=lavfi
  make -j"$JOBS"
} > "$V/ffmpeg-windows-build.log" 2>&1 || { tail -30 "$V/ffmpeg-windows-build.log" >&2; exit 1; }
rm -rf "$OUT.part"
mkdir -p "$OUT.part"
for B in ffmpeg.exe ffprobe.exe; do $T-strip "$B"; cp "$B" "$OUT.part/"; done
cp COPYING.LGPLv2.1 "$OUT.part/COPYING.FFmpeg.txt"
cp "../dav1d-$D1/COPYING" "$OUT.part/COPYING.dav1d.txt"
cp "../lame-$LM/COPYING" "$OUT.part/COPYING.LAME.txt"
grep -E "^#define (FFMPEG_CONFIGURATION|FFMPEG_LICENSE)" config.h > "$OUT.part/CONFIGURATION.txt"
if grep -qE -- "--enable-(gpl|nonfree|version3)" "$OUT.part/CONFIGURATION.txt"; then echo "Unexpected license options" >&2; exit 1; fi
rm -rf "$OUT"
mv "$OUT.part" "$OUT"
