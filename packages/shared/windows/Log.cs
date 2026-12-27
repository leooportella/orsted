using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace Orsted
{
    public static class Log
    {
        const long Limit = 512 * 1024;
        static readonly BlockingCollection<string> lines = new BlockingCollection<string>(4000);
        static readonly Regex place = new Regex(@"(\\\\\?\\)?[a-z]:[\\/][^\r\n""'<>|:*?]*|\\\\[^\s\\]+\\[^\r\n""'<>|:*?]*", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant), link = new Regex(@"https?://[^\s""']+", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        static string file, run = "-";
        static Thread thread;
        public static bool Detailed { get; private set; }

        public static void Open(string folder, string version)
        {
            try
            {
                run = Environment.GetEnvironmentVariable("ORSTED_RUN") ?? "-";
                Directory.CreateDirectory(Path.Combine(folder, "logs"));
                file = Path.Combine(folder, "logs", "window.log");
                Detailed = File.Exists(Path.Combine(folder, "..", "diagnostics.on"));
                thread = new Thread(Work) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "log" };
                thread.Start();
                Write("start", "version", version, "system", Windows(), "arch", Environment.Is64BitProcess ? "x64" : "x86", "threads", Environment.ProcessorCount, "pid", Process.GetCurrentProcess().Id, "elevated", Elevated(), "layout", System.Windows.Forms.InputLanguage.CurrentInputLanguage.LayoutName, "screens", Screens(), "detailed", Detailed);
            }
            catch (Exception) { }
        }

        static string Screens()
        {
            var b = new StringBuilder();
            foreach (var s in System.Windows.Forms.Screen.AllScreens) b.Append(b.Length > 0 ? " " : "").Append(s.Bounds.Width).Append("x").Append(s.Bounds.Height).Append("@").Append((int)Math.Round(Native.Scale(Native.MonitorFromPoint(new Native.POINT { X = s.Bounds.X + 5, Y = s.Bounds.Y + 5 }, 2)) * 100)).Append("%");
            return b.ToString();
        }

        static string Windows() { try { using (var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion")) return "10.0." + k.GetValue("CurrentBuildNumber") + "." + k.GetValue("UBR"); } catch (Exception) { return Environment.OSVersion.Version.ToString(); } }
        static bool Elevated() { try { return new System.Security.Principal.WindowsPrincipal(System.Security.Principal.WindowsIdentity.GetCurrent()).IsInRole(System.Security.Principal.WindowsBuiltInRole.Administrator); } catch (Exception) { return false; } }
        public static string Hide(string s) { return place.Replace(link.Replace(s, "<link>"), "<path>"); }

        public static void Write(string name, params object[] kv)
        {
            if (file == null) return;
            var b = new StringBuilder(DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture)).Append(' ').Append(run).Append(' ').Append(name);
            for (var i = 0; i + 1 < kv.Length; i += 2)
            {
                var v = kv[i + 1];
                if (v == null) continue;
                b.Append(' ').Append(kv[i]).Append('=');
                if (v is bool) b.Append((bool)v ? "true" : "false");
                else if (v is string) { var s = Hide((string)v); b.Append(Json.Write(s.Length > 600 ? s.Substring(0, 600) : s)); }
                else b.Append(Convert.ToString(v, CultureInfo.InvariantCulture));
            }
            lines.TryAdd(b.ToString());
        }

        public static void Detail(string name, params object[] kv) { if (Detailed) Write(name, kv); }

        static void Work()
        {
            foreach (var first in lines.GetConsumingEnumerable())
            {
                var b = new StringBuilder(first).Append("\r\n");
                string more;
                while (b.Length < 60000 && lines.TryTake(out more)) b.Append(more).Append("\r\n");
                try
                {
                    var f = new FileInfo(file);
                    if (f.Exists && f.Length > Limit) { File.Delete(file + ".old"); File.Move(file, file + ".old"); }
                    File.AppendAllText(file, b.ToString(), new UTF8Encoding(false));
                }
                catch (Exception) { }
            }
        }

        public static void Close() { try { lines.CompleteAdding(); if (thread != null) thread.Join(1000); } catch (Exception) { } }
    }

    public static class Single
    {
        public const int Replaced = 5;
        static Mutex one;
        static EventWaitHandle leave;

        public static void Take(string name, Action replaced)
        {
            try
            {
                leave = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\" + name + "-leave");
                one = new Mutex(false, "Local\\" + name);
                var mine = false;
                try { mine = one.WaitOne(0); } catch (AbandonedMutexException) { mine = true; }
                if (!mine)
                {
                    leave.Set();
                    try { mine = one.WaitOne(3000); } catch (AbandonedMutexException) { mine = true; }
                    leave.Reset();
                    Log.Write("instance.replaced", "left", mine);
                }
                ThreadPool.RegisterWaitForSingleObject(leave, (s, late) => replaced(), null, Timeout.Infinite, true);
            }
            catch (Exception e) { Log.Write("instance.failed", "text", e.Message); }
        }
    }
}
