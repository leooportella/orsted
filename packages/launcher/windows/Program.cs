using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using File = System.IO.File;
using Path = System.IO.Path;

namespace Orsted
{
    public sealed class HostApp { public string name = "", version = "", path = ""; }
    public sealed class ToolVersion { public string version = "", channel = "", date = "", notes = "", premiere = "", reason = "", page = ""; public List<string> known = new List<string>(); public bool compatible, installed, local; public double download; }
    public sealed class Tool
    {
        public string id = "", name = "", summary = "", icon = "", open = "", state = "", message = "", installed = "", latest = "", previous = "", notes = "", glyph = "", hint = "";
        public bool update, pinned, skipped, fresh;
        public List<ToolVersion> versions = new List<ToolVersion>();
        public bool Offers { get { return update && !skipped && !pinned; } }
    }
    public sealed class LauncherInfo { public string version = "", latest = "", notes = "", url = "", page = ""; public bool skipped, direct; }
    static class News
    {
        public static List<string> Points(string s) { return s.Split('\n').Select(x => x.Trim()).Where(x => x.Length > 0).Select(x => x.StartsWith("- ") ? x.Substring(2) : x).ToList(); }
        public static string Text(string s) { return s.Contains("- ") ? string.Join("\n", Points(s).Select(x => "•  " + x)) : s; }
    }
    public sealed class Snapshot
    {
        public LauncherInfo launcher = new LauncherInfo();
        public List<HostApp> hosts = new List<HostApp>();
        public List<Tool> tools = new List<Tool>();
        public bool running, checking, autoCheck, prereleases, keepData, detailed;
        public string banner = "", checkError = "", log = "";
        public double checkedAt, cache;
    }
    sealed class Work { public double Fraction; public string Text; }

    sealed class Client
    {
        readonly Process process;
        readonly Lines lines;
        readonly Dictionary<int, Action<string, object>> waiting = new Dictionary<int, Action<string, object>>();
        int count;
        public Snapshot State;
        public string Fatal;
        public bool Busy;
        public readonly Dictionary<string, Work> Works = new Dictionary<string, Work>();
        public readonly Dictionary<string, string> Errors = new Dictionary<string, string>(), Notes = new Dictionary<string, string>();
        public Action Changed = () => { };

        public Client()
        {
            var here = AppDomain.CurrentDomain.BaseDirectory;
            process = new Process { StartInfo = new ProcessStartInfo(Path.Combine(here, "orsted-core.exe"), "\"" + Path.Combine(here, "Packages") + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true } };
            try { process.Start(); } catch (Exception) { process = null; Fatal = "Orsted Launcher is damaged or was blocked. Download it again."; return; }
            lines = new Lines(process.StandardOutput.BaseStream, process.StandardInput.BaseStream, Dispatcher.CurrentDispatcher, Take, Ended);
        }

        void Ended()
        {
            if (Fatal == null) Fatal = "Orsted Launcher stopped working. Close and open it again.";
            foreach (var f in waiting.Values.ToList()) f("The change was interrupted. Open Orsted Launcher again.", null);
            waiting.Clear();
            Changed();
        }

        void Take(Dictionary<string, object> m)
        {
            Action<string, object> f;
            var id = (int)m.Number("id", -1);
            if (waiting.TryGetValue(id, out f)) { waiting.Remove(id); f(m.Text("error"), m.Get("result")); }
            var tool = m.Text("tool") ?? "";
            switch (m.Text("event"))
            {
                case "state": if (m.Child("state") != null) State = Json.To<Snapshot>(m["state"]); if (!string.IsNullOrEmpty(m.Text("fatal"))) Fatal = m.Text("fatal"); break;
                case "progress": if (Busy) { if (m.Number("fraction") >= 1) Works.Remove(tool); else Works[tool] = new Work { Fraction = m.Number("fraction"), Text = m.Text("text") }; } break;
                case "failed": Works.Remove(tool); Errors[tool] = m.Text("message"); break;
            }
            Changed();
        }

        public void Ask(string op, Dictionary<string, object> m = null, Action<string, object> done = null)
        {
            if (lines == null) return;
            m = m ?? Json.Of();
            m["id"] = ++count;
            m["op"] = op;
            if (done != null) waiting[count] = done;
            lines.Send(m);
        }

        public void Change(string op, Tool t, string version = "", string done = null, bool keep = true)
        {
            if (Busy) return;
            Busy = true;
            if (t == null) { Errors.Clear(); Notes.Clear(); } else { Errors.Remove(t.id); Notes.Remove(t.id); Works[t.id] = new Work { Text = op == "uninstall" ? "Removing" : "Starting" }; }
            var restart = State.running;
            Ask(op, Json.Of("tool", t == null ? "" : t.id, "version", version, "keepData", keep), (e, r) =>
            {
                Busy = false;
                Works.Clear();
                if (t == null) return;
                if (e != null) Errors[t.id] = e; else Notes[t.id] = done ?? (restart ? "Installed. Restart Premiere Pro, then " : "Installed. In Premiere Pro, ") + t.open;
            });
            Changed();
        }

        public void UpdateLauncher(Action leave)
        {
            if (Busy) return;
            Busy = true;
            Errors.Remove("launcher");
            Works["launcher"] = new Work { Text = "Starting" };
            Ask("updateLauncher", null, (e, r) =>
            {
                Busy = false;
                Works.Remove("launcher");
                if (e != null) Errors["launcher"] = e; else leave();
            });
            Changed();
        }

        public void Stop() { if (process == null) return; try { process.StandardInput.Close(); process.WaitForExit(15000); } catch (Exception) { } }
    }

    sealed class Sheet : Window
    {
        public Sheet(Window owner, string title, UIElement content, double width)
        {
            Owner = owner;
            Title = title;
            Width = width;
            SizeToContent = SizeToContent.Height;
            ResizeMode = ResizeMode.NoResize;
            ShowInTaskbar = false;
            WindowStartupLocation = WindowStartupLocation.CenterOwner;
            Background = Look.Background;
            FontFamily = Look.Font;
            UseLayoutRounding = true;
            Held.Watch(this);
            Look.Resources(Resources);
            Content = content;
            SourceInitialized += (s, e) => SettingsWindow.Dark(new WindowInteropHelper(this).Handle);
            PreviewKeyDown += (s, e) => { if (e.Key == Key.Escape || (e.Key == Key.W && Keyboard.Modifiers == ModifierKeys.Control)) { e.Handled = true; Close(); } };
        }
    }

    sealed class Main : Window
    {
        readonly Client core = new Client();
        readonly StackPanel body = new StackPanel();
        readonly TextBlock hosts = Look.Label("", 11, Look.Quiet), version = Look.Label("", 11, Look.Quiet);
        readonly Ellipse dot = new Ellipse { Width = 6, Height = 6, Margin = new Thickness(0, 0, 7, 0), VerticalAlignment = VerticalAlignment.Center };
        readonly Dictionary<string, Tuple<ProgressBar, TextBlock>> live = new Dictionary<string, Tuple<ProgressBar, TextBlock>>();
        Action refresh = () => { };
        string shown;
        bool asked;

        public Main()
        {
            Title = "Orsted Launcher";
            Width = 696;
            Height = 524;
            ResizeMode = ResizeMode.CanMinimize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            Background = Look.Background;
            FontFamily = Look.Font;
            UseLayoutRounding = true;
            Held.Watch(this);
            Look.Resources(Resources);
            var all = new DockPanel();
            var head = new DockPanel { Margin = new Thickness(20, 6, 14, 14) };
            var logo = new Image { Source = Look.Picture("logo.png"), Height = 50, Stretch = Stretch.Uniform };
            RenderOptions.SetBitmapScalingMode(logo, BitmapScalingMode.HighQuality);
            AutomationProperties.SetName(logo, "Orsted");
            var icons = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            icons.Children.Add(Tap.Glyph("settings", "Settings", Settings, 27));
            icons.Children.Add(Tap.Glyph("info", "About Orsted", About, 27));
            DockPanel.SetDock(icons, Dock.Right);
            DockPanel.SetDock(logo, Dock.Left);
            head.Children.Add(icons);
            head.Children.Add(logo);
            head.Children.Add(new Border());
            DockPanel.SetDock(head, Dock.Top);
            all.Children.Add(head);
            var line = Rule();
            DockPanel.SetDock(line, Dock.Top);
            all.Children.Add(line);
            var foot = new DockPanel { Height = 32, Margin = new Thickness(20, 0, 20, 0) };
            DockPanel.SetDock(version, Dock.Right);
            DockPanel.SetDock(dot, Dock.Left);
            foot.Children.Add(version);
            foot.Children.Add(dot);
            foot.Children.Add(hosts);
            var bottom = new Border { BorderBrush = Look.Rule, BorderThickness = new Thickness(0, 1, 0, 0), Child = foot };
            DockPanel.SetDock(bottom, Dock.Bottom);
            all.Children.Add(bottom);
            all.Children.Add(new ScrollViewer { Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Focusable = false });
            Content = all;
            SourceInitialized += (s, e) => SettingsWindow.Dark(new WindowInteropHelper(this).Handle);
            Activated += (s, e) => core.Ask("refresh");
            var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(4) };
            timer.Tick += (s, e) => { if (WindowState != WindowState.Minimized && !core.Busy && core.State != null && Process.GetProcessesByName("Adobe Premiere Pro").Length > 0 != core.State.running) core.Ask("refresh"); };
            timer.Start();
            Closing += (s, e) =>
            {
                if (core.Busy && MessageBox.Show(this, "An installation is in progress. If you close now, the change is undone and your tools stay as they were.\n\nClose anyway?", "Orsted Launcher", MessageBoxButton.YesNo, MessageBoxImage.None, MessageBoxResult.No) != MessageBoxResult.Yes) { e.Cancel = true; return; }
                core.Stop();
            };
            core.Changed = () => { if (asked) return; asked = true; Dispatcher.BeginInvoke(DispatcherPriority.DataBind, new Action(() => { asked = false; Draw(); refresh(); })); };
            Draw();
        }

        static Border Rule() { return new Border { Height = 1, Background = Look.Rule }; }
        static T At<T>(T e, double l, double t, double r, double b) where T : FrameworkElement { e.Margin = new Thickness(l, t, r, b); return e; }

        static Border Strip(string text, params Tap[] buttons)
        {
            var d = new DockPanel();
            foreach (var b in buttons.Reverse()) { DockPanel.SetDock(b, Dock.Right); d.Children.Add(At(b, 7, 0, 0, 0)); }
            var t = Look.Note(text, Look.Ink, 12);
            d.Children.Add(t);
            return new Border { Background = Look.Raised, Padding = new Thickness(20, 8, 20, 8), Child = d };
        }

        void Draw()
        {
            var s = core.State;
            foreach (var w in core.Works) { Tuple<ProgressBar, TextBlock> p; if (live.TryGetValue(w.Key, out p)) { p.Item1.Value = w.Value.Fraction; p.Item2.Text = w.Value.Text; } }
            var sign = Json.Write(new object[] { s, core.Fatal, core.Busy, core.Errors, core.Notes, core.Works.Select(w => w.Key + (w.Value.Text == "Downloading")).ToList() });
            if (sign == shown) return;
            shown = sign;
            body.Children.Clear();
            live.Clear();
            if (core.Fatal != null) { var t = Look.Note(core.Fatal, Look.Bad, 12); t.TextAlignment = TextAlignment.Center; body.Children.Add(At(t, 20, 130, 20, 0)); return; }
            if (s == null) return;
            if (s.banner.Length > 0) body.Children.Add(Strip(s.banner));
            if (s.launcher.latest.Length > 0 && !s.launcher.skipped)
                body.Children.Add(Newer(s.launcher));
            var n = s.tools.Count(t => t.Offers && t.state == "installed");
            if (n > 1) body.Children.Add(Strip(n + " updates are available.", new Tap("Update All", Tap.Kind.Primary, () => core.Change("updateAll", null)) { IsEnabled = !core.Busy }));
            foreach (var t in s.tools) { body.Children.Add(Row(t)); body.Children.Add(Rule()); }
            dot.Fill = s.hosts.Count == 0 ? Look.Warn : Look.Quiet;
            hosts.Text = s.hosts.Count == 0 ? "Premiere Pro was not found. Tools can still be installed." : "Premiere Pro " + string.Join(", ", s.hosts.Select(h => h.version)) + " found" + (s.running ? ", running" : "");
            version.Text = s.launcher.version;
        }

        UIElement Newer(LauncherInfo l)
        {
            Work work;
            string error;
            core.Errors.TryGetValue("launcher", out error);
            if (core.Works.TryGetValue("launcher", out work))
            {
                var b = new ProgressBar { Height = 4, Width = 180, Maximum = 1, Value = work.Fraction, Foreground = Look.Ink, Background = Look.Hover, BorderThickness = new Thickness(0), VerticalAlignment = VerticalAlignment.Center };
                AutomationProperties.SetName(b, "Orsted Launcher progress");
                var text = Look.Note(work.Text, Look.Ink, 12);
                live["launcher"] = Tuple.Create(b, text);
                var d = new DockPanel();
                if (work.Text == "Downloading") { var c = At(new Tap("Cancel", Tap.Kind.Plain, () => core.Ask("cancel")), 7, 0, 0, 0); DockPanel.SetDock(c, Dock.Right); d.Children.Add(c); }
                DockPanel.SetDock(b, Dock.Right);
                d.Children.Add(b);
                var name = Look.Label("Orsted Launcher " + l.latest + ": ", 12, Look.Ink);
                d.Children.Add(name);
                d.Children.Add(text);
                return new Border { Background = Look.Raised, Padding = new Thickness(20, 8, 20, 8), MinHeight = 43, Child = d };
            }
            var buttons = new List<Tap> { new Tap("Notes", Tap.Kind.Plain, () => Text("Orsted Launcher", l.latest, l.notes, l.page)), new Tap("Skip", Tap.Kind.Plain, () => core.Ask("skip", Json.Of("tool", "launcher", "version", l.latest)), "Skip Orsted Launcher " + l.latest) };
            if (!l.direct || error != null) buttons.Add(new Tap("Download", l.direct ? Tap.Kind.Plain : Tap.Kind.Primary, () => { if (l.url.StartsWith("https://github.com/")) Look.Open(l.url); }));
            if (l.direct) buttons.Add(new Tap(error == null ? "Update" : "Try again", Tap.Kind.Primary, () => core.UpdateLauncher(Close), "Update Orsted Launcher") { IsEnabled = !core.Busy });
            return Strip(error ?? "Orsted Launcher " + l.version + " → " + l.latest + ". It reopens by itself. Your tools and settings stay as they are.", buttons.ToArray());
        }

        static System.Windows.Shapes.Path Picture(Tool t)
        {
            if (t.glyph.Length > 0)
                try
                {
                    var p = Look.Icon("info", 21, Look.Ink);
                    p.Data = Geometry.Parse("M0 0 M16 16 " + t.glyph);
                    return p;
                }
                catch (Exception) { }
            return Look.Icon(t.icon == "download" ? "arrow" : Look.Icons.ContainsKey(t.icon) ? t.icon : "info", 21, Look.Ink);
        }

        UIElement What(Tool t)
        {
            var all = News.Points(t.notes);
            var s = new StackPanel { Margin = new Thickness(0, 6, 0, 0) };
            s.Children.Add(Look.Label("What's new", 11.5, Look.Ink, FontWeights.Medium));
            foreach (var x in all.Take(4))
            {
                var d = new DockPanel { Margin = new Thickness(0, 2, 0, 0) };
                d.Children.Add(Look.Label("•  ", 11.5, Look.Quiet));
                d.Children.Add(Look.Note(x, Look.Quiet));
                s.Children.Add(d);
            }
            var v = t.versions.FirstOrDefault(x => x.version == t.latest);
            if (v != null)
            {
                var link = new System.Windows.Documents.Hyperlink(new System.Windows.Documents.Run(all.Count > 4 ? "All " + all.Count + " changes" : "Release notes")) { Foreground = Look.Ink, FocusVisualStyle = null };
                link.Click += (o, e) => Text(t.name, v.version, v.notes, v.page);
                AutomationProperties.SetName(link, "Release notes of " + t.name + " " + v.version);
                var line = Look.Note("", Look.Ink);
                line.Inlines.Add(link);
                line.Margin = new Thickness(0, 3, 0, 0);
                s.Children.Add(line);
            }
            return s;
        }

        UIElement Row(Tool t)
        {
            Work work;
            string error, note;
            core.Works.TryGetValue(t.id, out work);
            core.Errors.TryGetValue(t.id, out error);
            core.Notes.TryGetValue(t.id, out note);
            var d = new DockPanel { Margin = new Thickness(20, 16, 20, 16), LastChildFill = true };
            var icon = Picture(t);
            icon.HorizontalAlignment = HorizontalAlignment.Center;
            icon.VerticalAlignment = VerticalAlignment.Center;
            d.Children.Add(new Border { Width = 42, Height = 42, CornerRadius = new CornerRadius(8), Background = Look.Raised, BorderBrush = Look.Rule, BorderThickness = new Thickness(1), Child = icon, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 0, 14, 0) });
            var buttons = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Top };
            Action<Tap> add = b => { b.IsEnabled = work != null || !core.Busy; buttons.Children.Add(At(b, 7, 0, 0, 0)); };
            if (work != null) { if (work.Text == "Downloading") add(new Tap("Cancel", Tap.Kind.Plain, () => core.Ask("cancel"))); }
            else
            {
                var current = t.versions.Any(v => v.installed);
                if (t.state == "none") add(new Tap(error == null ? "Install" : "Try again", Tap.Kind.Primary, () => core.Change("install", t), "Install " + t.name));
                else if (t.state == "damaged") add(new Tap(error == null ? "Repair" : "Try again", Tap.Kind.Primary, () => core.Change("repair", t, current ? t.installed : ""), "Repair " + t.name));
                else if (t.state == "incompatible") add(new Tap("Check again", Tap.Kind.Plain, () => core.Ask("refresh")));
                else if (t.Offers) add(new Tap(error == null ? "Update" : "Try again", Tap.Kind.Primary, () => core.Change("install", t, t.latest), "Update " + t.name));
                else add(new Tap("Uninstall", Tap.Kind.Plain, () => Remove(t), "Uninstall " + t.name));
                Tap more = null;
                more = Tap.Glyph("more", "More for " + t.name, () => More(t, more), 27);
                add(more);
            }
            DockPanel.SetDock(buttons, Dock.Right);
            d.Children.Add(buttons);
            var s = new StackPanel();
            var top = new StackPanel { Orientation = Orientation.Horizontal };
            top.Children.Add(Look.Label(t.name, 13, Look.Ink, FontWeights.SemiBold));
            var state = work != null ? Tuple.Create(work.Text, Look.Ink) : error != null ? Tuple.Create("Error", Look.Bad) : t.state == "installed" ? (t.Offers ? Tuple.Create("Update available", Look.Warn) : Tuple.Create(t.pinned ? "Installed, pinned" : "Installed", Look.Ok)) : t.state == "damaged" ? Tuple.Create("Needs repair", Look.Bad) : t.state == "incompatible" ? Tuple.Create("Incompatible", Look.Bad) : t.fresh ? Tuple.Create("New", Look.Ink) : Tuple.Create("Not installed", Look.Quiet);
            top.Children.Add(new Ellipse { Width = 6, Height = 6, Fill = state.Item2, Margin = new Thickness(9, 1, 5, 0), VerticalAlignment = VerticalAlignment.Center });
            var status = Look.Label(state.Item1, 11, state.Item2);
            top.Children.Add(status);
            s.Children.Add(top);
            s.Children.Add(At(Look.Note(t.summary, Look.Quiet, 12), 0, 3, 0, 0));
            s.Children.Add(At(Look.Label(t.installed.Length == 0 ? "Version " + t.latest : t.update ? t.installed + " → " + t.latest : "Version " + t.installed, 11, Look.Quiet), 0, 3, 0, 0));
            if (work != null)
            {
                var b = new ProgressBar { Height = 4, Maximum = 1, Value = work.Fraction, Foreground = Look.Ink, Background = Look.Hover, BorderThickness = new Thickness(0) };
                AutomationProperties.SetName(b, t.name + " progress");
                live[t.id] = Tuple.Create(b, status);
                s.Children.Add(At(b, 0, 8, 0, 0));
            }
            else
            {
                var text = error ?? note ?? (t.message.Length > 0 ? t.message : t.hint);
                if (text.Length > 0) s.Children.Add(At(Look.Note(text, error != null ? Look.Bad : note != null ? Look.Quiet : t.message.Length > 0 ? Look.Bad : Look.Warn), 0, 5, 0, 0));
                if (t.Offers && t.state == "installed" && t.notes.Length > 0) s.Children.Add(What(t));
            }
            d.Children.Add(s);
            return d;
        }

        void More(Tool t, Tap from)
        {
            var m = Menus.Make();
            Menus.Add(m, "Versions…", () => Versions(t.id));
            var v = t.versions.FirstOrDefault(x => t.update ? x.version == t.latest : x.installed) ?? t.versions.FirstOrDefault();
            if (v != null) Menus.Add(m, "Release Notes", () => Text(t.name, v.version, v.notes, v.page));
            if (t.installed.Length > 0)
            {
                Menus.Rule(m);
                if (t.update) Menus.Add(m, (t.skipped ? "Stop Skipping " : "Skip Version ") + t.latest, () => core.Ask("skip", Json.Of("tool", t.id, "version", t.skipped ? "" : t.latest)));
                Menus.Add(m, t.pinned ? "Unpin Version" : "Pin Version " + t.installed, () => core.Ask("pin", Json.Of("tool", t.id, "version", t.pinned ? "" : t.installed)));
                if (t.previous.Length > 0) Menus.Add(m, "Restore Version " + t.previous, () => core.Change("rollback", t, "", "Version " + t.previous + " is back."));
                if (t.versions.Any(x => x.installed)) Menus.Add(m, "Repair", () => core.Change("repair", t, t.installed));
                Menus.Rule(m);
                Menus.Add(m, "Uninstall…", () => Remove(t));
            }
            m.PlacementTarget = from;
            m.Placement = PlacementMode.Bottom;
            m.IsOpen = true;
        }

        void Remove(Tool t)
        {
            var keep = core.State.keepData;
            var page = new StackPanel { Margin = new Thickness(20, 16, 20, 18) };
            page.Children.Add(Look.Note(keep ? "Your settings are kept. Downloaded media, effects and keyframes in your projects stay as they are." : "Settings, download history and saved tracking paths are also deleted. Downloaded media, effects and keyframes in your projects stay as they are.", Look.Quiet, 12));
            var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right, Margin = new Thickness(0, 16, 0, 0) };
            Sheet w = null;
            row.Children.Add(new Tap("Cancel", Tap.Kind.Plain, () => w.Close()));
            row.Children.Add(At(new Tap("Uninstall", Tap.Kind.Primary, () => { w.Close(); core.Change("uninstall", t, "", keep ? "Uninstalled. Your settings were kept." : "Uninstalled.", keep); }), 7, 0, 0, 0));
            page.Children.Add(row);
            w = new Sheet(this, "Uninstall " + t.name + "?", page, 440);
            w.ShowDialog();
        }

        static ScrollViewer Scroll(UIElement e, double height) { return new ScrollViewer { Content = e, Height = height, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Focusable = false }; }

        void Text(string name, string v, string text, string page)
        {
            var s = new StackPanel();
            var note = Look.Note(text.Length == 0 ? "No notes for this version." : News.Text(text), Look.Quiet, 12);
            note.LineHeight = 19;
            s.Children.Add(Scroll(At(note, 20, 18, 20, 18), 240));
            if (page.StartsWith("https://github.com/")) { var b = At(new Tap("Open on GitHub", Tap.Kind.Plain, () => Look.Open(page)), 20, 0, 20, 16); b.HorizontalAlignment = HorizontalAlignment.Left; s.Children.Add(b); }
            new Sheet(this, name + " " + v, s, 480).ShowDialog();
        }

        void About() { new Sheet(this, "About Orsted", At(Page.About("Orsted Launcher", core.State == null ? "" : core.State.launcher.version, Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "THIRD_PARTY_NOTICES.md")), 22, 14, 22, 14), 470).ShowDialog(); }

        void Versions(string id)
        {
            var list = new StackPanel();
            var page = new StackPanel();
            page.Children.Add(Scroll(list, 340));
            page.Children.Add(At(Look.Note("Your settings are backed up before every change. Restore them with the version they belong to.", Look.Quiet, 11), 20, 10, 20, 12));
            var t = core.State.tools.First(x => x.id == id);
            var w = new Sheet(this, t.name + " versions", page, 560);
            foreach (var x in t.versions)
            {
                var v = x;
                var d = new DockPanel { Margin = new Thickness(20, 12, 20, 12) };
                var b = new Tap(v.installed ? "Reinstall" : "Install", Tap.Kind.Plain, () => { w.Close(); core.Change(v.installed ? "repair" : "install", t, v.version); }, (v.installed ? "Reinstall " : "Install ") + v.version) { IsEnabled = v.compatible && !core.Busy, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(14, 0, 0, 0) };
                DockPanel.SetDock(b, Dock.Right);
                d.Children.Add(b);
                var s = new StackPanel();
                var top = new StackPanel { Orientation = Orientation.Horizontal };
                top.Children.Add(Look.Label(v.version, 12.5, Look.Ink, FontWeights.SemiBold));
                if (v.installed || v.version == t.latest) top.Children.Add(At(Look.Label(v.installed ? "Installed" : "Latest", 11, v.installed ? Look.Ok : Look.Quiet), 8, 1, 0, 0));
                s.Children.Add(top);
                s.Children.Add(At(Look.Note(string.Join("  ·  ", new[] { v.date, v.channel == "stable" ? "" : v.channel == "rc" ? "Release candidate" : "Beta", "Premiere Pro " + v.premiere + " or later", v.download > 0 && !v.installed ? Size(v.download) + " to download" : "" }.Where(z => z.Length > 0)), Look.Quiet, 11), 0, 3, 0, 0));
                if (v.notes.Length > 0) s.Children.Add(At(Look.Note(News.Text(v.notes), Look.Quiet), 0, 3, 0, 0));
                foreach (var k in v.known ?? new List<string>()) s.Children.Add(At(Look.Note(k, Look.Warn), 0, 3, 0, 0));
                if (!v.compatible) s.Children.Add(At(Look.Note(v.reason + ".", Look.Bad), 0, 3, 0, 0));
                d.Children.Add(s);
                list.Children.Add(d);
                list.Children.Add(Rule());
            }
            w.ShowDialog();
        }

        static string Size(double n) { return n >= 1 << 30 ? (n / (1 << 30)).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " GB" : Math.Ceiling(n / (1 << 20)) + " MB"; }

        static string Ago(double at)
        {
            var m = (DateTimeOffset.UtcNow.ToUnixTimeSeconds() - at) / 60;
            Func<double, string, string> say = (n, u) => Math.Floor(n) + " " + u + (Math.Floor(n) == 1 ? "" : "s") + " ago.";
            return at == 0 ? "Not checked yet." : "Last checked " + (m < 1 ? "now." : m < 60 ? say(m, "minute") : m < 1440 ? say(m / 60, "hour") : say(m / 1440, "day"));
        }

        void Settings()
        {
            if (core.State == null) return;
            var page = new StackPanel();
            var cleared = "";
            Action<string, bool> set = (k, v) => core.Ask("set", Json.Of("tool", k, "value", v));
            Action fill = () =>
            {
                var s = core.State;
                page.Children.Clear();
                Action<string, string, UIElement, bool> add = (title, note, c, bad) => page.Children.Add(Page.Row(title, note, c, bad));
                add("Updates", s.checking ? "Checking…" : s.checkError.Length > 0 ? s.checkError : Ago(s.checkedAt), new Tap("Check Now", Tap.Kind.Plain, () => core.Ask("check", Json.Of("value", true))) { IsEnabled = !s.checking && !core.Busy }, !s.checking && s.checkError.Length > 0);
                add("Check when the Launcher opens", "Nothing is installed without your click.", new Switch(s.autoCheck, "Check when the Launcher opens", v => set("autoCheck", v)), false);
                add("Offer pre-release versions", "Newer, less tested.", new Switch(s.prereleases, "Offer pre-release versions", v => set("prereleases", v)), false);
                add("Keep settings when uninstalling", "Preferences, favorites, download history and saved tracking paths stay on this computer.", new Switch(s.keepData, "Keep settings when uninstalling", v => set("keepData", v)), false);
                add("Saved packages", cleared.Length > 0 ? cleared : s.cache > 0 ? Size(s.cache) + ". Used to repair and to restore the previous version." : "None.", new Tap("Clear", Tap.Kind.Plain, () => core.Ask("clearCache", null, (e, r) => cleared = e ?? "Freed " + r + ". Installed tools were not changed.")) { IsEnabled = s.cache > 0 && !core.Busy }, false);
                var two = new StackPanel { Orientation = Orientation.Horizontal };
                two.Children.Add(new Tap("Show Log", Tap.Kind.Plain, () => Look.Reveal(s.log)) { IsEnabled = File.Exists(s.log) });
                two.Children.Add(At(new Tap(exporting ? "Exporting…" : "Export Diagnostics…", Tap.Kind.Plain, Export) { IsEnabled = !exporting }, 6, 0, 0, 0));
                add("Diagnostic report", exporting ? "Checking the installed tools. This can take two minutes." : "One ZIP file with versions, logs and a quick check of each tool. You can read it before sharing. No projects, media, links or credentials.", two, false);
                add("Detailed logs", "Records more while you reproduce a problem. Restart Premiere Pro after changing it.", new Switch(s.detailed, "Detailed logs", v => set("detailed", v)), false);
            };
            fill();
            refresh = fill;
            new Sheet(this, "Settings", At(page, 20, 6, 20, 12), 520).ShowDialog();
            refresh = () => { };
        }

        bool exporting;

        void Export()
        {
            var d = new Microsoft.Win32.SaveFileDialog { FileName = "Orsted diagnostics.zip", Filter = "ZIP (*.zip)|*.zip", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory) };
            if (d.ShowDialog(this) != true) return;
            exporting = true;
            refresh();
            core.Ask("report", Json.Of("path", d.FileName), (e, r) => { exporting = false; refresh(); if (e == null) Look.Reveal(d.FileName); else MessageBox.Show(this, e, "Orsted Launcher"); });
        }
    }

    static class Program
    {
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int n);

        [STAThread]
        static int Main()
        {
            bool first;
            using (var one = new System.Threading.Mutex(true, "Local\\OrstedLauncher", out first))
            {
                if (!first) { var h = FindWindow(null, "Orsted Launcher"); if (h != IntPtr.Zero) { if (Native.IsIconic(h)) ShowWindow(h, 9); Native.Focus(h); } return 0; }
                var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Orsted");
                Directory.CreateDirectory(data);
                Faults.Watch(data);
                RenderOptions.ProcessRenderMode = RenderMode.SoftwareOnly;
                var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
                app.Startup += (s, e) => { app.MainWindow = new Main(); app.MainWindow.Show(); };
                app.Run();
                return 0;
            }
        }
    }
}
