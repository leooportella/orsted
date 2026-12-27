using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

static class DownloaderTest
{
    const byte Ctrl = 0x11, Alt = 0x12, Shift = 0x10, Esc = 27, Enter = 13;
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
    static Helper h;
    static string support;
    static readonly List<string> imports = new List<string>();

    static void Open() { Stage.Keys(Alt, Shift, (byte)'D'); }
    static void Copy(string s) { Stage.Window.Invoke(new Action(() => { if (s == null) Clipboard.Clear(); else Clipboard.SetDataObject(s, true, 10, 50); })); }
    static List<Dictionary<string, object>> List(string k) { return ((IEnumerable)h.Stats()[k]).Cast<Dictionary<string, object>>().ToList(); }
    static string Notices() { return string.Join(" / ", ((IEnumerable)h.Stats()["notices"]).Cast<string>()); }
    static List<Process> Engines() { return Process.GetProcesses().Where(p => { try { return p.MainModule.FileName.StartsWith(support, StringComparison.OrdinalIgnoreCase); } catch (Exception) { return false; } }).ToList(); }

    static bool Press(string name)
    {
        AutomationElement e = null;
        Stage.Until(() => { foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, h.P.Id))) { e = w.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, name)); if (e != null) return true; } return false; }, 3000);
        if (e == null) return false;
        object p;
        if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) ((InvokePattern)p).Invoke(); else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) ((TogglePattern)p).Toggle(); else if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) ((SelectionItemPattern)p).Select(); else return false;
        Thread.Sleep(150);
        return true;
    }

    static void Answer(Dictionary<string, object> m, string project)
    {
        if ((string)m["t"] != "call") return;
        var arg = (Dictionary<string, object>)m["arg"];
        object r = null;
        switch ((string)m["name"])
        {
            case "state": r = new { open = true, path = project, name = "Edit" }; break;
            case "bring": lock (imports) imports.Add((string)arg["path"]); r = new { bin = "Orsted Downloads", already = false }; break;
            case "taken": r = new { by = (string)null }; break;
        }
        h.Send(new { t = "answer", id = m["id"], result = r });
    }

    static Dictionary<string, object> Wait(string state, int count, int ms) { Dictionary<string, object> j = null; Stage.Until(() => { var l = List("jobs").Where(x => (string)x["state"] == state).ToList(); if (l.Count >= count) j = l.Last(); return j != null || List("jobs").Any(x => (string)x["state"] == "failed"); }, ms); return j; }

    public static void Run(string exe, string folder)
    {
        support = folder;
        var dir = Path.Combine(Path.GetTempPath(), "Projeto é 日本 " + Process.GetCurrentProcess().Id);
        Directory.CreateDirectory(dir);
        var project = Path.Combine(dir, "Edição.prproj");
        File.WriteAllText(project, "");
        foreach (var f in new[] { "settings.json", "history.json" }) File.Delete(Path.Combine(support, f));
        const string tiktok = "https://www.tiktok.com/@nasa/video/7719178386123312398", reel = "https://www.instagram.com/reel/DSXyuh8AYKa/";

        Copy(null);
        h = new Helper(exe, support, Application.ExecutablePath);
        h.Take = m => Answer(m, project);
        h.P.EnableRaisingEvents = true;
        h.P.Exited += (x, e) => { var f = Path.Combine(support, "crash.log"); if (File.Exists(f)) Stage.Log("CRASH LOG\n" + File.ReadAllText(f)); };
        Stage.Check("starts and answers", Stage.Until(() => h.Count("ready") > 0, 20000));
        Thread.Sleep(900);
        var s = h.Stats();
        Stage.Check("does not take the focus when it starts", Stage.IsFront() && !(bool)s["visible"]);
        Stage.Check("shortcuts are free and the engine is not running yet", (bool)s["front"] && ((ICollection)s["busy"]).Count == 0 && !(bool)s["engine"], s["busy"]);

        Open();
        Stage.Check("Alt+Shift+D opens it", Stage.Until(() => (bool)h.Stats()["visible"] && (bool)h.Stats()["active"]));
        Thread.Sleep(500);
        Stage.Shot("downloader-empty");
        Stage.Type("hello");
        Stage.Check("letters go to the link field", Stage.Until(() => (string)h.Stats()["text"] == "hello", 1000), h.Stats()["text"]);
        Stage.Keys(Esc);
        Stage.Check("Escape returns to Premiere", Stage.Until(Stage.IsFront) && Stage.Typing() && !(bool)h.Stats()["visible"]);

        Copy(tiktok);
        Open();
        var ready = Stage.Until(() => List("media").Any(m => (string)m["state"] != "reading"), 60000);
        Thread.Sleep(600);
        s = h.Stats();
        Stage.Check("a copied link is found and read", ready && (string)List("media")[0]["state"] == "ready", List("media").FirstOrDefault());
        Stage.Check("and planned", Stage.Until(() => (string)h.Stats()["plan"] != "", 5000) && (bool)h.Stats()["can"], h.Stats()["plan"]);
        Stage.Shot("downloader-ready");
        Stage.Check("Trim opens from its button", Press("Trim"));
        Thread.Sleep(300);
        Stage.Shot("downloader-trim");
        Press("Trim");
        Stage.Check("Audio opens from its button", Press("Audio") && (string)h.Stats()["mode"] == "audio");
        Press("Video");
        Thread.Sleep(300);
        Stage.Keys(Enter);
        Stage.Until(() => List("jobs").Count > 0, 5000);
        Thread.Sleep(400);
        Stage.Shot("downloader-working");
        var j = Wait("saved", 1, 180000);
        Stage.Check("Enter downloads the video", j != null, List("jobs"));
        if (j != null)
        {
            var path = (string)j["path"];
            Stage.Check("next to the project, in a Unicode path", path.StartsWith(Path.Combine(dir, "Orsted Media", "Video")) && new FileInfo(path).Length > 10000, path);
            Stage.Check("imported into Premiere by the host", Stage.Until(() => { lock (imports) return imports.Contains(path); }, 8000) && Stage.Until(() => List("jobs").Any(x => ((IEnumerable)x["import"]).Cast<string>().FirstOrDefault() == "imported"), 5000), "answered by the test host, not Premiere");
        }
        Thread.Sleep(300);
        Stage.Shot("downloader-saved");
        Stage.Keys(Ctrl, (byte)'H');
        Thread.Sleep(400);
        Stage.Check("history opens", (string)h.Stats()["page"] == "history" && (int)h.Stats()["history"] == 1);
        Stage.Shot("downloader-history");
        Stage.Keys(Esc); Thread.Sleep(150);
        Stage.Check("Escape goes back first", (string)h.Stats()["page"] == "main" && (bool)h.Stats()["visible"]);
        Stage.Keys(Esc); Stage.Until(Stage.IsFront);

        lock (imports) imports.Clear();
        Copy(reel);
        Stage.Keys(Alt, Shift, (byte)'A');
        Stage.Check("quick audio downloads without the window", Stage.Until(() => { lock (imports) return imports.Count == 1; }, 120000) && !(bool)h.Stats()["visible"] && Stage.IsFront(), Notices());
        Stage.Check("as a WAV file", imports.Count == 1 && imports[0].EndsWith(".wav") && new FileInfo(imports[0]).Length > 10000, imports.FirstOrDefault());
        Thread.Sleep(200);
        Stage.Shot("downloader-notice");
        Stage.Keys(Alt, Shift, (byte)'A');
        Stage.Check("asked again, it uses the same file", Stage.Until(() => { lock (imports) return imports.Count == 2; }, 60000) && imports[0] == imports[1], imports);
        Copy("not a link");
        Stage.Keys(Alt, Shift, (byte)'V');
        Stage.Check("without a link it says so", Stage.Until(() => Notices().Contains("No link to download"), 5000));

        Copy(tiktok);
        h.Send(new { t = "set", patch = new Dictionary<string, object> { { "reuse", false }, { "last", new { mode = "video", format = "prores", quality = 0, sound = true, audioFormat = "wav" } } } });
        Stage.Keys(Alt, Shift, (byte)'V');
        Stage.Until(() => List("jobs").Any(x => (string)x["state"] == "downloading" || (string)x["state"] == "processing"), 60000);
        Open(); Thread.Sleep(400);
        Stage.Check("Cancel stops a download", Press("Cancel") && Stage.Until(() => List("jobs").Any(x => (string)x["state"] == "canceled"), 8000), List("jobs").LastOrDefault());
        Thread.Sleep(1500);
        var left = Engines().Select(p => p.ProcessName).ToList();
        Stage.Check("no media process stays behind", !left.Contains("ffmpeg"), left);
        Stage.Check("and no partial file", !Directory.GetFiles(dir, "*", SearchOption.AllDirectories).Any(f => f.EndsWith(".part") || new FileInfo(f).Length == 0 && !f.EndsWith(".prproj")));
        Stage.Keys(Esc);
        var left1 = Stage.Until(Stage.IsFront);
        Stage.Check("Escape after a cancel", left1);

        Copy(null);
        foreach (var tab in new[] { "general", "video", "audio", "storage", "premiere", "advanced", "about" })
        {
            h.Send(new { t = "settings", tab });
            Thread.Sleep(tab == "advanced" ? 5000 : 400);
            Stage.Shot("downloader-settings-" + tab);
        }
        Stage.Check("Settings opens", (bool)h.Stats()["settings"]);
        Stage.Keys(Esc);
        var closed = Stage.Until(() => !(bool)h.Stats()["settings"] && Stage.IsFront());
        if (!closed) { Stage.Shot("downloader-settings-stuck"); uint pid; GetWindowThreadProcessId(Stage.GetForegroundWindow(), out pid); var title = new System.Text.StringBuilder(200); GetWindowText(Stage.GetForegroundWindow(), title, 200); Stage.Log("front   " + title + " / " + Process.GetProcessById((int)pid).ProcessName + ", settings " + h.Stats()["settings"]); }
        Stage.Check("and returns to Premiere", closed);

        var before = ((ICollection)h.Stats()["samples"]).Count;
        var lost = 0;
        for (var i = 0; i < 120; i++) { Open(); if (!Stage.Until(() => !Stage.IsFront(), 1500)) lost++; Thread.Sleep(60); Stage.Keys(Esc); if (!Stage.Until(Stage.IsFront, 1500)) lost++; Thread.Sleep(40); }
        s = h.Stats();
        var times = Helper.Numbers(s["samples"]).Skip(before).ToList();
        Stage.Check("120 openings, none lost", lost == 0 && times.Count == 120, "lost " + lost + ", opened " + times.Count);
        Stage.Log("time  shortcut to first frame: " + Stage.Spread(times));
        Stage.Log("size  window helper: " + s["memory"] + " MB");
        h.P.Refresh();
        var c0 = h.P.TotalProcessorTime; Thread.Sleep(6000); h.P.Refresh();
        var used = (h.P.TotalProcessorTime - c0).TotalMilliseconds / 60;
        Stage.Check("idle processor use is close to zero", used < 1, used.ToString("0.00") + "%");

        Copy(tiktok);
        Stage.Keys(Alt, Shift, (byte)'V');
        Stage.Until(() => List("jobs").Any(x => (string)x["state"] == "downloading" || (string)x["state"] == "processing"), 60000);
        h.P.Kill();
        Stage.Check("nothing survives a killed window", Stage.Until(() => Engines().Count == 0, 12000), Engines().Select(p => p.ProcessName).ToList());

        h = new Helper(exe, support, Application.ExecutablePath);
        h.Take = m => Answer(m, project);
        Stage.Check("starts again", Stage.Until(() => h.Count("ready") > 0, 20000));
        Stage.Front(); Open(); Thread.Sleep(1500);
        h.P.StandardInput.Close();
        Stage.Check("leaves when Premiere closes, with its engine", h.P.WaitForExit(8000) && Stage.Until(() => Engines().Count == 0, 5000));
        try { Directory.Delete(dir, true); } catch (Exception) { }
    }
}
