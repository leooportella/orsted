package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if os.Getenv("ORSTED_TEST_ROLE") == "python" {
		if len(os.Args) > 1 && os.Args[1] == "sleep" {
			time.Sleep(30 * time.Second)
		}
		if exists(filepath.Join(os.Getenv("HC_HOME"), "engine", "broken")) || len(os.Args) != 3 || os.Args[2] != "tool.selftest" {
			fmt.Println("self-test refused", os.Args)
			os.Exit(1)
		}
		if exists(filepath.Join(os.Getenv("HC_HOME"), "engine", "slow")) {
			write(&testing.T{}, filepath.Join(os.Getenv("HC_HOME"), "engine", "testing"), "x")
			time.Sleep(30 * time.Second)
		}
		os.Exit(0)
	}
	if home := os.Getenv("ORSTED_TEST_CRASH"); home != "" {
		b := &box{t: &testing.T{}, home: home, packages: os.Getenv("ORSTED_TEST_PACKAGES"), host: "26.0.2", free: 1 << 40}
		c := b.start()
		c.Fault = func(s string) error {
			if s == os.Getenv("ORSTED_TEST_AT") {
				p, _ := os.FindProcess(os.Getpid())
				p.Kill()
				time.Sleep(time.Minute)
			}
			return nil
		}
		x := c.tool("tool")
		c.install(context.Background(), x, c.offered(x, ""), false, func(float64, string) {})
		os.Exit(9)
	}
	os.Setenv("ORSTED_TEST_ROLE", "")
	Keys = "test-box:" + hex.EncodeToString(testKey.Public().(ed25519.PublicKey)) + " recovery-box:" + hex.EncodeToString(spareKey.Public().(ed25519.PublicKey))
	Version = "0.5.0"
	patience = 1500 * time.Millisecond
	os.Exit(m.Run())
}

var testKey, spareKey = ed25519.NewKeyFromSeed([]byte("orsted test key, not a real one!")), ed25519.NewKeyFromSeed([]byte("orsted spare key, not a real one"))

func signedBy(id string, key ed25519.PrivateKey, m any) []byte {
	d, _ := json.MarshalIndent(m, "", " ")
	at := bytes.Index(d, []byte(",\n")) + 2
	line := fmt.Sprintf(" \"signature\": {\"key\": \"%s\", \"value\": \"%s\"},\n", id, base64.StdEncoding.EncodeToString(ed25519.Sign(key, d)))
	return append(append(append([]byte{}, d[:at]...), line...), d[at:]...)
}

func signed(m any) []byte { return signedBy("test-box", testKey, m) }

type entry struct {
	name, body, link string
	mode             int64
	kind             byte
}

func pack(l ...entry) []byte {
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	w := tar.NewWriter(z)
	for _, e := range l {
		if e.kind == 0 {
			e.kind = tar.TypeReg
		}
		if e.mode == 0 {
			e.mode = 0o644
		}
		w.WriteHeader(&tar.Header{Name: e.name, Mode: e.mode, Size: int64(len(e.body)), Typeflag: e.kind, Linkname: e.link, ModTime: time.Unix(1700000000, 0)})
		w.Write([]byte(e.body))
	}
	w.Close()
	z.Close()
	return b.Bytes()
}

type box struct {
	t              *testing.T
	home, packages string
	host           string
	running        bool
	free           int64
	files          map[string][]byte
	server         *httptest.Server
	hits           []string
	gate           sync.Mutex
	hook           func(http.ResponseWriter, *http.Request) bool
	manifest       *Manifest
	tag            string
}

var platform = map[string]string{"darwin": "macos-arm64", "windows": "windows-x64", "linux": "macos-arm64"}[runtime.GOOS]

func newBox(t *testing.T) *box {
	dir := filepath.Join(t.TempDir(), "Usuário é 日本 (1)")
	b := &box{t: t, home: dir, host: "26.0.2", free: 1 << 40, files: map[string][]byte{}, manifest: &Manifest{Schema: Schema}}
	b.server = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b.gate.Lock()
		b.hits = append(b.hits, r.URL.Path+" "+r.Header.Get("Range")+r.Header.Get("If-None-Match"))
		hook := b.hook
		b.gate.Unlock()
		if hook != nil && hook(w, r) {
			return
		}
		name := filepath.Base(r.URL.Path)
		if name == "release-manifest.json" {
			d := signed(b.manifest)
			tag := fmt.Sprintf(`"%x"`, sha256.Sum256(d))
			w.Header().Set("ETag", tag)
			if r.Header.Get("If-None-Match") == tag {
				w.WriteHeader(304)
				return
			}
			w.Write(d)
			return
		}
		d, ok := b.files[name]
		if !ok {
			w.WriteHeader(404)
			return
		}
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(d))
	}))
	t.Cleanup(b.server.Close)
	return b
}

func (b *box) component(id, file, kind, target string, d []byte) Component {
	b.files[file] = d
	s := sha256.Sum256(d)
	return Component{ID: id, File: file, URL: b.server.URL + "/" + file, SHA256: hex.EncodeToString(s[:]), Size: int64(len(d)), InstalledSize: 32 << 20, Kind: kind, Target: target}
}

func python() []byte { d, _ := os.ReadFile(os.Args[0]); return d }

func (b *box) release(version, model string, schema int, more ...entry) Release {
	bundle := strings.SplitN(version, "-", 2)[0]
	name := "python"
	if runtime.GOOS == "windows" {
		name = "python.exe"
	} else {
		name = "bin/python"
	}
	run := []entry{{name: name, body: string(python()), mode: 0o755}}
	if runtime.GOOS != "windows" {
		run = append(run, entry{name: "bin/python3", link: "python", kind: tar.TypeSymlink})
	}
	engine := append([]entry{{name: "run.py", body: "engine " + version}, {name: "deep/ação 日本.txt", body: "x"}}, more...)
	ext := pack(entry{name: "./CSXS/manifest.xml", body: `<ExtensionManifest ExtensionBundleVersion="` + bundle + `">`}, entry{name: "./client/index.html", body: "ui " + version})
	p := Package{MinimumOS: "10.0", Required: []string{"support/engine/run.py"}, Obsolete: []string{"support/legacy"}, SelfTest: &SelfTest{Runtime: "support/runtime", Module: "tool.selftest", Path: []string{"support/engine"}, Seconds: 60}, Components: []Component{
		b.component("runtime", "runtime.tar.gz", "archive", "support/runtime", pack(run...)),
		b.component("engine", "engine-"+version+".tar.gz", "archive", "support/engine", pack(engine...)),
		b.component("model", "model-"+model+".bin", "file", "support/models/model.bin", []byte("model "+model)),
		b.component("extension", "ext-"+version+".tar.gz", "archive", "extension", ext),
	}}
	channel := "stable"
	if strings.Contains(version, "-") {
		channel = "rc"
	}
	return Release{Version: version, BundleVersion: bundle, Channel: channel, Date: "2026-12-24", Notes: "Notes " + version, Settings: schema, Premiere: PremiereRange{Minimum: "23.0"}, Packages: map[string]Package{platform: p}}
}

func definition(id, name string, l ...Release) Tool {
	ext := "com.orsted." + strings.ReplaceAll(id, "-", "")
	return Tool{ID: id, Name: name, Summary: "s", ExtensionID: ext, Support: map[string]string{"macos": "Orsted/" + name, "windows": "Orsted/" + name}, UserData: []string{"support/settings.json"}, Disposable: []string{"support/cache"}, Releases: l}
}

func (b *box) start() *Core {
	base := filepath.Join(b.home, "Local")
	n := newNetwork()
	n.Pause = 5 * time.Millisecond
	if b.server != nil {
		n.Client = b.server.Client()
		n.Client.CheckRedirect = func(r *http.Request, _ []*http.Request) error {
			if !strings.HasPrefix(b.server.URL, "https://"+r.URL.Host) {
				return errors.New("elsewhere")
			}
			return nil
		}
		n.Manifest = b.server.URL + "/release-manifest.json"
		n.Allowed = func(u *url.URL) bool { return strings.HasPrefix(u.String(), b.server.URL+"/") }
	} else {
		n.Allowed = func(*url.URL) bool { return true }
	}
	c := &Core{Base: base, Extensions: filepath.Join(b.home, "Roaming", "Adobe", "CEP", "extensions"), Packages: b.packages, Platform: platform, OSVersion: "26.0", Net: n, Processes: func() []Process {
		l := []Process{}
		for _, p := range processes() {
			if !isPremiere(p.Path) {
				l = append(l, p)
			}
		}
		if b.running {
			l = append(l, Process{1, map[bool]string{true: `C:\Program Files\Adobe\Adobe Premiere Pro 2026\Adobe Premiere Pro.exe`, false: "/Applications/Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app/Contents/MacOS/Adobe Premiere Pro 2026"}[runtime.GOOS == "windows"]})
		}
		return l
	}, Hosts: func() []Host {
		if b.host == "" {
			return nil
		}
		return []Host{{"Premiere", b.host, "x"}}
	}, Free: func(string) (int64, error) { return b.free, nil }}
	os.Setenv("ORSTED_TEST_ROLE", "python")
	if err := c.open(); err != nil {
		b.t.Fatal(err)
	}
	return c
}

func (b *box) online(l ...Tool) *Core {
	b.manifest.Tools = l
	c := b.start()
	c.check(true)
	if c.checkErr != "" {
		b.t.Fatal(c.checkErr)
	}
	return c
}

func quiet(float64, string) {}

func read(p string) string { d, _ := os.ReadFile(p); return string(d) }

func write(t *testing.T, p, s string) {
	t.Helper()
	os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, []byte(s), 0o644); err != nil {
		t.Fatal(err)
	}
}

func want(t *testing.T, name string, ok bool, info ...any) {
	t.Helper()
	if !ok {
		t.Errorf("%s: %v", name, info)
	}
}

func (b *box) do(c *Core, op, tool, version string) error {
	s := &Server{core: c, out: io.Discard}
	_, err := s.change(Request{Op: op, Tool: tool, Version: version, KeepData: true})
	return err
}

func (b *box) is(c *Core, id, version, model string) bool {
	x := c.tool(id)
	v := c.toolView(x)
	return v.State == "installed" && v.Installed == version && read(filepath.Join(c.extension(x), "client", "index.html")) == "ui "+version && read(filepath.Join(c.support(x), "engine", "run.py")) == "engine "+version && read(filepath.Join(c.support(x), "models", "model.bin")) == "model "+model && !exists(c.journalFile())
}

func clean(c *Core) bool { l, _ := os.ReadDir(c.file("staging")); return len(l) == 0 }

func TestVersions(t *testing.T) {
	l := []string{"0.9", "1.0.0-beta.1", "1.0.0-rc.1", "1.0.0-rc.2", "1.0.0-rc.10", "1.0.0", "1.0.1", "1.1.0-rc.1", "1.1.0", "2.0", "26.0.2"}
	for i := range l {
		for j := range l {
			want(t, l[i]+" "+l[j], (compare(l[i], l[j]) < 0) == (i < j) && (compare(l[i], l[j]) == 0) == (i == j))
		}
	}
	want(t, "short", compare("26.0", "26.0.0") == 0)
}

func TestFreshInstallAndIndependentUpdates(t *testing.T) {
	b := newBox(t)
	other := definition("other", "Other", b.release("3.0.0", "z", 1))
	c := b.online(definition("tool", "Tool", b.release("1.0.0-rc.1", "a", 1)), other)
	foreign := filepath.Join(c.Extensions, "com.someone.else", "index.html")
	write(t, foreign, "theirs")
	x := c.tool("tool")
	want(t, "not installed", c.toolView(x).State == "none")
	b.running = true
	want(t, "clean install while Premiere runs", b.do(c, "install", "tool", "") == nil && b.is(c, "tool", "1.0.0-rc.1", "a"), read(c.logFile()))
	b.running = false
	want(t, "other tool", b.do(c, "install", "other", "") == nil && b.is(c, "other", "3.0.0", "z"))
	want(t, "clean", clean(c))
	settings, legacy := filepath.Join(c.support(x), "settings.json"), filepath.Join(c.support(x), "legacy", "x")
	write(t, settings, "mine")
	write(t, legacy, "old")
	stamp := read(c.receiptFile("other"))

	c = b.online(definition("tool", "Tool", b.release("1.0.0-rc.1", "a", 1), b.release("1.1.0-rc.1", "a", 1)), other)
	x = c.tool("tool")
	v := c.toolView(x)
	want(t, "update found", v.Update && v.Latest == "1.1.0-rc.1" && v.Notes == "Notes 1.1.0-rc.1", v)
	b.running = true
	err := b.do(c, "install", "tool", "")
	want(t, "refused while Premiere runs", err != nil && strings.Contains(err.Error(), "Quit Premiere") && b.is(c, "tool", "1.0.0-rc.1", "a"), err)
	b.running = false
	for _, at := range []string{"verified", "unpacked engine", "swap engine", "swap extension", "tested", "commit"} {
		c.Fault = func(s string) error {
			if s == at {
				return errors.New("Simulated failure.")
			}
			return nil
		}
		err := b.do(c, "install", "tool", "")
		want(t, "restored after "+at, err != nil && b.is(c, "tool", "1.0.0-rc.1", "a") && read(legacy) == "old" && read(settings) == "mine" && clean(c), err)
	}
	c.Fault = nil
	b.gate.Lock()
	b.hits = nil
	b.gate.Unlock()
	want(t, "update", b.do(c, "install", "tool", "") == nil && b.is(c, "tool", "1.1.0-rc.1", "a") && !exists(legacy) && read(settings) == "mine", read(c.logFile()))
	want(t, "unchanged parts are not downloaded again", !strings.Contains(strings.Join(b.hits, " "), "runtime") && !strings.Contains(strings.Join(b.hits, " "), "model"), b.hits)
	want(t, "the other tool was not touched", read(c.receiptFile("other")) == stamp && b.is(c, "other", "3.0.0", "z"))
	want(t, "foreign extension untouched", read(foreign) == "theirs")

	want(t, "manual rollback", c.toolView(x).Previous == "1.0.0-rc.1" && b.do(c, "rollback", "tool", "") == nil && b.is(c, "tool", "1.0.0-rc.1", "a") && read(legacy) == "old", read(c.logFile()))
	want(t, "and forward again", c.toolView(x).Previous == "1.1.0-rc.1" && b.do(c, "rollback", "tool", "") == nil && b.is(c, "tool", "1.1.0-rc.1", "a") && !exists(legacy))
	c.Fault = func(s string) error {
		if s == "rollback" {
			return errors.New("Simulated failure.")
		}
		return nil
	}
	want(t, "failed rollback changes nothing", b.do(c, "rollback", "tool", "") != nil && b.is(c, "tool", "1.1.0-rc.1", "a") && c.toolView(x).Previous == "1.0.0-rc.1")
	c.Fault = func(s string) error {
		if s == "uninstall" {
			return errors.New("Simulated failure.")
		}
		return nil
	}
	want(t, "failed uninstall changes nothing", b.do(c, "uninstall", "tool", "") != nil && b.is(c, "tool", "1.1.0-rc.1", "a"))
	c.Fault = nil
	b.running = true
	want(t, "uninstall refused while Premiere runs", b.do(c, "uninstall", "tool", "") != nil && b.is(c, "tool", "1.1.0-rc.1", "a"))
	b.running = false
	want(t, "uninstall keeps settings", b.do(c, "uninstall", "tool", "") == nil && c.toolView(x).State == "none" && read(settings) == "mine" && !exists(filepath.Join(c.support(x), "engine")))
	want(t, "reinstall", b.do(c, "install", "tool", "") == nil && b.is(c, "tool", "1.1.0-rc.1", "a") && read(settings) == "mine")
	want(t, "uninstall everything", c.uninstall(x, false, quiet) == nil && !exists(c.support(x)) && b.is(c, "other", "3.0.0", "z") && read(foreign) == "theirs")
}

func TestVersionChoices(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1), b.release("1.1.0", "b", 1), b.release("1.2.0", "c", 2), b.release("1.3.0-rc.1", "d", 2)), definition("other", "Other", b.release("1.0.0", "a", 1), b.release("2.0.0", "b", 1)))
	x := c.tool("tool")
	want(t, "pre-releases are not offered beside stable ones", c.toolView(x).Latest == "1.2.0")
	b.do(c, "install", "tool", "1.0.0")
	b.do(c, "install", "other", "1.0.0")
	settings := filepath.Join(c.support(x), "settings.json")
	write(t, settings, "schema 1")
	s := &Server{core: c, out: io.Discard}
	s.handle(Request{Op: "pin", Tool: "tool", Version: "1.0.0"})
	want(t, "Update all skips a pinned tool", b.do(c, "updateAll", "", "") == nil && b.is(c, "tool", "1.0.0", "a") && b.is(c, "other", "2.0.0", "b") && c.toolView(x).Pinned && c.toolView(x).Update)
	c = b.start()
	x = c.tool("tool")
	want(t, "the pin is remembered", c.toolView(x).Pinned)
	s = &Server{core: c, out: io.Discard}
	s.handle(Request{Op: "pin", Tool: "tool"})
	s.handle(Request{Op: "skip", Tool: "tool", Version: "1.2.0"})
	want(t, "Update all respects a skipped version", b.do(c, "updateAll", "", "") == nil && b.is(c, "tool", "1.0.0", "a") && c.toolView(x).Skipped)
	s.handle(Request{Op: "skip", Tool: "tool"})
	want(t, "Update all", b.do(c, "updateAll", "", "") == nil && b.is(c, "tool", "1.2.0", "c") && read(settings) == "schema 1")
	write(t, settings, "schema 2")
	want(t, "downgrade restores matching settings", b.do(c, "install", "tool", "1.1.0") == nil && b.is(c, "tool", "1.1.0", "b") && read(settings) == "schema 1", read(settings))
	kept := false
	l, _ := os.ReadDir(c.file("backups", "tool"))
	for _, e := range l {
		kept = kept || read(c.file("backups", "tool", e.Name(), "support", "settings.json")) == "schema 2"
	}
	want(t, "the newer settings are kept as a backup", kept)
	want(t, "rolling that back brings the version back", b.do(c, "rollback", "tool", "") == nil && b.is(c, "tool", "1.2.0", "c"))
	s.handle(Request{Op: "set", Tool: "prereleases", Value: true})
	want(t, "pre-releases on request", c.toolView(x).Latest == "1.3.0-rc.1" && c.toolView(x).Versions[0].Channel == "rc")
	os.Remove(filepath.Join(c.support(x), "models", "model.bin"))
	want(t, "missing file is reported", c.toolView(x).State == "damaged")
	want(t, "repair the same version", b.do(c, "repair", "tool", "1.2.0") == nil && b.is(c, "tool", "1.2.0", "c"))
	want(t, "cache can be cleared", c.clearCache() > 0 && b.is(c, "tool", "1.2.0", "c") && c.toolView(x).Previous == "")
}

func TestDownloads(t *testing.T) {
	b := newBox(t)
	r := b.release("1.0.0", "a", 1)
	c := b.online(definition("tool", "Tool", r))
	cut := 0
	b.hook = func(w http.ResponseWriter, q *http.Request) bool {
		if strings.Contains(q.URL.Path, "runtime") && cut < 2 {
			cut++
			d := b.files["runtime.tar.gz"]
			from := 0
			fmt.Sscanf(q.Header.Get("Range"), "bytes=%d-", &from)
			w.Header().Set("Content-Length", fmt.Sprint(len(d)-from))
			if from > 0 {
				w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", from, len(d)-1, len(d)))
				w.WriteHeader(206)
			}
			w.Write(d[from : from+100000])
			panic(http.ErrAbortHandler)
		}
		return false
	}
	want(t, "continues an interrupted download", b.do(c, "install", "tool", "") == nil && b.is(c, "tool", "1.0.0", "a") && cut == 2, read(c.logFile()))
	resumed := false
	for _, h := range b.hits {
		resumed = resumed || strings.Contains(h, "runtime.tar.gz bytes=200000-")
	}
	want(t, "from where it stopped", resumed, b.hits)
	b.hook = nil

	bad := b.release("1.1.0", "b", 1)
	c = b.online(definition("tool", "Tool", r, bad))
	good := b.files["engine-1.1.0.tar.gz"]
	b.files["engine-1.1.0.tar.gz"] = append([]byte{}, good...)
	b.files["engine-1.1.0.tar.gz"][50] ^= 1
	err := b.do(c, "install", "tool", "")
	want(t, "a changed package is refused", err != nil && strings.Contains(err.Error(), "integrity") && b.is(c, "tool", "1.0.0", "a") && clean(c), err)
	b.files["engine-1.1.0.tar.gz"] = append(good, make([]byte, 5000)...)
	err = b.do(c, "install", "tool", "")
	want(t, "a longer package is refused", err != nil && b.is(c, "tool", "1.0.0", "a"), err)
	delete(b.files, "engine-1.1.0.tar.gz")
	err = b.do(c, "install", "tool", "")
	want(t, "a removed release is explained", err != nil && strings.Contains(err.Error(), "no longer available"), err)
	b.files["engine-1.1.0.tar.gz"] = good
	b.hook = func(w http.ResponseWriter, q *http.Request) bool {
		http.Redirect(w, q, "https://example.com/x", 302)
		return true
	}
	want(t, "a redirect elsewhere is refused", b.do(c, "install", "tool", "") != nil && b.is(c, "tool", "1.0.0", "a"))
	slow := make(chan struct{})
	b.hook = func(w http.ResponseWriter, q *http.Request) bool {
		w.(http.Flusher).Flush()
		close(slow)
		<-q.Context().Done()
		return true
	}
	s := &Server{core: c, out: io.Discard}
	go func() { <-slow; time.Sleep(50 * time.Millisecond); s.handle(Request{Op: "cancel"}) }()
	_, err = s.change(Request{Op: "install", Tool: "tool"})
	want(t, "cancel", err != nil && strings.Contains(err.Error(), "Canceled") && b.is(c, "tool", "1.0.0", "a") && clean(c), err)
	b.server.CloseClientConnections()
	b.hook = nil
	b.server.Close()
	want(t, "offline update fails safely", b.do(c, "install", "tool", "") != nil && b.is(c, "tool", "1.0.0", "a"))
	c = b.start()
	c.check(true)
	v := c.view()
	want(t, "offline start still manages installed tools", c.checkErr != "" && v.Tools[0].Installed == "1.0.0" && v.Tools[0].Latest == "1.1.0" && b.do(c, "uninstall", "tool", "") == nil)
}

func TestFailures(t *testing.T) {
	b := newBox(t)
	broken := b.release("1.1.0", "b", 1, entry{name: "broken", body: "x"})
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1), broken))
	x := c.tool("tool")
	err := b.do(c, "install", "tool", "1.1.0")
	want(t, "failed self-test leaves nothing", err != nil && strings.Contains(err.Error(), "did not pass") && c.toolView(x).State == "none" && !exists(c.support(x)), err)
	b.do(c, "install", "tool", "1.0.0")
	err = b.do(c, "install", "tool", "1.1.0")
	want(t, "failed self-test restores", err != nil && strings.Contains(err.Error(), "previous version was restored") && b.is(c, "tool", "1.0.0", "a"), err)
	b.free = 1 << 20
	err = b.do(c, "repair", "tool", "1.0.0")
	want(t, "full disk", err != nil && strings.Contains(err.Error(), "disk space") && b.is(c, "tool", "1.0.0", "a"), err)
	b.free = 1 << 40
	if runtime.GOOS != "windows" {
		os.Chmod(c.Extensions, 0o555)
		err = b.do(c, "repair", "tool", "1.0.0")
		os.Chmod(c.Extensions, 0o755)
	} else {
		user := os.Getenv("USERNAME")
		exec.Command("icacls", c.Extensions, "/deny", user+":(WD,AD)").Run()
		err = b.do(c, "repair", "tool", "1.0.0")
		exec.Command("icacls", c.Extensions, "/remove:d", user).Run()
	}
	want(t, "no permission", err != nil && strings.Contains(err.Error(), "permission") && b.is(c, "tool", "1.0.0", "a"), err)
	if runtime.GOOS == "windows" {
		f, _ := os.Open(filepath.Join(c.extension(x), "client", "index.html"))
		err = b.do(c, "repair", "tool", "1.0.0")
		f.Close()
		want(t, "locked file", err != nil && strings.Contains(err.Error(), "in use") && b.is(c, "tool", "1.0.0", "a") && clean(c), err)
	}
	p := exec.Command(c.selfPython(x), "sleep")
	p.Env = append(os.Environ(), "ORSTED_TEST_ROLE=python")
	if err := p.Start(); err != nil {
		t.Fatal(err)
	}
	gone := make(chan bool)
	go func() { p.Wait(); gone <- true }()
	want(t, "repair stops its own helper", b.do(c, "repair", "tool", "1.0.0") == nil && b.is(c, "tool", "1.0.0", "a"), read(c.logFile()))
	select {
	case <-gone:
	case <-time.After(5 * time.Second):
		t.Error("the helper survived")
	}
}

func TestLeaving(t *testing.T) {
	for _, first := range []bool{true, false} {
		b := newBox(t)
		slow := b.release("1.1.0", "b", 1, entry{name: "slow", body: "x"})
		c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1), slow))
		x := c.tool("tool")
		if !first {
			b.do(c, "install", "tool", "1.0.0")
		}
		in, w := io.Pipe()
		done := make(chan bool)
		s := &Server{core: c, out: io.Discard}
		go func() { s.serve(in); done <- true }()
		fmt.Fprintln(w, `{"id":1,"op":"install","tool":"tool","version":"1.1.0"}`)
		for end := time.Now().Add(20 * time.Second); !exists(filepath.Join(c.support(x), "engine", "testing")) && time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		}
		want(t, "reaches the self-test", exists(filepath.Join(c.support(x), "engine", "testing")), read(c.logFile()))
		start := time.Now()
		w.Close()
		select {
		case <-done:
		case <-time.After(15 * time.Second):
			t.Fatal("the core kept working after its window left")
		}
		want(t, "leaves soon", time.Since(start) < 8*time.Second, time.Since(start))
		c = b.start()
		if first {
			want(t, "quitting leaves nothing", c.toolView(x).State == "none" && !exists(c.support(x)) && clean(c) && c.banner == "", c.banner, read(c.logFile()))
		} else {
			want(t, "quitting keeps the earlier version", b.is(c, "tool", "1.0.0", "a") && clean(c) && c.banner == "", c.banner, read(c.logFile()))
		}
	}
}

func (c *Core) selfPython(t *Tool) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(c.support(t), "runtime", "python.exe")
	}
	return filepath.Join(c.support(t), "runtime", "bin", "python")
}

func TestCrash(t *testing.T) {
	for _, at := range []string{"unpacked engine", "swap engine", "swap extension", "tested", "commit"} {
		b := newBox(t)
		c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
		b.do(c, "install", "tool", "")
		x := b.release("1.1.0", "b", 1)
		b.packages = filepath.Join(b.home, "Packages")
		for _, k := range x.Packages[platform].Components {
			os.MkdirAll(b.packages, 0o755)
			os.WriteFile(filepath.Join(b.packages, k.File), b.files[k.File], 0o644)
		}
		d, _ := json.Marshal(Manifest{Schema: Schema, Tools: []Tool{definition("tool", "Tool", x)}})
		write(t, filepath.Join(b.packages, "manifest.json"), string(d))
		p := exec.Command(os.Args[0])
		p.Env = append(os.Environ(), "ORSTED_TEST_ROLE=", "ORSTED_TEST_CRASH="+b.home, "ORSTED_TEST_PACKAGES="+b.packages, "ORSTED_TEST_AT="+at)
		out, _ := p.CombinedOutput()
		want(t, "really crashed at "+at, p.ProcessState.ExitCode() != 9 && p.ProcessState.ExitCode() != 0, string(out))
		c = b.start()
		want(t, "restored at launch after "+at, b.is(c, "tool", "1.0.0", "a") && clean(c) && (at == "unpacked engine" || strings.Contains(c.banner, "previous version was restored")), c.banner, read(c.logFile()))
		want(t, "and installs offline from the bundled package", b.do(c, "install", "tool", "1.1.0") == nil && b.is(c, "tool", "1.1.0", "b"), read(c.logFile()))
	}
}

func TestCompatibility(t *testing.T) {
	b := newBox(t)
	r := b.release("1.0.0", "a", 1)
	later := b.release("2.0.0", "b", 1)
	later.Premiere.Minimum = "26.0"
	future := b.release("3.0.0", "c", 1)
	q := future.Packages[platform]
	q.MinimumOS = "99.0"
	future.Packages[platform] = q
	foreign := b.release("4.0.0", "d", 1)
	foreign.Packages = map[string]Package{"other-x64": foreign.Packages[platform]}
	b.host = "23.2"
	c := b.online(definition("tool", "Tool", r, later, future, foreign))
	x := c.tool("tool")
	v := c.toolView(x)
	want(t, "Premiere 2023 gets the version made for it", v.Latest == "1.0.0" && len(v.Versions) == 3 && !v.Versions[1].Compatible && strings.Contains(v.Versions[1].Reason, "26.0"), v)
	err := b.do(c, "install", "tool", "2.0.0")
	want(t, "an incompatible version is refused", err != nil && !exists(c.extension(x)), err)
	b.host = "22.6"
	c.hosts = c.Hosts()
	want(t, "Premiere 2022 is not supported", c.toolView(x).State == "incompatible" && b.do(c, "install", "tool", "1.0.0") != nil)
	b.host = ""
	c.hosts = c.Hosts()
	want(t, "an unusual Premiere location does not block", c.toolView(x).State == "none" && b.do(c, "install", "tool", "1.0.0") == nil)
}

func TestReleaseList(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
	want(t, "cached", !c.check(false))
	n := len(b.hits)
	c.state.CheckedAt = 0
	want(t, "conditional request", !c.check(false) && len(b.hits) == n+1 && strings.Contains(b.hits[n], `"`) && c.checkErr == "", b.hits)
	c.check(false)
	want(t, "no repeated polling", len(b.hits) == n+1)
	b.hook = func(w http.ResponseWriter, _ *http.Request) bool {
		w.Header().Set("Retry-After", "120")
		w.WriteHeader(429)
		return true
	}
	c.check(true)
	c.check(true)
	want(t, "waits when GitHub asks", len(b.hits) == n+2 && strings.Contains(c.checkErr, "wait"), c.checkErr, len(b.hits)-n)
	c.state.NotBefore = 0
	for _, body := range []string{"", "{", "<html>", `{"schema":3}`, `{"schema":2,"tools":[{"id":"../x"}]}`, string(signed(map[string]any{"schema": 3, "tools": 1})), string(signed(Manifest{Schema: 2, Tools: []Tool{{ID: "../x"}}}))} {
		b.hook = func(w http.ResponseWriter, _ *http.Request) bool { w.Write([]byte(body)); return true }
		c.check(true)
		want(t, "bad list keeps the good one: "+body, c.checkErr != "" && c.toolView(c.tool("tool")).Latest == "1.0.0", c.checkErr)
	}
	b.hook = func(w http.ResponseWriter, _ *http.Request) bool { w.WriteHeader(500); return true }
	c.check(true)
	want(t, "server failure", strings.Contains(c.checkErr, "500"))

	base := definition("tool", "Tool", b.release("1.0.0", "a", 1))
	cases := map[string]func(*Tool, *Package){
		"extension of another vendor": func(t *Tool, _ *Package) { t.ExtensionID = "com.adobe.something" },
		"support folder elsewhere":    func(t *Tool, _ *Package) { t.Support["macos"], t.Support["windows"] = "Adobe", "Adobe" },
		"launcher's own folder": func(t *Tool, _ *Package) {
			t.Support["macos"], t.Support["windows"] = "Orsted/Packages", "Orsted/Packages"
		},
		"target outside":            func(_ *Tool, p *Package) { p.Components[1].Target = "support/../../x" },
		"absolute target":           func(_ *Tool, p *Package) { p.Components[1].Target = "/etc/x" },
		"drive target":              func(_ *Tool, p *Package) { p.Components[1].Target = `support/C:\x` },
		"file name with a path":     func(_ *Tool, p *Package) { p.Components[1].File = "../x" },
		"address elsewhere":         func(_ *Tool, p *Package) { p.Components[1].URL = "https://example.com/engine.tar.gz" },
		"plain HTTP":                func(_ *Tool, p *Package) { p.Components[1].URL = "http://github.com/x" },
		"no checksum":               func(_ *Tool, p *Package) { p.Components[1].SHA256 = "" },
		"overlapping parts":         func(_ *Tool, p *Package) { p.Components[1].Target = "support/runtime/x" },
		"command in the self-test":  func(_ *Tool, p *Package) { p.SelfTest.Module = "os; rm -rf" },
		"self-test program outside": func(_ *Tool, p *Package) { p.SelfTest.Runtime = "support/../../../bin" },
		"data outside":              func(t *Tool, _ *Package) { t.UserData = []string{"support/../../Documents"} },
	}
	ok := func(u *url.URL) bool { return strings.HasPrefix(u.String(), b.server.URL+"/") }
	for name, f := range cases {
		d, _ := json.Marshal(Manifest{Schema: Schema, Tools: []Tool{base}})
		m, err := parseManifest(d, ok)
		if err != nil {
			t.Fatal(err)
		}
		p := m.Tools[0].Releases[0].Packages[platform]
		f(&m.Tools[0], &p)
		m.Tools[0].Releases[0].Packages[platform] = p
		d, _ = json.Marshal(m)
		_, err = parseManifest(d, ok)
		want(t, "refuses "+name, err != nil)
	}
	for address, good := range map[string]bool{
		"https://github.com/" + Repository + "/releases/download/v1/a.zip": true, ManifestURL(): true, "http://github.com/" + Repository + "/releases/download/v1/a.zip": false, "https://github.com/someone/orsted/releases/download/v1/a.zip": false,
		"https://github.com/" + Repository + "/releases/download/../../../x": false, "https://github.com.evil.io/" + Repository + "/releases/download/a": false, "https://user@github.com/" + Repository + "/releases/download/a": false, "file:///etc/passwd": false,
	} {
		u, _ := url.Parse(address)
		want(t, address, official(u) == good)
	}
}

func TestArchives(t *testing.T) {
	dir := t.TempDir()
	outside := filepath.Join(dir, "outside")
	for name, d := range map[string][]byte{
		"parent path":          pack(entry{name: "../outside", body: "x"}),
		"hidden parent path":   pack(entry{name: "a/../../outside", body: "x"}),
		"absolute path":        pack(entry{name: "/tmp/orsted-outside", body: "x"}),
		"backslash path":       pack(entry{name: `..\outside`, body: "x"}),
		"drive path":           pack(entry{name: `C:\outside`, body: "x"}),
		"link outside":         pack(entry{name: "l", link: "../outside", kind: tar.TypeSymlink}),
		"absolute link":        pack(entry{name: "l", link: "/etc", kind: tar.TypeSymlink}),
		"write through a link": pack(entry{name: "d/x", body: "x"}, entry{name: "l", link: "d", kind: tar.TypeSymlink}, entry{name: "l/y", body: "y"}),
		"link through a link":  pack(entry{name: "a/b", link: "..", kind: tar.TypeSymlink}, entry{name: "l", link: "a/b/../../outside", kind: tar.TypeSymlink}),
		"link in other case":   pack(entry{name: "d/x", body: "x"}, entry{name: "L", link: "d", kind: tar.TypeSymlink}, entry{name: "l/y", body: "y"}),
		"hard link":            pack(entry{name: "h", link: "/etc/passwd", kind: tar.TypeLink}),
		"device":               pack(entry{name: "dev", kind: tar.TypeChar}),
		"same file twice":      pack(entry{name: "a", body: "1"}, entry{name: "a", body: "2"}),
		"more than declared":   pack(entry{name: "big", body: strings.Repeat("0", 70<<20)}),
		"cut":                  pack(entry{name: "a", body: strings.Repeat("abc", 9000)})[:60],
		"not an archive":       []byte("hello"),
	} {
		f := filepath.Join(dir, "a.tar.gz")
		os.WriteFile(f, d, 0o644)
		to := filepath.Join(dir, "in")
		os.RemoveAll(to)
		os.MkdirAll(to, 0o755)
		want(t, "refuses "+name, unpack(f, to, 1<<20, nil) != nil && !exists(outside) && !exists("/tmp/orsted-outside"))
	}
}

func TestReport(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
	b.do(c, "install", "tool", "")
	home, _ := os.UserHomeDir()
	write(t, filepath.Join(c.support(c.tool("tool")), "logs", "engine.log"), "started /Users/someone/Client Film/take 1.mov\nError: could not open /Volumes/Client/secret take.mov\nError: C:\\Users\\someone\\Videos\\secret.mp4 failed\nsee https://www.instagram.com/reel/private and mail a@b.com\n"+home+"/x")
	c.log("failed %s", filepath.Join(home, "Documents", "secret.prproj"))
	s := c.report()
	for _, bad := range []string{"secret", "Client", "instagram", "a@b.com", home, "someone"} {
		want(t, "the report hides "+bad, !strings.Contains(s, bad), s)
	}
	want(t, "and says what matters", strings.Contains(s, "26.0.2") && strings.Contains(s, "1.0.0") && strings.Contains(s, "Error: could not open"), s)
}

func TestDiagnostics(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
	out := filepath.Join(t.TempDir(), "Orsted é diagnostics.zip")
	read := func() map[string]string {
		got := map[string]string{}
		z, err := zip.OpenReader(out)
		if err != nil {
			t.Fatal(err)
		}
		defer z.Close()
		for _, f := range z.File {
			r, _ := f.Open()
			x, _ := io.ReadAll(r)
			r.Close()
			got[f.Name] = string(x)
		}
		return got
	}
	want(t, "exports with nothing installed", c.bundle(out, true) == nil && strings.Contains(read()["checks.txt"], "no tools are installed"))
	b.do(c, "install", "tool", "")
	s := c.support(c.tool("tool"))
	write(t, filepath.Join(s, "logs", "panel.log"), "2026-12-24T10:00:00.000Z ab open.failed id=\"TRACKER_FIRST_FRAME_TIMEOUT\" text=\"C:\\Users\\someone\\Client Film\\take 1.mov\"\n")
	write(t, filepath.Join(s, "logs", "panel.log.old"), "older https://www.youtube.com/watch?v=private\n")
	got, err := map[string]string{}, c.bundle(out, true)
	if err == nil {
		got = read()
	}
	want(t, "exports the logs", err == nil && strings.Contains(got["tool/panel.log.txt"], "TRACKER_FIRST_FRAME_TIMEOUT") && got["tool/panel.log.previous.txt"] != "" && got["launcher.log"] != "", got)
	want(t, "the report shows the error code", strings.Contains(got["report.txt"], "TRACKER_FIRST_FRAME_TIMEOUT"), got["report.txt"])
	all := fmt.Sprint(got)
	want(t, "without names, folders or links", !strings.Contains(all, "someone") && !strings.Contains(all, "take 1") && !strings.Contains(all, "youtube"), all)
	os.RemoveAll(c.extension(c.tool("tool")))
	want(t, "exports when a tool is damaged", c.bundle(out, true) == nil && strings.Contains(read()["checks.txt"], "missing files"), read()["checks.txt"])
	want(t, "and says when it cannot be saved", c.bundle(filepath.Join(t.TempDir(), "no", "x.zip"), true) != nil)
	want(t, "detailed logs are off, then on, then off", !c.view().Detailed && c.detail(true) == nil && c.view().Detailed && c.detail(false) == nil && !c.view().Detailed)
}

func TestProtocol(t *testing.T) {
	b := newBox(t)
	x := definition("tool", "Tool", b.release("1.0.0", "a", 1))
	b.manifest.Tools = []Tool{x}
	c := b.online(x)
	slow := make(chan bool)
	b.gate.Lock()
	b.hook = func(_ http.ResponseWriter, r *http.Request) bool {
		if strings.HasSuffix(r.URL.Path, "release-manifest.json") {
			<-slow
		}
		return false
	}
	b.gate.Unlock()
	c.state.CheckedAt = 0
	c.keep()
	in, w := io.Pipe()
	r, out := io.Pipe()
	done := make(chan bool)
	s := &Server{core: c, out: out}
	go func() { s.serve(in); out.Close(); done <- true }()
	seen := make(chan map[string]any, 1000)
	go func() {
		d := json.NewDecoder(r)
		for {
			m := map[string]any{}
			if d.Decode(&m) != nil {
				close(seen)
				return
			}
			seen <- m
		}
	}()
	until := func(f func(map[string]any) bool) map[string]any {
		for {
			select {
			case m, ok := <-seen:
				if !ok || f(m) {
					return m
				}
			case <-time.After(20 * time.Second):
				t.Fatal("no answer")
			}
		}
	}
	until(func(m map[string]any) bool {
		v, _ := m["state"].(map[string]any)
		return v != nil && len(v["tools"].([]any)) == 1
	})
	fmt.Fprintln(w, `{"id":1,"op":"install","tool":"tool"}`)
	want(t, "progress", until(func(m map[string]any) bool { return m["event"] == "progress" }) != nil)
	want(t, "answer", until(func(m map[string]any) bool { return m["id"] == 1.0 })["error"] == nil)
	want(t, "installs while the update check is waiting", b.is(c, "tool", "1.0.0", "a"))
	close(slow)
	fmt.Fprintln(w, "nonsense")
	fmt.Fprintln(w, `{"id":2,"op":"format-disk"}`)
	want(t, "unknown request", until(func(m map[string]any) bool { return m["id"] == 2.0 })["error"] != nil)
	w.Close()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Error("the core did not leave with its window")
	}
	s.look.Lock()
	want(t, "installed", b.is(c, "tool", "1.0.0", "a"))
}

func TestLegacyReceipt(t *testing.T) {
	b := newBox(t)
	r := b.release("1.1.0", "b", 1)
	old := b.release("1.0.0", "a", 1)
	c := b.online(definition("tool", "Tool", old, r))
	b.do(c, "install", "tool", "1.0.0")
	q := c.receipt("tool")
	q.Targets, q.Required, q.Settings = nil, nil, 0
	save(c.receiptFile("tool"), q)
	want(t, "an installation by the first Launcher is recognized", b.is(c, "tool", "1.0.0", "a") && c.toolView(c.tool("tool")).Update)
	want(t, "updated", b.do(c, "install", "tool", "") == nil && b.is(c, "tool", "1.1.0", "b"))
	want(t, "and rolled back", b.do(c, "rollback", "tool", "") == nil && b.is(c, "tool", "1.0.0", "a"))
}

func TestSignature(t *testing.T) {
	b := newBox(t)
	r := b.release("1.0.0", "a", 1)
	b.manifest.Serial = 5
	c := b.online(definition("tool", "Tool", r))
	latest := func() string { return c.toolView(c.tool("tool")).Latest }
	serve := func(d []byte) {
		b.gate.Lock()
		defer b.gate.Unlock()
		b.hook = func(w http.ResponseWriter, _ *http.Request) bool { w.Write(d); return true }
	}
	list := func(serial int64, retire ...string) Manifest {
		return Manifest{Schema: Schema, Serial: serial, Retire: retire, Tools: []Tool{definition("tool", "Tool", r, b.release(fmt.Sprintf("1.%d.0", serial), "a", 1))}}
	}
	plain, _ := json.MarshalIndent(list(6), "", " ")
	good := signed(list(6))
	changed := bytes.Replace(good, []byte("1.6.0"), []byte("1.6.1"), 1)
	twice := bytes.Replace(good, []byte("\n \"serial\""), []byte("\n \"signature\": {\"key\": \"x\"},\n \"serial\""), 1)
	for name, d := range map[string][]byte{"no signature": plain, "a changed list": changed, "a second signature": twice, "an unknown key": signedBy("other-key", testKey, list(6)), "a key with another name": signedBy("recovery-box", testKey, list(6)), "text before the list": append([]byte(" "), good...), "text after the list": append(append([]byte{}, good...), ' ')} {
		serve(d)
		c.check(true)
		want(t, "refuses "+name, strings.Contains(c.checkErr, "not signed") && latest() == "1.0.0", c.checkErr, latest())
	}
	serve(good)
	want(t, "accepts the signed list", c.check(true) && latest() == "1.6.0", c.checkErr)
	serve(signed(list(4)))
	want(t, "an older list never replaces a newer one", !c.check(true) && c.checkErr == "" && latest() == "1.6.0", c.checkErr, latest())
	d := read(c.file("release-manifest.json"))
	write(t, c.file("release-manifest.json"), strings.Replace(d, "1.6.0", "1.9.0", 1))
	c = b.start()
	want(t, "a changed saved list is not used", c.remote == nil && c.state.ETag == "")
	serve(signed(list(7, "test-box")))
	want(t, "only the recovery key retires a key", c.check(true) && len(c.state.Retired) == 0 && latest() == "1.7.0", c.checkErr)
	serve(signedBy("recovery-box", spareKey, list(8, "test-box")))
	want(t, "the recovery key retires the other", c.check(true) && len(c.state.Retired) == 1 && latest() == "1.8.0", c.checkErr)
	serve(signed(list(9)))
	c.check(true)
	want(t, "and it is refused from then on", strings.Contains(c.checkErr, "not signed") && latest() == "1.8.0", latest())
	c = b.start()
	c.check(true)
	want(t, "also after a restart", strings.Contains(c.checkErr, "not signed") && latest() == "1.8.0", latest())
}

func TestCatalog(t *testing.T) {
	b := newBox(t)
	first := definition("tool", "Tool", b.release("1.0.0", "a", 1))
	c := b.online(first)
	want(t, "tools of the first list are not new", !c.toolView(c.tool("tool")).Fresh)
	b.do(c, "install", "tool", "")
	c = b.start()
	b.manifest.Tools = append(b.manifest.Tools, func() Tool {
		x := definition("fixture", "Fixture", b.release("0.1.0", "f", 1))
		x.Symbol, x.Glyph = "scissors", "M3 3 L13 13 M13 3 L3 13"
		return x
	}())
	c.check(true)
	v := c.view()
	want(t, "a new tool appears by itself, first and marked as new", len(v.Tools) == 2 && v.Tools[0].ID == "fixture" && v.Tools[0].Fresh && !v.Tools[1].Fresh && v.Tools[0].Symbol == "scissors" && v.Tools[0].Glyph != "", v.Tools)
	want(t, "and installs like the others", b.do(c, "install", "fixture", "") == nil && b.is(c, "fixture", "0.1.0", "f") && !c.toolView(c.tool("fixture")).Fresh, read(c.logFile()))
	settings := filepath.Join(c.support(c.tool("fixture")), "settings.json")
	write(t, settings, "mine")

	os.Remove(c.file("release-manifest.json"))
	b.gate.Lock()
	b.hook = func(w http.ResponseWriter, _ *http.Request) bool { w.WriteHeader(500); return true }
	b.gate.Unlock()
	c = b.start()
	c.check(true)
	want(t, "installed tools stay without any list", len(c.view().Tools) == 2 && b.is(c, "fixture", "0.1.0", "f") && b.is(c, "tool", "1.0.0", "a"), c.view().Tools)
	want(t, "and can be removed", b.do(c, "uninstall", "fixture", "") == nil && len(c.view().Tools) == 1 && read(settings) == "mine")
	b.hook = nil

	stub := b.release("2.0.0", "z", 1)
	stub.MinimumLauncher = "9.0.0"
	dull := b.release("1.1.0", "b", 1)
	b.manifest.Tools = []Tool{definition("tool", "Tool", b.release("1.0.0", "a", 1), dull, stub)}
	_, err := parseManifest([]byte(strings.Replace(string(signed(b.manifest)), "\"target\": \"support/runtime\"", "\"target\": \"plugin:something-new\"", 1)), c.Net.Allowed)
	want(t, "an unknown target is refused in a version for this Launcher", err != nil)
	c.check(true)
	x := c.toolView(c.tool("tool"))
	want(t, "a version for a newer Launcher is explained, not offered", x.Latest == "1.1.0" && strings.Contains(x.Hint, "needs Orsted Launcher 9.0.0") && !x.Versions[0].Compatible && strings.Contains(x.Versions[0].Reason, "Launcher 9.0.0"), x, c.checkErr)
	want(t, "and refused", b.do(c, "install", "tool", "2.0.0") != nil && b.is(c, "tool", "1.0.0", "a"))

	odd := map[string]any{}
	json.Unmarshal(unsigned(signed(b.manifest)), &odd)
	next := odd["tools"].([]any)[0].(map[string]any)["releases"].([]any)[2].(map[string]any)
	next["packages"] = map[string]any{platform: map[string]any{"components": "a format of the future", "minimumOS": 7}}
	next["premiere"] = "x"
	d, _ := json.Marshal(odd)
	m, err := parseManifest(d, c.Net.Allowed)
	want(t, "a future format does not break the list", err == nil && len(m.Tools[0].Releases) == 3, err)

	dull.Withdrawn = "It could damage projects."
	b.manifest.Tools = []Tool{definition("tool", "Tool", b.release("1.0.0", "a", 1), dull)}
	want(t, "before it is withdrawn", b.do(c, "install", "tool", "1.1.0") == nil && b.is(c, "tool", "1.1.0", "b"))
	c.check(true)
	x = c.toolView(c.tool("tool"))
	want(t, "a withdrawn version is explained", strings.Contains(x.Hint, "1.1.0 was withdrawn. It could damage projects.") && x.Latest == "1.0.0" && !x.Update && !x.Versions[0].Compatible, x)
	want(t, "the installed one can still be repaired", b.do(c, "repair", "tool", "1.1.0") == nil)
	want(t, "and going back works", b.do(c, "install", "tool", "1.0.0") == nil && b.is(c, "tool", "1.0.0", "a"))
	want(t, "but it is not installed again", b.do(c, "install", "tool", "1.1.0") != nil && b.is(c, "tool", "1.0.0", "a"))

	needs := b.release("0.1.0", "f", 1)
	needs.Dependencies = []Dependency{{"tool", "1.0.5"}}
	b.manifest.Tools = append(b.manifest.Tools, definition("fixture", "Fixture", needs))
	c.check(true)
	want(t, "a missing dependency is named", c.toolView(c.tool("fixture")).Message == "Requires Tool 1.0.5 or later." && b.do(c, "install", "fixture", "") != nil, c.toolView(c.tool("fixture")))
	b.manifest.Tools[1].Releases[0].Dependencies[0].Minimum = "1.0.0"
	c.check(true)
	want(t, "and accepted when present", b.do(c, "install", "fixture", "") == nil)
	b.manifest.Tools[1].Retired = true
	c.check(true)
	want(t, "a retired tool stays while installed", len(c.view().Tools) == 2)
	b.do(c, "uninstall", "fixture", "")
	want(t, "and is not offered again", len(c.view().Tools) == 1)
}

func unsigned(d []byte) []byte {
	m := signedForm.FindSubmatchIndex(d)
	return append(append([]byte{}, d[:m[2]]...), d[m[3]:]...)
}

func TestBusyTool(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1), b.release("1.1.0", "b", 1)))
	b.do(c, "install", "tool", "1.0.0")
	x := c.tool("tool")
	p := exec.Command(c.selfPython(x), "sleep")
	p.Env = append(os.Environ(), "ORSTED_TEST_ROLE=python")
	if err := p.Start(); err != nil {
		t.Fatal(err)
	}
	for _, op := range []string{"install", "uninstall"} {
		err := b.do(c, op, "tool", "")
		want(t, op+" waits for a tool that is working", err != nil && strings.Contains(err.Error(), "still working") && b.is(c, "tool", "1.0.0", "a") && len(c.helpers(x)) == 1, err)
	}
	p.Process.Kill()
	p.Wait()
	want(t, "and works after it", b.do(c, "install", "tool", "") == nil && b.is(c, "tool", "1.1.0", "b"))
}

func TestOpening(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
	n := len(b.hits)
	c.checkAfter(false, openAfter)
	want(t, "opening again at once does not ask GitHub", len(b.hits) == n)
	c.state.CheckedAt -= 300
	c.checkAfter(false, openAfter)
	want(t, "opening later does", len(b.hits) == n+1)
}
