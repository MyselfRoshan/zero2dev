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
