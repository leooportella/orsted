using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

static class Stage
{
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, IntPtr v, uint f);
    public static void Motion(bool on) { SystemParametersInfo(0x1043, 0, on ? new IntPtr(1) : IntPtr.Zero, 2); Thread.Sleep(300); }
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);

    public static Form Window;
    public static TextBox Box;
    public static string Out;
    static int passed, total;
    static StreamWriter log;

    public static void Log(string s) { lock (log) log.WriteLine(s); }
    public static void Check(string name, bool ok, object info = null) { total++; if (ok) passed++; Log((ok ? "ok    " : "FAIL  ") + name + (ok && info == null ? "" : "  " + (info is string || info == null ? info : new JavaScriptSerializer().Serialize(info)))); }
    public static void Keys(params byte[] k) { foreach (var x in k) keybd_event(x, 0, 0, UIntPtr.Zero); foreach (var x in k.Reverse()) keybd_event(x, 0, 2, UIntPtr.Zero); }
    public static void Type(string s) { foreach (var c in s.ToUpperInvariant()) { if (c == ':') Keys(0x10, 0xBA); else Keys((byte)c); Thread.Sleep(12); } }
    public static void Click(int x, int y, bool right = false) { SetCursorPos(x, y); Thread.Sleep(40); mouse_event(right ? 8u : 2u, 0, 0, 0, UIntPtr.Zero); mouse_event(right ? 16u : 4u, 0, 0, 0, UIntPtr.Zero); }
    public static bool Until(Func<bool> f, int ms = 4000) { var t = Stopwatch.StartNew(); while (t.ElapsedMilliseconds < ms) { if (f()) return true; Thread.Sleep(15); } return f(); }
    public static void Front() { Window.Invoke(new Action(() => { SetForegroundWindow(Window.Handle); Window.Activate(); Box.Focus(); })); Thread.Sleep(120); }
    public static bool IsFront() { return (bool)Window.Invoke(new Func<bool>(() => GetForegroundWindow() == Window.Handle)); }
    public static bool Typing() { return (bool)Window.Invoke(new Func<bool>(() => Box.Focused && Form.ActiveForm == Window)); }
    public static void Shot(string name) { var b = SystemInformation.VirtualScreen; using (var m = new Bitmap(b.Width, b.Height)) using (var g = Graphics.FromImage(m)) { g.CopyFromScreen(b.Left, b.Top, 0, 0, m.Size); m.Save(Path.Combine(Out, name + ".png"), ImageFormat.Png); } }
    public static double At(IEnumerable<double> l, double q) { var s = l.OrderBy(x => x).ToList(); return s.Count == 0 ? -1 : s[Math.Min(s.Count - 1, (int)(s.Count * q))]; }
    public static string Spread(IEnumerable<double> l) { var s = l.ToList(); return string.Format(System.Globalization.CultureInfo.InvariantCulture, "n {0}, median {1:0.0} ms, p95 {2:0.0} ms, worst {3:0.0} ms", s.Count, At(s, 0.5), At(s, 0.95), At(s, 1)); }

    [STAThread]
    static int Main(string[] a)
    {
        if (a[0] == "foreign") { MenuTest.Foreign(a[1]); return 0; }
        Out = a[1];
        Directory.CreateDirectory(Out);
        log = new StreamWriter(Path.Combine(Out, "result.txt"), false, new UTF8Encoding(false)) { AutoFlush = true };
        AppDomain.CurrentDomain.UnhandledException += (s, e) => { Log("CRASH " + e.ExceptionObject); };
        Window = new Form { Text = "Adobe Premiere Pro test host", Width = 940, Height = 660, StartPosition = FormStartPosition.CenterScreen, BackColor = Color.FromArgb(58, 62, 68) };
        Box = new TextBox { Dock = DockStyle.Bottom };
        Window.Controls.Add(Box);
        Window.Shown += (s, e) => new Thread(() =>
        {
            try { Motion(true); Front(); if (a[0] == "search") SearchTest.Run(a[2]); else if (a[0] == "start") StartTest.Run(a[2], int.Parse(a[3])); else if (a[0] == "downloader") DownloaderTest.Run(a[2], a[3]); else if (a[0] == "launcher") LauncherTest.Run(a[2]); else if (a[0] == "menu-search") MenuTest.Search(a[2]); else if (a[0] == "menu-downloader") MenuTest.Downloader(a[2], a[3]); else if (a[0] == "panels") PanelTest.Run(a[2], a[3], a[4], a[5]); else if (a[0] == "keys") KeyTest.Run(a[2], a[3], a[4]); else if (a[0] == "idle") Thread.Sleep(600000); } catch (Exception x) { Check("finished without an exception", false, x.ToString()); try { Shot("exception"); } catch (Exception) { } }
            Log(passed + "/" + total);
            Window.BeginInvoke(new Action(Window.Close));
        }) { IsBackground = true }.Start();
        Application.Run(Window);
        return passed == total && total > 0 ? 0 : 1;
    }
}

sealed class Helper
{
    public readonly Process P;
    public readonly ConcurrentQueue<Dictionary<string, object>> All = new ConcurrentQueue<Dictionary<string, object>>();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    public Action<Dictionary<string, object>> Take = m => { };

    public Helper(string exe, params string[] args)
    {
        P = new Process { StartInfo = new ProcessStartInfo(exe, string.Join(" ", args.Select(a => "\"" + a.TrimEnd('\\') + "\""))) { UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true, StandardOutputEncoding = new UTF8Encoding(false), CreateNoWindow = true } };
        P.OutputDataReceived += (s, e) => { if (e.Data == null) return; Dictionary<string, object> m; try { m = json.Deserialize<Dictionary<string, object>>(e.Data); } catch (Exception) { return; } All.Enqueue(m); Take(m); };
        P.Start();
        P.BeginOutputReadLine();
    }

    public void Send(object m) { var b = new UTF8Encoding(false).GetBytes(json.Serialize(m) + "\n"); lock (this) { P.StandardInput.BaseStream.Write(b, 0, b.Length); P.StandardInput.BaseStream.Flush(); } }
    public int Count(string t) { return All.Count(m => (string)m["t"] == t); }
    public Dictionary<string, object> Last(string t) { return All.LastOrDefault(m => (string)m["t"] == t); }
    public Dictionary<string, object> Stats(string name = "") { var n = Count("stats"); Send(new { t = "stats", name }); Stage.Until(() => Count("stats") > n); return Last("stats"); }
    public static List<double> Numbers(object l) { return ((System.Collections.IEnumerable)l).Cast<object>().Select(Convert.ToDouble).ToList(); }
}

static class StartTest
{
    public static void Run(string exe, int times)
    {
        var dir = Path.Combine(Path.GetTempPath(), "orsted-start-" + Process.GetCurrentProcess().Id);
        Directory.CreateDirectory(dir);
        var file = Path.Combine(dir, "items.json");
        File.WriteAllText(file, "[{\"id\":\"video:blur\",\"name\":\"Gaussian Blur\",\"category\":\"video\"}]");
        var took = new List<double>();
        int stuck = 0, stayed = 0;
        for (var i = 0; i < times; i++)
        {
            var t = Stopwatch.StartNew();
            var h = new Helper(exe, file, Application.ExecutablePath);
            if (Stage.Until(() => h.Count("ready") > 0 || h.P.HasExited, 12000) && !h.P.HasExited) { took.Add(t.Elapsed.TotalMilliseconds); if (i == 0) Stage.Log("boot  " + (int)t.Elapsed.TotalMilliseconds + " " + new JavaScriptSerializer().Serialize(h.Last("ready"))); }
            else { stuck++; Stage.Log("STUCK at start " + i + ", exited " + h.P.HasExited); if (!h.P.HasExited && stuck < 3) Dump(h.P.Id, i); }
            try { h.P.StandardInput.Close(); } catch (Exception) { }
            if (!h.P.WaitForExit(6000)) { stayed++; Stage.Log("STAYED after start " + i); if (stayed < 3 && stuck == 0) Dump(h.P.Id, i); h.P.Kill(); }
        }
        Stage.Check(times + " starts answer", stuck == 0, stuck + " stuck");
        Stage.Check("and leave when the host closes", stayed == 0, stayed + " stayed");
        Stage.Log("time  start: " + Stage.Spread(took));
    }

    static void Dump(int id, int n)
    {
        var cdb = @"C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe";
        if (!File.Exists(cdb)) { Stage.Log("no debugger"); return; }
        var p = Process.Start(new ProcessStartInfo(cdb, "-pv -p " + id + " -c \".symfix; .reload; .loadby sos clr; ~*kn 40; ~*e !clrstack; qd\"") { UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true });
        var s = p.StandardOutput.ReadToEndAsync();
        if (!p.WaitForExit(120000)) p.Kill();
        File.WriteAllText(Path.Combine(Stage.Out, "stack-" + n + ".txt"), s.Result);
    }
}

static class SearchTest
{
    const byte Ctrl = 0x11, Alt = 0x12, Shift = 0x10, Space = 0x20, Enter = 13, Esc = 27, Down = 40;
    static void Open() { Stage.Keys(Ctrl, Alt, Space); }

    static bool Gear(int id)
    {
        AutomationElement e = null;
        Stage.Until(() => { foreach (AutomationElement w in AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, id))) { e = w.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.NameProperty, "Settings (Ctrl+,)")); if (e != null) return true; } return false; }, 3000);
        object p;
        if (e == null || !e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) return false;
        ((InvokePattern)p).Invoke();
        return true;
    }

    public static void Run(string exe)
    {
        var dir = Path.Combine(Path.GetTempPath(), "Orsted é 日本 " + Process.GetCurrentProcess().Id);
        Directory.CreateDirectory(dir);
        var file = Path.Combine(dir, "items.json");
        var items = new List<object> {
            new { id = "video:blur", name = "Gaussian Blur", category = "video", aliases = new[] { "Desfoque" } }, new { id = "video:glow", name = "Glow", category = "video" }, new { id = "transition:glow", name = "Glow", category = "transition", media = "video" },
            new { id = "preset:Moves/Zoom In", name = "Zoom In", category = "preset", path = new[] { "Moves" } }, new { id = "preset:Slow/Zoom In", name = "Zoom In", category = "preset", path = new[] { "Slow" } }, new { id = "preset:Shake", name = "Shake Title", category = "preset", path = new[] { "Titles" }, blocked = "masks" },
            new { id = "command:settings", name = "Quick Search Settings", category = "command" }, new { id = "command:undo", name = "Undo Last Quick Search Apply", category = "command" } };
        for (var i = 0; i < 2500; i++) items.Add(new { id = "preset:Pack/" + i, name = "Pack preset " + (char)(65 + i % 26) + " " + i, category = "preset", path = new[] { "Pack", "Folder " + i % 40 } });
        File.WriteAllText(file, new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(items), new UTF8Encoding(false));

        var cold = Stopwatch.StartNew();
        var h = new Helper(exe, file, Application.ExecutablePath);
        h.P.EnableRaisingEvents = true;
        h.P.Exited += (x, e) => { var f = Path.Combine(dir, "crash.log"); if (File.Exists(f)) Stage.Log("CRASH LOG\n" + File.ReadAllText(f)); };
        Stage.Check("starts and answers", Stage.Until(() => h.Count("ready") > 0, 15000));
        Stage.Log("time  cold start " + cold.ElapsedMilliseconds + " ms");
        var settings = new Dictionary<string, object> { { "shortcut", new { code = 32, mods = 3, label = "Ctrl+Alt+Space" } }, { "repeatLast", new { code = 32, mods = 7, label = "Ctrl+Alt+Shift+Space" } }, { "animations", true }, { "autoClose", true }, { "rows", 5 }, { "adaptive", true }, { "position", "center" }, { "files", new string[0] } };
        Action config = () => h.Send(new { t = "config", settings, usage = new { recent = new[] { "video:glow", "preset:Moves/Zoom In" }, favorites = new[] { "video:blur" }, count = new Dictionary<string, double> { { "video:glow", 2.5 } } }, aliases = new[] { new { alias = "zi", id = "preset:Slow/Zoom In", name = "Zoom In", missing = false } }, index = new { effects = 2, presets = 2503, transitions = 1, busy = false }, version = "test" });
        config();
        Thread.Sleep(900);
        var s = h.Stats();
        Stage.Check("does not take the focus when it starts", Stage.IsFront() && Stage.Typing() && !(bool)s["visible"]);
        Stage.Check("sees Premiere in front, shortcuts free", (bool)s["front"] && ((System.Collections.ICollection)s["busy"]).Count == 0, s["busy"]);
        Stage.Check("reads the index from a Unicode path", (int)s["items"] == items.Count, s["items"]);

        Open();
        Stage.Until(() => (bool)h.Stats()["typing"]);
        s = h.Stats();
        Stage.Check("opens with the shortcut, ready to type", (bool)s["visible"] && (bool)s["typing"]);
        Stage.Type("gaus");
        Stage.Check("the first letters appear at once", Stage.Until(() => (string)h.Stats()["query"] == "gaus", 400), h.Stats()["query"]);
        s = h.Stats();
        var rows = ((System.Collections.IEnumerable)s["rows"]).Cast<System.Collections.IEnumerable>().Select(r => r.Cast<string>().ToArray()).ToList();
        Stage.Check("typed letters arrive and search", (string)s["query"] == "gaus" && rows.Count > 0 && rows[0][0] == "video:blur", s["query"]);
        Stage.Shot("search-results");
        Stage.Keys(Enter);
        Stage.Check("Enter applies the first result", Stage.Until(() => h.Count("run") == 1) && (string)h.Last("run")["id"] == "video:blur" && !(bool)h.Last("run")["start"]);
        Stage.Check("the window goes away and Premiere has the keyboard", Stage.Until(() => Stage.IsFront() && Stage.Typing()) && !(bool)h.Stats()["visible"]);
        Stage.Window.Invoke(new Action(() => Stage.Box.Clear()));
        Stage.Type("abc");
        Thread.Sleep(100);
        Stage.Check("keys typed right after go to Premiere", (string)Stage.Window.Invoke(new Func<string>(() => Stage.Box.Text.ToLower())) == "abc");

        Open(); Thread.Sleep(200); Stage.Type("t:glow"); Thread.Sleep(80); Stage.Keys(Shift, Enter);
        Stage.Check("Shift+Enter applies a transition at the start", Stage.Until(() => h.Count("run") == 2) && (string)h.Last("run")["id"] == "transition:glow" && (bool)h.Last("run")["start"]);
        Thread.Sleep(200); Open(); Thread.Sleep(200); Stage.Type("zi"); Thread.Sleep(80); Stage.Keys(Enter);
        Stage.Check("an alias wins", Stage.Until(() => h.Count("run") == 3) && (string)h.Last("run")["id"] == "preset:Slow/Zoom In");
        Thread.Sleep(200); Open(); Thread.Sleep(200); Stage.Keys(Down); Thread.Sleep(80);
        s = h.Stats();
        Stage.Check("Down on an empty field lists recent items", ((System.Collections.ICollection)s["rows"]).Count == 3, s["rows"]);
        Stage.Keys(Ctrl, (byte)'F');
        Stage.Check("Ctrl+F marks a favorite", Stage.Until(() => h.Count("favorite") == 1));
        Stage.Keys(Ctrl, (byte)'K'); Thread.Sleep(300); Stage.Shot("search-actions");
        Stage.Check("the actions menu keeps the window open", (bool)h.Stats()["visible"]);
        Stage.Keys(Esc); Thread.Sleep(150);
        Stage.Check("Escape closes only the menu", (bool)h.Stats()["visible"] && (bool)h.Stats()["typing"]);
        Stage.Keys(Esc);
        Stage.Check("Escape closes the window and returns", Stage.Until(() => Stage.IsFront()) && !(bool)h.Stats()["visible"]);
        Stage.Keys(Ctrl, Alt, Shift, Space);
        Stage.Check("Repeat Last works without the window", Stage.Until(() => h.Count("repeat") == 1) && !(bool)h.Stats()["visible"]);
        h.Send(new { t = "undo", label = "Glow" }); Thread.Sleep(60); Open(); Thread.Sleep(200); Stage.Keys(Ctrl, (byte)'Z');
        Stage.Check("Ctrl+Z on an empty field undoes", Stage.Until(() => (string)h.Last("run")["id"] == "command:undo"));
        Thread.Sleep(200); Open(); Thread.Sleep(200); Open(); Thread.Sleep(200);
        Stage.Check("the shortcut also closes it", !(bool)h.Stats()["visible"] && Stage.IsFront());

        var ignored = 0;
        for (var i = 0; i < 20; i++) { Open(); Stage.Until(() => !Stage.IsFront(), 1000); Thread.Sleep(40); Stage.Keys(Esc); if (!Stage.Until(Stage.IsFront, 1000)) { ignored++; Stage.Keys(Esc); Stage.Until(Stage.IsFront, 1000); } Thread.Sleep(150); }
        Stage.Check("Escape works every time without typing first", ignored == 0, "ignored " + ignored + " of 20");

        h.Send(new { t = "result", ok = false, text = "Select a clip in the timeline first." }); Thread.Sleep(350); Stage.Shot("search-toast");
        Stage.Check("a message does not take the focus", Stage.IsFront() && Stage.Typing() && ((string)h.Stats()["toast"]).StartsWith("Select a clip"));

        var note = Process.Start("notepad.exe");
        Stage.Until(() => { note.Refresh(); return note.MainWindowHandle != IntPtr.Zero; }, 8000);
        Stage.SetForegroundWindow(note.MainWindowHandle);
        Thread.Sleep(400);
        if (Stage.IsFront()) { Stage.Click(5, 5); Thread.Sleep(300); }
        s = h.Stats();
        Open(); Thread.Sleep(300);
        Stage.Check("the shortcut is off outside Premiere", !Stage.IsFront() && !(bool)s["front"] && !(bool)h.Stats()["visible"]);
        try { note.Kill(); } catch (Exception) { }
        Thread.Sleep(300); Stage.Front(); Thread.Sleep(200);
        Open(); Thread.Sleep(250);
        Stage.Check("and on again when Premiere returns", (bool)h.Stats()["visible"]);
        Stage.Keys(Esc); Thread.Sleep(200);

        h.Send(new { t = "settings", name = "general" }); Thread.Sleep(700); Stage.Shot("search-settings");
        Stage.Check("Settings opens", (bool)h.Stats()["settings"]);
        h.Send(new { t = "settings", name = "aliases" }); Thread.Sleep(300); Stage.Shot("search-aliases");
        h.Send(new { t = "settings", name = "about" }); Thread.Sleep(300); Stage.Shot("search-about");
        Stage.Keys(Esc);
        Stage.Check("Settings closes and Premiere is in front", Stage.Until(() => !(bool)h.Stats()["settings"] && Stage.IsFront()));
        Open(); Stage.Until(() => (bool)h.Stats()["typing"]); Thread.Sleep(400); Stage.Shot("search-gear");
        Stage.Check("the gear next to the field opens Settings", Gear(h.P.Id) && Stage.Until(() => (bool)h.Stats()["settings"], 3000) && !(bool)h.Stats()["visible"]);
        Thread.Sleep(300); Stage.Keys(Esc);
        Stage.Check("and Escape returns to Premiere", Stage.Until(() => !(bool)h.Stats()["settings"] && Stage.IsFront()));

        foreach (var motion in new[] { true, false })
        {
            settings["animations"] = motion; config(); Thread.Sleep(100); h.Stats("clear");
            var lost = 0;
            for (var i = 0; i < 100; i++) { Open(); if (!Stage.Until(() => !Stage.IsFront(), 1000)) lost++; Stage.Type("zoo"); Stage.Keys(Esc); if (!Stage.Until(Stage.IsFront, 1000)) lost++; Thread.Sleep(motion ? 110 : 30); }
            s = h.Stats();
            var key = Helper.Numbers(s["key"]);
            Stage.Check("100 openings, animations " + (motion ? "on" : "off") + ", none lost", lost == 0 && key.Count == 100, "lost " + lost + ", opened " + key.Count);
            Stage.Log("time  shortcut to typing: " + Stage.Spread(key));
            Stage.Log("time  shortcut to first frame: " + Stage.Spread(Helper.Numbers(s["frame"])));
            Stage.Log("time  search per key: " + Stage.Spread(Helper.Numbers(s["search"])));
        }
        var m0 = Convert.ToInt64(h.Stats()["memory"]);
        for (var i = 0; i < 200; i++) { Open(); Thread.Sleep(20); Stage.Keys(Esc); Thread.Sleep(20); }
        Stage.Until(Stage.IsFront);
        Thread.Sleep(500);
        var m1 = Convert.ToInt64(h.Stats()["memory"]);
        Stage.Check("memory stays level after 200 more openings", m1 - m0 < 40, m0 + " MB to " + m1 + " MB");
        h.P.Refresh();
        var c0 = h.P.TotalProcessorTime; Thread.Sleep(6000); h.P.Refresh();
        var used = (h.P.TotalProcessorTime - c0).TotalMilliseconds / 60;
        Stage.Check("idle processor use is close to zero", used < 1, used.ToString("0.00") + "%");
        h.P.StandardInput.Close();
        Stage.Check("leaves when Premiere closes", h.P.WaitForExit(5000));
        try { Directory.Delete(dir, true); } catch (Exception) { }
    }
}
