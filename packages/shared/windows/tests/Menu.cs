using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class MenuTest
{
    const byte Ctrl = 0x11, Alt = 0x12, Shift = 0x10, Space = 0x20, Enter = 13, Esc = 27;
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();

    static Form Launcher(string title, Form owner)
    {
        var f = new Form { Text = title, FormBorderStyle = FormBorderStyle.FixedToolWindow, StartPosition = FormStartPosition.Manual, Location = new Point(210, 200), Size = new Size(120, 34), ShowInTaskbar = false };
        if (owner != null) f.Owner = owner;
        return f;
    }

    public static void Steal()
    {
        Stage.Window.Invoke(new Action(() =>
        {
            uint pid;
            var other = GetWindowThreadProcessId(Stage.GetForegroundWindow(), out pid);
            var me = GetCurrentThreadId();
            if (other != me) AttachThreadInput(me, other, true);
            Stage.SetForegroundWindow(Stage.Window.Handle);
            if (other != me) AttachThreadInput(me, other, false);
        }));
    }

    public static void Foreign(string title)
    {
        var f = Launcher(title, null);
        f.Shown += (s, e) => { f.Activate(); Console.Out.WriteLine("shown"); Console.Out.Flush(); new Thread(() => { Console.In.ReadLine(); f.BeginInvoke(new Action(f.Close)); }) { IsBackground = true }.Start(); };
        Application.Run(f);
    }

    static void Menu(Helper h, string title, string kind, int life)
    {
        Stage.Front();
        if (kind == "foreign")
        {
            var p = Process.Start(new ProcessStartInfo(Application.ExecutablePath, "foreign \"" + title + "\"") { UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true });
            p.StandardOutput.ReadLine();
            h.Send(new { t = "open", menu = true });
            Thread.Sleep(life);
            p.StandardInput.WriteLine();
            p.WaitForExit(3000);
            return;
        }
        Form f = null;
        Stage.Window.Invoke(new Action(() => { f = Launcher(title, Stage.Window); f.Show(); f.Activate(); }));
        Thread.Sleep(30);
        h.Send(new { t = "open", menu = true });
        Thread.Sleep(life);
        Stage.Window.Invoke(new Action(f.Close));
        if (kind == "steal") Steal();
        if (kind == "twice") { h.Send(new { t = "open", menu = true }); Thread.Sleep(30); h.Send(new { t = "open", menu = true }); }
    }

    static string Front() { uint pid; var w = Stage.GetForegroundWindow(); GetWindowThreadProcessId(w, out pid); try { return Process.GetProcessById((int)pid).ProcessName + (w == IntPtr.Zero ? " (none)" : ""); } catch (Exception) { return "none"; } }

    public static void Search(string exe)
    {
        var dir = Path.Combine(Path.GetTempPath(), "orsted-menu-" + Process.GetCurrentProcess().Id);
        Directory.CreateDirectory(dir);
        var file = Path.Combine(dir, "items.json");
        File.WriteAllText(file, "[{\"id\":\"video:blur\",\"name\":\"Gaussian Blur\",\"category\":\"video\"}]");
        var h = new Helper(exe, file, Application.ExecutablePath);
        Stage.Check("starts and answers", Stage.Until(() => h.Count("ready") > 0, 20000));
        h.Send(new { t = "config", settings = new { shortcut = new { code = 32, mods = 3, label = "Ctrl+Alt+Space" }, repeatLast = new { code = 32, mods = 7, label = "Ctrl+Alt+Shift+Space" }, animations = true, autoClose = true, rows = 5, adaptive = true, position = "center", files = new string[0] } });
        Thread.Sleep(900);
        foreach (var kind in new[] { "owned", "foreign", "steal", "twice" })
            foreach (var life in new[] { 0, 60, 120, 400, 1200 })
            {
                int opened = h.Count("open"), closed = h.Count("closed");
                Menu(h, "Orsted Quick Search", kind, life);
                Thread.Sleep(900);
                var s = h.Stats();
                var name = "menu, launcher window " + kind + ", " + life + " ms";
                Stage.Check(name + ": stays open, ready to type", (bool)s["visible"] && (bool)s["typing"] && h.Count("open") == opened + 1 && h.Count("closed") == closed, new { visible = s["visible"], active = s["active"], typing = s["typing"], opened = h.Count("open") - opened, closed = h.Count("closed") - closed, front = Front() });
                Stage.Type("gau");
                Stage.Check(name + ": letters arrive", Stage.Until(() => (string)h.Stats()["query"] == "gau", 700), h.Stats()["query"]);
                Stage.Keys(Esc);
                Stage.Check(name + ": Escape returns to Premiere", Stage.Until(() => Stage.IsFront() && !(bool)h.Stats()["visible"], 1500), Front());
                if ((bool)h.Stats()["visible"]) h.Send(new { t = "close" });
                Thread.Sleep(250);
            }
        Func<bool> open = () => (bool)h.Stats()["visible"];
        Menu(h, "Orsted Quick Search", "owned", 60);
        Thread.Sleep(900);
        Stage.Click(Stage.Window.Left + 60, Stage.Window.Bottom - 120);
        Stage.Check("a click in Premiere right after opening closes it", Stage.Until(() => !open(), 800) && Stage.IsFront());
        Thread.Sleep(300);
        Stage.Keys(Ctrl, Alt, Space);
        Stage.Until(() => (string)h.Stats()["state"] == "Visible", 2000);
        Stage.Click(Stage.Window.Left + 60, Stage.Window.Bottom - 120);
        Stage.Check("a click in Premiere later closes it", Stage.Until(() => !open(), 800) && Stage.IsFront());
        Thread.Sleep(300);
        Stage.Keys(Ctrl, Alt, Space);
        Thread.Sleep(60);
        Steal();
        Thread.Sleep(400);
        Stage.Check("a short focus loss while opening does not close it", open() && (bool)h.Stats()["typing"]);
        Stage.Keys(Esc);
        Stage.Until(Stage.IsFront, 1500);
        Thread.Sleep(300);

        Menu(h, "Orsted Quick Search", "owned", 60);
        Thread.Sleep(200);
        var note = Process.Start("notepad.exe");
        Stage.Until(() => { note.Refresh(); return note.MainWindowHandle != IntPtr.Zero; }, 8000);
        Stage.SetForegroundWindow(note.MainWindowHandle);
        Stage.Check("going to another app while it opens closes it", Stage.Until(() => !open(), 3000), Front());
        try { note.Kill(); } catch (Exception) { }
        Thread.Sleep(400);
        Stage.Front();
        Thread.Sleep(300);

        int o0 = h.Count("open"), c0 = h.Count("closed"), lost = 0;
        for (var i = 0; i < 40; i++) { h.Send(new { t = "open", menu = i % 2 == 0 }); if (!Stage.Until(() => !Stage.IsFront(), 1000)) lost++; Thread.Sleep(i % 5 * 25); Stage.Keys(Esc); if (!Stage.Until(Stage.IsFront, 1000)) lost++; }
        Thread.Sleep(500);
        Stage.Check("40 quick openings and closings, none lost", lost == 0 && !open() && h.Count("open") - o0 == 40 && h.Count("closed") - c0 == 40, new { lost, opened = h.Count("open") - o0, closed = h.Count("closed") - c0 });
        o0 = h.Count("open");
        for (var i = 0; i < 25; i++) h.Send(new { t = "open", menu = true });
        Thread.Sleep(700);
        Stage.Check("25 requests at once open it once", open() && h.Count("open") - o0 == 1, h.Count("open") - o0);
        Stage.Keys(Esc);
        Stage.Until(Stage.IsFront, 1500);

        var second = new Helper(exe, file, Application.ExecutablePath);
        Stage.Check("a second copy takes the place of the first", Stage.Until(() => second.Count("ready") > 0, 20000) && h.P.WaitForExit(6000) && h.P.ExitCode == 5, h.P.HasExited ? h.P.ExitCode : -1);
        second.P.StandardInput.Close();
        Stage.Check("and leaves with Premiere", second.P.WaitForExit(5000));
    }

    public static void Downloader(string exe, string folder)
    {
        File.Delete(Path.Combine(folder, "settings.json"));
        Stage.Window.Invoke(new Action(() => Clipboard.Clear()));
        var h = new Helper(exe, folder, Application.ExecutablePath);
        h.Take = m => { if ((string)m["t"] == "call") h.Send(new { t = "answer", id = m["id"], result = new { open = false, path = "", by = (string)null } }); };
        Stage.Check("starts and answers", Stage.Until(() => h.Count("ready") > 0, 20000));
        Thread.Sleep(900);
        foreach (var kind in new[] { "owned", "foreign", "steal", "twice" })
        {
            Menu(h, "Orsted Downloader", kind, 60);
            Thread.Sleep(900);
            var s = h.Stats();
            Stage.Check("menu, launcher window " + kind + ": Downloader stays open", (bool)s["visible"], new { visible = s["visible"], active = s["active"], front = Front() });
            Stage.Keys(Alt, Shift, (byte)'D');
            Stage.Check("menu, launcher window " + kind + ": Alt+Shift+D closes it and returns", Stage.Until(() => !(bool)h.Stats()["visible"] && Stage.IsFront(), 1500), Front());
            Thread.Sleep(200);
            Stage.Keys(Alt, Shift, (byte)'D');
            Stage.Check("menu, launcher window " + kind + ": Alt+Shift+D opens it again", Stage.Until(() => (bool)h.Stats()["visible"], 1500), Front());
            Stage.Keys(Esc);
            Stage.Until(Stage.IsFront, 1500);
        }
        h.P.StandardInput.Close();
        h.P.WaitForExit(5000);
    }
}
