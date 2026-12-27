using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace Orsted
{
    public sealed class Spot { public double x, y; }

    public sealed class Preferences
    {
        public Shortcut shortcut = new Shortcut(32, Keys.Ctrl | Keys.Alt), repeatLast = new Shortcut(32, Keys.Ctrl | Keys.Alt | Keys.Shift);
        public bool animations = true, autoClose = true, adaptive = true;
        public int rows = 5;
        public string position = "center";
        public Spot spot;
        public List<string> files = new List<string>();
    }

    sealed class Samples
    {
        public readonly List<double> key = new List<double>(), frame = new List<double>(), search = new List<double>(), close = new List<double>();
        public static void Add(List<double> l, double v) { l.Add(Math.Round(v, 3)); if (l.Count > 2000) l.RemoveRange(0, 1000); }
    }

    sealed class ResultRow : Border
    {
        readonly Grid mark = new Grid { Width = 20, Margin = new Thickness(0, 0, 10, 0) };
        readonly TextBlock name = Look.Label("", 14, Look.Text), detail = Look.Label("", 12, Look.Muted);
        string icon = "";
        Brush tint;

        public ResultRow()
        {
            Height = Palette.RowHeight - 2;
            Margin = new Thickness(7, 1, 7, 1);
            CornerRadius = new CornerRadius(8);
            Padding = new Thickness(11, 0, 11, 0);
            Background = Look.Clear;
            var g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            detail.MaxWidth = 230;
            detail.Margin = new Thickness(14, 0, 0, 0);
            Grid.SetColumn(name, 1);
            Grid.SetColumn(detail, 2);
            g.Children.Add(mark);
            g.Children.Add(name);
            g.Children.Add(detail);
            Child = g;
        }

        public void Fill(Row r, bool picked)
        {
            var i = r.Broken ? "missing" : r.Audio ? "audio" : Look.Icons.ContainsKey(r.Category) ? r.Category : "info";
            var t = r.Dim ? Look.Faint : Look.Muted;
            if (i != icon || t != tint) { mark.Children.Clear(); mark.Children.Add(Look.Icon(i, 16, t)); icon = i; tint = t; }
            name.Text = r.Name;
            name.Foreground = r.Dim ? Look.Muted : Look.Text;
            detail.Text = r.Detail;
            Background = picked ? Look.Picked : Look.Clear;
            AutomationProperties.SetName(this, Palette.Spoken(r));
        }
    }

    sealed class Palette
    {
        public const double Width = 520, FieldHeight = 52, RowHeight = 36, Pad = 7, NoteHeight = 32;
        public enum Mode { Search, Pick, Alias }
        public enum Phase { Hidden, Activating, Visible, Dismissing }
        const int Tries = 10;

        readonly Index index;
        public readonly Floating Window = new Floating(true, 14);
        public readonly TextBox Field = new TextBox();
        readonly TextBlock hint = Look.Label("", 20, Look.Faint), note = Look.Label("", 12.5, Look.Muted);
        readonly Grid glyph = new Grid { Width = 22, Margin = new Thickness(15, 0, 9, 0) };
        readonly Border line = new Border { Height = 1, Background = Look.Line };
        readonly StackPanel list = new StackPanel();
        readonly List<ResultRow> shown = new List<ResultRow>();
        readonly TextBlock voice = new TextBlock { Width = 0, Height = 0 };

        public Preferences Preferences = new Preferences();
        public string UndoLabel;
        public bool Indexing;
        public List<Row> Rows = new List<Row>();
        public Phase State { get; private set; }
        public bool Visible { get { return State == Phase.Activating || State == Phase.Visible; } }
        public Func<IntPtr, bool> Host = w => false;
        public Action<bool, double> Settled = (f, ms) => { };
        readonly System.Windows.Threading.DispatcherTimer settle = new System.Windows.Threading.DispatcherTimer(System.Windows.Threading.DispatcherPriority.Input) { Interval = TimeSpan.FromMilliseconds(40) };
        bool menu, launcher;
        double since, calm, next;
        int tries;
        public Samples Samples = new Samples();
        public IntPtr Near;
        Mode mode;
        Row target;
        int at, first;
        double began, left, top, startLeft, startTop;
        bool fired, tracking, quiet;
        string replacing;

        public Action<Row, bool> Run = (r, s) => { };
        public Action Undo = () => { }, Opened = () => { }, Closed = () => { }, Release = () => { };
        public Action<Row> Favorite = r => { };
        public Action<Row, string> SetAlias = (r, a) => { };
        public Action<string> OpenSettings = t => { };
        public Action<Spot> Moved = s => { };

        static Palette() { Look.Icons["gear"] = "M6.52 3.22 L6.88 1.50 L9.12 1.50 L9.48 3.22 L10.33 3.58 L11.81 2.61 L13.39 4.19 L12.42 5.67 L12.78 6.52 L14.50 6.88 L14.50 9.12 L12.78 9.48 L12.42 10.33 L13.39 11.81 L11.81 13.39 L10.33 12.42 L9.48 12.78 L9.12 14.50 L6.88 14.50 L6.52 12.78 L5.67 12.42 L4.19 13.39 L2.61 11.81 L3.58 10.33 L3.22 9.48 L1.50 9.12 L1.50 6.88 L3.22 6.52 L3.58 5.67 L2.61 4.19 L4.19 2.61 L5.67 3.58 Z M5.8 8 A2.2 2.2 0 1 0 10.2 8 A2.2 2.2 0 1 0 5.8 8 Z"; }

        public Palette(Index index)
        {
            this.index = index;
            Window.Title = "Orsted Quick Search";
            Window.Width = Width + Floating.Margins * 2;
            Window.Surface.VerticalAlignment = VerticalAlignment.Top;
            ((FrameworkElement)((Grid)Window.Content).Children[0]).VerticalAlignment = VerticalAlignment.Top;
            Window.Surface.SizeChanged += (s, e) => ((FrameworkElement)((Grid)Window.Content).Children[0]).Height = Window.Surface.ActualHeight;
            Field.FontSize = 20;
            Field.FontFamily = Look.Font;
            Field.Background = Brushes.Transparent;
            Field.BorderThickness = new Thickness(0);
            Field.Foreground = Look.Text;
            Field.CaretBrush = Look.Text;
            Field.FocusVisualStyle = null;
            Field.VerticalAlignment = VerticalAlignment.Center;
            Field.Padding = new Thickness(0);
            Field.ContextMenu = null;
            Field.MaxLength = 300;
            Field.Template = Plain();
            AutomationProperties.SetName(Field, "Search effects, presets and transitions");
            AutomationProperties.SetLiveSetting(voice, AutomationLiveSetting.Assertive);
            var head = new Grid { Height = FieldHeight, Background = Look.Clear };
            head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            head.ColumnDefinitions.Add(new ColumnDefinition());
            head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            hint.IsHitTestVisible = false;
            hint.Margin = Field.Margin = new Thickness(0, 0, 8, 2);
            Grid.SetColumn(hint, 1);
            Grid.SetColumn(Field, 1);
            head.Children.Add(glyph);
            head.Children.Add(hint);
            head.Children.Add(Field);
            var gear = new Tap(new Grid { Width = 16, Height = 16, Opacity = 0.7, Children = { Look.Icon("gear", 16, Look.Muted) } }, Tap.Kind.Bare, Settings, "Settings (Ctrl+,)", 28) { Focusable = false, Margin = new Thickness(0, 0, 13, 0), VerticalAlignment = VerticalAlignment.Center };
            Grid.SetColumn(gear, 2);
            head.Children.Add(gear);
            head.MouseLeftButtonDown += Drag;
            glyph.MouseLeftButtonDown += Drag;
            list.Margin = new Thickness(0, Pad, 0, Pad);
            list.Background = Look.Clear;
            list.MouseWheel += (s, e) => { Scroll(first - Math.Sign(e.Delta) * 2); e.Handled = true; };
            note.Height = NoteHeight;
            note.Padding = new Thickness(48, 7, 16, 0);
            var body = new StackPanel();
            body.Children.Add(head);
            body.Children.Add(line);
            body.Children.Add(list);
            body.Children.Add(note);
            body.Children.Add(voice);
            Window.Surface.Child = body;
            Field.TextChanged += (s, e) => { hint.Visibility = Field.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed; if (!quiet) Search(); };
            Window.PreviewKeyDown += Key;
            Window.Deactivated += (s, e) => { if (Visible && !tracking) Window.Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Send, new Action(Left)); };
            settle.Tick += (s, e) => Settle();
            Reset(Mode.Search, null);
        }

        static ControlTemplate Plain() { var f = new FrameworkElementFactory(typeof(ScrollViewer)) { Name = "PART_ContentHost" }; f.SetValue(ScrollViewer.HorizontalScrollBarVisibilityProperty, ScrollBarVisibility.Hidden); f.SetValue(ScrollViewer.VerticalScrollBarVisibilityProperty, ScrollBarVisibility.Hidden); f.SetValue(UIElement.FocusableProperty, false); return new ControlTemplate(typeof(TextBox)) { VisualTree = f }; }

        public static string Spoken(Row r) { string k; Index.Kinds.TryGetValue(r.Category, out k); return string.Join(", ", new[] { r.Name, k, r.Detail }.Where(s => !string.IsNullOrEmpty(s))); }

        void Drag(object sender, MouseButtonEventArgs e)
        {
            if (e.OriginalSource is TextBox || e.ButtonState != MouseButtonState.Pressed) return;
            tracking = true;
            try { Window.DragMove(); } catch (InvalidOperationException) { }
            tracking = false;
            Native.RECT r;
            Native.GetWindowRect(Window.Handle, out r);
            left = r.Left;
            top = r.Top;
            Field.Focus();
        }

        public void Warm()
        {
            Window.ShowActivated = false;
            Window.Opacity = 0;
            Size();
            Window.MoveTo(-32000, -32000);
            Window.Show();
            foreach (var q in new[] { "blur", "zo in", "p:", "gsb" }) { quiet = true; Field.Text = q; quiet = false; Rows = index.Run(q); Draw(); Window.UpdateLayout(); }
            Window.Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.ContextIdle, new Action(() => { if (!Visible) { Window.Hide(); Reset(Mode.Search, null); } Window.ShowActivated = true; }));
        }

        void Reset(Mode next, Row r)
        {
            mode = next;
            target = r;
            Rows = new List<Row>();
            at = first = 0;
            replacing = null;
            var text = "";
            note.Text = "";
            if (next == Mode.Alias) { var a = index.Aliases.FirstOrDefault(x => x.id == r.Id); text = a == null ? "" : a.alias; note.Text = About(r); }
            hint.Text = next == Mode.Alias ? "New alias" : next == Mode.Pick ? "Choose an item for the new alias" : "Search effects, presets and transitions";
            glyph.Children.Clear();
            glyph.Children.Add(Look.Icon(next == Mode.Search ? "search" : "tag", 18, Look.Muted));
            quiet = true;
            Field.Text = text;
            Field.IsUndoEnabled = false;
            Field.IsUndoEnabled = true;
            quiet = false;
            Field.CaretIndex = text.Length;
            Draw();
        }

        string About(Row r) { return "Alias for “" + r.Name + "”. " + (index.Aliases.Any(a => a.id == r.Id) ? "Empty removes it." : "Enter saves it."); }

        void Size() { Window.Height = FieldHeight + Math.Max(3, Math.Min(12, Preferences.rows)) * RowHeight + Pad * 2 + NoteHeight + Floating.Margins * 2 + 4; }

        int Fit { get { return Math.Min(Rows.Count, Math.Max(3, Math.Min(12, Preferences.rows))); } }

        void Draw()
        {
            var n = Fit;
            first = Math.Max(0, Math.Min(first, Rows.Count - n));
            while (shown.Count < n)
            {
                var v = new ResultRow();
                var slot = shown.Count;
                v.MouseLeftButtonDown += (s, e) => { Pick(first + slot); if (e.ClickCount == 2) Confirm((Keyboard.Modifiers & ModifierKeys.Shift) != 0); e.Handled = true; };
                v.MouseRightButtonUp += (s, e) => { Pick(first + slot); Actions(true); e.Handled = true; };
                shown.Add(v);
                list.Children.Add(v);
            }
            for (var i = 0; i < shown.Count; i++)
            {
                shown[i].Visibility = i < n ? Visibility.Visible : Visibility.Collapsed;
                if (i < n) shown[i].Fill(Rows[first + i], first + i == at);
            }
            list.Visibility = n > 0 ? Visibility.Visible : Visibility.Collapsed;
            note.Visibility = note.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            line.Visibility = n > 0 || note.Text.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
        }

        void Scroll(int to) { var was = first; first = to; Draw(); if (first != was && (at < first || at >= first + Fit)) { at = Math.Max(first, Math.Min(at, first + Fit - 1)); Draw(); } }

        void Pick(int i)
        {
            if (Rows.Count == 0) return;
            at = Math.Max(0, Math.Min(Rows.Count - 1, i));
            if (at < first) first = at;
            if (at >= first + Fit) first = at - Fit + 1;
            Draw();
            if (Visible) Look.Say(voice, Spoken(Rows[at]));
        }

        Row Current { get { return at < Rows.Count ? Rows[at] : null; } }

        bool Animated { get { return Preferences.animations && !Look.Reduced; } }

        void Place()
        {
            Native.POINT p;
            Native.GetCursorPos(out p);
            var pointer = Preferences.position == "pointer";
            var m = pointer ? Floating.MonitorAt(p) : Floating.MonitorOf(Near);
            if (Preferences.position == "last" && Preferences.spot != null) { left = Preferences.spot.x; top = Preferences.spot.y; m = Floating.MonitorAt(new Native.POINT { X = (int)left + 200, Y = (int)top + 40 }); }
            var k = Native.Scale(m);
            var a = Native.Work(m);
            double edge = Floating.Margins * k, w = Width * k, full = (FieldHeight + Preferences.rows * RowHeight + Pad * 2) * k;
            if (pointer) { left = p.X - 60 * k - edge; top = p.Y - FieldHeight * k / 2 - edge; }
            else if (Preferences.position != "last" || Preferences.spot == null) { left = (a.Left + a.Right - w) / 2 - edge; top = a.Top + (a.Bottom - a.Top) * 0.22 - edge; }
            left = Math.Round(Math.Min(Math.Max(left + edge, a.Left + 8 * k), a.Right - w - 8 * k) - edge);
            top = Math.Round(Math.Max(Math.Min(top + edge, a.Bottom - full - 8 * k), a.Top + 8 * k) - edge);
        }

        public void Toggle(double time) { if (Visible) Hide(); else Show(time); }

        void Take()
        {
            Window.Activate();
            var ok = Native.Focus(Window.Handle);
            Field.Focus();
            Keyboard.Focus(Field);
            Log.Detail("window.focus", "ok", ok, "try", tries);
        }

        void Begin(bool fromMenu)
        {
            menu = fromMenu;
            launcher = false;
            since = Native.Clock;
            calm = -1;
            tries = 0;
            next = 0;
            Native.Clicked();
            State = Phase.Activating;
            settle.Start();
        }

        public void Left()
        {
            if (!Visible || tracking) return;
            var front = Native.GetForegroundWindow();
            if (front == Window.Handle) return;
            if (State == Phase.Activating) { Settle(); return; }
            Log.Write("window.left", "to", Host(front) ? "Premiere" : front == IntPtr.Zero ? "nothing" : "another app");
            Hide(false);
        }

        void Settle()
        {
            if (State != Phase.Activating) { settle.Stop(); return; }
            var now = Native.Clock;
            var front = Native.GetForegroundWindow();
            var mine = front == Window.Handle;
            var clicked = Native.Clicked();
            if (!mine && !tracking)
            {
                calm = -1;
                if (clicked || (front != IntPtr.Zero && !Host(front) && Native.Owner(front) != (uint)Process.GetCurrentProcess().Id))
                {
                    Log.Write("window.left", "to", clicked ? "a click" : "another app", "ms", (int)(now - since));
                    Hide(false);
                    return;
                }
                if (tries < Tries && now >= next)
                {
                    tries++;
                    next = now + Math.Min(640, 40 * Math.Pow(2, tries - 1));
                    Log.Write("window.reclaim", "try", tries, "from", front == IntPtr.Zero ? "nothing" : "Premiere", "ms", (int)(now - since));
                    Take();
                    mine = Native.GetForegroundWindow() == Window.Handle;
                }
            }
            var aux = menu && Native.Shown("Orsted Quick Search", Window.Handle);
            if (aux && !launcher) { launcher = true; Log.Detail("launcher.seen", "ms", (int)(now - since)); }
            if (!mine || aux) calm = -1; else if (calm < 0) calm = now;
            var age = now - since;
            var need = menu ? 500 : 300;
            var still = calm >= 0 && now - calm >= need && (!menu || launcher || age >= 4000);
            if (!still && age < (menu ? 20000 : 3000) && (mine || tries < Tries)) return;
            settle.Stop();
            State = Phase.Visible;
            Log.Write(mine ? "window.settled" : "window.unfocused", "ms", (int)age, "tries", tries, "menu", menu, "launcher", launcher);
            if (!mine) Tell("Click here to type.");
            Settled(mine, age);
        }

        public void Show(double time, Mode next = Mode.Search, bool fromMenu = false)
        {
            if (Visible && next == Mode.Search && mode == Mode.Search)
            {
                Log.Write("window.again", "state", State.ToString(), "menu", fromMenu);
                if (State == Phase.Visible || fromMenu) Begin(fromMenu || menu);
                Take();
                return;
            }
            Log.Write("window.open", "state", State.ToString(), "menu", fromMenu, "animated", Animated);
            began = time;
            fired = false;
            Size();
            Place();
            Reset(next, null);
            Begin(fromMenu);
            Window.IsHitTestVisible = true;
            var motion = Animated;
            Window.BeginAnimation(UIElement.OpacityProperty, null);
            Window.Opacity = motion ? 0 : 1;
            Window.MoveTo(left, top);
            if (!Window.IsVisible) Window.Show();
            Window.MoveTo(left, top);
            startLeft = left;
            startTop = top;
            Take();
            Orsted.Samples.Add(Samples.key, Native.Clock - began);
            if (motion) Enter();
            EventHandler drawn = null;
            drawn = (s, e) => { CompositionTarget.Rendering -= drawn; Orsted.Samples.Add(Samples.frame, Native.Clock - began); };
            CompositionTarget.Rendering += drawn;
            Opened();
        }

        void Enter()
        {
            Window.Fade(1, 110);
            var a = new DoubleAnimation(0.96, 1, TimeSpan.FromMilliseconds(130)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } };
            var z = (ScaleTransform)Window.Surface.RenderTransform;
            z.BeginAnimation(ScaleTransform.ScaleXProperty, a);
            z.BeginAnimation(ScaleTransform.ScaleYProperty, a);
        }

        public void Hide(bool back = true)
        {
            if (!Visible) return;
            var t = Native.Clock;
            settle.Stop();
            State = Phase.Dismissing;
            Log.Write("window.close", "back", back, "ms", (int)(t - since));
            Window.IsHitTestVisible = false;
            if (back) Release();
            var smooth = Animated;
            if (smooth) Window.Fade(0, 80, () => { if (State == Phase.Dismissing) { Window.Hide(); State = Phase.Hidden; } }); else { Window.Hide(); State = Phase.Hidden; }
            Orsted.Samples.Add(Samples.close, Native.Clock - t);
            if (Math.Abs(left - startLeft) > 3 || Math.Abs(top - startTop) > 3) Moved(new Spot { x = left, y = top });
            Closed();
        }

        void Search()
        {
            if (mode == Mode.Alias) { note.Text = About(target); replacing = null; Draw(); return; }
            var t = Stopwatch.GetTimestamp();
            string text;
            Rows = index.Run(Field.Text);
            Index.Split(Field.Text, out text);
            foreach (var r in Rows) if (r.Id == "command:undo" && UndoLabel != null) r.Name = "Undo “" + UndoLabel + "”";
            note.Text = Rows.Count == 0 && text.Trim().Length > 0 ? (index.Count < 10 && Indexing ? "Reading your effects and presets. Try again in a moment." : "No results") : "";
            Fresh();
            Orsted.Samples.Add(Samples.search, (Stopwatch.GetTimestamp() - t) * 1000.0 / Stopwatch.Frequency);
        }

        void Fresh() { at = first = 0; if (Rows.Count > 0) Pick(0); else Draw(); }

        public void Tell(string text) { note.Text = text; Draw(); Look.Say(voice, text); }

        void Step(int d)
        {
            if (Rows.Count == 0)
            {
                if (mode == Mode.Alias || d < 0 || Field.Text.Length > 0) return;
                Rows = index.Recents();
                if (Rows.Count == 0) note.Text = "Recent items appear here after you apply something.";
                Fresh();
                return;
            }
            if (d < 0 && at == 0 && Field.Text.Length == 0) { Rows = new List<Row>(); Fresh(); return; }
            Pick(Math.Abs(d) > 1 ? at + d : (at + d + Rows.Count) % Rows.Count);
        }

        void Settings() { Hide(false); OpenSettings("general"); }

        void Confirm(bool alternate)
        {
            if (mode == Mode.Alias)
            {
                var a = Field.Text.Trim();
                var key = Phrase.Fold(a);
                if (a.Length > 0 && key.Length == 0) { Tell("Use at least one letter or number."); return; }
                var other = index.Aliases.FirstOrDefault(x => Phrase.Fold(x.alias) == key && x.id != target.Id);
                if (other != null && key.Length > 0 && replacing != key) { replacing = key; Tell("“" + a + "” already opens “" + other.name + "”. Press Enter again to replace it."); return; }
                SetAlias(target, a);
                Hide();
                return;
            }
            var r = Current;
            if (r == null || fired) return;
            if (mode == Mode.Pick) { if (!r.Broken && r.Category != "command") Reset(Mode.Alias, r); return; }
            if (r.Id == "command:settings" || r.Id == "command:about") { Hide(false); OpenSettings(r.Id == "command:about" ? "about" : "general"); return; }
            fired = true;
            Run(r, alternate);
            if (Preferences.autoClose || r.Category == "command") Hide(); else { Field.SelectAll(); fired = false; }
        }

        void Cycle(int d)
        {
            if (mode == Mode.Alias) return;
            string text;
            var c = Index.Split(Field.Text, out text);
            var all = new[] { null, "p", "v", "a", "t", "c" };
            var i = Array.FindIndex(all, k => k == null ? c == null : Index.Prefixes[k[0]] == c);
            var next = all[(i + d + all.Length) % all.Length];
            Field.Text = (next == null ? "" : next + ": ") + text.Trim();
            Field.CaretIndex = Field.Text.Length;
        }

        void Key(object sender, KeyEventArgs e)
        {
            var k = e.Key == System.Windows.Input.Key.System ? e.SystemKey : e.Key;
            var m = Keyboard.Modifiers;
            var once = !Held.Again;
            var used = true;
            if (m == ModifierKeys.None || m == ModifierKeys.Shift)
            {
                switch (k)
                {
                    case System.Windows.Input.Key.Down: Step(1); break;
                    case System.Windows.Input.Key.Up: Step(-1); break;
                    case System.Windows.Input.Key.PageDown: Step(Math.Max(2, Preferences.rows)); break;
                    case System.Windows.Input.Key.PageUp: Step(-Math.Max(2, Preferences.rows)); break;
                    case System.Windows.Input.Key.Enter: if (once) Confirm(m == ModifierKeys.Shift); break;
                    case System.Windows.Input.Key.Escape: if (once) Hide(); break;
                    case System.Windows.Input.Key.Tab: Cycle(m == ModifierKeys.Shift ? -1 : 1); break;
                    default: used = false; break;
                }
            }
            else if (m == ModifierKeys.Control)
            {
                switch (k)
                {
                    case System.Windows.Input.Key.K: if (mode == Mode.Search && once) Actions(false); break;
                    case System.Windows.Input.Key.F: { var r = Current; if (once && r != null && mode == Mode.Search && !r.Broken && r.Category != "command") Favorite(r); } break;
                    case System.Windows.Input.Key.OemComma: Settings(); break;
                    case System.Windows.Input.Key.W: Hide(); break;
                    case System.Windows.Input.Key.Z: if (Field.Text.Length == 0 && mode == Mode.Search) { if (UndoLabel != null && once) { Undo(); Hide(); } } else used = false; break;
                    default: used = false; break;
                }
            }
            else if (k == System.Windows.Input.Key.F4 && m == ModifierKeys.Alt) Hide(); else used = false;
            if (used) e.Handled = true;
        }

        void Actions(bool pointer)
        {
            var r = Current;
            if (r == null || (r.Category == "command" && !r.Broken)) return;
            var m = Menus.Make();
            if (r.Broken) Menus.Add(m, "Manage Aliases…", () => { Hide(false); OpenSettings("aliases"); });
            else
            {
                var i = index.Find(r.Id);
                if (!r.Dim) Menus.Add(m, r.Category == "transition" ? "Apply at End" : "Apply", () => Confirm(false), false, "Enter");
                if (r.Category == "transition") Menus.Add(m, "Apply at Start", () => Confirm(true), false, "Shift+Enter");
                Menus.Add(m, index.Usage.favorites.Contains(r.Id) ? "Remove from Favorites" : "Add to Favorites", () => Favorite(r), false, "Ctrl+F");
                Menus.Add(m, index.Aliases.Any(a => a.id == r.Id) ? "Edit Alias…" : "Set Alias…", () => { Reset(Mode.Alias, r); Field.SelectAll(); });
                if (i != null && ((i.path != null && i.path.Count > 0) || i.blocked != null)) Menus.Rule(m);
                if (i != null && i.path != null && i.path.Count > 0) Menus.Add(m, string.Join(" / ", i.path), null);
                if (i != null && i.blocked != null) Menus.Add(m, r.Detail == "Not supported" ? "Not supported: " + i.blocked : r.Detail, null);
            }
            tracking = true;
            m.Closed += (s, e) => { tracking = false; if (Visible) { Window.Activate(); Field.Focus(); } };
            m.PlacementTarget = pointer ? (UIElement)Window.Surface : shown[at - first];
            m.Placement = pointer ? PlacementMode.MousePoint : PlacementMode.Bottom;
            m.HorizontalOffset = pointer ? 0 : 36;
            m.IsOpen = true;
        }
    }
}
