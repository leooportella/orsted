using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;

namespace Orsted
{
    sealed class Counts { public int effects, presets, transitions; public bool busy; public string note; }

    sealed class Controller
    {
        [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] static extern int StrCmpLogicalW(string a, string b);
        const int Search = 1, Last = 2;
        readonly Index index = new Index { Natural = (a, b) => StrCmpLogicalW(a, b) };
        readonly Toast toast = new Toast();
        readonly Palette palette;
        readonly Hotkeys keys;
        readonly Lines link;
        readonly SettingsWindow settings;
        readonly string itemsFile, notices;
        readonly Dictionary<string, string> problems = new Dictionary<string, string>();
        List<Item> pending;
        Counts counts = new Counts();
        string version = "", recording, warned, lastBusy = "";
        int turn;
        bool configured;

        public Controller(string items, string host)
        {
            itemsFile = items;
            Log.Open(Path.GetDirectoryName(Path.GetDirectoryName(Path.GetFullPath(items))), Build);
            notices = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "THIRD-PARTY-NOTICES.md"));
            var saved = Read(items);
            if (saved != null) index.Load(saved);
            Boot.Mark("index");
            keys = new Hotkeys(host);
            Single.Take("OrstedQuickSearch-" + keys.HostId, () => { Log.Write("instance.leaving"); Log.Close(); Environment.Exit(Single.Replaced); });
            Boot.Mark("keys");
            palette = new Palette(index);
            Boot.Mark("palette");
            settings = new SettingsWindow("Quick Search Settings", 520, new[] { Tab("general", "General"), Tab("aliases", "Aliases"), Tab("about", "About") }, Fill);
            Wire();
            Boot.Mark("settings");
            palette.Warm();
            Boot.Mark("warm");
            link = new Lines(Console.OpenStandardInput(), Console.OpenStandardOutput(), Dispatcher.CurrentDispatcher, Receive, () => { Log.Write("host.closed"); Log.Close(); Application.Current.Shutdown(); });
            Send("t", "ready", "boot", Boot.Marks);
            Log.Write("ready", "ms", Boot.Marks["warm"], "items", index.Count);
        }

        static string Build { get { var v = System.Reflection.Assembly.GetExecutingAssembly().GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false).OfType<System.Reflection.AssemblyInformationalVersionAttribute>().FirstOrDefault(); return v == null ? "" : v.InformationalVersion.Split('+')[0]; } }

        static KeyValuePair<string, string> Tab(string k, string v) { return new KeyValuePair<string, string>(k, v); }
        static List<Item> Read(string f) { try { return Json.Parse<List<Item>>(File.ReadAllText(f)); } catch (Exception) { return null; } }
        void Send(params object[] kv) { link.Send(Json.Of(kv)); }
        void Patch(string k, object v) { Send("t", "set", "patch", Json.Of(k, v)); }
        bool Animated { get { return palette.Preferences.animations && !Look.Reduced; } }
        void Warn(string text) { toast.Show("warn", text, "", keys.Window, false, Animated); }

        void Wire()
        {
            keys.Pressed = (k, t) =>
            {
                palette.Near = keys.Window;
                if (settings.IsVisible) { settings.Close(); keys.Return(); }
                if (k == Search) palette.Toggle(t); else if (!palette.Visible) Send("t", "repeat", "at", Native.Now);
            };
            keys.Moved = front => { if (!front) { palette.Left(); toast.Hide(); } };
            palette.Host = keys.Belongs;
            palette.Settled = (focused, ms) => Send("t", "shown", "focused", focused, "ms", (int)ms);
            keys.Changed = Status;
            palette.Release = keys.Return;
            palette.Opened = () => { turn++; toast.Hide(); Send("t", "open", "turn", turn); };
            palette.Closed = () => { Send("t", "closed"); if (pending != null) { index.Load(pending); pending = null; } };
            palette.Run = (r, start) =>
            {
                if (r.Broken) { Warn("“" + r.Name + "” was renamed or deleted. Set its alias again in Settings."); return; }
                Send("t", "run", "id", r.Id, "start", start, "turn", turn, "at", Native.Now);
            };
            palette.Undo = () => Send("t", "run", "id", "command:undo");
            palette.Favorite = r => Send("t", "favorite", "id", r.Id);
            palette.SetAlias = (r, a) => Send("t", "alias", "id", r.Id, "alias", a);
            palette.Moved = s => { if (palette.Preferences.position == "last") Patch("spot", s); };
            palette.OpenSettings = settings.Open;
            settings.Back = () => { if (!palette.Visible) keys.Return(); };
            settings.Ended = () => { problems.Clear(); if (recording != null) { recording = null; keys.Paused = false; } };
        }

        void Shortcuts() { keys.Set(new Dictionary<int, Shortcut> { { Search, palette.Preferences.shortcut }, { Last, palette.Preferences.repeatLast } }); }

        void Status()
        {
            if (palette == null) return;
            var busy = string.Join(",", keys.Busy.OrderBy(k => k));
            if (busy != lastBusy) { lastBusy = busy; if (settings.IsVisible && recording == null) settings.Dispatcher.BeginInvoke(new Action(settings.Render)); }
            var s = palette.Preferences.shortcut;
            if (!configured || !keys.Front || !keys.Busy.Contains(Search) || warned == s.label) return;
            warned = s.label;
            Warn(s.label + " is taken by another app. Choose another shortcut in Window > Extensions > Orsted Quick Search, then Ctrl+,");
        }

        void Receive(Dictionary<string, object> m)
        {
            switch (m.Text("t"))
            {
                case "config":
                    if (m.Child("settings") != null)
                    {
                        configured = true;
                        palette.Preferences = Json.To<Preferences>(m["settings"]);
                        index.Adaptive = palette.Preferences.adaptive;
                        Shortcuts();
                    }
                    if (m.Child("usage") != null) index.Usage = Json.To<Usage>(m["usage"]);
                    if (m.ContainsKey("aliases")) index.Aliases = Json.To<List<Alias>>(m["aliases"]);
                    if (m.Child("index") != null) { counts = Json.To<Counts>(m["index"]); palette.Indexing = counts.busy; }
                    version = m.Text("version") ?? version;
                    if (settings.IsVisible && recording == null) settings.Render();
                    break;
                case "items":
                    var d = Dispatcher.CurrentDispatcher;
                    ThreadPool.QueueUserWorkItem(x => { var l = Read(itemsFile); if (l != null) d.BeginInvoke(new Action(() => { if (palette.Visible) pending = l; else index.Load(l); })); });
                    break;
                case "undo": palette.UndoLabel = m.Text("label"); break;
                case "result":
                    var t = m.Text("text");
                    if (string.IsNullOrEmpty(t)) break;
                    if (palette.Visible) palette.Tell(t); else Warn(t);
                    break;
                case "shortcut": if (m.Text("which") != null) { problems[m.Text("which")] = m.Text("text"); if (settings.IsVisible) settings.Render(); } break;
                case "open": if (settings.IsVisible) settings.Close(); palette.Near = keys.Window; palette.Show(Native.Clock, Palette.Mode.Search, m.Flag("menu")); break;
                case "close": palette.Hide(); break;
                case "settings": settings.Open(m.Text("name") ?? "general"); break;
                case "type": palette.Field.Text = m.Text("text") ?? ""; palette.Field.CaretIndex = palette.Field.Text.Length; break;
                case "stats":
                    var s = palette.Samples;
                    Send("t", "stats", "key", s.key, "frame", s.frame, "search", s.search, "close", s.close, "items", index.Count, "visible", palette.Visible, "state", palette.State.ToString(), "active", palette.Window.IsActive, "typing", palette.Field.IsKeyboardFocused, "query", palette.Field.Text, "toast", toast.Text, "rows", palette.Rows.Select(r => new[] { r.Id, r.Name, r.Detail }).ToList(), "front", keys.Front, "busy", keys.Busy.ToList(), "memory", System.Diagnostics.Process.GetCurrentProcess().PrivateMemorySize64 / 1048576, "frontIsHost", keys.Belongs(Native.GetForegroundWindow()), "settings", settings.IsVisible);
                    if (m.Text("name") == "clear") palette.Samples = new Samples();
                    break;
            }
        }

        void Assign(string which, int code, int mods)
        {
            recording = null;
            keys.Paused = false;
            var other = which == "shortcut" ? palette.Preferences.repeatLast : palette.Preferences.shortcut;
            var p = Keys.Problem(code, mods);
            if (p != null) problems[which] = p + " The shortcut was not changed.";
            else if (other != null && other.code == code && other.mods == mods) problems[which] = "Quick Search already uses it for the other shortcut.";
            else { problems.Remove(which); Send("t", "shortcut", "which", which, "code", code, "mods", mods, "label", Keys.Label(code, mods)); }
            settings.Render();
        }

        Border Key(string which, string title, Shortcut s, string note)
        {
            string bad;
            if (!problems.TryGetValue(which, out bad)) bad = keys.Problem(which == "shortcut" ? Search : Last);
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            if (recording == which) row.Children.Add(new Recorder((c, m) => Assign(which, c, m), () => { recording = null; keys.Paused = false; settings.Dispatcher.BeginInvoke(new Action(settings.Render)); }));
            else
            {
                row.Children.Add(new Tap(s == null ? "None" : s.label, Tap.Kind.Plain, () => { problems.Remove(which); recording = which; keys.Paused = true; settings.Render(); }, title + ", " + (s == null ? "none" : s.label) + ". Change"));
                if (which == "repeatLast" && s != null) row.Children.Add(Tap.Glyph("close", "Remove this shortcut", () => Send("t", "shortcut", "which", which)));
            }
            return Page.Row(title, bad ?? note, row, bad != null);
        }

        static KeyValuePair<T, string> Option<T>(T k, string v) { return new KeyValuePair<T, string>(k, v); }

        void Fill(string tab, StackPanel page)
        {
            var p = palette.Preferences;
            if (tab == "about") { page.Children.Add(Page.About("Orsted Quick Search", version, notices)); return; }
            if (tab == "aliases") { Aliases(page); return; }
            page.Children.Add(Key("shortcut", "Open Quick Search", p.shortcut, "Works while Premiere Pro is in front."));
            page.Children.Add(Key("repeatLast", "Repeat Last", p.repeatLast, "Applies the last item again to the selected clips."));
            page.Children.Add(Page.Row("Window position", null, Menus.Pick("Window position", new[] { Option("center", "Center of the screen"), Option("pointer", "At the pointer"), Option("last", "Where I leave it") }, p.position, v => Patch("position", v), Tap.Kind.Plain, 172)));
            page.Children.Add(Page.Row("Visible results", null, Menus.Pick("Visible results", Enumerable.Range(3, 8).Select(i => Option(i, i.ToString())), p.rows, v => Patch("rows", v), Tap.Kind.Plain, 70)));
            page.Children.Add(Page.Row("Close after applying", null, new Switch(p.autoClose, "Close after applying", v => Patch("autoClose", v))));
            page.Children.Add(Page.Row("Window animations", Look.Reduced ? "Off now, because animation effects are off in Windows." : null, new Switch(p.animations, "Window animations", v => Patch("animations", v))));
            page.Children.Add(Page.Row("Learn from use", "Recent and frequent items rise in the results. Exact names and aliases always come first.", new Switch(p.adaptive, "Learn from use", v => Patch("adaptive", v))));
            page.Children.Add(Page.Row("Effects and presets", counts.note ?? (counts.busy ? "Reading…" : counts.effects + " effects, " + counts.presets + " presets, " + counts.transitions + " transitions. Updates on its own."), new Tap("Refresh", Tap.Kind.Plain, () => Send("t", "refresh")) { IsEnabled = !counts.busy }));
            page.Children.Add(Page.Row("Other preset files", "Your Premiere presets are always included.", new Tap("Add…", Tap.Kind.Plain, () =>
            {
                var d = new Microsoft.Win32.OpenFileDialog { Filter = "Premiere presets (*.prfpset)|*.prfpset", Multiselect = true };
                if (d.ShowDialog(settings) == true) Send("t", "files", "add", d.FileNames);
            })));
            foreach (var f in p.files)
            {
                var file = f;
                var d = new DockPanel { Margin = new Thickness(12, 4, 0, 4), ToolTip = file };
                var x = Tap.Glyph("close", "Stop using this file", () => Send("t", "files", "remove", file));
                DockPanel.SetDock(x, Dock.Right);
                d.Children.Add(x);
                d.Children.Add(Look.Label(Path.GetFileName(file), 12, Look.Quiet));
                page.Children.Add(d);
            }
            Tap clear = null;
            clear = new Tap("Clear…", Tap.Kind.Plain, () =>
            {
                var m = Menus.Make();
                Menus.Add(m, "Clear Recent and Learned Ranking", () => Send("t", "clear", "what", "recent"));
                Menus.Add(m, "Clear Favorites", () => Send("t", "clear", "what", "favorites"));
                m.PlacementTarget = clear;
                m.IsOpen = true;
            });
            var n = index.Usage.favorites.Count;
            page.Children.Add(Page.Row("Recent and favorites", index.Usage.recent.Count + " recent, " + n + " favorite" + (n == 1 ? "" : "s") + ".", clear));
        }

        void Aliases(StackPanel page)
        {
            page.Children.Add(Page.Row("Aliases", "Type an alias in Quick Search to put its item first. You can also press Ctrl+K on any result.", new Tap("Add…", Tap.Kind.Plain, () => { settings.Close(); palette.Near = keys.Window; palette.Show(Native.Clock, Palette.Mode.Pick); })));
            string bad;
            if (problems.TryGetValue("alias", out bad)) { var t = Look.Note(bad, Look.Bad); t.Margin = new Thickness(0, 8, 0, 0); page.Children.Add(t); }
            if (index.Aliases.Count == 0) { var t = Look.Note("No aliases yet.", Look.Quiet, 12); t.Margin = new Thickness(0, 14, 0, 0); page.Children.Add(t); }
            foreach (var a in index.Aliases)
            {
                var alias = a;
                string kind;
                Index.Kinds.TryGetValue(Index.Category(alias.id), out kind);
                var d = new StackPanel { Orientation = Orientation.Horizontal };
                d.Children.Add(Page.Input(alias.alias, "Alias for " + alias.name, 100, v => Rename(alias, v)));
                d.Children.Add(Tap.Glyph("trash", "Remove alias " + alias.alias, () => Send("t", "alias", "id", alias.id, "alias", "", "was", alias.alias), 27));
                page.Children.Add(Page.Row(alias.name, alias.missing ? "Not found. It was renamed, deleted or its file was removed." : kind ?? "", d, alias.missing));
            }
        }

        void Rename(Alias a, string text)
        {
            text = text.Trim();
            if (text == a.alias) return;
            var key = Phrase.Fold(text);
            var other = index.Aliases.FirstOrDefault(x => x != a && Phrase.Fold(x.alias) == key);
            if (key.Length == 0) problems["alias"] = "Use at least one letter or number.";
            else if (other != null) problems["alias"] = "“" + text + "” already opens “" + other.name + "”.";
            else { problems.Remove("alias"); Send("t", "alias", "id", a.id, "alias", text, "was", a.alias); return; }
            settings.Dispatcher.BeginInvoke(new Action(settings.Render));
        }
    }

    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            if (args.Length < 2) return 2;
            Boot.Mark("main");
            Faults.Watch(Path.GetDirectoryName(Path.GetFullPath(args[0])));
            System.Windows.Media.RenderOptions.ProcessRenderMode = System.Windows.Interop.RenderMode.SoftwareOnly;
            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            Controller c = null;
            app.Startup += (s, e) => c = new Controller(args[0], args[1]);
            app.Run();
            GC.KeepAlive(c);
            return 0;
        }
    }
}
