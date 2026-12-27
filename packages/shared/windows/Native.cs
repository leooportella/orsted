using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;

namespace Orsted
{
    static class Native
    {
        public const int WM_HOTKEY = 0x312, WM_NCHITTEST = 0x84, WM_MOUSEACTIVATE = 0x21, WM_DPICHANGED = 0x2E0, GWL_EXSTYLE = -20;
        public const int WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x08000000, WS_EX_TRANSPARENT = 0x20;
        public const uint EVENT_SYSTEM_FOREGROUND = 3, MOD_NOREPEAT = 0x4000;

        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
        [StructLayout(LayoutKind.Sequential)] struct ENTRY { public uint Size, Usage, Pid; public IntPtr Heap; public uint Module, Threads, Parent; public int Priority; public uint Flags; [MarshalAs(UnmanagedType.ByValArray, SizeConst = 520)] public byte[] Name; }
        public delegate void WinEvent(IntPtr hook, uint type, IntPtr window, int obj, int child, uint thread, uint time);

        [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
        [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h, int id);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
        delegate bool EachWindow(IntPtr h, IntPtr x);
        [DllImport("user32.dll")] static extern bool EnumWindows(EachWindow f, IntPtr x);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);

        public static bool Clicked()
        {
            var any = false;
            foreach (var k in new[] { 1, 2, 4, 5, 6 }) any |= GetAsyncKeyState(k) != 0;
            return any;
        }

        public static uint Owner(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }

        public static bool Shown(string title, IntPtr except)
        {
            var found = false;
            var me = (uint)Process.GetCurrentProcess().Id;
            EnumWindows((h, x) =>
            {
                if (h == except || !IsWindowVisible(h)) return true;
                var s = new StringBuilder(200);
                GetWindowText(h, s, 200);
                found = s.ToString().Trim() == title && Owner(h) != me;
                return !found;
            }, IntPtr.Zero);
            return found;
        }

        public static bool Pressed(int vk) { return GetAsyncKeyState(vk) < 0; }
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module, WinEvent f, uint pid, uint thread, uint flags);
        [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
        [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT p, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
        [DllImport("user32.dll")] public static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr m, int type, out uint x, out uint y);
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder s, ref int size);
        [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32FirstW")] static extern bool First(IntPtr s, ref ENTRY e);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "Process32NextW")] static extern bool Next(IntPtr s, ref ENTRY e);

        public static string PathOf(uint pid)
        {
            var h = OpenProcess(0x1000, false, pid);
            if (h == IntPtr.Zero) return "";
            try { var n = 1024; var s = new StringBuilder(n); return QueryFullProcessImageName(h, 0, s, ref n) ? s.ToString() : ""; } finally { CloseHandle(h); }
        }

        static Dictionary<uint, uint> Parents()
        {
            var parents = new Dictionary<uint, uint>();
            var s = CreateToolhelp32Snapshot(2, 0);
            if (s == new IntPtr(-1)) return parents;
            try { var e = new ENTRY { Size = (uint)Marshal.SizeOf(typeof(ENTRY)) }; for (var ok = First(s, ref e); ok; ok = Next(s, ref e)) parents[e.Pid] = e.Parent; } finally { CloseHandle(s); }
            return parents;
        }

        public static string NameOf(uint pid) { try { return Path.GetFileNameWithoutExtension(PathOf(pid)); } catch (ArgumentException) { return ""; } }

        public static uint Ancestor(string image)
        {
            var parents = Parents();
            uint at = (uint)Process.GetCurrentProcess().Id, similar = 0;
            for (var i = 0; i < 12 && parents.TryGetValue(at, out at) && at != 0; i++)
            {
                if (string.Equals(PathOf(at), image, StringComparison.OrdinalIgnoreCase)) return at;
                if (similar == 0 && NameOf(at).StartsWith("Adobe Premiere Pro", StringComparison.OrdinalIgnoreCase)) similar = at;
            }
            return similar;
        }

        public static bool Under(uint pid, uint ancestor)
        {
            var parents = Parents();
            for (var i = 0; i < 12 && parents.TryGetValue(pid, out pid) && pid != 0; i++) if (pid == ancestor) return true;
            return false;
        }

        public static double Scale(IntPtr monitor) { uint x, y; try { return GetDpiForMonitor(monitor, 0, out x, out y) == 0 ? x / 96.0 : 1; } catch (Exception) { return 1; } }
        public static RECT Work(IntPtr monitor) { var i = new MONITORINFO { Size = Marshal.SizeOf(typeof(MONITORINFO)) }; GetMonitorInfo(monitor, ref i); return i.Work; }
        public static double Clock { get { return Stopwatch.GetTimestamp() * 1000.0 / Stopwatch.Frequency; } }
        public static long Now { get { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); } }

        public static bool Focus(IntPtr h)
        {
            if (h == IntPtr.Zero || !IsWindow(h)) return false;
            if (GetForegroundWindow() == h) return true;
            if (SetForegroundWindow(h) && GetForegroundWindow() == h) return true;
            uint pid;
            var other = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
            var me = GetCurrentThreadId();
            if (other == 0 || other == me) return false;
            AttachThreadInput(me, other, true);
            try { SetForegroundWindow(h); } finally { AttachThreadInput(me, other, false); }
            return GetForegroundWindow() == h;
        }
    }

    public sealed class Shortcut
    {
        public int code = -1, mods;
        public string label = "None";
        public Shortcut() { }
        public Shortcut(int c, int m) { code = c; mods = m; label = Keys.Label(c, m); }
        public bool On { get { return code >= 0; } }
        public bool Same(Shortcut o) { return o != null && o.code == code && o.mods == mods; }
    }

    public static class Keys
    {
        public const int Alt = 1, Ctrl = 2, Shift = 4;
        static readonly Dictionary<int, string> Names = Make();

        static Dictionary<int, string> Make()
        {
            var d = new Dictionary<int, string> { { 32, "Space" }, { 13, "Enter" }, { 9, "Tab" }, { 33, "Page Up" }, { 34, "Page Down" }, { 35, "End" }, { 36, "Home" }, { 37, "←" }, { 38, "↑" }, { 39, "→" }, { 40, "↓" }, { 45, "Insert" }, { 46, "Delete" }, { 186, ";" }, { 187, "=" }, { 188, "," }, { 189, "-" }, { 190, "." }, { 191, "/" }, { 192, "`" }, { 219, "[" }, { 220, "\\" }, { 221, "]" }, { 222, "'" } };
            for (var i = 48; i <= 57; i++) d[i] = ((char)i).ToString();
            for (var i = 65; i <= 90; i++) d[i] = ((char)i).ToString();
            for (var i = 1; i <= 12; i++) d[111 + i] = "F" + i;
            return d;
        }

        public static string Label(int code, int mods)
        {
            string n;
            return ((mods & Ctrl) != 0 ? "Ctrl+" : "") + ((mods & Alt) != 0 ? "Alt+" : "") + ((mods & Shift) != 0 ? "Shift+" : "") + (Names.TryGetValue(code, out n) ? n : "");
        }

        public static string Problem(int code, int mods)
        {
            if (!Names.ContainsKey(code)) return "That key cannot be used.";
            var f = code >= 112 && code <= 123;
            if ((mods & ~Shift) == 0 && !f) return "Include Ctrl or Alt.";
            if (Reserved(code, mods)) return "Windows already uses " + Label(code, mods) + ".";
            return null;
        }

        public static bool Reserved(int code, int mods)
        {
            if (mods == Alt && (code == 9 || code == 115 || code == 27 || code == 13)) return true;
            if (mods == (Ctrl | Alt) && (code == 46 || code == 9)) return true;
            return code == 123 && mods == 0;
        }
    }

    public sealed class Hotkeys
    {
        readonly HwndSource source;
        readonly string image;
        readonly uint host;
        readonly Native.WinEvent hook;
        readonly Dictionary<int, Shortcut> wanted = new Dictionary<int, Shortcut>();
        readonly HashSet<int> on = new HashSet<int>();
        readonly Dictionary<uint, bool> panels = new Dictionary<uint, bool>();
        readonly Dictionary<int, string> told = new Dictionary<int, string>();
        readonly DispatcherTimer check;
        readonly uint self = (uint)Process.GetCurrentProcess().Id;
        IntPtr seen = new IntPtr(-1);
        bool paused;
        public readonly HashSet<int> Busy = new HashSet<int>();
        public bool Front { get; private set; }
        public IntPtr Window { get; private set; }
        public Action<int, double> Pressed = (k, t) => { };
        public Action<bool> Moved = f => { };
        public Action Changed = () => { };

        public Hotkeys(string hostImage)
        {
            image = hostImage;
            host = Native.Ancestor(hostImage);
            source = new HwndSource(new HwndSourceParameters("Orsted shortcuts") { Width = 0, Height = 0, WindowStyle = 0, ParentWindow = new IntPtr(-3) });
            source.AddHook(Message);
            hook = (a, b, w, c, d, e, f) => source.Dispatcher.BeginInvoke(DispatcherPriority.Send, new Action(() => Look(w)));
            Native.SetWinEventHook(Native.EVENT_SYSTEM_FOREGROUND, Native.EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, hook, 0, 0, 0);
            Log.Write("host", "pid", host, "process", host == 0 ? "not found" : Native.NameOf(host));
            Look(Native.GetForegroundWindow());
            check = new DispatcherTimer(DispatcherPriority.Background) { Interval = TimeSpan.FromSeconds(2) };
            check.Tick += (s, e) => { var w = Native.GetForegroundWindow(); if (w != seen) Look(w); else if (Front && !paused && Busy.Count > 0) Refresh(); };
            check.Start();
        }

        public uint HostId { get { return host; } }

        public bool Paused { get { return paused; } set { paused = value; Refresh(); } }

        public bool Belongs(IntPtr window)
        {
            uint pid;
            Native.GetWindowThreadProcessId(window, out pid);
            return pid != 0 && (Main(pid) || Panel(pid));
        }

        bool Main(uint pid) { return host != 0 ? pid == host : string.Equals(Native.PathOf(pid), image, StringComparison.OrdinalIgnoreCase); }

        bool Panel(uint pid)
        {
            bool known;
            if (pid == self) return false;
            if (panels.TryGetValue(pid, out known)) return known;
            if (panels.Count > 200) panels.Clear();
            return panels[pid] = host != 0 && Native.NameOf(pid).StartsWith("CEPHtmlEngine", StringComparison.OrdinalIgnoreCase) && Native.Under(pid, host);
        }

        IntPtr Message(IntPtr h, int m, IntPtr a, IntPtr b, ref bool done)
        {
            if (m == Native.WM_HOTKEY) { done = true; var t = Native.Clock; var w = Native.GetForegroundWindow(); if (w != seen) Look(w); Log.Write("shortcut.pressed", "id", a.ToInt32(), "front", Front); if (Front) Pressed(a.ToInt32(), t); }
            return IntPtr.Zero;
        }

        void Look(IntPtr window)
        {
            seen = window;
            var pid = Native.Owner(window);
            var host = pid != 0 && Main(pid);
            var own = pid == self;
            var now = host || own || (pid != 0 && Panel(pid));
            if (host) Window = window;
            Log.Detail("front", "process", pid == 0 ? "none" : now ? Native.NameOf(pid) : "another app", "premiere", now);
            if (now == Front) return;
            Front = now;
            Log.Detail("premiere.front", "value", now);
            Refresh();
            if (!own) Moved(now);
        }

        public void Set(Dictionary<int, Shortcut> all)
        {
            foreach (var k in all) { Shortcut was; if (wanted.TryGetValue(k.Key, out was) && (was == null ? k.Value == null : was.Same(k.Value))) continue; Drop(k.Key); Busy.Remove(k.Key); wanted[k.Key] = k.Value; }
            Refresh();
        }

        void Drop(int k) { if (on.Remove(k)) Native.UnregisterHotKey(source.Handle, k); }

        void Refresh()
        {
            foreach (var k in wanted.Keys.ToList())
            {
                var s = wanted[k];
                if (!Front || paused || s == null || !s.On) { Drop(k); continue; }
                if (on.Contains(k)) continue;
                if (Native.RegisterHotKey(source.Handle, k, (uint)s.mods | Native.MOD_NOREPEAT, (uint)s.code)) { on.Add(k); Busy.Remove(k); Tell(k, s, "registered"); }
                else { var e = Marshal.GetLastWin32Error(); Busy.Add(k); Tell(k, s, e == 1409 ? "taken by another app" : "refused, error " + e); }
            }
            Changed();
        }

        void Tell(int k, Shortcut s, string state)
        {
            string was;
            var now = s.label + " " + state;
            if (told.TryGetValue(k, out was) && was == now) return;
            told[k] = now;
            Log.Write("shortcut." + (state == "registered" ? "registered" : "failed"), "id", k, "keys", s.label, "code", s.code, "mods", s.mods, "state", state);
        }

        public string Problem(int k) { return Busy.Contains(k) && wanted.ContainsKey(k) && wanted[k] != null && wanted[k].On ? "Not active: another app is using " + wanted[k].label + ". Choose a different one." : null; }

        public void Return() { if (Window != IntPtr.Zero && !Native.IsIconic(Window)) Native.Focus(Window); }
    }

    public sealed class Lines
    {
        readonly Stream output;
        readonly object gate = new object();

        public Lines(Stream input, Stream output, Dispatcher to, Action<Dictionary<string, object>> take, Action closed)
        {
            this.output = output;
            var t = new System.Threading.Thread(() =>
            {
                try
                {
                    using (var r = new StreamReader(input, new UTF8Encoding(false)))
                        for (string l; (l = r.ReadLine()) != null; )
                        {
                            Dictionary<string, object> m;
                            try { m = Json.Read(l); } catch (Exception) { continue; }
                            if (m != null) to.BeginInvoke(take, m);
                        }
                }
                catch (Exception) { }
                to.BeginInvoke(closed);
            }) { IsBackground = true };
            t.Start();
        }

        public void Send(object m)
        {
            var b = new UTF8Encoding(false).GetBytes(Json.Write(m) + "\n");
            lock (gate) try { output.Write(b, 0, b.Length); output.Flush(); } catch (Exception) { }
        }
    }

    public static class Boot
    {
        static readonly DateTime began = Process.GetCurrentProcess().StartTime;
        public static readonly Dictionary<string, object> Marks = new Dictionary<string, object>();
        public static void Mark(string name) { Marks[name] = (int)(DateTime.Now - began).TotalMilliseconds; }
    }

    public static class Faults
    {
        public static void Watch(string folder)
        {
            AppDomain.CurrentDomain.UnhandledException += (s, e) =>
            {
                try
                {
                    var f = Path.Combine(folder, "crash.log");
                    if (File.Exists(f) && new FileInfo(f).Length > 200000) File.Delete(f);
                    File.AppendAllText(f, DateTime.UtcNow.ToString("s") + "Z " + e.ExceptionObject + "\r\n\r\n");
                }
                catch (Exception) { }
                try { Log.Write("crash", "kind", e.ExceptionObject.GetType().Name, "text", ((Exception)e.ExceptionObject).Message); Log.Close(); } catch (Exception) { }
            };
        }
    }
}
