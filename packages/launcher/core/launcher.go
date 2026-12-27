package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

type Handover struct {
	From    string `json:"from"`
	To      string `json:"to"`
	App     string `json:"app"`
	Fresh   string `json:"fresh"`
	Backup  string `json:"backup"`
	Wait    []int  `json:"wait"`
	State   string `json:"state"`
	Message string `json:"message,omitempty"`
}

const (
	leaveWithin = 90 * time.Second
	startWithin = 90 * time.Second
)

func (c *Core) nook(parts ...string) string {
	return c.file(append([]string{"launcher.noindex"}, parts...)...)
}

func (c *Core) installed() (string, error) {
	if c.Place != nil {
		return c.Place()
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	app, err := launcherAt(real(exe))
	if err != nil {
		return "", err
	}
	f, err := os.CreateTemp(filepath.Dir(app), ".orsted-*")
	if err != nil {
		return "", errors.New("Orsted Launcher cannot write in its own folder. Download the new version and replace it yourself.")
	}
	f.Close()
	os.Remove(f.Name())
	return app, nil
}

func (c *Core) alive() {
	if exists(c.nook()) {
		save(c.nook("alive.json"), map[string]any{"version": Version, "pid": os.Getpid()})
	}
}

func (c *Core) handed() string {
	h := &Handover{}
	if load(c.nook("handover.json"), h) != nil {
		return ""
	}
	switch {
	case h.State == "replacing" && h.To == Version:
		return "Orsted Launcher was updated to version " + Version + "."
	case h.State == "done":
		erase(c.nook())
		return ""
	case h.State == "ready" && h.From == Version:
		erase(c.nook())
		return ""
	}
	c.log("launcher update to %s: %s %s", h.To, h.State, h.Message)
	os.Remove(c.nook("handover.json"))
	go erase(c.nook())
	if h.From != Version {
		return ""
	}
	if h.Message == "" {
		h.Message = "It was interrupted."
	}
	return "Orsted Launcher could not be updated to version " + h.To + ". Version " + Version + " was kept. " + h.Message
}

func (c *Core) updateLauncher(ctx context.Context, window int, tick Tick) error {
	c.mu.Lock()
	r, p := c.launcherOffer()
	c.mu.Unlock()
	if r == nil {
		return errors.New("Orsted Launcher is up to date.")
	}
	app, err := c.installed()
	if err != nil {
		return err
	}
	if free, err := c.Free(c.root()); err == nil && free < 5*p.Size+200<<20 {
		return errors.New("Not enough disk space. Free at least " + size(5*p.Size+200<<20) + ".")
	}
	file := c.nook(p.File)
	for _, d := range []string{"fresh", "backup", "image", "handover.json", "alive.json"} {
		erase(c.nook(d))
	}
	if err := os.MkdirAll(c.nook(), 0o755); err != nil {
		return errors.New("No permission to write in the Orsted folder. Nothing was changed.")
	}
	c.log("launcher update %s to %s", Version, r.Version)
	if got, err := digest(ctx, file, nil); err != nil || got != p.SHA256 {
		os.Remove(file)
		var seen int64
		if err := c.Net.download(ctx, p.URL, file, p.Size, p.SHA256, func(n int64) {
			seen += n
			tick(0.02+0.88*float64(seen)/float64(p.Size), "Downloading")
		}); err != nil {
			if ctx.Err() != nil {
				return errors.New("Canceled. Nothing was changed.")
			}
			c.log("launcher package: %v", err)
			return err
		}
	}
	tick(0.92, "Checking files")
	h := &Handover{From: Version, To: r.Version, App: app, Backup: c.nook("backup"), Wait: []int{window, os.Getpid()}, State: "ready"}
	if h.Fresh, err = c.unwrap(file, r.Version); err != nil {
		c.log("launcher package: %v", err)
		return errors.New("The new Orsted Launcher did not pass its check. Nothing was changed.")
	}
	if err := c.fault("launcher"); err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	helper := c.nook("helper" + filepath.Ext(exe))
	if err := copyFile(exe, helper); err != nil {
		return errors.New("The update could not be prepared. Nothing was changed.")
	}
	plan := c.nook("handover.json")
	if err := save(plan, h); err != nil {
		return errors.New("The update could not be prepared. Nothing was changed.")
	}
	x := exec.Command(helper, "handover", plan)
	x.Dir = c.root()
	apart(x)
	if err := x.Start(); err != nil {
		c.log("launcher helper: %v", err)
		os.Remove(plan)
		return errors.New("The update could not be started. Nothing was changed.")
	}
	x.Process.Release()
	tick(1, "Restarting")
	return nil
}

func handover(plan string) {
	h := &Handover{}
	if load(plan, h) != nil || h.State != "ready" {
		return
	}
	nook := filepath.Dir(plan)
	set := func(state, message string) {
		h.State, h.Message = state, message
		save(plan, h)
	}
	for end := time.Now().Add(leaveWithin); ; time.Sleep(100 * time.Millisecond) {
		left := 0
		for _, pid := range h.Wait {
			if running(pid) {
				left++
			}
		}
		if left == 0 {
			break
		}
		if time.Now().After(end) {
			set("failed", "It did not close in time.")
			return
		}
	}
	set("replacing", "")
	undo := func(state, message string) {
		if err := putBack(h); err != nil {
			message += fmt.Sprintf(" Download it again if it does not open. (%v)", err)
		}
		set(state, message)
		begin(h.App)
	}
	if err := replace(h); err != nil {
		undo("failed", "The files could not be replaced: "+err.Error()+".")
		return
	}
	mark := filepath.Join(nook, "alive.json")
	os.Remove(mark)
	if err := begin(h.App); err == nil {
		for end := time.Now().Add(startWithin); time.Now().Before(end); time.Sleep(200 * time.Millisecond) {
			var a struct {
				Version string `json:"version"`
			}
			if load(mark, &a) == nil && a.Version == h.To {
				set("done", "")
				erase(h.Fresh)
				erase(h.Backup)
				return
			}
		}
	}
	halt(h.App)
	undo("restored", "The new version did not open.")
}
