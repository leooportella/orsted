package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var Version = "0.0.0-dev"

type View struct {
	Launcher    LauncherView `json:"launcher"`
	Hosts       []Host       `json:"hosts"`
	Running     bool         `json:"running"`
	Banner      string       `json:"banner"`
	Tools       []ToolView   `json:"tools"`
	CheckedAt   int64        `json:"checkedAt"`
	CheckError  string       `json:"checkError"`
	Checking    bool         `json:"checking"`
	AutoCheck   bool         `json:"autoCheck"`
	Prereleases bool         `json:"prereleases"`
	KeepData    bool         `json:"keepData"`
	Detailed    bool         `json:"detailed"`
	Cache       int64        `json:"cache"`
	Log         string       `json:"log"`
}

type LauncherView struct {
	Version string `json:"version"`
	Latest  string `json:"latest"`
	Notes   string `json:"notes"`
	URL     string `json:"url"`
	Skipped bool   `json:"skipped"`
	Date    string `json:"date"`
	Page    string `json:"page"`
	Direct  bool   `json:"direct"`
}

type ToolView struct {
	ID        string        `json:"id"`
	Name      string        `json:"name"`
	Summary   string        `json:"summary"`
	Icon      string        `json:"icon"`
	Open      string        `json:"open"`
	State     string        `json:"state"`
	Message   string        `json:"message"`
	Installed string        `json:"installed"`
	Latest    string        `json:"latest"`
	Update    bool          `json:"update"`
	Pinned    bool          `json:"pinned"`
	Skipped   bool          `json:"skipped"`
	Previous  string        `json:"previous"`
	Notes     string        `json:"notes"`
	Versions  []VersionView `json:"versions"`
	Symbol    string        `json:"symbol"`
	Glyph     string        `json:"glyph"`
	Fresh     bool          `json:"fresh"`
	Hint      string        `json:"hint"`
}

type VersionView struct {
	Version    string   `json:"version"`
	Channel    string   `json:"channel"`
	Date       string   `json:"date"`
	Notes      string   `json:"notes"`
	Known      []string `json:"known"`
	Premiere   string   `json:"premiere"`
	Compatible bool     `json:"compatible"`
	Reason     string   `json:"reason"`
	Installed  bool     `json:"installed"`
	Local      bool     `json:"local"`
	Download   int64    `json:"download"`
	Page       string   `json:"page"`
}

func page(id, version string) string {
	return "https://github.com/" + Repository + "/releases/tag/" + id + "-v" + version
}

func (c *Core) open() error {
	c.state = State{AutoCheck: true, KeepData: true}
	if load(c.file("launcher.json"), &c.state) != nil && exists(c.file("launcher.json")) {
		swap(c.file("launcher.json"), c.file("launcher.json.damaged"))
	}
	if c.state.Pins == nil {
		c.state.Pins = map[string]string{}
	}
	if c.state.Skipped == nil {
		c.state.Skipped = map[string]string{}
	}
	var failed error
	if c.Packages != "" {
		if b, err := os.ReadFile(filepath.Join(c.Packages, "manifest.json")); err == nil {
			if c.local, err = parseManifest(b, c.Net.Allowed); err != nil {
				failed = err
			}
		}
	}
	if b, err := os.ReadFile(c.file("release-manifest.json")); err == nil {
		if c.remote, err = c.readList(b); err != nil {
			c.log("saved release list: %v", err)
			c.remote, c.state.ETag = nil, ""
		}
	} else {
		c.state.ETag = ""
	}
	c.recall()
	c.banner = c.recover()
	if c.banner == "" {
		c.banner = c.handed()
	}
	c.hosts = c.Hosts()
	c.notice()
	if failed != nil {
		return failed
	}
	if len(c.manifest().Tools) == 0 && !c.state.AutoCheck {
		return errors.New("No packages were found. Check for updates or download Orsted Launcher again.")
	}
	return nil
}

func (c *Core) keep() {
	if err := save(c.file("launcher.json"), c.state); err != nil {
		c.log("settings: %v", err)
	}
}

func (c *Core) notice() {
	tools, first := c.manifest().Tools, c.state.Seen == nil
	if len(tools) == 0 {
		return
	}
	if first {
		c.state.Seen = map[string]int64{}
	}
	changed := false
	for _, t := range tools {
		if _, ok := c.state.Seen[t.ID]; !ok {
			c.state.Seen[t.ID], changed = 0, true
			if !first {
				c.state.Seen[t.ID] = time.Now().Unix()
			}
		}
	}
	if changed {
		c.keep()
	}
}

func (c *Core) check(force bool) (changed bool) { return c.checkAfter(force, pollEvery) }

func (c *Core) checkAfter(force bool, gap time.Duration) (changed bool) {
	c.mu.Lock()
	now := time.Now()
	last, wait := time.Unix(c.state.CheckedAt, 0), time.Unix(c.state.NotBefore, 0)
	tag := c.state.ETag
	if now.Before(wait) && wait.Sub(now) < 24*time.Hour {
		if force {
			c.checkErr = "GitHub asked to wait before checking again."
		}
		c.mu.Unlock()
		return false
	}
	if !force && now.Sub(last) < gap && now.After(last) {
		c.mu.Unlock()
		return false
	}
	c.mu.Unlock()
	data, next, same, pause, err := c.Net.releases(tag)
	c.mu.Lock()
	defer c.mu.Unlock()
	var m *Manifest
	if err == nil && !same {
		if m, err = c.readList(data); err != nil {
			c.log("release list: %v", err)
		} else if c.remote != nil && m.Serial < c.remote.Serial {
			c.log("release list %d is older than %d and was ignored", m.Serial, c.remote.Serial)
			m = nil
		}
	}
	c.checkErr = ""
	if pause > 0 {
		c.state.NotBefore = now.Add(pause).Unix()
	}
	if err != nil {
		c.checkErr = err.Error()
		c.keep()
		return false
	}
	c.state.CheckedAt = now.Unix()
	if m != nil {
		t := c.file("release-manifest.json")
		if os.MkdirAll(c.root(), 0o755) == nil && os.WriteFile(t+".tmp", data, 0o644) == nil && swap(t+".tmp", t) == nil {
			c.state.ETag = next
		}
		c.remote = m
		for _, k := range m.Retire {
			if !slices.Contains(c.state.Retired, k) && !strings.HasPrefix(k, recoveryKey) {
				c.state.Retired = append(c.state.Retired, k)
			}
		}
		c.notice()
	}
	c.keep()
	return m != nil
}

func (c *Core) offered(t *Tool, installed string) *Release {
	stable := false
	for _, r := range t.Releases {
		stable = stable || (r.Channel == "stable" && r.Withdrawn == "" && c.incompatible(t, &r, c.hosts) == "")
	}
	pre := c.state.Prereleases || !stable || strings.Contains(installed, "-")
	for _, r := range newestFirst(t.Releases) {
		if (r.Channel == "stable" || pre) && r.Withdrawn == "" && c.incompatible(t, &r, c.hosts) == "" && r.Packages[c.Platform].Components != nil {
			x := r
			return &x
		}
	}
	return nil
}

func (c *Core) toolView(t *Tool) ToolView {
	v := ToolView{ID: t.ID, Name: t.Name, Summary: t.Summary, Icon: t.Icon, Symbol: t.Symbol, Glyph: t.Glyph, Open: t.Open[c.system()], Versions: []VersionView{}}
	r := c.receipt(t.ID)
	if exists(c.extension(t)) {
		b := c.bundleVersion(t)
		v.State = "installed"
		if r != nil && r.BundleVersion == b {
			v.Installed = r.Version
		} else {
			v.Installed = b
		}
		required := []string{}
		if r != nil {
			required = r.Required
			for _, x := range r.Targets {
				required = append(required, x)
			}
			if r.Targets == nil {
				for _, x := range t.Releases {
					if x.Version == r.Version {
						required = append(required, x.Packages[c.Platform].Required...)
					}
				}
			}
		}
		switch {
		case b == "":
			v.State, v.Message = "damaged", "The extension is incomplete."
		case r == nil || r.BundleVersion != b:
			v.State, v.Message = "damaged", "The installation was not finished."
		}
		for _, f := range required {
			if v.State == "installed" && validTarget(f, true) && !exists(c.place(t, f)) {
				v.State, v.Message = "damaged", "Some files are missing."
			}
		}
	} else if r != nil {
		v.State, v.Message, v.Installed = "damaged", "The extension is missing.", r.Version
	} else {
		v.State = "none"
	}
	if o := c.offered(t, v.Installed); o != nil {
		v.Latest, v.Notes = o.Version, o.Notes
		v.Update = v.Installed != "" && compare(o.Version, v.Installed) > 0
	} else if v.State == "none" {
		v.State, v.Message = "incompatible", "Not available for this system."
		for _, x := range newestFirst(t.Releases) {
			if _, ok := x.Packages[c.Platform]; ok {
				v.Message, v.Latest = c.incompatible(t, &x, c.hosts)+".", x.Version
				break
			}
		}
	}
	v.Fresh = v.State == "none" && c.state.Seen[t.ID] > 0 && time.Since(time.Unix(c.state.Seen[t.ID], 0)) < 30*24*time.Hour
	v.Hint = c.hint(t, &v)
	v.Pinned = c.state.Pins[t.ID] != "" && v.Installed != ""
	v.Skipped = v.Update && c.state.Skipped[t.ID] == v.Latest
	if p := c.previous(t.ID); p != nil {
		v.Previous = p.Version
	}
	for _, x := range newestFirst(t.Releases) {
		p, ok := x.Packages[c.Platform]
		if !ok {
			continue
		}
		why := c.incompatible(t, &x, c.hosts)
		w := VersionView{Version: x.Version, Channel: x.Channel, Date: x.Date, Notes: x.Notes, Known: x.Known, Premiere: x.Premiere.Minimum, Compatible: why == "", Reason: why, Installed: x.Version == v.Installed, Local: true, Page: page(t.ID, x.Version)}
		if x.Withdrawn != "" {
			w.Compatible, w.Reason = false, strings.TrimSuffix("Withdrawn. "+x.Withdrawn, ".")
		}
		for _, k := range c.needed(t, p, x.Version == v.Installed) {
			if !c.here(k) {
				w.Local = false
				w.Download += k.Size
			}
		}
		v.Versions = append(v.Versions, w)
	}
	return v
}

func (c *Core) hint(t *Tool, v *ToolView) string {
	for _, x := range t.Releases {
		if x.Version == v.Installed && x.Withdrawn != "" {
			return "Version " + x.Version + " was withdrawn. " + x.Withdrawn
		}
	}
	if v.State != "installed" && v.State != "none" {
		return ""
	}
	pre := c.state.Prereleases || strings.Contains(v.Installed, "-")
	for _, x := range newestFirst(t.Releases) {
		if _, ok := x.Packages[c.Platform]; !ok || x.Withdrawn != "" || (x.Channel != "stable" && !pre) {
			continue
		}
		if newer(x.MinimumLauncher) && (v.Latest == "" || compare(x.Version, v.Latest) > 0) && (v.Installed == "" || compare(x.Version, v.Installed) > 0) {
			return "Version " + x.Version + " needs Orsted Launcher " + x.MinimumLauncher + " or later. Update the Launcher first."
		}
		return ""
	}
	return ""
}

func (c *Core) launcherOffer() (*LauncherRelease, Installer) {
	l := append([]LauncherRelease{}, c.manifest().Launcher...)
	sort.SliceStable(l, func(i, j int) bool { return compare(l[i].Version, l[j].Version) > 0 })
	for i, r := range l {
		p, ok := r.Packages[c.Platform]
		if ok && p.URL != "" && r.Withdrawn == "" && compare(r.Version, Version) > 0 && compare(c.OSVersion, p.MinimumOS) >= 0 && (r.Channel == "stable" || c.state.Prereleases || strings.Contains(Version, "-")) {
			return &l[i], p
		}
	}
	return nil, Installer{}
}

func (c *Core) view() View {
	v := View{Hosts: c.hosts, Running: c.hostRunning(), Banner: c.banner, CheckedAt: c.state.CheckedAt, CheckError: c.checkErr, AutoCheck: c.state.AutoCheck, Prereleases: c.state.Prereleases, KeepData: c.state.KeepData, Detailed: exists(c.detailFile()), Log: c.logFile(), Tools: []ToolView{}, Launcher: LauncherView{Version: Version}}
	v.Cache = folderSize(c.file("packages")) + folderSize(c.file("previous"))
	if v.Hosts == nil {
		v.Hosts = []Host{}
	}
	m := c.manifest()
	for i := range m.Tools {
		if m.Tools[i].Support[c.system()] != "" && (!m.Tools[i].Retired || c.receipt(m.Tools[i].ID) != nil) {
			v.Tools = append(v.Tools, c.toolView(&m.Tools[i]))
		}
	}
	sort.SliceStable(v.Tools, func(i, j int) bool { return v.Tools[i].Fresh && !v.Tools[j].Fresh })
	if r, p := c.launcherOffer(); r != nil {
		_, err := c.installed()
		v.Launcher.Latest, v.Launcher.Notes, v.Launcher.Date, v.Launcher.URL, v.Launcher.Skipped = r.Version, r.Notes, r.Date, p.URL, c.state.Skipped["launcher"] == r.Version
		v.Launcher.Page, v.Launcher.Direct = page("launcher", r.Version), err == nil
	}
	return v
}

var (
	anyPath  = regexp.MustCompile(`(?i)(\\\\\?\\)?[a-z]:[\\/][^\r\n"'<>|:*?]*|/(Users|Volumes|private|var|tmp|Applications|Library|home)/[^\r\n"'<>|:]*`)
	anyLink  = regexp.MustCompile(`(?i)https?://[^\s"']+`)
	anyMail  = regexp.MustCompile(`[\w.+-]+@[\w-]+\.[\w.-]+`)
	knownDir = regexp.MustCompile(`(?i)(Orsted|Hosted Cursor|com\.hostedcursor|com\.orsted\.\w+)([\\/].*)?$`)
)

func redact(s string) string {
	s = anyLink.ReplaceAllStringFunc(s, func(u string) string {
		if strings.HasPrefix(u, "https://github.com/"+Repository) {
			return u
		}
		return "<link>"
	})
	s = anyPath.ReplaceAllStringFunc(s, func(p string) string {
		if k := knownDir.FindString(p); k != "" && !strings.Contains(p, "Orsted Media") {
			return "<folder>/" + k
		}
		return "<path>"
	})
	s = anyMail.ReplaceAllString(s, "<mail>")
	if h, err := os.UserHomeDir(); err == nil && len(filepath.Base(h)) > 2 {
		s = regexp.MustCompile(`(?i)\b`+regexp.QuoteMeta(filepath.Base(h))+`\b`).ReplaceAllString(s, "<user>")
	}
	return s
}

func tail(file string, lines int) string {
	b, err := os.ReadFile(file)
	if err != nil {
		return "(none)"
	}
	if len(b) > 400_000 {
		b = b[len(b)-400_000:]
	}
	l := strings.Split(strings.TrimSpace(strings.ToValidUTF8(string(b), "?")), "\n")
	return strings.Join(l[max(0, len(l)-lines):], "\n")
}

func (c *Core) report() string {
	var b strings.Builder
	w := func(f string, a ...any) { fmt.Fprintf(&b, f+"\n", a...) }
	v := c.view()
	w("Orsted diagnostic report\nCreated %s\nThis file has no project contents, media, clipboard, links or credentials. Personal paths were removed.\n", time.Now().UTC().Format(time.RFC3339))
	w("Orsted Launcher  %s\nSystem           %s %s\nProcessor        %s, %d threads\nPremiere running %v", Version, c.system(), c.OSVersion, runtime.GOARCH, runtime.NumCPU(), v.Running)
	for _, h := range v.Hosts {
		w("Premiere found   %s", h.Version)
	}
	if len(v.Hosts) == 0 {
		w("Premiere found   none")
	}
	if n, err := c.Free(c.Base); err == nil {
		w("Free disk space  %s", size(n))
	}
	for _, t := range v.Tools {
		w("\n%s\n  state     %s %s\n  installed %s\n  available %s\n  previous  %s\n  pinned    %v", t.Name, t.State, t.Message, t.Installed, t.Latest, t.Previous, t.Pinned)
		if r := c.receipt(t.ID); r != nil {
			ids := []string{}
			for k := range r.Components {
				ids = append(ids, k)
			}
			sort.Strings(ids)
			for _, k := range ids {
				s := r.Components[k]
				w("  %-10s %s", k, s[:min(12, len(s))])
			}
		}
		x := c.tool(t.ID)
		for _, at := range c.logs(x) {
			if !strings.HasSuffix(at, ".old") {
				w("\n  %s\n%s", filepath.Base(at), problems(tail(at, 4000)))
			}
		}
	}
	w("\nLauncher log\n%s", tail(c.logFile(), 250))
	return strings.ReplaceAll(redact(b.String()), "\n", map[bool]string{true: "\r\n", false: "\n"}[runtime.GOOS == "windows"])
}

func problems(s string) string {
	out := []string{}
	left := 0
	for _, l := range strings.Split(s, "\n") {
		if regexp.MustCompile(`(?i)error|exception|traceback|failed|crash|not found|denied|timeout|unfocused|unanswered| id="?[A-Z]+_`).MatchString(l) {
			left = 12
		}
		if left > 0 {
			out = append(out, l)
			left--
		}
	}
	return strings.Join(out[max(0, len(out)-150):], "\n")
}

type Server struct {
	core   *Core
	out    io.Writer
	gate   sync.Mutex
	work   sync.Mutex
	cancel context.CancelFunc
	busy   atomic.Bool
	fatal  string
	wait   sync.WaitGroup
	look   sync.Mutex
}

func (s *Server) say(m map[string]any) {
	b, _ := json.Marshal(m)
	s.gate.Lock()
	s.out.Write(append(b, '\n'))
	s.gate.Unlock()
}

func (s *Server) push(checking bool) {
	s.core.mu.Lock()
	v := s.core.view()
	s.core.mu.Unlock()
	v.Checking = checking
	s.say(map[string]any{"event": "state", "state": v, "fatal": s.fatal})
}

type Request struct {
	ID       int    `json:"id"`
	Op       string `json:"op"`
	Tool     string `json:"tool"`
	Version  string `json:"version"`
	Value    bool   `json:"value"`
	KeepData bool   `json:"keepData"`
	Path     string `json:"path"`
	gap      time.Duration
}

func (s *Server) ticker(tool string) Tick {
	var last time.Time
	was := ""
	return func(f float64, text string) {
		if text == was && time.Since(last) < 60*time.Millisecond && f < 1 {
			return
		}
		last, was = time.Now(), text
		s.say(map[string]any{"event": "progress", "tool": tool, "fraction": min(1, max(0, f)), "text": text})
	}
}

func (s *Server) change(q Request) (result string, err error) {
	c := s.core
	ctx, cancel := context.WithCancel(context.Background())
	s.gate.Lock()
	s.cancel = cancel
	s.gate.Unlock()
	defer cancel()
	h := c.Hosts()
	c.mu.Lock()
	c.hosts, c.banner = h, ""
	c.mu.Unlock()
	find := func(id string) *Tool {
		c.mu.Lock()
		defer c.mu.Unlock()
		return c.tool(id)
	}
	one := func(id, version string, again bool) error {
		t := find(id)
		if t == nil {
			return errors.New("This tool is not available.")
		}
		var r *Release
		if version == "" {
			r = c.offered(t, "")
			if v := c.toolView(t); v.Installed != "" {
				r = c.offered(t, v.Installed)
			}
		}
		for i := range t.Releases {
			if t.Releases[i].Version == version {
				r = &t.Releases[i]
			}
		}
		if r == nil {
			return errors.New("This version is not available.")
		}
		if err := c.install(ctx, t, r, again, s.ticker(id)); err != nil {
			return err
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.state.Pins[id] != "" {
			c.state.Pins[id] = r.Version
		}
		if c.state.Skipped[id] == r.Version {
			delete(c.state.Skipped, id)
		}
		c.keep()
		return nil
	}
	switch q.Op {
	case "install":
		return "", one(q.Tool, q.Version, false)
	case "repair":
		return "", one(q.Tool, q.Version, true)
	case "updateAll":
		failed := []string{}
		c.mu.Lock()
		tools := c.view().Tools
		c.mu.Unlock()
		for _, t := range tools {
			if !t.Update || t.Pinned || t.Skipped || t.State != "installed" || ctx.Err() != nil {
				continue
			}
			if err := one(t.ID, t.Latest, false); err != nil {
				failed = append(failed, t.Name+": "+err.Error())
				s.say(map[string]any{"event": "failed", "tool": t.ID, "message": err.Error()})
			} else {
				s.say(map[string]any{"event": "progress", "tool": t.ID, "fraction": 1, "text": "Done"})
			}
		}
		if len(failed) > 0 {
			return "", errors.New(strings.Join(failed, "\n"))
		}
		return "", nil
	case "rollback", "uninstall":
		t := find(q.Tool)
		if t == nil {
			return "", errors.New("This tool is not available.")
		}
		if q.Op == "uninstall" {
			err = c.uninstall(t, q.KeepData, s.ticker(q.Tool))
		} else {
			err = c.rollback(t, s.ticker(q.Tool))
		}
		if err != nil {
			return "", err
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		if q.Op == "uninstall" {
			delete(c.state.Pins, q.Tool)
			delete(c.state.Skipped, q.Tool)
		} else if r := c.receipt(t.ID); r != nil && c.state.Pins[t.ID] != "" {
			c.state.Pins[t.ID] = r.Version
		}
		c.keep()
		return "", nil
	case "clearCache":
		return size(c.clearCache()), nil
	case "updateLauncher":
		return "restart", c.updateLauncher(ctx, os.Getppid(), s.ticker("launcher"))
	}
	return "", errors.New("Unknown request.")
}

func (s *Server) handle(q Request) {
	c := s.core
	answer := func(r any, err error) {
		m := map[string]any{"id": q.ID, "result": r}
		if err != nil {
			m = map[string]any{"id": q.ID, "error": err.Error()}
		}
		s.say(m)
	}
	switch q.Op {
	case "install", "repair", "updateAll", "rollback", "uninstall", "clearCache", "updateLauncher":
		if !s.work.TryLock() {
			answer(nil, errors.New("Another change is in progress."))
			return
		}
		s.busy.Store(true)
		r, err := s.change(q)
		s.busy.Store(false)
		s.work.Unlock()
		s.push(false)
		answer(r, err)
	case "cancel":
		s.gate.Lock()
		if s.cancel != nil {
			s.cancel()
		}
		s.gate.Unlock()
		answer(true, nil)
	case "refresh":
		if !s.busy.Load() {
			h := c.Hosts()
			c.mu.Lock()
			c.hosts = h
			c.mu.Unlock()
			s.push(false)
		}
		answer(true, nil)
	case "check":
		if s.busy.Load() {
			answer(false, nil)
			return
		}
		if q.Value {
			s.push(true)
		}
		if s.look.TryLock() {
			if q.gap == 0 {
				q.gap = pollEvery
			}
			c.checkAfter(q.Value, q.gap)
			s.look.Unlock()
		}
		s.push(false)
		answer(true, nil)
	case "set", "pin", "skip":
		c.mu.Lock()
		switch {
		case q.Op == "set" && q.Tool == "autoCheck":
			c.state.AutoCheck = q.Value
		case q.Op == "set" && q.Tool == "prereleases":
			c.state.Prereleases = q.Value
		case q.Op == "set" && q.Tool == "keepData":
			c.state.KeepData = q.Value
		case q.Op == "set" && q.Tool == "detailed":
			if err := c.detail(q.Value); err != nil {
				c.log("detailed logs: %v", err)
			}
		case q.Op == "pin" && q.Version != "":
			c.state.Pins[q.Tool] = q.Version
		case q.Op == "pin":
			delete(c.state.Pins, q.Tool)
		case q.Op == "skip" && q.Version != "":
			c.state.Skipped[q.Tool] = q.Version
		case q.Op == "skip":
			delete(c.state.Skipped, q.Tool)
		}
		c.keep()
		c.mu.Unlock()
		s.push(false)
		answer(true, nil)
	case "report":
		if strings.HasSuffix(strings.ToLower(q.Path), ".zip") {
			free := s.work.TryLock()
			err := c.bundle(q.Path, free)
			if free {
				s.work.Unlock()
			}
			if err != nil {
				answer(nil, err)
				return
			}
			answer(q.Path, nil)
			return
		}
		c.mu.Lock()
		text := c.report()
		c.mu.Unlock()
		if q.Path == "" {
			answer(text, nil)
			return
		}
		if err := os.WriteFile(q.Path, []byte(text), 0o644); err != nil {
			answer(nil, errors.New("The report could not be saved there."))
			return
		}
		answer(q.Path, nil)
	default:
		answer(nil, errors.New("Unknown request."))
	}
}

func (s *Server) serve(in io.Reader) {
	if err := s.core.open(); err != nil {
		s.fatal = err.Error()
	}
	s.push(false)
	s.core.alive()
	if s.core.state.AutoCheck {
		go s.handle(Request{Op: "check", gap: openAfter})
	}
	done := make(chan struct{})
	defer close(done)
	go func() {
		t := time.NewTicker(lookAgain)
		defer t.Stop()
		for {
			select {
			case <-done:
				return
			case <-t.C:
				s.core.mu.Lock()
				due := s.core.state.AutoCheck && time.Since(time.Unix(s.core.state.CheckedAt, 0)) >= pollEvery
				s.core.mu.Unlock()
				if due {
					s.handle(Request{Op: "check"})
				}
			}
		}
	}()
	b := bufio.NewScanner(in)
	b.Buffer(make([]byte, 64<<10), 1<<20)
	for b.Scan() {
		q := Request{}
		if json.Unmarshal(b.Bytes(), &q) != nil {
			continue
		}
		if q.Op == "check" {
			go s.handle(q)
			continue
		}
		s.wait.Add(1)
		go func() { defer s.wait.Done(); s.handle(q) }()
	}
	s.gate.Lock()
	if s.cancel != nil {
		s.cancel()
	}
	s.gate.Unlock()
	s.wait.Wait()
}

const lockWithin = 20 * time.Second

func main() {
	if len(os.Args) == 2 && os.Args[1] == "version" {
		fmt.Println(Version)
		return
	}
	if len(os.Args) == 3 && os.Args[1] == "handover" {
		handover(os.Args[2])
		return
	}
	packages := ""
	if len(os.Args) > 1 {
		packages = os.Args[1]
	}
	c, err := system()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	c.Packages, c.Net = packages, newNetwork()
	release, err := only(c.file("launcher.lock"))
	for end := time.Now().Add(lockWithin); err != nil && time.Now().Before(end); release, err = only(c.file("launcher.lock")) {
		time.Sleep(200 * time.Millisecond)
	}
	if err != nil {
		b, _ := json.Marshal(map[string]any{"event": "state", "fatal": "Orsted Launcher is already open.", "state": nil})
		fmt.Println(string(b))
		os.Exit(3)
	}
	defer release()
	(&Server{core: c, out: os.Stdout}).serve(os.Stdin)
}
