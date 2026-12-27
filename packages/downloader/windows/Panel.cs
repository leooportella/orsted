using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Orsted
{
    static class Words
    {
        static KeyValuePair<T, string> Of<T>(T k, string v) { return new KeyValuePair<T, string>(k, v); }
        public static readonly KeyValuePair<string, string>[] Formats = { Of("mp4", "MP4"), Of("prores", "ProRes MOV"), Of("original", "Original") }, Audio = { Of("wav", "WAV"), Of("mp3", "MP3"), Of("m4a", "M4A"), Of("original", "Original") };
        public static readonly KeyValuePair<int, string>[] Sizes = { Of(0, "Best available"), Of(2160, "2160p"), Of(1440, "1440p"), Of(1080, "1080p"), Of(720, "720p"), Of(480, "480p") };

        public static string Size(double n)
        {
            var u = new[] { "bytes", "KB", "MB", "GB", "TB" };
            var i = 0;
            while (n >= 1024 && i < 4) { n /= 1024; i++; }
            return n.ToString(i < 2 || n >= 100 ? "0" : "0.0", CultureInfo.InvariantCulture) + " " + u[i];
        }

        static string Percent(double? p) { return p == null ? "" : "  " + (int)(p.Value * 100) + "%"; }

        public static string About(About a)
        {
            var l = new List<string> { a.source };
            if (a.duration > 0) l.Add(Timecode.Text(Math.Round(a.duration), false));
            if (a.hasVideo && a.sizes.Count > 0) l.Add("up to " + a.sizes[0] + "p" + (a.fps > 0 ? " " + Math.Round(a.fps) + " fps" : "")); else if (a.hasSound) l.Add(a.sound);
            return string.Join("  ·  ", l);
        }

        public static string Planned(Plan p, Choice c, bool whole)
        {
            var l = new List<string>();
            if (!string.IsNullOrEmpty(p.note)) l.Add(p.note);
            if (c.mode == "audio") { if (p.summary != null) l.Add("Original sound is " + p.summary + "." + (c.audioFormat == "wav" ? " WAV does not improve it." : "")); }
            else if (p.converts == true) l.Add(c.format == "prores" ? "Converted to ProRes on this computer." : "Converted to H.264 on this computer.");
            if (whole && p.bytes > 0) l.Add("About " + Size(p.bytes.Value) + " to download.");
            return string.Join(" ", l);
        }

        public static string Stage(Job j)
        {
            switch (j.state)
            {
                case "waiting": return "Waiting";
                case "preparing": return "Reading media";
                case "downloading": return "Downloading" + Percent(j.progress) + (j.speed > 0 ? "  " + Size(j.speed.Value) + "/s" : "");
                case "processing": return "Processing" + Percent(j.progress);
                case "saving": return "Saving";
                case "canceled": return "Canceled";
                case "failed": return j.error == null ? "Failed" : j.error.message;
            }
            switch (j.Import)
            {
                case "importing": return "Importing into Premiere";
                case "imported": return (j.reused ? "Existing file imported" : "Imported") + (string.IsNullOrEmpty(j.import.message) ? "" : " to " + j.import.message);
                case "later": case "failed": return "Saved, not imported. " + j.import.message;
            }
            return j.reused ? "Already downloaded" : "Saved";
        }

        public static string When(string s)
        {
            DateTimeOffset d;
            if (!DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.None, out d)) return "";
            var t = d.LocalDateTime;
            var c = CultureInfo.GetCultureInfo("en-US");
            var days = (DateTime.Today - t.Date).Days;
            return (days == 0 ? "Today" : days == 1 ? "Yesterday" : t.ToString("MMM d, yyyy", c)) + " at " + t.ToString("h:mm tt", c);
        }
    }

    sealed class Bar : Grid
    {
        readonly Border fill = new Border { CornerRadius = new CornerRadius(1.5), Background = Look.Text, HorizontalAlignment = HorizontalAlignment.Left };
        double? value;

        public Bar()
        {
            Height = 3;
            Margin = new Thickness(0, 5, 0, 0);
            Children.Add(new Border { CornerRadius = new CornerRadius(1.5), Background = Look.Picked });
            Children.Add(fill);
            SizeChanged += (s, e) => Set(value);
        }

        public void Set(double? v)
        {
            value = v;
            fill.Opacity = v == null ? 0.4 : 1;
            fill.Width = v == null ? ActualWidth : Math.Min(ActualWidth, Math.Max(3, ActualWidth * v.Value));
            AutomationProperties.SetName(this, v == null ? "In progress" : (int)(v.Value * 100) + " percent");
        }
    }

    sealed class RangeBar : FrameworkElement
    {
        double low, high = 1;
        int grab;
        public Action<double, double> Change = (a, b) => { };

        public RangeBar() { Height = 20; Margin = new Thickness(10, 0, 10, 0); Focusable = false; }
        public void Set(double a, double b) { if (a == low && b == high) return; low = a; high = b; InvalidateVisual(); }
        double X(double v) { return 6 + v * (ActualWidth - 12); }

        protected override void OnRender(DrawingContext d)
        {
            var y = ActualHeight / 2;
            d.DrawRectangle(Look.Clear, null, new Rect(RenderSize));
            d.DrawRoundedRectangle(Look.Edge, null, new Rect(6, y - 1.5, Math.Max(0, ActualWidth - 12), 3), 1.5, 1.5);
            d.DrawRectangle(Look.Text, null, new Rect(X(low), y - 1.5, Math.Max(0, X(high) - X(low)), 3));
            foreach (var v in new[] { low, high }) d.DrawRoundedRectangle(Brushes.White, null, new Rect(X(v) - 3, y - 8, 6, 16), 3, 3);
        }

        void Move(MouseEventArgs e)
        {
            var v = Math.Max(0, Math.Min(1, (e.GetPosition(this).X - 6) / Math.Max(1, ActualWidth - 12)));
            if (grab == 0) grab = Math.Abs(v - low) < Math.Abs(v - high) || (low == high && v < low) ? 1 : 2;
            if (grab == 1) low = Math.Min(v, high); else high = Math.Max(v, low);
            InvalidateVisual();
            Change(low, high);
        }

        protected override void OnMouseLeftButtonDown(MouseButtonEventArgs e) { CaptureMouse(); grab = 0; Move(e); e.Handled = true; }
        protected override void OnMouseMove(MouseEventArgs e) { if (IsMouseCaptured) Move(e); }
        protected override void OnMouseLeftButtonUp(MouseButtonEventArgs e) { ReleaseMouseCapture(); e.Handled = true; }
    }

    sealed class Slot : Border
    {
        string sign;
        public void Put(string signature, Func<UIElement> make, double gap = 11)
        {
            if (signature == sign) return;
            sign = signature;
            Child = signature == null ? null : make();
            Visibility = Child == null ? Visibility.Collapsed : Visibility.Visible;
            Margin = new Thickness(0, Child == null ? 0 : gap, 0, 0);
        }
    }

    sealed class JobRow : StackPanel
    {
        readonly TextBlock title = Look.Label("", 12.5, Look.Text, FontWeights.Medium), state = Look.Note("", Look.Muted), note = Look.Note("", Look.Muted);
        readonly StackPanel buttons = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(8, 0, 0, 0) };
        readonly Bar bar = new Bar();
        string sign;

        public JobRow()
        {
            Margin = new Thickness(0, 7, 0, 7);
            var d = new DockPanel();
            DockPanel.SetDock(buttons, Dock.Right);
            d.Children.Add(buttons);
            var s = new StackPanel();
            s.Children.Add(title);
            s.Children.Add(state);
            s.Children.Add(note);
            d.Children.Add(s);
            Children.Add(d);
            Children.Add(bar);
        }

        public void Fill(Model m, Job j)
        {
            title.Text = j.title.Length == 0 ? j.source : j.title;
            state.Text = Words.Stage(j);
            state.Foreground = j.state == "failed" || j.Import == "failed" || j.Import == "later" ? Look.Warn : Look.Muted;
            note.Text = j.note ?? "";
            note.Visibility = j.state == "saved" && note.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            bar.Visibility = j.Active && j.state != "waiting" ? Visibility.Visible : Visibility.Collapsed;
            bar.Set(j.progress);
            var next = (j.Active ? j.state == "saving" ? "saving" : "active" : j.state) + j.Import + j.path;
            if (next == sign) return;
            sign = next;
            buttons.Children.Clear();
            Action<UIElement> add = e => { ((FrameworkElement)e).Margin = new Thickness(4, 0, 0, 0); buttons.Children.Add(e); };
            if (j.Active) { if (j.state != "saving") add(Tap.Glyph("close", "Cancel", () => m.Cancel(j.id))); return; }
            if (j.state == "failed" || j.state == "canceled") add(new Tap("Retry", Tap.Kind.Soft, () => m.Retry(j.id), null, 22));
            if (j.path != null)
            {
                if (j.Import != "imported" && j.Import != "importing") add(new Tap(j.import == null ? "Import" : "Retry Import", Tap.Kind.Soft, () => m.Bring(j), null, 22));
                add(Tap.Glyph("folder", "Show in File Explorer", () => Look.Reveal(j.path)));
                add(Tap.Glyph("copy", "Copy file path", () => Orsted.Clip.Write(j.path)));
            }
            if (j.Import != "importing") add(Tap.Glyph("close", "Remove from this list", () => m.Drop(j.id)));
        }
    }

    sealed class Panel
    {
        public const double Width = 460;
        public readonly Floating Window = new Floating(true, 14);
        readonly Model model;
        readonly TextBox link = Box(14, HorizontalAlignment.Left), start = Box(12, HorizontalAlignment.Center), end = Box(12, HorizontalAlignment.Center);
        readonly TextBlock ghost = Look.Label("", 14, Look.Faint), trimNote = Look.Label("", 11.5, Look.Muted);
        readonly RangeBar range = new RangeBar();
        readonly StackPanel body = new StackPanel { Width = Width - 2, Background = Look.Clear }, main = new StackPanel(), trim = new StackPanel { Margin = new Thickness(0, 11, 0, 0) };
        readonly Slot header = new Slot(), clear = new Slot(), hint = new Slot(), collection = new Slot(), preview = new Slot(), many = new Slot(), controls = new Slot(), status = new Slot(), welcome = new Slot(), waiting = new Slot(), history = new Slot();
        readonly StackPanel rows = new StackPanel();
        readonly ScrollViewer jobs;
        readonly Border rule = new Border { Height = 1, Background = Look.Line, Margin = new Thickness(0, 11, 0, 4) };
        readonly Dictionary<string, JobRow> shown = new Dictionary<string, JobRow>();
        bool quiet, asked;
        double left, top, began;

        public readonly List<double> Samples = new List<double>();
        public bool Visible { get; private set; }
        public IntPtr Near;
        public Action<string> OpenSettings = t => { };
        public Action<Spot> Moved = s => { };
        public Action Release = () => { };

        static TextBox Box(double size, HorizontalAlignment align)
        {
            var f = new FrameworkElementFactory(typeof(ScrollViewer)) { Name = "PART_ContentHost" };
            f.SetValue(ScrollViewer.HorizontalScrollBarVisibilityProperty, ScrollBarVisibility.Hidden);
            f.SetValue(ScrollViewer.VerticalScrollBarVisibilityProperty, ScrollBarVisibility.Hidden);
            f.SetValue(UIElement.FocusableProperty, false);
            return new TextBox { FontSize = size, FontFamily = Look.Font, Background = Brushes.Transparent, BorderThickness = new Thickness(0), Foreground = Look.Text, CaretBrush = Look.Text, FocusVisualStyle = null, VerticalAlignment = VerticalAlignment.Center, HorizontalContentAlignment = align, Padding = new Thickness(0), ContextMenu = null, Template = new ControlTemplate(typeof(TextBox)) { VisualTree = f } };
        }

        static ScrollViewer Scroll(UIElement e, double max) { return new ScrollViewer { Content = e, MaxHeight = max, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Focusable = false }; }
        static TextBlock Gap(TextBlock t, double y) { t.Margin = new Thickness(0, y, 0, 0); return t; }

        public Panel(Model model)
        {
            this.model = model;
            Window.Title = "Orsted Downloader";
            Window.Width = Width + Floating.Margins * 2;
            var surface = Window.Surface;
            var shade = (FrameworkElement)((Grid)Window.Content).Children[0];
            surface.VerticalAlignment = shade.VerticalAlignment = VerticalAlignment.Top;
            surface.Height = 130;
            surface.ClipToBounds = true;
            surface.SizeChanged += (s, e) => shade.Height = surface.ActualHeight;
            var canvas = new Canvas();
            canvas.Children.Add(body);
            surface.Child = canvas;
            body.SizeChanged += (s, e) => { if (e.HeightChanged) Fit(e.NewSize.Height + 2); };
            AutomationProperties.SetName(link, "Paste a link");
            AutomationProperties.SetName(start, "Start");
            AutomationProperties.SetName(end, "End");

            var field = new DockPanel { Margin = new Thickness(11, 0, 6, 0), LastChildFill = true };
            var paste = new Tap("Paste", Tap.Kind.Soft, Paste, null, 22) { VerticalAlignment = VerticalAlignment.Center };
            DockPanel.SetDock(paste, Dock.Right);
            DockPanel.SetDock(clear, Dock.Right);
            clear.VerticalAlignment = VerticalAlignment.Center;
            var type = new Grid();
            ghost.IsHitTestVisible = false;
            ghost.Margin = new Thickness(2, 0, 0, 0);
            type.Children.Add(ghost);
            type.Children.Add(link);
            field.Children.Add(paste);
            field.Children.Add(clear);
            field.Children.Add(type);
            main.Children.Add(new Border { Height = 36, CornerRadius = new CornerRadius(9), Background = Look.Well, BorderBrush = Look.Line, BorderThickness = new Thickness(1), Child = field, Margin = new Thickness(0, 11, 0, 0) });

            var line = new DockPanel();
            Func<TextBox, Border> well = b => new Border { Width = 82, Height = 26, CornerRadius = new CornerRadius(6), Background = Look.Well, Child = b };
            var a = well(start);
            var z = well(end);
            DockPanel.SetDock(a, Dock.Left);
            DockPanel.SetDock(z, Dock.Right);
            line.Children.Add(a);
            line.Children.Add(z);
            line.Children.Add(range);
            trim.Children.Add(line);
            trim.Children.Add(Gap(trimNote, 6));

            jobs = Scroll(rows, 250);
            foreach (var e in new UIElement[] { hint, collection, preview, many, controls, trim, status, welcome, rule, jobs, waiting }) main.Children.Add(e);
            var inside = new StackPanel { Margin = new Thickness(14, 10, 14, 14) };
            inside.Children.Add(header);
            inside.Children.Add(main);
            inside.Children.Add(history);
            body.Children.Add(inside);

            link.TextChanged += (s, e) => { ghost.Visibility = link.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed; if (!quiet) model.Typed(link.Text); };
            foreach (var b in new[] { start, end }) b.TextChanged += (s, e) => { if (quiet) return; model.Start = start.Text; model.End = end.Text; model.Replan(); Ask(); };
                        range.Change = (x, y) =>
            {
                var d = model.Duration;
                var step = d > 600 ? 1.0 : 0.1;
                Func<double, string> at = v => Timecode.Text(Math.Round(v * d / step) * step);
                model.Start = at(x);
                model.End = y >= 1 ? Timecode.Text(d) : at(y);
                model.Replan();
                Ask();
            };
            Window.PreviewKeyDown += Keyed;
            body.MouseLeftButtonDown += Drag;
            model.Changed = Ask;
            Draw();
        }

        void Fit(double height)
        {
            var s = Window.Surface;
            var from = s.ActualHeight;
            s.BeginAnimation(FrameworkElement.HeightProperty, null);
            s.Height = height;
            if (Visible) Keep(height);
            if (!Visible || !Animated || from < 1) return;
            s.BeginAnimation(FrameworkElement.HeightProperty, new DoubleAnimation(from, height, TimeSpan.FromMilliseconds(130)) { EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }, FillBehavior = FillBehavior.Stop });
        }

        void Keep(double height)
        {
            var m = Floating.MonitorOf(Window.Handle);
            var k = Native.Scale(m);
            var a = Native.Work(m);
            var edge = Floating.Margins * k;
            var most = a.Bottom - height * k - edge;
            if (top > most) { top = Math.Max(a.Top - edge, most); Window.MoveTo(left, top); }
        }

        bool Animated { get { return model.Preferences.animations && !Look.Reduced; } }

        void Ask()
        {
            if (asked) return;
            asked = true;
            Window.Dispatcher.BeginInvoke(DispatcherPriority.DataBind, new Action(() => { asked = false; Draw(); Hold(); }));
        }

        void Hold()
        {
            var f = Keyboard.FocusedElement as DependencyObject;
            if (Visible && Window.IsActive && (f == null || f == Window || PresentationSource.FromDependencyObject(f) == null)) Keyboard.Focus(link);
        }

        static string Sign(params object[] l) { return Json.Write(l); }
        static void Sync(TextBox t, string s) { if (t.Text != s) { t.Text = s; if (t.IsKeyboardFocused) t.CaretIndex = s.Length; } }

        void Draw()
        {
            var m = model;
            var past = m.Page == "history";
            quiet = true;
            Sync(link, m.Text);
            Sync(start, m.Start);
            Sync(end, m.End);
            quiet = false;
            ghost.Text = m.Media.Count > 1 ? "Paste another link" : "Paste a link";
            header.Put(Sign(past, m.Entries.Count > 0), () => Header(past), 0);
            main.Visibility = past ? Visibility.Collapsed : Visibility.Visible;
            history.Put(past ? Sign(m.Entries) : null, History);
            if (past) return;
            clear.Put(m.Text.Length > 0 || m.Media.Count > 0 ? "x" : null, () => Tap.Glyph("clear", "Clear", () => { m.Clear(); Focus(); }), 0);
            hint.Put(m.Hint.Length > 0 ? m.Hint : null, () => Look.Note(m.Hint, Look.Warn, 12));
            collection.Put(m.Collection == null ? null : Sign(m.Collection.title, m.Collection.items.Count), Several);
            var one = m.Single;
            preview.Put(one == null ? null : Sign(one.id, one.reading, one.error, one.title, one.source), () => Preview(one));
            many.Put(m.Media.Count < 2 ? null : Sign(m.Media.Select(x => new object[] { x.id, x.reading, x.error, x.title }).ToList()), Many);
            controls.Put(Sign(m.Choice, m.Media.Count, m.Ready.Count, one != null && one.Ready, m.Trimming, m.Wanted, m.CanDownload), Controls);
            var trimmed = m.Trimming && one != null && one.Ready;
            trim.Visibility = trimmed ? Visibility.Visible : Visibility.Collapsed;
            if (trimmed)
            {
                var d = m.Duration;
                range.Visibility = d > 0 ? Visibility.Visible : Visibility.Hidden;
                var a = Timecode.Parse(m.Start, m.Fps) ?? 0;
                var z = Timecode.Parse(m.End, m.Fps) ?? d;
                if (d > 0 && !range.IsMouseCaptured) range.Set(Math.Min(1, a / d), Math.Max(Math.Min(1, z / d), Math.Min(1, a / d)));
                var bad = m.TrimProblem;
                var r = m.Range;
                trimNote.Text = bad ?? (r == null ? "" : Timecode.Text(r[1] - r[0]) + " selected");
                trimNote.Foreground = bad == null ? Look.Muted : Look.Warn;
                trimNote.Visibility = trimNote.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            }
            var plan = m.PlanError == null && m.Existing == null && m.Plan != null && one != null ? Words.Planned(m.Plan, m.Choice, m.Range == null) : "";
            status.Put(m.PlanError == null && m.Existing == null && plan.Length == 0 ? null : Sign(m.PlanError, m.Existing == null ? null : m.Existing.id, plan, m.Preferences.autoImport), () => Status(plan));
            welcome.Put(!m.Preferences.welcomed && m.Ready.Count > 0 ? "x" : null, () => Look.Note("Download only media you own or have permission to use.", Look.Muted));
            rule.Visibility = jobs.Visibility = m.Jobs.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            foreach (var id in shown.Keys.Where(k => m.Jobs.All(j => j.id != k)).ToList()) { rows.Children.Remove(shown[id]); shown.Remove(id); }
            foreach (var j in m.Jobs)
            {
                JobRow row;
                if (!shown.TryGetValue(j.id, out row)) { row = shown[j.id] = new JobRow(); rows.Children.Insert(0, row); }
                row.Fill(m, j);
            }
            var w = m.WaitingImport;
            waiting.Put(m.Jobs.Count == 0 && m.Media.Count == 0 && w.Count > 0 ? w.Count.ToString() : null, () => Beside(Look.Note(w.Count + " download" + (w.Count == 1 ? " is" : "s are") + " waiting to be imported.", Look.Muted), new Tap("Import", Tap.Kind.Soft, () => { foreach (var e in m.WaitingImport) m.Bring(e); }, null, 22)));
        }

        static DockPanel Beside(FrameworkElement fill, params FrameworkElement[] right)
        {
            var d = new DockPanel();
            foreach (var r in right.Reverse()) { r.Margin = new Thickness(6, 0, 0, 0); r.VerticalAlignment = VerticalAlignment.Center; DockPanel.SetDock(r, Dock.Right); d.Children.Add(r); }
            fill.VerticalAlignment = VerticalAlignment.Center;
            d.Children.Add(fill);
            return d;
        }

        static StackPanel Pair(string title, string text, Brush b, bool wrap = false)
        {
            var s = new StackPanel();
            s.Children.Add(Look.Label(title, 12.5, Look.Text, FontWeights.Medium));
            s.Children.Add(wrap ? Look.Note(text, b) : Look.Label(text, 11.5, b));
            return s;
        }

        UIElement Header(bool past)
        {
            var d = new DockPanel { Height = 24 };
            var right = new StackPanel { Orientation = Orientation.Horizontal };
            DockPanel.SetDock(right, Dock.Right);
            d.Children.Add(right);
            if (past)
            {
                d.Children.Add(Tap.Glyph("back", "Back", () => Turn("main")));
                if (model.Entries.Count > 0) right.Children.Add(new Tap("Clear", Tap.Kind.Soft, () => model.Forget(null), "Clear history. Your files stay.", 22) { ToolTip = "Clears the list. Your files stay." });
            }
            else
            {
                var i = new Image { Source = Look.Picture("emblem.png"), Width = 20, Height = 20, Margin = new Thickness(0, 0, 8, 0) };
                RenderOptions.SetBitmapScalingMode(i, BitmapScalingMode.HighQuality);
                d.Children.Add(i);
                if (model.Entries.Count > 0) right.Children.Add(Tap.Glyph("clock", "History", () => Turn("history")));
                right.Children.Add(Tap.Glyph("settings", "Settings", () => OpenSettings("general")));
                right.Children.Add(Tap.Glyph("info", "About Orsted", () => OpenSettings("about")));
            }
            d.Children.Add(Look.Label(past ? "History" : "Downloader", 12.5, Look.Text, FontWeights.SemiBold));
            return d;
        }

        void Turn(string page) { model.Page = page; Ask(); }

        UIElement Several()
        {
            var c = model.Collection;
            var n = c.items.Count;
            return Beside(Pair(c.title, c.more ? "This link has more than 100 items. Add the first " + n + "?" : "This link has " + n + " item" + (n == 1 ? "" : "s") + ". Add all of them?", Look.Muted), new Tap("Cancel", Tap.Kind.Soft, model.Clear, null, 22), new Tap("Add " + n, Tap.Kind.Primary, model.Expand, null, 22));
        }

        static BitmapImage Thumb(string file)
        {
            try
            {
                if (string.IsNullOrEmpty(file) || !File.Exists(file)) return null;
                var i = new BitmapImage();
                i.BeginInit();
                i.CacheOption = BitmapCacheOption.OnLoad;
                i.CreateOptions = BitmapCreateOptions.IgnoreColorProfile;
                i.DecodePixelWidth = 288;
                using (var s = File.OpenRead(file)) { i.StreamSource = s; i.EndInit(); }
                i.Freeze();
                return i;
            }
            catch (Exception) { return null; }
        }

        UIElement Preview(Media m)
        {
            var d = new DockPanel();
            var box = new Border { Width = 96, Height = 54, CornerRadius = new CornerRadius(6), Background = Look.Well, Margin = new Thickness(0, 0, 12, 0) };
            var picture = m.about == null ? null : Thumb(m.about.thumbnail);
            if (picture != null) box.Background = new ImageBrush(picture) { Stretch = Stretch.UniformToFill };
            d.Children.Add(box);
            var s = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            if (m.reading) s.Children.Add(Look.Label("Reading " + m.source + "…", 13, Look.Muted));
            else if (m.error != null) { s.Children.Add(Look.Note(m.error, Look.Warn, 12.5)); s.Children.Add(new Tap("Try Again", Tap.Kind.Soft, () => model.Again(m.id), null, 22) { HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 4, 0, 0) }); }
            else
            {
                var t = Look.Label(m.title, 13, Look.Text, FontWeights.Medium);
                t.TextWrapping = TextWrapping.Wrap;
                t.MaxHeight = 36;
                s.Children.Add(t);
                s.Children.Add(Gap(Look.Label(m.about == null ? "" : Words.About(m.about), 11.5, Look.Muted), 3));
            }
            d.Children.Add(s);
            return d;
        }

        UIElement Many()
        {
            var s = new StackPanel();
            foreach (var x in model.Media)
            {
                var m = x;
                var l = new List<FrameworkElement>();
                if (m.error != null) l.Add(Tap.Glyph("again", "Try again", () => model.Again(m.id)));
                l.Add(Tap.Glyph("close", "Remove", () => model.Remove(m.id)));
                var row = Beside(Pair(m.title.Length == 0 ? m.url : m.title, m.error ?? (m.about == null ? m.source + "  ·  Reading…" : Words.About(m.about)), m.error == null ? Look.Muted : Look.Warn, m.error != null), l.ToArray());
                row.Margin = new Thickness(0, 5, 0, 5);
                s.Children.Add(row);
            }
            return Scroll(s, 220);
        }

        UIElement Controls()
        {
            var c = model.Choice;
            var d = new DockPanel();
            var go = new Tap(model.Wanted ? "Starting…" : model.Media.Count > 1 ? "Download " + model.Ready.Count : "Download", Tap.Kind.Primary, model.Download, null, 28) { IsEnabled = model.CanDownload && !model.Wanted };
            DockPanel.SetDock(go, Dock.Right);
            d.Children.Add(go);
            var s = new StackPanel { Orientation = Orientation.Horizontal };
            var modes = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(2) };
            foreach (var k in new[] { "video", "audio" })
            {
                var mode = k;
                var on = c.mode == k;
                var t = Look.Label(k == "video" ? "Video" : "Audio", 12, on ? Look.Text : Look.Muted, FontWeights.Medium);
                t.HorizontalAlignment = HorizontalAlignment.Center;
                var b = new Border { Width = 50, Height = 22, CornerRadius = new CornerRadius(5.5), Background = on ? Look.Over : Look.Clear, Child = t };
                var button = new RadioButton { Content = b, IsChecked = on, GroupName = "mode", FocusVisualStyle = null, Template = new ControlTemplate(typeof(RadioButton)) { VisualTree = new FrameworkElementFactory(typeof(ContentPresenter)) } };
                AutomationProperties.SetName(button, t.Text);
                button.Checked += (x, e) => model.Change(v => v.mode = mode);
                modes.Children.Add(button);
            }
            s.Children.Add(new Border { CornerRadius = new CornerRadius(7), Background = Look.Well, Child = modes, VerticalAlignment = VerticalAlignment.Center });
            Action<FrameworkElement> add = e => { e.Margin = new Thickness(7, 0, 0, 0); e.VerticalAlignment = VerticalAlignment.Center; s.Children.Add(e); };
            if (model.Ready.Count > 0)
            {
                if (c.mode == "video")
                {
                    add(Menus.Pick("Format", Words.Formats, c.format, v => model.Change(x => x.format = v), Tap.Kind.Soft, 0, c.format == "prores" ? "ProRes" : null));
                    add(Menus.Pick("Resolution", Words.Sizes, c.quality, v => model.Change(x => x.quality = v), Tap.Kind.Soft, 0, c.quality == 0 ? "Best" : null));
                    add(Tap.Glyph(c.sound ? "speaker" : "mute", c.sound ? "With sound. Click for video only." : "Video only. Click to include sound.", () => model.Change(x => x.sound = !x.sound)));
                }
                else add(Menus.Pick("Format", Words.Audio, c.audioFormat, v => model.Change(x => x.audioFormat = v), Tap.Kind.Soft));
                if (model.Single != null && model.Single.Ready) { var t = Tap.Glyph("scissors", "Trim", () => { model.Trimming = !model.Trimming; model.Replan(); Ask(); }); t.Lit = model.Trimming; add(t); }
            }
            d.Children.Add(s);
            return d;
        }

        UIElement Status(string plan)
        {
            if (model.PlanError != null) return Look.Note(model.PlanError, Look.Warn);
            var x = model.Existing;
            if (x == null) return Look.Note(plan, Look.Muted);
            var when = Words.When(x.date);
            return Beside(Look.Note("Already downloaded" + (when.Length > 0 ? " " + when : "") + ".", Look.Muted), new Tap(model.Preferences.autoImport ? "Import Existing File" : "Show Existing File", Tap.Kind.Soft, model.UseExisting, null, 22));
        }

        UIElement History()
        {
            if (model.Entries.Count == 0) { var t = Look.Label("Nothing downloaded yet.", 12.5, Look.Muted); t.HorizontalAlignment = HorizontalAlignment.Center; t.Margin = new Thickness(0, 22, 0, 22); return t; }
            var list = new StackPanel();
            var view = Scroll(list, 300);
            var at = 0;
            Action more = () => { foreach (var e in model.Entries.Skip(at).Take(30)) list.Children.Add(Past(e)); at += 30; };
            more();
            view.ScrollChanged += (s, e) => { if (at < model.Entries.Count && view.VerticalOffset + view.ViewportHeight > view.ExtentHeight - 200) more(); };
            return view;
        }

        UIElement Past(Entry e)
        {
            var bad = e.status == "failed" || e.missing;
            var text = e.status == "failed" ? e.reason ?? "Failed" : e.missing ? "The file was moved or deleted" : string.Join("  ·  ", new[] { e.source, e.format, Words.When(e.date) }.Where(x => !string.IsNullOrEmpty(x)));
            var l = new List<FrameworkElement>();
            if (e.status == "failed") l.Add(Tap.Glyph("again", "Retry", () => model.Repeat(e)));
            else if (e.missing) l.Add(Tap.Glyph("down", "Download again", () => { Turn("main"); model.Accept(e.url); }));
            else if (e.path != null)
            {
                l.Add(Tap.Glyph("import", "Import into Premiere", () => model.Bring(e)));
                l.Add(Tap.Glyph("folder", "Show in File Explorer", () => Look.Reveal(e.path)));
                l.Add(Tap.Glyph("copy", "Copy file path", () => Clip.Write(e.path)));
            }
            l.Add(Tap.Glyph("close", "Remove from history. The file stays.", () => model.Forget(e.id)));
            var row = Beside(Pair(e.title ?? "", text, bad ? Look.Warn : Look.Muted), l.ToArray());
            row.Margin = new Thickness(0, 6, 4, 6);
            return row;
        }

        void Place()
        {
            var p = model.Preferences;
            Native.POINT c;
            Native.GetCursorPos(out c);
            var m = Floating.MonitorAt(c);
            var saved = p.remember && p.spot != null;
            if (saved) { left = p.spot.x; top = p.spot.y; m = Floating.MonitorAt(new Native.POINT { X = (int)left + 200, Y = (int)top + 40 }); }
            var k = Native.Scale(m);
            var a = Native.Work(m);
            double edge = Floating.Margins * k, w = Width * k, h = Window.Surface.Height * k;
            if (!saved) { left = (a.Left + a.Right - w) / 2 - edge; top = a.Top + (a.Bottom - a.Top) * 0.2 - edge; }
            left = Math.Round(Math.Min(Math.Max(left + edge, a.Left), a.Right - w) - edge);
            top = Math.Round(Math.Max(Math.Min(top + edge, a.Bottom - h), a.Top) - edge);
            Window.Height = Math.Min(860, (a.Bottom - a.Top) / k) + Floating.Margins * 2;
        }

        public void Warm()
        {
            Window.ShowActivated = false;
            Window.Opacity = 0;
            Window.Height = 600;
            Window.MoveTo(-32000, -32000);
            Window.Show();
            Window.UpdateLayout();
            Window.Dispatcher.BeginInvoke(DispatcherPriority.ContextIdle, new Action(() => { if (!Visible) Window.Hide(); Window.ShowActivated = true; }));
        }

        public void Show(double time)
        {
            if (Visible) { Window.Activate(); Log.Write("window.again", "focused", Native.Focus(Window.Handle)); Focus(); return; }
            began = time;
            model.Page = "main";
            Draw();
            Place();
            Visible = true;
            Window.IsHitTestVisible = true;
            var motion = Animated;
            Window.BeginAnimation(UIElement.OpacityProperty, null);
            Window.Opacity = motion ? 0 : 1;
            Window.MoveTo(left, top);
            if (!Window.IsVisible) Window.Show();
            Window.MoveTo(left, top);
            Window.Activate();
            Log.Write("window.open", "focused", Native.Focus(Window.Handle));
            Focus();
            if (motion) Window.Fade(1, 100);
            EventHandler drawn = null;
            drawn = (s, e) => { CompositionTarget.Rendering -= drawn; Samples.Add(Math.Round(Native.Clock - began, 2)); };
            CompositionTarget.Rendering += drawn;
        }

        public void Hide(bool back = true)
        {
            if (!Visible) return;
            Visible = false;
            Log.Write("window.close", "back", back);
            Window.IsHitTestVisible = false;
            Window.BeginAnimation(UIElement.OpacityProperty, null);
            if (back) Release();
            Window.Hide();
            model.Tidy();
        }

        void Focus() { if (!Visible) return; link.Focus(); Keyboard.Focus(link); link.SelectAll(); }

        void Paste()
        {
            var s = Clip.Read();
            if (string.IsNullOrEmpty(s)) { model.Hint = "The clipboard has no link."; Ask(); } else model.Accept(s);
            Focus();
        }

        void Drag(object sender, MouseButtonEventArgs e)
        {
            if (e.ButtonState != MouseButtonState.Pressed) return;
            try { Window.DragMove(); } catch (InvalidOperationException) { }
            Native.RECT r;
            Native.GetWindowRect(Window.Handle, out r);
            if (Math.Abs(r.Left - left) < 3 && Math.Abs(r.Top - top) < 3) return;
            left = r.Left;
            top = r.Top;
            Moved(new Spot { x = left, y = top });
        }

        void Keyed(object sender, KeyEventArgs e)
        {
            var k = e.Key == Key.System ? e.SystemKey : e.Key;
            var m = Keyboard.Modifiers;
            var used = true;
            if (k == Key.Escape && m == ModifierKeys.None) { if (!Held.Again) { if (model.Page == "history") Turn("main"); else Hide(); } }
            else if (k == Key.Enter && m == ModifierKeys.None && model.Page == "main" && !(Keyboard.FocusedElement is System.Windows.Controls.Primitives.ButtonBase) && !(Keyboard.FocusedElement is MenuItem)) { if (!Held.Again) model.Download(); }
            else if (k == Key.F4 && m == ModifierKeys.Alt) Hide();
            else if (m != ModifierKeys.Control) used = false;
            else if (k == Key.V && !(Keyboard.FocusedElement == start || Keyboard.FocusedElement == end)) { if (!Held.Again) Paste(); }
            else if (k == Key.OemComma) OpenSettings("general");
            else if (k == Key.W) Hide();
            else if (k == Key.H) Turn(model.Page == "history" ? "main" : "history");
            else used = false;
            if (used) e.Handled = true;
        }
    }
}
