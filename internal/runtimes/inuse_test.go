package runtimes

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
)

// fakeProcs is a process list: Kill takes a program out of it, unless killErr says it cannot.
type fakeProcs struct {
	list    []Process
	killErr error
	killed  []int
}

func (f *fakeProcs) List() []Process { return append([]Process(nil), f.list...) }

func (f *fakeProcs) Kill(pid int, ok func(string) bool) error {
	for i, p := range f.list {
		if p.PID == pid && ok(p.Path) {
			if f.killErr != nil {
				return f.killErr
			}
			f.killed = append(f.killed, pid)
			f.list = append(f.list[:i], f.list[i+1:]...)
			return nil
		}
	}
	return nil
}

// inUseEnv is an installed runtime of two files with one of them running, and a program elsewhere.
func inUseEnv(t *testing.T) (*editorEnv, *fakeProcs, string) {
	t.Helper()
	e := newEditorEnv(t)
	dir := filepath.Join(e.m.Bin, "cloudflared-1")
	exe := filepath.Join(dir, "cloudflared.exe")
	writeFile(t, exe, "exe")
	writeFile(t, filepath.Join(dir, "LICENSE"), "text")
	other := filepath.Join(t.TempDir(), "other.exe")
	writeFile(t, other, "exe")
	e.rt = model.Runtime{ID: "rt_cf", Kind: "cloudflared", Version: "1", Name: "cloudflared 1", Source: "installed", Binary: exe}
	if err := e.m.Add(e.rt); err != nil {
		t.Fatal(err)
	}
	f := &fakeProcs{list: []Process{{PID: 14712, Name: "cloudflared.exe", Path: exe}, {PID: 7, Name: "other.exe", Path: other}}}
	e.m.procs = f
	return e, f, dir
}

func whole(t *testing.T, dir string) {
	t.Helper()
	for _, name := range []string{"cloudflared.exe", "LICENSE"} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Fatalf("something was deleted: %v", err)
		}
	}
}

func code(err error) string {
	var e *apperr.Error
	if errors.As(err, &e) {
		return e.Code
	}
	return ""
}

func TestARunningProgramKeepsItsRuntimeWhole(t *testing.T) {
	e, f, dir := inUseEnv(t)
	err := e.m.Delete(e.rt.ID, false)
	if code(err) != "in_use" || !strings.Contains(err.Error(), "cloudflared.exe (process 14712)") || strings.Contains(err.Error(), "other.exe") {
		t.Fatalf("want in_use naming it: %v", err)
	}
	if len(f.killed) != 0 || len(e.m.st.Snapshot().Runtimes) != 1 {
		t.Fatalf("nothing is ended or forgotten: %v", f.killed)
	}
	whole(t, dir)
}

func TestStopOthersEndsOnlyWhatRunsFromTheFolder(t *testing.T) {
	e, f, dir := inUseEnv(t)
	if err := e.m.Delete(e.rt.ID, true); err != nil {
		t.Fatal(err)
	}
	if len(f.killed) != 1 || f.killed[0] != 14712 {
		t.Fatalf("ended %v", f.killed)
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("folder still there: %v", err)
	}
	if _, err := os.Stat(dir + removingSuffix); !os.IsNotExist(err) {
		t.Fatalf("leftover folder: %v", err)
	}
	if n := len(e.m.st.Snapshot().Runtimes); n != 0 {
		t.Fatalf("%d runtimes left", n)
	}
}

func TestAProgramThatCannotBeStoppedChangesNothing(t *testing.T) {
	e, f, dir := inUseEnv(t)
	f.killErr = errors.New("access is denied")
	err := e.m.Delete(e.rt.ID, true)
	if code(err) != "conflict" || !strings.Contains(err.Error(), "close it yourself") {
		t.Fatalf("%v", err)
	}
	whole(t, dir)
}

func TestWhatZero2DevRunsIsNeverEnded(t *testing.T) {
	e, f, dir := inUseEnv(t)
	e.m.Ours = func(model.Runtime, []Process) string {
		return "cloudflared 1 is sharing shop.localhost: stop sharing first"
	}
	err := e.m.Delete(e.rt.ID, true)
	if code(err) != "conflict" || !strings.Contains(err.Error(), "stop sharing first") || len(f.killed) != 0 {
		t.Fatalf("%v, ended %v", err, f.killed)
	}
	whole(t, dir)
}

func TestCleanRemovedDeletesLeftovers(t *testing.T) {
	e := newEditorEnv(t)
	left := []string{filepath.Join(e.m.Bin, "node-1"+removingSuffix), filepath.Join(e.m.Bin, "adopted", "php-8"+removingSuffix)}
	for _, d := range left {
		writeFile(t, filepath.Join(d, "x"), "x")
	}
	kept := filepath.Join(e.m.Bin, "node-2", "node.exe")
	writeFile(t, kept, "exe")
	e.m.CleanRemoved()
	for _, d := range left {
		if _, err := os.Stat(d); !os.IsNotExist(err) {
			t.Fatalf("still there: %s", d)
		}
	}
	if _, err := os.Stat(kept); err != nil {
		t.Fatal(err)
	}
}
