package api

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"zero2dev/internal/cloudflare"
	"zero2dev/internal/model"
	"zero2dev/internal/runtimes"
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

// pidProc is a cloudflared that has a process id, like the real one.
type pidProc struct {
	*apiProc
	pid int
}

func (p pidProc) PID() int { return p.pid }

func TestConnectorRoutes(t *testing.T) {
	e := newEnv(t)
	for _, c := range [][2]string{{"GET", "/api/tunnel"}, {"PUT", "/api/tunnel"}, {"PUT", "/api/tunnel/token"},
		{"DELETE", "/api/tunnel/token"}, {"POST", "/api/tunnel/start"}, {"POST", "/api/tunnel/stop"}} {
		if code := e.errCode(c[0], c[1], nil, 501); code != "not_supported" {
			t.Fatalf("%v: %s", c, code)
		}
	}
	m := tunnel.New(e.home, e.srv.Store, e.hub)
	m.Run = func(string, []string, []string, string, func(string)) (tunnel.Proc, error) {
		return pidProc{&apiProc{done: make(chan struct{})}, 4321}, nil
	}
	e.srv.Tunnels = m

	var c map[string]any
	e.do("GET", "/api/tunnel", nil, &c)
	for k, want := range map[string]any{"state": "off", "hasToken": false, "keepOn": false, "error": "", "service": "http://127.0.0.1:8080"} {
		if c[k] != want {
			t.Fatalf("%s = %v in %v", k, c[k], c)
		}
	}
	var er struct {
		Error struct{ Code, Message string }
	}
	if resp := e.do("POST", "/api/tunnel/start", nil, &er); resp.StatusCode != 409 || er.Error.Message != "Paste your tunnel token first" {
		t.Fatalf("%d %+v", resp.StatusCode, er)
	}
	if resp := e.do("PUT", "/api/tunnel/token", map[string]any{"token": "nonsense"}, &er); resp.StatusCode != 400 || er.Error.Code != "bad_request" ||
		er.Error.Message != "That is not a tunnel token. Copy it from your tunnel's page in Cloudflare." {
		t.Fatalf("%d %+v", resp.StatusCode, er)
	}
	token := base64.StdEncoding.EncodeToString([]byte(`{"a":"acc","s":"c2VjcmV0","t":"6ff42ae2-765d-4adf-8112-31c55c1551ef"}`))
	c = nil
	if resp := e.do("PUT", "/api/tunnel/token", map[string]any{"token": "cloudflared.exe service install " + token}, &c); resp.StatusCode != 200 || c["hasToken"] != true {
		t.Fatalf("%d %v", resp.StatusCode, c)
	}
	if b, _ := json.Marshal(c); strings.Contains(string(b), token) {
		t.Fatalf("the token is never returned: %s", b)
	}
	if resp := e.do("POST", "/api/tunnel/start", nil, &er); resp.StatusCode != 409 || er.Error.Message != "Install cloudflared on the Runtimes page first" {
		t.Fatalf("%d %+v", resp.StatusCode, er)
	}
	bin := filepath.Join(e.home, "bin", "cloudflared.exe")
	_ = os.MkdirAll(filepath.Dir(bin), 0o755)
	_ = os.WriteFile(bin, []byte("x"), 0o755)
	rt := model.Runtime{ID: "rt_cf", Kind: "cloudflared", Name: "cloudflared 2026", Version: "2026.12.0", Binary: bin, Default: true}
	_ = e.srv.Store.Update(func(d *store.Data) error { d.Runtimes = append(d.Runtimes, rt); return nil })

	e.errCode("PUT", "/api/tunnel", map[string]any{}, 400)
	e.do("PUT", "/api/tunnel", map[string]any{"keepOn": true}, &c)
	if c["keepOn"] != true || c["state"] != "off" {
		t.Fatalf("%v", c)
	}
	e.do("POST", "/api/tunnel/start", nil, &c)
	if c["state"] != "connecting" {
		t.Fatalf("%v", c)
	}
	// the runtime the connector runs from stays
	if why := e.srv.runtimeUse(rt, []runtimes.Process{{PID: 4321, Parent: os.Getpid()}}); !strings.Contains(why, "stop the tunnel first") {
		t.Fatalf("in use: %q", why)
	}
	if why := e.srv.runtimeUse(rt, []runtimes.Process{{PID: 99}}); why != "" {
		t.Fatalf("another program: %q", why)
	}
	e.do("POST", "/api/tunnel/stop", nil, &c)
	if c["state"] != "off" || c["hasToken"] != true {
		t.Fatalf("%v", c)
	}
	e.do("DELETE", "/api/tunnel/token", nil, &c)
	if c["hasToken"] != false || c["keepOn"] != false {
		t.Fatalf("%v", c)
	}
}

func TestSitePublicHostnameRoute(t *testing.T) {
	e := newEnv(t)
	root := t.TempDir()
	var site struct {
		ID, PublicHostname string
	}
	e.do("POST", "/api/sites", map[string]any{"name": "Demo", "domain": "demo.localhost", "type": "static", "root": root}, &site)
	var raw map[string]any
	e.do("PUT", "/api/sites/"+site.ID+"/public", map[string]any{"hostname": "https://shop.example.com/"}, &raw)
	if raw["publicHostname"] != "shop.example.com" || raw["url"] == "" {
		t.Fatalf("%v", raw)
	}
	// a site edit keeps it, and it is not part of the input
	e.do("PUT", "/api/sites/"+site.ID, map[string]any{"name": "Demo 2", "domain": "demo.localhost", "type": "static", "root": root}, &site)
	if site.PublicHostname != "shop.example.com" {
		t.Fatalf("%+v", site)
	}
	e.errCode("PUT", "/api/sites/"+site.ID, map[string]any{"name": "Demo", "domain": "demo.localhost", "type": "static", "root": root, "publicHostname": "x.example.com"}, 400)
	e.errCode("PUT", "/api/sites/"+site.ID+"/public", map[string]any{"hostname": "127.0.0.1"}, 400)
	e.errCode("PUT", "/api/sites/"+site.ID+"/public", map[string]any{}, 400)
	e.errCode("PUT", "/api/sites/nope/public", map[string]any{"hostname": "a.example.com"}, 404)
	e.errCode("POST", "/api/sites", map[string]any{"name": "Two", "domain": "shop.example.com", "type": "static", "root": root}, 409)
	raw = nil
	e.do("PUT", "/api/sites/"+site.ID+"/public", map[string]any{"hostname": ""}, &raw)
	if _, there := raw["publicHostname"]; there {
		t.Fatalf("left out when empty: %v", raw)
	}
}

func TestAPITokenRoutes(t *testing.T) {
	const apiKey = "cf-test-api-token-0123456789abcdefgh"
	e := newEnv(t)
	for _, c := range [][2]string{{"PUT", "/api/tunnel/api-token"}, {"DELETE", "/api/tunnel/api-token"}, {"GET", "/api/tunnel/zones"}} {
		if code := e.errCode(c[0], c[1], nil, 501); code != "not_supported" {
			t.Fatalf("%v: %s", c, code)
		}
	}
	var mu sync.Mutex
	var records []map[string]any
	cf := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		result := any(map[string]any{})
		switch p := r.URL.Path; {
		case p == "/zones":
			result = []any{map[string]any{"id": "z1", "name": "example.com", "account": map[string]any{"id": "acc"}}}
		case strings.HasSuffix(p, "/dns_records") && r.Method == "POST":
			result = map[string]any{"id": "rec1"}
			records = append(records, nil)
		case strings.HasSuffix(p, "/dns_records"):
			result = []any{}
		case strings.HasSuffix(p, "/cfd_tunnel") && r.Method == "GET":
			result = []any{}
		case strings.HasSuffix(p, "/cfd_tunnel"):
			result = map[string]any{"id": "6ff42ae2-765d-4adf-8112-31c55c1551ef"}
		case strings.HasSuffix(p, "/token"):
			result = "tunnel-token"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "result": result})
	}))
	t.Cleanup(cf.Close)
	m := tunnel.New(e.home, e.srv.Store, e.hub)
	m.Run = func(string, []string, []string, string, func(string)) (tunnel.Proc, error) {
		return &apiProc{done: make(chan struct{})}, nil
	}
	m.Cloudflare = func(token string) *cloudflare.Client {
		c := cloudflare.New(token)
		c.BaseURL = cf.URL
		return c
	}
	m.Sites = e.srv.Sites
	e.srv.Tunnels = m
	e.srv.Sites.Tunnels = m
	t.Cleanup(m.Wait)

	e.errCode("GET", "/api/tunnel/zones", nil, 409)
	e.errCode("PUT", "/api/tunnel/api-token", map[string]any{"token": "nope"}, 400)
	var c map[string]any
	if resp := e.do("PUT", "/api/tunnel/api-token", map[string]any{"token": apiKey}, &c); resp.StatusCode != 200 {
		t.Fatalf("%d %v", resp.StatusCode, c)
	}
	for k, want := range map[string]any{"state": "off", "mode": "api", "hasToken": false, "hasApiToken": true, "keepOn": false, "error": ""} {
		if c[k] != want {
			t.Fatalf("%s = %v in %v", k, c[k], c)
		}
	}
	if b, _ := json.Marshal(c); strings.Contains(string(b), apiKey) {
		t.Fatalf("the API token is never returned: %s", b)
	}
	var zones []map[string]string
	e.do("GET", "/api/tunnel/zones", nil, &zones)
	if len(zones) != 1 || zones[0]["name"] != "example.com" {
		t.Fatalf("%v", zones)
	}

	var site struct{ ID, PublicHostname string }
	e.do("POST", "/api/sites", map[string]any{"name": "Demo", "domain": "demo.localhost", "type": "static", "root": t.TempDir()}, &site)
	e.errCode("PUT", "/api/sites/"+site.ID+"/public", map[string]any{"hostname": "shop.elsewhere.net"}, 409)
	if resp := e.do("PUT", "/api/sites/"+site.ID+"/public", map[string]any{"hostname": "shop.example.com"}, &site); resp.StatusCode != 200 || site.PublicHostname != "shop.example.com" {
		t.Fatalf("%d %+v", resp.StatusCode, site)
	}
	mu.Lock()
	made := len(records)
	mu.Unlock()
	if made != 1 {
		t.Fatalf("%d records made", made)
	}

	// Cloudflare gone: 502 upstream, and nothing changes; forget works without it
	m.Wait()
	cf.Close()
	if code := e.errCode("PUT", "/api/sites/"+site.ID+"/public", map[string]any{"hostname": ""}, 502); code != "upstream" {
		t.Fatal(code)
	}
	if code := e.errCode("DELETE", "/api/tunnel/api-token", nil, 502); code != "upstream" {
		t.Fatal(code)
	}
	c = nil
	e.do("DELETE", "/api/tunnel/api-token?forget=true", nil, &c)
	if c["mode"] != "token" || c["hasApiToken"] != false || c["state"] != "off" {
		t.Fatalf("%v", c)
	}
}
