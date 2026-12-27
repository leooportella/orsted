package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var premiereExe = regexp.MustCompile(`(?i)\\Adobe Premiere Pro\.exe$`)

func isPremiere(p string) bool { return premiereExe.MatchString(p) }

func hidden(x *exec.Cmd) {
	x.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}

func locked(err error) bool {
	return errors.Is(err, windows.ERROR_SHARING_VIOLATION) || errors.Is(err, windows.ERROR_LOCK_VIOLATION) || errors.Is(err, windows.ERROR_ACCESS_DENIED) || errors.Is(err, windows.ERROR_USER_MAPPED_FILE)
}

func crossDevice(err error) bool { return errors.Is(err, windows.ERROR_NOT_SAME_DEVICE) }

func only(file string) (func(), error) {
	os.MkdirAll(filepath.Dir(file), 0o755)
	f, err := os.OpenFile(file, os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return func() {}, nil
	}
	if err := windows.LockFileEx(windows.Handle(f.Fd()), windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &windows.Overlapped{}); err != nil {
		f.Close()
		return nil, err
	}
	return func() { f.Close() }, nil
}

func processes() (l []Process) {
	s, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return
	}
	defer windows.CloseHandle(s)
	e := windows.ProcessEntry32{}
	e.Size = uint32(unsafe.Sizeof(e))
	b := make([]uint16, 32768)
	for err = windows.Process32First(s, &e); err == nil; err = windows.Process32Next(s, &e) {
		h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, e.ProcessID)
		if err != nil {
			if name := windows.UTF16ToString(e.ExeFile[:]); strings.EqualFold(name, "Adobe Premiere Pro.exe") {
				l = append(l, Process{int(e.ProcessID), `C:\` + name})
			}
			continue
		}
		n := uint32(len(b))
		if windows.QueryFullProcessImageName(h, 0, &b[0], &n) == nil {
			l = append(l, Process{int(e.ProcessID), windows.UTF16ToString(b[:n])})
		}
		windows.CloseHandle(h)
	}
	return
}

func fileVersion(p string) string {
	var z windows.Handle
	n, err := windows.GetFileVersionInfoSize(p, &z)
	if err != nil || n == 0 {
		return ""
	}
	b := make([]byte, n)
	if windows.GetFileVersionInfo(p, 0, n, unsafe.Pointer(&b[0])) != nil {
		return ""
	}
	var i *windows.VS_FIXEDFILEINFO
	size := uint32(unsafe.Sizeof(*i))
	if windows.VerQueryValue(unsafe.Pointer(&b[0]), `\`, unsafe.Pointer(&i), &size) != nil || i == nil {
		return ""
	}
	return fmt.Sprintf("%d.%d.%d", i.FileVersionMS>>16, i.FileVersionMS&0xffff, i.FileVersionLS>>16)
}

func registered() (l []string) {
	for _, place := range []struct {
		key   registry.Key
		path  string
		value []string
	}{
		{registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`, []string{"InstallLocation"}},
		{registry.LOCAL_MACHINE, `SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall`, []string{"InstallLocation"}},
		{registry.LOCAL_MACHINE, `SOFTWARE\Adobe\Premiere Pro`, []string{"InstallPath", "InstallLocation", "Path"}},
	} {
		k, err := registry.OpenKey(place.key, place.path, registry.READ|registry.WOW64_64KEY)
		if err != nil {
			continue
		}
		names, _ := k.ReadSubKeyNames(-1)
		k.Close()
		for _, n := range names {
			s, err := registry.OpenKey(place.key, place.path+`\`+n, registry.QUERY_VALUE|registry.WOW64_64KEY)
			if err != nil {
				continue
			}
			title, _, _ := s.GetStringValue("DisplayName")
			if strings.Contains(title, "Premiere Pro") || strings.HasSuffix(place.path, "Premiere Pro") {
				for _, v := range place.value {
					if p, _, err := s.GetStringValue(v); err == nil && p != "" {
						l = append(l, strings.Trim(p, `"`))
					}
				}
			}
			s.Close()
		}
	}
	if k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Adobe Premiere Pro.exe`, registry.QUERY_VALUE|registry.WOW64_64KEY); err == nil {
		if p, _, err := k.GetStringValue(""); err == nil {
			l = append(l, strings.Trim(p, `"`))
		}
		k.Close()
	}
	return
}

func hosts() (l []Host) {
	try := registered()
	for _, v := range []string{"ProgramW6432", "ProgramFiles"} {
		if d := os.Getenv(v); d != "" {
			m, _ := filepath.Glob(filepath.Join(d, "Adobe", "Adobe Premiere Pro*"))
			try = append(try, m...)
		}
	}
	for _, p := range processes() {
		if isPremiere(p.Path) && len(p.Path) > 30 {
			try = append(try, p.Path)
		}
	}
	seen := map[string]bool{}
	for _, d := range try {
		for _, p := range []string{d, filepath.Join(d, "Adobe Premiere Pro.exe")} {
			p = filepath.Clean(p)
			if !isPremiere(p) || seen[strings.ToLower(p)] || strings.Contains(p, "(Beta)") {
				continue
			}
			if s, err := os.Stat(p); err != nil || s.IsDir() {
				continue
			}
			seen[strings.ToLower(p)] = true
			if v := fileVersion(p); versionForm.MatchString(v) {
				l = append(l, Host{filepath.Base(filepath.Dir(p)), v, p})
			}
		}
	}
	return
}

func free(p string) (int64, error) {
	for !exists(p) && filepath.Dir(p) != p {
		p = filepath.Dir(p)
	}
	u, err := windows.UTF16PtrFromString(p)
	if err != nil {
		return 0, err
	}
	var n uint64
	err = windows.GetDiskFreeSpaceEx(u, &n, nil, nil)
	return int64(min(n, 1<<62)), err
}

func system() (*Core, error) {
	local, err := windows.KnownFolderPath(windows.FOLDERID_LocalAppData, 0)
	if err != nil {
		return nil, err
	}
	roaming, err := windows.KnownFolderPath(windows.FOLDERID_RoamingAppData, 0)
	if err != nil {
		return nil, err
	}
	v := windows.RtlGetVersion()
	return &Core{Base: local, Extensions: filepath.Join(roaming, "Adobe", "CEP", "extensions"), Platform: "windows-x64", OSVersion: fmt.Sprintf("%d.%d.%d", v.MajorVersion, v.MinorVersion, v.BuildNumber), Hosts: hosts, Processes: processes, Free: free}, nil
}

const setupKey = `Software\Microsoft\Windows\CurrentVersion\Uninstall\OrstedLauncher`

func launcherAt(exe string) (string, error) {
	d := filepath.Dir(exe)
	if !exists(filepath.Join(d, "Orsted Launcher.exe")) || !exists(filepath.Join(d, "Uninstall.exe")) {
		return "", errors.New("This copy of Orsted Launcher was not installed. Download the new version and run it.")
	}
	return d, nil
}

func (c *Core) unwrap(file, version string) (string, error) {
	b := make([]byte, 2)
	f, err := os.Open(file)
	if err != nil {
		return "", err
	}
	defer f.Close()
	if _, err := f.Read(b); err != nil || string(b) != "MZ" {
		return "", errors.New("not an installer")
	}
	return file, nil
}

func apart(x *exec.Cmd) {
	x.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW | windows.CREATE_NEW_PROCESS_GROUP}
}

func running(pid int) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return false
	}
	defer windows.CloseHandle(h)
	s, err := windows.WaitForSingleObject(h, 0)
	return err == nil && s == uint32(windows.WAIT_TIMEOUT)
}

func coreVersion(app string) string {
	x := exec.Command(filepath.Join(app, "orsted-core.exe"), "version")
	hidden(x)
	out, _ := x.Output()
	return strings.TrimSpace(string(out))
}

func replace(h *Handover) error {
	if err := os.MkdirAll(h.Backup, 0o755); err != nil {
		return err
	}
	l, err := os.ReadDir(h.App)
	if err != nil {
		return err
	}
	for _, e := range l {
		if !e.IsDir() {
			if err := copyFile(filepath.Join(h.App, e.Name()), filepath.Join(h.Backup, e.Name())); err != nil {
				return err
			}
		}
	}
	if at := filepath.Join(h.App, "Packages"); exists(at) {
		if err := relocate(at, filepath.Join(h.Backup, "Packages")); err != nil {
			return err
		}
	}
	x := exec.Command(h.Fresh)
	x.SysProcAttr = &syscall.SysProcAttr{CmdLine: `"` + h.Fresh + `" /S /D=` + h.App}
	x.WaitDelay = 3 * time.Second
	if err := x.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- x.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			return errors.New("the installer stopped, " + err.Error())
		}
	case <-time.After(3 * time.Minute):
		x.Process.Kill()
		return errors.New("the installer took too long")
	}
	if v := coreVersion(h.App); v != h.To {
		return errors.New("the installed version is " + v)
	}
	return nil
}

func putBack(h *Handover) error {
	halt(h.App)
	l, err := os.ReadDir(h.Backup)
	if err != nil {
		return err
	}
	for _, e := range l {
		from, to := filepath.Join(h.Backup, e.Name()), filepath.Join(h.App, e.Name())
		if !e.IsDir() {
			for try := 0; try < 10; try++ {
				if err = copyFile(from, to); err == nil {
					break
				}
				time.Sleep(300 * time.Millisecond)
			}
		} else if err = erase(to); err == nil {
			err = relocate(from, to)
		}
		if err != nil {
			return err
		}
	}
	if k, err := registry.OpenKey(registry.CURRENT_USER, setupKey, registry.SET_VALUE); err == nil {
		k.SetStringValue("DisplayVersion", h.From)
		k.Close()
	}
	return nil
}

func begin(app string) error {
	x := exec.Command(filepath.Join(app, "Orsted Launcher.exe"))
	x.Dir = app
	if err := x.Start(); err != nil {
		return err
	}
	return x.Process.Release()
}

func halt(app string) {
	for _, p := range processes() {
		if inside(p.Path, app) {
			if x, err := os.FindProcess(p.PID); err == nil {
				x.Kill()
			}
		}
	}
	time.Sleep(time.Second)
}
