package api

import (
	"errors"
	"strings"
	"testing"

	"zero2dev/internal/hosts"
)

// fakeHosts is a hosts file in memory that can be written only after Grant, as on Windows.
type fakeHosts struct {
	content   []byte
	granted   bool
	grantErr  error
	grants    int
	revokes   int
	supported bool
}

func (f *fakeHosts) Supported() bool       { return f.supported }
func (f *fakeHosts) Path() string          { return `C:\Windows\System32\drivers\etc\hosts` }
func (f *fakeHosts) Read() ([]byte, error) { return append([]byte(nil), f.content...), nil }
func (f *fakeHosts) CanWrite() bool        { return f.granted }
func (f *fakeHosts) Write(b []byte) error  { f.content = append([]byte(nil), b...); return nil }
func (f *fakeHosts) Grant() error {
	f.grants++
	if f.grantErr != nil {
		return f.grantErr
	}
	f.granted = true
	return nil
}
func (f *fakeHosts) Revoke() error { f.revokes++; f.granted = false; return nil }

func TestHostsRoutesWithoutAManagerAnswer501(t *testing.T) {
	e := newEnv(t)
	for _, c := range [][2]string{{"GET", "/api/hosts"}, {"POST", "/api/hosts/enable"}, {"POST", "/api/hosts/disable"}} {
		if code := e.errCode(c[0], c[1], nil, 501); code != "not_supported" {
			t.Fatalf("%v: %s", c, code)
		}
	}
}

func TestHostsEnableWritesTheBlockAndDisableIsTheUndo(t *testing.T) {
	e := newEnv(t)
	fake := &fakeHosts{supported: true, content: []byte("127.0.0.1 localhost\r\n")}
	e.srv.Hosts = hosts.New(e.home, e.srv.Store, fake, e.hub)
	e.srv.Sites.Hosts = e.srv.Hosts
	root := t.TempDir()
	var site struct{ ID string }
	e.do("POST", "/api/sites", map[string]any{"name": "Shop", "domain": "shop.test", "type": "static", "root": root, "enabled": true}, &site)
	e.do("POST", "/api/sites/"+site.ID+"/enable", nil, nil)

	var st hosts.Status
	e.do("GET", "/api/hosts", nil, &st)
	if !st.Supported || st.Enabled || st.Writable || len(st.Wanted) != 1 || st.Wanted[0] != "shop.test" || len(st.Entries) != 0 {
		t.Fatalf("before: %+v", st)
	}
	if resp := e.do("POST", "/api/hosts/enable", nil, &st); resp.StatusCode != 200 {
		t.Fatalf("enable: %d", resp.StatusCode)
	}
	if !st.Enabled || !st.Writable || len(st.Entries) != 1 || st.Entries[0] != "shop.test" || fake.grants != 1 {
		t.Fatalf("after enable: %+v grants=%d", st, fake.grants)
	}
	if !strings.Contains(string(fake.content), "127.0.0.1 shop.test") || !strings.HasPrefix(string(fake.content), "127.0.0.1 localhost") {
		t.Fatalf("%q", fake.content)
	}
	// a site change reaches the file through Regenerate
	var other struct{ ID string }
	e.do("POST", "/api/sites", map[string]any{"name": "Api", "domain": "api.shop.test", "type": "static", "root": root}, &other)
	e.do("POST", "/api/sites/"+other.ID+"/enable", nil, nil)
	if !strings.Contains(string(fake.content), "127.0.0.1 api.shop.test") {
		t.Fatalf("a new site is in the file: %q", fake.content)
	}
	// the Settings page echoes hostsEnabled back on Save: that is accepted and does not change it
	var cur map[string]any
	e.do("GET", "/api/settings", nil, &cur)
	if cur["hostsEnabled"] != true {
		t.Fatalf("settings carry it: %v", cur["hostsEnabled"])
	}
	cur["hostsEnabled"] = false
	if resp := e.do("PUT", "/api/settings", cur, nil); resp.StatusCode != 200 {
		t.Fatalf("save: %d", resp.StatusCode)
	}
	e.do("GET", "/api/hosts", nil, &st)
	if !st.Enabled {
		t.Fatal("only the hosts routes change it")
	}
	// undo
	if resp := e.do("POST", "/api/hosts/disable", nil, &st); resp.StatusCode != 200 || st.Enabled || st.Writable {
		t.Fatalf("disable: %d %+v", resp.StatusCode, st)
	}
	if string(fake.content) != "127.0.0.1 localhost\r\n" || fake.revokes != 1 {
		t.Fatalf("%q revokes=%d", fake.content, fake.revokes)
	}
}

func TestHostsEnableRefusedAtThePromptIsA409WithTheReason(t *testing.T) {
	e := newEnv(t)
	e.srv.Hosts = hosts.New(e.home, e.srv.Store, &fakeHosts{supported: true, grantErr: errors.New("you said no at the Windows prompt, so nothing was changed")}, e.hub)
	var body struct {
		Error struct{ Message string }
	}
	if resp := e.do("POST", "/api/hosts/enable", nil, &body); resp.StatusCode != 409 || !strings.Contains(body.Error.Message, "you said no") {
		t.Fatalf("%d %+v", resp.StatusCode, body)
	}
	var cur map[string]any
	e.do("GET", "/api/settings", nil, &cur)
	if cur["hostsEnabled"] != false {
		t.Fatal("still off")
	}
}
