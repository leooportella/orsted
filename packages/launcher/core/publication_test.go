package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
)

type github struct {
	assets   string
	manifest []byte
	public   map[string]bool
	gate     sync.Mutex
	seen     []string
}

func (g *github) RoundTrip(r *http.Request) (*http.Response, error) {
	g.gate.Lock()
	g.seen = append(g.seen, r.URL.String())
	g.gate.Unlock()
	answer := func(code int, h http.Header, b io.ReadCloser) (*http.Response, error) {
		if b == nil {
			b = http.NoBody
		}
		return &http.Response{StatusCode: code, Header: h, Body: b, Request: r, ProtoMajor: 2}, nil
	}
	h := http.Header{}
	if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
		return answer(400, h, nil)
	}
	switch {
	case r.URL.Scheme != "https":
		return answer(400, h, nil)
	case r.URL.String() == ManifestURL():
		if g.manifest == nil {
			return answer(404, h, nil)
		}
		return answer(200, h, io.NopCloser(strings.NewReader(string(g.manifest))))
	case r.URL.Host == "github.com":
		p := strings.Split(strings.TrimPrefix(r.URL.Path, "/"+Repository+"/releases/download/"), "/")
		if len(p) != 2 || !g.public[p[0]] || !exists(filepath.Join(g.assets, p[0], p[1])) {
			return answer(404, h, nil)
		}
		h.Set("Location", "https://release-assets.githubusercontent.com/"+p[0]+"/"+p[1]+"?token=x")
		return answer(302, h, nil)
	case r.URL.Host == "release-assets.githubusercontent.com":
		f, err := os.Open(filepath.Join(g.assets, filepath.FromSlash(path.Clean(r.URL.Path))))
		if err != nil {
			return answer(404, h, nil)
		}
		s, _ := f.Stat()
		if from, err := strconv.ParseInt(strings.TrimSuffix(strings.TrimPrefix(r.Header.Get("Range"), "bytes="), "-"), 10, 64); err == nil {
			f.Seek(from, 0)
			h.Set("Content-Range", "bytes "+strconv.FormatInt(from, 10)+"-"+strconv.FormatInt(s.Size()-1, 10)+"/"+strconv.FormatInt(s.Size(), 10))
			return answer(206, h, f)
		}
		return answer(200, h, f)
	}
	return answer(403, h, nil)
}

func TestPublication(t *testing.T) {
	assets, list := os.Getenv("ORSTED_RELEASE_ASSETS"), os.Getenv("ORSTED_RELEASE_MANIFEST")
	if assets == "" || list == "" {
		t.Skip("set ORSTED_RELEASE_ASSETS to a folder with one folder of files per release tag, and ORSTED_RELEASE_MANIFEST to the manifest")
	}
	manifest, err := os.ReadFile(list)
	if err != nil {
		t.Fatal(err)
	}
	draft := &Manifest{}
	if err := json.Unmarshal(manifest, draft); err != nil {
		t.Fatal(err)
	}
	manifest = signed(draft)
	bundled := t.TempDir()
	os.WriteFile(filepath.Join(bundled, "manifest.json"), manifest, 0o644)
	for _, packages := range []string{"", bundled} {
		g := &github{assets: assets, public: map[string]bool{}}
		fresh := func(home string) *Core {
			c, err := system()
			if err != nil {
				t.Fatal(err)
			}
			c.Base, c.Extensions, c.Packages = home, filepath.Join(home, "extensions"), packages
			c.Processes = func() []Process { return nil }
			c.Net = newNetwork()
			c.Net.Client.Transport = g
			if err := c.open(); err != nil {
				t.Fatal(err)
			}
			return c
		}
		os.Setenv("ORSTED_TEST_ROLE", "")
		c := fresh(t.TempDir())
		c.check(false)
		want(t, "says that nothing is published yet", c.checkErr == "There are no published releases yet.", c.checkErr)
		if packages != "" {
			x := c.tool("quick-search")
			err := c.install(context.Background(), x, c.offered(x, ""), false, quiet)
			want(t, "clear answer before publication", err != nil && strings.Contains(err.Error(), "no longer available"), err)
		}
		entries, _ := os.ReadDir(assets)
		for _, e := range entries {
			g.public[e.Name()] = true
		}
		g.manifest = manifest
		c = fresh(t.TempDir())
		want(t, "checks by itself", c.check(false) && c.checkErr == "", c.checkErr)
		v := c.view()
		want(t, "three tools", len(v.Tools) == 3, len(v.Tools))
		want(t, "pre-releases are not turned on", !v.Prereleases)
		for _, x := range v.Tools {
			want(t, x.ID+" is offered as a release candidate", x.State == "none" && strings.Contains(x.Latest, "-rc.") && len(x.Versions) > 0 && x.Versions[0].Compatible, x.State, x.Latest, x.Message)
			tool := c.tool(x.ID)
			if err := c.install(context.Background(), tool, c.offered(tool, ""), false, quiet); err != nil {
				t.Errorf("%s: %v\n%s", x.ID, err, read(c.logFile()))
				continue
			}
			now := c.toolView(tool)
			want(t, x.ID+" is installed", now.State == "installed" && now.Installed == x.Latest && !now.Update, now.State, now.Installed)
			t.Logf("%s %s downloaded and installed", x.ID, now.Installed)
		}
		m := &Manifest{}
		json.Unmarshal(manifest, m)
		for i := range m.Tools {
			next := m.Tools[i].Releases[0]
			next.Version, next.Channel = strings.SplitN(next.Version, "-", 2)[0], "stable"
			m.Tools[i].Releases = append([]Release{next}, m.Tools[i].Releases...)
		}
		g.manifest = signed(m)
		want(t, "finds the later stable version", c.check(true), c.checkErr)
		for _, x := range c.view().Tools {
			want(t, x.ID+" goes from release candidate to stable", x.Update && !strings.Contains(x.Latest, "-"), x.Latest)
			want(t, x.ID+" keeps the release candidate in the list", len(x.Versions) == 2 && strings.Contains(x.Versions[1].Version, "-rc.") && x.Versions[1].Compatible, len(x.Versions))
		}
		hosts := map[string]int{}
		for _, s := range g.seen {
			hosts[strings.Split(s, "/")[2]]++
		}
		t.Logf("requests: %v", hosts)
	}
}

func TestGitHub(t *testing.T) {
	if os.Getenv("ORSTED_ONLINE") == "" {
		t.Skip("set ORSTED_ONLINE=1 to try the real GitHub without an account")
	}
	mine := Repository
	defer func() { Repository = mine }()
	Repository = "cli/cli"
	n := newNetwork()
	file, sha, size := "gh_2.60.0_checksums.txt", "", int64(0)
	address := "https://github.com/cli/cli/releases/download/v2.60.0/" + file
	r, err := n.get(context.Background(), address, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	t.Logf("served by %s", r.Request.URL.Host)
	to := filepath.Join(t.TempDir(), "file")
	os.WriteFile(to, b, 0o644)
	sha, _ = digest(context.Background(), to, nil)
	size = int64(len(b))
	os.Remove(to)
	os.WriteFile(to+".part", b[:size/2], 0o644)
	want(t, "continues a real download without an account", n.download(context.Background(), address, to, size, sha, nil) == nil && read(to) == string(b))
	n.Manifest = ManifestURL()
	_, _, _, _, err = n.releases("")
	want(t, "a missing list is explained", err != nil && strings.Contains(err.Error(), "no published releases"), err)
	n.Manifest = "https://raw.githubusercontent.com/cli/cli/trunk/README.md"
	n.Allowed = officialRedirect
	_, tag, _, _, err := n.releases("")
	_, _, same, _, again := n.releases(tag)
	want(t, "an unchanged list is not downloaded again", err == nil && again == nil && tag != "" && same, err, again, tag)
}
