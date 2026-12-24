package api

import (
	"net/http"
	"path/filepath"
	"strconv"
	"strings"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
	"zero2dev/internal/portcheck"
	"zero2dev/internal/sites"
)

// portsView is what GET /api/sites/ports answers: one report per port (http first) and whether the
// site server can use both.
type portsView struct {
	Ports []portcheck.Report `json:"ports"`
	Ready bool               `json:"ready"`
}

// checkPorts says whether the two site-server ports can be used and, if not, what holds them
// (docs/API.md, "Amendment: 0.0.7"). It changes nothing; ?http= and ?https= ask about other ports
// than the current settings (the Settings page asks about 80 and 443 before it saves them).
func (s *Server) checkPorts(w http.ResponseWriter, r *http.Request) error {
	st := s.Store.Snapshot().Settings
	port := func(key string, def int) (int, error) {
		v := r.URL.Query().Get(key)
		if v == "" {
			return def, nil
		}
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 65535 {
			return 0, apperr.BadRequest("%s must be a port from 1 to 65535", key)
		}
		return n, nil
	}
	httpPort, err := port("http", st.ProxyHTTPPort)
	if err != nil {
		return err
	}
	httpsPort, err := port("https", st.ProxyHTTPSPort)
	if err != nil {
		return err
	}
	if httpPort == httpsPort {
		return apperr.BadRequest("http and https must be different ports")
	}
	check := s.PortCheck
	if check == nil {
		check = func(ports []int, own func(portcheck.Holder) bool) []portcheck.Report {
			return portcheck.Check(portcheck.Default(), ports, own)
		}
	}
	v := portsView{Ports: check([]int{httpPort, httpsPort}, s.ownsSiteServer())}
	v.Ready = true
	for _, p := range v.Ports {
		v.Ready = v.Ready && p.Usable
	}
	writeJSON(w, 200, v)
	return nil
}

// ownsSiteServer tells whether a listener is Zero2Dev's own site server: the process of a running
// Caddy or nginx service, or (nginx has worker processes of its own) a caddy or nginx program started
// from the folder Zero2Dev installs runtimes in.
func (s *Server) ownsSiteServer() func(portcheck.Holder) bool {
	pids := map[int]bool{}
	running := false
	for _, svc := range s.Store.Snapshot().Services {
		if svc.Kind != "caddy" && !sites.IsSitesNginx(svc) {
			continue
		}
		if a := s.Sup.Apply(svc); a.State == model.StateRunning {
			running = true
			if a.Pid > 0 {
				pids[a.Pid] = true
			}
		}
	}
	bin := strings.ToLower(filepath.Clean(s.Cfg.BinDir)) + string(filepath.Separator)
	return func(h portcheck.Holder) bool {
		if pids[h.PID] {
			return true
		}
		prog := strings.ToLower(h.Program)
		return running && (prog == "caddy.exe" || prog == "nginx.exe") && strings.HasPrefix(strings.ToLower(h.Path), bin)
	}
}
