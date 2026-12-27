using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Threading;

namespace Orsted
{
    public sealed class Spot { public double x, y; }

    public sealed class Choice
    {
        public string mode = "video", format = "mp4", audioFormat = "wav";
        public int quality = 1080;
        public bool sound = true;
        public Choice Copy() { return (Choice)MemberwiseClone(); }
        public bool Same(Choice o) { return Json.Write(this) == Json.Write(o); }
    }

    public sealed class Preferences
    {
        public Shortcut openKey = new Shortcut(68, Keys.Alt | Keys.Shift), videoKey = new Shortcut(86, Keys.Alt | Keys.Shift), audioKey = new Shortcut(65, Keys.Alt | Keys.Shift);
        public bool clipboard = true, animations = true, system, remember = true, steady = true, convert = true, reuse = true, autoImport = true, reveal, welcomed;
        public string notices = "all", quick = "last", place = "project", folder = "", template = "title", prefix = "", bin = "orsted", binName = "";
        public Spot spot;
        public Choice defaults = new Choice(), last = new Choice();
        public int rate = 48000, depth = 16, bitrate = 320, limit = 2;

        public Dictionary<string, object> Options(Choice c, double[] trim = null)
        {
            var o = Json.Of("mode", c.mode, "format", c.format, "quality", c.quality == 0 ? (object)"best" : c.quality, "sound", c.sound, "audioFormat", c.audioFormat, "steady", steady, "convert", convert, "rate", rate, "depth", depth, "bitrate", bitrate);
            if (trim != null) o["trim"] = trim;
            return o;
        }

        public Dictionary<string, object> Storage(bool again) { return Json.Of("place", place, "folder", folder, "template", template, "prefix", prefix, "reuse", again); }
    }

    sealed class Store
    {
        readonly string file;
        public Preferences Value { get; private set; }

        public Store(string folder)
        {
            file = Path.Combine(folder, "settings.json");
            Directory.CreateDirectory(folder);
            try { Value = Json.Parse<Preferences>(File.ReadAllText(file)); } catch (Exception) { }
            Value = Tidy(Value);
        }

        static Preferences Tidy(Preferences p)
        {
            var d = new Preferences();
            if (p == null) return d;
            p.openKey = p.openKey ?? d.openKey;
            p.videoKey = p.videoKey ?? d.videoKey;
            p.audioKey = p.audioKey ?? d.audioKey;
            p.defaults = p.defaults ?? d.defaults;
            p.last = p.last ?? d.last;
            foreach (var f in typeof(Preferences).GetFields().Where(f => f.FieldType == typeof(string) && f.GetValue(p) == null)) f.SetValue(p, f.GetValue(d));
            return p;
        }

        public void Change(Action<Preferences> f)
        {
            var was = Json.Write(Value);
            var next = Json.Parse<Preferences>(was);
            f(next);
            Value = Tidy(next);
            if (Json.Write(Value) != was) try { Json.Save(file, Value, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }

        public void Patch(Dictionary<string, object> values)
        {
            var now = Json.Read(Json.Write(Value));
            foreach (var x in values) now[x.Key] = x.Value;
            Change(p => { var n = Json.To<Preferences>(now); foreach (var f in typeof(Preferences).GetFields()) f.SetValue(p, f.GetValue(n)); });
        }
    }

    sealed class Problem : Exception
    {
        public readonly string Code, Detail;
        public Problem(string code, string message, string detail = "") : base(message) { Code = code; Detail = detail; }
        public Problem(Dictionary<string, object> j) : this(j.Text("code") ?? "internal", j.Text("message") ?? "Something went wrong. Try again.", j.Text("detail") ?? "") { }
    }

    sealed class Calls
    {
        readonly Dictionary<int, TaskCompletionSource<object>> waiting = new Dictionary<int, TaskCompletionSource<object>>();
        int count;
        public bool Empty { get { return waiting.Count == 0; } }
        public int Next(out Task<object> task) { var t = new TaskCompletionSource<object>(); waiting[++count] = t; task = t.Task; return count; }
        public void Fail(int id, Problem p) { TaskCompletionSource<object> t; if (waiting.TryGetValue(id, out t)) { waiting.Remove(id); t.TrySetException(p); } }
        public void FailAll(Problem p) { foreach (var id in waiting.Keys.ToList()) Fail(id, p); }

        public void Settle(Dictionary<string, object> m)
        {
            var id = (int)m.Number("id", -1);
            TaskCompletionSource<object> t;
            if (m.Child("error") != null) { Fail(id, new Problem(m.Child("error"))); return; }
            if (waiting.TryGetValue(id, out t)) { waiting.Remove(id); t.TrySetResult(m.Get("result")); }
        }
    }

    sealed class Engine
    {
        readonly string folder;
        readonly Calls calls = new Calls();
        readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(180) };
        Process process;
        Lines lines;
        int limit = 2;
        public Action<Dictionary<string, object>> Event = m => { };
        public Action Stopped = () => { };
        public Func<bool> Working = () => false;

        public Engine(string folder) { this.folder = folder; timer.Tick += (s, e) => { if (calls.Empty && !Working()) Stop(); else Rest(); }; }

        public bool Running { get { return process != null; } }
        public int Pid { get { return process == null ? 0 : process.Id; } }
        public int Limit { set { if (limit == value) return; limit = value; if (process != null) Tell("limit", "value", value); } }

        void Start()
        {
            timer.Stop();
            if (process != null) return;
            var i = new ProcessStartInfo(Path.Combine(folder, "runtime", "python.exe"), "-m orsted_downloader.server --home \"" + folder.TrimEnd('\\') + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, WorkingDirectory = folder };
            foreach (var k in i.EnvironmentVariables.Keys.Cast<string>().Where(k => k.StartsWith("PYTHON", StringComparison.OrdinalIgnoreCase)).ToList()) i.EnvironmentVariables.Remove(k);
            foreach (var x in new[] { "PYTHONPATH|" + Path.Combine(folder, "engine"), "ORSTED_TOOLS|" + Path.Combine(folder, "tools"), "PYTHONDONTWRITEBYTECODE|1", "PYTHONUTF8|1" }) i.EnvironmentVariables[x.Substring(0, x.IndexOf('|'))] = x.Substring(x.IndexOf('|') + 1);
            var p = new Process { StartInfo = i };
            try { p.Start(); } catch (Exception e) { throw new Problem("engine", "The download engine is missing. Repair Orsted Downloader in Orsted Launcher.", e.Message); }
            process = p;
            Log.Write("engine.spawn", "pid", p.Id);
            lines = new Lines(p.StandardOutput.BaseStream, p.StandardInput.BaseStream, Dispatcher.CurrentDispatcher, m => Receive(p, m), () => Ended(p));
            if (limit != 2) lines.Send(Json.Of("id", 0, "op", "limit", "value", limit));
        }

        void Receive(Process from, Dictionary<string, object> m) { if (from != process) return; if (m.ContainsKey("id")) calls.Settle(m); else Event(m); Rest(); }

        void Ended(Process p)
        {
            if (p != process) return;
            int? code = null;
            try { if (p.WaitForExit(200)) code = p.ExitCode; } catch (Exception) { }
            Log.Write("engine.exit", "code", code);
            process = null;
            lines = null;
            calls.FailAll(new Problem("engine", "The download engine stopped. Try again."));
            Stopped();
        }

        public Task<object> Ask(string op, params object[] kv)
        {
            try { Start(); } catch (Problem p) { return Task.FromException<object>(p); }
            Task<object> t;
            var m = Json.Of(kv);
            m["id"] = calls.Next(out t);
            m["op"] = op;
            lines.Send(m);
            return t;
        }

        public async void Tell(string op, params object[] kv) { try { await Ask(op, kv); } catch (Problem) { } }
        public async Task<T> Read<T>(string op, params object[] kv) { return Json.To<T>(await Ask(op, kv)); }
        void Rest() { timer.Stop(); timer.Start(); }
        public void Stop() { timer.Stop(); if (process != null) try { process.StandardInput.Close(); } catch (Exception) { } }
    }

    sealed class Host
    {
        readonly Calls calls = new Calls();
        Lines lines;
        public bool Open { get; private set; }
        public Action<Dictionary<string, object>> Message = m => { };
        public Action Closed = () => { };

        public void Listen()
        {
            Open = true;
            lines = new Lines(Console.OpenStandardInput(), Console.OpenStandardOutput(), Dispatcher.CurrentDispatcher, m => { if (m.Text("t") == "answer") calls.Settle(m); else Message(m); }, () => { Open = false; calls.FailAll(new Problem("closed", "Premiere Pro was closed.")); Closed(); });
        }

        public void Send(Dictionary<string, object> m) { lines.Send(m); }

        public async Task<Dictionary<string, object>> Call(string name, Dictionary<string, object> arg = null, double seconds = 90)
        {
            if (!Open) throw new Problem("closed", "Premiere Pro is not running.");
            Task<object> t;
            var id = calls.Next(out t);
            Send(Json.Of("t", "call", "id", id, "name", name, "arg", arg ?? Json.Of()));
            if (await Task.WhenAny(t, Task.Delay(TimeSpan.FromSeconds(seconds))) != t) calls.Fail(id, new Problem("busy", "Premiere did not answer. Close any open dialog and try again."));
            return await t as Dictionary<string, object> ?? Json.Of();
        }
    }

    public sealed class About { public string key, url, source = "", title = "", thumbnail, sound = ""; public double duration, fps; public List<int> sizes = new List<int>(); public bool hasVideo, hasSound; }
    public sealed class Found { public string key, source, url, kind, title; public int? part; }
    public sealed class Parsed { public List<Found> items = new List<Found>(); public int rejected; public bool looksLikeLink; }
    public sealed class Collection { public string title, source; public List<Found> items = new List<Found>(); public bool more; }
    public sealed class Probed { public About view; public Collection collection; }
    public sealed class Existing { public string id, path, title, date; }
    public sealed class Plan { public int? size; public double? fps; public string note, summary; public long? bytes; public bool? converts; }
    public sealed class Planned { public Plan plan; public Existing existing; }
    public sealed class Started { public List<Job> jobs = new List<Job>(); public int busy; }
    public sealed class Imported { public string state = "", message = ""; }
    public sealed class Fault { public string code = "", message = "", detail = ""; }

    public sealed class Job
    {
        public string id, key, url, source = "", title = "", state = "", mode, note = "", text = "", path, history, project;
        public double? progress, speed;
        public Fault error;
        public bool reused, quick, auto;
        public Imported import;
        public bool Active { get { return state == "waiting" || state == "preparing" || state == "downloading" || state == "processing" || state == "saving"; } }
        public string Import { get { return import == null ? null : import.state; } }
        public bool Settled { get { return !Active && Import != "importing"; } }
    }

    public sealed class Entry { public string id, date = "", title = "", url, source = "", status, mode, path, format = "", reason, imported, project; public bool missing; }

    public sealed class Media
    {
        public string id, url, source = "", title = "", error;
        public int? part;
        public bool reading = true;
        public About about;
        public bool Ready { get { return !reading && error == null; } }
    }

    static class Timecode
    {
        public static double? Parse(string text, double fps = 0)
        {
            var t = (text ?? "").Trim().Replace(',', '.').Replace(';', ':');
            if (t.Length == 0) return null;
            var parts = t.Split(':').ToList();
            if (parts.Count > 4) return null;
            var frames = 0.0;
            if (parts.Count == 4)
            {
                int f;
                if (fps <= 0 || !int.TryParse(parts[3], NumberStyles.None, CultureInfo.InvariantCulture, out f) || f >= Math.Ceiling(fps)) return null;
                frames = f / fps;
                parts.RemoveAt(3);
            }
            var total = 0.0;
            for (var i = 0; i < parts.Count; i++)
            {
                double v;
                if (!Regex.IsMatch(parts[i], i == parts.Count - 1 ? "^[0-9.]+$" : "^[0-9]+$") || !double.TryParse(parts[i], NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out v) || (i > 0 && v >= 60)) return null;
                total = total * 60 + v;
            }
            return total + frames;
        }

        public static string Text(double seconds, bool precise = true)
        {
            var ms = (long)Math.Round(Math.Max(0, seconds) * 1000, MidpointRounding.AwayFromZero);
            long h = ms / 3600000, m = ms / 60000 % 60, s = ms / 1000 % 60, r = ms % 1000;
            var text = h > 0 ? h + ":" + m.ToString("00") + ":" + s.ToString("00") : m + ":" + s.ToString("00");
            return !precise || r == 0 ? text : text + ("." + r.ToString("000")).TrimEnd('0');
        }

        public static string Problem(double? a, double? b, double duration)
        {
            if (a == null) return "The start time is not valid. Use 1:23 or 0:01:23.5.";
            if (b == null) return "The end time is not valid. Use 1:23 or 0:01:23.5.";
            if (duration > 0 && a >= duration) return "The start is after the end of the media (" + Text(duration) + ").";
            if (b <= a) return "The end must be after the start.";
            if (b - a < 0.1) return "The range is too short.";
            if (duration > 0 && b > duration + 0.5) return "The end is after the end of the media (" + Text(duration) + ").";
            return null;
        }
    }

    static class Clip
    {
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();

        static T Try<T>(Func<T> f, T none) { for (var i = 0; i < 6; i++) { try { return f(); } catch (System.Runtime.InteropServices.ExternalException) { System.Threading.Thread.Sleep(15); } } return none; }

        public static string Read() { var s = Try(() => Clipboard.ContainsText() ? Clipboard.GetText() : null, null); return s == null ? null : s.Substring(0, Math.Min(s.Length, 200000)); }
        public static string Peek() { return Try(() => Clipboard.ContainsData("ExcludeClipboardContentFromMonitorProcessing"), true) ? null : Read(); }
        public static void Write(string s) { Try(() => { Clipboard.SetDataObject(s, true); return true; }, false); }
    }

    sealed class Model
    {
        public string Text = "", Hint = "", PlanError, Page = "main", Start = "", End = "";
        public List<Media> Media = new List<Media>();
        public Collection Collection;
        public Choice Choice;
        public bool Trimming, Wanted, BusyStart;
        public Plan Plan;
        public Existing Existing;
        public List<Job> Jobs = new List<Job>();
        public List<Entry> Entries = new List<Entry>();
        public Action Changed = () => { };
        public Action<string, string, string, bool> Notify = (k, h, b, a) => { };
        public Action<string> Reopen = s => { };
        public Action Idle = () => { };

        readonly Engine engine;
        readonly Host host;
        readonly Store store;
        readonly DispatcherTimer typing = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(200) };
        readonly List<string> queue = new List<string>();
        readonly HashSet<string> importing = new HashSet<string>();
        int turn, planTurn, reading;

        public Model(Engine engine, Host host, Store store)
        {
            this.engine = engine;
            this.host = host;
            this.store = store;
            Choice = store.Value.last.Copy();
            engine.Limit = store.Value.limit;
            engine.Event = Receive;
            engine.Working = () => Active;
            engine.Stopped = Lost;
            typing.Tick += (s, e) => Accept(Text, true);
        }

        public Preferences Preferences { get { return store.Value; } }
        public bool Active { get { return Jobs.Any(j => !j.Settled); } }
        public Media Single { get { return Media.Count == 1 ? Media[0] : null; } }
        public List<Media> Ready { get { return Media.Where(m => m.error == null).ToList(); } }
        public List<Entry> WaitingImport { get { return Entries.Where(e => e.imported == "later" && !e.missing).ToList(); } }
        public double Duration { get { return Single == null || Single.about == null ? 0 : Single.about.duration; } }
        public double Fps { get { return Single == null || Single.about == null ? 0 : Single.about.fps; } }

        public double[] Range
        {
            get
            {
                var a = Timecode.Parse(Start, Fps);
                var b = Timecode.Parse(End, Fps);
                if (!Trimming || Single == null || a == null || b == null || (a == 0 && Duration > 0 && b >= Duration)) return null;
                return new[] { a.Value, Duration > 0 ? Math.Min(b.Value, Duration) : b.Value };
            }
        }

        public string TrimProblem { get { return Trimming && Single != null ? Timecode.Problem(Timecode.Parse(Start, Fps), Timecode.Parse(End, Fps), Duration) : null; } }
        static bool Lacks(About a, string mode) { return a != null && (mode == "video" ? !a.hasVideo : !a.hasSound); }
        public bool CanDownload { get { return Ready.Count > 0 && TrimProblem == null && PlanError == null && !BusyStart && !(Single != null && Lacks(Single.about, Choice.mode)); } }

        public void Typed(string text) { Text = text; typing.Stop(); typing.Start(); Changed(); }

        public async void Accept(string raw, bool typed = false)
        {
            typing.Stop();
            var t = (raw ?? "").Trim();
            Hint = "";
            if (t.Length == 0) { if (Media.Count < 2) Clear(); Changed(); return; }
            var now = ++turn;
            Parsed p;
            try { p = await engine.Read<Parsed>("parse", "text", t); } catch (Problem e) { if (now == turn) { Hint = e.Message; Changed(); } return; }
            if (now != turn || p == null) return;
            if (p.items.Count == 0)
            {
                if (Media.Count < 2) Set(new List<Media>());
                Hint = p.looksLikeLink || p.rejected > 0 ? "This link is not supported. Use YouTube, TikTok or Instagram." : typed ? "" : "There is no link to paste.";
                if (!typed) Text = p.looksLikeLink ? t.Substring(0, Math.Min(300, t.Length)) : "";
                Changed();
                return;
            }
            Collection = null;
            if (p.items.Count == 1 && Media.Count < 2)
            {
                if (Single == null || Single.id != p.items[0].key || !Single.Ready) Set(p.items.Select(Make).ToList());
                if (!typed) Text = p.items[0].url;
            }
            else
            {
                var more = p.items.Where(i => Media.All(m => m.id != i.key)).Select(Make).ToList();
                Text = "";
                Trimming = false;
                Media = Media.Concat(more).Take(100).ToList();
                Read(more.Select(m => m.id));
                var same = p.items.Count - more.Count;
                Hint = p.rejected > 0 ? p.rejected + " unsupported link" + (p.rejected == 1 ? " was" : "s were") + " left out." : same > 0 ? same + " repeated link" + (same == 1 ? " was" : "s were") + " left out." : "";
            }
            Changed();
        }

        static Media Make(Found f) { return new Media { id = f.key, url = f.url, part = f.part, source = f.source ?? "", title = f.title ?? "" }; }

        void Set(List<Media> l)
        {
            Media = l;
            Plan = null;
            Existing = null;
            PlanError = null;
            Trimming = false;
            Start = End = "";
            Wanted = false;
            Read(l.Select(m => m.id));
        }

        public void Clear()
        {
            turn++;
            Text = Hint = "";
            Collection = null;
            queue.Clear();
            Set(new List<Media>());
            Changed();
        }

        public void Remove(string id)
        {
            Media.RemoveAll(m => m.id == id);
            if (Media.Count == 0) Clear(); else if (Media.Count == 1) { Text = Media[0].url; Replan(); }
            Changed();
        }

        void Read(IEnumerable<string> ids)
        {
            if (engine.Running) engine.Tell("drop", "keep", Media.Select(m => m.id).ToList());
            queue.AddRange(ids);
            Pump();
        }

        void Pump()
        {
            while (reading < 2 && queue.Count > 0)
            {
                var id = queue[0];
                queue.RemoveAt(0);
                var m = Media.FirstOrDefault(x => x.id == id);
                if (m != null) Probe(m);
            }
        }

        async void Probe(Media m)
        {
            reading++;
            try { Took(m.id, m.part == null ? await engine.Read<Probed>("probe", "url", m.url) : await engine.Read<Probed>("probe", "url", m.url, "part", m.part)); }
            catch (Problem e) { Failed(m.id, e); }
            reading--;
            Pump();
            Changed();
        }

        void Took(string id, Probed p)
        {
            var m = Media.FirstOrDefault(x => x.id == id);
            if (m == null || p == null) return;
            if (p.collection != null)
            {
                Media.Remove(m);
                if (p.collection.items.Count == 0) Hint = "This page has no media that can be downloaded."; else Collection = p.collection;
                Wanted = false;
                return;
            }
            var a = p.view;
            if (a == null) return;
            m.about = a;
            m.title = a.title;
            m.source = a.source;
            m.reading = false;
            m.error = null;
            if (Media.Count == 1) { End = a.duration > 0 ? Timecode.Text(a.duration) : ""; Start = "0:00"; Replan(); }
            Continue();
        }

        void Failed(string id, Problem e)
        {
            var m = Media.FirstOrDefault(x => x.id == id);
            if (m == null || e.Code == "canceled") return;
            m.reading = false;
            m.error = e.Message;
            Continue();
        }

        void Continue() { if (!Wanted || Media.Any(m => m.reading)) return; Wanted = false; if (Ready.Count > 0) Download(); }
        public void Again(string id) { var m = Media.FirstOrDefault(x => x.id == id); if (m == null) return; m.reading = true; m.error = null; Read(new[] { id }); Changed(); }

        public void Expand()
        {
            var c = Collection;
            if (c == null) return;
            Collection = null;
            Text = "";
            Media = Media.Concat(c.items.Where(i => Media.All(m => m.id != i.key)).Select(Make)).Take(100).ToList();
            Read(Media.Where(m => m.reading && !queue.Contains(m.id)).Select(m => m.id).ToList());
            Changed();
        }

        public void Change(Action<Choice> f) { f(Choice); Replan(); Changed(); }

        public async void Replan()
        {
            var now = ++planTurn;
            var m = Single;
            if (m == null || m.about == null) return;
            if (TrimProblem != null) { Existing = null; Changed(); return; }
            if (Lacks(m.about, Choice.mode)) { Plan = null; Existing = null; PlanError = Choice.mode == "video" ? "This link has no video." : "This video has no sound."; Changed(); return; }
            Planned p = null;
            string error = null;
            try { p = await engine.Read<Planned>("plan", "key", m.id, "options", Preferences.Options(Choice, Range)); }
            catch (Problem e) { error = e.Code == "novideo" ? "Premiere cannot open the original format. Choose MP4." : e.Message; }
            if (now != planTurn) return;
            Plan = p == null ? null : p.plan;
            Existing = p == null ? null : p.existing;
            PlanError = error;
            Changed();
        }

        async Task<string> Project() { try { var p = (await host.Call("state", null, 4)).Text("path"); return string.IsNullOrEmpty(p) ? null : p; } catch (Problem) { return null; } }

        static Dictionary<string, object> Item(string url, string title, int? part) { var d = Json.Of("url", url, "title", title); if (part != null) d["part"] = part; return d; }

        public async void Download()
        {
            if (!CanDownload) return;
            if (Media.Any(m => m.reading)) { Wanted = true; Changed(); return; }
            var items = Ready.Select(m => Item(m.url, m.title, m.part)).ToList();
            var o = Preferences.Options(Choice, Range);
            store.Change(p => { p.last = Choice.Copy(); p.welcomed = true; });
            BusyStart = true;
            Changed();
            try
            {
                var r = await Begin(items, o, false, items.Count > 1 && Preferences.reuse);
                BusyStart = false;
                Clear();
                if (r.jobs.Count == 0 && r.busy > 0) Hint = "This is already downloading.";
            }
            catch (Problem e) { Hint = e.Message; }
            BusyStart = false;
            Changed();
        }

        async Task<Started> Begin(object items, object options, bool quick, bool reuse)
        {
            var p = await Project();
            return await engine.Read<Started>("start", "items", items, "options", options, "storage", Preferences.Storage(reuse), "project", p, "quick", quick, "auto", Preferences.autoImport);
        }

        public async void Quick(string mode, string clip)
        {
            const string what = "Copy a YouTube, TikTok or Instagram link first.";
            Log.Write("quick", "mode", mode, "empty", string.IsNullOrEmpty(clip));
            if (string.IsNullOrEmpty(clip)) { Notify("warn", "No link to download", what, true); return; }
            try
            {
                var p = await engine.Read<Parsed>("parse", "text", clip);
                if (p.items.Count == 0) { Notify("warn", p.looksLikeLink ? "Unsupported link" : "No link to download", what, true); return; }
                if (p.items.Count > 10 || p.items.Any(i => i.kind == "collection")) { Reopen(clip); return; }
                var c = (Preferences.quick == "last" ? Preferences.last : Preferences.defaults).Copy();
                c.mode = mode;
                var r = await Begin(p.items.Select(i => Item(i.url, null, null)).ToList(), Preferences.Options(c), true, Preferences.reuse);
                if (r.jobs.Count == 0) Notify("down", "Already downloading", "It will be ready soon.", false);
                else Notify("down", r.jobs.Count == 1 ? "Downloading " + mode : "Downloading " + r.jobs.Count + " items", p.items.Count == 1 ? p.items[0].source : "", false);
            }
            catch (Problem e) { Notify("warn", "Download failed", e.Message, true); }
        }

        void Receive(Dictionary<string, object> m)
        {
            if (m.Text("event") == "history") { Reload(); return; }
            if (m.Text("event") != "job" || m.Child("job") == null) return;
            var j = Json.To<Job>(m["job"]);
            var i = Jobs.FindIndex(x => x.id == j.id);
            var before = i < 0 ? null : Jobs[i].state;
            if (i < 0) Jobs.Add(j); else Jobs[i] = j;
            if (before != j.state) Settle(j);
            Changed();
        }

        void Settle(Job j)
        {
            var code = j.error == null ? "" : j.error.code;
            Log.Write("job", "state", j.state, "code", code.Length == 0 ? null : code, "quick", j.quick, "reused", j.reused);
            if (j.state == "failed")
            {
                if (code == "collection" && j.quick) { Drop(j.id); Reopen(j.url); return; }
                Notify("warn", code == "unavailable" || code == "private" ? "Media unavailable" : "Download failed", (j.title.Length == 0 ? "" : "“" + Short(j.title) + "” ") + (j.error == null ? "" : j.error.message), j.quick);
            }
            if (j.state == "saved") { if (j.auto) Bring(j); else Notify("done", j.reused ? "Already downloaded" : "Download complete", Short(j.title), j.quick); }
            if (!Active) Idle();
        }

        static string Short(string s) { return s.Length > 60 ? s.Substring(0, 58).Trim() + "…" : s; }

        public async void Bring(Job j)
        {
            if (j.path == null || !importing.Add(j.path)) return;
            await Mark(j.id, j.history, "importing", "");
            var r = await Place(j.path, j.project);
            await Mark(j.id, j.history, r.Item1, r.Item2);
            importing.Remove(j.path);
            if (r.Item1 == "imported") Notify("done", r.Item3 ? "Already in the project" : "Imported into Premiere", string.Join("\n", new[] { Short(j.title), j.note }.Where(s => !string.IsNullOrEmpty(s))), j.quick);
            else Notify("warn", "Downloaded, not imported", r.Item2 + " Import it later from the Downloader.", j.quick);
            if (!Active) Idle();
        }

        public async void Bring(Entry e)
        {
            if (e.path == null || !importing.Add(e.path)) return;
            var r = await Place(e.path, null);
            await Mark(null, e.id, r.Item1, r.Item2);
            importing.Remove(e.path);
            var ok = r.Item1 == "imported";
            Notify(ok ? "done" : "warn", ok ? (r.Item3 ? "Already in the project" : "Imported into Premiere") : "Not imported", ok ? Short(e.title) : r.Item2, true);
        }

        async Task Mark(string job, string history, string state, string message) { try { await engine.Ask("imported", "job", job, "history", history, "state", state, "message", message); } catch (Problem) { } }

        async Task<Tuple<string, string, bool>> Place(string path, string project)
        {
            try
            {
                var r = await host.Call("bring", Json.Of("path", path, "project", project, "bin", Preferences.bin, "name", Preferences.binName, "reveal", Preferences.reveal), 120);
                return Tuple.Create("imported", r.Text("bin") ?? "", r.Flag("already"));
            }
            catch (Problem e) { return Tuple.Create(new[] { "closed", "noproject", "otherproject", "busy" }.Contains(e.Code) ? "later" : "failed", e.Message, false); }
        }

        public void UseExisting()
        {
            var e = Existing;
            if (e == null) return;
            var entry = Entries.FirstOrDefault(x => x.id == e.id);
            if (Preferences.autoImport && entry != null) Bring(entry); else Look.Reveal(e.path);
            Clear();
        }

        public void Cancel(string id) { engine.Tell("cancel", "job", id); }
        public void Retry(string id) { engine.Tell("retry", "job", id); }
        public void Drop(string id) { Jobs.RemoveAll(j => j.id == id); engine.Tell("remove", "job", id); Changed(); }
        public void Tidy() { foreach (var j in Jobs.Where(j => j.state == "canceled" || (j.state == "saved" && j.Import != "importing" && j.Import != "failed" && j.Import != "later")).ToList()) Drop(j.id); }
        public async void Reload() { try { Entries = await engine.Read<List<Entry>>("history") ?? Entries; Changed(); } catch (Problem) { } }
        public async void Forget(string id) { try { Entries = await (id == null ? engine.Read<List<Entry>>("forget") : engine.Read<List<Entry>>("forget", "ids", new[] { id })) ?? Entries; Changed(); } catch (Problem) { } }

        public async void Repeat(Entry e)
        {
            try
            {
                var p = await Project();
                await engine.Ask("again", "history", e.id, "storage", Preferences.Storage(false), "project", p, "auto", Preferences.autoImport);
                Page = "main";
                Changed();
            }
            catch (Problem x) { Notify("warn", "Download failed", x.Message, true); }
        }

        void Lost()
        {
            foreach (var m in Media.Where(m => m.reading)) { m.reading = false; m.error = "The download engine stopped. Try again."; }
            Jobs.RemoveAll(j => j.Active);
            BusyStart = false;
            Changed();
            if (!Active) Idle();
        }
    }
}
