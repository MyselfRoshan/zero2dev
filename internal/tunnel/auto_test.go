package tunnel

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/cloudflare"
	"zero2dev/internal/sites"
	"zero2dev/internal/store"
)

const apiKey = "cf-test-api-token-0123456789abcdefgh"

type cfRecord struct {
	ID      string `json:"id"`
	Zone    string `json:"-"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Proxied bool   `json:"proxied"`
	Comment string `json:"comment"`
}

type cfTunnel struct {
	name    string
	account string
	deleted bool
	ingress []string // "hostname>service", the catch-all as ">http_status:404"
}

// fakeCF is as much of Cloudflare's API as Zero2Dev uses. Its lists have one item a page.
type fakeCF struct {
	mu       sync.Mutex
	srv      *httptest.Server
	zones    []map[string]any
	tunnels  map[string]*cfTunnel
	records  []cfRecord
	n        int
	changes  []string          // every request that is not a GET
	fail     map[string]string // "METHOD substring of the path" -> the message of a 500 answer
	noTunnel bool              // the token lacks the tunnel permission
	loose    bool              // the name filter is ignored
	down     bool
}

func zone(id, name, account string) map[string]any {
	return map[string]any{"id": id, "name": name, "status": "active", "account": map[string]any{"id": account, "name": account}}
}

func newFakeCF(t *testing.T) *fakeCF {
	f := &fakeCF{
		zones:   []map[string]any{zone("z1", "example.com", "acc1"), zone("z2", "second.net", "acc1"), zone("z3", "other.org", "acc2")},
		tunnels: map[string]*cfTunnel{}, fail: map[string]string{},
	}
	f.srv = httptest.NewServer(f)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeCF) client(token string) *cloudflare.Client {
	c := cloudflare.New(token)
	f.mu.Lock()
	defer f.mu.Unlock()
	c.BaseURL = f.srv.URL + "/client/v4"
	if f.down {
		c.BaseURL = "http://127.0.0.1:1/client/v4"
	}
	c.Timeout = 5 * time.Second
	return c
}

func (f *fakeCF) set(fn func()) { f.mu.Lock(); defer f.mu.Unlock(); fn() }

func reply(w http.ResponseWriter, result any, page, pages int) {
	_ = json.NewEncoder(w).Encode(map[string]any{"success": true, "errors": []any{}, "result": result,
		"result_info": map[string]int{"page": page, "total_pages": pages}})
}

func refuse(w http.ResponseWriter, status, code int, msg string) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"success": false, "errors": []any{map[string]any{"code": code, "message": msg}}})
}

func page[T any](w http.ResponseWriter, r *http.Request, all []T) {
	n, _ := strconv.Atoi(r.URL.Query().Get("page"))
	n = max(n, 1)
	got := []T{}
	if n <= len(all) {
		got = append(got, all[n-1])
	}
	reply(w, got, n, len(all))
}

var (
	cfTunnelRE = regexp.MustCompile(`^/client/v4/accounts/([^/]+)/cfd_tunnel(?:/([^/]+))?(?:/(token|configurations|connections))?$`)
	cfDNSRE    = regexp.MustCompile(`^/client/v4/zones/([^/]+)/dns_records(?:/([^/]+))?$`)
)

func (f *fakeCF) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer "+apiKey && r.Header.Get("Authorization") != "Bearer "+apiKey+"-new" {
		refuse(w, 403, 9109, "Invalid access token")
		return
	}
	path := r.URL.Path
	if r.Method != http.MethodGet {
		f.changes = append(f.changes, r.Method+" "+strings.TrimPrefix(path, "/client/v4"))
	}
	for k, msg := range f.fail {
		method, sub, _ := strings.Cut(k, " ")
		if method == r.Method && strings.Contains(path, sub) {
			refuse(w, 500, 1000, msg)
			return
		}
	}
	if path == "/client/v4/zones" {
		page(w, r, f.zones)
		return
	}
	if m := cfDNSRE.FindStringSubmatch(path); m != nil {
		zoneID, id := m[1], m[2]
		switch r.Method {
		case http.MethodGet:
			var got []cfRecord
			for _, rec := range f.records {
				if rec.Zone == zoneID && (f.loose || rec.Name == r.URL.Query().Get("name.exact")) {
					got = append(got, rec)
				}
			}
			page(w, r, got)
		case http.MethodPost:
			var rec cfRecord
			_ = json.NewDecoder(r.Body).Decode(&rec)
			f.n++
			rec.ID, rec.Zone = fmt.Sprintf("rec%d", f.n), zoneID
			f.records = append(f.records, rec)
			reply(w, rec, 1, 1)
		case http.MethodDelete:
			i := slices.IndexFunc(f.records, func(rec cfRecord) bool { return rec.ID == id && rec.Zone == zoneID })
			if i < 0 {
				refuse(w, 404, 81044, "Record does not exist.")
				return
			}
			f.records = slices.Delete(f.records, i, i+1)
			reply(w, map[string]string{"id": id}, 1, 1)
		}
		return
	}
	m := cfTunnelRE.FindStringSubmatch(path)
	if m == nil {
		refuse(w, 404, 7003, "no such route")
		return
	}
	account, id, sub := m[1], m[2], m[3]
	if f.noTunnel {
		refuse(w, 403, 10000, "Authentication error")
		return
	}
	if id == "" {
		if r.Method == http.MethodGet {
			reply(w, []any{}, 1, 0)
			return
		}
		var in struct {
			Name   string `json:"name"`
			Source string `json:"config_src"`
		}
		_ = json.NewDecoder(r.Body).Decode(&in)
		if in.Source != "cloudflare" || !regexp.MustCompile(`^zero2dev-[0-9a-f]{6}$`).MatchString(in.Name) {
			refuse(w, 400, 1, "bad tunnel "+in.Name)
			return
		}
		f.n++
		id = fmt.Sprintf("00000000-0000-0000-0000-%012d", f.n)
		f.tunnels[id] = &cfTunnel{name: in.Name, account: account}
		reply(w, map[string]string{"id": id}, 1, 1)
		return
	}
	t := f.tunnels[id]
	if t == nil || t.account != account {
		refuse(w, 404, 1003, "Tunnel not found")
		return
	}
	switch {
	case sub == "" && r.Method == http.MethodGet:
		out := map[string]any{"id": id, "deleted_at": nil}
		if t.deleted {
			out["deleted_at"] = "2026-12-01T00:00:00Z"
		}
		reply(w, out, 1, 1)
		return
	case t.deleted:
		refuse(w, 404, 1003, "Tunnel not found")
	case sub == "token":
		reply(w, token("secret of "+id+" ................"), 1, 1)
	case sub == "configurations":
		var in struct {
			Config struct {
				Ingress []struct{ Hostname, Service string } `json:"ingress"`
			} `json:"config"`
		}
		_ = json.NewDecoder(r.Body).Decode(&in)
		t.ingress = nil
		for _, rule := range in.Config.Ingress {
			t.ingress = append(t.ingress, rule.Hostname+">"+rule.Service)
		}
		reply(w, map[string]any{}, 1, 1)
	case sub == "connections":
		reply(w, nil, 1, 1)
	case r.Method == http.MethodDelete:
		t.deleted = true
		reply(w, map[string]string{"id": id}, 1, 1)
	}
}

type siteSup struct{}

func (siteSup) State(string) string   { return "stopped" }
func (siteSup) Restart(string) error  { return nil }
func (siteSup) StopWait(string) error { return nil }
func (siteSup) Start(string) error    { return nil }

type quiet struct{}

func (quiet) Publish(string, any) {}

type autoEnv struct {
	*connEnv
	cf    *fakeCF
	sites *sites.Manager
}

func autoSetup(t *testing.T) *autoEnv {
	t.Helper()
	a := &autoEnv{connEnv: connSetup(t), cf: newFakeCF(t)}
	a.sites = sites.New(a.home, a.st, quiet{}, siteSup{})
	a.sites.Tunnels = a.m // as main.go does
	a.m.Sites = a.sites
	a.m.Cloudflare = a.cf.client
	t.Cleanup(a.m.Wait)
	return a
}

// ready is autoSetup with the API token saved.
func ready(t *testing.T) *autoEnv {
	t.Helper()
	a := autoSetup(t)
	if _, err := a.m.SetAPIToken(apiKey); err != nil {
		t.Fatal(err)
	}
	return a
}

func (a *autoEnv) publish(t *testing.T, site, name string) {
	t.Helper()
	v, err := a.m.SetPublic(site, name)
	a.m.Wait()
	if err != nil || v.PublicHostname != name {
		t.Fatalf("%s %s: %+v %v", site, name, v, err)
	}
}

func (a *autoEnv) hostname(id string) string {
	for _, s := range a.st.Snapshot().Sites {
		if s.ID == id {
			return s.PublicHostname
		}
	}
	return "no such site"
}

// dns is every record as "name type content".
func (a *autoEnv) dns() []string {
	a.cf.mu.Lock()
	defer a.cf.mu.Unlock()
	out := []string{}
	for _, r := range a.cf.records {
		out = append(out, r.Name+" "+r.Type+" "+r.Content)
	}
	sort.Strings(out)
	return out
}

func (a *autoEnv) state(t *testing.T) apiState {
	t.Helper()
	st, err := a.m.readAPIState()
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func (a *autoEnv) ingress(t *testing.T) []string {
	t.Helper()
	id := a.state(t).Tunnel
	a.cf.mu.Lock()
	defer a.cf.mu.Unlock()
	if x := a.cf.tunnels[id]; x != nil {
		return slices.Clone(x.ingress)
	}
	return nil
}

func rules(port string, names ...string) []string {
	out := []string{}
	for _, n := range names {
		out = append(out, n+">http://127.0.0.1:"+port)
	}
	return append(out, ">http_status:404")
}

func (a *autoEnv) changes() []string {
	a.cf.mu.Lock()
	defer a.cf.mu.Unlock()
	return slices.Clone(a.cf.changes)
}

// cname is the record Zero2Dev makes for name in the present tunnel.
func (a *autoEnv) cname(t *testing.T, name string) string {
	return name + " CNAME " + a.state(t).Tunnel + ".cfargotunnel.com"
}

func wantError(t *testing.T, err error, status int, contains string) {
	t.Helper()
	var ae *apperr.Error
	if !errors.As(err, &ae) || ae.Status != status || !strings.Contains(ae.Message, contains) {
		t.Fatalf("want %d with %q, got %v", status, contains, err)
	}
	if strings.Contains(ae.Message, apiKey) {
		t.Fatalf("the API token is in the error: %v", err)
	}
}

// noSecret checks that the API token is nowhere but in its own file.
func (a *autoEnv) noSecret(t *testing.T) {
	t.Helper()
	b, _ := json.Marshal(a.m.Connector())
	if strings.Contains(string(b), apiKey) {
		t.Fatalf("the status holds the API token: %s", b)
	}
	_ = filepath.Walk(a.home, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && filepath.Base(p) != "api-token" {
			if b, _ := os.ReadFile(p); strings.Contains(string(b), apiKey) {
				t.Errorf("the API token is in %s", p)
			}
		}
		return nil
	})
}

func TestSavingAnAPITokenOnlyReads(t *testing.T) {
	a := autoSetup(t)
	for _, bad := range []string{"", "short", "with a space in it, long enough to pass", "line\nbreak-line-break-line-break"} {
		_, err := a.m.SetAPIToken(bad)
		wantError(t, err, 400, "Cloudflare refused this API token")
	}
	_, err := a.m.SetAPIToken("a-token-cloudflare-does-not-know-0000")
	wantError(t, err, 400, "Cloudflare refused this API token. Copy it again, or make a new one.")
	a.cf.set(func() { a.cf.noTunnel = true })
	_, err = a.m.SetAPIToken(apiKey)
	wantError(t, err, 409, "This token may not manage tunnels. Give it Account: Cloudflare Tunnel: Edit.")
	zones := a.cf.zones
	a.cf.set(func() { a.cf.noTunnel, a.cf.zones = false, nil })
	_, err = a.m.SetAPIToken(apiKey)
	wantError(t, err, 409, "This token can see no domain. Give it Zone: Read and DNS: Edit for your domain.")
	a.cf.set(func() { a.cf.zones, a.cf.down = zones, true })
	_, err = a.m.SetAPIToken(apiKey)
	wantError(t, err, 502, "Cloudflare: could not reach Cloudflare")
	if st := a.m.Connector(); st.Mode != ModeToken || st.HasAPIToken {
		t.Fatalf("nothing is stored after a refusal: %+v", st)
	}
	a.cf.set(func() { a.cf.down = false })

	_, err = a.m.Zones()
	wantError(t, err, 409, "API token")
	st, err := a.m.SetAPIToken(" " + apiKey + "\r\n")
	if err != nil || st.Mode != ModeAPI || !st.HasAPIToken || st.HasToken || st.State != ConnectorOff || st.Error != "" {
		t.Fatalf("%+v %v", st, err)
	}
	got, err := a.m.Zones() // three zones, one a page
	if err != nil || len(got) != 3 || got[0].Name != "example.com" || got[1].Name != "other.org" || got[2].Name != "second.net" {
		t.Fatalf("%v %v", got, err)
	}
	if c := a.changes(); len(c) != 0 {
		t.Fatalf("saving a token changes nothing in Cloudflare: %v", c)
	}
	_, err = a.m.Connect()
	wantError(t, err, 409, "Give a site a public address first")
	a.noSecret(t)
}

func TestAPublicAddressIsMadeInCloudflare(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	st := a.state(t)
	if st.Account != "acc1" || len(a.cf.tunnels) != 1 || st.TunnelToken == "" || len(st.Records) != 1 {
		t.Fatalf("%+v", st)
	}
	if want := []string{a.cname(t, "shop.example.com")}; !slices.Equal(a.dns(), want) {
		t.Fatalf("dns %v", a.dns())
	}
	if r := a.cf.records[0]; !r.Proxied || r.Comment != "Made by Zero2Dev" || r.Zone != "z1" {
		t.Fatalf("%+v", r)
	}
	if !slices.Equal(a.ingress(t), rules("80", "shop.example.com")) {
		t.Fatalf("ingress %v", a.ingress(t))
	}
	// the connector starts with the tunnel's token
	s := a.m.Connector()
	if !s.HasToken || s.State != ConnectorConnecting || len(a.procs) != 1 || !slices.Contains(a.envs[0], "TUNNEL_TOKEN="+st.TunnelToken) {
		t.Fatalf("%+v", s)
	}
	// a second name, on another zone of the same account: the same tunnel
	a.publish(t, "s2", "secure.second.net")
	if len(a.cf.tunnels) != 1 || len(a.procs) != 1 || !slices.Equal(a.ingress(t), rules("80", "secure.second.net", "shop.example.com")) {
		t.Fatalf("%d tunnels, %d programs, %v", len(a.cf.tunnels), len(a.procs), a.ingress(t))
	}
	got, err := a.m.Zones()
	if err != nil || len(got) != 2 {
		t.Fatalf("only the tunnel's account now: %v %v", got, err)
	}
	for _, name := range []string{"x.other.org", "x.unknown.dev", "notexample.com"} {
		_, err := a.m.SetPublic("s3", name)
		wantError(t, err, 409, name+" is not on a domain this API token can manage")
	}
	_, err = a.m.SetPublic("s3", "shop.example.com")
	wantError(t, err, 409, "already the public address")
	_, err = a.m.SetPublic("s3", "not a name")
	wantError(t, err, 400, "public host name")
	// saving the same name again repairs a record the user deleted
	a.cf.set(func() { a.cf.records = a.cf.records[1:] })
	a.publish(t, "s1", "shop.example.com")
	if !slices.Contains(a.dns(), a.cname(t, "shop.example.com")) {
		t.Fatalf("dns %v", a.dns())
	}
	// another name for a site, then none: the records go with them
	a.publish(t, "s1", "new.example.com")
	if want := []string{a.cname(t, "new.example.com"), a.cname(t, "secure.second.net")}; !slices.Equal(a.dns(), want) {
		t.Fatalf("dns %v", a.dns())
	}
	a.publish(t, "s1", "")
	if want := []string{a.cname(t, "secure.second.net")}; !slices.Equal(a.dns(), want) || !slices.Equal(a.ingress(t), rules("80", "secure.second.net")) {
		t.Fatalf("dns %v ingress %v", a.dns(), a.ingress(t))
	}
	if len(a.state(t).Records) != 1 {
		t.Fatalf("%+v", a.state(t))
	}
	a.noSecret(t)
}

func TestARecordThatIsNotZero2DevsIsNeverTouched(t *testing.T) {
	a := ready(t)
	theirs := []cfRecord{
		{ID: "u1", Zone: "z1", Type: "A", Name: "a.example.com", Content: "192.0.2.1"},
		{ID: "u2", Zone: "z1", Type: "AAAA", Name: "aaaa.example.com", Content: "2001:db8::1"},
		{ID: "u3", Zone: "z1", Type: "CNAME", Name: "cname.example.com", Content: "elsewhere.example.net"},
		{ID: "u4", Zone: "z1", Type: "CNAME", Name: "tunnel.example.com", Content: "11111111-1111-1111-1111-111111111111.cfargotunnel.com"},
		{ID: "u5", Zone: "z1", Type: "TXT", Name: "txt.example.com", Content: "v=spf1 -all"},
	}
	a.cf.set(func() { a.cf.records = slices.Clone(theirs) })
	before := a.dns()
	for _, name := range []string{"a.example.com", "aaaa.example.com", "cname.example.com", "tunnel.example.com"} {
		_, err := a.m.SetPublic("s1", name)
		wantError(t, err, 409, name+" already has a DNS record in Cloudflare. Remove it there first, or pick another name.")
	}
	if c := a.changes(); len(c) != 0 || a.hostname("s1") != "" {
		t.Fatalf("a taken name changes nothing: %v %q", c, a.hostname("s1"))
	}
	// even when Cloudflare ignores the name filter, another name's record is not taken for this one
	a.cf.set(func() { a.cf.loose = true })
	a.publish(t, "s1", "shop.example.com")
	a.publish(t, "s1", "")
	if !slices.Equal(a.dns(), before) {
		t.Fatalf("their records: %v", a.dns())
	}
	// a record the user pointed elsewhere afterwards is theirs
	a.publish(t, "s1", "shop.example.com")
	a.cf.set(func() { a.cf.records[len(a.cf.records)-1].Content = "moved.example.net" })
	a.publish(t, "s1", "")
	want := append(slices.Clone(before), "shop.example.com CNAME moved.example.net")
	sort.Strings(want)
	if !slices.Equal(a.dns(), want) {
		t.Fatalf("%v", a.dns())
	}
}

func TestAFailedStepLeavesTheSiteUnchanged(t *testing.T) {
	a := ready(t)
	for _, step := range []string{"POST /cfd_tunnel", "PUT /configurations", "POST /dns_records"} {
		a.cf.set(func() { a.cf.fail = map[string]string{step: "boom " + apiKey} })
		_, err := a.m.SetPublic("s1", "shop.example.com")
		wantError(t, err, 502, "Cloudflare: boom <token>")
		if a.hostname("s1") != "" || len(a.dns()) != 0 || len(a.procs) != 0 {
			t.Fatalf("%s: %q %v", step, a.hostname("s1"), a.dns())
		}
		if in := a.ingress(t); len(in) > 1 {
			t.Fatalf("%s: routes are put back: %v", step, in)
		}
	}
	a.cf.set(func() { a.cf.fail = map[string]string{} })
	a.publish(t, "s1", "shop.example.com")
	if len(a.cf.tunnels) != 1 {
		t.Fatalf("the tunnel of the failed tries is used again: %d", len(a.cf.tunnels))
	}
	// renaming: the old record cannot be deleted, so nothing changes
	old := a.cname(t, "shop.example.com")
	a.cf.set(func() { a.cf.fail = map[string]string{"DELETE /dns_records/" + a.cf.records[0].ID: "not now"} })
	_, err := a.m.SetPublic("s1", "new.example.com")
	wantError(t, err, 502, "not now")
	if a.hostname("s1") != "shop.example.com" || !slices.Equal(a.dns(), []string{old}) || !slices.Equal(a.ingress(t), rules("80", "shop.example.com")) {
		t.Fatalf("%q %v %v", a.hostname("s1"), a.dns(), a.ingress(t))
	}
	if st := a.state(t); len(st.Records) != 1 || st.Records[0].Name != "shop.example.com" {
		t.Fatalf("%+v", st)
	}
	// Cloudflare cannot be reached: removing keeps everything
	a.cf.set(func() { a.cf.fail, a.cf.down = map[string]string{}, true })
	_, err = a.m.SetPublic("s1", "")
	wantError(t, err, 502, "could not reach")
	if a.hostname("s1") != "shop.example.com" || len(a.state(t).Records) != 1 {
		t.Fatalf("%q %+v", a.hostname("s1"), a.state(t))
	}
	a.noSecret(t)
}

func TestADeletedSiteAndANewPortReachCloudflare(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	a.publish(t, "s2", "secure.example.com")
	if err := a.sites.Delete("s1"); err != nil {
		t.Fatal(err)
	}
	a.m.Wait()
	if want := []string{a.cname(t, "secure.example.com")}; !slices.Equal(a.dns(), want) || !slices.Equal(a.ingress(t), rules("80", "secure.example.com")) {
		t.Fatalf("%v %v", a.dns(), a.ingress(t))
	}
	// the http port changes (PUT /api/settings regenerates the site server's configuration)
	_ = a.st.Update(func(d *store.Data) error { d.Settings.ProxyHTTPPort = 8080; return nil })
	_ = a.sites.Regenerate()
	a.m.Wait()
	if !slices.Equal(a.ingress(t), rules("8080", "secure.example.com")) {
		t.Fatalf("%v", a.ingress(t))
	}
	n := len(a.changes())
	_ = a.sites.Regenerate() // nothing new: Cloudflare is left alone
	a.m.Wait()
	if len(a.changes()) != n {
		t.Fatalf("%v", a.changes()[n:])
	}
}

func TestAFailedBackgroundSyncIsShownAndTriedAgain(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	a.cf.set(func() { a.cf.fail = map[string]string{"PUT /configurations": "busy " + apiKey} })
	_ = a.st.Update(func(d *store.Data) error { d.Settings.ProxyHTTPPort = 8080; return nil })
	_ = a.sites.Regenerate()
	a.m.Wait()
	if s := a.m.Connector(); !strings.Contains(s.Error, "Could not update Cloudflare: busy <token>") || a.delays[len(a.delays)-1] != syncFirst {
		t.Fatalf("%+v %v", s, a.delays)
	}
	a.fire() // the retry fails too: a longer wait
	if a.delays[len(a.delays)-1] != 2*syncFirst {
		t.Fatalf("%v", a.delays)
	}
	a.cf.set(func() { a.cf.fail = map[string]string{} })
	a.fire()
	if s := a.m.Connector(); s.Error != "" || !slices.Equal(a.ingress(t), rules("8080", "shop.example.com")) {
		t.Fatalf("%+v %v", s, a.ingress(t))
	}
	a.noSecret(t)
}

func TestATunnelDeletedInCloudflareIsMadeAgain(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	first := a.state(t).Tunnel
	a.cf.set(func() { a.cf.tunnels[first].deleted = true })
	a.publish(t, "s2", "secure.example.com")
	st := a.state(t)
	if st.Tunnel == first || len(st.Former) != 0 {
		t.Fatalf("%+v", st)
	}
	if want := []string{a.cname(t, "secure.example.com"), a.cname(t, "shop.example.com")}; !slices.Equal(a.dns(), want) {
		t.Fatalf("the records move to the new tunnel: %v", a.dns())
	}
	if len(a.procs) != 2 || a.procs[0].stops() != 1 || !slices.Contains(a.envs[1], "TUNNEL_TOKEN="+st.TunnelToken) {
		t.Fatalf("the connector runs the new tunnel: %d programs", len(a.procs))
	}

	// noticed by the connector: cloudflared is refused
	second := st.Tunnel
	a.cf.set(func() { a.cf.tunnels[second].deleted = true })
	for range maxRefusals {
		a.emit(refusal)
	}
	a.m.Wait()
	st = a.state(t)
	if st.Tunnel == second || len(a.procs) != 3 || a.m.Connector().State != ConnectorConnecting {
		t.Fatalf("%+v, %d programs, %+v", st, len(a.procs), a.m.Connector())
	}
	if !slices.Contains(a.dns(), a.cname(t, "shop.example.com")) || !slices.Equal(a.ingress(t), rules("80", "secure.example.com", "shop.example.com")) {
		t.Fatalf("%v %v", a.dns(), a.ingress(t))
	}
	// refused while the tunnel exists: it stays failed, nothing is made
	n := len(a.changes())
	for range maxRefusals {
		a.emit(refusal)
	}
	a.m.Wait()
	if s := a.m.Connector(); s.State != ConnectorFailed || !strings.Contains(s.Error, "the tunnel Zero2Dev made") || len(a.changes()) != n || len(a.procs) != 3 {
		t.Fatalf("%+v %v", s, a.changes()[n:])
	}
}

func TestRemovingANameOfADeletedTunnelKeepsTheOthersWorking(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	a.publish(t, "s2", "secure.example.com")
	first := a.state(t).Tunnel
	a.cf.set(func() { a.cf.tunnels[first].deleted = true })
	a.publish(t, "s1", "")
	if st := a.state(t); st.Tunnel == first || len(st.Records) != 1 {
		t.Fatalf("%+v", st)
	}
	if want := []string{a.cname(t, "secure.example.com")}; !slices.Equal(a.dns(), want) || !slices.Equal(a.ingress(t), rules("80", "secure.example.com")) {
		t.Fatalf("%v %v", a.dns(), a.ingress(t))
	}
}

func TestADeletedTunnelWithNoNameLeftIsNotMadeAgain(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	first := a.state(t).Tunnel
	a.cf.set(func() { a.cf.tunnels[first].deleted = true })
	if err := a.sites.Delete("s1"); err != nil {
		t.Fatal(err)
	}
	a.m.Wait()
	if st := a.state(t); st.Tunnel != "" || st.TunnelToken != "" || len(st.Records) != 0 || len(a.dns()) != 0 || len(a.cf.tunnels) != 1 {
		t.Fatalf("%+v %v", st, a.dns())
	}
}

func TestRemovingTheAPIToken(t *testing.T) {
	a := autoSetup(t)
	a.paste(t, tokenA)
	_, _ = a.m.SetAPIToken(apiKey)
	a.publish(t, "s1", "shop.example.com")
	a.publish(t, "s2", "secure.example.com")
	mine := a.dns()
	tunnelID := a.state(t).Tunnel

	// Cloudflare cannot be asked: nothing is forgotten and the connector stays on
	a.cf.set(func() { a.cf.down = true })
	_, err := a.m.RemoveAPIToken(false)
	wantError(t, err, 502, "could not reach")
	if s := a.m.Connector(); !s.HasAPIToken || s.State != ConnectorConnecting || a.hostname("s1") != "shop.example.com" || len(a.state(t).Records) != 2 {
		t.Fatalf("%+v %+v", s, a.state(t))
	}
	// the tunnel cannot be deleted: the records come back
	a.cf.set(func() {
		a.cf.down, a.cf.fail = false, map[string]string{"DELETE /cfd_tunnel/" + tunnelID: "still in use"}
	})
	_, err = a.m.RemoveAPIToken(false)
	a.m.Wait()
	wantError(t, err, 502, "still in use")
	if !slices.Equal(a.dns(), mine) || a.hostname("s1") != "shop.example.com" || !a.m.Connector().HasAPIToken || a.m.Connector().State != ConnectorConnecting {
		t.Fatalf("%v %+v", a.dns(), a.m.Connector())
	}

	// a site whose name has no record of Zero2Dev keeps it
	_ = a.st.Update(func(d *store.Data) error { d.Sites[2].PublicHostname = "off.unknown.dev"; return nil })
	a.cf.set(func() { a.cf.fail = map[string]string{} })
	s, err := a.m.RemoveAPIToken(false)
	a.m.Wait()
	if err != nil || s.HasAPIToken || s.Mode != ModeToken || !s.HasToken || s.State != ConnectorOff || s.Error != "" {
		t.Fatalf("%+v %v", s, err)
	}
	if len(a.dns()) != 0 || !a.cf.tunnels[tunnelID].deleted || a.hostname("s1") != "" || a.hostname("s2") != "" || a.hostname("s3") != "off.unknown.dev" {
		t.Fatalf("%v %q %q %q", a.dns(), a.hostname("s1"), a.hostname("s2"), a.hostname("s3"))
	}
	for _, f := range []string{"api-token", "api.json"} {
		if _, err := os.Stat(filepath.Join(a.home, "cloudflared", f)); !os.IsNotExist(err) {
			t.Fatalf("%s stays", f)
		}
	}
	// the pasted token is used again
	if _, err := a.m.Connect(); err != nil || !slices.Contains(a.envs[len(a.envs)-1], "TUNNEL_TOKEN="+tokenA) {
		t.Fatal(err)
	}
	a.noSecret(t)
}

func TestForgettingTheAPITokenLeavesCloudflareAlone(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	mine, n := a.dns(), len(a.changes())
	a.cf.set(func() { a.cf.down = true })
	s, err := a.m.RemoveAPIToken(true)
	a.m.Wait()
	if err != nil || s.HasAPIToken || s.HasToken || s.State != ConnectorOff || a.procs[0].stops() != 1 {
		t.Fatalf("%+v %v", s, err)
	}
	if !slices.Equal(a.dns(), mine) || len(a.changes()) != n || a.hostname("s1") != "shop.example.com" {
		t.Fatalf("%v", a.changes()[n:])
	}
}

func TestThePastedTokenWaitsWhileThereIsAnAPIToken(t *testing.T) {
	a := autoSetup(t)
	a.paste(t, tokenA)
	_, _ = a.m.Connect()
	// saving an API token leaves a running connector as it is, also when it has to be started again
	s, err := a.m.SetAPIToken(apiKey)
	if err != nil || s.State != ConnectorConnecting || s.HasToken || a.procs[0].stops() != 0 {
		t.Fatalf("%+v %v", s, err)
	}
	a.proc.exit(nil)
	waitFor(t, func() bool { return strings.Contains(a.m.Connector().Error, "Trying again") })
	a.fire()
	if len(a.procs) != 2 || !slices.Contains(a.envs[1], "TUNNEL_TOKEN="+tokenA) {
		t.Fatalf("%d programs, %+v", len(a.procs), a.m.Connector())
	}
	a.paste(t, tokenB)
	if len(a.procs) != 2 {
		t.Fatal("a pasted token restarts nothing while there is an API token")
	}
	// the first address moves the connector to Zero2Dev's tunnel
	a.publish(t, "s1", "shop.example.com")
	if len(a.procs) != 3 || a.procs[1].stops() != 1 || !slices.Contains(a.envs[2], "TUNNEL_TOKEN="+a.state(t).TunnelToken) {
		t.Fatalf("%d programs", len(a.procs))
	}
	_, _ = a.m.SetKeepOn(true)
	if s, err = a.m.DeleteToken(); err != nil || !s.HasToken || !s.KeepOn || s.State != ConnectorConnecting {
		t.Fatalf("deleting the pasted token leaves Zero2Dev's tunnel: %+v %v", s, err)
	}
	a.m.StopAll()
	if _, err := os.Stat(filepath.Join(a.home, "cloudflared", "token")); !os.IsNotExist(err) {
		t.Fatal("the pasted token stays")
	}
}

// A new API token finishes what the old one could not, and another account's token is refused.
func TestReplacingTheAPIToken(t *testing.T) {
	a := ready(t)
	a.publish(t, "s1", "shop.example.com")
	zones := a.cf.zones
	a.cf.set(func() { a.cf.zones = []map[string]any{zone("z3", "other.org", "acc2")} })
	_, err := a.m.SetAPIToken(apiKey + "-new")
	wantError(t, err, 409, "account")
	a.cf.set(func() { a.cf.zones = zones })
	if _, err := a.m.SetAPIToken(apiKey + "-new"); err != nil {
		t.Fatal(err)
	}
	a.m.Wait()
	if a.m.apiToken() != apiKey+"-new" || len(a.cf.tunnels) != 1 {
		t.Fatal("the token is replaced, the tunnel stays")
	}
}
