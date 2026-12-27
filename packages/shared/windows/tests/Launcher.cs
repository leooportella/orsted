using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Automation;

static class LauncherTest
{
    static Process p;

    static IEnumerable<AutomationElement> Windows() { return AutomationElement.RootElement.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, p.Id)).Cast<AutomationElement>(); }

    static AutomationElement Find(string name, bool part = false)
    {
        try
        {
            foreach (var w in Windows())
            {
                if (!part) { var e = w.FindFirst(TreeScope.Descendants, new AndCondition(new PropertyCondition(AutomationElement.NameProperty, name), new PropertyCondition(AutomationElement.IsEnabledProperty, true))); if (e != null) return e; }
                else foreach (AutomationElement e in w.FindAll(TreeScope.Descendants, Condition.TrueCondition)) if (e.Current.Name.Contains(name)) return e;
            }
        }
        catch (ElementNotAvailableException) { }
        return null;
    }

    static bool Press(string name, int ms = 5000)
    {
        AutomationElement e = null;
        if (!Stage.Until(() => (e = Find(name)) != null, ms)) { Stage.Log("not found: " + name); return false; }
        object x;
        if (e.TryGetCurrentPattern(InvokePattern.Pattern, out x)) new Thread(() => { try { ((InvokePattern)x).Invoke(); } catch (Exception) { } }) { IsBackground = true }.Start();
        else if (e.TryGetCurrentPattern(TogglePattern.Pattern, out x)) ((TogglePattern)x).Toggle();
        else { Stage.Log("cannot press: " + name); return false; }
        Thread.Sleep(500);
        return true;
    }

    static bool Sees(string text, int ms = 5000) { return Stage.Until(() => Find(text, true) != null, ms); }
    static string Texts() { return string.Join(" | ", Windows().SelectMany(w => w.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text)).Cast<AutomationElement>()).Select(e => e.Current.Name).Where(s => s.Length > 0)); }
    static void Close() { foreach (var w in Windows().ToList()) { object x; if (w.Current.Name != "Orsted Launcher" && w.TryGetCurrentPattern(WindowPattern.Pattern, out x)) ((WindowPattern)x).Close(); } foreach (var w in Windows().ToList()) foreach (AutomationElement c in w.FindAll(TreeScope.Children, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window))) { object y; if (c.TryGetCurrentPattern(WindowPattern.Pattern, out y)) ((WindowPattern)y).Close(); } Thread.Sleep(400); }

    static bool Install(string tool, int seconds)
    {
        var t = Stopwatch.StartNew();
        if (!Press("Install " + tool)) return false;
        Thread.Sleep(1500);
        Stage.Shot("launcher-installing-" + tool.Split(' ').Last().ToLower());
        var ok = Stage.Until(() => Find("Uninstall " + tool) != null || Find("Try again", true) != null, seconds * 1000) && Find("Uninstall " + tool) != null;
        Stage.Log("time  install " + tool + ": " + t.Elapsed.TotalSeconds.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " s");
        if (!ok) Stage.Log(Texts());
        return ok;
    }

    public static void Run(string exe)
    {
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var extensions = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Adobe\CEP\extensions");
        Func<string> quick = () => { var f = Path.Combine(extensions, @"com.orsted.quicksearch\CSXS\manifest.xml"); return File.Exists(f) ? File.ReadAllText(f).Split(new[] { "ExtensionBundleVersion=\"" }, StringSplitOptions.None)[1].Split('"')[0] : ""; };
        var list = new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 1 << 26 }.Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(Path.GetDirectoryName(exe), @"Packages\manifest.json")));
        var search = ((System.Collections.IEnumerable)list["tools"]).Cast<Dictionary<string, object>>().First(t => (string)t["id"] == "quick-search");
        var numbers = ((System.Collections.IEnumerable)search["releases"]).Cast<Dictionary<string, object>>().Select(r => (string)r["version"]).ToArray();
        string now = numbers[0], bundle = now.Split('-')[0], old = numbers.Length > 1 ? numbers[1] : null;
        var clock = Stopwatch.StartNew();
        p = Process.Start(exe);
        Stage.Check("opens", Sees("Orsted Tracker", 30000), Texts());
        Stage.Log("time  first window: " + clock.ElapsedMilliseconds + " ms");
        Stage.Check("finds Premiere Pro", Sees("Premiere Pro 26", 10000), Texts());
        Stage.Shot("launcher");
        var second = Process.Start(exe);
        Stage.Check("a second copy only brings the first one forward", second.WaitForExit(10000) && !p.HasExited);

        Stage.Check("installs Quick Search", Install("Orsted Quick Search", 90) && quick() == bundle, quick());
        Stage.Check("and says how to open it", Sees("Ctrl+Alt+Space"));
        Stage.Check("installs the Downloader, with its test", Install("Orsted Downloader", 240) && File.Exists(Path.Combine(local, @"Orsted\Downloader\tools\ffmpeg.exe")));
        Stage.Check("installs the Tracker, with its test", Install("Orsted Tracker", 1500) && File.Exists(Path.Combine(local, @"Orsted\Tracker\venv\python.exe")));
        Stage.Shot("launcher-installed");

        var settings = Path.Combine(local, @"Orsted\Quick Search\settings.json");
        Directory.CreateDirectory(Path.GetDirectoryName(settings));
        File.WriteAllText(settings, "{\"rows\":7}");
        if (old != null)
        {
            Stage.Check("the menu opens", Press("More for Orsted Quick Search") && Press("Versions…"));
            Stage.Shot("launcher-versions");
            Stage.Check("installs an older version", Press("Install " + old) && Stage.Until(() => quick() == old.Split('-')[0], 60000) && Sees("Update available", 20000), quick());
            Stage.Shot("launcher-update");
            Stage.Check("shows both versions and what is new before updating", Sees(old + " → " + now) && Sees("What's new"), Texts());
            Stage.Check("updates", Press("Update Orsted Quick Search") && Stage.Until(() => quick() == bundle, 60000) && Stage.Until(() => Find("Uninstall Orsted Quick Search") != null, 20000), quick());
            Stage.Check("restores the previous version", Press("More for Orsted Quick Search") && Press("Restore Version " + old) && Stage.Until(() => quick() == old.Split('-')[0], 60000), quick());
            Stage.Until(() => Find("Update Orsted Quick Search") != null, 20000);
            Stage.Check("settings stay the same through all of it", File.ReadAllText(settings) == "{\"rows\":7}", File.ReadAllText(settings));
            Stage.Check("a pinned version is not offered an update", Press("More for Orsted Quick Search") && Press("Pin Version " + old) && Sees("Installed, pinned") && Find("Update Orsted Quick Search") == null);
            Press("More for Orsted Quick Search"); Press("Unpin Version");
            Stage.Check("updates again", Press("Update Orsted Quick Search") && Stage.Until(() => quick() == bundle, 60000) && Stage.Until(() => Find("Uninstall Orsted Quick Search") != null, 20000));
        }

        Stage.Check("Settings opens", Press("Settings") && Sees("Diagnostic report"));
        Thread.Sleep(1500);
        Stage.Shot("launcher-settings");
        Close();
        Stage.Check("About opens", Press("About Orsted") && Sees("@leooeditas"));
        Stage.Shot("launcher-about");
        Close();

        var host = Process.Start(@"C:\Program Files\Adobe\Adobe Premiere Pro 2026\Adobe Premiere Pro.exe", "idle \"" + Path.Combine(Stage.Out, "host") + "\"");
        Stage.Check("sees Premiere Pro running", Sees(", running", 15000), Texts());
        Stage.Check("and does not touch a tool in use", Press("Uninstall Orsted Quick Search") && Press("Uninstall") && Sees("Quit Premiere Pro", 15000) && quick() == bundle, Texts());
        Stage.Shot("launcher-running");
        host.Kill();
        Stage.Until(() => Find(", running", true) == null, 15000);

        Stage.Check("uninstalls and keeps the settings", Press("Uninstall Orsted Quick Search") && Press("Uninstall") && Stage.Until(() => quick() == "", 60000) && File.Exists(settings));
        Stage.Check("installs again", Install("Orsted Quick Search", 90) && quick() == bundle);
        p.Refresh();
        Stage.Log("size  launcher window: " + p.PrivateMemorySize64 / 1048576 + " MB");
        var c = p.TotalProcessorTime; Thread.Sleep(10000); p.Refresh();
        Stage.Check("idle processor use is close to zero", (p.TotalProcessorTime - c).TotalMilliseconds < 100, (p.TotalProcessorTime - c).TotalMilliseconds + " ms in 10 s");
        p.CloseMainWindow();
        Stage.Check("closes, with its service", p.WaitForExit(10000) && Stage.Until(() => Process.GetProcessesByName("orsted-core").Length == 0, 5000));
    }
}
