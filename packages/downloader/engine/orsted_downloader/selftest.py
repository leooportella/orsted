import os
import subprocess
import sys
import tempfile

from . import process, system


def engine():
    from . import fetch, links
    provider = fetch.solver()
    from yt_dlp import YoutubeDL
    from yt_dlp.version import __version__
    import yt_dlp_ejs.yt.solver as ejs
    y = fetch.client(tempfile.gettempdir())
    names = {ie.IE_NAME for ie in y._ies.values()}
    assert {"youtube", "TikTok", "Instagram"} <= names | {n for n in ("TikTok", "Instagram") if n.lower() in {x.lower() for x in names}}, f"extractors {sorted(names)[:20]}"
    assert callable(getattr(YoutubeDL, "dl")) and issubclass(provider, object) and len(ejs.core()) > 1000 and len(ejs.lib()) > 1000
    assert links.parse("https://youtu.be/aqz-KE-bpKQ")["items"][0]["key"] == "youtube:aqz-KE-bpKQ"
    p = subprocess.run([process.tool("orsted-solver")], input=ejs.lib() + ";console.log(JSON.stringify([typeof fetch, typeof require, 6 * 7]))", capture_output=True, text=True, encoding="utf-8", timeout=30, **system.QUIET)
    assert p.stdout.strip() == '["undefined","undefined",42]', "solver " + p.stdout[:80] + p.stderr[:200]
    return __version__


def media():
    with tempfile.TemporaryDirectory() as t:
        src = os.path.join(t, "src.mkv")
        process.run([process.tool("ffmpeg"), "-v", "error", "-nostdin", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=1", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1", "-c:v", "rawvideo", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", "-y", "file:" + src])
        o = {"mode": "video", "format": "mp4", "sound": True, "steady": True}
        a = process.build([{"path": src}], o, t, "Test", lambda p: None)
        assert a["text"].startswith("H.264, 640 x 360, 30"), a["text"]
        b = process.build([{"path": a["path"]}], {"mode": "audio", "audioFormat": "wav", "rate": 48000, "depth": 16}, t, "Test", lambda p: None)
        assert b["text"] == "WAV 16-bit, 48 kHz", b["text"]
    line = process.run([process.tool("ffmpeg"), "-hide_banner", "-version"]).splitlines()
    assert "--enable-gpl" not in " ".join(line) and "--enable-nonfree" not in " ".join(line)
    return line[0].split(" Copyright")[0]


def main():
    print("download engine", engine())
    if "--engine-only" not in sys.argv:
        print("media tools", media())
    print("ok")


if __name__ == "__main__":
    main()
