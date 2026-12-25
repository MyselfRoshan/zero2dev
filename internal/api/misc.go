package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/installer"
	"zero2dev/internal/model"
	"zero2dev/internal/sites"
	"zero2dev/internal/store"
)

func (s *Server) status(w http.ResponseWriter, r *http.Request) error {
	d := s.Store.Snapshot()
	running := 0
	for _, sv := range d.Services {
		if s.Sup.State(sv.ID) == model.StateRunning {
			running++
		}
	}
	writeJSON(w, 200, map[string]any{
		"version": s.Version, "uptimeSeconds": int64(time.Since(s.Started).Seconds()),
		"os": runtime.GOOS, "arch": runtime.GOARCH, "homeDir": s.Cfg.Home, "binDir": s.Cfg.BinDir,
		"homeSource": s.Cfg.HomeSource, "portable": s.Cfg.Portable(), "exeDir": s.Cfg.ExeDir,
		"folderPicker": s.PickFolder != nil,
		"counts":       map[string]int{"services": len(d.Services), "running": running, "runtimes": len(d.Runtimes), "sites": len(d.Sites)},
	})
	return nil
}

func (s *Server) settings() model.Settings {
	st := s.Store.Snapshot().Settings
	st.APIPort, st.HomeDir = s.Cfg.Port, s.Cfg.Home
	st.SiteServer = sites.Server(st)
	return st
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, 200, s.settings())
	return nil
}

// settingsInput: every field optional (nil = unchanged). apiPort/homeDir are
// accepted and ignored because the UI echoes whole Settings objects back.
type settingsInput struct {
	APIPort            *int    `json:"apiPort"`
	HomeDir            *string `json:"homeDir"`
	DomainSuffix       *string `json:"domainSuffix"`
	ProxyHTTPPort      *int    `json:"proxyHttpPort"`
	ProxyHTTPSPort     *int    `json:"proxyHttpsPort"`
	OpenBrowserOnStart *bool   `json:"openBrowserOnStart"`
	TrustLocalCA       *bool   `json:"trustLocalCA"`
	DownloadProxy      *string `json:"downloadProxy"`
	SiteServer         *string `json:"siteServer"`
	Theme              *string `json:"theme"`
	Accent             *string `json:"accent"`
	// Portable is accepted and ignored: only a migration changes it, and the UI echoes the whole
	// Settings object (which has it once a migration ran) back on Save.
	Portable json.RawMessage `json:"portable"`
	// HostsEnabled is accepted and ignored for the same reason: POST /api/hosts/enable and /disable change it.
	HostsEnabled json.RawMessage `json:"hostsEnabled"`
}

var accentRE = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) error {
	var in settingsInput
	if err := decode(w, r, &in); err != nil {
		return err
	}
	changedProxy := false
	oldServer, newServer := "", ""
	err := s.Store.Update(func(d *store.Data) error {
		st := &d.Settings
		oldServer = sites.Server(*st)
		if in.SiteServer != nil {
			v := lower(*in.SiteServer)
			if v != sites.ServerCaddy && v != sites.ServerNginx {
				return apperr.BadRequest("siteServer must be caddy or nginx")
			}
			st.SiteServer = v
		}
		newServer = sites.Server(*st)
		if newServer != oldServer {
			changedProxy = true
		}
		if in.DomainSuffix != nil {
			suf := lower(*in.DomainSuffix)
			if !sites.SuffixRE.MatchString(suf) {
				return apperr.BadRequest("domainSuffix %q is not a valid domain suffix", *in.DomainSuffix)
			}
			st.DomainSuffix = suf
		}
		if in.ProxyHTTPPort != nil {
			st.ProxyHTTPPort, changedProxy = *in.ProxyHTTPPort, true
		}
		if in.ProxyHTTPSPort != nil {
			st.ProxyHTTPSPort, changedProxy = *in.ProxyHTTPSPort, true
		}
		for _, p := range []int{st.ProxyHTTPPort, st.ProxyHTTPSPort} {
			if p < 1 || p > 65535 {
				return apperr.BadRequest("proxy ports must be 1-65535")
			}
		}
		if st.ProxyHTTPPort == st.ProxyHTTPSPort {
			return apperr.BadRequest("proxyHttpPort and proxyHttpsPort must differ")
		}
		if st.ProxyHTTPPort == s.Cfg.Port || st.ProxyHTTPSPort == s.Cfg.Port {
			return apperr.BadRequest("proxy ports must differ from the API port %d", s.Cfg.Port)
		}
		if in.TrustLocalCA != nil {
			st.TrustLocalCA, changedProxy = *in.TrustLocalCA, true
		}
		if in.DownloadProxy != nil {
			p, err := installer.ValidateProxy(*in.DownloadProxy)
			if err != nil {
				return apperr.BadRequest("%v", err)
			}
			st.DownloadProxy = p
		}
		if in.OpenBrowserOnStart != nil {
			st.OpenBrowserOnStart = *in.OpenBrowserOnStart
		}
		// Appearance only changes the dashboard: no site server reload.
		if in.Theme != nil {
			v := lower(*in.Theme)
			if !slices.Contains(model.Themes, v) {
				return apperr.BadRequest("theme must be system, light or dark")
			}
			st.Theme = v
		}
		if in.Accent != nil {
			if !accentRE.MatchString(*in.Accent) {
				return apperr.BadRequest("accent must be a colour like #1677ff")
			}
			st.Accent = lower(*in.Accent)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if in.Accent != nil && s.AccentChanged != nil {
		s.AccentChanged(s.Store.Snapshot().Settings.Accent)
	}
	if changedProxy {
		if err := s.Sites.Regenerate(); err != nil {
			return apperr.Internal("cannot write the site server config: %v", err)
		}
		s.Hub.Publish("sites.changed", struct{}{})
	}
	if newServer != oldServer {
		s.Sites.SwitchServer(oldServer)
	}
	writeJSON(w, 200, s.settings())
	return nil
}

func (s *Server) getJob(w http.ResponseWriter, r *http.Request) error {
	j, ok := s.Installer.Get(r.PathValue("id"))
	if !ok && s.Jobs != nil { // database, snapshot and migration jobs (0.0.5)
		j, ok = s.Jobs.Get(r.PathValue("id"))
	}
	if !ok {
		return apperr.NotFound("job %s not found", r.PathValue("id"))
	}
	writeJSON(w, 200, j)
	return nil
}

func (s *Server) installerLog(w http.ResponseWriter, r *http.Request) error {
	n := 200
	if q := r.URL.Query().Get("tail"); q != "" {
		v, err := strconv.Atoi(q)
		if err != nil || v < 0 {
			return apperr.BadRequest("tail must be a non-negative integer")
		}
		n = min(v, 1000)
	}
	writeJSON(w, 200, map[string]any{"lines": s.Installer.LogTail(n)})
	return nil
}

func (s *Server) eventTicket(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, 200, map[string]string{"ticket": s.Hub.NewTicket()})
	return nil
}

// eventStream serves text/event-stream. The ticket is the credential.
func (s *Server) eventStream(w http.ResponseWriter, r *http.Request) error {
	if !s.Hub.RedeemTicket(r.URL.Query().Get("ticket")) {
		return apperr.Unauthorized("invalid, expired or already used ticket")
	}
	fl, ok := w.(http.Flusher)
	if !ok {
		return apperr.Internal("streaming unsupported")
	}
	sub := s.Hub.Subscribe()
	if sub == nil {
		return apperr.Conflict("daemon is shutting down")
	}
	defer s.Hub.Unsubscribe(sub)
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	fmt.Fprint(w, ": connected\n\n")
	fl.Flush()
	ping := time.NewTicker(15 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return nil
		case frame, ok := <-sub.C:
			if !ok { // dropped as slow consumer, or shutdown
				return nil
			}
			if _, err := w.Write(frame); err != nil {
				return nil
			}
			fl.Flush()
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return nil
			}
			fl.Flush()
		}
	}
}

// POST /api/shutdown: stop all services and exit (Quit Zero2Dev in the UI).
// Answers first, then quits, so the browser gets the reply.
func (s *Server) shutdown(w http.ResponseWriter, r *http.Request) error {
	if s.Quit == nil {
		return &apperr.Error{Status: http.StatusNotImplemented, Code: "not_supported", Message: "quitting is not available"}
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"stopping": true})
	if f, ok := w.(http.Flusher); ok {
		f.Flush()
	}
	go func() {
		time.Sleep(200 * time.Millisecond)
		s.Quit()
	}()
	return nil
}
