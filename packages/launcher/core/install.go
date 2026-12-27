package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

type Host struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	Path    string `json:"path"`
}

type Process struct {
	PID  int
	Path string
}

type Receipt struct {
	Product       string            `json:"product"`
	Version       string            `json:"version"`
	BundleVersion string            `json:"bundleVersion"`
	InstalledAt   string            `json:"installedAt"`
	Components    map[string]string `json:"components"`
	Targets       map[string]string `json:"targets,omitempty"`
	Required      []string          `json:"required,omitempty"`
	Settings      int               `json:"settings,omitempty"`
}

type Move struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type Journal struct {
	Product string `json:"product"`
	Stage   string `json:"stage"`
	Moves   []Move `json:"moves"`
}

type Previous struct {
	Version string   `json:"version"`
	Placed  []string `json:"placed"`
	Taken   []string `json:"taken"`
}

type State struct {
	Pins        map[string]string `json:"pins"`
	Skipped     map[string]string `json:"skipped"`
	AutoCheck   bool              `json:"autoCheck"`
	Prereleases bool              `json:"prereleases"`
	KeepData    bool              `json:"keepData"`
	CheckedAt   int64             `json:"checkedAt"`
	NotBefore   int64             `json:"notBefore"`
	ETag        string            `json:"etag"`
	Seen        map[string]int64  `json:"seen,omitempty"`
	Retired     []string          `json:"retiredKeys,omitempty"`
}

type Core struct {
	Base       string
	Extensions string
	Packages   string
	Platform   string
	OSVersion  string
	Hosts      func() []Host
	Processes  func() []Process
	Free       func(string) (int64, error)
	Fault      func(string) error
	Net        *Network
	Place      func() (string, error)

	mu       sync.Mutex
	state    State
	local    *Manifest
	remote   *Manifest
	kept     map[string]Tool
	checkErr string
	hosts    []Host
	banner   string
	logGate  sync.Mutex
}

type Tick func(fraction float64, text string)

var patience = 6 * time.Second

func (c *Core) root() string { return filepath.Join(c.Base, "Orsted") }
func (c *Core) file(parts ...string) string {
	return filepath.Join(append([]string{c.root()}, parts...)...)
}
func (c *Core) journalFile() string          { return c.file("journal.json") }
func (c *Core) logFile() string              { return c.file("launcher.log") }
func (c *Core) receiptFile(id string) string { return c.file("receipts", id+".json") }
func (c *Core) system() string               { return strings.SplitN(c.Platform, "-", 2)[0] }
func (c *Core) support(t *Tool) string {
	return filepath.Join(c.Base, filepath.FromSlash(t.Support[c.system()]))
}
func (c *Core) extension(t *Tool) string { return filepath.Join(c.Extensions, t.ExtensionID) }

func (c *Core) place(t *Tool, target string) string {
	if target == "extension" {
		return c.extension(t)
	}
	return filepath.Join(c.support(t), filepath.FromSlash(strings.TrimPrefix(target, "support/")))
}

func (c *Core) log(format string, a ...any) {
	c.logGate.Lock()
	defer c.logGate.Unlock()
	os.MkdirAll(c.root(), 0o755)
	if s, err := os.Stat(c.logFile()); err == nil && s.Size() > 1_000_000 {
		os.Rename(c.logFile(), c.logFile()+".old")
	}
	if f, err := os.OpenFile(c.logFile(), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
		fmt.Fprintf(f, "%s %s\n", time.Now().UTC().Format(time.RFC3339), fmt.Sprintf(format, a...))
		f.Close()
	}
}

func exists(p string) bool { _, err := os.Lstat(p); return err == nil }

func swap(from, to string) error {
	var err error
	for _, wait := range []int{0, 30, 80, 200, 500, 1000, 1500} {
		time.Sleep(time.Duration(wait) * time.Millisecond)
		if err = os.Rename(from, to); err == nil || runtime.GOOS != "windows" || errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return err
}

func erase(p string) error {
	var err error
	for _, wait := range []int{0, 60, 250, 800} {
		time.Sleep(time.Duration(wait) * time.Millisecond)
		if err = os.RemoveAll(p); err == nil {
			return nil
		}
	}
	return err
}

func save(file string, v any) error {
	b, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	t := file + ".tmp"
	f, err := os.Create(t)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	if e := f.Sync(); err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return swap(t, file)
}

func load(file string, v any) error {
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func (c *Core) receipt(id string) *Receipt {
	r := &Receipt{}
	if load(c.receiptFile(id), r) != nil || r.Version == "" {
		return nil
	}
	return r
}

var bundleForm = regexp.MustCompile(`ExtensionBundleVersion="([^"]+)"`)

func (c *Core) bundleVersion(t *Tool) string {
	b, _ := os.ReadFile(filepath.Join(c.extension(t), "CSXS", "manifest.xml"))
	if m := bundleForm.FindSubmatch(b); m != nil {
		return string(m[1])
	}
	return ""
}

func inside(p, folder string) bool {
	r, err := filepath.Rel(folder, p)
	return err == nil && r != "." && r != ".." && !strings.HasPrefix(r, ".."+string(filepath.Separator)) && !filepath.IsAbs(r)
}

func (c *Core) allowed(p string) bool {
	p = filepath.Clean(p)
	if inside(p, c.root()) || inside(p, filepath.Join(c.Base, "Hosted Cursor")) {
		return true
	}
	r, err := filepath.Rel(c.Extensions, p)
	return err == nil && extensionForm.MatchString(strings.Split(filepath.ToSlash(r), "/")[0])
}

func (c *Core) move(j *Journal, from, to string) error {
	if !c.allowed(from) || !c.allowed(to) {
		return errors.New("a file is outside the Orsted folders")
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	j.Moves = append(j.Moves, Move{from, to})
	if err := save(c.journalFile(), j); err != nil {
		return err
	}
	return relocate(from, to)
}

func relocate(from, to string) error {
	err := swap(from, to)
	if err == nil || !crossDevice(err) {
		return err
	}
	part := to + ".part"
	erase(part)
	if err := copyTree(from, part); err != nil {
		erase(part)
		return err
	}
	if err := swap(part, to); err != nil {
		erase(part)
		return err
	}
	gone := from + ".gone"
	if err := swap(from, gone); err != nil {
		return err
	}
	erase(gone)
	return nil
}

func (c *Core) undo(j *Journal) bool {
	ok := true
	for i := len(j.Moves) - 1; i >= 0; i-- {
		m := j.Moves[i]
		if !c.allowed(m.From) || !c.allowed(m.To) {
			ok = false
			continue
		}
		erase(m.To + ".part")
		if !exists(m.To) {
			continue
		}
		if exists(m.From) {
			if erase(m.To) != nil {
				ok = false
			}
			continue
		}
		os.MkdirAll(filepath.Dir(m.From), 0o755)
		if err := relocate(m.To, m.From); err != nil {
			ok = false
			c.log("restore failed for %s: %v", m.To, err)
		}
	}
	if ok {
		os.Remove(c.journalFile())
		if inside(filepath.Clean(j.Stage), c.file("staging")) {
			erase(j.Stage)
		}
	}
	c.log("restore %s complete=%v", j.Product, ok)
	return ok
}

func (c *Core) recover() string {
	j := &Journal{}
	if load(c.journalFile(), j) == nil {
		name := j.Product
		if t := c.tool(j.Product); t != nil {
			name = t.Name
		}
		if c.undo(j) {
			return "The last change to " + name + " was interrupted. The previous version was restored."
		}
		return "The last change to " + name + " was interrupted and could not be fully undone. Quit Premiere Pro and open Orsted Launcher again, or install it again."
	}
	os.Remove(c.journalFile())
	erase(c.file("staging"))
	return ""
}

func (c *Core) hostRunning() bool {
	for _, p := range c.Processes() {
		if isPremiere(p.Path) {
			return true
		}
	}
	return false
}

func (c *Core) helpers(t *Tool) (l []int) {
	for _, p := range c.Processes() {
		for _, f := range []string{c.extension(t), c.support(t)} {
			if inside(real(p.Path), real(f)) {
				l = append(l, p.PID)
			}
		}
	}
	return
}

func (c *Core) idle(t *Tool) error {
	for end := time.Now().Add(patience); ; time.Sleep(250 * time.Millisecond) {
		if len(c.helpers(t)) == 0 {
			return nil
		}
		if time.Now().After(end) {
			return errors.New(t.Name + " is still working, for example finishing a download. Wait for it to finish, then try again. If it is stuck, use Repair in its menu.")
		}
	}
}

func (c *Core) stopProcesses(t *Tool) {
	for try := 0; try < 20; try++ {
		l := c.helpers(t)
		if len(l) == 0 {
			return
		}
		for _, pid := range l {
			if p, err := os.FindProcess(pid); err == nil && pid != os.Getpid() {
				p.Kill()
			}
		}
		time.Sleep(100 * time.Millisecond)
	}
}

func real(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return p
}

func (c *Core) manifest() *Manifest {
	m := merge(c.local, c.remote)
	if m == nil {
		m = &Manifest{}
	}
	out := *m
	ids := []string{}
	for id, k := range c.kept {
		if !slices.ContainsFunc(m.Tools, func(t Tool) bool { return t.ID == id || t.ExtensionID == k.ExtensionID }) {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	for _, id := range ids {
		out.Tools = append(slices.Clip(out.Tools), c.kept[id])
	}
	return &out
}

func (c *Core) tool(id string) *Tool {
	m := c.manifest()
	for i := range m.Tools {
		if m.Tools[i].ID == id {
			return &m.Tools[i]
		}
	}
	return nil
}

func (r *Release) fits(h Host) bool {
	return compare(h.Version, r.Premiere.Minimum) >= 0 && (r.Premiere.Below == "" || compare(h.Version, r.Premiere.Below) < 0)
}

func (c *Core) incompatible(t *Tool, r *Release, hosts []Host) string {
	p, ok := r.Packages[c.Platform]
	if !ok || t.Support[c.system()] == "" {
		return "Not available for this system"
	}
	if newer(r.MinimumLauncher) {
		return "Requires Orsted Launcher " + r.MinimumLauncher + " or later"
	}
	for _, d := range r.Dependencies {
		if have := c.receipt(d.ID); have == nil || compare(have.Version, d.Minimum) < 0 {
			name := d.ID
			if x := c.tool(d.ID); x != nil {
				name = x.Name
			}
			return "Requires " + name + " " + d.Minimum + " or later"
		}
	}
	if compare(c.OSVersion, p.MinimumOS) < 0 {
		if c.system() == "macos" {
			return "Requires macOS " + p.MinimumOS + " or later"
		}
		return "Requires a newer version of Windows"
	}
	if len(hosts) == 0 {
		return ""
	}
	for _, h := range hosts {
		if r.fits(h) {
			return ""
		}
	}
	return "Requires Premiere Pro " + r.Premiere.Minimum + " or later"
}

func (c *Core) obtain(ctx context.Context, k Component, tick func(int64)) (string, error) {
	try := []string{c.file("packages", k.SHA256)}
	if c.Packages != "" {
		try = append([]string{filepath.Join(c.Packages, k.File)}, try...)
	}
	for _, f := range try {
		if s, err := os.Stat(f); err == nil && s.Size() == k.Size {
			var seen int64
			got, err := digest(ctx, f, func(n int64) { seen += n; tick(n) })
			if err == nil && got == k.SHA256 {
				return f, nil
			}
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			tick(-seen)
			c.log("checksum mismatch %s", f)
			if inside(f, c.root()) {
				os.Remove(f)
			}
		}
	}
	if k.URL == "" {
		return "", errors.New("A package file is missing or damaged (" + k.File + "). Download Orsted Launcher again.")
	}
	to := c.file("packages", k.SHA256)
	if s, err := os.Stat(to + ".part"); err == nil {
		tick(s.Size())
	}
	if err := c.Net.download(ctx, k.URL, to, k.Size, k.SHA256, tick); err != nil {
		return "", err
	}
	return to, nil
}

func (c *Core) here(k Component) bool {
	if c.Packages != "" && exists(filepath.Join(c.Packages, k.File)) {
		return true
	}
	return exists(c.file("packages", k.SHA256))
}

func (c *Core) needed(t *Tool, p Package, again bool) (l []Component) {
	r := c.receipt(t.ID)
	for _, k := range p.Components {
		same := r != nil && r.Components[k.ID] == k.SHA256 && (r.Targets == nil || r.Targets[k.ID] == k.Target) && exists(c.place(t, k.Target))
		if again || !same {
			l = append(l, k)
		}
	}
	return
}

func (c *Core) fault(s string) error {
	if c.Fault != nil {
		return c.Fault(s)
	}
	return nil
}

func quit(name string) error {
	return errors.New("Quit Premiere Pro, then try again. " + name + " is in use.")
}

func size(n int64) string {
	if n >= 1<<30 {
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	}
	return fmt.Sprintf("%d MB", (n+(1<<20)-1)>>20)
}

func (c *Core) install(ctx context.Context, t *Tool, r *Release, again bool, tick Tick) error {
	p := r.Packages[c.Platform]
	if why := c.incompatible(t, r, c.Hosts()); why != "" {
		return errors.New(why + ".")
	}
	if m := c.interrupted(); m != "" {
		c.log("%s", m)
	}
	if exists(c.journalFile()) {
		return errors.New("An earlier change is still incomplete. Quit Premiere Pro and open Orsted Launcher again.")
	}
	if r.Withdrawn != "" && !again {
		return errors.New("This version was withdrawn. " + r.Withdrawn)
	}
	replacing := exists(c.extension(t))
	if replacing && c.hostRunning() {
		return quit(t.Name)
	}
	if replacing && !again {
		if err := c.idle(t); err != nil {
			return err
		}
	}
	old := c.receipt(t.ID)
	c.log("install %s %s over %q", t.ID, r.Version, c.bundleVersion(t))
	stage := c.file("staging", fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano()))
	for _, d := range []string{stage, c.Extensions, c.support(t), c.file("receipts")} {
		err := os.MkdirAll(d, 0o755)
		if err == nil {
			var f *os.File
			if f, err = os.CreateTemp(d, ".orsted-*"); err == nil {
				f.Close()
				os.Remove(f.Name())
			}
		}
		if err != nil {
			erase(stage)
			return errors.New("No permission to write in “" + filepath.Base(d) + "”. Check its permissions and try again.")
		}
	}
	keep := false
	defer func() {
		if !keep {
			erase(stage)
		}
	}()

	todo := c.needed(t, p, again)
	var total, room int64 = 0, 200 << 20
	for _, k := range todo {
		total += k.Size
		room += k.InstalledSize
		if !c.here(k) {
			room += k.Size
		}
	}
	if free, err := c.Free(c.root()); err == nil && free < room {
		return errors.New("Not enough disk space. Free at least " + size(room) + ".")
	}
	var seen int64
	files := map[string]string{}
	for _, k := range todo {
		text := "Downloading"
		if c.here(k) {
			text = "Checking files"
		}
		f, err := c.obtain(ctx, k, func(n int64) {
			seen += n
			tick(0.02+0.5*float64(seen)/float64(max(1, total)), text)
		})
		if err != nil {
			if ctx.Err() != nil {
				return errors.New("Canceled. Nothing was changed.")
			}
			c.log("package %s: %v", k.File, err)
			return err
		}
		files[k.ID] = f
	}
	if err := c.fault("verified"); err != nil {
		return err
	}
	fresh, past := filepath.Join(stage, "new"), filepath.Join(stage, "old")
	seen = 0
	for _, k := range todo {
		to := filepath.Join(fresh, filepath.FromSlash(k.Target))
		var err error
		if k.Kind == "file" {
			err = copyFile(files[k.ID], to)
		} else if err = os.MkdirAll(to, 0o755); err == nil {
			err = unpack(files[k.ID], to, k.InstalledSize, func(n int64) {
				seen += n
				tick(0.52+0.28*float64(seen)/float64(max(1, total)), "Unpacking")
			})
		}
		if err != nil {
			c.log("unpack %s: %v", k.File, err)
			return errors.New("Could not unpack " + k.File + ". Check your disk space and try again.")
		}
		if err := c.fault("unpacked " + k.ID); err != nil {
			return err
		}
		if ctx.Err() != nil {
			return errors.New("Canceled. Nothing was changed.")
		}
	}
	if replacing && c.hostRunning() {
		return quit(t.Name)
	}
	tick(0.81, "Installing")
	if err := c.backupSettings(t, old); err != nil {
		c.log("settings backup: %v", err)
		return errors.New("Your settings could not be backed up. Nothing was changed.")
	}
	c.stopProcesses(t)

	n := &Receipt{Product: t.ID, Version: r.Version, BundleVersion: r.BundleVersion, InstalledAt: time.Now().UTC().Format(time.RFC3339), Components: map[string]string{}, Targets: map[string]string{}, Required: p.Required, Settings: r.Settings}
	now := map[string]bool{}
	for _, k := range p.Components {
		n.Components[k.ID], n.Targets[k.ID] = k.SHA256, k.Target
		now[k.Target] = true
	}
	leaving := append([]string{}, p.Obsolete...)
	if old != nil {
		for _, target := range old.Targets {
			if !now[target] && validTarget(target, true) {
				leaving = append(leaving, target)
			}
		}
	}
	j := &Journal{Product: t.ID, Stage: stage, Moves: []Move{}}
	back := Previous{}
	if old != nil {
		back.Version = old.Version
	}
	err := func() error {
		for _, k := range todo {
			if ctx.Err() != nil {
				return errCanceled
			}
			to := c.place(t, k.Target)
			if exists(to) {
				if err := c.move(j, to, filepath.Join(past, filepath.FromSlash(k.Target))); err != nil {
					return inUse(err)
				}
				back.Taken = append(back.Taken, k.Target)
			}
			if err := c.fault("swap " + k.ID); err != nil {
				return err
			}
			if err := c.move(j, filepath.Join(fresh, filepath.FromSlash(k.Target)), to); err != nil {
				return inUse(err)
			}
			back.Placed = append(back.Placed, k.Target)
		}
		for _, o := range leaving {
			if at := c.place(t, o); exists(at) {
				if err := c.move(j, at, filepath.Join(past, filepath.FromSlash(o))); err != nil {
					return inUse(err)
				}
				back.Taken = append(back.Taken, o)
			}
		}
		if err := c.restoreSettings(t, old, r.Settings, j, past); err != nil {
			return err
		}
		return c.finish(ctx, t, n, j, stage, tick, p.SelfTest)
	}()
	if err != nil {
		c.log("install failed: %v", err)
		if ctx.Err() != nil {
			c.stopProcesses(t)
		}
		if c.undo(j) {
			if replacing {
				return errors.New(err.Error() + " The previous version was restored.")
			}
			c.tidy(t)
			return errors.New(err.Error() + " Nothing was installed.")
		}
		keep = true
		return errors.New(err.Error() + " The previous version could not be fully restored. Quit Premiere Pro and open Orsted Launcher again to retry.")
	}
	c.commit(t, back, past)
	c.remember(t, r)
	c.prune()
	c.log("installed %s %s", t.ID, r.Version)
	tick(1, "Done")
	return nil
}

func (c *Core) keptFile(id string) string { return c.file("receipts", id+".tool.json") }

func (c *Core) remember(t *Tool, r *Release) {
	x := *t
	x.Releases = []Release{*r}
	if err := save(c.keptFile(t.ID), Manifest{Schema: Schema, Launcher: []LauncherRelease{}, Tools: []Tool{x}}); err != nil {
		c.log("tool details: %v", err)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.kept[t.ID] = x
}

func (c *Core) forget(id string) {
	os.Remove(c.keptFile(id))
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.kept, id)
}

func (c *Core) recall() {
	c.kept = map[string]Tool{}
	l, _ := filepath.Glob(c.file("receipts", "*.tool.json"))
	for _, f := range l {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		if m, err := parseManifest(b, c.Net.Allowed); err == nil && len(m.Tools) == 1 && c.receipt(m.Tools[0].ID) != nil {
			c.kept[m.Tools[0].ID] = m.Tools[0]
		}
	}
}

var errCanceled = errors.New("Canceled.")

func inUse(err error) error {
	if errors.Is(err, os.ErrPermission) || locked(err) {
		return errors.New("Some files are in use or protected. Close Premiere Pro, wait a moment and try again.")
	}
	return err
}

func (c *Core) finish(ctx context.Context, t *Tool, n *Receipt, j *Journal, stage string, tick Tick, test *SelfTest) error {
	if c.bundleVersion(t) != n.BundleVersion {
		return errors.New("The installed extension could not be read back.")
	}
	for _, f := range n.Required {
		if !exists(c.place(t, f)) {
			return errors.New("Some files are missing after installation.")
		}
	}
	if test != nil {
		tick(0.84, "Testing on this computer")
		if err := c.selfTest(ctx, t, test); err != nil && ctx.Err() == nil {
			c.log("self-test: %v", err)
			return errors.New(t.Name + " did not pass its test on this computer.")
		}
	}
	if ctx.Err() != nil {
		return errCanceled
	}
	if err := c.fault("tested"); err != nil {
		return err
	}
	fresh := filepath.Join(stage, "receipt.json")
	if err := save(fresh, n); err != nil {
		return err
	}
	if exists(c.receiptFile(t.ID)) {
		if err := c.move(j, c.receiptFile(t.ID), filepath.Join(stage, "old", "receipt.json")); err != nil {
			return err
		}
	}
	if err := c.move(j, fresh, c.receiptFile(t.ID)); err != nil {
		return err
	}
	return c.fault("commit")
}

func (c *Core) commit(t *Tool, back Previous, past string) {
	os.Remove(c.journalFile())
	keep := c.file("previous", t.ID)
	if back.Version == "" || len(back.Taken) == 0 || !exists(filepath.Join(past, "receipt.json")) {
		erase(past)
		return
	}
	erase(keep)
	if save(filepath.Join(past, "previous.json"), back) == nil {
		os.MkdirAll(filepath.Dir(keep), 0o755)
		if err := swap(past, keep); err != nil {
			c.log("keep previous: %v", err)
		}
	}
}

func (c *Core) selfTest(parent context.Context, t *Tool, s *SelfTest) error {
	ctx, cancel := context.WithTimeout(parent, time.Duration(s.Seconds)*time.Second)
	defer cancel()
	out, err := c.runTest(ctx, t, s)
	c.log("self-test %s: %s", t.ID, out)
	if ctx.Err() != nil {
		return errors.New("the test took too long")
	}
	return err
}

func (c *Core) runTest(ctx context.Context, t *Tool, s *SelfTest, more ...string) (string, error) {
	exe := filepath.Join(c.place(t, s.Runtime), "bin", "python")
	if l, _ := filepath.Glob(filepath.Join(c.place(t, s.Runtime), "bin", "python3*")); !exists(exe) && len(l) > 0 {
		exe = l[0]
	}
	if c.system() == "windows" {
		exe = filepath.Join(c.place(t, s.Runtime), "python.exe")
	}
	x := exec.CommandContext(ctx, exe, append([]string{"-m", s.Module}, more...)...)
	x.Dir = c.support(t)
	x.WaitDelay = 3 * time.Second
	hidden(x)
	var paths []string
	for _, p := range s.Path {
		paths = append(paths, c.place(t, p))
	}
	for _, e := range os.Environ() {
		if k := strings.ToUpper(strings.SplitN(e, "=", 2)[0]); !strings.HasPrefix(k, "PYTHON") && !strings.HasPrefix(k, "DYLD_") {
			x.Env = append(x.Env, e)
		}
	}
	x.Env = append(x.Env, "PYTHONPATH="+strings.Join(paths, string(os.PathListSeparator)), "HC_HOME="+c.support(t), "ORSTED_TOOLS="+c.place(t, "support/tools"), "PYTORCH_ENABLE_MPS_FALLBACK=1", "PYTHONDONTWRITEBYTECODE=1", "PYTHONUTF8=1", "PYTHONUNBUFFERED=1")
	out, err := x.CombinedOutput()
	if len(out) > 6000 {
		out = out[len(out)-6000:]
	}
	return strings.TrimSpace(string(out)), err
}

func (c *Core) previous(id string) *Previous {
	p := &Previous{}
	d := c.file("previous", id)
	r := &Receipt{}
	if load(filepath.Join(d, "previous.json"), p) != nil || load(filepath.Join(d, "receipt.json"), r) != nil || r.Version != p.Version || c.receipt(id) == nil {
		return nil
	}
	for _, x := range append(append([]string{}, p.Placed...), p.Taken...) {
		if !validTarget(x, true) {
			return nil
		}
	}
	for _, x := range p.Taken {
		if !exists(filepath.Join(d, filepath.FromSlash(x))) {
			return nil
		}
	}
	return p
}

func (c *Core) rollback(t *Tool, tick Tick) error {
	if m := c.interrupted(); m != "" {
		c.log("%s", m)
	}
	p := c.previous(t.ID)
	if p == nil {
		return errors.New("There is no previous version to restore.")
	}
	if c.hostRunning() {
		return quit(t.Name)
	}
	if err := c.idle(t); err != nil {
		return err
	}
	from := c.file("previous", t.ID)
	n, old := &Receipt{}, c.receipt(t.ID)
	if err := load(filepath.Join(from, "receipt.json"), n); err != nil {
		return errors.New("There is no previous version to restore.")
	}
	c.log("restore %s %s over %s", t.ID, n.Version, old.Version)
	tick(0.2, "Restoring")
	if err := c.backupSettings(t, old); err != nil {
		return errors.New("Your settings could not be backed up. Nothing was changed.")
	}
	c.stopProcesses(t)
	stage := c.file("staging", fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano()))
	past := filepath.Join(stage, "old")
	j := &Journal{Product: t.ID, Stage: stage, Moves: []Move{}}
	back := Previous{Version: old.Version, Placed: p.Taken}
	err := func() error {
		for _, x := range p.Placed {
			if at := c.place(t, x); exists(at) {
				if err := c.move(j, at, filepath.Join(past, filepath.FromSlash(x))); err != nil {
					return inUse(err)
				}
				back.Taken = append(back.Taken, x)
			}
		}
		if err := c.fault("rollback"); err != nil {
			return err
		}
		for _, x := range p.Taken {
			if err := c.move(j, filepath.Join(from, filepath.FromSlash(x)), c.place(t, x)); err != nil {
				return inUse(err)
			}
		}
		if err := c.restoreSettings(t, old, n.Settings, j, past); err != nil {
			return err
		}
		return c.finish(context.Background(), t, n, j, stage, tick, nil)
	}()
	if err != nil {
		c.log("rollback failed: %v", err)
		if c.undo(j) {
			return errors.New(err.Error() + " Nothing was changed.")
		}
		return errors.New(err.Error() + " Quit Premiere Pro and open Orsted Launcher again to retry.")
	}
	c.commit(t, back, past)
	erase(stage)
	c.log("restored %s %s", t.ID, n.Version)
	tick(1, "Done")
	return nil
}

func (c *Core) uninstall(t *Tool, keepData bool, tick Tick) error {
	if m := c.interrupted(); m != "" {
		c.log("%s", m)
	}
	if c.hostRunning() {
		return quit(t.Name)
	}
	if err := c.idle(t); err != nil {
		return err
	}
	c.log("uninstall %s keepData=%v", t.ID, keepData)
	tick(0.2, "Removing")
	c.stopProcesses(t)
	stage := c.file("staging", fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano()))
	past := filepath.Join(stage, "old")
	targets := map[string]bool{"extension": true}
	if r := c.receipt(t.ID); r != nil {
		for _, x := range r.Targets {
			targets[x] = validTarget(x, true)
		}
	}
	for _, r := range t.Releases {
		for _, k := range r.Packages[c.Platform].Components {
			targets[k.Target] = true
		}
		for _, o := range r.Packages[c.Platform].Obsolete {
			targets[o] = true
		}
	}
	for _, x := range t.Disposable {
		targets[x] = true
	}
	if !keepData {
		for _, x := range t.UserData {
			targets[x] = true
		}
	}
	j := &Journal{Product: t.ID, Stage: stage, Moves: []Move{}}
	err := func() error {
		for x, ok := range targets {
			if at := c.place(t, x); ok && exists(at) {
				if err := c.move(j, at, filepath.Join(past, filepath.FromSlash(x))); err != nil {
					return inUse(err)
				}
			}
		}
		if err := c.fault("uninstall"); err != nil {
			return err
		}
		if exists(c.receiptFile(t.ID)) {
			return c.move(j, c.receiptFile(t.ID), filepath.Join(past, "receipt.json"))
		}
		return nil
	}()
	if err != nil {
		c.log("uninstall failed: %v", err)
		if c.undo(j) {
			return errors.New(err.Error() + " Nothing was removed.")
		}
		return errors.New(err.Error() + " Some files could not be restored.")
	}
	os.Remove(c.journalFile())
	tick(0.7, "Removing")
	erase(stage)
	erase(c.file("previous", t.ID))
	c.forget(t.ID)
	if !keepData {
		erase(c.file("backups", t.ID))
	}
	c.tidy(t)
	c.prune()
	c.log("uninstalled %s", t.ID)
	tick(1, "Done")
	return nil
}

func (c *Core) tidy(t *Tool) {
	var clean func(string) bool
	clean = func(d string) bool {
		l, err := os.ReadDir(d)
		if err != nil {
			return false
		}
		empty := true
		for _, e := range l {
			if e.Name() == ".DS_Store" {
				continue
			}
			if !e.IsDir() || !clean(filepath.Join(d, e.Name())) {
				empty = false
			}
		}
		return empty && os.RemoveAll(d) == nil
	}
	if s := c.support(t); inside(s, c.Base) && exists(s) {
		clean(s)
	}
}

func (c *Core) interrupted() string {
	if exists(c.journalFile()) {
		return c.recover()
	}
	return ""
}

func (c *Core) backupSettings(t *Tool, r *Receipt) error {
	if r == nil {
		return nil
	}
	folder := c.file("backups", t.ID, fmt.Sprintf("%s_%d_%s", time.Now().UTC().Format("20060102T150405.000"), r.Settings, r.Version))
	for _, x := range t.UserData {
		at := c.place(t, x)
		s, err := os.Stat(at)
		if err != nil || s.IsDir() {
			continue
		}
		if err := copyFile(at, filepath.Join(folder, filepath.FromSlash(x))); err != nil {
			return err
		}
	}
	l, _ := os.ReadDir(c.file("backups", t.ID))
	for i := 0; i < len(l)-8; i++ {
		erase(c.file("backups", t.ID, l[i].Name()))
	}
	return nil
}

func (c *Core) restoreSettings(t *Tool, old *Receipt, schema int, j *Journal, past string) error {
	if old == nil || old.Settings <= schema {
		return nil
	}
	l, _ := os.ReadDir(c.file("backups", t.ID))
	pick := ""
	for i := len(l) - 1; i >= 0 && pick == ""; i-- {
		var n int
		if p := strings.SplitN(l[i].Name(), "_", 3); len(p) == 3 {
			if _, err := fmt.Sscanf(p[1], "%d", &n); err == nil && n <= schema {
				pick = l[i].Name()
			}
		}
	}
	for _, x := range t.UserData {
		at := c.place(t, x)
		if s, err := os.Stat(at); err != nil || s.IsDir() {
			continue
		}
		if err := c.move(j, at, filepath.Join(past, "settings", filepath.FromSlash(x))); err != nil {
			return inUse(err)
		}
	}
	if pick == "" {
		c.log("no settings backup for schema %d, defaults will be used", schema)
		return nil
	}
	for _, x := range t.UserData {
		from := c.file("backups", t.ID, pick, filepath.FromSlash(x))
		if !exists(from) {
			continue
		}
		copied := filepath.Join(filepath.Dir(past), "settings", filepath.FromSlash(x))
		if err := copyFile(from, copied); err != nil {
			return err
		}
		if err := c.move(j, copied, c.place(t, x)); err != nil {
			return err
		}
	}
	return nil
}

func (c *Core) prune() {
	keep := map[string]bool{}
	c.mu.Lock()
	m := c.manifest()
	c.mu.Unlock()
	for _, t := range m.Tools {
		if r := c.receipt(t.ID); r != nil {
			for _, s := range r.Components {
				keep[s] = true
			}
		}
	}
	l, _ := os.ReadDir(c.file("packages"))
	for _, e := range l {
		if !keep[strings.TrimSuffix(e.Name(), ".part")] {
			os.Remove(c.file("packages", e.Name()))
		}
	}
}

func folderSize(d string) (n int64) {
	filepath.WalkDir(d, func(_ string, e os.DirEntry, err error) error {
		if err == nil && e.Type().IsRegular() {
			if i, err := e.Info(); err == nil {
				n += i.Size()
			}
		}
		return nil
	})
	return
}

func (c *Core) clearCache() int64 {
	n := folderSize(c.file("packages")) + folderSize(c.file("previous"))
	erase(c.file("packages"))
	erase(c.file("previous"))
	c.log("cache cleared, %d bytes", n)
	return n
}
