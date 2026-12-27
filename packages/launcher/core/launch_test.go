package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestBusyGitHub(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
	d := make([]byte, 24<<20)
	rand.Read(d)
	sum := sha256.Sum256(d)
	sha, address := hex.EncodeToString(sum[:]), b.server.URL+"/big.bin"
	cuts := 0
	b.files["big.bin"] = d
	b.hook = func(w http.ResponseWriter, q *http.Request) bool {
		from := 0
		fmt.Sscanf(q.Header.Get("Range"), "bytes=%d-", &from)
		if from+2<<20 >= len(d) {
			return false
		}
		cuts++
		w.Header().Set("Content-Length", fmt.Sprint(len(d)-from))
		if from > 0 {
			w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", from, len(d)-1, len(d)))
			w.WriteHeader(206)
		}
		w.Write(d[from : from+2<<20])
		w.(http.Flusher).Flush()
		time.Sleep(20 * time.Millisecond)
		panic(http.ErrAbortHandler)
	}
	err := c.Net.download(context.Background(), address, filepath.Join(b.home, "big"), int64(len(d)), sha, nil)
	want(t, "a connection that keeps falling still finishes a big file", err == nil && cuts > 6, err, cuts)

	n := 0
	b.hook = func(w http.ResponseWriter, _ *http.Request) bool {
		if n++; n > 2 {
			return false
		}
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(429)
		return true
	}
	start := time.Now()
	err = c.Net.download(context.Background(), address, filepath.Join(b.home, "later"), int64(len(d)), sha, nil)
	want(t, "waits as long as GitHub asks, then downloads", err == nil && n == 3 && time.Since(start) >= 2*time.Second, err, n, time.Since(start))

	n = 0
	b.hook = func(w http.ResponseWriter, _ *http.Request) bool { n++; w.WriteHeader(503); return true }
	err = c.Net.download(context.Background(), address, filepath.Join(b.home, "never"), int64(len(d)), sha, nil)
	want(t, "stops after a few tries and says why", err != nil && strings.Contains(err.Error(), "busy") && n == 6, err, n)

	b.hook = func(w http.ResponseWriter, _ *http.Request) bool {
		w.Header().Set("Retry-After", "30")
		w.WriteHeader(429)
		return true
	}
	ctx, stop := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer stop()
	start = time.Now()
	c.Net.download(ctx, address, filepath.Join(b.home, "canceled"), int64(len(d)), sha, nil)
	want(t, "Cancel does not wait for GitHub", time.Since(start) < 2*time.Second, time.Since(start))
}

const crowd = 100

func TestLaunchDay(t *testing.T) {
	b := newBox(t)
	c := b.online(definition("tool", "Tool", b.release("1.0.0", "a", 1)))
	want(t, "installs", b.do(c, "install", "tool", "") == nil)
	const people = 300
	b.hits = nil
	var all sync.WaitGroup
	list := make([]*Core, people)
	for i := range list {
		list[i] = &Core{Base: filepath.Join(b.home, "people", fmt.Sprint(i)), Extensions: filepath.Join(b.home, "extensions", fmt.Sprint(i)), Platform: c.Platform, OSVersion: c.OSVersion, Net: c.Net, Processes: c.Processes, Hosts: c.Hosts}
	}
	door := make(chan bool, crowd)
	everyone := func(f func(*Core)) {
		for _, p := range list {
			all.Add(1)
			go func() {
				defer all.Done()
				door <- true
				defer func() { <-door }()
				f(p)
			}()
		}
		all.Wait()
	}
	refused := func() string {
		n, last := 0, ""
		for _, p := range list {
			if p.checkErr != "" {
				n, last = n+1, p.checkErr
			}
		}
		return fmt.Sprint(n, " without an answer: ", last)
	}
	everyone(func(p *Core) {
		p.open()
		for range 20 {
			p.check(false)
		}
	})
	good := 0
	for _, p := range list {
		if len(p.manifest().Tools) == 1 && p.checkErr == "" {
			good++
		}
	}
	want(t, "one small request for each person, however often it looks", good == people && len(b.hits) == people, good, len(b.hits))
	b.hits = nil
	everyone(func(p *Core) { p.state.CheckedAt = 0; p.check(false) })
	same := 0
	for _, h := range b.hits {
		if strings.Contains(h, `"`) {
			same++
		}
	}
	want(t, "later looks only ask whether the list changed", len(b.hits) == people && same == people, len(b.hits), same, refused())

	b.hits = nil
	b.hook = func(w http.ResponseWriter, _ *http.Request) bool { w.WriteHeader(429); return true }
	everyone(func(p *Core) {
		p.state.CheckedAt = 0
		for range 10 {
			p.check(false)
		}
	})
	waits := map[int64]bool{}
	kept := 0
	for _, p := range list {
		waits[p.state.NotBefore] = true
		if len(p.manifest().Tools) == 1 {
			kept++
		}
	}
	want(t, "nobody insists, nobody comes back at the same second, everybody keeps the list", len(b.hits) == people && len(waits) > people/3 && kept == people, len(b.hits), len(waits), kept)

	b.server.Close()
	c.state.CheckedAt = 0
	c.check(true)
	want(t, "without GitHub, an installed tool can be repaired and removed", strings.Contains(c.checkErr, "keep working") && c.toolView(c.tool("tool")).State == "installed" && b.do(c, "uninstall", "tool", "") == nil, c.checkErr)
}
