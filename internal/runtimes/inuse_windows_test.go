//go:build windows

package runtimes

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"zero2dev/internal/fsutil"
	"zero2dev/internal/model"
)

// TestSleepHelper is the program the test below runs from a runtime's folder (it does nothing otherwise).
func TestSleepHelper(t *testing.T) {
	if os.Getenv("Z2D_SLEEP") == "1" {
		time.Sleep(time.Minute)
	}
}

// The real system: a program started through a linked folder is found and ended.
func TestARealProgramRunningThroughALink(t *testing.T) {
	e := newEditorEnv(t)
	dir := filepath.Join(e.m.Bin, "tool-1")
	self, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(dir, "tool.exe")
	writeFile(t, exe, string(self))
	writeFile(t, filepath.Join(dir, "LICENSE"), "text")
	link := filepath.Join(t.TempDir(), "linked-bin")
	if err := fsutil.Junction(link, e.m.Bin); err != nil {
		t.Fatal(err)
	}
	rt := model.Runtime{ID: "rt_tool", Kind: "cloudflared", Version: "1", Name: "tool 1", Source: "installed", Binary: exe}
	if err := e.m.Add(rt); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(filepath.Join(link, "tool-1", "tool.exe"), "-test.run=^TestSleepHelper$")
	cmd.Env = append(os.Environ(), "Z2D_SLEEP=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	ended := make(chan struct{})
	go func() { _ = cmd.Wait(); close(ended) }()
	defer func() { _ = cmd.Process.Kill(); <-ended }()

	err = e.m.Delete(rt.ID, false)
	if code(err) != "in_use" {
		t.Fatalf("want in_use, got %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "LICENSE")); err != nil {
		t.Fatalf("something was deleted: %v", err)
	}
	if err := e.m.Delete(rt.ID, true); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ended:
	case <-time.After(5 * time.Second):
		t.Fatal("the program still runs")
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("folder still there: %v", err)
	}
}
