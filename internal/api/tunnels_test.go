package api

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"zero2dev/internal/model"
	"zero2dev/internal/store"
	"zero2dev/internal/tunnel"
)

type apiProc struct {
	once sync.Once
	done chan struct{}
}

func (p *apiProc) Stop()                 { p.once.Do(func() { close(p.done) }) }
func (p *apiProc) Done() <-chan struct{} { return p.done }
func (p *apiProc) Err() error            { return nil }

func TestTunnelRoutesWithoutAManagerAnswer501(t *testing.T) {
	e := newEnv(t)
	for _, c := range [][2]string{{"GET", "/api/tunnels"}, {"POST", "/api/sites/x/share"}, {"DELETE", "/api/sites/x/share"}} {
		if code := e.errCode(c[0], c[1], nil, 501); code != "not_supported" {
			t.Fatalf("%v: %s", c, code)
		}
	}
}

func TestShareASiteStartsAndStopsATunnel(t *testing.T) {
	e := newEnv(t)
	var emit func(string)
	var args []string
	m := tunnel.New(e.home, e.srv.Store, e.hub)
	m.Run = func(program string, a, _ []string, dir string, onLine func(string)) (tunnel.Proc, error) {
		args, emit = a, onLine
		return &apiProc{done: make(chan struct{})}, nil
	}
	e.srv.Tunnels = m
	e.srv.Sites.Tunnels = m // as main.go does: a site that goes off ends its tunnel

	root := t.TempDir()
	var site struct{ ID string }
	e.do("POST", "/api/sites", map[string]any{"name": "Demo", "domain": "demo.localhost", "type": "static", "root": root}, &site)
	e.do("POST", "/api/sites/"+site.ID+"/enable", nil, nil)

	// no cloudflared yet: 409 with the way forward
	var body struct{ Error struct{ Message string } }
	if resp := e.do("POST", "/api/sites/"+site.ID+"/share", map[string]any{"hours": 2}, &body); resp.StatusCode != 409 || !strings.Contains(body.Error.Message, "Install cloudflared") {
		t.Fatalf("%d %+v", resp.StatusCode, body)
	}
	bin := filepath.Join(e.home, "bin", "cloudflared.exe")
	_ = os.MkdirAll(filepath.Dir(bin), 0o755)
	_ = os.WriteFile(bin, []byte("x"), 0o755)
	_ = e.srv.Store.Update(func(d *store.Data) error {
		d.Runtimes = append(d.Runtimes, model.Runtime{ID: "rt_cf", Kind: "cloudflared", Version: "2026.12.0", Binary: bin, Default: true})
		return nil
	})

	var tn tunnel.Tunnel
	if resp := e.do("POST", "/api/sites/"+site.ID+"/share", map[string]any{"hours": 2}, &tn); resp.StatusCode != 200 || tn.State != "starting" || tn.Hours != 2 || tn.Domain != "demo.localhost" {
		t.Fatalf("%d %+v", resp.StatusCode, tn)
	}
	if len(args) == 0 || args[0] != "tunnel" || !strings.Contains(strings.Join(args, " "), "--http-host-header demo.localhost") {
		t.Fatalf("args %v", args)
	}
	emit("INF |  https://calm-fox-77.trycloudflare.com  |")
	var list []tunnel.Tunnel
	e.do("GET", "/api/tunnels", nil, &list)
	if len(list) != 1 || list[0].State != "running" || list[0].URL != "https://calm-fox-77.trycloudflare.com" {
		t.Fatalf("%+v", list)
	}
	// too many hours is a 400; asking again for a shared site answers with the running tunnel
	e.errCode("POST", "/api/sites/"+site.ID+"/share", map[string]any{"hours": 99}, 400)
	var same tunnel.Tunnel
	if resp := e.do("POST", "/api/sites/"+site.ID+"/share", map[string]any{"hours": 3}, &same); resp.StatusCode != 200 || same.URL != tn.URL && same.URL != "https://calm-fox-77.trycloudflare.com" {
		t.Fatalf("again: %d %+v", resp.StatusCode, same)
	}
	if resp := e.do("DELETE", "/api/sites/"+site.ID+"/share", nil, nil); resp.StatusCode != 204 {
		t.Fatalf("stop: %d", resp.StatusCode)
	}
	e.errCode("DELETE", "/api/sites/"+site.ID+"/share", nil, 404)
	// switching the site off ends a tunnel too
	e.do("POST", "/api/sites/"+site.ID+"/share", map[string]any{}, &tn)
	if tn.Hours != 4 {
		t.Fatalf("default hours: %+v", tn)
	}
	e.do("POST", "/api/sites/"+site.ID+"/disable", nil, nil)
	e.do("GET", "/api/tunnels", nil, &list)
	if len(list) != 0 {
		t.Fatalf("a site that is off is not shared: %+v", list)
	}
	e.errCode("POST", "/api/sites/"+site.ID+"/share", nil, 409)
}
