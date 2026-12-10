package installer

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zero2dev/internal/fsutil"
	"zero2dev/internal/kinds"
)

// A data folder as Vite+ made it somewhere else: the shim and the junction name the old place.
func movedVitePlus(t *testing.T, home string) (vpHome, verDir string) {
	t.Helper()
	vpHome = kinds.VitePlusHome(home)
	verDir = filepath.Join(vpHome, "1.7.0")
	for _, d := range []string{filepath.Join(verDir, "bin"), filepath.Join(vpHome, "bin")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(verDir, "bin", "vp.exe"), []byte("vp"), 0o755); err != nil {
		t.Fatal(err)
	}
	// the old place: a real folder elsewhere (the junction of the old PC, as it is after a copy)
	old := filepath.Join(t.TempDir(), "old-pc", "z2d", "data", "vite-plus")
	if err := os.MkdirAll(filepath.Join(old, "1.7.0"), 0o755); err != nil {
		t.Fatal(err)
	}
	shim := "vite-plus-shim-v1\nlayout=single-root\ndata=" + old + "\ncache=" + filepath.Join(old, "cache") + "\n"
	if err := os.WriteFile(filepath.Join(vpHome, "bin", "vp.shim"), []byte(shim), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := fsutil.Junction(filepath.Join(vpHome, "current"), filepath.Join(old, "1.7.0")); err != nil {
		t.Skipf("no link rights on this account: %v", err)
	}
	return vpHome, verDir
}

func TestRepairVitePlusAfterTheFolderMoved(t *testing.T) {
	home := t.TempDir()
	vpHome, verDir := movedVitePlus(t, home)
	if !VitePlusNeedsRepair(home) {
		t.Fatal("a shim that names another place needs a repair")
	}
	in := &Installer{home: home, log: &fileLog{path: filepath.Join(home, "logs", "installer.log")}}
	var gotProgram string
	var gotArgs, gotEnv []string
	in.Run = func(_ context.Context, program string, args, env []string, dir string, onLine func(string)) error {
		gotProgram, gotArgs, gotEnv = program, args, env
		// what `vp env setup --refresh` does: the shim now names this place
		return os.WriteFile(filepath.Join(vpHome, "bin", "vp.shim"), []byte("vite-plus-shim-v1\nlayout=single-root\ndata="+vpHome+"\n"), 0o644)
	}
	fixed, err := in.RepairVitePlus(context.Background())
	if err != nil || !fixed {
		t.Fatalf("fixed=%v err=%v", fixed, err)
	}
	if gotProgram != filepath.Join(verDir, "bin", "vp.exe") || strings.Join(gotArgs, " ") != "env setup --refresh" {
		t.Fatalf("ran %s %v", gotProgram, gotArgs)
	}
	for _, want := range []string{"VP_HOME=" + vpHome, "VP_SELF_SETUP_NO_MODIFY_PATH=1", "CI=true", "VP_NO_UPDATE_CHECK=1"} {
		found := false
		for _, kv := range gotEnv {
			found = found || kv == want
		}
		if !found {
			t.Errorf("%s missing from %v", want, gotEnv)
		}
	}
	if tgt, ok := fsutil.LinkTarget(filepath.Join(vpHome, "current")); !ok || !fsutil.SamePath(tgt, verDir) {
		t.Fatalf("current points at %q, want %q", tgt, verDir)
	}
	if VitePlusNeedsRepair(home) {
		t.Fatal("repaired")
	}
	// a second start does nothing
	in.Run = func(context.Context, string, []string, []string, string, func(string)) error {
		t.Fatal("nothing to repair, nothing to run")
		return nil
	}
	if fixed, err := in.RepairVitePlus(context.Background()); fixed || err != nil {
		t.Fatalf("second start: fixed=%v err=%v", fixed, err)
	}
}

func TestRepairVitePlusLeavesAnAbsentOrHealthyFolderAlone(t *testing.T) {
	home := t.TempDir()
	in := &Installer{home: home, log: &fileLog{path: filepath.Join(home, "logs", "installer.log")}}
	in.Run = func(context.Context, string, []string, []string, string, func(string)) error {
		t.Fatal("must not run")
		return nil
	}
	if fixed, err := in.RepairVitePlus(context.Background()); fixed || err != nil {
		t.Fatalf("no Vite+: fixed=%v err=%v", fixed, err)
	}
	// set up and in place: the shim names this folder, the junction points inside it
	vpHome := kinds.VitePlusHome(home)
	ver := filepath.Join(vpHome, "1.7.0")
	if err := os.MkdirAll(filepath.Join(vpHome, "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(ver, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(vpHome, "bin", "vp.shim"), []byte("vite-plus-shim-v1\ndata="+vpHome+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := fsutil.Junction(filepath.Join(vpHome, "current"), ver); err != nil {
		t.Skipf("no link rights: %v", err)
	}
	if fixed, err := in.RepairVitePlus(context.Background()); fixed || err != nil {
		t.Fatalf("healthy: fixed=%v err=%v", fixed, err)
	}
}

func TestVersionLessIsNumeric(t *testing.T) {
	if !versionLess("1.7.0", "1.10.0") || versionLess("1.10.0", "1.7.0") || !versionLess("1.7.0", "1.8.0") {
		t.Fatal("1.7.0 < 1.8.0 < 1.10.0")
	}
}
