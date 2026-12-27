package main

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

const checkLimit = 100 * time.Second

func (c *Core) detailFile() string { return c.file("diagnostics.on") }

func (c *Core) detail(on bool) error {
	if !on {
		return erase(c.detailFile())
	}
	os.MkdirAll(c.root(), 0o755)
	return os.WriteFile(c.detailFile(), []byte("on\n"), 0o644)
}

func (c *Core) logs(t *Tool) []string {
	found, _ := filepath.Glob(filepath.Join(c.support(t), "logs", "*.log*"))
	if f := c.place(t, "support/crash.log"); exists(f) {
		found = append(found, f)
	}
	sort.Strings(found)
	return found
}

type check struct {
	name string
	run  func(context.Context) string
}

func (c *Core) checks() []check {
	out := []check{}
	for _, v := range c.view().Tools {
		t, r := c.tool(v.ID), c.receipt(v.ID)
		if r == nil {
			continue
		}
		name := t.Name + " " + r.Version
		missing := []string{}
		for _, f := range r.Required {
			if !exists(c.place(t, f)) {
				missing = append(missing, f)
			}
		}
		if !exists(filepath.Join(c.extension(t), "CSXS", "manifest.xml")) {
			missing = append(missing, "extension")
		}
		if len(missing) > 0 {
			text := "missing files: " + strings.Join(missing, ", ")
			out = append(out, check{name, func(context.Context) string { return text }})
			continue
		}
		var test *SelfTest
		for i := range t.Releases {
			if p, ok := t.Releases[i].Packages[c.Platform]; ok && (test == nil || t.Releases[i].Version == r.Version) {
				test = p.SelfTest
			}
		}
		if test == nil {
			out = append(out, check{name, func(context.Context) string { return "files are complete" }})
			continue
		}
		out = append(out, check{name, func(ctx context.Context) string {
			begun := time.Now()
			text, err := c.runTest(ctx, t, test, "--quick")
			state := "passed"
			if ctx.Err() != nil {
				state = "did not finish"
			} else if err != nil {
				state = "failed, " + err.Error()
			}
			return fmt.Sprintf("%s in %.1f s\n%s", state, time.Since(begun).Seconds(), text)
		}})
	}
	return out
}

func (c *Core) bundle(to string, test bool) (err error) {
	c.mu.Lock()
	text := c.report()
	list := []check{}
	if test {
		list = c.checks()
	}
	files := map[string]string{"launcher.log": c.logFile(), "launcher.old.log": c.logFile() + ".old"}
	for _, t := range c.manifest().Tools {
		for _, f := range c.logs(c.tool(t.ID)) {
			files[t.ID+"/"+strings.TrimSuffix(filepath.Base(f), ".old")+map[bool]string{true: ".previous.txt", false: ".txt"}[strings.HasSuffix(f, ".old")]] = f
		}
	}
	c.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), checkLimit)
	defer cancel()
	answers := make([]string, len(list))
	var wait sync.WaitGroup
	for i, k := range list {
		wait.Add(1)
		go func() { defer wait.Done(); answers[i] = k.name + ": " + k.run(ctx) }()
	}
	wait.Wait()
	if !test {
		answers = append(answers, "not checked, because a change was in progress")
	} else if len(answers) == 0 {
		answers = append(answers, "no tools are installed")
	}

	part := to + ".part"
	f, err := os.Create(part)
	if err != nil {
		return errors.New("The report could not be saved there.")
	}
	z := zip.NewWriter(f)
	add := func(name, body string) {
		if err != nil {
			return
		}
		body = strings.ReplaceAll(body, "\r\n", "\n")
		if runtime.GOOS == "windows" {
			body = strings.ReplaceAll(body, "\n", "\r\n")
		}
		w, e := z.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: time.Now()})
		if e == nil {
			_, e = w.Write([]byte(body))
		}
		err = e
	}
	add("report.txt", text)
	add("checks.txt", redact(strings.Join(answers, "\n\n")))
	names := []string{}
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		if exists(files[n]) {
			add(n, redact(tail(files[n], 20000)))
		}
	}
	if e := z.Close(); err == nil {
		err = e
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err == nil {
		os.Remove(to)
		err = os.Rename(part, to)
	}
	if err != nil {
		os.Remove(part)
		c.log("diagnostics: %v", err)
		return errors.New("The report could not be saved there.")
	}
	c.log("diagnostics exported, %d logs", len(names))
	return nil
}
