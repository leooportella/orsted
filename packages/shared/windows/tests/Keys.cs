using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

static class KeyTest
{
    const byte Ctrl = 0x11, Alt = 0x12, Shift = 0x10, Space = 0x20, Esc = 27;
    [DllImport("user32.dll", SetLastError = true)] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);

    static bool Hold(int id, uint mods, uint vk) { return (bool)Stage.Window.Invoke(new Func<bool>(() => RegisterHotKey(Stage.Window.Handle, id, mods, vk))); }
    static void Free(int id) { Stage.Window.Invoke(new Action(() => UnregisterHotKey(Stage.Window.Handle, id))); }
    static List<int> Busy(Helper h) { return ((System.Collections.IEnumerable)h.Stats()["busy"]).Cast<object>().Select(Convert.ToInt32).ToList(); }
    static bool On(Helper h, string key) { return (bool)h.Stats()[key]; }
    static bool Notice(Helper h, string text) { return ((System.Collections.IEnumerable)h.Stats()["notices"]).Cast<object>().Any(n => n.ToString().Contains(text)); }

    static Helper Down(string exe, string folder)
    {
        var h = new Helper(exe, folder, Application.ExecutablePath);
        h.Take = m => { if ((string)m["t"] == "call") h.Send(new { t = "answer", id = m["id"], result = new { open = false, path = "", by = (string)null } }); };
        Stage.Until(() => h.Count("ready") > 0, 20000);
        Thread.Sleep(800);
        return h;
    }

    public static void Run(string downloader, string folder, string search)
    {
        File.Delete(Path.Combine(folder, "settings.json"));
        Stage.Check("the test takes Alt+Shift+D first", Hold(901, 5, 'D'));
        var h = Down(downloader, folder);
        Stage.Check("a taken shortcut is reported as not active", Busy(h).SequenceEqual(new[] { 11 }) && Notice(h, "Alt+Shift+D is taken"), h.Stats()["notices"]);
        Stage.Keys(Alt, Shift, (byte)'D');
        Thread.Sleep(400);
        Stage.Check("and does not open the window", !On(h, "visible"));
        h.Send(new { t = "settings", tab = "general" });
        Thread.Sleep(900);
        Stage.Shot("keys-conflict");
        Stage.Keys(Esc);
        Thread.Sleep(300);
        Stage.Front();
        Free(901);
        Stage.Check("it works again by itself when the other app lets go", Stage.Until(() => Busy(h).Count == 0, 6000));
        Stage.Keys(Alt, Shift, (byte)'D');
        Stage.Check("and opens the window", Stage.Until(() => On(h, "visible"), 2000));
        Stage.Keys(Alt, Shift, (byte)'D');
        Stage.Until(() => !On(h, "visible") && Stage.IsFront(), 2000);

        h.Send(new { t = "settings", tab = "general" });
        Thread.Sleep(900);
        Stage.Check("Settings is in front", On(h, "settings") && !Stage.IsFront());
        Stage.Keys(Alt, Shift, (byte)'D');
        Stage.Check("the shortcut also works with Settings in front", Stage.Until(() => On(h, "visible") && !On(h, "settings"), 2500), h.Stats()["settings"]);
        Stage.Keys(Alt, Shift, (byte)'D');
        Stage.Check("and closes it, back to Premiere", Stage.Until(() => !On(h, "visible") && Stage.IsFront(), 2000));

        var wrong = 0;
        for (var i = 0; i < 40; i++) { Stage.Keys(Alt, Shift, (byte)'D'); if (!Stage.Until(() => On(h, "visible") == (i % 2 == 0), 2000)) wrong++; Thread.Sleep(40); }
        Stage.Check("40 presses, each one opens or closes", wrong == 0, "wrong " + wrong);
        Stage.Keys(Ctrl, Alt, Shift, (byte)'D'); Thread.Sleep(200);
        Stage.Keys(Alt, (byte)'D'); Thread.Sleep(200);
        Stage.Check("other modifiers do nothing", !On(h, "visible"));
        Stage.Keys(Esc);
        Stage.Front();

        h.Send(new { t = "set", patch = new { openKey = new { code = 'J' + 0, mods = 3, label = "Ctrl+Alt+J" } } });
        Thread.Sleep(400);
        Stage.Keys(Alt, Shift, (byte)'D'); Thread.Sleep(300);
        var old = On(h, "visible");
        Stage.Keys(Ctrl, Alt, (byte)'J');
        Stage.Check("a changed shortcut replaces the old one", !old && Stage.Until(() => On(h, "visible"), 2000));
        Stage.Keys(Esc);
        Stage.Until(Stage.IsFront, 2000);
        h.P.StandardInput.Close();
        Stage.Check("leaves with Premiere", h.P.WaitForExit(8000));
        h = Down(downloader, folder);
        Stage.Front();
        Stage.Keys(Ctrl, Alt, (byte)'J');
        Stage.Check("and is kept after a restart", Stage.Until(() => On(h, "visible"), 3000));
        Stage.Keys(Esc);
        Stage.Until(Stage.IsFront, 2000);
        foreach (var k in new[] { 'V', 'A' })
        {
            Stage.Window.Invoke(new Action(() => Clipboard.SetText("https://example.com/not-supported")));
            var n = ((System.Collections.ICollection)h.Stats()["notices"]).Count;
            Stage.Keys(Alt, Shift, (byte)k);
            Stage.Check("Alt+Shift+" + k + " reads the copied link", Stage.Until(() => ((System.Collections.ICollection)h.Stats()["notices"]).Count > n, 25000) && Notice(h, "Unsupported link"));
        }
        h.P.StandardInput.Close();
        h.P.WaitForExit(8000);
        File.Delete(Path.Combine(folder, "settings.json"));

        var dir = Path.Combine(Path.GetTempPath(), "orsted-keys-" + Process.GetCurrentProcess().Id);
        Directory.CreateDirectory(dir);
        var items = Path.Combine(dir, "cache", "items.json");
        Directory.CreateDirectory(Path.GetDirectoryName(items));
        File.WriteAllText(items, "[]");
        Hold(902, 3, 32);
        h = new Helper(search, items, Application.ExecutablePath);
        Stage.Until(() => h.Count("ready") > 0, 20000);
        h.Send(new { t = "config", settings = new { shortcut = new { code = 32, mods = 3, label = "Ctrl+Alt+Space" }, repeatLast = new { code = 32, mods = 7, label = "Ctrl+Alt+Shift+Space" }, animations = true, autoClose = true, rows = 5, adaptive = true, position = "center", files = new string[0] } });
        Stage.Check("Quick Search says when its shortcut is taken", Stage.Until(() => ((string)h.Stats()["toast"] ?? "").StartsWith("Ctrl+Alt+Space is taken"), 4000), h.Stats()["toast"]);
        Stage.Keys(Ctrl, Alt, Shift, Space);
        Stage.Check("and Repeat Last still works", Stage.Until(() => h.Count("repeat") == 1, 2000));
        Free(902);
        Stage.Until(() => Busy(h).Count == 0, 6000);
        Stage.Keys(Ctrl, Alt, Space);
        Stage.Check("and it opens when the shortcut is free again", Stage.Until(() => On(h, "visible"), 2000));
        Stage.Keys(Esc);
        h.P.StandardInput.Close();
        h.P.WaitForExit(6000);
    }
}
