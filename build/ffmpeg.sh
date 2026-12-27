#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V="$ROOT/vendor"
S="$V/src"
FF=9.0.3
D1=1.5.3
LM=3.100
KEY="$(cat "$0" | shasum -a 256 | cut -c1-12)"
OUT="$V/ffmpeg-$FF-$KEY"
echo "$OUT"
[ -x "$OUT/ffmpeg" ] && [ -x "$OUT/ffprobe" ] && exit 0
UV="$(command -v uv || echo /opt/homebrew/bin/uv)"
get(){ [ -f "$S/$2" ] || { curl -fsSL --retry 5 -o "$S/$2.part" "$1"; mv "$S/$2.part" "$S/$2"; }; [ "$(shasum -a 256 "$S/$2" | cut -d' ' -f1)" = "$3" ] || { echo "Checksum mismatch: $2" >&2; exit 1; }; }
mkdir -p "$S"
get "https://ffmpeg.org/releases/ffmpeg-$FF.tar.xz" "ffmpeg-$FF.tar.xz" ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da
get "https://downloads.videolan.org/pub/videolan/dav1d/$D1/dav1d-$D1.tar.xz" "dav1d-$D1.tar.xz" 732010aa5ef461fa93355ed2c6c5fedb48ddc4b74e697eaabe8907eaeb943011
get "https://downloads.sourceforge.net/project/lame/lame/$LM/lame-$LM.tar.gz" "lame-$LM.tar.gz" ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e
W=/tmp/orsted-ffmpeg-build
rm -rf "$W"
mkdir -p "$W/out"
cd "$W"
for A in "ffmpeg-$FF.tar.xz" "dav1d-$D1.tar.xz" "lame-$LM.tar.gz"; do tar xf "$S/$A"; done
"$UV" venv -q tools
"$UV" pip install -q --python tools/bin/python meson==1.9.1 ninja==1.13.0 pkgconf==2.5.1.post1
export PATH="$W/tools/bin:/usr/bin:/bin:/usr/sbin:/sbin" MACOSX_DEPLOYMENT_TARGET=14.0 PKG_CONFIG_PATH="$W/out/lib/pkgconfig" ZERO_AR_DATE=1
{
  (cd "dav1d-$D1" && meson setup b --prefix="$W/out" --default-library=static --buildtype=release -Denable_tools=false -Denable_tests=false && ninja -C b install)
  (cd "lame-$LM" && sed -i '' '/lame_init_old/d' include/libmp3lame.sym && ./configure --prefix="$W/out" --disable-shared --enable-static --disable-frontend --disable-decoder --build=aarch64-apple-darwin && make -j8 install)
  cd "ffmpeg-$FF"
  ./configure --prefix=/orsted --arch=arm64 --cc=clang --disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug --disable-ffplay --enable-static --disable-shared --pkg-config=pkgconf --pkg-config-flags=--static \
    --enable-videotoolbox --enable-audiotoolbox --enable-libdav1d --enable-libmp3lame --enable-zlib --extra-cflags="-I$W/out/include" --extra-ldflags="-L$W/out/lib" \
    --enable-protocol=file,pipe --enable-demuxer=mov,matroska,mp3,aac,ogg,wav,flac,mpegts,flv,concat --enable-muxer=mp4,mov,ipod,mp3,wav,null,matroska \
    --enable-decoder=h264,hevc,vp8,vp9,libdav1d,aac,aac_latm,mp3,mp3float,opus,vorbis,ac3,eac3,flac,alac,pcm_s16le,pcm_s24le,pcm_f32le,prores,wrapped_avframe,rawvideo \
    --enable-encoder=h264_videotoolbox,prores_ks,aac_at,libmp3lame,pcm_s16le,pcm_s24le,wrapped_avframe,rawvideo \
    --enable-hwaccel=h264_videotoolbox,hevc_videotoolbox,vp9_videotoolbox --enable-parser=h264,hevc,vp8,vp9,av1,aac,aac_latm,mpegaudio,opus,vorbis,ac3,flac \
    --enable-bsf=aac_adtstoasc,h264_mp4toannexb,hevc_mp4toannexb,extract_extradata,vp9_superframe,vp9_superframe_split,av1_frame_split,av1_frame_merge,opus_metadata,null \
    --enable-filter=scale,fps,format,setpts,asetpts,aresample,aformat,atrim,trim,null,anull,setsar,transpose,hflip,vflip,rotate,apad,pad,buffer,buffersink,abuffer,abuffersink,testsrc2,sine,color --enable-indev=lavfi
  make -j"$(sysctl -n hw.ncpu)"
} > "$V/ffmpeg-build.log" 2>&1 || { tail -30 "$V/ffmpeg-build.log" >&2; exit 1; }
mkdir -p "$OUT.part"
for T in ffmpeg ffprobe; do strip -x "$T"; codesign --force --sign "${ORSTED_SIGN_IDENTITY:--}" --identifier "com.orsted.downloader.$T" "$T" 2>/dev/null; cp "$T" "$OUT.part/"; done
cp COPYING.LGPLv2.1 "$OUT.part/COPYING.FFmpeg.txt"
cp "../dav1d-$D1/COPYING" "$OUT.part/COPYING.dav1d.txt"
cp "../lame-$LM/COPYING" "$OUT.part/COPYING.LAME.txt"
grep -E "^#define (FFMPEG_CONFIGURATION|FFMPEG_LICENSE)" config.h > "$OUT.part/CONFIGURATION.txt"
rm -rf "$OUT"
mv "$OUT.part" "$OUT"
rm -rf "$W"
