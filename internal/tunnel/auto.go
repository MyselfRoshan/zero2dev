package tunnel

// With a Cloudflare API token ("api" mode) Zero2Dev does the Cloudflare side of public addresses itself: it makes
// one tunnel (when the first address is added), keeps that tunnel's routes equal to the sites' public hostnames,
// and makes a DNS record per name. It remembers what it made in <data>\cloudflared\api.json. A DNS record is
// changed or deleted only when it is a CNAME to a tunnel Zero2Dev made; every other record is the user's.
// The API token is kept in <data>\cloudflared\api-token and only goes to Cloudflare, in the Authorization header.

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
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
)

// Modes of the connector: whose tunnel it runs.
const (
	ModeToken = "token" // the tunnel whose token the user pasted
	ModeAPI   = "api"   // the tunnel Zero2Dev made with the user's API token
)

const (
	cloudflareLog = "cloudflare"
	// apiDeadline is the longest one change in Cloudflare may take, all its requests together.
	apiDeadline = 90 * time.Second
	// A background sync that failed is tried again after syncFirst, then twice as long each time up to syncMax.
	syncFirst = 30 * time.Second
	syncMax   = 15 * time.Minute
)

var apiTokenRE = regexp.MustCompile(`^[A-Za-z0-9._~+/=-]{20,512}$`)

// Sites is what setting up public addresses needs of the sites (sites.Manager).
type Sites interface {
	PlanPublicHostname(id, hostname string) (name, old string, err error)
	SetPublicHostname(id, hostname string) (model.SiteView, error)
}

// Zone is a domain the API token can manage, as the dashboard sees it.
type Zone struct {
	Name string `json:"name"`
}

// apiSide is the state of the api mode.
type apiSide struct {
	op    sync.Mutex     // serialises what changes things in Cloudflare and the two files
	files sync.RWMutex   // Windows cannot replace a file that is being read
	bg    sync.WaitGroup // the background work with Cloudflare

	// guarded by Manager.mu
	err    string // why the last background sync failed
	delay  time.Duration
	seq    int // names the pending retry: an older one does nothing
	cancel func() bool
	closed bool // the daemon is stopping
}

// madeRecord is a DNS record that points at Zero2Dev's tunnel.
type madeRecord struct {
	Name string `json:"name"`
	Zone string `json:"zoneId"`
	ID   string `json:"recordId"`
}

// apiState is api.json: what Zero2Dev made in Cloudflare.
type apiState struct {
	Account     string `json:"accountId,omitempty"`
	Tunnel      string `json:"tunnelId,omitempty"`
	TunnelToken string `json:"tunnelToken,omitempty"`
	// Former are tunnels Zero2Dev made that were deleted in Cloudflare: records that point at them are still its own.
	Former  []string     `json:"formerTunnelIds,omitempty"`
	Records []madeRecord `json:"records,omitempty"`
	// Applied names the port and hostnames the last successful change left in Cloudflare.
	Applied string `json:"applied,omitempty"`
}

func (s apiState) made() bool { return s.Tunnel != "" || len(s.Records) > 0 }

func (m *Manager) apiTokenPath() string { return filepath.Join(m.home, "cloudflared", "api-token") }
func (m *Manager) apiStatePath() string { return filepath.Join(m.home, "cloudflared", "api.json") }

func (m *Manager) apiToken() string {
	m.api.files.RLock()
	defer m.api.files.RUnlock()
	b, err := os.ReadFile(m.apiTokenPath())
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func (m *Manager) readAPIState() (apiState, error) {
	m.api.files.RLock()
	defer m.api.files.RUnlock()
	var st apiState
	b, err := os.ReadFile(m.apiStatePath())
	if errors.Is(err, fs.ErrNotExist) {
		return st, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &st)
	}
	if err != nil {
		return apiState{}, apperr.Internal("cannot read %s: %v", m.apiStatePath(), err)
	}
	return st, nil
}

func (m *Manager) writeFile(path string, data []byte) error {
	m.api.files.Lock()
	defer m.api.files.Unlock()
	if err := fsutil.WriteFileAtomic(path, data, 0o600); err != nil {
		return apperr.Internal("cannot write %s: %v", path, err)
	}
	return nil
}

func (m *Manager) writeAPIState(st apiState) error {
	b, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return apperr.Internal("%v", err)
	}
	return m.writeFile(m.apiStatePath(), b)
}

// cfError is how a failed request reaches the dashboard. Cloudflare's client keeps the token out of it.
func cfError(err error) error {
	var ae *apperr.Error
	if errors.As(err, &ae) {
		return ae
	}
	var ce *cloudflare.Error
	if errors.As(err, &ce) {
		return apperr.New(http.StatusBadGateway, "upstream", "Cloudflare: %s", ce.Message)
	}
	return apperr.Internal("%v", err)
}

func (m *Manager) client(token string) *cloudflare.Client {
	if m.Cloudflare != nil {
		return m.Cloudflare(token)
	}
	return cloudflare.New(token)
}

func (m *Manager) spawn(f func()) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.api.closed {
		return
	}
	m.api.bg.Add(1)
	go func() {
		defer m.api.bg.Done()
		f()
	}()
}

// Wait waits for the background work with Cloudflare (tests).
func (m *Manager) Wait() { m.api.bg.Wait() }

// cfJob is one piece of work in Cloudflare. The caller holds api.op.
type cfJob struct {
	m     *Manager
	ctx   context.Context
	cl    *cloudflare.Client
	st    apiState
	zones []cloudflare.Zone
}

func (m *Manager) job(token string, st apiState) (*cfJob, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(context.Background(), apiDeadline)
	return &cfJob{m: m, ctx: ctx, cl: m.client(token), st: st}, cancel
}

func (j *cfJob) save() error { return j.m.writeAPIState(j.st) }

func (j *cfJob) loadZones() (err error) {
	j.zones, err = j.cl.Zones(j.ctx)
	return err
}

// zoneFor is the zone a name belongs to: the longest one that it ends with.
func (j *cfJob) zoneFor(name string) (cloudflare.Zone, bool) {
	var best cloudflare.Zone
	for _, z := range j.zones {
		zn := strings.ToLower(z.Name)
		if (name == zn || strings.HasSuffix(name, "."+zn)) && len(zn) > len(best.Name) {
			best = z
		}
	}
	return best, best.ID != ""
}

// inAccount are the names whose zone is in the tunnel's account: the tunnel can serve only those.
func (j *cfJob) inAccount(names []string) []string {
	var out []string
	for _, n := range names {
		if z, ok := j.zoneFor(n); ok && z.Account.ID == j.st.Account {
			out = append(out, n)
		}
	}
	return out
}

func target(tunnel string) string { return tunnel + ".cfargotunnel.com" }

// ours says that the record points at a tunnel Zero2Dev made: the only records it may change.
func (j *cfJob) ours(r cloudflare.Record) bool {
	if !strings.EqualFold(r.Type, "CNAME") {
		return false
	}
	content := strings.ToLower(strings.TrimSuffix(r.Content, "."))
	for _, id := range append([]string{j.st.Tunnel}, j.st.Former...) {
		if id != "" && content == strings.ToLower(target(id)) {
			return true
		}
	}
	return false
}

// addresses are the records that say where a name leads (A, AAAA, CNAME).
func (j *cfJob) addresses(zone, name string) ([]cloudflare.Record, error) {
	all, err := j.cl.DNSRecords(j.ctx, zone, name)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(all, func(r cloudflare.Record) bool {
		t := strings.ToUpper(r.Type)
		return t != "A" && t != "AAAA" && t != "CNAME"
	}), nil
}

func (j *cfJob) tracked(name string) (madeRecord, bool) {
	i := slices.IndexFunc(j.st.Records, func(r madeRecord) bool { return r.Name == name })
	if i < 0 {
		return madeRecord{}, false
	}
	return j.st.Records[i], true
}

func (j *cfJob) untrack(name string) {
	j.st.Records = slices.DeleteFunc(j.st.Records, func(r madeRecord) bool { return r.Name == name })
}

func (j *cfJob) track(r madeRecord) {
	j.untrack(r.Name)
	j.st.Records = append(j.st.Records, r)
}

func (j *cfJob) newRecord(zone, name string) (string, error) {
	r, err := j.cl.CreateRecord(j.ctx, zone, cloudflare.Record{
		Type: "CNAME", Proxied: true, Name: name, Content: target(j.st.Tunnel), Comment: "Made by Zero2Dev",
	})
	return r.ID, err
}

func (j *cfJob) deleteRecord(zone, id string) error {
	if err := j.cl.DeleteRecord(j.ctx, zone, id); err != nil && !cloudflare.IsNotFound(err) {
		return err
	}
	return nil
}

// deleteOurs deletes the records of name that point at Zero2Dev's tunnel; others stay. The record stays in the
// list: the caller takes it out when the whole change worked.
func (j *cfJob) deleteOurs(name string) error {
	zone := ""
	if r, ok := j.tracked(name); ok {
		zone = r.Zone
	} else {
		if j.zones == nil {
			if err := j.loadZones(); err != nil {
				return err
			}
		}
		z, ok := j.zoneFor(name)
		if !ok || z.Account.ID != j.st.Account {
			return nil // nothing Zero2Dev could have made
		}
		zone = z.ID
	}
	recs, err := j.addresses(zone, name)
	if err != nil {
		return err
	}
	for _, r := range recs {
		if j.ours(r) {
			if err := j.deleteRecord(zone, r.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

// errTaken is the refusal of a name whose record is not Zero2Dev's.
func errTaken(name string) error {
	return apperr.Conflict("%s already has a DNS record in Cloudflare. Remove it there first, or pick another name.", name)
}

// pointRecord makes name lead to the tunnel. created is the id of a record made now ("" when one was there).
func (j *cfJob) pointRecord(zone, name string) (created string, err error) {
	recs, err := j.addresses(zone, name)
	if err != nil {
		return "", err
	}
	for _, r := range recs {
		if !j.ours(r) {
			return "", errTaken(name)
		}
	}
	current := ""
	for _, r := range recs {
		if strings.EqualFold(strings.TrimSuffix(r.Content, "."), target(j.st.Tunnel)) {
			current = r.ID
			continue
		}
		if err := j.deleteRecord(zone, r.ID); err != nil { // it points at a former tunnel
			return "", err
		}
	}
	if current != "" {
		j.track(madeRecord{Name: name, Zone: zone, ID: current})
		return "", nil
	}
	id, err := j.newRecord(zone, name)
	if err != nil {
		return "", err
	}
	j.track(madeRecord{Name: name, Zone: zone, ID: id})
	return id, nil
}

// alive says whether the tunnel Zero2Dev made is still in Cloudflare.
func (j *cfJob) alive() (bool, error) {
	if j.st.Tunnel == "" {
		return false, nil
	}
	t, err := j.cl.Tunnel(j.ctx, j.st.Account, j.st.Tunnel)
	if cloudflare.IsNotFound(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return t.DeletedAt == "", nil
}

// ensureTunnel makes the tunnel when there is none, or none any more, and points Zero2Dev's records of names at
// it. Each step is stored at once, so that nothing made is forgotten when a later one fails.
func (j *cfJob) ensureTunnel(names []string) error {
	alive, err := j.alive()
	if err != nil {
		return err
	}
	if !alive {
		if j.st.Tunnel != "" {
			j.st.Former = append(j.st.Former, j.st.Tunnel)
			j.st.Tunnel, j.st.TunnelToken = "", ""
		}
		b := make([]byte, 3)
		if _, err := rand.Read(b); err != nil {
			return err
		}
		name := "zero2dev-" + hex.EncodeToString(b)
		id, err := j.cl.CreateTunnel(j.ctx, j.st.Account, name)
		if err != nil {
			return err
		}
		j.st.Tunnel, j.st.Applied = id, ""
		if err := j.save(); err != nil {
			return err
		}
		j.m.log(cloudflareLog, "zero2dev: made the tunnel "+name)
	}
	if j.st.TunnelToken == "" {
		tok, err := j.cl.TunnelToken(j.ctx, j.st.Account, j.st.Tunnel)
		if err != nil {
			return err
		}
		j.st.TunnelToken = tok
		if err := j.save(); err != nil {
			return err
		}
	}
	if len(j.st.Former) > 0 {
		return j.repoint(names)
	}
	return nil
}

// repoint moves the records Zero2Dev made from a former tunnel to the present one.
func (j *cfJob) repoint(names []string) error {
	for _, r := range slices.Clone(j.st.Records) {
		if !slices.Contains(names, r.Name) {
			if err := j.deleteOurs(r.Name); err != nil {
				return err
			}
			j.untrack(r.Name)
		} else if _, err := j.pointRecord(r.Zone, r.Name); err != nil {
			var ae *apperr.Error
			if !errors.As(err, &ae) || ae.Status != http.StatusConflict {
				return err
			}
			j.untrack(r.Name) // the user pointed it elsewhere: it is theirs now
		}
		if err := j.save(); err != nil {
			return err
		}
	}
	j.st.Former = nil
	return j.save()
}

// putIngress makes the tunnel's routes the names of its account, then 404 for everything else.
func (j *cfJob) putIngress(names []string, port int) error {
	var rules []cloudflare.Ingress
	for _, n := range j.inAccount(names) {
		rules = append(rules, cloudflare.Ingress{Hostname: n, Service: serviceURL(port), OriginRequest: &struct{}{}})
	}
	rules = append(rules, cloudflare.Ingress{Service: "http_status:404"})
	return j.cl.PutIngress(j.ctx, j.st.Account, j.st.Tunnel, rules)
}

// serviceURL is where a tunnel reaches the site server: 127.0.0.1, not localhost (nginx listens on IPv4 only).
func serviceURL(port int) string { return "http://127.0.0.1:" + strconv.Itoa(port) }

// publicNames are the sites' public hostnames, sorted, with name in place of the one of the site siteID.
func publicNames(d store.Data, siteID, name string) []string {
	var out []string
	for _, s := range d.Sites {
		h := s.PublicHostname
		if siteID != "" && s.ID == siteID {
			h = name
		}
		if h != "" {
			out = append(out, h)
		}
	}
	sort.Strings(out)
	return out
}

func signature(port int, names []string) string {
	return strconv.Itoa(port) + " " + strings.Join(names, ",")
}

// SetAPIToken stores an API token after asking Cloudflare what it can do. Nothing in Cloudflare changes.
func (m *Manager) SetAPIToken(token string) (ConnectorStatus, error) {
	token = strings.TrimSpace(token)
	refused := apperr.BadRequest("Cloudflare refused this API token. Copy it again, or make a new one.")
	if !apiTokenRE.MatchString(token) {
		return ConnectorStatus{}, refused
	}
	m.api.op.Lock()
	defer m.api.op.Unlock()
	st, err := m.readAPIState()
	if err != nil {
		return ConnectorStatus{}, err
	}
	j, cancel := m.job(token, st)
	defer cancel()
	if err := j.loadZones(); err != nil {
		if cloudflare.IsAuth(err) {
			return ConnectorStatus{}, refused
		}
		return ConnectorStatus{}, cfError(err)
	}
	if len(j.zones) == 0 {
		return ConnectorStatus{}, apperr.Conflict("This token can see no domain. Give it Zone: Read and DNS: Edit for your domain.")
	}
	var accounts []string
	for _, z := range j.zones {
		if z.Account.ID != "" && !slices.Contains(accounts, z.Account.ID) {
			accounts = append(accounts, z.Account.ID)
		}
	}
	if st.Tunnel != "" {
		// Another account's token could not look after what was made.
		if !slices.Contains(accounts, st.Account) {
			return ConnectorStatus{}, apperr.Conflict("This token sees no domain of the account that has Zero2Dev's tunnel. Make it for that account, or remove the present API token first.")
		}
		accounts = []string{st.Account}
	}
	allowed := false
	for _, a := range accounts {
		err := j.cl.CheckTunnelAccess(j.ctx, a)
		if err == nil {
			allowed = true
			break
		}
		if !cloudflare.IsAuth(err) {
			return ConnectorStatus{}, cfError(err)
		}
	}
	if !allowed {
		return ConnectorStatus{}, apperr.Conflict("This token may not manage tunnels. Give it Account: Cloudflare Tunnel: Edit.")
	}
	if err := m.writeFile(m.apiTokenPath(), []byte(token)); err != nil {
		return ConnectorStatus{}, err
	}
	m.syncSucceeded()
	if st.made() { // finish, with the new token, what the old one could not
		st.Applied = ""
		if err := m.writeAPIState(st); err != nil {
			return ConnectorStatus{}, err
		}
		m.spawn(func() { m.syncCloudflare(false) })
	}
	m.changed()
	return m.Connector(), nil
}

// RemoveAPIToken deletes what Zero2Dev made in Cloudflare and forgets the token. When Cloudflare cannot do it,
// nothing is forgotten. forget leaves Cloudflare alone.
func (m *Manager) RemoveAPIToken(forget bool) (ConnectorStatus, error) {
	m.api.op.Lock()
	defer m.api.op.Unlock()
	token := m.apiToken()
	if token == "" {
		return m.Connector(), nil
	}
	st, err := m.readAPIState()
	if err != nil && !forget {
		return ConnectorStatus{}, err
	}
	if !forget && st.made() {
		if err := m.removeMade(token, st); err != nil {
			return ConnectorStatus{}, cfError(err)
		}
	} else {
		m.Disconnect()
	}
	m.api.files.Lock()
	for _, p := range []string{m.apiStatePath(), m.apiTokenPath()} {
		if err = os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			break
		}
		err = nil
	}
	m.api.files.Unlock()
	if err != nil {
		return ConnectorStatus{}, apperr.Internal("cannot delete the API token's files: %v", err)
	}
	m.syncSucceeded()
	m.changed()
	return m.Connector(), nil
}

// removeMade deletes the records and the tunnel, then takes the public hostnames that had a record off their
// sites. The list of records is kept until all of it worked.
func (m *Manager) removeMade(token string, st apiState) (err error) {
	j, cancel := m.job(token, st)
	defer cancel()
	// Asked first: nothing is touched when Cloudflare cannot be reached.
	alive, err := j.alive()
	if err != nil {
		return err
	}
	j.st.Applied = ""
	if err := j.save(); err != nil {
		return err
	}
	// Until the tunnel is gone, a failure puts back the records already deleted.
	names, done := map[string]bool{}, false
	defer func() {
		if err == nil || done || !alive {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), apiDeadline)
		defer cancel()
		j.ctx = ctx
		for _, r := range slices.Clone(j.st.Records) {
			if names[r.Name] {
				_, _ = j.pointRecord(r.Zone, r.Name)
			}
		}
		_ = j.save()
	}()
	for _, r := range j.st.Records {
		names[r.Name] = true
		if err := j.deleteOurs(r.Name); err != nil {
			return err
		}
	}
	m.mu.Lock()
	wasOn := m.conn.wanted
	m.mu.Unlock()
	m.Disconnect()
	if alive {
		if err := j.cl.DeleteTunnel(j.ctx, j.st.Account, j.st.Tunnel); err != nil && !cloudflare.IsNotFound(err) {
			if wasOn {
				m.ensureConnector(true)
			}
			return err
		}
	}
	done = true
	if m.Sites != nil {
		for _, s := range m.st.Snapshot().Sites {
			if names[s.PublicHostname] {
				if _, err := m.Sites.SetPublicHostname(s.ID, ""); err != nil {
					return err
				}
			}
		}
	}
	m.log(cloudflareLog, "zero2dev: deleted the tunnel and the DNS records it made")
	return nil
}

// Zones are the domains an address can be on: those of the tunnel's account once there is a tunnel.
func (m *Manager) Zones() ([]Zone, error) {
	token := m.apiToken()
	if token == "" {
		return nil, apperr.Conflict("Save a Cloudflare API token first")
	}
	st, err := m.readAPIState()
	if err != nil {
		return nil, err
	}
	j, cancel := m.job(token, st)
	defer cancel()
	if err := j.loadZones(); err != nil {
		return nil, cfError(err)
	}
	var names []string
	for _, z := range j.zones {
		if st.Tunnel == "" || z.Account.ID == st.Account {
			names = append(names, z.Name)
		}
	}
	sort.Strings(names)
	out := []Zone{}
	for _, n := range slices.Compact(names) {
		out = append(out, Zone{Name: n})
	}
	return out, nil
}

// SetPublic gives a site its public address (""  takes it away). In api mode the Cloudflare side is done first,
// and the site is changed only when that worked; then the connector is started when it is off.
func (m *Manager) SetPublic(siteID, hostname string) (model.SiteView, error) {
	m.api.op.Lock()
	defer m.api.op.Unlock()
	token := m.apiToken()
	if token == "" {
		return m.Sites.SetPublicHostname(siteID, hostname)
	}
	name, old, err := m.Sites.PlanPublicHostname(siteID, hostname)
	if err != nil {
		return model.SiteView{}, err
	}
	st, err := m.readAPIState()
	if err != nil {
		return model.SiteView{}, err
	}
	if name == "" && (old == "" || !st.made()) { // nothing of Zero2Dev's in Cloudflare
		return m.Sites.SetPublicHostname(siteID, "")
	}
	j, cancel := m.job(token, st)
	defer cancel()
	view, err := j.publish(siteID, name, old)
	if err != nil {
		m.log(cloudflareLog, "zero2dev: "+err.Error())
		return model.SiteView{}, cfError(err)
	}
	m.syncSucceeded()
	m.ensureConnector(name != "")
	m.changed()
	return view, nil
}

// publish does one address change: routes, the new record, the old record, then the site. What was done is
// taken back when a later step fails.
func (j *cfJob) publish(siteID, name, old string) (view model.SiteView, err error) {
	d := j.m.st.Snapshot()
	port := d.Settings.ProxyHTTPPort
	before, after := publicNames(d, "", ""), publicNames(d, siteID, name)
	if err := j.loadZones(); err != nil {
		return view, err
	}
	var zone cloudflare.Zone
	if name != "" {
		z, ok := j.zoneFor(name)
		if !ok || j.st.Tunnel != "" && z.Account.ID != j.st.Account {
			return view, apperr.Conflict("%s is not on a domain this API token can manage", name)
		}
		// Before anything is made: a name that is taken changes nothing at all.
		recs, err := j.addresses(z.ID, name)
		if err != nil {
			return view, err
		}
		if slices.ContainsFunc(recs, func(r cloudflare.Record) bool { return !j.ours(r) }) {
			return view, errTaken(name)
		}
		zone = z
		if j.st.Tunnel == "" {
			j.st.Account = z.Account.ID
		}
	}
	j.st.Applied = "" // until this worked, a later sync puts things right
	if err := j.save(); err != nil {
		return view, err
	}
	alive := false
	if name != "" || len(j.inAccount(after)) > 0 { // some name needs the tunnel
		// The old address stays one of the names until it is deleted below.
		if err := j.ensureTunnel(append(slices.Clone(after), old)); err != nil {
			return view, err
		}
		alive = true
	} else if alive, err = j.alive(); err != nil {
		return view, err
	}

	var undo []func()
	defer func() {
		if err == nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), apiDeadline)
		defer cancel()
		j.ctx = ctx // the failure may have been the deadline
		for i := len(undo) - 1; i >= 0; i-- {
			undo[i]()
		}
		_ = j.save()
	}()
	if alive {
		if err := j.putIngress(after, port); err != nil {
			return view, err
		}
		undo = append(undo, func() { _ = j.putIngress(before, port) })
	}
	if name != "" {
		created, err := j.pointRecord(zone.ID, name)
		if err != nil {
			return view, err
		}
		if created != "" {
			undo = append(undo, func() {
				if j.deleteRecord(zone.ID, created) == nil {
					j.untrack(name)
				}
			})
		}
		if err := j.save(); err != nil {
			return view, err
		}
	}
	if old != "" && old != name {
		if err := j.deleteOurs(old); err != nil {
			return view, err
		}
	}
	if view, err = j.m.Sites.SetPublicHostname(siteID, name); err != nil {
		return view, err
	}
	if old != name {
		j.untrack(old)
	}
	j.st.Applied = signature(port, after)
	if err := j.m.writeAPIState(j.st); err != nil {
		j.m.log(cloudflareLog, "zero2dev: "+err.Error()) // the change itself is made
	}
	what := "published " + name
	if name == "" {
		what = "removed " + old
	}
	j.m.log(cloudflareLog, "zero2dev: "+what)
	return view, nil
}

// checkSync starts a background sync when the sites' addresses or the http port are not what Cloudflare was
// last given: a deleted site, a changed port, or an earlier failure.
func (m *Manager) checkSync() {
	if m.apiToken() == "" {
		return
	}
	st, err := m.readAPIState()
	if err != nil || !st.made() {
		return
	}
	d := m.st.Snapshot()
	if st.Applied == signature(d.Settings.ProxyHTTPPort, publicNames(d, "", "")) {
		return
	}
	m.spawn(func() { m.syncCloudflare(false) })
}

// syncCloudflare makes Cloudflare match the sites. repair is for a connector whose tunnel was refused: it does
// something only when the tunnel is gone, and then makes a new one.
func (m *Manager) syncCloudflare(repair bool) {
	m.api.op.Lock()
	defer m.api.op.Unlock()
	m.mu.Lock()
	closed := m.api.closed
	m.mu.Unlock()
	token := m.apiToken()
	st, err := m.readAPIState()
	if closed {
		return
	}
	if err != nil {
		m.syncFailed(err, repair)
		return
	}
	d := m.st.Snapshot()
	port, names := d.Settings.ProxyHTTPPort, publicNames(d, "", "")
	if token == "" || !st.made() || !repair && st.Applied == signature(port, names) {
		m.syncSucceeded()
		return
	}
	j, cancel := m.job(token, st)
	defer cancel()
	if repair {
		alive, err := j.alive()
		if err != nil {
			m.syncFailed(err, repair)
			return
		}
		if alive {
			return // the refusal had another cause, which the connector shows
		}
	}
	if err := j.sync(port, names); err != nil {
		m.syncFailed(err, repair)
		return
	}
	m.syncSucceeded()
	// Only a new tunnel starts a connector that is off: starting a deleted one again would go round in circles.
	m.ensureConnector(j.st.Tunnel != "" && j.st.Tunnel != st.Tunnel && repair)
}

func (j *cfJob) sync(port int, names []string) error {
	if err := j.loadZones(); err != nil {
		return err
	}
	alive := false
	if len(j.inAccount(names)) > 0 {
		if err := j.ensureTunnel(names); err != nil {
			return err
		}
		alive = true
	} else {
		var err error
		if alive, err = j.alive(); err != nil {
			return err
		}
	}
	if alive {
		if err := j.putIngress(names, port); err != nil {
			return err
		}
	}
	for _, r := range slices.Clone(j.st.Records) {
		if slices.Contains(names, r.Name) {
			continue
		}
		if err := j.deleteOurs(r.Name); err != nil {
			return err
		}
		j.untrack(r.Name)
		if err := j.save(); err != nil {
			return err
		}
		j.m.log(cloudflareLog, "zero2dev: removed "+r.Name)
	}
	if !alive && j.st.Tunnel != "" { // deleted in Cloudflare and no name needs one: the next address makes another
		j.st.Former = append(j.st.Former, j.st.Tunnel)
		j.st.Tunnel, j.st.TunnelToken = "", ""
	}
	j.st.Applied = signature(port, names)
	return j.save()
}

// syncFailed shows why and plans another try.
func (m *Manager) syncFailed(err error, repair bool) {
	why := "Could not update Cloudflare: " + strings.TrimPrefix(cfError(err).Error(), "Cloudflare: ")
	m.log(cloudflareLog, "zero2dev: "+why)
	m.mu.Lock()
	m.cancelSyncLocked()
	m.api.err = why
	if !m.api.closed {
		if m.api.delay == 0 {
			m.api.delay = syncFirst
		}
		wait, seq := m.api.delay, m.api.seq
		m.api.delay = min(2*wait, syncMax)
		m.api.cancel = m.After(wait, func() {
			m.mu.Lock()
			due := seq == m.api.seq
			m.mu.Unlock()
			if due {
				m.syncCloudflare(repair)
			}
		})
	}
	m.mu.Unlock()
	m.changed()
}

func (m *Manager) cancelSyncLocked() {
	m.api.seq++
	if m.api.cancel != nil {
		m.api.cancel()
		m.api.cancel = nil
	}
}

// syncSucceeded forgets an earlier failure and its retry.
func (m *Manager) syncSucceeded() {
	m.mu.Lock()
	had := m.api.err != ""
	m.cancelSyncLocked()
	m.api.err, m.api.delay = "", 0
	m.mu.Unlock()
	if had {
		m.changed()
	}
}

// ensureConnector brings the connector in line with the tunnel: one that is on restarts when it runs another
// token, and one that is off is started when start says so.
func (m *Manager) ensureConnector(start bool) {
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	token := m.readToken()
	m.mu.Lock()
	wanted, running, closed := m.conn.wanted, "", m.api.closed
	if m.conn.run != nil {
		running = m.conn.run.token
	}
	m.mu.Unlock()
	switch {
	case token == "" || closed:
		return
	case wanted && running == token:
		return
	case wanted && running == "":
		return // the start that is waiting reads the token then
	case wanted:
		m.stopConnector()
	case !start:
		return
	}
	if err := m.connect(); err != nil {
		m.failConnector(err.Error())
	}
	m.changed()
}
