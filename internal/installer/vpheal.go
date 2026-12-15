package installer

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"zero2dev/internal/fsutil"
	"zero2dev/internal/kinds"
)

// Vite+ writes absolute paths into its data folder: the `current` junction (to the version
// folder), bin\vp.shim and the other .shim files (data=, cache=, bin=), and the env and vp.ps1
// scripts. Zero2Dev is portable, so after the folder was moved or copied (another drive, another
// PC) all of them point at a place that is gone and `vp` answers "vp.exe is missing; run `vp env
// setup`". RepairVitePlus makes them right again. Checked on Windows 11 (a moved data folder): the
// shims alone do not repair themselves (the shim in bin\ only follows the stale path), but
// `<version>\bin\vp.exe env setup --refresh`, run directly with VP_HOME set after the junction
// was made again, rewrites every shim and script for the new place.

// shimData returns the data= line of bin\vp.shim ("" when there is none).
func shimData(vpHome string) string {
	f, err := os.Open(filepath.Join(vpHome, "bin", "vp.shim"))
	if err != nil {
		return ""
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if v, ok := strings.CutPrefix(strings.TrimSpace(sc.Text()), "data="); ok {
			return v
		}
	}
	return ""
}

// vitePlusVersionDir picks the version folder `current` should point at: the folder its old
// target names when it exists below vpHome, else the highest numbered folder.
func vitePlusVersionDir(vpHome string) string {
	if t, ok := fsutil.LinkTarget(filepath.Join(vpHome, "current")); ok {
		// the old target may be a path of another PC: only its last element is meaningful
		name := filepath.Base(strings.ReplaceAll(t, `\`, "/"))
		if st, err := os.Stat(filepath.Join(vpHome, name)); err == nil && st.IsDir() && name != "." {
			return filepath.Join(vpHome, name)
		}
	}
	entries, err := os.ReadDir(vpHome)
	if err != nil {
		return ""
	}
	var vers []string
	for _, e := range entries {
		if e.IsDir() && e.Name() != "" && e.Name()[0] >= '0' && e.Name()[0] <= '9' {
			if _, err := os.Stat(filepath.Join(vpHome, e.Name(), "bin", "vp.exe")); err == nil {
				vers = append(vers, e.Name())
			}
		}
	}
	if len(vers) == 0 {
		return ""
	}
	sort.Slice(vers, func(i, j int) bool { return versionLess(vers[j], vers[i]) }) // highest first
	return filepath.Join(vpHome, vers[0])
}

// versionLess compares dotted numbers (1.8.0 > 1.7.0 > 1.10.0 is wrong as text, right here).
func versionLess(a, b string) bool {
	as, bs := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(as) && i < len(bs); i++ {
		var x, y int
		fmt.Sscanf(as[i], "%d", &x)
		fmt.Sscanf(bs[i], "%d", &y)
		if x != y {
			return x < y
		}
	}
	return len(as) < len(bs)
}

// VitePlusNeedsRepair says whether the Vite+ data folder (if there is one) holds paths of
// another place.
func VitePlusNeedsRepair(home string) bool {
	vpHome := kinds.VitePlusHome(home)
	data := shimData(vpHome)
	if data == "" {
		return false // not set up here (or nothing of Vite+ at all)
	}
	if !fsutil.SamePath(data, vpHome) {
		return true
	}
	if t, ok := fsutil.LinkTarget(filepath.Join(vpHome, "current")); ok {
		return !fsutil.SamePath(filepath.Dir(strings.TrimRight(t, `\/`)), vpHome)
	}
	return true // no junction (a copy turned it into nothing)
}

// RepairVitePlus makes a Vite+ data folder that was moved or copied work at its new place. It
// reports whether it changed anything. It is cheap (two small files are read) when nothing is
// wrong, so the daemon calls it at every start.
func (in *Installer) RepairVitePlus(ctx context.Context) (bool, error) {
	if !VitePlusNeedsRepair(in.home) {
		return false, nil
	}
	vpHome := kinds.VitePlusHome(in.home)
	verDir := vitePlusVersionDir(vpHome)
	if verDir == "" {
		return false, fmt.Errorf("Vite+ in %s has no version folder to point at; install it again from the Runtimes page", vpHome)
	}
	program := filepath.Join(verDir, "bin", "vp.exe")
	if _, err := os.Stat(program); err != nil {
		return false, fmt.Errorf("%s is missing; install Vite+ again from the Runtimes page", program)
	}
	current := filepath.Join(vpHome, "current")
	if _, err := os.Lstat(current); err == nil {
		if err := os.Remove(current); err != nil { // a junction or link; never a recursive delete
			return false, fmt.Errorf("could not replace %s: %v", current, err)
		}
	}
	if err := fsutil.Junction(current, verDir); err != nil {
		return false, fmt.Errorf("could not link %s to %s: %v", current, verDir, err)
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	run := in.Run
	if run == nil {
		run = runExe
	}
	var last []string
	err := run(ctx, program, []string{"env", "setup", "--refresh"}, vitePlusSetupEnv(in.home), filepath.Dir(program), func(l string) {
		in.log.printf("vp-repair", "| %s", l)
		last = append(last, l)
	})
	if err != nil {
		return true, fmt.Errorf("vp env setup --refresh failed: %v", err)
	}
	if d := shimData(vpHome); !fsutil.SamePath(d, vpHome) {
		return true, fmt.Errorf("Vite+ still points at %q after the repair", d)
	}
	in.log.printf("vp-repair", "Vite+ data folder repaired for %s", vpHome)
	return true, nil
}
