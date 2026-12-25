package api

import (
	"net/http"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
	"zero2dev/internal/tunnel"
)

func (s *Server) tunnelsOrNotSupported() (*tunnel.Manager, error) {
	if s.Tunnels == nil {
		return nil, apperr.New(http.StatusNotImplemented, "not_supported", "sharing a site is not available in this build")
	}
	return s.Tunnels, nil
}

// listTunnels answers GET /api/tunnels: the sites that are shared now (docs/API.md, "Amendment: 0.0.7").
func (s *Server) listTunnels(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	writeJSON(w, 200, m.List())
	return nil
}

// shareSite answers POST /api/sites/{id}/share {"hours": 4}: starts a Cloudflare quick tunnel to the site.
func (s *Server) shareSite(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	var in struct {
		Hours int `json:"hours"`
	}
	if r.ContentLength != 0 {
		if err := decode(w, r, &in); err != nil {
			return err
		}
	}
	t, err := m.Start(r.PathValue("id"), in.Hours)
	if err != nil {
		return err
	}
	writeJSON(w, 200, t)
	return nil
}

// unshareSite answers DELETE /api/sites/{id}/share: ends the tunnel.
func (s *Server) unshareSite(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	if err := m.Stop(r.PathValue("id")); err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// siteServerRunning is the check the tunnel manager makes before it starts: Caddy (or the managed nginx)
// has to run, or the address it prints would show an error page.
func (s *Server) siteServerRunning() bool {
	d := s.Store.Snapshot()
	id := siteServerServiceID(d)
	if id == "" {
		return false
	}
	for _, sv := range d.Services {
		if sv.ID == id {
			return s.Sup.State(id) == model.StateRunning
		}
	}
	return false
}

// getTunnel answers GET /api/tunnel: the connector of the user's own Cloudflare tunnel.
func (s *Server) getTunnel(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	writeJSON(w, 200, m.Connector())
	return nil
}

// putTunnel answers PUT /api/tunnel {"keepOn": true}: whether the connector starts with Zero2Dev.
func (s *Server) putTunnel(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	var in struct {
		KeepOn *bool `json:"keepOn"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	if in.KeepOn == nil {
		return apperr.BadRequest("keepOn is required")
	}
	c, err := m.SetKeepOn(*in.KeepOn)
	if err != nil {
		return err
	}
	writeJSON(w, 200, c)
	return nil
}

// putTunnelToken answers PUT /api/tunnel/token {"token": "..."}. The token is never sent back.
func (s *Server) putTunnelToken(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	var in struct {
		Token string `json:"token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	c, err := m.SetToken(in.Token)
	if err != nil {
		return err
	}
	writeJSON(w, 200, c)
	return nil
}

// deleteTunnelToken answers DELETE /api/tunnel/token.
func (s *Server) deleteTunnelToken(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	c, err := m.DeleteToken()
	if err != nil {
		return err
	}
	writeJSON(w, 200, c)
	return nil
}

// startTunnel answers POST /api/tunnel/start.
func (s *Server) startTunnel(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	c, err := m.Connect()
	if err != nil {
		return err
	}
	writeJSON(w, 200, c)
	return nil
}

// stopTunnel answers POST /api/tunnel/stop.
func (s *Server) stopTunnel(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	writeJSON(w, 200, m.Disconnect())
	return nil
}

// putAPIToken answers PUT /api/tunnel/api-token {"token": "..."}. The token is never sent back.
func (s *Server) putAPIToken(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	var in struct {
		Token string `json:"token"`
	}
	if err := decode(w, r, &in); err != nil {
		return err
	}
	c, err := m.SetAPIToken(in.Token)
	if err != nil {
		return err
	}
	writeJSON(w, 200, c)
	return nil
}

// deleteAPIToken answers DELETE /api/tunnel/api-token[?forget=true].
func (s *Server) deleteAPIToken(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	c, err := m.RemoveAPIToken(r.URL.Query().Get("forget") == "true")
	if err != nil {
		return err
	}
	writeJSON(w, 200, c)
	return nil
}

// listZones answers GET /api/tunnel/zones: the domains an address can be on.
func (s *Server) listZones(w http.ResponseWriter, r *http.Request) error {
	m, err := s.tunnelsOrNotSupported()
	if err != nil {
		return err
	}
	zones, err := m.Zones()
	if err != nil {
		return err
	}
	writeJSON(w, 200, zones)
	return nil
}
