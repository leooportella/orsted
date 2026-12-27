#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="${ORSTED_VENDOR:-$ROOT/vendor}"
S="$V/src"
TARGET="${1:?usage: tracker-ffmpeg.sh macos|windows}"
FF=9.1
D1=1.5.3
ZL=1.3.1
T=x86_64-w64-mingw32
sum(){ if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
KEY="$(sum "$0" | cut -c1-12)"
OUT="$V/tracker-ffmpeg-$FF-$TARGET-$KEY"
echo "$OUT"
[ -d "$OUT/include" ] && exit 0
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
JOBS="$(getconf _NPROCESSORS_ONLN)"
get(){ [ -f "$S/$2" ] || { curl -fsSL --retry 5 -o "$S/$2.part" "$1"; mv "$S/$2.part" "$S/$2"; }; [ "$(sum "$S/$2")" = "$3" ] || { echo "Checksum mismatch: $2" >&2; exit 1; }; }
mkdir -p "$S"
get "https://ffmpeg.org/releases/ffmpeg-$FF.tar.xz" "ffmpeg-$FF.tar.xz" 1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
get "https://downloads.videolan.org/pub/videolan/dav1d/$D1/dav1d-$D1.tar.xz" "dav1d-$D1.tar.xz" 732010aa5ef461fa93355ed2c6c5fedb48ddc4b74e697eaabe8907eaeb943011
get "https://github.com/madler/zlib/releases/download/v$ZL/zlib-$ZL.tar.gz" "zlib-$ZL.tar.gz" 9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23
W="$(mktemp -d)"
trap 'rm -rf "$W"' EXIT
mkdir -p "$W/out"
cd "$W"
for A in "ffmpeg-$FF.tar.xz" "dav1d-$D1.tar.xz" "zlib-$ZL.tar.gz"; do tar xf "$S/$A"; done
"$UV" venv -q tools
"$UV" pip install -q --python tools/bin/python meson==1.9.1 ninja==1.13.0 pkgconf==2.5.1.post1
export PATH="$W/tools/bin:$PATH" PKG_CONFIG_LIBDIR="$W/out/lib/pkgconfig" PKG_CONFIG_PATH="$W/out/lib/pkgconfig" ZERO_AR_DATE=1 SOURCE_DATE_EPOCH=1766448000
COMMON=(--prefix=/orsted --disable-autodetect --disable-static --enable-shared --disable-programs --disable-doc --disable-debug --disable-network
  --disable-encoders --enable-encoder=mpeg4,mjpeg,png,rawvideo,wrapped_avframe,pcm_s16le --disable-muxers --enable-muxer=mp4,mov,matroska,image2
  --disable-protocols --enable-protocol=file --disable-indevs --disable-outdevs --disable-hwaccels
  --disable-filters --enable-filter=buffer,buffersink,abuffer,abuffersink,scale,format,aformat,null,anull,aresample
  --enable-libdav1d --enable-zlib --pkg-config=pkgconf --pkg-config-flags=--static)
{
  if [ "$TARGET" = windows ]; then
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
    (cd "zlib-$ZL" && make -f win32/Makefile.gcc PREFIX=$T- libz.a && mkdir -p "$W/out/lib" "$W/out/include" && cp libz.a "$W/out/lib/" && cp zlib.h zconf.h "$W/out/include/")
    (cd "dav1d-$D1" && meson setup b --cross-file "$W/cross.ini" --prefix="$W/out" --default-library=static --buildtype=release -Denable_tools=false -Denable_tests=false && ninja -C b install)
    cd "ffmpeg-$FF"
    ./configure "${COMMON[@]}" --target-os=mingw32 --arch=x86_64 --cross-prefix=$T- --enable-cross-compile --enable-w32threads --extra-cflags="-I../out/include" --extra-ldflags="-L../out/lib -static-libgcc -static"
  else
    export MACOSX_DEPLOYMENT_TARGET=14.0
    (cd "dav1d-$D1" && meson setup b --prefix="$W/out" --default-library=static --buildtype=release -Denable_tools=false -Denable_tests=false && ninja -C b install)
    cd "ffmpeg-$FF"
    ./configure "${COMMON[@]}" --arch=arm64 --cc=clang --install-name-dir=@rpath --extra-cflags="-I../out/include" --extra-ldflags="-L../out/lib -Wl,-rpath,@loader_path"
  fi
  make -j"$JOBS"
  make install DESTDIR="$W/root"
  mv "$W/root/orsted" "$W/ship"
} > "$V/tracker-ffmpeg-$TARGET.log" 2>&1 || { tail -30 "$V/tracker-ffmpeg-$TARGET.log" >&2; exit 1; }
grep -E "^#define (FFMPEG_CONFIGURATION|FFMPEG_LICENSE)" config.h > "$W/ship/CONFIGURATION.txt"
if grep -qE -- "--enable-(gpl|nonfree|version3|libx26)" "$W/ship/CONFIGURATION.txt"; then echo "Unexpected license options" >&2; exit 1; fi
cp COPYING.LGPLv2.1 "$W/ship/COPYING.FFmpeg.txt"
cp "../dav1d-$D1/COPYING" "$W/ship/COPYING.dav1d.txt"
cp "../zlib-$ZL/LICENSE" "$W/ship/COPYING.zlib.txt"
if [ "$TARGET" = windows ]; then
  for L in "$W"/ship/bin/*.dll; do $T-strip "$L"; done
  mv "$W"/ship/bin/*.lib "$W/ship/lib/" 2>/dev/null || true
fi
for P in "$W"/ship/lib/pkgconfig/*.pc; do sed -e "s#^prefix=.*#prefix=\${pcfiledir}/../..#" -e "s#^libdir=.*#libdir=\${prefix}/lib#" -e "s#^includedir=.*#includedir=\${prefix}/include#" -e "s# -L\.\./out/lib##g" "$P" > "$P.new"; mv "$P.new" "$P"; done
rm -rf "$W/ship/share" "$OUT"
mv "$W/ship" "$OUT"
