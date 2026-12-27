package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRealPackages(t *testing.T) {
	packages, home := os.Getenv("ORSTED_REAL_PACKAGES"), os.Getenv("ORSTED_REAL_HOME")
	if packages == "" || home == "" {
		t.Skip("set ORSTED_REAL_PACKAGES to a package folder and ORSTED_REAL_HOME to a copy of the application data folder")
	}
	c, err := system()
	if err != nil {
		t.Fatal(err)
	}
	os.Setenv("ORSTED_TEST_ROLE", "")
	c.Base, c.Extensions, c.Packages = home, filepath.Join(home, "Adobe", "CEP", "extensions"), packages
	c.Processes = func() []Process { return nil }
	c.Net = newNetwork()
	if err := c.open(); err != nil {
		t.Fatal(err)
	}
	for _, x := range c.manifest().Tools {
		x := x
		before := map[string]string{}
		for _, d := range x.UserData {
			if p := c.place(&x, d); exists(p) && filepath.Ext(p) == ".json" {
				before[p] = read(p)
			}
		}
		v := c.toolView(&x)
		old := v.Installed
		t.Logf("%s: %q %s, offers %s, update %v", x.ID, old, v.State, v.Latest, v.Update)
		start := time.Now()
		if err := c.install(context.Background(), &x, c.offered(&x, old), false, quiet); err != nil {
			t.Fatalf("%s: %v\n%s", x.ID, err, read(c.logFile()))
		}
		t.Logf("%s: installed in %.1f s, with its test", x.ID, time.Since(start).Seconds())
		v = c.toolView(&x)
		want(t, x.ID+" is current", v.State == "installed" && v.Installed == v.Latest && !v.Update, v.State, v.Installed, v.Message)
		if old != "" && old != v.Installed {
			want(t, x.ID+" goes back", c.rollback(&x, quiet) == nil && c.toolView(&x).Installed == old && c.toolView(&x).State == "installed", c.toolView(&x).Message)
			want(t, x.ID+" and forward again", c.install(context.Background(), &x, c.offered(&x, old), false, quiet) == nil && c.toolView(&x).Installed == v.Installed)
		}
		for p, s := range before {
			want(t, "kept "+filepath.Base(p), read(p) == s)
		}
		t.Logf("%s: %d settings files unchanged", x.ID, len(before))
	}
	want(t, "nothing left in staging", clean(c))
}
