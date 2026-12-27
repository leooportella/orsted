using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Threading;

namespace Orsted
{
    static class Balloon
    {
        public static void Show(string head, string body)
        {
            try
            {
                var i = new System.Windows.Forms.NotifyIcon { Icon = System.Drawing.Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location), Text = "Orsted Downloader", Visible = true };
                Action end = () => { i.Visible = false; i.Dispose(); };
                var t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(12) };
                t.Tick += (s, e) => { t.Stop(); end(); };
                i.ShowBalloonTip(8000, head, string.IsNullOrEmpty(body) ? " " : body, System.Windows.Forms.ToolTipIcon.None);
                t.Start();
            }
            catch (Exception) { }
        }
    }

    sealed class Controller
    {
        const int OpenKey = 11, VideoKey = 12, AudioKey = 13;
        readonly Store store;
        readonly Engine engine;
        readonly Host host = new Host();
        readonly Model model;
        readonly Panel panel;
        readonly Toast toast = new Toast();
        readonly Hotkeys keys;
        readonly SettingsWindow settings;
        readonly string notices, version;
        readonly Dictionary<string, string> problems = new Dictionary<string, string>();
        readonly HashSet<int> warned = new HashSet<int>();
        Dictionary<string, object> facts;
        string recording, engineNote = "", lastBusy = "";
        bool resume, working, ending;
        uint seen;

        public Controller(string folder, string image)
        {
            notices = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "THIRD-PARTY-NOTICES.md"));
            var v = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>();
            version = v == null ? "" : v.InformationalVersion.Split('+')[0];
            Log.Open(Path.GetFullPath(folder), version);
            store = new Store(folder);
            engine = new Engine(folder);
            model = new Model(engine, host, store);
            panel = new Panel(model);
            settings = new SettingsWindow("Downloader Settings", 560, new[] { Of("general", "General"), Of("video", "Video"), Of("audio", "Audio"), Of("storage", "Storage"), Of("premiere", "Premiere"), Of("advanced", "Advanced"), Of("about", "About") }, Fill);
            keys = new Hotkeys(image);
            Wire();
            Apply();
            panel.Warm();
            host.Listen();
            host.Send(Json.Of("t", "ready", "boot", Boot.Marks));
            Log.Write("ready");
        }

        static KeyValuePair<T, string> Of<T>(T k, string v) { return new KeyValuePair<T, string>(k, v); }

        void Wire()
        {
            keys.Pressed = (k, t) => { panel.Near = keys.Window; if (settings.IsVisible) { settings.Close(); if (!panel.Visible) keys.Return(); } if (k == OpenKey) { if (panel.Visible) panel.Hide(); else Open(t); } else model.Quick(k == VideoKey ? "video" : "audio", Clip.Read()); };
            keys.Moved = front => { if (front) { if (resume) { resume = false; Open(Native.Clock); } } else if (panel.Visible) { resume = true; panel.Hide(false); } };
            keys.Changed = () => Dispatcher.CurrentDispatcher.BeginInvoke(new Action(Conflicts));
            panel.Release = keys.Return;
            panel.OpenSettings = t => settings.Open(t);
            panel.Moved = s => { if (store.Value.remember) store.Change(p => p.spot = s); };
            settings.Back = () => { if (!panel.Visible) keys.Return(); };
            settings.Ended = () => { problems.Clear(); engineNote = ""; if (recording != null) { recording = null; keys.Paused = false; } };
            model.Notify = Tell;
            model.Reopen = s => { Open(Native.Clock, false); model.Accept(s); };
            model.Idle = Leave;
            host.Message = Receive;
            host.Closed = () => { Log.Write("host.closed", "working", model.Active); keys.Paused = true; panel.Hide(false); settings.Hide(); Leave(); };
        }

        void Leave()
        {
            if (host.Open || model.Active || ending) return;
            ending = true;
            engine.Stop();
            var t = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(500) };
            t.Tick += (s, e) => { t.Stop(); Log.Close(); Application.Current.Shutdown(); };
            t.Start();
        }

        void Apply()
        {
            var p = store.Value;
            engine.Limit = p.limit;
            if (model.Media.Count == 0 && !model.Choice.Same(p.last)) model.Choice = p.last.Copy();
            model.Changed();
            keys.Set(new Dictionary<int, Shortcut> { { OpenKey, p.openKey }, { VideoKey, p.videoKey }, { AudioKey, p.audioKey } });
        }

        void Set(Action<Preferences> f) { store.Change(f); Apply(); settings.Dispatcher.BeginInvoke(new Action(settings.Render)); }

        void Conflicts()
        {
            var p = store.Value;
            var busy = string.Join(",", keys.Busy.OrderBy(k => k));
            if (busy != lastBusy) { lastBusy = busy; if (settings.IsVisible && recording == null) settings.Render(); }
            foreach (var x in new[] { Tuple.Create(OpenKey, "open", p.openKey), Tuple.Create(VideoKey, "video", p.videoKey), Tuple.Create(AudioKey, "audio", p.audioKey) })
            {
                if (!x.Item3.On || !keys.Busy.Contains(x.Item1)) continue;
                if (keys.Front && warned.Add(x.Item1)) Tell("warn", x.Item3.label + " is taken", "Choose another shortcut in Downloader Settings.", true);
            }
        }

        void Open(double time, bool clip = true)
        {
            toast.Hide();
            panel.Near = keys.Window;
            panel.Show(time);
            engine.Tell("prepare");
            model.Reload();
            var b = Clip.GetClipboardSequenceNumber();
            if (model.Media.Count == 0) model.Clear();
            if (!clip || !store.Value.clipboard || b == seen || model.Media.Count > 1 || model.Trimming) return;
            seen = b;
            Detect(Clip.Peek());
        }

        async void Detect(string s)
        {
            if (string.IsNullOrEmpty(s)) return;
            try
            {
                var p = await engine.Read<Parsed>("parse", "text", s);
                if (p.items.Count > 0 && model.Media.Count < 2 && !p.items.Select(i => i.key).SequenceEqual(model.Media.Select(m => m.id))) model.Accept(s);
            }
            catch (Problem) { }
        }

        void Tell(string kind, string head, string body, bool always)
        {
            var p = store.Value;
            if (p.notices == "off" || (p.notices == "results" && kind == "down") || (panel.Visible && !always)) return;
            if (p.system && !keys.Front && !panel.Visible && kind != "down") { toast.Log.Add(head + " | " + body); Balloon.Show(head, body); return; }
            toast.Show(kind, head, body, keys.Window, true, p.animations && !Look.Reduced);
        }

        void Receive(Dictionary<string, object> m)
        {
            switch (m.Text("t"))
            {
                case "open": Open(Native.Clock); break;
                case "close": panel.Hide(); break;
                case "settings": settings.Open(m.Text("tab") ?? "general"); break;
                case "set": store.Patch(m.Child("patch") ?? Json.Of()); Apply(); if (settings.IsVisible) settings.Render(); break;
                case "stats":
                    Native.RECT r;
                    Native.GetWindowRect(panel.Window.Handle, out r);
                    host.Send(Json.Of("t", "stats", "visible", panel.Visible, "samples", panel.Samples, "text", model.Text, "hint", model.Hint, "media", model.Media.Select(x => Json.Of("id", x.id, "title", x.title, "state", x.reading ? "reading" : x.error == null ? "ready" : "failed: " + x.error)).ToList(), "plan", model.Plan == null ? "" : Json.Write(model.Plan), "existing", model.Existing == null ? "" : model.Existing.path, "planError", model.PlanError ?? "",
                        "collection", model.Collection == null ? "" : model.Collection.title + " " + model.Collection.items.Count, "trim", new[] { model.Start, model.End, model.TrimProblem ?? "" }, "jobs", model.Jobs.Select(j => Json.Of("id", j.id, "title", j.title, "state", j.state, "progress", j.progress ?? -1, "path", j.path ?? "", "text", j.text, "note", j.note, "import", j.import == null ? new string[0] : new[] { j.import.state, j.import.message }, "reused", j.reused, "error", j.error == null ? "" : j.error.message)).ToList(),
                        "history", model.Entries.Count, "waiting", model.WaitingImport.Count, "page", model.Page, "front", keys.Front, "busy", keys.Busy.ToList(), "notices", toast.Log, "engine", engine.Running, "pid", engine.Pid, "active", panel.Window.IsActive, "frame", new[] { r.Left, r.Top, r.Right, r.Bottom }, "height", panel.Window.Surface.ActualHeight, "can", model.CanDownload, "mode", model.Choice.mode, "settings", settings.IsVisible, "memory", System.Diagnostics.Process.GetCurrentProcess().PrivateMemorySize64 / 1048576));
                    break;
            }
        }

        async void Assign(string which, FieldInfo field, int code, int mods)
        {
            recording = null;
            keys.Paused = false;
            var s = new Shortcut(code, mods);
            var p = Keys.Problem(code, mods);
            var v = store.Value;
            problems.Remove(which);
            if (p != null) problems[which] = p + " The shortcut was not changed.";
            else if (new[] { v.openKey, v.videoKey, v.audioKey }.Any(o => o != field.GetValue(v) && o.Same(s))) problems[which] = "The Downloader already uses " + s.label + ".";
            else
            {
                string by = null;
                try { by = (await host.Call("taken", Json.Of("code", code, "mods", mods), 4)).Text("by"); } catch (Problem) { }
                if (by != null) problems[which] = by + " already uses " + s.label + ". The shortcut was not changed.";
                else { Set(x => field.SetValue(x, s)); return; }
            }
            settings.Render();
        }

        async void Diagnose(string first = null)
        {
            if (working) return;
            working = true;
            try
            {
                if (first != null)
                {
                    engineNote = "Checking…";
                    settings.Render();
                    var r = await engine.Ask(first) as Dictionary<string, object>;
                    engineNote = r.Flag("changed") ? "Updated to " + r.Text("version") + "." : "The download engine is up to date.";
                }
                facts = await engine.Ask("diagnostics") as Dictionary<string, object>;
            }
            catch (Problem e) { engineNote = e.Message; }
            working = false;
            if (settings.IsVisible) settings.Render();
        }

        Border Key(string which, string title, string name, string note)
        {
            string bad;
            if (!problems.TryGetValue(which, out bad)) bad = keys.Problem(which == "open" ? OpenKey : which == "video" ? VideoKey : AudioKey);
            var field = typeof(Preferences).GetField(name);
            var s = (Shortcut)field.GetValue(store.Value);
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            if (recording == which) row.Children.Add(new Recorder((c, m) => Assign(which, field, c, m), () => { recording = null; keys.Paused = false; settings.Dispatcher.BeginInvoke(new Action(settings.Render)); }));
            else
            {
                row.Children.Add(new Tap(s.label, Tap.Kind.Plain, () => { problems.Remove(which); recording = which; keys.Paused = true; settings.Render(); }, title + ", " + s.label + ". Change"));
                if (s.On) row.Children.Add(Tap.Glyph("close", "Remove this shortcut", () => { problems.Remove(which); Set(p => field.SetValue(p, new Shortcut { code = -1 })); }));
            }
            return Page.Row(title, bad ?? note, row, bad != null);
        }

        Border Toggle(string title, bool on, Action<Preferences, bool> set, string note = null) { return Page.Row(title, note, new Switch(on, title, v => Set(p => set(p, v)))); }
        Border Pick<T>(string title, IEnumerable<KeyValuePair<T, string>> l, T value, Action<Preferences, T> set, string note = null, double width = 180) { return Page.Row(title, note, Menus.Pick(title, l, value, v => Set(p => set(p, v)), Tap.Kind.Plain, width)); }
        static Action<Preferences, T> Both<T>(Action<Choice, T> f) { return (p, v) => { f(p.defaults, v); f(p.last, v); }; }

        void Fill(string tab, StackPanel page)
        {
            var p = store.Value;
            var d = p.defaults;
            Action<UIElement> add = e => page.Children.Add(e);
            switch (tab)
            {
                case "video":
                    add(Pick("Default format", Words.Formats, d.format, Both<string>((c, v) => c.format = v), d.format == "original" ? "Keeps the source video as it is, when Premiere can open it." : d.format == "prores" ? "Large files that play smoothly in the timeline." : "H.264. Not converted when the source already is."));
                    add(Pick("Preferred resolution", Words.Sizes, d.quality, Both<int>((c, v) => c.quality = v), "Uses the closest smaller size when this one does not exist. Never enlarges."));
                    add(Toggle("Include audio", d.sound, Both<bool>((c, v) => c.sound = v)));
                    add(Toggle("Constant frame rate", p.steady, (x, v) => x.steady = v, "Converts only videos recorded with a variable frame rate, which can drift from the sound in Premiere."));
                    add(Toggle("Editing-friendly conversion", p.convert, (x, v) => x.convert = v, "Converts other formats to H.264 to reach your resolution. When off, MP4 prefers H.264 sources, even smaller ones."));
                    break;
                case "audio":
                    add(Pick("Default format", Words.Audio, d.audioFormat, Both<string>((c, v) => c.audioFormat = v), "WAV avoids playback problems in Premiere. It does not improve the original recording."));
                    add(Pick("WAV sample rate", new[] { Of(48000, "48 kHz"), Of(44100, "44.1 kHz") }, p.rate, (x, v) => x.rate = v, null, 110));
                    add(Pick("WAV bit depth", new[] { Of(16, "16-bit"), Of(24, "24-bit") }, p.depth, (x, v) => x.depth = v, null, 110));
                    add(Pick("MP3 quality", new[] { Of(320, "320 kbps"), Of(256, "256 kbps"), Of(192, "192 kbps") }, p.bitrate, (x, v) => x.bitrate = v, null, 110));
                    break;
                case "storage":
                    add(Pick("Save to", new[] { Of("project", "Project folder"), Of("custom", "Custom folder"), Of("downloads", "Downloads folder") }, p.place, (x, v) => x.place = v, p.place == "project" ? "Next to your Premiere project, in Orsted Media." : p.place == "downloads" ? "In Downloads, in a folder named Orsted." : null));
                    var row = new StackPanel { Orientation = Orientation.Horizontal };
                    row.Children.Add(new Tap("Choose…", Tap.Kind.Plain, () => { var f = FolderDialog.Ask(new WindowInteropHelper(settings).Handle, "Choose a folder for your downloads"); if (f != null) Set(x => x.folder = f); }));
                    if (p.folder.Length > 0) row.Children.Add(Tap.Glyph("close", "Remove the custom folder", () => Set(x => { x.folder = ""; if (x.place == "custom") x.place = "project"; }), 27));
                    add(Page.Row("Custom folder", p.folder.Length == 0 ? "Also used when no saved project is open." : p.folder, row));
                    add(Pick("File names", new[] { Of("title", "Title"), Of("title_source", "Title - Source"), Of("title_date", "Title - Date"), Of("prefix", "Prefix Title") }, p.template, (x, v) => x.template = v));
                    if (p.template == "prefix") add(Page.Row("Prefix", null, Page.Input(p.prefix, "Prefix", 180, v => Text(v, p.prefix, (x, t) => x.prefix = t))));
                    add(Toggle("Reuse matching downloads", p.reuse, (x, v) => x.reuse = v, "Quick Download and lists use the file you already have when the source, format and range are the same."));
                    break;
                case "premiere":
                    add(Toggle("Import automatically", p.autoImport, (x, v) => x.autoImport = v, "Into the project that was active when the download started. The timeline is not changed."));
                    add(Pick("Import to", new[] { Of("orsted", "Orsted Downloads bin"), Of("selected", "Selected bin"), Of("custom", "Another bin") }, p.bin, (x, v) => x.bin = v, p.bin == "selected" ? "The bin selected in the Project panel, or the project root." : null, 190));
                    if (p.bin == "custom") add(Page.Row("Bin name", "Created when it does not exist. Use / for a bin inside another.", Page.Input(p.binName, "Bin name", 180, v => Text(v, p.binName, (x, t) => x.binName = t))));
                    add(Toggle("Select imported media", p.reveal, (x, v) => x.reveal = v, "Shows the new item in the Project panel."));
                    break;
                case "advanced":
                    if (facts == null) Diagnose();
                    add(Pick("Downloads at the same time", Enumerable.Range(1, 4).Select(i => Of(i, i.ToString())), p.limit, (x, v) => x.limit = v, null, 70));
                    add(Page.Row("Download engine", engineNote.Length > 0 ? engineNote : facts == null ? "Reading…" : "yt-dlp " + facts.Text("engine"), new Tap("Update", Tap.Kind.Plain, () => Diagnose("update")) { IsEnabled = !working }));
                    var ok = facts != null && facts.Flag("ok");
                    add(Page.Row("Diagnostics", facts == null ? "Reading…" : (ok ? "Working. " : "Not working. Repair it in Orsted Launcher. ") + facts.Text("media"), new Tap("Copy", Tap.Kind.Plain, () => Clip.Write("Orsted Downloader " + version + "\r\n" + string.Join("\r\n", facts.OrderBy(x => x.Key).Select(x => x.Key + ": " + x.Value)))) { IsEnabled = facts != null }, facts != null && !ok));
                    add(Page.Row("Download history", "Stored only on this computer. Clearing it keeps your files.", new Tap("Clear", Tap.Kind.Plain, () => model.Forget(null))));
                    add(Page.Row("Restore defaults", "Resets all settings. Your files and history stay.", new Tap("Restore", Tap.Kind.Plain, () => { problems.Clear(); Set(x => { var n = new Preferences { welcomed = x.welcomed }; foreach (var f in typeof(Preferences).GetFields()) f.SetValue(x, f.GetValue(n)); }); })));
                    break;
                case "about":
                    add(Page.About("Orsted Downloader", version, notices, "Download only media you own, or that you have permission or a license to use. Orsted does not open private, paid or protected media, and it sends nothing about you or your downloads to Orsted."));
                    break;
                default:
                    add(Key("open", "Open Downloader", "openKey", "Shortcuts work while Premiere Pro is in front."));
                    add(Key("video", "Quick Download Video", "videoKey", "Downloads the copied link without opening the window."));
                    add(Key("audio", "Quick Download Audio", "audioKey", "Same, for sound only."));
                    add(Pick("Quick Download uses", new[] { Of("last", "My last choices"), Of("defaults", "Defaults in Settings") }, p.quick, (x, v) => x.quick = v));
                    add(Toggle("Detect copied links", p.clipboard, (x, v) => x.clipboard = v, "Fills in a supported link when the Downloader opens. Nothing else in the clipboard is kept."));
                    add(Pick("Notifications", new[] { Of("all", "All"), Of("results", "Only results"), Of("off", "Off") }, p.notices, (x, v) => x.notices = v, p.notices == "off" ? "Failed downloads stay in History." : null, 130));
                    add(Toggle("Use Windows notifications", p.system, (x, v) => x.system = v, "When a download ends while you are in another app."));
                    add(Toggle("Window animations", p.animations, (x, v) => x.animations = v, Look.Reduced ? "Off now, because animation effects are off in Windows." : null));
                    add(Toggle("Remember window position", p.remember, (x, v) => { x.remember = v; if (!v) x.spot = null; }));
                    break;
            }
        }

        void Text(string v, string was, Action<Preferences, string> set) { v = v.Trim(); if (v != was) Set(p => set(p, v)); }
    }

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length < 2) return 2;
            Boot.Mark("main");
            Directory.CreateDirectory(args[0]);
            Faults.Watch(Path.GetFullPath(args[0]));
            System.Windows.Media.RenderOptions.ProcessRenderMode = RenderMode.SoftwareOnly;
            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            Controller c = null;
            app.Startup += (s, e) => c = new Controller(args[0], args[1]);
            app.Run();
            GC.KeepAlive(c);
            return 0;
        }
    }
}
