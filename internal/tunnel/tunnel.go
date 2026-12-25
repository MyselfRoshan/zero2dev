// Package tunnel makes sites reachable from outside this PC with cloudflared, in two ways.
//
// A share is for a few hours: it starts cloudflared (a Cloudflare "quick tunnel", no account) in front of the
// site server and reports the https://....trycloudflare.com address it prints. A share is not stored: it ends
// after the hours chosen, when the site is switched off or deleted, on Stop, and with the daemon (the program
// runs in a job that Windows closes when the daemon is gone).
//
// The connector (connector.go) runs the user's own Cloudflare tunnel, for fixed addresses on their domain.
// Package tunnel makes sites reachable from outside this PC with cloudflared, in two ways.
//
// A share is for a few hours: it starts cloudflared (a Cloudflare "quick tunnel", no account) in front of the
// site server and reports the https://....trycloudflare.com address it prints. A share is not stored: it ends
// after the hours chosen, when the site is switched off or deleted, on Stop, and with the daemon (the program
// runs in a job that Windows closes when the daemon is gone).
//
// The connector (connector.go) runs the user's own Cloudflare tunnel, for fixed addresses on their domain.
package tunnel

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/cloudflare"
	"zero2dev/internal/fsutil"
	"zero2dev/internal/model"
	"zero2dev/internal/store"
	"zero2dev/internal/supervisor"
)

// States of a tunnel.
const (
	StateStarting = "starting" // cloudflared runs, no address yet
	StateRunning  = "running"  // the address is known
	StateFailed   = "failed"   // it ended by itself or never gave an address; Error says why
)

// Tunnel is one shared site.
type Tunnel struct {
	SiteID    string    `json:"siteId"`
	Domain    string    `json:"domain"`
	URL       string    `json:"url"` // "" until cloudflared prints it
	State     string    `json:"state"`
	Hours     int       `json:"hours"`
	StartedAt time.Time `json:"startedAt"`
	EndsAt    time.Time `json:"endsAt"`
	Error     string    `json:"error,omitempty"`
	// Ready is true once this PC can look the address up (cloudflared prints it a moment before that works: its own
	// banner says "it may take some time to be reachable"). Problem says why it still cannot after a while.
	Ready   bool   `json:"ready"`
	Problem string `json:"problem,omitempty"`
}

// Proc is a running cloudflared (supervisor.Hidden; tests give a fake).
type Proc interface {
	Stop()
	Done() <-chan struct{}
	Err() error
}

// Runner starts a program. The default starts it hidden, in a job of its own.
type Runner func(program string, args, env []string, dir string, onLine func(string)) (Proc, error)

func defaultRunner(program string, args, env []string, dir string, onLine func(string)) (Proc, error) {
	return supervisor.StartHidden(program, args, env, dir, onLine)
}

// Emitter receives events (events.Hub).
type Emitter interface{ Publish(typ string, data any) }

// The most hours a site can be shared at once. Sharing is meant for a demo, not for hosting.
const MaxHours = 8

// DefaultHours is used when the request names none.
const DefaultHours = 4

var addressRE = regexp.MustCompile(`https://[a-z0-9][a-z0-9-]*\.trycloudflare\.com`)

// Address finds the quick tunnel's address in a line of cloudflared's output ("" when there is none).
func Address(line string) string { return addressRE.FindString(line) }

// Args are the command line of the tunnel for a site. The site server picks the site by the Host header, and
// cloudflared would pass on the public address there (nginx and Caddy then answer 404 from their default server),
// so the site's domain is always the Host header. An https site also gets the domain as the name of the
// certificate (the certificate is the site server's own local one, which cloudflared must not verify).
//
// config is Zero2Dev's own file (WriteConfig). Without --config cloudflared reads .cloudflared\config.yml in
// the user profile, and the routes in such a file would replace --url: the share would publish something else.
func Args(site model.Site, st model.Settings, config string) []string {
	base := []string{"tunnel", "--no-autoupdate", "--config", config}
//
// config is Zero2Dev's own file (WriteConfig). Without --config cloudflared reads .cloudflared\config.yml in
// the user profile, and the routes in such a file would replace --url: the share would publish something else.
func Args(site model.Site, st model.Settings, config string) []string {
	base := []string{"tunnel", "--no-autoupdate", "--config", config}
	if site.HTTPS {
		return append(base, "--url", "https://127.0.0.1:"+strconv.Itoa(st.ProxyHTTPSPort), "--no-tls-verify", "--origin-server-name", site.Domain, "--http-host-header", site.Domain)
	}
	return append(base, "--url", "http://127.0.0.1:"+strconv.Itoa(st.ProxyHTTPPort), "--http-host-header", site.Domain)
}

// WriteConfig writes the configuration file every cloudflared of this daemon is started with, and returns its
// path. It holds no routes: what is published comes from the command line or from the tunnel's own settings.
func WriteConfig(home string) (string, error) {
	p := filepath.Join(home, "cloudflared", "zero2dev.yml")
	body := "# Written by Zero2Dev, so that no configuration file of the user profile is used.\nno-autoupdate: true\n"
	return p, fsutil.WriteFileAtomic(p, []byte(body), 0o644)
}

// WriteConfig writes the configuration file every cloudflared of this daemon is started with, and returns its
// path. It holds no routes: what is published comes from the command line or from the tunnel's own settings.
func WriteConfig(home string) (string, error) {
	p := filepath.Join(home, "cloudflared", "zero2dev.yml")
	body := "# Written by Zero2Dev, so that no configuration file of the user profile is used.\nno-autoupdate: true\n"
	return p, fsutil.WriteFileAtomic(p, []byte(body), 0o644)
}

// The address is looked up every probeEvery until it works; after probeWarnAt tries (about 45 seconds) the tunnel
// reports the problem and the tries slow down to probeSlower.
const (
	probeEvery  = 3 * time.Second
	probeSlower = 10 * time.Second
	probeWarnAt = 15
)

// resolveHost looks a name up the way a browser on this PC does (the system's resolver and its cache).
func resolveHost(host string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	addrs, err := net.DefaultResolver.LookupHost(ctx, host)
	if err != nil {
		return err
	}
	if len(addrs) == 0 {
		return errors.New("no address")
	}
	return nil
}

type item struct {
	t         Tunnel
	proc      Proc
	stopped   bool // ended on purpose: its exit is not a failure
	tail      []string
	timers    []func() bool
	probeStop func() bool // the next look-up of the address
}

// Manager runs the tunnels of this daemon.
type Manager struct {
	home string
	st   *store.Store
	em   Emitter

	// Run starts cloudflared (nil: hidden, in a job). SiteServerRunning says whether the site server runs (nil:
	// assume it does). Resolve looks the address up. Now, After and URLWait are replaced in tests.
	Run               Runner
	SiteServerRunning func() bool
	Resolve           func(host string) error
	Now               func() time.Time
	After             func(d time.Duration, f func()) (stop func() bool)
	URLWait           time.Duration
	// Sites sets the public addresses of sites. Cloudflare makes the API client of a token (nil: cloudflare.New).
	Sites      Sites
	Cloudflare func(token string) *cloudflare.Client

	mu    sync.Mutex
	items map[string]*item
	conn  connector
	api   apiSide
	logMu sync.Mutex
}

// New creates a Manager.
func New(home string, st *store.Store, em Emitter) *Manager {
	return &Manager{home: home, st: st, em: em, Run: defaultRunner, Resolve: resolveHost, Now: time.Now, URLWait: 60 * time.Second,
		After: func(d time.Duration, f func()) func() bool { return time.AfterFunc(d, f).Stop }, items: map[string]*item{}}
}

func (m *Manager) changed() {
	if m.em != nil {
		m.em.Publish("tunnel.changed", struct{}{})
	}
}

// List returns the tunnels, by domain.
func (m *Manager) List() []Tunnel {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Tunnel, 0, len(m.items))
	for _, it := range m.items {
		out = append(out, it.t)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Domain < out[j].Domain })
	return out
}

// Start shares a site for hours (0: DefaultHours). Asking again for a site that is already shared answers with
// the running tunnel.
func (m *Manager) Start(siteID string, hours int) (Tunnel, error) {
	if hours == 0 {
		hours = DefaultHours
	}
	if hours < 1 || hours > MaxHours {
		return Tunnel{}, apperr.BadRequest("hours must be from 1 to %d", MaxHours)
	}
	d := m.st.Snapshot()
	var site *model.Site
	for i := range d.Sites {
		if d.Sites[i].ID == siteID {
			site = &d.Sites[i]
		}
	}
	if site == nil {
		return Tunnel{}, apperr.NotFound("site %s not found", siteID)
	}
	if !site.Enabled {
		return Tunnel{}, apperr.Conflict("Start the site first: a stopped site cannot be shared")
		return Tunnel{}, apperr.Conflict("Start the site first: a stopped site cannot be shared")
	}
	bin := cloudflared(d)
	bin := cloudflared(d)
	if bin == "" {
		return Tunnel{}, apperr.Conflict("Install cloudflared on the Runtimes page first")
	}
	if m.SiteServerRunning != nil && !m.SiteServerRunning() {
		return Tunnel{}, apperr.Conflict("The site server is not running: start it on the Services page, then share the site")
	}

	m.mu.Lock()
	if cur := m.items[siteID]; cur != nil && cur.t.State != StateFailed {
		t := cur.t
		m.mu.Unlock()
		return t, nil
	}
	m.mu.Unlock()

	dir := filepath.Join(m.home, "cloudflared")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return Tunnel{}, apperr.Internal("cannot make %s: %v", dir, err)
	}
	config, err := WriteConfig(m.home)
	if err != nil {
		return Tunnel{}, apperr.Internal("cannot write %s: %v", config, err)
	}
	config, err := WriteConfig(m.home)
	if err != nil {
		return Tunnel{}, apperr.Internal("cannot write %s: %v", config, err)
	}
	now := m.Now()
	it := &item{t: Tunnel{SiteID: siteID, Domain: site.Domain, State: StateStarting, Hours: hours, StartedAt: now, EndsAt: now.Add(time.Duration(hours) * time.Hour)}}
	proc, err := m.Run(bin, Args(*site, d.Settings, config), nil, dir, func(line string) { m.onLine(it, line) })
	proc, err := m.Run(bin, Args(*site, d.Settings, config), nil, dir, func(line string) { m.onLine(it, line) })
	if err != nil {
		return Tunnel{}, apperr.Conflict("cloudflared could not be started: %v", err)
	}
	it.proc = proc

	m.mu.Lock()
	if old := m.items[siteID]; old != nil { // a failed one is replaced (its program has ended)
		m.markStoppedLocked(old)
		if old.proc != nil {
			go old.proc.Stop()
		}
	}
	m.items[siteID] = it
	it.timers = append(it.timers,
		m.After(time.Duration(hours)*time.Hour, func() { _ = m.Stop(siteID) }),
		m.After(m.URLWait, func() { m.noAddress(it) }))
	t := it.t
	m.mu.Unlock()
	go m.watch(it)
	m.changed()
	return t, nil
}

// cloudflared is the program to run: the default cloudflared runtime that is there, else any ("" when none).
func cloudflared(d store.Data) string {
	bin := ""
	for _, r := range d.Runtimes {
		if r.Kind == "cloudflared" && r.Binary != "" {
			if _, err := os.Stat(r.Binary); err == nil && (bin == "" || r.Default) {
				bin = r.Binary
			}
		}
	}
	return bin
}

// cloudflared is the program to run: the default cloudflared runtime that is there, else any ("" when none).
func cloudflared(d store.Data) string {
	bin := ""
	for _, r := range d.Runtimes {
		if r.Kind == "cloudflared" && r.Binary != "" {
			if _, err := os.Stat(r.Binary); err == nil && (bin == "" || r.Default) {
				bin = r.Binary
			}
		}
	}
	return bin
}

// watch notices cloudflared ending by itself.
func (m *Manager) watch(it *item) {
	<-it.proc.Done()
	m.mu.Lock()
	if it.stopped {
		m.mu.Unlock()
		return
	}
	msg := "cloudflared stopped"
	if err := it.proc.Err(); err != nil {
		msg += ": " + err.Error()
	}
	if len(it.tail) > 0 {
		msg += ". Last lines: " + strings.Join(lastN(it.tail, 3), " | ")
	}
	it.t.State, it.t.Error, it.t.URL, it.t.Ready, it.t.Problem = StateFailed, msg, "", false, ""
	m.cancelTimers(it)
	m.mu.Unlock()
	m.changed()
}

// noAddress is the end of the wait for the address.
func (m *Manager) noAddress(it *item) {
	m.mu.Lock()
	if it.stopped || it.t.State != StateStarting {
		m.mu.Unlock()
		return
	}
	it.stopped = true // the exit that follows is ours
	it.t.State = StateFailed
	it.t.Error = fmt.Sprintf("cloudflared gave no address in %d seconds (is this PC online?)", int(m.URLWait.Seconds()))
	if len(it.tail) > 0 {
		it.t.Error += ". Last lines: " + strings.Join(lastN(it.tail, 3), " | ")
	}
	proc := it.proc
	m.mu.Unlock()
	proc.Stop()
	m.changed()
}

func (m *Manager) onLine(it *item, line string) {
	m.log(it.t.Domain, line)
	if u := Address(line); u != "" {
		m.mu.Lock()
		if it.t.State == StateStarting && !it.stopped {
			it.t.State, it.t.URL = StateRunning, u
			host := strings.TrimPrefix(u, "https://")
			it.probeStop = m.After(0, func() { m.probe(it, host, 0) })
			m.mu.Unlock()
			m.changed()
			return
		}
		m.mu.Unlock()
		return
	}
	m.mu.Lock()
	it.tail = append(it.tail, strings.TrimSpace(line))
	if len(it.tail) > 20 {
		it.tail = it.tail[len(it.tail)-20:]
	}
	m.mu.Unlock()
}

// probe looks the address up (try n, from 0) until this PC can find it: a name that cloudflared has just made takes
// a moment to be known by the resolvers, and a browser that asks too early gets "Server Not Found". The tunnel is
// shown as ready only when the look-up works, and says what it saw when that takes long.
func (m *Manager) probe(it *item, host string, n int) {
	m.mu.Lock()
	over := it.stopped || it.t.State != StateRunning
	m.mu.Unlock()
	if over {
		return
	}
	err := m.Resolve(host)
	m.mu.Lock()
	if it.stopped || it.t.State != StateRunning {
		m.mu.Unlock()
		return
	}
	if err == nil {
		it.t.Ready, it.t.Problem, it.probeStop = true, "", nil
		m.mu.Unlock()
		m.log(it.t.Domain, fmt.Sprintf("zero2dev: %s can be looked up on this PC (try %d)", host, n+1))
		m.changed()
		return
	}
	warn := n+1 == probeWarnAt
	delay := probeEvery
	if n+1 >= probeWarnAt {
		delay = probeSlower
	}
	if warn {
		it.t.Problem = err.Error()
	}
	it.probeStop = m.After(delay, func() { m.probe(it, host, n+1) })
	m.mu.Unlock()
	if n == 0 || warn {
		m.log(it.t.Domain, fmt.Sprintf("zero2dev: %s cannot be looked up on this PC yet (try %d): %v", host, n+1, err))
	}
	if warn {
		m.changed()
	}
}

func lastN(l []string, n int) []string {
	if len(l) > n {
		return l[len(l)-n:]
	}
	return l
}

// log keeps cloudflared's output in <data>\logs\cloudflared.log. A share prints no secrets (its address is public
// by design); the connector takes its token out of every line first.
// log keeps cloudflared's output in <data>\logs\cloudflared.log. A share prints no secrets (its address is public
// by design); the connector takes its token out of every line first.
func (m *Manager) log(domain, line string) {
	m.logMu.Lock()
	defer m.logMu.Unlock()
	p := filepath.Join(m.home, "logs", "cloudflared.log")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return
	}
	f, err := os.OpenFile(p, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s [%s] %s\n", m.Now().Format("2006-01-02 15:04:05"), domain, line)
}

func (m *Manager) cancelTimers(it *item) {
	for _, stop := range it.timers {
		stop()
	}
	it.timers = nil
	if it.probeStop != nil {
		it.probeStop()
		it.probeStop = nil
	}
}

// markStoppedLocked says that the program ends on purpose (its exit is no failure) and cancels the timers.
func (m *Manager) markStoppedLocked(it *item) {
	it.stopped = true
	m.cancelTimers(it)
}

// Stop ends the tunnel of a site.
func (m *Manager) Stop(siteID string) error {
	m.mu.Lock()
	it := m.items[siteID]
	if it == nil {
		m.mu.Unlock()
		return apperr.NotFound("site %s is not shared", siteID)
	}
	delete(m.items, siteID)
	m.markStoppedLocked(it)
	m.mu.Unlock()
	if it.proc != nil {
		it.proc.Stop() // not under the lock: ending the program's tree takes a moment
	}
	m.changed()
	return nil
}

// StopAll ends every share and the connector (the daemon is stopping).
// StopAll ends every share and the connector (the daemon is stopping).
func (m *Manager) StopAll() {
	m.mu.Lock()
	m.api.closed = true // no more work with Cloudflare, and nothing of it starts the connector again
	m.cancelSyncLocked()
	m.mu.Unlock()
	m.Disconnect()
	m.mu.Lock()
	items := m.items
	m.items = map[string]*item{}
	for _, it := range items {
		it.stopped = true
		m.cancelTimers(it)
	}
	m.mu.Unlock()
	for _, it := range items {
		if it.proc != nil {
			it.proc.Stop()
		}
	}
	if len(items) > 0 {
		m.changed()
	}
}

// Reconcile ends the tunnels whose site was switched off or deleted, and in api mode brings Cloudflare up to the
// sites' addresses and the http port (called after every site and site server change).
func (m *Manager) Reconcile() {
	defer m.checkSync()
	d := m.st.Snapshot()
	on := map[string]bool{}
	for _, s := range d.Sites {
		on[s.ID] = s.Enabled
	}
	m.mu.Lock()
	var gone []string
	for id := range m.items {
		if !on[id] {
			gone = append(gone, id)
		}
	}
	m.mu.Unlock()
	for _, id := range gone {
		_ = m.Stop(id)
	}
}
