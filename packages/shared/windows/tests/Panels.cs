using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

sealed class Cep
{
    public readonly Process P;
    readonly ConcurrentQueue<Dictionary<string, object>> all = new ConcurrentQueue<Dictionary<string, object>>();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    readonly NamedPipeServerStream pipe;
    int count;

    public Cep(string engine, string app, string extensions, string host)
    {
        var name = "orsted-panels-" + Process.GetCurrentProcess().Id;
        pipe = new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous);
        var o = Convert.ToBase64String(Encoding.UTF8.GetBytes(json.Serialize(new { extensions, host, pipe = name })));
        P = new Process { StartInfo = new ProcessStartInfo(engine, "\"" + app + "\" --orsted=" + o) { UseShellExecute = false } };
        Action<string> take = l => { Dictionary<string, object> m; try { m = json.Deserialize<Dictionary<string, object>>(l); } catch (Exception) { return; } if (m == null || !m.ContainsKey("t")) return; all.Enqueue(m); if ((string)m["t"] == "console") Stage.Log("note  " + m["name"] + ": " + m["text"]); };
        P.Start();
        if (!pipe.WaitForConnectionAsync().Wait(60000)) throw new TimeoutException("the panel browser did not connect");
        new Thread(() => { try { var r = new StreamReader(pipe, new UTF8Encoding(false)); for (string l; (l = r.ReadLine()) != null; ) take(l); } catch (Exception) { } }) { IsBackground = true }.Start();
    }

    public void Send(object m) { var b = new UTF8Encoding(false).GetBytes(json.Serialize(m) + "\n"); lock (this) pipe.Write(b, 0, b.Length); }
    public void Close() { pipe.Dispose(); }
    public int Count(string t, string name = null) { return all.Count(m => (string)m["t"] == t && (name == null || (string)m["name"] == name)); }

    public object Js(string name, string code, int ms = 15000)
    {
        var id = ++count;
        Send(new { t = "js", name, id, code });
        Dictionary<string, object> r = null;
        Stage.Until(() => (r = all.FirstOrDefault(m => (string)m["t"] == "js" && (int)m["id"] == id)) != null, ms);
        return r == null ? null : r["result"];
    }

    public bool Yes(string name, string code) { var r = Js(name, "!!(" + code + ")"); return r is bool && (bool)r; }
    public string Text(string name, string code) { return Convert.ToString(Js(name, "String(" + code + ")")); }
}

static class PanelTest
{
    const byte Ctrl = 0x11, Alt = 0x12, Shift = 0x10, Space = 0x20, Enter = 13, Esc = 27;
    static Cep c;

    static string Local { get { return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData); } }

    static Dictionary<string, object> Window(string service) { return c.Js(service, "__service.stats('')") as Dictionary<string, object> ?? new Dictionary<string, object> { { "visible", false }, { "typing", false }, { "query", "no answer" }, { "active", false } }; }
    static bool Is(string service, string key) { object v; return Window(service).TryGetValue(key, out v) && v is bool && (bool)v; }

    static void Menu(string extension, string title, int life)
    {
        Stage.Front();
        var name = "open-" + Guid.NewGuid().ToString("N").Substring(0, 6);
        c.Send(new { t = "open", name, extension, page = "open.html", title, show = true, close = life, x = 210, y = 200 });
        Stage.Until(() => c.Count("closed", name) > 0, 15000);
        MenuTest.Steal();
    }

    static void Search()
    {
        const string S = "search";
        c.Send(new { t = "open", name = S, extension = "com.orsted.quicksearch", page = "service.html", title = "service" });
        Stage.Check("Quick Search: the service starts its window", Stage.Until(() => c.Count("loaded", S) > 0 && c.Yes(S, "window.__service && __service.pid()") && c.Text(S, "__service.S.fresh") == "true" && Window(S).ContainsKey("state"), 40000));
        Thread.Sleep(1200);
        foreach (var life in new[] { 60, 1300, 1300, 1300, 3000 })
        {
            Menu("com.orsted.quicksearch", "Orsted Quick Search", life);
            Thread.Sleep(900);
            var name = "Window > Extensions, helper window for " + life + " ms: ";
            var s = Window(S);
            Stage.Check(name + "the search stays open with the keyboard", (bool)s["visible"] && (bool)s["typing"], new { visible = s["visible"], typing = s["typing"], state = s.ContainsKey("state") ? s["state"] : "" });
            if (life == 1300) Stage.Shot("panel-search");
            Stage.Type("gauss");
            Stage.Check(name + "typing works", Stage.Until(() => (string)Window(S)["query"] == "gauss", 1500), Window(S)["query"]);
            var n = Convert.ToInt32(c.Js(S, "sim.calls.filter(x => x[0] === 'apply').length"));
            Stage.Keys(Enter);
            Stage.Check(name + "Enter applies the effect in the host", Stage.Until(() => Convert.ToInt32(c.Js(S, "sim.calls.filter(x => x[0] === 'apply').length")) == n + 1, 4000));
            Stage.Check(name + "and Premiere has the keyboard again", Stage.Until(Stage.IsFront, 2000) && !Is(S, "visible"));
            Thread.Sleep(300);
        }
        var before = c.Js(S, "__service.pid()");
        c.Js(S, "process.kill(__service.pid())");
        Stage.Until(() => !c.Yes(S, "__service.pid()"), 3000);
        Menu("com.orsted.quicksearch", "Orsted Quick Search", 300);
        Stage.Check("the menu brings the search back after its program was closed", Stage.Until(() => Is(S, "visible") && Is(S, "typing"), 15000) && !Equals(before, c.Js(S, "__service.pid()")));
        Stage.Keys(Esc);
        Stage.Until(Stage.IsFront, 2000);
        Stage.Keys(Ctrl, Alt, Space);
        Stage.Check("the shortcut opens it too", Stage.Until(() => Is(S, "visible") && Is(S, "typing"), 3000));
        Stage.Keys(Esc);
        Stage.Until(Stage.IsFront, 2000);
    }

    static void Downloads()
    {
        const string S = "downloader";
        c.Send(new { t = "open", name = S, extension = "com.orsted.downloader", page = "service.html", title = "service" });
        Stage.Check("Downloader: the service starts its window", Stage.Until(() => c.Count("loaded", S) > 0 && c.Yes(S, "window.__service && __service.pid()") && Window(S).ContainsKey("front"), 40000));
        Thread.Sleep(1000);
        Stage.Front();
        for (var i = 0; i < 3; i++)
        {
            Stage.Keys(Alt, Shift, (byte)'D');
            Stage.Check("Alt+Shift+D opens the Downloader, time " + (i + 1), Stage.Until(() => Is(S, "visible"), 3000));
            Thread.Sleep(250);
            Stage.Keys(Alt, Shift, (byte)'D');
            Stage.Check("Alt+Shift+D closes it and returns, time " + (i + 1), Stage.Until(() => !Is(S, "visible") && Stage.IsFront(), 3000));
            Thread.Sleep(250);
        }
        Menu("com.orsted.downloader", "Orsted Downloader", 1300);
        Thread.Sleep(700);
        Stage.Check("Window > Extensions opens the Downloader and it stays", Is(S, "visible"));
        Stage.Keys(Alt, Shift, (byte)'D');
        Stage.Check("and the shortcut closes it", Stage.Until(() => !Is(S, "visible"), 3000));
    }

    static void Texts(string S, string what)
    {
        c.Js(S, "sim.texts.forEach(t => { t.picked = true; }); sim.refuse = require('os').tmpdir(); document.querySelector('#use [data-v=attach]').click()");
        Stage.Check(what + "the selected texts are photographed, in another folder if the first one is refused", Stage.Until(() => c.Yes(S, "__hc.attach.A.cap && __hc.attach.A.cap.pieces.length === 3 && !__hc.S.busy"), 60000), c.Text(S, "[sim.photos && sim.photos[0], sim.photos && sim.photos[sim.photos.length - 1], document.getElementById('noticeText').textContent].join(' | ')"));
        Stage.Check(what + "no photo is left behind", c.Yes(S, "sim.photos.every(f => !require('fs').existsSync(f + '.png'))"));
        Stage.Check(what + "the distance of the target is measured", c.Yes(S, "__hc.attach.A.size && __hc.attach.A.size.every(v => v > 0.8 && v < 1.25)"), c.Text(S, "__hc.attach.A.size && [Math.min(...__hc.attach.A.size), Math.max(...__hc.attach.A.size)].join()"));
        c.Send(new { t = "shot", name = S, file = Path.GetFullPath(Path.Combine(Stage.Out, "inside-tracker-texts.png")) });
        Thread.Sleep(1500);
        c.Js(S, "sim.refuse = null; document.getElementById('attachApply').click()");
        Stage.Check(what + "all of them are attached at once", Stage.Until(() => c.Yes(S, "sim.texts.every(t => t.position.varying) && !__hc.S.busy"), 30000), c.Text(S, "document.getElementById('noticeText').textContent"));
        Stage.Check(what + "and follow the target", c.Yes(S, "(() => { const T = __hc.attach, o = T.A.done.find(e => e.kind === 'captions'); return o.pieces.every(p => { const t = sim.texts.find(z => z.nodeId === p.now.nodeId), a = Math.round(t.start / __hc.S.ref.tb); for (let k = 0; k < p.now.frames; k++) { const s = T.spot(o, p, a + k), w = sim.spot(t, a + k); if (Math.hypot(w.x - s.t[0] + s.f * p.v[0], w.y - s.t[1] + s.f * (p.v[1] - 330)) > 1.5) return false; } return true; }); })()"));
        c.Js(S, "document.querySelector('.chip button:last-child').click()");
        Stage.Check(what + "and go back as they were", Stage.Until(() => c.Yes(S, "sim.texts.every(t => !t.position.varying && t.scale.value === 100) && !__hc.S.busy"), 15000));
        c.Js(S, "document.querySelector('#kinds [data-v=text]').click()");
        Stage.Check(what + "the fonts of the system are listed", Stage.Until(() => c.Yes(S, "document.getElementById('fontFamily').options.length > 10 && !__hc.S.busy"), 60000), c.Text(S, "document.getElementById('fontFamily').options.length"));
        c.Js(S, "document.getElementById('attachApply').click()");
        Stage.Check(what + "a new text is built", Stage.Until(() => c.Yes(S, "sim.made && sim.made.head === 'PK' && sim.made.size > 1000 && !__hc.S.busy"), 15000), c.Text(S, "document.getElementById('noticeText').textContent"));
        c.Js(S, "document.getElementById('cacheClear').click()");
        Stage.Check(what + "Clear Cache deletes the preview images", Stage.Until(() => c.Yes(S, "(() => { try { return require('fs').readdirSync(require('path').join(Engine.home, 'cache')).length === 0; } catch (e) { return true; } })()"), 10000), c.Text(S, "document.getElementById('cacheClear').textContent"));
    }

    static void Zoom(string S, string what)
    {
        const string Send = "const v = document.getElementById('canvas'), r = v.getBoundingClientRect(), at = (x, y, o) => Object.assign({ clientX: r.left + r.width * x, clientY: r.top + r.height * y, bubbles: true, cancelable: true }, o); ";
        c.Js(S, "(() => { " + Send + "window.__was = JSON.stringify(__hc.S.st.marks); for (let i = 0; i < 9; i++) v.dispatchEvent(new WheelEvent('wheel', at(.4, .4, { deltaY: -100 }))); })()");
        Stage.Check(what + "the wheel zooms the preview", Stage.Until(() => c.Yes(S, "__hc.Zoom.at().zoom > 5"), 5000), c.Text(S, "document.getElementById('zoomValue').textContent"));
        Stage.Check(what + "and the original frame is shown", Stage.Until(() => c.Yes(S, "!!__hc.Detail.at(__hc.S.frame) && __hc.Detail.at(__hc.S.frame).width === __hc.S.info.width"), 20000));
        Stage.Shot("panel-tracker-zoom");
        c.Js(S, "(() => { " + Send + "window.__x = __hc.Zoom.at().x; window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); v.dispatchEvent(new MouseEvent('mousedown', at(.5, .5, { button: 0, buttons: 1 }))); window.dispatchEvent(new MouseEvent('mousemove', at(.3, .5, { buttons: 1 }))); window.dispatchEvent(new MouseEvent('mouseup', at(.3, .5, { button: 0 }))); window.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })); })()");
        Stage.Check(what + "Space and drag move it, and the selection stays the same", c.Yes(S, "__hc.Zoom.at().x > __x && JSON.stringify(__hc.S.st.marks) === __was && !__hc.S.playing && !__hc.S.drag"));
        c.Js(S, "document.getElementById('zoomFit').click()");
        Stage.Check(what + "Fit shows the whole frame", Stage.Until(() => c.Yes(S, "__hc.Zoom.at().zoom === 1"), 5000));
    }

    static void Tracker(string clip, int w, int h, bool whole)
    {
        const string S = "tracker";
        var what = "Tracker, " + Path.GetFileName(clip) + " in " + w + "x" + h + ": ";
        var t = Stopwatch.StartNew();
        var closed = c.Count("closed", S);
        var others = Process.GetProcessesByName("python").Length;
        c.Send(new { t = "open", name = S, extension = "com.hostedcursor", page = "index.html", title = "Orsted Tracker", show = true, x = 60, y = 40, width = 660, height = 560, clip = new { path = clip, fps = 60, frames = whole ? 40 : 60, seqW = w, seqH = h } });
        var seen = Stage.Until(() => c.Count("loaded", S) > 0 && c.Yes(S, "window.__hc && __hc.S.sid && (() => { const v = document.getElementById('canvas'), d = v.getContext('2d').getImageData(0, 0, v.width, v.height).data; let n = 0; for (let i = 0; i < d.length; i += 404) if (d[i] + d[i + 1] + d[i + 2] > 90) n++; return n > 150; })()"), 240000);
        Stage.Check(what + "the preview appears in the panel", seen, (t.ElapsedMilliseconds / 1000.0).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + " s, " + c.Text(S, "document.getElementById('emptyText').textContent + ' ' + document.getElementById('emptyNote').textContent"));
        Stage.Shot("panel-tracker-" + w);
        Stage.Check(what + "the loading message is gone", Stage.Until(() => c.Yes(S, "document.getElementById('empty').hidden"), 5000));
        if (whole && seen)
        {
            Stage.Until(() => c.Text(S, "__hc.S.st && __hc.S.st.stage") == "ready", 300000);
            c.Js(S, "(() => { const v = document.getElementById('canvas'), r = v.getBoundingClientRect(), p = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }; v.dispatchEvent(new MouseEvent('mousedown', p)); window.dispatchEvent(new MouseEvent('mouseup', p)); })()");
            Stage.Check(what + "a click selects the subject", Stage.Until(() => c.Yes(S, "__hc.S.st.marks.length === 1 && !__hc.S.busy"), 120000), c.Text(S, "document.getElementById('noticeText').textContent"));
            Zoom(S, what);
            c.Js(S, "document.getElementById('track').click()");
            Stage.Check(what + "Track finishes", Stage.Until(() => c.Yes(S, "__hc.S.cam && __hc.S.st.job && __hc.S.st.job.state === 'done'"), 900000), c.Text(S, "JSON.stringify(__hc.S.st.job)"));
            c.Js(S, "document.getElementById('apply').click()");
            Stage.Check(what + "Apply writes the keyframes in the host", Stage.Until(() => c.Yes(S, "sim.pos.varying && sim.pos.keys.length > 5"), 30000), c.Text(S, "sim.pos.keys.length + ' keyframes. ' + document.getElementById('noticeText').textContent"));
            Stage.Shot("panel-tracker-applied");
            Texts(S, what);
        }
        c.Send(new { t = "close", name = S });
        Stage.Check(what + "closing the panel ends its engine", Stage.Until(() => c.Count("closed", S) > closed, 5000) && Stage.Until(() => Process.GetProcessesByName("python").Length <= others, 8000), Process.GetProcessesByName("python").Length + " left, " + others + " before");
        Thread.Sleep(500);
    }

    static void Nest(string clip)
    {
        const string S = "tracker", what = "Tracker, a nest: ";
        int loaded = c.Count("loaded", S), closed = c.Count("closed", S);
        c.Send(new { t = "open", name = S, extension = "com.hostedcursor", page = "index.html", title = "Orsted Tracker", show = true, x = 60, y = 40, width = 660, height = 560, clip = new { path = clip, fps = 60, frames = 40, seqW = 1080, seqH = 1920, nest = new[] { 1920, 1080 } } });
        Stage.Check(what + "it is rendered in another folder if the first one is refused, and opens", Stage.Until(() => c.Count("loaded", S) > loaded && c.Yes(S, "window.__hc && __hc.S.sid && __hc.S.st && __hc.S.st.ready > 5"), 240000), c.Text(S, "[(sim.renders || []).join(' | '), document.getElementById('emptyText').textContent, document.getElementById('emptyNote').textContent].join(' / ')"));
        Stage.Until(() => c.Text(S, "__hc.S.st && __hc.S.st.stage") == "ready", 300000);
        Stage.Until(() => c.Yes(S, "!document.getElementById('cacheClear').disabled"), 5000);
        c.Js(S, "document.getElementById('cacheClear').click()");
        Stage.Check(what + "Clear Cache deletes the rendered file", Stage.Until(() => c.Yes(S, "sim.renders.length === 2 && sim.renders.every(f => !require('fs').existsSync(f))"), 10000));
        c.Send(new { t = "close", name = S });
        Stage.Until(() => c.Count("closed", S) > closed, 5000);
        Thread.Sleep(500);
    }

    public static void Run(string engine, string app, string extensions, string clips)
    {
        c = new Cep(engine, app, extensions, System.Windows.Forms.Application.ExecutablePath);
        Stage.Check("the panel browser starts", Stage.Until(() => c.Count("ready") > 0, 60000));
        Search();
        Downloads();
        var files = Directory.GetFiles(clips).Where(f => !f.Contains("broken")).ToList();
        Tracker(files.First(f => f.Contains("-60.")), 1920, 1080, true);
        Tracker(files.First(f => f.Contains("vfr")), 1080, 1920, false);
        Nest(files.First(f => f.Contains("-60.")));
        foreach (var x in new[] { @"Quick Search\logs\window.log", @"Quick Search\logs\service.log", @"Downloader\logs\window.log", @"Tracker\logs\panel.log", @"Tracker\logs\engine.log" })
        {
            var f = Path.Combine(Local, "Orsted", x);
            Stage.Check("writes " + x, File.Exists(f));
            if (File.Exists(f)) using (var r = new StreamReader(new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))) File.WriteAllText(Path.Combine(Stage.Out, x.Replace('\\', '-') + ".txt"), r.ReadToEnd());
        }
        c.Close();
        Stage.Check("nothing stays open after Premiere closes", c.P.WaitForExit(8000) && Stage.Until(() => Process.GetProcessesByName("Orsted Quick Search").Length + Process.GetProcessesByName("Orsted Downloader").Length + Process.GetProcessesByName("python").Length == 0, 12000));
    }
}
