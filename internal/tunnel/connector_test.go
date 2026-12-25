package tunnel

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"zero2dev/internal/store"
)

func token(secret string) string {
	s := base64.StdEncoding.EncodeToString([]byte(secret))
	return base64.StdEncoding.EncodeToString([]byte(`{"a":"0123456789abcdef","s":"` + s + `","t":"6ff42ae2-765d-4adf-8112-31c55c1551ef"}`))
}

var (
	tokenA = token("first secret, thirty-two bytes..")
	tokenB = token("second secret, thirty-two bytes.")
)

const (
	registered = "2026-12-01T10:00:02Z INF Registered tunnel connection connIndex=%d connection=x event=0 location=ams protocol=quic"
	refusal    = `2026-12-01T10:00:02Z ERR Register tunnel error from server side error="Unauthorized: Invalid tunnel secret" connIndex=0 event=0 ip=198.41.200.1`
)

func line(format, index string) string { return strings.Replace(format, "%d", index, 1) }

// connEnv is setup with a Run that also keeps every program's environment and process.
type connEnv struct {
	*env
	envs  [][]string
	procs []*fakeProc
	fail  error // what Run answers
}

func connSetup(t *testing.T) *connEnv {
	t.Helper()
	c := &connEnv{env: setup(t)}
	inner := c.m.Run
	c.m.Run = func(program string, args, environ []string, dir string, onLine func(string)) (Proc, error) {
		if c.fail != nil {
			return nil, c.fail
		}
		p, err := inner(program, args, environ, dir, onLine)
		c.envs = append(c.envs, environ)
		c.procs = append(c.procs, c.proc)
		return p, err
	}
	return c
}

func (c *connEnv) paste(t *testing.T, s string) ConnectorStatus {
	t.Helper()
	st, err := c.m.SetToken(s)
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func (c *connEnv) log(t *testing.T) string {
	t.Helper()
	b, _ := os.ReadFile(filepath.Join(c.home, "logs", "cloudflared.log"))
	return string(b)
}

func TestExtractToken(t *testing.T) {
	for _, in := range []string{
		tokenA,
		"  " + tokenA + "\r\n",
		"cloudflared.exe service install " + tokenA,
		"sudo cloudflared service install " + tokenA,
		"cloudflared tunnel --no-autoupdate run --token " + tokenA,
		"cloudflared tunnel run --token=" + tokenA,
		"docker run cloudflare/cloudflared:latest tunnel run --token \"" + tokenA + "\"",
		"TUNNEL_TOKEN=" + tokenA,
	} {
		if got, ok := ExtractToken(in); !ok || got != tokenA {
			t.Errorf("%q -> %q %v", in, got, ok)
		}
	}
	enc := func(v any) string { b, _ := json.Marshal(v); return base64.StdEncoding.EncodeToString(b) }
	for _, in := range []string{
		"", "cloudflared tunnel run", "eyJ", tokenA[:len(tokenA)-9],
		enc(map[string]string{"a": "x"}),
		enc(map[string]string{"a": "x", "s": "c2VjcmV0", "t": "not-a-uuid"}),
		enc(map[string]string{"alg": "HS256", "typ": "JWT"}),
	} {
		if got, ok := ExtractToken(in); ok {
			t.Errorf("%q accepted as %q", in, got)
		}
	}
}

func TestConnectorNeedsATokenAndCloudflared(t *testing.T) {
	c := connSetup(t)
	_, err := c.m.Connect()
	wantCode(t, err, 409)
	if err.Error() != "Paste your tunnel token first" {
		t.Fatal(err)
	}
	_, err = c.m.SetToken("cloudflared tunnel run")
	wantCode(t, err, 400)
	if st := c.paste(t, tokenA); st.State != ConnectorOff || !st.HasToken || st.Error != "" || st.Service != "http://127.0.0.1:80" {
		t.Fatalf("a token alone starts nothing: %+v", st)
	}
	_ = c.st.Update(func(d *store.Data) error { d.Runtimes = nil; return nil })
	_, err = c.m.Connect()
	wantCode(t, err, 409)
	if err.Error() != "Install cloudflared on the Runtimes page first" {
		t.Fatal(err)
	}
	if len(c.procs) != 0 {
		t.Fatal("nothing may start")
	}
}

func TestConnectorRunsWithTheTokenInTheEnvironmentOnly(t *testing.T) {
	c := connSetup(t)
	c.paste(t, "cloudflared.exe service install "+tokenA)
	st, err := c.m.Connect()
	if err != nil || st.State != ConnectorConnecting {
		t.Fatalf("%+v %v", st, err)
	}
	own := filepath.Join(c.home, "cloudflared", "zero2dev.yml")
	if !slices.Equal(c.args, []string{"tunnel", "--no-autoupdate", "--config", own, "run"}) || c.dir != filepath.Join(c.home, "cloudflared") {
		t.Fatalf("args %v dir %s", c.args, c.dir)
	}
	if !slices.Contains(c.envs[0], "TUNNEL_TOKEN="+tokenA) {
		t.Fatal("the token goes in TUNNEL_TOKEN")
	}
	c.emit("2026-12-01T10:00:01Z INF Starting tunnel tunnelID=6ff42ae2 token=" + tokenA)
	c.emit(line(registered, "0"))
	c.emit(line(registered, "1"))
	if st = c.m.Connector(); st.State != ConnectorConnected || st.Error != "" {
		t.Fatalf("%+v", st)
	}
	// asking again starts nothing
	if st, err = c.m.Connect(); err != nil || st.State != ConnectorConnected || len(c.procs) != 1 {
		t.Fatalf("%+v %v", st, err)
	}
	if log := c.log(t); strings.Contains(log, tokenA) || !strings.Contains(log, "token=<token>") {
		t.Fatalf("the token is taken out of the log:\n%s", log)
	}
	if b, _ := json.Marshal(st); strings.Contains(string(b), tokenA) {
		t.Fatalf("the status holds the token: %s", b)
	}
	// one connection left is still connected; none left is connecting again
	c.emit("2026-12-01T10:05:00Z INF Retrying connection in up to 1s connIndex=0 event=0")
	if st = c.m.Connector(); st.State != ConnectorConnected {
		t.Fatalf("%+v", st)
	}
	c.emit("2026-12-01T10:05:00Z ERR Connection terminated error=EOF connIndex=1")
	if st = c.m.Connector(); st.State != ConnectorConnecting || st.Error == "" {
		t.Fatalf("%+v", st)
	}
	c.emit(line(registered, "1"))
	if st = c.m.Connector(); st.State != ConnectorConnected || st.Error != "" {
		t.Fatalf("%+v", st)
	}
	if st = c.m.Disconnect(); st.State != ConnectorOff || st.Error != "" || c.procs[0].stops() != 1 || !st.HasToken {
		t.Fatalf("%+v", st)
	}
}

func TestConnectorIsStartedAgainWithALongerWaitEachTime(t *testing.T) {
	c := connSetup(t)
	c.paste(t, tokenA)
	_, _ = c.m.Connect()
	exit := func() {
		n := len(c.delays)
		c.emit("2026-12-01T10:00:01Z ERR Failed to dial a quic connection error=\"no route\" token=" + tokenA)
		if st := c.m.Connector(); st.State != ConnectorConnecting || !strings.Contains(st.Error, "no route") || strings.Contains(st.Error, tokenA) {
			t.Fatalf("why it is not connected: %+v", st)
		}
		c.proc.exit(errors.New("exit status 1"))
		waitFor(t, func() bool { return c.m.ConnectorPID() == 0 && strings.Contains(c.m.Connector().Error, "Trying again") })
		st := c.m.Connector()
		if st.State != ConnectorConnecting || !strings.Contains(st.Error, "exit status 1") || !strings.Contains(st.Error, "no route") || strings.Contains(st.Error, tokenA) {
			t.Fatalf("%+v", st)
		}
		if len(c.delays) != n+1 {
			t.Fatalf("one retry planned: %v", c.delays)
		}
	}
	for range 7 {
		exit()
		c.fire()
		if st := c.m.Connector(); st.State != ConnectorConnecting || !strings.Contains(st.Error, "no route") || strings.Contains(st.Error, "Trying again") {
			t.Fatalf("started again, it says why but no longer that it waits: %+v", st)
		}
	}
	s := time.Second
	if want := []time.Duration{2 * s, 4 * s, 8 * s, 16 * s, 32 * s, 60 * s, 60 * s}; !slices.Equal(c.delays, want) {
		t.Fatalf("waits %v", c.delays)
	}
	if len(c.procs) != 8 {
		t.Fatalf("%d programs", len(c.procs))
	}
	c.emit(line(registered, "0")) // a connection that registers starts the waits over
	c.emit("2026-12-01T10:00:09Z INF Unregistered tunnel connection connIndex=0")
	exit()
	if d := c.delays[len(c.delays)-1]; d != 2*s {
		t.Fatalf("waits start over: %v", d)
	}
	// a Stop ends the wait: the timer that fires late starts nothing
	c.m.Disconnect()
	c.fire()
	if len(c.procs) != 8 || c.m.Connector().State != ConnectorOff {
		t.Fatalf("%d programs, %+v", len(c.procs), c.m.Connector())
	}
}

func TestARetryThatCannotStartIsPlannedAgainOrGivenUp(t *testing.T) {
	c := connSetup(t)
	c.paste(t, tokenA)
	_, _ = c.m.Connect()
	c.proc.exit(nil)
	waitFor(t, func() bool { return strings.Contains(c.m.Connector().Error, "Trying again") })
	c.fail = errors.New("access denied")
	c.fire()
	if st := c.m.Connector(); st.State != ConnectorConnecting || !strings.Contains(st.Error, "access denied") || c.delays[len(c.delays)-1] != 4*time.Second {
		t.Fatalf("%+v %v", st, c.delays)
	}
	_ = c.st.Update(func(d *store.Data) error { d.Runtimes = nil; return nil })
	c.fire()
	if st := c.m.Connector(); st.State != ConnectorFailed || !strings.Contains(st.Error, "Install cloudflared") {
		t.Fatalf("%+v", st)
	}
}

func TestARefusedTokenEndsAsFailed(t *testing.T) {
	c := connSetup(t)
	c.paste(t, tokenA)
	_, _ = c.m.Connect()
	for i := 1; i < maxRefusals; i++ {
		c.emit(refusal)
		c.emit("2026-12-01T10:00:02Z INF Retrying connection in up to 2s connIndex=0")
		if st := c.m.Connector(); st.State != ConnectorConnecting || !strings.Contains(st.Error, "Invalid tunnel secret") {
			t.Fatalf("refusal %d: %+v", i, st)
		}
	}
	c.emit(refusal)
	st := c.m.Connector()
	if st.State != ConnectorFailed || !strings.Contains(st.Error, "Cloudflare refused the token (Unauthorized: Invalid tunnel secret)") {
		t.Fatalf("%+v", st)
	}
	if c.procs[0].stops() != 1 || len(c.delays) != 0 {
		t.Fatalf("the program is stopped and not started again: %d %v", c.procs[0].stops(), c.delays)
	}
	// a new token forgets the failure; Start tries again
	if st = c.paste(t, tokenB); st.State != ConnectorOff || st.Error != "" {
		t.Fatalf("%+v", st)
	}
	if _, err := c.m.Connect(); err != nil || len(c.procs) != 2 {
		t.Fatal(err)
	}
	// cloudflared giving up by itself after a refusal is a failure too
	c.emit(refusal)
	c.proc.exit(errors.New("exit status 1"))
	waitFor(t, func() bool { return c.m.Connector().State == ConnectorFailed })
	if len(c.delays) != 0 {
		t.Fatalf("no retry: %v", c.delays)
	}
	// and so is a token cloudflared itself cannot read
	_, _ = c.m.Connect()
	c.emit("Provided Tunnel token is not valid.")
	if st = c.m.Connector(); st.State != ConnectorFailed || !strings.Contains(st.Error, "not valid") {
		t.Fatalf("%+v", st)
	}
}

func TestANewTokenRestartsAndDeletingItStopsEverything(t *testing.T) {
	c := connSetup(t)
	c.paste(t, tokenA)
	if st, err := c.m.SetKeepOn(true); err != nil || !st.KeepOn || st.State != ConnectorOff {
		t.Fatalf("%+v %v", st, err)
	}
	_, _ = c.m.Connect()
	st := c.paste(t, tokenB)
	if st.State != ConnectorConnecting || len(c.procs) != 2 || c.procs[0].stops() != 1 || !slices.Contains(c.envs[1], "TUNNEL_TOKEN="+tokenB) {
		t.Fatalf("%+v", st)
	}
	st, err := c.m.DeleteToken()
	if err != nil || st.State != ConnectorOff || st.HasToken || st.KeepOn || c.procs[1].stops() != 1 {
		t.Fatalf("%+v %v", st, err)
	}
	if _, err := os.Stat(filepath.Join(c.home, "cloudflared", "token")); !os.IsNotExist(err) {
		t.Fatal("the token file stays")
	}
	if _, err := c.m.DeleteToken(); err != nil {
		t.Fatal("deleting twice is fine:", err)
	}
}

func TestAutostartAndStopAll(t *testing.T) {
	c := connSetup(t)
	c.m.Autostart() // nothing chosen
	c.paste(t, tokenA)
	c.m.Autostart() // a token, but not to be started with Zero2Dev
	if len(c.procs) != 0 {
		t.Fatal("nothing may start")
	}
	_, _ = c.m.SetKeepOn(true)
	c.m.Autostart()
	if len(c.procs) != 1 || c.m.Connector().State != ConnectorConnecting {
		t.Fatalf("%+v", c.m.Connector())
	}
	c.m.StopAll()
	if c.procs[0].stops() != 1 || c.m.Connector().State != ConnectorOff {
		t.Fatalf("%+v", c.m.Connector())
	}
	if !c.m.Connector().KeepOn {
		t.Fatal("stopping the daemon keeps the choice")
	}
	_ = c.st.Update(func(d *store.Data) error { d.Runtimes = nil; return nil })
	c.m.Autostart()
	if st := c.m.Connector(); st.State != ConnectorFailed || st.Error != "Install cloudflared on the Runtimes page first" {
		t.Fatalf("%+v", st)
	}
}
