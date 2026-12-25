package tunnel

// The connector is the second way out: one cloudflared for all sites, run with the token of a tunnel the user
// made in Cloudflare's dashboard, or of the one Zero2Dev made with the user's API token (auto.go). Cloudflare
// holds the routes (the public hostnames of that tunnel); the site server answers each name
// (model.Site.PublicHostname). A pasted token is kept in <data>\cloudflared\token. The token goes to cloudflared
// in the environment variable TUNNEL_TOKEN (never on the command line) and is taken out of every line that is
// logged or shown.

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/fsutil"
)

// States of the connector.
const (
	ConnectorOff        = "off"
	ConnectorConnecting = "connecting" // cloudflared runs, or is about to be started again
	ConnectorConnected  = "connected"  // at least one connection to Cloudflare is registered
	ConnectorFailed     = "failed"     // it gave up; Error says why
)

// ConnectorStatus is what the dashboard sees of the connector. It never holds the token.
type ConnectorStatus struct {
	State       string `json:"state"`
	Mode        string `json:"mode"` // ModeAPI while an API token is stored
	HasToken    bool   `json:"hasToken"`
	HasAPIToken bool   `json:"hasApiToken"`
	KeepOn      bool   `json:"keepOn"`
	Error       string `json:"error"` // the connector's, and why the last background sync with Cloudflare failed
	// Service is the service URL to give a public hostname in Cloudflare. 127.0.0.1, not localhost: nginx listens
	// on IPv4 only.
	Service string `json:"service"`
}

const (
	// A cloudflared that ended by itself is started again after retryFirst, then twice as long each time up to
	// retryMax. A connection that registers starts the waits over.
	retryFirst = 2 * time.Second
	retryMax   = 60 * time.Second
	// maxRefusals is how often in a row Cloudflare may refuse the token before the connector gives up. More than
	// once, because a tunnel that was just made can take a moment to be known (cloudflared retries it too).
	maxRefusals = 4
	// connectorLog marks the connector's lines in logs\cloudflared.log.
	connectorLog = "connector"
)

var (
	connIndexRE = regexp.MustCompile(`connIndex"?[=:]"?([0-9]+)`)
	// errLineRE is an error line of cloudflared's console log: "<time> ERR <text>".
	errLineRE = regexp.MustCompile(`^\S+ ERR (.*)$`)
	// tokenRE is anything that looks like a tunnel token (base64 of a JSON object), ours or not.
	tokenRE = regexp.MustCompile(`eyJ[A-Za-z0-9+/_-]{40,}={0,2}`)
	uuidRE  = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
)

// connRun is one cloudflared of the connector.
type connRun struct {
	proc    Proc
	token   string
	tail    []string
	conns   map[string]bool // the connections (connIndex) registered now
	refused int             // refusals of the token since the last connection that registered
	why     string          // what Cloudflare said when it refused
	api     bool            // it runs the tunnel Zero2Dev made
}

// connector is the state of the connector. op serialises what starts and stops cloudflared; everything else is
// guarded by Manager.mu.
type connector struct {
	op     sync.Mutex
	wanted bool   // it should be running: restart it when it ends
	state  string // "" is off
	err    string
	why    string   // why cloudflared last ended: shown while the next one starts
	run    *connRun // nil while off, failed or waiting to start again
	delay  time.Duration
	seq    int // names the pending retry: an older one does nothing
	cancel func() bool
}

// ExtractToken finds the tunnel token in what the user pasted: the token alone, or a whole command such as
// "cloudflared.exe service install eyJ..." or "... tunnel run --token eyJ...". A token is what cloudflared
// reads (connection.TunnelToken): base64 of {"a": account, "s": secret, "t": tunnel id}.
func ExtractToken(pasted string) (string, bool) {
	for _, f := range strings.Fields(pasted) {
		if i := strings.Index(f, "eyJ"); i > 0 { // --token=eyJ..., TUNNEL_TOKEN=eyJ...
			f = f[i:]
		}
		f = strings.Trim(f, "\"'`;")
		if isToken(f) {
			return f, true
		}
	}
	return "", false
}

func isToken(s string) bool {
	if len(s) > 4096 {
		return false
	}
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return false
	}
	var t struct {
		Account string `json:"a"`
		Secret  []byte `json:"s"`
		Tunnel  string `json:"t"`
	}
	return json.Unmarshal(b, &t) == nil && t.Account != "" && len(t.Secret) > 0 && uuidRE.MatchString(t.Tunnel)
}

func (m *Manager) tokenPath() string { return filepath.Join(m.home, "cloudflared", "token") }
func (m *Manager) connectorPath() string {
	return filepath.Join(m.home, "cloudflared", "connector.json")
}

func (m *Manager) pastedToken() string {
	b, err := os.ReadFile(m.tokenPath())
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// readToken is the tunnel token the connector starts with: the pasted one, or in api mode the one of the tunnel
// Zero2Dev made ("" until it made one).
func (m *Manager) readToken() string {
	if m.apiToken() == "" {
		return m.pastedToken()
	}
	st, _ := m.readAPIState()
	return st.TunnelToken
}

type connectorFile struct {
	KeepOn bool `json:"keepOn"`
}

func (m *Manager) keepOn() bool {
	var f connectorFile
	b, err := os.ReadFile(m.connectorPath())
	return err == nil && json.Unmarshal(b, &f) == nil && f.KeepOn
}

func (m *Manager) writeKeepOn(on bool) error {
	b, err := json.Marshal(connectorFile{KeepOn: on})
	if err == nil {
		err = fsutil.WriteFileAtomic(m.connectorPath(), b, 0o600)
	}
	if err != nil {
		return apperr.Internal("cannot write %s: %v", m.connectorPath(), err)
	}
	return nil
}

// Connector is the state of the connector.
func (m *Manager) Connector() ConnectorStatus {
	out := ConnectorStatus{
		Mode: ModeToken, HasToken: m.readToken() != "", HasAPIToken: m.apiToken() != "", KeepOn: m.keepOn(),
		Service: serviceURL(m.st.Snapshot().Settings.ProxyHTTPPort),
	}
	if out.HasAPIToken {
		out.Mode = ModeAPI
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	out.State, out.Error = m.conn.state, m.conn.err
	if out.State == "" {
		out.State = ConnectorOff
	}
	if out.HasAPIToken && m.api.err != "" {
		out.Error = strings.TrimSpace(out.Error + " " + m.api.err)
	}
	return out
}

// ConnectorPID is the process id of the connector's cloudflared (0: none runs).
func (m *Manager) ConnectorPID() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	if r := m.conn.run; r != nil {
		if p, ok := r.proc.(interface{ PID() int }); ok {
			return p.PID()
		}
	}
	return 0
}

// SetKeepOn says whether the connector starts with Zero2Dev. It starts or stops nothing now.
func (m *Manager) SetKeepOn(on bool) (ConnectorStatus, error) {
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	if err := m.writeKeepOn(on); err != nil {
		return ConnectorStatus{}, err
	}
	m.changed()
	return m.Connector(), nil
}

// SetToken stores the token found in pasted. A connector that is on starts again with it; in api mode the
// pasted token only waits for the API token to be removed.
func (m *Manager) SetToken(pasted string) (ConnectorStatus, error) {
	token, ok := ExtractToken(pasted)
	if !ok {
		return ConnectorStatus{}, apperr.BadRequest("That is not a tunnel token. Copy it from your tunnel's page in Cloudflare.")
	}
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	if err := fsutil.WriteFileAtomic(m.tokenPath(), []byte(token), 0o600); err != nil {
		return ConnectorStatus{}, apperr.Internal("cannot write %s: %v", m.tokenPath(), err)
	}
	if m.apiToken() != "" {
		m.changed()
		return m.Connector(), nil
	}
	m.mu.Lock()
	wanted := m.conn.wanted
	m.mu.Unlock()
	m.stopConnector() // also forgets a failure of the old token
	if wanted {
		if err := m.connect(); err != nil {
			m.failConnector(err.Error())
		}
	}
	m.changed()
	return m.Connector(), nil
}

// DeleteToken stops the connector and forgets the pasted token and keepOn. Once Zero2Dev has made its own tunnel
// (api mode), only the pasted token is forgotten: the connector and keepOn are about the other tunnel then.
func (m *Manager) DeleteToken() (ConnectorStatus, error) {
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	own := m.apiToken() != "" && m.readToken() != ""
	if !own {
		m.stopConnector()
	}
	if err := os.Remove(m.tokenPath()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return ConnectorStatus{}, apperr.Internal("cannot delete %s: %v", m.tokenPath(), err)
	}
	if !own {
		if err := m.writeKeepOn(false); err != nil {
			return ConnectorStatus{}, err
		}
	}
	m.changed()
	return m.Connector(), nil
}

// Connect starts the connector; one that already runs stays as it is.
func (m *Manager) Connect() (ConnectorStatus, error) {
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	if err := m.connect(); err != nil {
		return ConnectorStatus{}, err
	}
	return m.Connector(), nil
}

// Disconnect stops the connector.
func (m *Manager) Disconnect() ConnectorStatus {
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	if m.stopConnector() {
		m.changed()
	}
	return m.Connector()
}

// Autostart starts the connector when the user chose to have it with Zero2Dev and a token is stored. A problem
// is shown as the connector's failure.
func (m *Manager) Autostart() {
	if !m.keepOn() || m.readToken() == "" {
		return
	}
	if _, err := m.Connect(); err != nil {
		m.failConnector(err.Error())
		m.log(connectorLog, "zero2dev: not started: "+err.Error())
		m.changed()
	}
}

// failConnector records why the connector is not running.
func (m *Manager) failConnector(why string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.failLocked(why)
}

// failLocked gives up: no more retries. It returns the program still running, for the caller to stop without
// the lock.
func (m *Manager) failLocked(why string) Proc {
	var p Proc
	if m.conn.run != nil {
		p = m.conn.run.proc
	}
	m.cancelRetryLocked()
	m.conn.run, m.conn.wanted, m.conn.state, m.conn.err = nil, false, ConnectorFailed, why
	return p
}

func (m *Manager) cancelRetryLocked() {
	m.conn.seq++
	if m.conn.cancel != nil {
		m.conn.cancel()
		m.conn.cancel = nil
	}
}

// stopConnector ends the program and any retry, and reports whether the state changed. The caller holds conn.op.
func (m *Manager) stopConnector() bool {
	m.mu.Lock()
	was := m.conn.state
	var p Proc
	if m.conn.run != nil {
		p = m.conn.run.proc
	}
	m.cancelRetryLocked()
	m.conn.run, m.conn.wanted, m.conn.state, m.conn.err = nil, false, "", ""
	m.mu.Unlock()
	if p != nil {
		p.Stop()
	}
	return was != ""
}

// connect starts cloudflared unless it already runs. The caller holds conn.op.
func (m *Manager) connect() error {
	token := m.readToken()
	if token == "" {
		if m.apiToken() != "" {
			return apperr.Conflict("Give a site a public address first: Zero2Dev makes the tunnel with it")
		}
		return apperr.Conflict("Paste your tunnel token first")
	}
	bin := cloudflared(m.st.Snapshot())
	if bin == "" {
		return apperr.Conflict("Install cloudflared on the Runtimes page first")
	}
	m.mu.Lock()
	if m.conn.run != nil {
		m.mu.Unlock()
		return nil
	}
	m.cancelRetryLocked() // one that waited to be started again starts now
	m.conn.wanted, m.conn.delay, m.conn.err = true, retryFirst, ""
	m.mu.Unlock()
	if err := m.launch(bin, token); err != nil {
		err = apperr.Conflict("cloudflared could not be started: %v", err)
		m.failConnector(err.Error())
		m.changed()
		return err
	}
	m.changed()
	return nil
}

// launch starts one cloudflared. The caller holds conn.op.
func (m *Manager) launch(bin, token string) error {
	dir := filepath.Join(m.home, "cloudflared")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	config, err := WriteConfig(m.home)
	if err != nil {
		return err
	}
	st, _ := m.readAPIState()
	run := &connRun{token: token, conns: map[string]bool{}, api: m.apiToken() != "" && st.TunnelToken == token}
	m.mu.Lock()
	m.conn.run, m.conn.state = run, ConnectorConnecting
	m.mu.Unlock()
	// The log level is set because "connected" is read from an info line, whatever the user's environment says.
	proc, err := m.Run(bin, []string{"tunnel", "--no-autoupdate", "--config", config, "run"},
		[]string{"TUNNEL_TOKEN=" + token, "TUNNEL_LOGLEVEL=info"}, dir, func(line string) { m.connectorLine(run, line) })
	if err != nil {
		m.mu.Lock()
		m.conn.run = nil
		m.mu.Unlock()
		return errors.New(redact(err.Error(), token))
	}
	m.mu.Lock()
	run.proc = proc
	gone := m.conn.run != run // its output already ended it
	m.mu.Unlock()
	if gone {
		proc.Stop()
		return nil
	}
	go m.watchConnector(run)
	return nil
}

// redact takes the token out of a line that is logged or shown.
func redact(line, token string) string {
	if token != "" {
		line = strings.ReplaceAll(line, token, "<token>")
	}
	return tokenRE.ReplaceAllString(line, "<token>")
}

func refusedMessage(why string, api bool) string {
	msg := "Cloudflare refused the token"
	if api {
		msg = "Cloudflare refused the tunnel Zero2Dev made"
	}
	if why != "" {
		msg += " (" + why + ")"
	}
	if api {
		return msg + ". If the tunnel was deleted in Cloudflare, a new one is made; else press Start again in a moment."
	}
	return msg + ". Copy the token from your tunnel's page in Cloudflare again. A tunnel that was just made can take a moment: then press Start again."
}

// connectorLine reads one line of cloudflared's log. The texts are those of cloudflared's source
// (connection/observer.go, supervisor/tunnel.go, cmd/cloudflared/tunnel/subcommands.go).
func (m *Manager) connectorLine(run *connRun, line string) {
	line = redact(line, run.token)
	m.log(connectorLog, line)

	index := ""
	if f := connIndexRE.FindStringSubmatch(line); f != nil {
		index = f[1]
	}
	m.mu.Lock()
	if m.conn.run != run {
		m.mu.Unlock()
		return
	}
	run.tail = append(run.tail, short(line))
	if len(run.tail) > 20 {
		run.tail = run.tail[len(run.tail)-20:]
	}
	state, msg := m.conn.state, m.conn.err
	var stop Proc
	repair := false
	switch {
	case strings.Contains(line, "Registered tunnel connection"):
		run.conns[index] = true
		run.refused, m.conn.delay = 0, retryFirst
		m.conn.state, m.conn.err = ConnectorConnected, ""
	case strings.Contains(line, "Provided Tunnel token is not valid"):
		stop = m.failLocked("cloudflared says the token is not valid. Copy it from your tunnel's page in Cloudflare again.")
	case strings.Contains(line, "Register tunnel error from server side") && strings.Contains(line, "Unauthorized"):
		delete(run.conns, index)
		run.refused++
		run.why = errorField(line)
		if len(run.conns) == 0 {
			if run.refused >= maxRefusals {
				stop = m.failLocked(refusedMessage(run.why, run.api))
				repair = run.api
			} else {
				m.conn.state, m.conn.err = ConnectorConnecting, "Cloudflare refused the token ("+run.why+"), trying again"
			}
		}
	case strings.Contains(line, "Unregistered tunnel connection"), strings.Contains(line, "Connection terminated"),
		strings.Contains(line, "Retrying connection"), strings.Contains(line, "Serve tunnel error"):
		delete(run.conns, index)
		if len(run.conns) == 0 && m.conn.state == ConnectorConnected {
			m.conn.state, m.conn.err = ConnectorConnecting, "The connection to Cloudflare was lost; cloudflared is connecting again"
		}
	default:
		if f := errLineRE.FindStringSubmatch(line); f != nil && m.conn.state == ConnectorConnecting && run.refused == 0 {
			m.conn.err = "Not connected yet. cloudflared says: " + short(f[1])
		}
	}
	changed := state != m.conn.state || msg != m.conn.err
	m.mu.Unlock()
	if stop != nil {
		stop.Stop()
	}
	if changed {
		m.changed()
	}
	if repair { // the tunnel may have been deleted in Cloudflare
		m.spawn(func() { m.syncCloudflare(true) })
	}
}

// errorField is the error="..." of a log line ("Unauthorized" when it cannot be read).
func errorField(line string) string {
	if _, rest, ok := strings.Cut(line, `error="`); ok {
		if v, _, ok := strings.Cut(rest, `"`); ok {
			return short(v)
		}
	}
	return "Unauthorized"
}

func short(s string) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > 300 {
		return string(r[:300]) + "..."
	}
	return s
}

// watchConnector notices cloudflared ending by itself: it is started again after a while, unless Cloudflare
// refused the token.
func (m *Manager) watchConnector(run *connRun) {
	<-run.proc.Done()
	m.mu.Lock()
	if m.conn.run != run { // stopped or given up on purpose
		m.mu.Unlock()
		return
	}
	m.conn.run = nil
	if run.refused > 0 && len(run.conns) == 0 {
		m.failLocked(refusedMessage(run.why, run.api))
		m.mu.Unlock()
		m.changed()
		if run.api {
			m.spawn(func() { m.syncCloudflare(true) })
		}
		return
	}
	why := "cloudflared stopped"
	if err := run.proc.Err(); err != nil {
		why += ": " + redact(err.Error(), run.token)
	}
	if len(run.tail) > 0 {
		why += ". Last lines: " + strings.Join(lastN(run.tail, 3), " | ")
	}
	wait := m.retryLocked(why)
	m.mu.Unlock()
	m.log(connectorLog, "zero2dev: cloudflared stopped, starting it again in "+wait.String())
	m.changed()
}

// retryLocked plans the next start and returns how long it waits.
func (m *Manager) retryLocked(why string) time.Duration {
	wait := m.conn.delay
	m.conn.delay = min(2*wait, retryMax)
	m.cancelRetryLocked()
	seq := m.conn.seq
	m.conn.state = ConnectorConnecting
	m.conn.why = strings.TrimSuffix(why, ".") + "."
	m.conn.err = m.conn.why + " Trying again in " + strconv.Itoa(int(wait.Seconds())) + " seconds."
	m.conn.cancel = m.After(wait, func() { m.retryConnector(seq) })
	return wait
}

// retryConnector is the start after a wait.
func (m *Manager) retryConnector(seq int) {
	m.conn.op.Lock()
	defer m.conn.op.Unlock()
	m.mu.Lock()
	due := m.conn.wanted && m.conn.run == nil && seq == m.conn.seq
	if due {
		m.conn.err = m.conn.why // no longer waiting
	}
	m.mu.Unlock()
	if !due {
		return
	}
	token, bin := m.readToken(), cloudflared(m.st.Snapshot())
	if token == "" {
		// A connector with the pasted token that was on when an API token was saved stays on until the first
		// address makes Zero2Dev's own tunnel.
		token = m.pastedToken()
	}
	switch {
	case token == "":
		m.failConnector("Paste your tunnel token first")
	case bin == "":
		m.failConnector("Install cloudflared on the Runtimes page first")
	default:
		if err := m.launch(bin, token); err != nil {
			m.mu.Lock()
			m.retryLocked("cloudflared could not be started: " + err.Error())
			m.mu.Unlock()
		}
	}
	m.changed()
}
