package main

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

var windowsDevice = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$`)

func entryName(raw string) (string, error) {
	name := path.Clean(strings.TrimPrefix(raw, "./"))
	if name == "." {
		return "", nil
	}
	if !safeRelative(name) {
		return "", errors.New("unsafe path in archive")
	}
	if runtime.GOOS == "windows" {
		for _, p := range strings.Split(name, "/") {
			if windowsDevice.MatchString(p) || strings.HasSuffix(p, ".") || strings.HasSuffix(p, " ") {
				return "", errors.New("unsafe name in archive")
			}
		}
	}
	return name, nil
}

func unpack(file, to string, limit int64, tick func(int64)) error {
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	z, err := gzip.NewReader(&counter{f, tick})
	if err != nil {
		return err
	}
	links := map[string]bool{}
	fold := func(name string) string { return strings.ToLower(name) }
	throughLink := func(name string) bool {
		for p := path.Dir(name); p != "."; p = path.Dir(p) {
			if links[fold(p)] {
				return true
			}
		}
		return false
	}
	var written int64
	entries := 0
	t := tar.NewReader(z)
	for {
		h, err := t.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		if entries++; entries > 200000 {
			return errors.New("too many files in archive")
		}
		name, err := entryName(h.Name)
		if err != nil {
			return err
		}
		if name == "" {
			continue
		}
		if throughLink(name) || links[fold(name)] {
			return errors.New("archive writes through a link")
		}
		dest := filepath.Join(to, filepath.FromSlash(name))
		if h.Typeflag == tar.TypeDir {
			if err := os.MkdirAll(dest, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}
		switch h.Typeflag {
		case tar.TypeReg:
			if written += h.Size; written > limit+(64<<20) {
				return errors.New("archive is larger than declared")
			}
			mode := os.FileMode(0o644)
			if h.Mode&0o111 != 0 {
				mode = 0o755
			}
			o, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
			if err != nil {
				return err
			}
			_, err = io.Copy(o, t)
			if e := o.Close(); err == nil {
				err = e
			}
			if err != nil {
				return err
			}
			os.Chtimes(dest, h.ModTime, h.ModTime)
		case tar.TypeSymlink:
			if runtime.GOOS == "windows" || path.IsAbs(h.Linkname) || path.Clean(h.Linkname) != h.Linkname || strings.Contains(h.Linkname, "\\") {
				return errors.New("unsafe link in archive")
			}
			if in := path.Join(path.Dir(name), h.Linkname); in == ".." || strings.HasPrefix(in, "../") {
				return errors.New("unsafe link in archive")
			}
			if err := os.Symlink(h.Linkname, dest); err != nil {
				return err
			}
			links[fold(name)] = true
		default:
			return errors.New("unsupported entry in archive")
		}
	}
	_, err = io.Copy(io.Discard, z)
	return err
}

type counter struct {
	r    io.Reader
	tick func(int64)
}

func (c *counter) Read(b []byte) (int, error) {
	n, err := c.r.Read(b)
	if n > 0 && c.tick != nil {
		c.tick(int64(n))
	}
	return n, err
}

func copyFile(from, to string) error {
	i, err := os.Open(from)
	if err != nil {
		return err
	}
	defer i.Close()
	s, err := i.Stat()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	o, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, s.Mode().Perm()|0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(o, i)
	if e := o.Close(); err == nil {
		err = e
	}
	return err
}

func copyTree(from, to string) error {
	return filepath.WalkDir(from, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(from, p)
		if err != nil {
			return err
		}
		dest := filepath.Join(to, rel)
		if d.IsDir() {
			return os.MkdirAll(dest, 0o755)
		}
		if d.Type()&os.ModeSymlink != 0 {
			l, err := os.Readlink(p)
			if err != nil {
				return err
			}
			return os.Symlink(l, dest)
		}
		return copyFile(p, dest)
	})
}
