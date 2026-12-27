package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

var premiereApp = regexp.MustCompile(`/Adobe Premiere Pro[^/]*\.app/Contents/MacOS/Adobe Premiere Pro[^/]*$`)

func isPremiere(p string) bool { return premiereApp.MatchString(p) }

func hidden(*exec.Cmd) {}

func locked(error) bool { return false }

func crossDevice(err error) bool { return errors.Is(err, syscall.EXDEV) }

func only(file string) (func(), error) {
	os.MkdirAll(filepath.Dir(file), 0o755)
	f, err := os.OpenFile(file, os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return func() {}, nil
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		f.Close()
		return nil, err
	}
	return func() { f.Close() }, nil
}

func processes() (l []Process) {
	out, err := exec.Command("/bin/ps", "-axo", "pid=,comm=").Output()
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(out), "\n") {
		q := strings.SplitN(strings.TrimSpace(line), " ", 2)
		if len(q) < 2 {
			continue
		}
		if pid, err := strconv.Atoi(q[0]); err == nil {
			l = append(l, Process{pid, strings.TrimSpace(q[1])})
		}
	}
	return
}

func hosts() (l []Host) {
	apps := []string{}
	home, _ := os.UserHomeDir()
	for _, root := range []string{"/Applications", filepath.Join(home, "Applications")} {
		for _, p := range []string{"Adobe Premiere Pro*.app", "Adobe Premiere Pro*/Adobe Premiere Pro*.app"} {
			m, _ := filepath.Glob(filepath.Join(root, p))
			apps = append(apps, m...)
		}
	}
	for _, p := range processes() {
		if isPremiere(p.Path) {
			apps = append(apps, strings.SplitN(p.Path, "/Contents/MacOS/", 2)[0])
		}
	}
	seen := map[string]bool{}
	for _, a := range apps {
		if seen[a] || strings.Contains(a, "(Beta)") {
			continue
		}
		seen[a] = true
		out, err := exec.Command("/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", "-o", "-", filepath.Join(a, "Contents/Info.plist")).Output()
		if v := strings.TrimSpace(string(out)); err == nil && versionForm.MatchString(v) {
			l = append(l, Host{strings.TrimSuffix(filepath.Base(a), ".app"), v, a})
		}
	}
	return
}

func free(p string) (int64, error) {
	for !exists(p) && filepath.Dir(p) != p {
		p = filepath.Dir(p)
	}
	s := syscall.Statfs_t{}
	if err := syscall.Statfs(p, &s); err != nil {
		return 0, err
	}
	return int64(s.Bavail) * int64(s.Bsize), nil
}

func system() (*Core, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	out, _ := exec.Command("/usr/bin/sw_vers", "-productVersion").Output()
	v := strings.TrimSpace(string(out))
	if !versionForm.MatchString(v) {
		v = "14.0"
	}
	arch := runtime.GOARCH
	if arch == "amd64" {
		arch = "x64"
	}
	base := filepath.Join(home, "Library", "Application Support")
	return &Core{Base: base, Extensions: filepath.Join(base, "Adobe", "CEP", "extensions"), Platform: "macos-" + arch, OSVersion: v, Hosts: hosts, Processes: processes, Free: free}, nil
}

const inApp = ".app/Contents/MacOS/"

func launcherAt(exe string) (string, error) {
	i := strings.LastIndex(exe, inApp)
	if i < 0 || strings.HasPrefix(exe, "/Volumes/") || strings.Contains(exe, "/AppTranslocation/") {
		return "", errors.New("Move Orsted Launcher to the Applications folder first, then update it.")
	}
	return exe[:i+4], nil
}

func command(seconds int, name string, a ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(seconds)*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, a...).CombinedOutput()
	if err != nil {
		return "", errors.New(filepath.Base(name) + ": " + strings.TrimSpace(string(out)) + " " + err.Error())
	}
	return strings.TrimSpace(string(out)), nil
}

func bundleOK(app, version string) error {
	for key, value := range map[string]string{"CFBundleIdentifier": "com.orsted.launcher", "OrstedVersion": version} {
		got, err := command(20, "/usr/bin/plutil", "-extract", key, "raw", "-o", "-", filepath.Join(app, "Contents/Info.plist"))
		if err != nil {
			return err
		}
		if got != value {
			return errors.New(key + " is " + got)
		}
	}
	_, err := command(120, "/usr/bin/codesign", "--verify", "--strict", "--deep", app)
	return err
}

func (c *Core) unwrap(file, version string) (string, error) {
	image, fresh := c.nook("image"), c.nook("fresh", "Orsted Launcher.app")
	if err := os.MkdirAll(image, 0o755); err != nil {
		return "", err
	}
	if _, err := command(120, "/usr/bin/hdiutil", "attach", "-quiet", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", image, file); err != nil {
		return "", err
	}
	_, err := command(120, "/usr/bin/ditto", filepath.Join(image, "Orsted Launcher.app"), fresh)
	if _, e := command(60, "/usr/bin/hdiutil", "detach", "-quiet", image); e != nil {
		command(60, "/usr/bin/hdiutil", "detach", "-quiet", "-force", image)
	}
	if err != nil {
		return "", err
	}
	return fresh, bundleOK(fresh, version)
}

func apart(x *exec.Cmd) { x.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

func running(pid int) bool { return pid > 1 && syscall.Kill(pid, 0) == nil }

func exchange(a, b string) error {
	err := unix.RenamexNp(a, b, unix.RENAME_SWAP)
	if err == nil {
		return nil
	}
	aside := b + ".before"
	erase(aside)
	if err := os.Rename(b, aside); err != nil {
		return err
	}
	if err := relocate(a, b); err != nil {
		os.Rename(aside, b)
		return err
	}
	return relocate(aside, a)
}

func replace(h *Handover) error {
	if err := bundleOK(h.Fresh, h.To); err != nil {
		return err
	}
	if err := exchange(h.Fresh, h.App); err != nil {
		return err
	}
	return bundleOK(h.App, h.To)
}

func putBack(h *Handover) error {
	if bundleOK(h.App, h.From) == nil {
		return nil
	}
	if err := bundleOK(h.Fresh, h.From); err != nil {
		return err
	}
	return exchange(h.Fresh, h.App)
}

func begin(app string) error {
	a := []string{"-n", app}
	if Origin != "" {
		for _, k := range []string{"HOME", "CFFIXED_USER_HOME"} {
			if v := os.Getenv(k); v != "" {
				a = append(a, "--env", k+"="+v)
			}
		}
	}
	_, err := command(60, "/usr/bin/open", a...)
	return err
}

func halt(app string) {
	for _, p := range processes() {
		if inside(p.Path, app) {
			syscall.Kill(p.PID, syscall.SIGKILL)
		}
	}
	time.Sleep(time.Second)
}
