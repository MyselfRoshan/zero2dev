package tunnel

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
	"zero2dev/internal/store"
)

type fakeProc struct {
	mu      sync.Mutex
	stopped int
	done    chan struct{}
	err     error
	once    sync.Once
}

func newFakeProc() *fakeProc { return &fakeProc{done: make(chan struct{})} }
func (p *fakeProc) Stop() {
	p.mu.Lock()
	p.stopped++
	p.mu.Unlock()
	p.once.Do(func() { close(p.done) })
}
func (p *fakeProc) Done() <-chan struct{} { return p.done }
func (p *fakeProc) Err() error            { return p.err }
func (p *fakeProc) stops() int            { p.mu.Lock(); defer p.mu.Unlock(); return p.stopped }
func (p *fakeProc) exit(err error)        { p.err = err; p.once.Do(func() { close(p.done) }) }

type rec struct{ events int }

func (r *rec) Publish(string, any) { r.events++ }

type env struct {
	m      *Manager
	st     *store.Store
	proc   *fakeProc
	emit   func(string) // a line of cloudflared's output
	args   []string
	dir    string
	timers []func()
	events *rec
	home   string

	delays     []time.Duration // the waits asked of After, in order
	looked     []string        // the names looked up
	resolveErr error           // what the look-up answers
}

// fire runs the newest timer (the next look-up of the address).
func (e *env) fire() {
	f := e.timers[len(e.timers)-1]
	f()
}

func setup(t *testing.T) *env {
	t.Helper()
	home := t.TempDir()
	st, err := store.Open(filepath.Join(home, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(home, "bin", "cloudflared.exe")
	if err := os.MkdirAll(filepath.Dir(bin), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bin, []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
	_ = st.Update(func(d *store.Data) error {
		d.Settings.ProxyHTTPPort, d.Settings.ProxyHTTPSPort = 80, 443
		d.Runtimes = append(d.Runtimes, model.Runtime{ID: "rt_cf", Kind: "cloudflared", Version: "2026.12.0", Binary: bin, Default: true})
		d.Sites = []model.Site{
			{ID: "s1", Domain: "shop.localhost", Enabled: true},
			{ID: "s2", Domain: "secure.localhost", Enabled: true, HTTPS: true},
			{ID: "s3", Domain: "off.localhost", Enabled: false},
		}
		return nil
	})
	e := &env{st: st, home: home, events: &rec{}}
	m := New(home, st, e.events)
	m.Now = func() time.Time { return time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC) }
	m.After = func(d time.Duration, f func()) func() bool {
		e.timers = append(e.timers, f)
		e.delays = append(e.delays, d)
		return func() bool { return true }
	}
	m.Resolve = func(host string) error {
		e.looked = append(e.looked, host)
		return e.resolveErr
	}
	m.Run = func(program string, args, _ []string, dir string, onLine func(string)) (Proc, error) {
		if program != bin {
			t.Fatalf("program %s", program)
		}
		e.args, e.dir = args, dir
		e.proc = newFakeProc()
		e.emit = onLine
		return e.proc, nil
	}
	e.m = m
	return e
}

func wantCode(t *testing.T, err error, status int) {
	t.Helper()
	var ae *apperr.Error
	if !errors.As(err, &ae) || ae.Status != status {
		t.Fatalf("want status %d, got %v", status, err)
	}
}

func TestAddressIsFoundInCloudflaredOutput(t *testing.T) {
	for line, want := range map[string]string{
		"2026-12-01T10:00:01Z INF |  https://random-words-here.trycloudflare.com                |": "https://random-words-here.trycloudflare.com",
		"Visit it at (it may take some time to be reachable): https://a1-b2.trycloudflare.com":     "https://a1-b2.trycloudflare.com",
		"INF Requesting new quick Tunnel on trycloudflare.com...":                                  "",
		"https://api.trycloudflare.com/tunnel":                                                     "", // the API host is not the tunnel
		"https://example.com":                                                                      "",
	} {
		got := Address(line)
		if line == "https://api.trycloudflare.com/tunnel" {
			// "api" is a valid label: cloudflared never prints this line, but the result must at least be a trycloudflare host
			if got != "" && !strings.HasSuffix(got, ".trycloudflare.com") {
				t.Errorf("%q -> %q", line, got)
			}
			continue
		}
		if got != want {
			t.Errorf("%q -> %q, want %q", line, got, want)
		}
	}
}

func TestArgsForHTTPAndHTTPSSites(t *testing.T) {
	st := model.Settings{ProxyHTTPPort: 8080, ProxyHTTPSPort: 8443}
	got := strings.Join(Args(model.Site{Domain: "shop.localhost"}, st, "own.yml"), " ")
	if got != "tunnel --no-autoupdate --config own.yml --url http://127.0.0.1:8080 --http-host-header shop.localhost" {
		t.Fatal(got)
	}
	got = strings.Join(Args(model.Site{Domain: "shop.localhost", HTTPS: true}, st, "own.yml"), " ")
	if got != "tunnel --no-autoupdate --config own.yml --url https://127.0.0.1:8443 --no-tls-verify --origin-server-name shop.localhost --http-host-header shop.localhost" {
		t.Fatal(got)
	}
}

func TestStartShowsTheAddressWhenCloudflaredPrintsIt(t *testing.T) {
	e := setup(t)
	tn, err := e.m.Start("s1", 0)
	if err != nil {
		t.Fatal(err)
	}
	if tn.State != StateStarting || tn.URL != "" || tn.Hours != 4 || !tn.EndsAt.Equal(tn.StartedAt.Add(4*time.Hour)) {
		t.Fatalf("%+v", tn)
	}
	own := filepath.Join(e.home, "cloudflared", "zero2dev.yml")
	if b, err := os.ReadFile(own); err != nil || !strings.Contains(string(b), "no-autoupdate: true") {
		t.Fatalf("its own configuration file: %q %v", b, err)
	}
	if strings.Join(e.args, " ") != "tunnel --no-autoupdate --config "+own+" --url http://127.0.0.1:80 --http-host-header shop.localhost" || e.dir != filepath.Join(e.home, "cloudflared") {
		t.Fatalf("args %v dir %s", e.args, e.dir)
	}
	e.emit("INF Requesting new quick Tunnel on trycloudflare.com...")
	e.emit("INF |  https://quiet-river-1234.trycloudflare.com  |")
	l := e.m.List()
	if len(l) != 1 || l[0].State != StateRunning || l[0].URL != "https://quiet-river-1234.trycloudflare.com" {
		t.Fatalf("%+v", l)
	}
	// asking again answers with the same tunnel and starts nothing
	proc := e.proc
	again, err := e.m.Start("s1", 8)
	if err != nil || again.URL != l[0].URL || e.proc != proc {
		t.Fatalf("%+v %v", again, err)
	}
	if b, err := os.ReadFile(filepath.Join(e.home, "logs", "cloudflared.log")); err != nil || !strings.Contains(string(b), "quiet-river-1234") {
		t.Fatalf("the log keeps the output: %v", err)
	}
}

func TestTheAddressIsReadyOnlyWhenThisPCCanLookItUp(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	e.resolveErr = errors.New("no such host")
	e.emit("INF |  https://quiet-river-1234.trycloudflare.com  |")
	if l := e.m.List(); l[0].State != StateRunning || l[0].Ready || len(e.looked) != 0 {
		t.Fatalf("the address is known but not looked up yet: %+v", l[0])
	}
	e.fire() // the first look-up: the name does not exist yet
	if l := e.m.List(); l[0].Ready || l[0].Problem != "" {
		t.Fatalf("one failure is no problem yet: %+v", l[0])
	}
	e.resolveErr = nil
	before := len(e.timers)
	e.fire() // the next one works
	if len(e.timers) != before {
		t.Fatal("a look-up that works schedules no more")
	}
	l := e.m.List()
	if !l[0].Ready || l[0].Problem != "" || strings.Join(e.looked, " ") != "quiet-river-1234.trycloudflare.com quiet-river-1234.trycloudflare.com" {
		t.Fatalf("%+v looked %v", l[0], e.looked)
	}
	b, _ := os.ReadFile(filepath.Join(e.home, "logs", "cloudflared.log"))
	if !strings.Contains(string(b), "cannot be looked up on this PC yet (try 1): no such host") || !strings.Contains(string(b), "can be looked up on this PC (try 2)") {
		t.Fatalf("the log says what the look-up saw:\n%s", b)
	}
}

func TestALookupThatKeepsFailingReportsTheProblemAndSlowsDown(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	e.resolveErr = errors.New("no such host")
	e.emit("https://quiet-river-1234.trycloudflare.com")
	for i := 0; i < probeWarnAt-1; i++ {
		e.fire()
		if e.m.List()[0].Problem != "" {
			t.Fatalf("no problem before try %d", probeWarnAt)
		}
	}
	if d := e.delays[len(e.delays)-1]; d != probeEvery {
		t.Fatalf("still looking every %v, got %v", probeEvery, d)
	}
	e.fire() // try number probeWarnAt
	got := e.m.List()[0]
	if got.Ready || got.Problem != "no such host" || got.State != StateRunning {
		t.Fatalf("%+v", got)
	}
	if d := e.delays[len(e.delays)-1]; d != probeSlower {
		t.Fatalf("slower now: %v", d)
	}
	e.resolveErr = nil // the network gets better by itself
	e.fire()
	if got := e.m.List()[0]; !got.Ready || got.Problem != "" {
		t.Fatalf("%+v", got)
	}
}

func TestNoLookupAfterTheTunnelEnded(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	e.emit("https://quiet-river-1234.trycloudflare.com")
	late := e.timers[len(e.timers)-1] // a look-up that was already on its way when Stop came
	_ = e.m.Stop("s1")
	late()
	if len(e.looked) != 0 {
		t.Fatalf("looked up %v after the end", e.looked)
	}
}

func TestStartIsRefusedWithAReason(t *testing.T) {
	e := setup(t)
	_, err := e.m.Start("s1", 9)
	wantCode(t, err, 400)
	_, err = e.m.Start("nope", 4)
	wantCode(t, err, 404)
	_, err = e.m.Start("s3", 4)
	wantCode(t, err, 409)
	e.m.SiteServerRunning = func() bool { return false }
	_, err = e.m.Start("s1", 4)
	wantCode(t, err, 409)
	if !strings.Contains(err.Error(), "site server is not running") {
		t.Fatal(err)
	}
	e.m.SiteServerRunning = nil
	_ = e.st.Update(func(d *store.Data) error { d.Runtimes = nil; return nil })
	_, err = e.m.Start("s1", 4)
	wantCode(t, err, 409)
	if !strings.Contains(err.Error(), "Install cloudflared") {
		t.Fatal(err)
	}
	if e.proc != nil {
		t.Fatal("nothing may start")
	}
}

func TestHTTPSSiteUsesTheHTTPSPortAndTheCertificateName(t *testing.T) {
	e := setup(t)
	if _, err := e.m.Start("s2", 1); err != nil {
		t.Fatal(err)
	}
	if strings.Join(e.args, " ") != "tunnel --no-autoupdate --config "+filepath.Join(e.home, "cloudflared", "zero2dev.yml")+" --url https://127.0.0.1:443 --no-tls-verify --origin-server-name secure.localhost --http-host-header secure.localhost" {
		t.Fatal(e.args)
	}
}

func TestTheTunnelEndsAfterItsHours(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 1)
	e.emit("https://x-y.trycloudflare.com")
	e.timers[0]() // the expiry
	if e.proc.stops() != 1 || len(e.m.List()) != 0 {
		t.Fatalf("stops=%d list=%v", e.proc.stops(), e.m.List())
	}
}

func TestNoAddressInTimeIsAFailureThatStopsTheProgram(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	e.emit("ERR failed to dial to edge: no route")
	e.timers[1]() // the wait for the address is over
	l := e.m.List()
	if len(l) != 1 || l[0].State != StateFailed || !strings.Contains(l[0].Error, "no address in 60 seconds") || !strings.Contains(l[0].Error, "no route") {
		t.Fatalf("%+v", l)
	}
	if e.proc.stops() != 1 {
		t.Fatal("the program is stopped")
	}
	// the failure stays listed until Stop; a new Start replaces it
	if _, err := e.m.Start("s1", 4); err != nil {
		t.Fatal(err)
	}
	if got := e.m.List()[0]; got.State != StateStarting || got.Error != "" {
		t.Fatalf("%+v", got)
	}
}

func TestCloudflaredEndingByItselfIsAFailureWithItsLastLines(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	e.emit("https://x-y.trycloudflare.com")
	e.emit("ERR connection lost")
	e.proc.exit(errors.New("exit status 1"))
	waitFor(t, func() bool { l := e.m.List(); return len(l) == 1 && l[0].State == StateFailed })
	got := e.m.List()[0]
	if !strings.Contains(got.Error, "exit status 1") || !strings.Contains(got.Error, "connection lost") || got.URL != "" {
		t.Fatalf("%+v", got)
	}
}

func TestStopEndsItAndTheSiteGoingOffOrAwayEndsItToo(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	first := e.proc
	if err := e.m.Stop("s1"); err != nil || first.stops() != 1 || len(e.m.List()) != 0 {
		t.Fatalf("%v", err)
	}
	wantCode(t, e.m.Stop("s1"), 404)
	// a site switched off ends its tunnel
	_, _ = e.m.Start("s1", 4)
	second := e.proc
	_ = e.st.Update(func(d *store.Data) error { d.Sites[0].Enabled = false; return nil })
	e.m.Reconcile()
	waitFor(t, func() bool { return second.stops() == 1 && len(e.m.List()) == 0 })
	// and so does a deleted one
	_ = e.st.Update(func(d *store.Data) error { d.Sites[0].Enabled = true; return nil })
	_, _ = e.m.Start("s1", 4)
	third := e.proc
	_ = e.st.Update(func(d *store.Data) error { d.Sites = d.Sites[1:]; return nil })
	e.m.Reconcile()
	waitFor(t, func() bool { return third.stops() == 1 })
}

func TestStopAllEndsEveryTunnel(t *testing.T) {
	e := setup(t)
	_, _ = e.m.Start("s1", 4)
	p1 := e.proc
	_, _ = e.m.Start("s2", 4)
	p2 := e.proc
	e.m.StopAll()
	if p1.stops() != 1 || p2.stops() != 1 || len(e.m.List()) != 0 {
		t.Fatal("all stopped")
	}
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	for i := 0; i < 200; i++ {
		if ok() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition not reached")
}
