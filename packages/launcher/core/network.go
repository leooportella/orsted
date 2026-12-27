package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

var (
	Repository = "leooportella/orsted"
	Origin     = ""
)

const (
	manifestLimit = 8 << 20
	pollEvery     = 6 * time.Hour
	openAfter     = 2 * time.Minute
	lookAgain     = 15 * time.Minute
	progress      = 1 << 20
)

func ManifestURL() string {
	return "https://raw.githubusercontent.com/" + Repository + "/main/release/release-manifest.json"
}

func official(u *url.URL) bool {
	if u.Scheme != "https" || u.User != nil || u.Port() != "" || strings.Contains(u.Path, "..") {
		return false
	}
	return (u.Host == "github.com" && strings.HasPrefix(u.Path, "/"+Repository+"/releases/download/")) || u.String() == ManifestURL()
}

func officialRedirect(u *url.URL) bool {
	return u.Scheme == "https" && u.User == nil && u.Port() == "" && (official(u) || strings.HasSuffix(u.Host, ".githubusercontent.com"))
}

type Network struct {
	Client   *http.Client
	Manifest string
	Allowed  func(*url.URL) bool
	Pause    time.Duration
}

func newNetwork() *Network {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.ResponseHeaderTimeout = 30 * time.Second
	var way http.RoundTripper = t
	if Origin != "" {
		way = rehearsal{t}
	}
	return &Network{Manifest: ManifestURL(), Allowed: official, Pause: time.Second, Client: &http.Client{Transport: way, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) > 5 || !officialRedirect(r.URL) {
			return errors.New("redirected away from the official source")
		}
		return nil
	}}}
}

type rehearsal struct{ next http.RoundTripper }

func (r rehearsal) RoundTrip(q *http.Request) (*http.Response, error) {
	to, err := url.Parse(Origin)
	if err != nil {
		return nil, err
	}
	x := q.Clone(q.Context())
	x.URL.Scheme, x.URL.Host, x.URL.Path, x.Host = to.Scheme, to.Host, "/"+q.URL.Host+q.URL.Path, to.Host
	a, err := r.next.RoundTrip(x)
	if a != nil {
		a.Request = q
	}
	return a, err
}

func (n *Network) get(ctx context.Context, address string, header map[string]string) (*http.Response, error) {
	u, err := url.Parse(address)
	if err != nil || !n.Allowed(u) {
		return nil, errors.New("not an official address")
	}
	r, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return nil, err
	}
	r.Header.Set("User-Agent", "OrstedLauncher/"+Version)
	for k, v := range header {
		r.Header.Set(k, v)
	}
	return n.Client.Do(r)
}

func (n *Network) releases(tag string) (data []byte, next string, same bool, wait time.Duration, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	h := map[string]string{}
	if tag != "" {
		h["If-None-Match"] = tag
	}
	r, err := n.get(ctx, n.Manifest, h)
	if err != nil {
		return nil, "", false, 0, errors.New("Orsted could not reach GitHub. Installed tools keep working.")
	}
	defer r.Body.Close()
	switch {
	case r.StatusCode == 304:
		return nil, tag, true, 0, nil
	case r.StatusCode == 403 || r.StatusCode == 429:
		s, _ := strconv.Atoi(r.Header.Get("Retry-After"))
		return nil, "", false, max(time.Duration(s)*time.Second, 30*time.Minute) + rand.N(10*time.Minute), errors.New("GitHub asked to wait before checking again.")
	case r.StatusCode == 404:
		return nil, "", false, 0, errors.New("There are no published releases yet.")
	case r.StatusCode != 200:
		return nil, "", false, 0, fmt.Errorf("GitHub answered with an error (%d). Try again later.", r.StatusCode)
	}
	data, err = io.ReadAll(io.LimitReader(r.Body, manifestLimit+1))
	if err != nil || len(data) > manifestLimit {
		return nil, "", false, 0, errors.New("The release list could not be downloaded. Try again later.")
	}
	return data, r.Header.Get("ETag"), false, 0, nil
}

func digest(ctx context.Context, file string, tick func(int64)) (string, error) {
	f, err := os.Open(file)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	b := make([]byte, 1<<20)
	for {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		n, err := f.Read(b)
		h.Write(b[:n])
		if tick != nil {
			tick(int64(n))
		}
		if err == io.EOF {
			return hex.EncodeToString(h.Sum(nil)), nil
		}
		if err != nil {
			return "", err
		}
	}
}

func (n *Network) download(ctx context.Context, address, to string, size int64, sha string, tick func(int64)) error {
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	part := to + ".part"
	var have, best int64
	var last error
	var busy *busyError
	for try := 0; try < 6; try++ {
		if try > 0 {
			wait := n.Pause * time.Duration(1<<(try-1))
			if errors.As(last, &busy) {
				wait = max(wait, min(busy.wait, 30*time.Second))
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(wait + rand.N(wait/2+1)):
			}
		}
		have = 0
		if s, err := os.Stat(part); err == nil {
			have = s.Size()
		}
		if have > size {
			os.Remove(part)
			have = 0
		}
		if have < size {
			last = n.piece(ctx, address, part, have, size, tick)
			if ctx.Err() != nil {
				return ctx.Err()
			}
			var fatal *fatalError
			if errors.As(last, &fatal) {
				return last
			}
			if last != nil {
				if s, err := os.Stat(part); err == nil && s.Size() >= best+progress {
					best, try = s.Size(), 0
				}
				continue
			}
		}
		got, err := digest(ctx, part, nil)
		if err != nil {
			return err
		}
		if got == sha {
			return swap(part, to)
		}
		os.Remove(part)
		if tick != nil {
			tick(-size)
		}
		last = &fatalError{"The download did not pass the integrity check. Nothing was changed."}
		if try > 0 {
			return last
		}
	}
	if errors.As(last, &busy) {
		return &fatalError{"GitHub is busy right now. Try again in a few minutes; it continues where it stopped."}
	}
	return &fatalError{"The download was interrupted. Check your connection and try again; it continues where it stopped."}
}

type fatalError struct{ s string }

func (e *fatalError) Error() string { return e.s }

type busyError struct{ wait time.Duration }

func (e *busyError) Error() string { return "GitHub is busy" }

func (n *Network) piece(ctx context.Context, address, part string, have, size int64, tick func(int64)) error {
	h := map[string]string{}
	if have > 0 {
		h["Range"] = fmt.Sprintf("bytes=%d-", have)
	}
	inner, stop := context.WithCancel(ctx)
	defer stop()
	r, err := n.get(inner, address, h)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	flags := os.O_CREATE | os.O_WRONLY | os.O_APPEND
	switch {
	case r.StatusCode == 206 && strings.HasPrefix(r.Header.Get("Content-Range"), fmt.Sprintf("bytes %d-", have)):
	case r.StatusCode == 200:
		flags = os.O_CREATE | os.O_WRONLY | os.O_TRUNC
		if tick != nil {
			tick(-have)
		}
		have = 0
	case r.StatusCode == 404:
		return &fatalError{"This version is no longer available on GitHub."}
	case r.StatusCode == 403 || r.StatusCode == 429 || r.StatusCode == 503:
		s, _ := strconv.Atoi(r.Header.Get("Retry-After"))
		return &busyError{time.Duration(max(0, s)) * time.Second}
	default:
		return fmt.Errorf("status %d", r.StatusCode)
	}
	f, err := os.OpenFile(part, flags, 0o644)
	if err != nil {
		return &fatalError{"The download could not be saved. Check your disk and permissions."}
	}
	defer f.Close()
	idle := time.AfterFunc(45*time.Second, stop)
	defer idle.Stop()
	b := make([]byte, 256<<10)
	for {
		k, err := r.Body.Read(b)
		if k > 0 {
			idle.Reset(45 * time.Second)
			if have += int64(k); have > size {
				return &fatalError{"The download is larger than expected. Nothing was changed."}
			}
			if _, e := f.Write(b[:k]); e != nil {
				return &fatalError{"The download could not be saved. Check your free disk space."}
			}
			if tick != nil {
				tick(int64(k))
			}
		}
		if err == io.EOF {
			if have < size {
				return io.ErrUnexpectedEOF
			}
			return nil
		}
		if err != nil {
			return err
		}
	}
}
