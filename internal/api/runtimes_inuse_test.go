package api

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"zero2dev/internal/model"
	"zero2dev/internal/store"
)

// A runtime whose program a service is running is not removed, and not offered to be ended either.
func TestRuntimeInUseByAServiceIsKept(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("only Windows keeps a running program's file")
	}
	e := newEnv(t)
	self, err := os.ReadFile(os.Args[0])
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(e.srv.Runtimes.Bin, "node-1")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(dir, "node.exe")
	if err := os.WriteFile(exe, self, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := e.srv.Store.Update(func(d *store.Data) error {
		d.Runtimes = append(d.Runtimes, model.Runtime{ID: "rt_node", Kind: "node", Name: "Node 1", Version: "1.0.0", Source: "installed", Binary: exe})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var sv model.Service
	e.do("POST", "/api/services", map[string]any{
		"name": "helper", "kind": "custom", "command": exe, "args": []string{"-test.run=^$"},
		"cwd": t.TempDir(), "env": map[string]string{"Z2D_HELPER": "idle"},
	}, &sv)
	e.do("POST", "/api/services/"+sv.ID+"/start", nil, nil)
	defer e.do("POST", "/api/services/"+sv.ID+"/stop", nil, nil)
	for end := time.Now().Add(10 * time.Second); len(e.sup.RunningPIDs(sv.ID)) == 0; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("the service did not start")
		}
	}

	var er struct {
		Error struct{ Code, Message string }
	}
	resp := e.do("DELETE", "/api/runtimes/rt_node?stopProcesses=1", nil, &er)
	if resp.StatusCode != 409 || er.Error.Code != "conflict" || !strings.Contains(er.Error.Message, "service helper") {
		t.Fatalf("%d %+v", resp.StatusCode, er)
	}
	if _, err := os.Stat(exe); err != nil {
		t.Fatal(err)
	}
}
