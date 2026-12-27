using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Reflection;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using File = System.IO.File;

namespace Orsted
{
    static class Held
    {
        static readonly HashSet<Key> down = new HashSet<Key>();
        public static bool Again { get; private set; }

        public static void Reset() { Again = false; down.Clear(); for (var v = 8; v < 255; v++) if (Native.Pressed(v)) down.Add(KeyInterop.KeyFromVirtualKey(v)); }

        static Key Real(KeyEventArgs e) { return e.Key == Key.System ? e.SystemKey : e.Key == Key.ImeProcessed ? e.ImeProcessedKey : e.Key; }

        public static void Watch(Window w)
        {
            w.Activated += (s, e) => Reset();
            w.PreviewKeyDown += (s, e) => Again = !down.Add(Real(e));
            w.PreviewKeyUp += (s, e) => down.Remove(Real(e));
        }
    }

    static class Look
    {
        static SolidColorBrush Solid(byte a, byte r, byte g, byte b) { var x = new SolidColorBrush(Color.FromArgb(a, r, g, b)); x.Freeze(); return x; }
        static SolidColorBrush White(double a) { return Solid((byte)Math.Round(a * 255), 255, 255, 255); }

        public static readonly Brush Text = White(0.95), Muted = White(0.56), Faint = White(0.36), Line = White(0.09), Picked = White(0.13), Edge = White(0.14), Well = White(0.06), Soft = White(0.1), Over = White(0.18), Clear = Solid(1, 0, 0, 0);
        public static readonly Brush Glass = Solid(248, 0x1C, 0x1C, 0x1D), Background = Solid(255, 0x14, 0x14, 0x14), Raised = Solid(255, 0x26, 0x26, 0x26), Hover = Solid(255, 0x33, 0x33, 0x33), Rule = Solid(255, 0x30, 0x30, 0x30), Strong = Solid(255, 0x47, 0x47, 0x47);
        public static readonly Brush Ink = Solid(255, 0xF4, 0xF4, 0xF4), Quiet = Solid(255, 0xA6, 0xA6, 0xA6), Warn = Solid(255, 0xE3, 0xB3, 0x41), Bad = Solid(255, 0xF0, 0x70, 0x70), Ok = Solid(255, 0x6F, 0xCF, 0x97);
        public static readonly FontFamily Font = new FontFamily("Segoe UI Variable Text, Segoe UI");
        public static bool Reduced { get { return !SystemParameters.ClientAreaAnimation; } }

        public static readonly Dictionary<string, string> Icons = new Dictionary<string, string> {
            { "search", "M7 2.5 A4.5 4.5 0 1 1 6.99 2.5 M10.3 10.3 L13.5 13.5" }, { "video", "M2.5 4 H10.5 V12 H2.5 Z M10.5 7 L13.5 5 V11 L10.5 9" }, { "audio", "M3 6.5 V9.5 M5.5 4 V12 M8 2.5 V13.5 M10.5 5 V11 M13 6.5 V9.5" },
            { "preset", "M3 13 L9.5 6.5 M11 2 V5 M9.5 3.5 H12.5 M13 7.5 V9.5 M12 8.5 H14 M5.5 3 V5 M4.5 4 H6.5" }, { "transition", "M2.5 3 H13.5 V13 H2.5 Z M13.5 3 L2.5 13" }, { "command", "M5.5 5.5 H10.5 V10.5 H5.5 Z M5.5 5.5 H4 A1.5 1.5 0 1 1 5.5 4 Z M10.5 5.5 V4 A1.5 1.5 0 1 1 12 5.5 Z M10.5 10.5 H12 A1.5 1.5 0 1 1 10.5 12 Z M5.5 10.5 V12 A1.5 1.5 0 1 1 4 10.5 Z" },
            { "tag", "M2.5 3 H8 L13.5 8.5 L8.5 13.5 L2.5 8 Z M5.5 5.9 V6" }, { "missing", "M8 2 A6 6 0 1 1 7.99 2 M6.2 6.2 A1.8 1.8 0 1 1 8 8.2 V9.2 M8 11.2 V11.3" }, { "warn", "M8 2 A6 6 0 1 1 7.99 2 M8 5 V8.7 M8 10.9 V11" }, { "done", "M8 2 A6 6 0 1 1 7.99 2 M5.3 8.2 L7.2 10.1 L10.8 6.2" }, { "down", "M8 2 A6 6 0 1 1 7.99 2 M8 4.8 V11 M5.5 8.6 L8 11.1 L10.5 8.6" },
            { "close", "M4 4 L12 12 M12 4 L4 12" }, { "clear", "M8 2 A6 6 0 1 1 7.99 2 M6 6 L10 10 M10 6 L6 10" }, { "back", "M10 3 L5 8 L10 13" }, { "chevron", "M4 6 L8 10 L12 6" }, { "folder", "M2.5 4 H6.5 L8 5.5 H13.5 V12.5 H2.5 Z" }, { "copy", "M5.5 5.5 H13 V13.5 H5.5 Z M5.5 10.5 H3 V2.5 H10.5 V5.5" },
            { "again", "M12.5 8 A4.5 4.5 0 1 1 11 4.6 M11.2 2 V4.9 H8.3" }, { "clock", "M8 2 A6 6 0 1 1 7.99 2 M8 4.5 V8 L10.5 9.5" }, { "settings", "M2.5 5 H8 M11 5 H13.5 M9.5 3.5 V6.5 M2.5 11 H5 M8 11 H13.5 M6.5 9.5 V12.5" }, { "info", "M8 2 A6 6 0 1 1 7.99 2 M8 7.4 V11 M8 5 V5.1" }, { "import", "M8 2.5 V9.5 M5.2 7 L8 9.8 L10.8 7 M2.5 10 V13.5 H13.5 V10" }, { "trash", "M3 4.5 H13 M6 4.5 V3 H10 V4.5 M4.3 4.5 L5 13.5 H11 L11.7 4.5" }, { "check", "M3.5 8.5 L6.5 11.5 L12.5 4.5" }, { "scope", "M8 3.5 A4.5 4.5 0 1 1 7.99 3.5 M8 1.5 V5 M8 11 V14.5 M1.5 8 H5 M11 8 H14.5" }, { "arrow", "M8 2.5 V10.5 M4.5 7.2 L8 10.7 L11.5 7.2 M3 13.5 H13" }, { "pin", "M6 2.5 H10 L9.6 7 L11.5 9 H4.5 L6.4 7 Z M8 9 V13.5" }, { "speaker", "M2.5 6 H5 L8 3.5 V12.5 L5 10 H2.5 Z M10.3 6 A3 3 0 0 1 10.3 10 M12.2 4.2 A5.6 5.6 0 0 1 12.2 11.8" }, { "mute", "M2.5 6 H5 L8 3.5 V12.5 L5 10 H2.5 Z M10.5 6.2 L14 9.8 M14 6.2 L10.5 9.8" }, { "scissors", "M4.5 2.6 A1.8 1.8 0 1 1 4.49 2.6 M4.5 9.8 A1.8 1.8 0 1 1 4.49 9.8 M5.9 5.6 L12.8 12.6 M5.9 10.4 L12.8 3.4" }, { "more", "M3.5 8 H3.6 M8 8 H8.1 M12.5 8 H12.6" } };

        public static Path Icon(string name, double size, Brush b)
        {
            var g = Geometry.Parse("M0 0 M16 16 " + Icons[name]);
            return new Path { Data = g, Stroke = b, StrokeThickness = 1.35 * 16 / Math.Max(size, 12), StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round, Width = size, Height = size, Stretch = Stretch.Uniform, SnapsToDevicePixels = false, IsHitTestVisible = false };
        }

        public static TextBlock Label(string s, double size, Brush b, FontWeight? w = null) { return new TextBlock { Text = s, FontSize = size, Foreground = b, FontWeight = w ?? FontWeights.Normal, FontFamily = Font, TextTrimming = TextTrimming.CharacterEllipsis, VerticalAlignment = VerticalAlignment.Center }; }
        public static TextBlock Note(string s, Brush b, double size = 11.5) { var t = Label(s, size, b); t.TextWrapping = TextWrapping.Wrap; t.TextTrimming = TextTrimming.None; return t; }

        public static BitmapImage Picture(string resource)
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
            {
                if (s == null) return null;
                var i = new BitmapImage();
                i.BeginInit();
                i.CacheOption = BitmapCacheOption.OnLoad;
                i.StreamSource = s;
                i.EndInit();
                i.Freeze();
                return i;
            }
        }

        public static void Say(UIElement from, string text)
        {
            if (!AutomationPeer.ListenerExists(AutomationEvents.LiveRegionChanged)) return;
            var p = UIElementAutomationPeer.CreatePeerForElement(from);
            AutomationProperties.SetName(from, text);
            if (p != null) p.RaiseAutomationEvent(AutomationEvents.LiveRegionChanged);
        }

        public static void Open(string target) { try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); } catch (Exception) { } }

        public static void Reveal(string file)
        {
            if (file.IndexOf('"') >= 0) return;
            try { Process.Start(new ProcessStartInfo("explorer.exe", "/select,\"" + file + "\"") { UseShellExecute = false }); } catch (Exception) { }
        }

        public static void Resources(ResourceDictionary d)
        {
            d[SystemColors.HighlightBrushKey] = Strong;
            d[SystemColors.HighlightTextBrushKey] = Ink;
            d[typeof(ScrollBar)] = System.Windows.Markup.XamlReader.Parse(@"<Style xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' TargetType='ScrollBar'><Setter Property='Width' Value='10'/><Setter Property='MinWidth' Value='10'/><Setter Property='Background' Value='Transparent'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='ScrollBar'><Grid Background='#01000000'><Track x:Name='PART_Track' IsDirectionReversed='True'><Track.Thumb><Thumb><Thumb.Template><ControlTemplate TargetType='Thumb'><Border Background='#47FFFFFF' CornerRadius='3' Margin='2,2,2,2'/></ControlTemplate></Thumb.Template></Thumb></Track.Thumb></Track></Grid></ControlTemplate></Setter.Value></Setter></Style>");
        }
    }

    public sealed class Tap : Button
    {
        public enum Kind { Primary, Plain, Soft, Bare }
        readonly Border box = new Border();
        readonly Kind kind;
        bool lit;

        public Tap(object content, Kind k, Action act, string name = null, double height = 27)
        {
            kind = k;
            Focusable = true;
            Cursor = Cursors.Arrow;
            FocusVisualStyle = null;
            FontFamily = Look.Font;
            var t = content as string;
            var c = t == null ? content as UIElement : new TextBlock { Text = t, FontSize = height < 24 ? 11.5 : 12, FontWeight = k == Kind.Primary ? FontWeights.SemiBold : FontWeights.Medium, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            box.Child = c;
            box.Height = height;
            box.CornerRadius = new CornerRadius(height < 24 ? 6 : 5);
            box.Padding = new Thickness(k == Kind.Bare ? 0 : height < 24 ? 9 : 12, 0, k == Kind.Bare ? 0 : height < 24 ? 9 : 12, 0);
            box.BorderThickness = new Thickness(1);
            if (k == Kind.Bare) box.Width = height;
            var f = new FrameworkElementFactory(typeof(ContentPresenter));
            Template = new ControlTemplate(typeof(Tap)) { VisualTree = f };
            Content = box;
            AutomationProperties.SetName(this, name ?? t ?? "");
            if (k == Kind.Bare && name != null) ToolTip = name;
            Click += (s, e) => act();
            MouseEnter += (s, e) => Paint();
            MouseLeave += (s, e) => Paint();
            GotKeyboardFocus += (s, e) => Paint();
            LostKeyboardFocus += (s, e) => Paint();
            IsEnabledChanged += (s, e) => Paint();
            Paint();
        }

        public bool Lit { get { return lit; } set { lit = value; Paint(); } }

        protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (e.Key == Key.Enter && !Held.Again) { e.Handled = true; OnClick(); } }

        void Paint()
        {
            var over = IsMouseOver && IsEnabled;
            box.Opacity = IsEnabled ? 1 : 0.38;
            box.Background = kind == Kind.Primary ? (over ? Brushes.White : Look.Ink) : kind == Kind.Plain ? (over ? Look.Hover : Look.Raised) : kind == Kind.Soft ? (over ? Look.Over : Look.Soft) : over || lit ? Look.Picked : Look.Clear;
            box.BorderBrush = IsKeyboardFocused && InputManager.Current.MostRecentInputDevice is KeyboardDevice ? Look.Ink : kind == Kind.Plain ? Look.Strong : Brushes.Transparent;
            var fore = kind == Kind.Primary ? Look.Background : kind == Kind.Bare ? (over || lit ? Look.Text : Look.Muted) : Look.Ink;
            var t = box.Child as TextBlock;
            if (t != null) t.Foreground = fore;
            var p = box.Child as Path;
            if (p != null) p.Stroke = fore;
        }

        public static Tap Glyph(string icon, string name, Action act, double size = 24) { return new Tap(Look.Icon(icon, 13, Look.Muted), Kind.Bare, act, name, size); }
    }

    public sealed class Switch : ToggleButton
    {
        public Switch(bool on, string name, Action<bool> set)
        {
            var knob = new Ellipse { Width = 12, Height = 12, Fill = Brushes.White, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(2, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
            var track = new Border { Width = 30, Height = 18, CornerRadius = new CornerRadius(9), BorderThickness = new Thickness(1), Child = knob };
            Template = new ControlTemplate(typeof(Switch)) { VisualTree = new FrameworkElementFactory(typeof(ContentPresenter)) };
            Content = track;
            FocusVisualStyle = null;
            AutomationProperties.SetName(this, name);
            Action paint = () => { var v = IsChecked == true; knob.Margin = new Thickness(v ? 14 : 2, 0, 0, 0); track.Background = v ? new SolidColorBrush(Color.FromRgb(0x8C, 0x8C, 0x8C)) : Look.Hover; track.BorderBrush = IsKeyboardFocused ? Look.Ink : Brushes.Transparent; };
            IsChecked = on;
            paint();
            Checked += (s, e) => { paint(); set(true); };
            Unchecked += (s, e) => { paint(); set(false); };
            GotKeyboardFocus += (s, e) => paint();
            LostKeyboardFocus += (s, e) => paint();
        }
    }

    public static class Menus
    {
        public static ContextMenu Make()
        {
            var border = new FrameworkElementFactory(typeof(Border));
            border.SetValue(Border.BackgroundProperty, Look.Raised);
            border.SetValue(Border.BorderBrushProperty, Look.Strong);
            border.SetValue(Border.BorderThicknessProperty, new Thickness(1));
            border.SetValue(Border.CornerRadiusProperty, new CornerRadius(8));
            border.SetValue(Border.PaddingProperty, new Thickness(4));
            border.AppendChild(new FrameworkElementFactory(typeof(ItemsPresenter)));
            return new ContextMenu { Template = new ControlTemplate(typeof(ContextMenu)) { VisualTree = border }, HasDropShadow = false, FontFamily = Look.Font, FontSize = 12.5 };
        }

        public static MenuItem Add(ContextMenu m, string text, Action act, bool check = false, string gesture = null)
        {
            var row = new DockPanel { MinWidth = 150 };
            var tick = new Grid { Width = 18 };
            if (check) tick.Children.Add(Look.Icon("check", 11, Look.Ink));
            row.Children.Add(tick);
            if (gesture != null) { var g = Look.Label(gesture, 11.5, Look.Quiet); g.Margin = new Thickness(24, 0, 0, 0); DockPanel.SetDock(g, Dock.Right); row.Children.Add(g); }
            row.Children.Add(Look.Label(text, 12.5, act == null ? Look.Quiet : Look.Ink));
            var box = new Border { Child = row, Padding = new Thickness(5, 5, 12, 5), CornerRadius = new CornerRadius(5), Background = Look.Clear };
            var i = new MenuItem { Template = new ControlTemplate(typeof(MenuItem)) { VisualTree = Present() }, Tag = box, Header = box, IsEnabled = act != null, FocusVisualStyle = null };
            AutomationProperties.SetName(i, text);
            i.IsKeyboardFocusWithinChanged += (s, e) => box.Background = i.IsKeyboardFocusWithin ? Look.Hover : Look.Clear;
            i.MouseEnter += (s, e) => { if (act != null) box.Background = Look.Hover; };
            i.MouseLeave += (s, e) => box.Background = Look.Clear;
            if (act != null) i.Click += (s, e) => act();
            m.Items.Add(i);
            return i;
        }

        static FrameworkElementFactory Present() { var f = new FrameworkElementFactory(typeof(ContentPresenter)); f.SetValue(ContentPresenter.ContentSourceProperty, "Header"); return f; }
        public static void Rule(ContextMenu m) { m.Items.Add(new Separator { Template = new ControlTemplate(typeof(Separator)) { VisualTree = Line() } }); }
        static FrameworkElementFactory Line() { var f = new FrameworkElementFactory(typeof(Border)); f.SetValue(FrameworkElement.HeightProperty, 1.0); f.SetValue(FrameworkElement.MarginProperty, new Thickness(6, 4, 6, 4)); f.SetValue(Border.BackgroundProperty, Look.Strong); return f; }

        public static Tap Pick<T>(string name, IEnumerable<KeyValuePair<T, string>> options, T value, Action<T> set, Tap.Kind kind = Tap.Kind.Plain, double width = 0, string brief = null)
        {
            var l = options.ToList();
            var label = Look.Label(brief ?? l.Where(o => Equals(o.Key, value)).Select(o => o.Value).FirstOrDefault() ?? "", 12, Look.Ink, FontWeights.Medium);
            var row = new DockPanel();
            var arrow = Look.Icon("chevron", 10, Look.Quiet);
            arrow.Margin = new Thickness(7, 1, 0, 0);
            DockPanel.SetDock(arrow, Dock.Right);
            row.Children.Add(arrow);
            row.Children.Add(label);
            Tap t = null;
            t = new Tap(row, kind, () =>
            {
                var m = Make();
                foreach (var o in l) { var v = o.Key; Add(m, o.Value, () => set(v), Equals(v, value)); }
                m.PlacementTarget = t;
                m.Placement = PlacementMode.Bottom;
                m.IsOpen = true;
            }, name + ", " + label.Text);
            if (width > 0) t.Width = width;
            return t;
        }
    }

    class Floating : Window
    {
        public const double Margins = 18;
        public readonly Border Surface;
        protected readonly ScaleTransform Zoom = new ScaleTransform(1, 1);
        readonly bool keys;
        public IntPtr Handle { get; private set; }

        public Floating(bool takesKeys, double radius)
        {
            keys = takesKeys;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ShowInTaskbar = false;
            Topmost = true;
            ShowActivated = takesKeys;
            WindowStartupLocation = WindowStartupLocation.Manual;
            FontFamily = Look.Font;
            UseLayoutRounding = true;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
            Held.Watch(this);
            Look.Resources(Resources);
            Surface = new Border { CornerRadius = new CornerRadius(radius), Background = Look.Glass, BorderBrush = Look.Edge, BorderThickness = new Thickness(1), Margin = new Thickness(Margins), RenderTransform = Zoom, RenderTransformOrigin = new Point(0.5, 0), SnapsToDevicePixels = true };
            var shade = new Border { CornerRadius = new CornerRadius(radius), Background = Look.Glass, Margin = new Thickness(Margins), Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 24, ShadowDepth = 5, Direction = 270, Opacity = 0.5, RenderingBias = System.Windows.Media.Effects.RenderingBias.Performance }, IsHitTestVisible = false };
            var g = new Grid();
            g.Children.Add(shade);
            g.Children.Add(Surface);
            Content = g;
            Handle = new WindowInteropHelper(this).EnsureHandle();
            Native.SetWindowLong(Handle, Native.GWL_EXSTYLE, Native.GetWindowLong(Handle, Native.GWL_EXSTYLE) | Native.WS_EX_TOOLWINDOW | (takesKeys ? 0 : Native.WS_EX_NOACTIVATE | Native.WS_EX_TRANSPARENT));
            HwndSource.FromHwnd(Handle).AddHook((IntPtr h, int m, IntPtr a, IntPtr b, ref bool done) => { if (m == Native.WM_MOUSEACTIVATE && !keys) { done = true; return new IntPtr(3); } return IntPtr.Zero; });
        }

        public static IntPtr MonitorAt(Native.POINT p) { return Native.MonitorFromPoint(p, 2); }
        public static IntPtr MonitorOf(IntPtr window) { if (window != IntPtr.Zero && Native.IsWindow(window)) return Native.MonitorFromWindow(window, 2); Native.POINT p; Native.GetCursorPos(out p); return MonitorAt(p); }

        public void MoveTo(double x, double y) { Native.SetWindowPos(Handle, IntPtr.Zero, (int)Math.Round(x), (int)Math.Round(y), 0, 0, 0x0001 | 0x0004 | 0x0010); }

        public void Fade(double to, double ms, Action then = null)
        {
            BeginAnimation(OpacityProperty, null);
            if (ms <= 0) { Opacity = to; if (then != null) then(); return; }
            var a = new DoubleAnimation(to, TimeSpan.FromMilliseconds(ms)) { EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut } };
            if (then != null) a.Completed += (s, e) => then();
            BeginAnimation(OpacityProperty, a);
        }
    }

    sealed class Toast
    {
        readonly Floating window = new Floating(false, 12);
        readonly TextBlock head = Look.Label("", 13, Look.Text, FontWeights.Medium), body = Look.Note("", Look.Muted, 12);
        readonly Grid mark = new Grid { Width = 18, VerticalAlignment = VerticalAlignment.Top, Margin = new Thickness(0, 1, 11, 0) };
        readonly DispatcherTimer timer = new DispatcherTimer();
        bool smooth;
        public string Text { get; private set; }
        public readonly List<string> Log = new List<string>();

        public Toast()
        {
            Text = "";
            head.TextWrapping = TextWrapping.Wrap;
            head.TextTrimming = TextTrimming.None;
            var words = new StackPanel { MaxWidth = 390 };
            words.Children.Add(head);
            words.Children.Add(body);
            var row = new DockPanel { Margin = new Thickness(14, 12, 16, 12) };
            row.Children.Add(mark);
            row.Children.Add(words);
            window.Surface.Child = row;
            window.SizeToContent = SizeToContent.WidthAndHeight;
            timer.Tick += (s, e) => { timer.Stop(); window.Fade(0, smooth ? 180 : 0, () => { if (window.Opacity < 0.05) Hide(); }); };
        }

        public void Show(string icon, string title, string text, IntPtr near, bool corner, bool animated)
        {
            smooth = animated;
            Text = string.IsNullOrEmpty(text) ? title : title + " | " + text;
            Log.Add(Text);
            head.Text = title;
            body.Text = text ?? "";
            body.Visibility = string.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible;
            mark.Children.Clear();
            mark.Children.Add(Look.Icon(icon, 17, Look.Muted));
            var m = Floating.MonitorOf(near);
            var a = Native.Work(m);
            if (!window.IsVisible) { window.Opacity = 0; window.MoveTo(a.Left + 40, a.Top + 40); window.Show(); }
            window.UpdateLayout();
            Native.RECT r;
            Native.GetWindowRect(window.Handle, out r);
            int w = r.Right - r.Left, h = r.Bottom - r.Top;
            if (corner) window.MoveTo(a.Right - w, a.Bottom - h); else window.MoveTo((a.Left + a.Right - w) / 2.0, a.Top + (a.Bottom - a.Top) * 0.22 - Floating.Margins * Native.Scale(m));
            window.Fade(1, animated ? 110 : 0);
            Look.Say(head, Text);
            timer.Stop();
            timer.Interval = TimeSpan.FromMilliseconds(Math.Min(8000, 2600 + Text.Length * 28));
            timer.Start();
        }

        public void Hide() { timer.Stop(); Text = ""; window.Hide(); }
    }

    public sealed class Recorder : Border
    {
        public Recorder(Action<int, int> record, Action cancel)
        {
            Width = 150;
            Height = 27;
            CornerRadius = new CornerRadius(5);
            BorderBrush = Look.Ink;
            BorderThickness = new Thickness(1);
            Background = Look.Background;
            Focusable = true;
            FocusVisualStyle = null;
            Child = new TextBlock { Text = "Press keys", FontSize = 12, Foreground = Look.Quiet, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(this, "Press the new shortcut, or Escape to cancel");
            var ended = false;
            Action<Action> end = f => { if (ended) return; ended = true; f(); };
            Loaded += (s, e) => Focus();
            LostKeyboardFocus += (s, e) => end(cancel);
            PreviewKeyDown += (s, e) =>
            {
                e.Handled = true;
                var k = e.Key == Key.System ? e.SystemKey : e.Key == Key.ImeProcessed ? e.ImeProcessedKey : e.Key;
                if (k == Key.LeftAlt || k == Key.RightAlt || k == Key.LeftCtrl || k == Key.RightCtrl || k == Key.LeftShift || k == Key.RightShift || k == Key.LWin || k == Key.RWin) return;
                var m = Keyboard.Modifiers;
                var mods = ((m & ModifierKeys.Alt) != 0 ? 1 : 0) | ((m & ModifierKeys.Control) != 0 ? 2 : 0) | ((m & ModifierKeys.Shift) != 0 ? 4 : 0);
                if (k == Key.Escape && mods == 0) { end(cancel); return; }
                end(() => record(KeyInterop.VirtualKeyFromKey(k), mods));
            };
        }
    }

    public static class Page
    {
        public static Border Row(string title, string note, UIElement control, bool bad = false)
        {
            var d = new DockPanel { LastChildFill = true };
            if (control != null) { DockPanel.SetDock(control, Dock.Right); var f = control as FrameworkElement; if (f != null) { f.VerticalAlignment = VerticalAlignment.Center; f.Margin = new Thickness(16, 0, 0, 0); } d.Children.Add(control); }
            var s = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            var t = Look.Label(title, 12.5, Look.Ink, FontWeights.Medium);
            t.HorizontalAlignment = HorizontalAlignment.Left;
            s.Children.Add(t);
            if (!string.IsNullOrEmpty(note)) { var n = Look.Note(note, bad ? Look.Bad : Look.Quiet); n.Margin = new Thickness(0, 2, 0, 0); s.Children.Add(n); }
            d.Children.Add(s);
            return new Border { Child = d, Padding = new Thickness(0, 9, 0, 9), BorderBrush = Look.Rule, BorderThickness = new Thickness(0, 0, 0, 1) };
        }

        public static TextBox Input(string value, string name, double width, Action<string> commit)
        {
            var t = new TextBox { Text = value, Width = width, Height = 27, FontSize = 12.5, FontFamily = Look.Font, Foreground = Look.Ink, Background = Look.Raised, BorderBrush = Look.Strong, CaretBrush = Look.Ink, Padding = new Thickness(5, 3, 5, 3), VerticalContentAlignment = VerticalAlignment.Center };
            AutomationProperties.SetName(t, name);
            t.LostKeyboardFocus += (s, e) => commit(t.Text);
            t.KeyDown += (s, e) => { if (e.Key == Key.Enter) { e.Handled = true; commit(t.Text); } };
            return t;
        }

        static TextBlock Link(string text, string url)
        {
            var h = new Hyperlink(new Run(text)) { Foreground = Look.Ink, ToolTip = url, Focusable = true };
            h.Click += (s, e) => Look.Open(url);
            return new TextBlock(h) { FontSize = 12, FontFamily = Look.Font };
        }

        public static StackPanel About(string tool, string version, string notices, string extra = null)
        {
            var s = new StackPanel { Margin = new Thickness(0, 20, 0, 20) };
            var logo = new Image { Source = Look.Picture("logo.png"), Width = 300, HorizontalAlignment = HorizontalAlignment.Left, Stretch = Stretch.Uniform };
            RenderOptions.SetBitmapScalingMode(logo, BitmapScalingMode.HighQuality);
            AutomationProperties.SetName(logo, "Orsted");
            Action<UIElement> add = e => { var f = e as FrameworkElement; if (f != null) f.Margin = new Thickness(0, 0, 0, 11); s.Children.Add(e); };
            add(logo);
            var name = new TextBlock { FontSize = 12, FontFamily = Look.Font };
            name.Inlines.Add(new Run(tool) { FontWeight = FontWeights.SemiBold, Foreground = Look.Ink });
            name.Inlines.Add(new Run("  " + version) { Foreground = Look.Quiet });
            add(name);
            add(Look.Note("Orsted is an independent collection of free tools built to make video editing faster and simpler.", Look.Quiet, 12));
            var who = new StackPanel();
            who.Children.Add(Look.Note("Created by Leonardo Portella", Look.Quiet, 12));
            who.Children.Add(Link("@leooeditas", "https://x.com/leooeditas"));
            add(who);
            add(Link("orsted.tools", "https://orsted.tools"));
            if (File.Exists(notices)) add(new Tap("Third-party notices", Tap.Kind.Plain, () => Look.Open(notices)) { HorizontalAlignment = HorizontalAlignment.Left });
            if (extra != null) add(Look.Note(extra, Look.Quiet));
            add(Look.Note("Adobe and Premiere Pro are trademarks of Adobe. Orsted is not affiliated with or endorsed by Adobe.", Look.Quiet, 11));
            return s;
        }
    }

    public class SettingsWindow : Window
    {
        readonly StackPanel bar = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 10, 0, 12) };
        readonly StackPanel page = new StackPanel { Margin = new Thickness(22, 0, 22, 14) };
        readonly ScrollViewer scroll;
        readonly KeyValuePair<string, string>[] tabs;
        readonly Action<string, StackPanel> fill;
        public string Tab { get; private set; }
        public Action Back = () => { };
        public Action Ended = () => { };

        public SettingsWindow(string title, double width, KeyValuePair<string, string>[] tabs, Action<string, StackPanel> fill)
        {
            this.tabs = tabs;
            this.fill = fill;
            Title = title;
            Width = width;
            Height = 600;
            ResizeMode = ResizeMode.NoResize;
            Background = Look.Background;
            Topmost = true;
            ShowInTaskbar = false;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            FontFamily = Look.Font;
            UseLayoutRounding = true;
            Held.Watch(this);
            Look.Resources(Resources);
            var d = new DockPanel();
            DockPanel.SetDock(bar, Dock.Top);
            d.Children.Add(bar);
            var line = new Border { Height = 1, Background = Look.Rule };
            DockPanel.SetDock(line, Dock.Top);
            d.Children.Add(line);
            scroll = new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Content = page, Focusable = false };
            d.Children.Add(scroll);
            Content = d;
            SourceInitialized += (s, e) => Dark(new WindowInteropHelper(this).Handle);
            PreviewKeyDown += (s, e) => { if ((e.Key == Key.Escape && !(Keyboard.FocusedElement is Recorder)) || (e.Key == Key.W && Keyboard.Modifiers == ModifierKeys.Control)) { e.Handled = true; Close(); } };
            Closing += (s, e) => { e.Cancel = true; Ended(); Back(); Hide(); };
        }

        [System.Runtime.InteropServices.DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int size);
        public static void Dark(IntPtr h) { var on = 1; try { if (DwmSetWindowAttribute(h, 20, ref on, 4) != 0) DwmSetWindowAttribute(h, 19, ref on, 4); } catch (Exception) { } }

        public void Open(string tab)
        {
            Go(tab);
            if (!IsVisible) Show();
            Activate();
            Native.Focus(new WindowInteropHelper(this).Handle);
            Hold();
        }

        void Hold()
        {
            var f = Keyboard.FocusedElement as DependencyObject;
            if (IsActive && !(f is Recorder) && (f == null || GetWindow(f) != this)) { Focusable = true; Keyboard.Focus(this); }
        }

        void Go(string tab)
        {
            Tab = tabs.Any(t => t.Key == tab) ? tab : tabs[0].Key;
            bar.Children.Clear();
            foreach (var t in tabs)
            {
                var k = t.Key;
                var b = new Tap(t.Value, Tap.Kind.Soft, () => Go(k)) { Margin = new Thickness(1, 0, 1, 0), Opacity = k == Tab ? 1 : 0.6 };
                bar.Children.Add(b);
            }
            Render();
            scroll.ScrollToTop();
        }

        public void Render()
        {
            if (Tab == null) return;
            page.Children.Clear();
            fill(Tab, page);
            Dispatcher.BeginInvoke(DispatcherPriority.Input, new Action(Hold));
        }
    }
}
