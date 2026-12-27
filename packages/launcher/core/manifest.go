package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type Component struct {
	ID            string `json:"id"`
	File          string `json:"file"`
	URL           string `json:"url,omitempty"`
	SHA256        string `json:"sha256"`
	Size          int64  `json:"size"`
	InstalledSize int64  `json:"installedSize"`
	Kind          string `json:"kind"`
	Target        string `json:"target"`
}

type SelfTest struct {
	Runtime string   `json:"runtime"`
	Module  string   `json:"module"`
	Path    []string `json:"path"`
	Seconds int      `json:"seconds"`
}

type Package struct {
	MinimumOS  string      `json:"minimumOS"`
	Components []Component `json:"components"`
	Required   []string    `json:"required"`
	Obsolete   []string    `json:"obsolete,omitempty"`
	SelfTest   *SelfTest   `json:"selfTest,omitempty"`
}

type PremiereRange struct {
	Minimum  string              `json:"minimum"`
	Below    string              `json:"below,omitempty"`
	Verified map[string][]string `json:"verified,omitempty"`
}

type Dependency struct {
	ID      string `json:"id"`
	Minimum string `json:"minimum"`
}

type Release struct {
	Version       string             `json:"version"`
	BundleVersion string             `json:"bundleVersion"`
	Channel       string             `json:"channel"`
	Date          string             `json:"date"`
	Notes         string             `json:"notes"`
	Known         []string           `json:"known,omitempty"`
	Settings      int                `json:"settings"`
	Premiere      PremiereRange      `json:"premiere"`
	Packages      map[string]Package `json:"packages"`

	MinimumLauncher string       `json:"minimumLauncher,omitempty"`
	Dependencies    []Dependency `json:"dependencies,omitempty"`
	Withdrawn       string       `json:"withdrawn,omitempty"`
}

func newer(launcher string) bool {
	return versionForm.MatchString(launcher) && !strings.HasPrefix(Version, "0.0.0") && compare(launcher, Version) > 0
}

func (r *Release) UnmarshalJSON(b []byte) error {
	var head struct {
		Version         string                     `json:"version"`
		Channel         string                     `json:"channel"`
		Date            string                     `json:"date"`
		Notes           string                     `json:"notes"`
		Withdrawn       string                     `json:"withdrawn"`
		MinimumLauncher string                     `json:"minimumLauncher"`
		Packages        map[string]json.RawMessage `json:"packages"`
	}
	if err := json.Unmarshal(b, &head); err != nil {
		return err
	}
	if !newer(head.MinimumLauncher) {
		type plain Release
		return json.Unmarshal(b, (*plain)(r))
	}
	*r = Release{Version: head.Version, BundleVersion: strings.SplitN(head.Version, "-", 2)[0], Channel: head.Channel, Date: head.Date, Notes: head.Notes, Withdrawn: head.Withdrawn, MinimumLauncher: head.MinimumLauncher, Premiere: PremiereRange{Minimum: "0.0"}, Packages: map[string]Package{}}
	for k := range head.Packages {
		r.Packages[k] = Package{MinimumOS: "0.0"}
	}
	return nil
}

type Tool struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Summary     string            `json:"summary"`
	Icon        string            `json:"icon"`
	ExtensionID string            `json:"extensionId"`
	Support     map[string]string `json:"support"`
	Open        map[string]string `json:"open"`
	Disposable  []string          `json:"disposable,omitempty"`
	UserData    []string          `json:"userData,omitempty"`
	Releases    []Release         `json:"releases"`
	Symbol      string            `json:"symbol,omitempty"`
	Glyph       string            `json:"glyph,omitempty"`
	Retired     bool              `json:"retired,omitempty"`
}

type LauncherRelease struct {
	Version   string               `json:"version"`
	Channel   string               `json:"channel"`
	Date      string               `json:"date"`
	Notes     string               `json:"notes"`
	Withdrawn string               `json:"withdrawn,omitempty"`
	Packages  map[string]Installer `json:"packages"`
}

type Installer struct {
	File      string `json:"file"`
	URL       string `json:"url"`
	SHA256    string `json:"sha256"`
	Size      int64  `json:"size"`
	MinimumOS string `json:"minimumOS"`
}

type Manifest struct {
	Schema   int               `json:"schema"`
	Serial   int64             `json:"serial,omitempty"`
	Retire   []string          `json:"retireKeys,omitempty"`
	Launcher []LauncherRelease `json:"launcher"`
	Tools    []Tool            `json:"tools"`
}

const Schema = 2

var (
	versionForm   = regexp.MustCompile(`^\d{1,5}(\.\d{1,5}){1,3}(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$`)
	idForm        = regexp.MustCompile(`^[a-z][a-z0-9-]{1,40}$`)
	extensionForm = regexp.MustCompile(`^com\.(hostedcursor|orsted\.[a-z0-9]{2,40})$`)
	supportForm   = regexp.MustCompile(`^(Hosted Cursor|Orsted/[A-Z][A-Za-z ]{1,38}[A-Za-z])$`)
	shaForm       = regexp.MustCompile(`^[0-9a-f]{64}$`)
	fileForm      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$`)
	symbolForm    = regexp.MustCompile(`^[a-z0-9]+(\.[a-z0-9]+){0,8}$`)
	glyphForm     = regexp.MustCompile(`^M[0-9MLHVCSQTAZ ,.-]+$`)
	moduleForm    = regexp.MustCompile(`^[a-z_]+(\.[a-z_]+)*$`)
	reservedNames = map[string]bool{"launcher": true, "receipts": true, "staging": true, "previous": true, "packages": true, "backups": true}
)

func safeRelative(p string) bool {
	return p != "" && len(p) < 400 && !strings.ContainsAny(p, "\\:\x00") && !path.IsAbs(p) && path.Clean(p) == p && p != "." && p != ".." && !strings.HasPrefix(p, "../")
}

func validTarget(t string, extension bool) bool {
	return (extension && t == "extension") || (strings.HasPrefix(t, "support/") && safeRelative(t))
}

func validURL(raw string, allowed func(*url.URL) bool) bool {
	u, err := url.Parse(raw)
	return err == nil && allowed(u)
}

func (c Component) check(allowed func(*url.URL) bool) error {
	switch {
	case !idForm.MatchString(c.ID), !fileForm.MatchString(c.File), !shaForm.MatchString(c.SHA256), c.Kind != "archive" && c.Kind != "file":
		return fmt.Errorf("component %q is not valid", c.ID)
	case c.Size <= 0, c.Size > 4<<30, c.InstalledSize <= 0, c.InstalledSize > 16<<30:
		return fmt.Errorf("component %q has an invalid size", c.ID)
	case !validTarget(c.Target, c.Kind == "archive"):
		return fmt.Errorf("component %q has an invalid target", c.ID)
	case c.URL != "" && !validURL(c.URL, allowed):
		return fmt.Errorf("component %q is not from the official source", c.ID)
	}
	return nil
}

func (p Package) check(allowed func(*url.URL) bool) error {
	if !versionForm.MatchString(p.MinimumOS) {
		return errors.New("a minimum system version is not valid")
	}
	seen, extension := map[string]bool{}, 0
	for _, c := range p.Components {
		if err := c.check(allowed); err != nil {
			return err
		}
		if c.Target == "extension" {
			extension++
		}
		for other := range seen {
			if other == c.ID || strings.HasPrefix(other, "t:"+c.Target+"/") || strings.HasPrefix("t:"+c.Target+"/", other+"/") {
				return errors.New("components overlap")
			}
		}
		seen[c.ID], seen["t:"+c.Target] = true, true
	}
	if extension != 1 {
		return errors.New("a package needs one extension")
	}
	for _, t := range append(append([]string{}, p.Required...), p.Obsolete...) {
		if !validTarget(t, false) {
			return errors.New("a file target is not valid")
		}
	}
	if s := p.SelfTest; s != nil {
		if !validTarget(s.Runtime, false) || !moduleForm.MatchString(s.Module) || s.Seconds < 5 || s.Seconds > 1800 {
			return errors.New("a self-test is not valid")
		}
		for _, t := range s.Path {
			if !validTarget(t, false) {
				return errors.New("a self-test path is not valid")
			}
		}
	}
	return nil
}

func channelOK(c string) bool { return c == "stable" || c == "beta" || c == "rc" }

func parseManifest(data []byte, allowed func(*url.URL) bool) (*Manifest, error) {
	var head struct {
		Schema int `json:"schema"`
	}
	if err := json.Unmarshal(data, &head); err != nil {
		return nil, errors.New("The release list could not be read.")
	}
	if head.Schema != Schema {
		return nil, errors.New("The release list needs a newer Orsted Launcher.")
	}
	m := &Manifest{}
	if err := json.Unmarshal(data, m); err != nil {
		return nil, errors.New("The release list could not be read.")
	}
	ids := map[string]bool{}
	for _, t := range m.Tools {
		if !idForm.MatchString(t.ID) || ids[t.ID] || !extensionForm.MatchString(t.ExtensionID) || t.Name == "" || len(t.Name) > 60 || len(t.Summary) > 200 || (t.Symbol != "" && (len(t.Symbol) > 80 || !symbolForm.MatchString(t.Symbol))) || (t.Glyph != "" && (len(t.Glyph) > 1200 || !glyphForm.MatchString(t.Glyph))) {
			return nil, fmt.Errorf("The release list is not valid (%s).", t.ID)
		}
		ids[t.ID] = true
		for _, s := range t.Support {
			if !supportForm.MatchString(s) || reservedNames[strings.ToLower(strings.TrimPrefix(s, "Orsted/"))] {
				return nil, fmt.Errorf("The release list is not valid (%s folder).", t.ID)
			}
		}
		for _, d := range append(append([]string{}, t.Disposable...), t.UserData...) {
			if !validTarget(d, false) {
				return nil, fmt.Errorf("The release list is not valid (%s data).", t.ID)
			}
		}
		versions := map[string]bool{}
		for _, r := range t.Releases {
			if !versionForm.MatchString(r.Version) || !versionForm.MatchString(r.BundleVersion) || versions[r.Version] || !channelOK(r.Channel) || !versionForm.MatchString(r.Premiere.Minimum) || (r.Premiere.Below != "" && !versionForm.MatchString(r.Premiere.Below)) || len(r.Notes) > 20000 || len(r.Withdrawn) > 300 || (r.MinimumLauncher != "" && !versionForm.MatchString(r.MinimumLauncher)) {
				return nil, fmt.Errorf("The release list is not valid (%s %s).", t.ID, r.Version)
			}
			versions[r.Version] = true
			for _, d := range r.Dependencies {
				if !idForm.MatchString(d.ID) || d.ID == t.ID || !versionForm.MatchString(d.Minimum) {
					return nil, fmt.Errorf("The release list is not valid (%s %s needs).", t.ID, r.Version)
				}
			}
			if newer(r.MinimumLauncher) {
				continue
			}
			for _, p := range r.Packages {
				if err := p.check(allowed); err != nil {
					return nil, fmt.Errorf("The release list is not valid (%s %s: %v).", t.ID, r.Version, err)
				}
			}
		}
	}
	for _, r := range m.Launcher {
		if !versionForm.MatchString(r.Version) || !channelOK(r.Channel) || len(r.Notes) > 20000 || len(r.Withdrawn) > 300 {
			return nil, errors.New("The release list is not valid (launcher).")
		}
		for _, p := range r.Packages {
			if !fileForm.MatchString(p.File) || !shaForm.MatchString(p.SHA256) || p.Size <= 0 || p.Size > 4<<30 || (p.URL != "" && !validURL(p.URL, allowed)) || !versionForm.MatchString(p.MinimumOS) {
				return nil, errors.New("The release list is not valid (launcher package).")
			}
		}
	}
	return m, nil
}

func merge(local, remote *Manifest) *Manifest {
	if remote == nil {
		return local
	}
	if local == nil {
		return remote
	}
	out := &Manifest{Schema: Schema, Serial: remote.Serial, Launcher: remote.Launcher}
	for _, t := range local.Tools {
		for _, r := range remote.Tools {
			if r.ID != t.ID || r.ExtensionID != t.ExtensionID {
				continue
			}
			releases := append([]Release{}, r.Releases...)
			for _, x := range t.Releases {
				known := false
				for i := range releases {
					if releases[i].Version == x.Version {
						known = true
						for platform, p := range x.Packages {
							if _, ok := releases[i].Packages[platform]; !ok {
								all := map[string]Package{platform: p}
								for k, v := range releases[i].Packages {
									all[k] = v
								}
								releases[i].Packages = all
							}
						}
					}
				}
				if !known {
					releases = append(releases, x)
				}
			}
			t.Name, t.Summary, t.Open, t.Disposable, t.UserData, t.Releases, t.Symbol, t.Glyph, t.Retired = r.Name, r.Summary, r.Open, r.Disposable, r.UserData, releases, r.Symbol, r.Glyph, r.Retired
		}
		out.Tools = append(out.Tools, t)
	}
	for _, r := range remote.Tools {
		known := false
		for _, t := range out.Tools {
			known = known || t.ID == r.ID || t.ExtensionID == r.ExtensionID
		}
		if !known {
			out.Tools = append(out.Tools, r)
		}
	}
	return out
}

func compare(a, b string) int {
	split := func(s string) ([]string, []string) {
		q := strings.SplitN(s, "-", 2)
		if len(q) > 1 {
			return strings.Split(q[0], "."), strings.Split(q[1], ".")
		}
		return strings.Split(q[0], "."), nil
	}
	sign := func(x, y int) int {
		if x < y {
			return -1
		} else if x > y {
			return 1
		}
		return 0
	}
	x, p := split(a)
	y, q := split(b)
	for i := 0; i < len(x) || i < len(y); i++ {
		m, n := 0, 0
		if i < len(x) {
			m, _ = strconv.Atoi(x[i])
		}
		if i < len(y) {
			n, _ = strconv.Atoi(y[i])
		}
		if m != n {
			return sign(m, n)
		}
	}
	if (len(p) == 0) != (len(q) == 0) {
		return sign(len(q), len(p))
	}
	for i := 0; i < len(p) || i < len(q); i++ {
		if i >= len(p) || i >= len(q) {
			return sign(len(p), len(q))
		}
		m, e := strconv.Atoi(p[i])
		n, f := strconv.Atoi(q[i])
		if e == nil && f == nil {
			if m != n {
				return sign(m, n)
			}
		} else if c := strings.Compare(p[i], q[i]); c != 0 {
			return c
		}
	}
	return 0
}

func newestFirst(l []Release) []Release {
	out := append([]Release{}, l...)
	sort.SliceStable(out, func(i, j int) bool { return compare(out[i].Version, out[j].Version) > 0 })
	return out
}
