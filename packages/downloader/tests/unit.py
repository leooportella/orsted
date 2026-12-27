import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

SUPPORT = os.environ.get("ORSTED_SUPPORT") or (os.path.join(os.environ["LOCALAPPDATA"], "Orsted", "Downloader") if os.name == "nt" else os.path.expanduser("~/Library/Application Support/Orsted/Downloader"))
os.environ.setdefault("ORSTED_TOOLS", os.path.join(SUPPORT, "tools"))
sys.path[:0] = [os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "engine"), os.path.join(SUPPORT, "engine", "backend")]

from orsted_downloader import choose, errors, fetch, fragments, history, links, names, process, server, storage, system, update

VIDEO = {"mode": "video", "format": "mp4", "quality": 1080, "sound": True, "steady": True, "convert": True, "audioFormat": "wav", "rate": 48000, "depth": 16, "bitrate": 320, "trim": None}
AUDIO = {**VIDEO, "mode": "audio"}
FULL = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"


def fmt(i, v=None, a=None, w=None, h=None, **k):
    return {"format_id": str(i), "url": "https://x/" + str(i), "ext": "mp4", "protocol": "https", "vcodec": v or "none", "acodec": a or "none", "width": w, "height": h, **k}


class Links(unittest.TestCase):
    def test_variants(self):
        same = ["https://www.youtube.com/watch?v=aqz-KE-bpKQ", "youtu.be/aqz-KE-bpKQ?si=abc", "https://m.youtube.com/watch?v=aqz-KE-bpKQ&t=10s&list=PL123", "https://www.youtube.com/embed/aqz-KE-bpKQ", "https://music.youtube.com/watch?v=aqz-KE-bpKQ", "https://www.youtube.com/live/aqz-KE-bpKQ?feature=share", "HTTPS://YOUTUBE.COM/shorts/aqz-KE-bpKQ"]
        for u in same:
            self.assertEqual(links.parse(u)["items"][0]["key"], "youtube:aqz-KE-bpKQ", u)
        self.assertEqual(len(links.parse("\n".join(same))["items"]), 1)
        self.assertEqual(links.parse("https://youtube.com/shorts/QP5Fs3AYuWE?feature=share")["items"][0]["source"], "YouTube Shorts")
        self.assertEqual(links.parse("https://www.tiktok.com/@nasa/video/7719178386123312398?is_from_webapp=1")["items"][0]["key"], "tiktok:7719178386123312398")
        self.assertEqual(links.parse("https://vm.tiktok.com/ZMhvqbYoN/")["items"][0]["kind"], "short")
        self.assertEqual(links.parse("https://www.tiktok.com/t/ZTabc123/")["items"][0]["kind"], "short")
        for u in ("https://www.instagram.com/reel/DSXyuh8AYKa/?igsh=x", "https://instagram.com/reels/DSXyuh8AYKa", "https://www.instagram.com/nasa/reel/DSXyuh8AYKa/", "https://www.instagram.com/p/DSXyuh8AYKa/"):
            self.assertEqual(links.parse(u)["items"][0]["key"], "instagram:DSXyuh8AYKa", u)

    def test_shared_text(self):
        got = links.parse("Look at this! https://youtu.be/aqz-KE-bpKQ, and (https://www.tiktok.com/@nasa/video/7719178386123312398). Bye")
        self.assertEqual([i["platform"] for i in got["items"]], ["youtube", "tiktok"])

    def test_collections_are_marked(self):
        for u in ("https://www.youtube.com/playlist?list=PLiuUQ9asub3Ta8mqP5LNiOhOygRzue8kN", "https://www.youtube.com/@NASA", "https://www.youtube.com/@NASA/shorts", "https://www.tiktok.com/@nasa"):
            self.assertEqual(links.parse(u)["items"][0]["kind"], "collection", u)

    def test_refused(self):
        for u in ("https://vimeo.com/1", "file:///etc/passwd", "ftp://youtube.com/watch?v=aqz-KE-bpKQ", "https://youtube.com.evil.com/watch?v=aqz-KE-bpKQ", "https://evil.com/?u=youtube.com", "https://user:pw@youtube.com/watch?v=aqz-KE-bpKQ", "https://youtube.com:8443/watch?v=aqz-KE-bpKQ", "javascript:alert(1)", "https://www.youtube.com/watch?v=$(touch x)", "--exec=ls", "", "hello", "https://youtubе.com/watch?v=aqz-KE-bpKQ"):
            self.assertEqual(links.parse(u)["items"], [], u)
            self.assertIsNone(links.one(u), u) if u else None

    def test_urls_are_rebuilt(self):
        self.assertEqual(links.parse("https://www.youtube.com/watch?v=aqz-KE-bpKQ&x=`id`;rm")["items"][0]["url"], "https://www.youtube.com/watch?v=aqz-KE-bpKQ")


class Choose(unittest.TestCase):
    L = [fmt(1, "avc1.64", None, 1920, 1080, fps=30, tbr=4000), fmt(2, "vp09.00", None, 3840, 2160, fps=60, tbr=12000), fmt(3, "av01.0", None, 1920, 1080, fps=30, tbr=2000), fmt(4, None, "mp4a.40.2", abr=128), fmt(5, None, "opus", abr=160, ext="webm"), fmt(6, "avc1.64", None, 1280, 720, fps=30, tbr=2000), fmt(7, "avc1.42", "mp4a.40.2", 640, 360, fps=30, tbr=500)]

    def plan(self, l=None, **o):
        return choose.plan({"formats": l or self.L, "duration": 10}, {**VIDEO, **o})

    def test_prefers_native(self):
        p = self.plan()
        self.assertEqual((p["streams"], p["converts"], p["size"]), (["1", "4"], False, 1080))

    def test_best_and_missing_sizes(self):
        self.assertEqual(self.plan(quality="best")["video"], "2")
        p = self.plan(quality=1440)
        self.assertEqual((p["size"], p["note"]), (1080, "1440p is not available. Using 1080p."))
        p = self.plan([fmt(1, "avc1", "mp4a", 1920, 1080)], quality=480)
        self.assertEqual((p["size"], p["note"]), (1080, "480p is not available. Using 1080p."))

    def test_no_conversion_setting(self):
        self.assertEqual(self.plan(quality=2160, convert=False)["video"], "1")

    def test_vertical_and_wide(self):
        self.assertEqual(choose.label(choose.size({"width": 1080, "height": 1920})), 1080)
        self.assertEqual(choose.label(choose.size({"width": 1920, "height": 804})), 1080)
        self.assertEqual(choose.label(choose.size({"width": 576, "height": 1024})), 576)

    def test_video_only_and_audio(self):
        self.assertEqual(self.plan(sound=False)["streams"], ["1"])
        self.assertEqual(choose.plan({"formats": self.L, "duration": 10}, AUDIO)["sound"], "5")
        self.assertEqual(choose.plan({"formats": self.L, "duration": 10}, {**AUDIO, "audioFormat": "m4a"})["sound"], "4")

    def test_watermark_and_language(self):
        l = [fmt("w", "h264", "aac", 1080, 1920, format_note="watermarked"), fmt("c", "h264", "aac", 720, 1280)]
        self.assertEqual(self.plan(l)["video"], "c")
        l = [self.L[0], fmt("de", None, "mp4a", abr=200, language_preference=-1), fmt("en", None, "mp4a", abr=100, language_preference=10)]
        self.assertEqual(self.plan(l)["sound"], "en")

    def test_errors(self):
        for l, o, code in (([fmt(4, None, "mp4a")], VIDEO, "novideo"), ([fmt(1, "avc1", None, 640, 360)], AUDIO, "nosound"), ([dict(self.L[0], has_drm=True)], VIDEO, "drm")):
            with self.assertRaises(errors.Problem) as e:
                choose.plan({"formats": l, "duration": 1}, o)
            self.assertEqual(e.exception.code, code)


class Names(unittest.TestCase):
    def test_clean(self):
        self.assertEqual(names.clean('a/b\\c:d*e?"f<g>|h\n'), "a b c d e f g h")
        self.assertEqual(names.clean("../../etc/passwd"), "etc passwd")
        self.assertEqual(names.clean("Ação 日本語 🥹\u202egnp.exe"), "Ação 日本語 🥹gnp.exe")
        self.assertLessEqual(len(names.clean("🥹" * 300).encode()), 200)
        self.assertLessEqual(len(names.clean("word " * 100)), 90)
        self.assertEqual(names.clean("CON"), "CON media")

    def test_stem(self):
        i = {"title": "", "source": "TikTok"}
        self.assertEqual(names.stem(i, {}), "Untitled")
        i["title"] = "Clip"
        self.assertEqual(names.stem(i, {"trim": [60.5, 3670]}), "Clip (1m00.5s-1h01m10s)")
        self.assertEqual(names.stem(i, {}, "title_source"), "Clip - TikTok")
        self.assertEqual(names.stem(i, {}, "prefix", "../B-roll"), "B-roll Clip")
        self.assertRegex(names.stem(i, {}, "title_date"), r"^Clip - \d{4}-\d\d-\d\d$")
        self.assertEqual(names.title({"extractor_key": "Instagram", "title": "Video by nasa", "description": "Real text here #a #b"}), "Real text here")


class Storage(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.home = os.path.join(self.t.name, "home")
        os.makedirs(self.home)
        self.addCleanup(self.t.cleanup)

    def test_places(self):
        p = os.path.join(self.t.name, "Job ç", "Edit.prproj")
        os.makedirs(os.path.dirname(p))
        open(p, "w").close()
        got = storage.folder({"place": "project"}, p, "video", self.home)
        self.assertEqual((got["folder"], got["note"]), (os.path.join(os.path.dirname(p), "Orsted Media", "Video"), ""))
        got = storage.folder({"place": "project"}, None, "audio", self.home)
        self.assertEqual((got["folder"], got["note"]), (os.path.join(self.home, "Downloads", "Orsted", "Audio"), "No saved project is open. Saved in Downloads."))
        custom = os.path.join(self.t.name, "Mine")
        got = storage.folder({"place": "project", "folder": custom}, None, "video", self.home)
        self.assertEqual((got["place"], got["folder"]), ("custom", os.path.join(custom, "Video")))
        got = storage.folder({"place": "custom", "folder": "Q:\\Gone\\Media" if system.WINDOWS else "/Volumes/Gone/Media"}, p, "video", self.home)
        self.assertEqual((got["place"], got["note"]), ("downloads", "Your custom folder was not found. Saved in Downloads."))

    def test_read_only_and_link(self):
        d = os.path.join(self.t.name, "ro")
        os.makedirs(d)
        open(os.path.join(d, "a.prproj"), "w").close()
        user = os.environ.get("USERNAME")
        if system.WINDOWS:
            subprocess.run(["icacls", d, "/deny", f"{user}:(WD,AD)"], check=True, capture_output=True)
        else:
            os.chmod(d, 0o555)
        try:
            self.assertEqual(storage.folder({"place": "project"}, os.path.join(d, "a.prproj"), "video", self.home)["place"], "downloads")
        finally:
            if system.WINDOWS:
                subprocess.run(["icacls", d, "/remove:d", user], check=True, capture_output=True)
            else:
                os.chmod(d, 0o755)
        os.symlink(self.home, os.path.join(d, "Orsted Media"), target_is_directory=True)
        self.assertEqual(storage.folder({"place": "project"}, os.path.join(d, "a.prproj"), "video", self.home)["place"], "downloads")

    def test_never_overwrites(self):
        out = []
        for n in range(3):
            src = os.path.join(self.t.name, "src")
            with open(src, "w") as f:
                f.write(str(n))
            out.append(storage.deliver(src, self.home, "Clip", ".mp4", "720p"))
        self.assertEqual([os.path.basename(p) for p in out], ["Clip.mp4", "Clip (720p).mp4", "Clip 2.mp4"])
        self.assertEqual([open(p).read() for p in out], ["0", "1", "2"])

    def test_space(self):
        with mock.patch.object(storage, "free", return_value=1 << 20), self.assertRaises(errors.Problem) as e:
            storage.check_space([self.home], 1)
        self.assertEqual(e.exception.code, "space")

    def test_disk_full_while_saving(self):
        src = os.path.join(self.t.name, "src")
        open(src, "w").write("x")
        with mock.patch("os.replace", side_effect=OSError(18, "cross-device")), mock.patch("shutil.copyfile", side_effect=OSError(28, "No space left on device")), self.assertRaises(errors.Problem) as e:
            storage.deliver(src, self.home, "Clip", ".mp4")
        self.assertEqual((e.exception.code, os.listdir(self.home)), ("space", []))


class Records(unittest.TestCase):
    def setUp(self):
        self.t = tempfile.TemporaryDirectory()
        self.h = history.History(self.t.name)
        self.addCleanup(self.t.cleanup)

    def test_match_needs_same_settings_and_file(self):
        p = os.path.join(self.t.name, "a.mp4")
        open(p, "w").write("abc")
        s = history.signature("youtube:x", VIDEO, {"size": 1080, "fps": 30, "sound": "4"})
        self.h.add(title="A", url="u", path=p, bytes=3, status="done", sig=s)
        self.assertEqual(self.h.match(s)["title"], "A")
        for k, o, q in (("youtube:y", VIDEO, 1080), ("youtube:x", {**VIDEO, "trim": [0, 1]}, 1080), ("youtube:x", {**VIDEO, "format": "prores"}, 1080), ("youtube:x", VIDEO, 720), ("youtube:x", AUDIO, 1080)):
            self.assertIsNone(self.h.match(history.signature(k, o, {"size": q, "fps": 30, "sound": "4"})))
        open(p, "w").write("other size")
        self.assertIsNone(self.h.match(s))
        os.unlink(p)
        self.assertTrue(self.h.view()[0]["missing"])

    def test_damage_limit_and_threads(self):
        open(self.h.file, "w").write("{oops")
        self.assertEqual(self.h.view(), [])
        l = [threading.Thread(target=lambda n=n: [self.h.add(title=f"{n}-{i}", status="done") for i in range(20)]) for n in range(5)]
        [t.start() for t in l]
        [t.join() for t in l]
        self.assertEqual(len(self.h.load()), 100)
        self.h.remove([self.h.load()[0]["id"]])
        self.assertEqual(len(self.h.load()), 99)
        self.h.remove(None)
        self.assertEqual(self.h.load(), [])


class Errors(unittest.TestCase):
    def test_classes(self):
        for text, code in (("ERROR: [youtube] x: Video unavailable", "unavailable"), ("Private video. Sign in if you've been granted access", "private"), ("Sign in to confirm you're not a bot. Use --cookies", "busy"), ("Sign in to confirm your age", "age"), ("HTTP Error 429: Too Many Requests", "busy"), ("<urlopen error [Errno 8] nodename nor servname provided>", "network"), ("The uploader has not made this video available in your country", "region"), ("This live event will begin in 2 hours", "live"), ("[Errno 28] No space left on device", "space"), ("Instagram sent an empty media response", "private"), ("Unable to extract universal data for rehydration", "outdated"), ("weird", "internal")):
            self.assertEqual(errors.classify(ValueError(text)).code, code, text)

    def test_options(self):
        self.assertEqual(server.options({"format": "exe; rm", "quality": "9999", "rate": "x"})["format"], "mp4")
        for t in ([5, 5], [5, 2], [-1, 3], [0, 0.05]):
            with self.assertRaises(errors.Problem):
                server.options({"trim": t})


class Sources(unittest.TestCase):
    def test_tiktok_music_is_not_the_sound(self):
        info = {"extractor_key": "TikTok", "formats": [fmt("audio", None, "mp3", ext="mp3", abr=320), fmt("v", "h264", "aac", 720, 1280)]}
        fetch.own_sound(info)
        self.assertEqual(choose.plan(info, AUDIO)["sound"], "v")
        info = {"extractor_key": "TikTok", "formats": [fmt("audio", None, "mp3", ext="mp3")]}
        fetch.own_sound(info)
        self.assertEqual(len(info["formats"]), 1)


class Stall(unittest.TestCase):
    def test_silent_worker_is_stopped(self):
        w = server.Worker.__new__(server.Worker)
        w.child = system.Child([sys.executable, "-c", "import time; time.sleep(30)"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        w.p = w.child.p
        t = time.time()
        with self.assertRaises(errors.Problem) as e:
            w.read(0.3)
        self.assertEqual(e.exception.code, "network")
        self.assertLess(time.time() - t, 2)
        time.sleep(0.2)
        self.assertIsNotNone(w.p.poll())


class Processes(unittest.TestCase):
    TREE = "import subprocess, sys, time; p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)']); print(p.pid, flush=True); time.sleep(60)"

    def gone(self, pid):
        until = time.time() + 5
        while system.alive(pid) and time.time() < until:
            time.sleep(0.05)
        return not system.alive(pid)

    def test_cancel_ends_the_whole_tree(self):
        lead = "import os; os.name == 'nt' or os.setpgid(0, 0); "
        c = system.Child([sys.executable, "-c", lead + self.TREE], stdout=subprocess.PIPE, text=True)
        pid = int(c.p.stdout.readline())
        self.assertTrue(system.alive(pid) and system.alive(c.p.pid))
        c.end()
        c.p.wait(5)
        self.assertTrue(self.gone(pid))

    @unittest.skipUnless(system.WINDOWS, "Windows job objects")
    def test_nothing_survives_a_killed_engine(self):
        code = "import sys; sys.path[:0] = " + repr(sys.path[:2]) + "; from orsted_downloader import system; system.guard(); " + self.TREE
        p = subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE, text=True)
        pid = int(p.stdout.readline())
        p.kill()
        self.assertTrue(self.gone(pid))

    def test_lock_between_processes(self):
        with tempfile.TemporaryDirectory() as t:
            code = "import sys; sys.path[:0] = " + repr(sys.path[:2]) + f"; from orsted_downloader import history; h = history.History({t!r}); [h.add(title=str(i), status='done') for i in range(25)]"
            l = [subprocess.Popen([sys.executable, "-c", code]) for _ in range(4)]
            self.assertEqual([p.wait(60) for p in l], [0] * 4)
            self.assertEqual(len(history.History(t).load()), 100)

    def test_system_messages(self):
        self.assertEqual(errors.classify(OSError(28, "O disco esta cheio")).code, "space")
        self.assertEqual(errors.classify(ValueError("<urlopen error [WinError 10060] Uma tentativa falhou>")).code, "network")


class Updates(unittest.TestCase):
    def test_versions_and_unpack(self):
        self.assertGreater(update.order("2026.12.12"), update.order("2026.9.30"))
        import io
        import zipfile
        with tempfile.TemporaryDirectory() as t:
            for bad in ("yt_dlp/../../x", "yt_dlp/../../../x.dist-info/a"):
                b = io.BytesIO()
                with zipfile.ZipFile(b, "w") as z:
                    z.writestr(bad, "x")
                with self.assertRaises(errors.Problem):
                    update.unpack(b.getvalue(), os.path.join(t, "in"), "yt_dlp")
            with self.assertRaises(errors.Problem):
                update.get("http://pypi.org/x", 10)
            with mock.patch.object(update, "get", return_value=b"tampered"), self.assertRaises(errors.Problem) as e:
                update.wheel([{"packagetype": "bdist_wheel", "filename": "a-py3-none-any.whl", "url": "https://files.pythonhosted.org/a", "digests": {"sha256": "0" * 64}}])
            self.assertIn("integrity", e.exception.message)


class Media(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = tempfile.mkdtemp()

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.t)

    def make(self, name, *args):
        p = os.path.join(self.t, name)
        subprocess.run([FULL, "-nostdin", "-v", "error", "-y", *args, p], check=True)
        return p

    def build(self, *paths, **o):
        d = tempfile.mkdtemp(dir=self.t)
        r = process.build([{"path": p} if isinstance(p, str) else p for p in paths], {**VIDEO, **o}, d, "T", lambda p: self.seen.append(p))
        return r, process.probe(r["path"])

    def setUp(self):
        self.seen = []

    SRC = ["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=6", "-f", "lavfi", "-i", "sine=f=440:r=44100:d=6"]

    def test_copies_compatible_streams(self):
        p = self.make("a.mp4", *self.SRC, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac")
        r, g = self.build(p)
        self.assertFalse(r["converted"])
        a, b = [subprocess.run([FULL, "-nostdin", "-v", "error", "-i", x, "-map", "0:v", "-f", "md5", "-"], capture_output=True, text=True).stdout for x in (p, r["path"])]
        self.assertEqual(a, b)

    def test_converts_vp9_and_keeps_rate(self):
        p = self.make("b.webm", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=60000/1001:d=3", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8")
        r, g = self.build(p)
        self.assertEqual((g["video"]["codec_name"], g["video"]["width"], g["video"]["height"], g["video"]["avg_frame_rate"]), ("h264", 720, 1280, "60000/1001"))
        self.assertAlmostEqual(g["duration"], 3, delta=0.05)
        self.assertTrue(self.seen and self.seen == sorted(self.seen))

    def test_busy_or_missing_hardware_encoder(self):
        p = self.make("sw.webm", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=4", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8")
        real, calls = process.ffmpeg, []

        def fake(error):
            def run(args, total, tick, pace=None):
                soft = args[args.index("-hw_encoding") + 1] == "0" if system.WINDOWS else "-require_sw" in args
                calls.append(soft)
                if not soft:
                    tick(0.4)
                    raise error
                real(args, total, tick, pace)
            return run

        for error in (process.Stalled(), errors.problem("process", "encoder")):
            calls.clear()
            with mock.patch.object(process, "ffmpeg", fake(error)):
                r, g = self.build(p, trim=[1, 3])
            self.assertEqual((calls, g["video"]["codec_name"], g["video"]["avg_frame_rate"]), ([False, True], "h264", "30/1"))
            self.assertAlmostEqual(g["duration"], 2, delta=0.05)

    def test_slow_program_is_stopped(self):
        d = tempfile.mkdtemp(dir=self.t)
        tool = os.path.join(d, "slow")
        for step, end, stops in ((20000, "", True), (0, "", True), (900000, "exit 0", False)):
            open(tool, "w").write(f"import time\nfor i in range(1, 13):\n    print(f'out_time_us={{i * {step}}}', flush=True)\n    time.sleep(0.1)\n{'' if end else 'time.sleep(20)'}\n")
            real = subprocess.Popen
            t = time.time()
            with mock.patch.object(process.subprocess, "Popen", lambda cmd, **k: real([sys.executable, tool], **k)), mock.patch.object(process, "WINDOW", 0.8), mock.patch.object(process, "PATIENCE", 0.8):
                if stops:
                    with self.assertRaises(process.Stalled):
                        process.ffmpeg(["file:" + d + "/x"], 10, lambda p: None, 0.5)
                else:
                    process.ffmpeg(["file:" + d + "/x"], 10, lambda p: None, 0.5)
            self.assertLess(time.time() - t, 6)

    def test_variable_rate(self):
        p = self.make("c.mp4", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=6", "-f", "lavfi", "-i", "sine=d=6", "-vf", "select='not(eq(mod(n,7),3))'", "-fps_mode", "vfr", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac")
        self.assertTrue(process.cadence(p)["variable"])
        r, g = self.build(p)
        self.assertTrue(r["steady"])
        self.assertFalse(process.cadence(r["path"])["variable"])
        self.assertAlmostEqual(g["duration"], 6, delta=0.1)
        r, g = self.build(p, steady=False)
        self.assertFalse(r["converted"])

    def test_rotation(self):
        flat = self.make("d0.mp4", *self.SRC, "-c:v", "libx264", "-pix_fmt", "yuv420p")
        p = self.make("d.mp4", "-display_rotation", "90", "-i", flat, "-c", "copy")
        r, g = self.build(p)
        self.assertFalse(r["converted"])
        self.assertIn("rotation", json.dumps(g["video"]))
        r, g = self.build(p, trim=[1, 3])
        self.assertEqual((g["video"]["width"], g["video"]["height"]), (720, 1280))

    def test_trim_is_exact(self):
        p = self.make("e.mp4", "-f", "lavfi", "-i", "color=black:s=320x180:r=30:d=8", "-f", "lavfi", "-i", "sine=f=1000:r=48000:d=8", "-vf", "geq=lum='if(gte(T,4),235,16)':cb=128:cr=128", "-af", "volume='if(gte(t,4),1,0)':eval=frame", "-c:v", "libx264", "-g", "240", "-pix_fmt", "yuv420p", "-c:a", "aac")
        r, g = self.build(p, trim=[3.5, 5])
        self.assertAlmostEqual(g["duration"], 1.5, delta=0.03)
        y = subprocess.run([FULL, "-nostdin", "-v", "error", "-i", r["path"], "-vf", "scale=1:1,format=gray", "-f", "rawvideo", "-"], capture_output=True).stdout
        self.assertEqual(next(i for i, v in enumerate(y) if v > 120), 15)
        w, _ = self.build(p, mode="audio", trim=[3.5, 5])
        s = subprocess.run([FULL, "-nostdin", "-v", "error", "-i", w["path"], "-f", "s16le", "-ac", "1", "-"], capture_output=True).stdout
        n = struct.unpack(f"<{len(s) // 2}h", s)
        self.assertAlmostEqual(next(i for i, v in enumerate(n) if abs(v) > 500) / 48000, 0.5, delta=0.025)

    def test_audio_formats(self):
        p = self.make("f.webm", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=5", "-c:a", "libopus")
        for o, codec, rate in (({}, "pcm_s16le", "48000"), ({"depth": 24, "rate": 44100}, "pcm_s24le", "44100"), ({"audioFormat": "mp3"}, "mp3", "48000"), ({"audioFormat": "m4a"}, "aac", "48000"), ({"audioFormat": "original"}, "aac", "48000")):
            r, g = self.build(p, mode="audio", **o)
            self.assertEqual((g["audio"]["codec_name"], g["audio"]["sample_rate"], g["video"]), (codec, rate, None))
            self.assertAlmostEqual(g["duration"], 5, delta=0.06)

    def test_video_only_and_prores(self):
        p = self.make("g.mp4", *self.SRC, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac")
        r, g = self.build(p, sound=False)
        self.assertIsNone(g["audio"])
        r, g = self.build(p, format="prores")
        self.assertEqual((g["video"]["codec_name"], g["audio"]["codec_name"], r["ext"]), ("prores", "pcm_s16le", ".mov"))

    def test_broken_file(self):
        p = os.path.join(self.t, "h.mp4")
        open(p, "wb").write(b"nothing" * 50)
        with self.assertRaises(errors.Problem) as e:
            self.build(p)
        self.assertEqual(e.exception.code, "process")

    def test_fragment_ranges(self):
        p = self.make("i.mp4", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=20", "-c:v", "libx264", "-g", "30", "-pix_fmt", "yuv420p", "-movflags", "+dash+global_sidx+empty_moov+default_base_moof+frag_keyframe")
        data = open(p, "rb").read()
        ix = fragments.index(data)
        s = fragments.span(ix, 10.4, 12.6)
        self.assertEqual((s["time"], s["end"]), (10.0, 13.0))
        cut = os.path.join(self.t, "i-cut.mp4")
        open(cut, "wb").write(data[:ix["init"]] + data[s["from"]:s["to"]])
        r, g = self.build({"path": cut, "time": s["time"]}, trim=[10.4, 12.6])
        whole, _ = self.build(p, trim=[10.4, 12.6])
        self.assertAlmostEqual(g["duration"], 2.2, delta=0.03)
        o = subprocess.run([FULL, "-nostdin", "-v", "info", "-i", r["path"], "-i", whole["path"], "-lavfi", "ssim", "-f", "null", "-"], capture_output=True, text=True).stderr
        self.assertGreater(float(o.split("All:")[1].split()[0]), 0.98)


class Web(BaseHTTPRequestHandler):
    data, drop, hits, slow, stale = b"", 0, [], 0, False

    def log_message(self, *a):
        pass

    def do_GET(self):
        d, r = Web.data, self.headers.get("Range")
        a, b = 0, len(d) - 1
        if r:
            x, y = r[6:].split("-")
            a, b = int(x), min(int(y or b), b)
        Web.hits.append((a, b))
        if Web.stale and a and self.path.startswith("/v.mp4"):
            self.send_error(403)
            return
        self.send_response(206 if r else 200)
        self.send_header("Content-Length", str(b - a + 1))
        if r:
            self.send_header("Content-Range", f"bytes {a}-{b}/{len(d)}")
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()
        body = d[a:b + 1]
        if Web.drop:
            Web.drop -= 1
            body = body[:len(body) // 2]
        try:
            for i in range(0, len(body), 65536):
                self.wfile.write(body[i:i + 65536])
                time.sleep(Web.slow)
        except OSError:
            pass
        self.close_connection = True


class Network(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.t = tempfile.mkdtemp()
        p = os.path.join(cls.t, "s.mp4")
        subprocess.run([FULL, "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=20", "-c:v", "libx264", "-g", "30", "-pix_fmt", "yuv420p", "-movflags", "+dash+global_sidx+empty_moov+default_base_moof+frag_keyframe", p], check=True)
        Web.data = open(p, "rb").read()
        cls.web = ThreadingHTTPServer(("127.0.0.1", 0), Web)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        cls.info = {"id": "x", "formats": [fmt("v", "avc1", None, 640, 360, fps=30, filesize=len(Web.data)) | {"url": f"http://127.0.0.1:{cls.web.server_port}/v.mp4"}]}

    @classmethod
    def tearDownClass(cls):
        cls.web.shutdown()
        shutil.rmtree(cls.t)

    def get(self, trim=None):
        d = tempfile.mkdtemp(dir=self.t)
        ev = []
        Web.hits = []
        f = fetch.download(self.info, {"streams": ["v"]}, {"trim": trim}, d, os.path.join(self.t, "cache"), lambda s, p, **k: ev.append(p))
        return f[0], ev

    def test_resumes_after_drop(self):
        Web.drop = 1
        f, ev = self.get()
        self.assertEqual(open(f["path"], "rb").read(), Web.data)
        self.assertGreater(len(Web.hits), 1)
        self.assertGreater(Web.hits[-1][0], 0)

    def test_trim_downloads_only_the_range(self):
        f, ev = self.get([10.4, 12.6])
        self.assertTrue(f["partial"])
        self.assertLess(os.path.getsize(f["path"]), len(Web.data) * 0.4)
        self.assertLess(sum(min(b, len(Web.data)) - a for a, b in Web.hits), len(Web.data) * 0.6)

    def test_refused_range_leaves_no_file(self):
        d = tempfile.mkdtemp(dir=self.t)
        Web.stale = True
        self.addCleanup(setattr, Web, "stale", False)
        with self.assertRaises(errors.Problem) as e:
            fetch.download(self.info, {"streams": ["v"]}, {"trim": [10.4, 12.6]}, d, os.path.join(self.t, "cache"), lambda *a, **k: None)
        self.assertEqual(e.exception.code, "outdated")
        self.assertEqual(os.listdir(d), [])

    def test_expired_link_is_read_again(self):
        Web.stale = True
        self.addCleanup(setattr, Web, "stale", False)
        d = tempfile.mkdtemp(dir=self.t)
        old = {**self.info, "title": "Clip", "duration": 20}
        new = {**old, "formats": [dict(old["formats"][0], url=old["formats"][0]["url"].replace("/v.mp4", "/w.mp4"))]}
        saved = os.path.join(d, "info.json")
        with open(saved, "w", encoding="utf-8") as f:
            json.dump(old, f)
        link = {"key": "youtube:x", "url": "https://x/v", "source": "YouTube"}
        j = {"cache": os.path.join(self.t, "cache"), "work": os.path.join(d, "work"), "link": link, "options": {**VIDEO, "trim": [10.4, 12.6]}, "info": saved}
        with mock.patch.object(fetch, "media", return_value={"link": link, "info": new}) as again:
            got = fetch.job(j, lambda *a, **k: None, lambda: "go")
        self.assertEqual(again.call_count, 1)
        self.assertAlmostEqual(got["duration"], 2.2, delta=0.1)

    def test_broken_range_downloads_everything(self):
        real, calls = fetch.read, []

        def read(y, f, start, end):
            calls.append(start)
            if start > 1 << 17:
                raise ValueError("ranges not supported")
            return real(y, f, start, end)

        with mock.patch.object(fetch, "read", read):
            f, _ = self.get([10.4, 12.6])
        self.assertGreater(max(calls), 1 << 17)
        self.assertEqual(open(f["path"], "rb").read(), Web.data)

    def test_offline(self):
        info = {"id": "x", "formats": [dict(self.info["formats"][0], url="http://127.0.0.1:9/v.mp4")]}
        with mock.patch("time.sleep"), self.assertRaises(errors.Problem) as e:
            fetch.download(info, {"streams": ["v"]}, {"trim": None}, tempfile.mkdtemp(dir=self.t), os.path.join(self.t, "cache"), lambda *a, **k: None)
        self.assertEqual(e.exception.code, "network")


if __name__ == "__main__":
    warnings.simplefilter("ignore")
    unittest.main(verbosity=1, warnings="ignore")
