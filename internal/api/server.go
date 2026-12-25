// Package api is the HTTP layer: routing, request hygiene (Host, Origin,
// bearer token) and JSON helpers. See docs/API.md.
package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"strconv"
	"strings"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/catalog"
	"zero2dev/internal/config"
	"zero2dev/internal/dbtools"
	"zero2dev/internal/envreg"
	"zero2dev/internal/events"
	"zero2dev/internal/hosts"
	"zero2dev/internal/installer"
	"zero2dev/internal/jobs"
	"zero2dev/internal/migrate"
	"zero2dev/internal/model"
	"zero2dev/internal/newproject"
	"zero2dev/internal/portcheck"
	"zero2dev/internal/projectfile"
	"zero2dev/internal/runtimes"
	"zero2dev/internal/sites"
	"zero2dev/internal/snapshot"
	"zero2dev/internal/store"
	"zero2dev/internal/supervisor"
	"zero2dev/internal/tasks"
	"zero2dev/internal/tunnel"
	"zero2dev/internal/winpick"
)

// Deps are the collaborators of the API.
type Deps struct {
	Cfg       *config.Config
	Store     *store.Store
	Hub       *events.Hub
	Sup       *supervisor.Supervisor
	Runtimes  *runtimes.Manager
	Installer *installer.Installer
	Sites     *sites.Manager
	Catalog   func() ([]model.CatalogEntry, error)
	Remote    *catalog.Remote // nil disables version discovery
	UI        fs.FS
	Version   string
	Started   time.Time
	// PickFolder shows the native folder dialog (winpick.Folder); nil means
	// not available. Replaced in tests.
	PickFolder func(title, start string) (path string, ok bool, err error)
	// Launch opens an editor or database tool (launch.Start); nil disables it. Replaced in tests.
	Launch func(bin string, args []string, dir string, env []string) error
	// Quit stops the daemon (POST /api/shutdown): the same path as Ctrl+C or the
	// tray's Quit. nil disables the endpoint.
	Quit func()
	// AccentChanged is told the accent colour (#rrggbb, lower case) after PUT /api/settings stored
	// one, changed or not: the tray icon follows it. nil: nobody is told.
	AccentChanged func(accent string)
	// AccentChanged is told the accent colour (#rrggbb, lower case) after PUT /api/settings stored
	// one, changed or not: the tray icon follows it. nil: nobody is told.
	AccentChanged func(accent string)
	// Terminal opens a console window in dir with the environment env (launch.OpenTerminal); nil
	// disables POST /api/services/{id}/terminal. Replaced in tests.
	Terminal func(dir string, env []string) error
	// EnvApply brings the Windows user environment in line with d.Env (envreg.Apply); d is
	// the state being saved. An error is answered with 409 and nothing is saved. nil only
	// stores the config. EnvReport reads what the user environment holds now (envreg.Inspect);
	// nil answers an empty report.
	EnvApply  func(d store.Data) error
	EnvReport func(d store.Data) envreg.Report

	// 0.0.5. Jobs keeps the database, snapshot and migration jobs (GET
	// /api/jobs/{id} looks there after the installer). DB, Snapshots and
	// Migrate may be nil: their routes then answer 501.
	Jobs      *jobs.Registry
	DB        *dbtools.Manager
	Snapshots *snapshot.Manager
	Migrate   *migrate.Manager
	// 0.0.6. Tasks and NewProject may be nil: their routes then answer 501.
	Tasks      *tasks.Manager
	NewProject *newproject.Manager
	// 0.0.6, part 2: ProjectFile may be nil (its routes then answer 501).
	ProjectFile *projectfile.Manager
	// Tunnels shares sites through Cloudflare quick tunnels and runs the connector of the user's own tunnel (nil:
	// those routes answer 501).
	// Tunnels shares sites through Cloudflare quick tunnels and runs the connector of the user's own tunnel (nil:
	// those routes answer 501).
	Tunnels *tunnel.Manager
	// Hosts keeps domains in the Windows hosts file (nil: its routes answer 501).
	Hosts *hosts.Manager
	// PortCheck answers GET /api/sites/ports (nil: the real system, portcheck.Check). Replaced in tests.
	PortCheck func(ports []int, own func(portcheck.Holder) bool) []portcheck.Report
	// PickFile shows the native Open / Save as dialog (winpick.File); nil
	// means not available. Replaced in tests.
	PickFile func(o winpick.FileOptions) (path string, ok bool, err error)
}

// Server is the http.Handler for the whole daemon.
type Server struct {
	Deps
	mux       *http.ServeMux
	tokenHash [32]byte
	hosts     map[string]bool
	origins   map[string]bool
}

const maxBody = 1 << 20

// New builds the handler.
func New(d Deps) *Server {
	s := &Server{Deps: d, mux: http.NewServeMux(), tokenHash: sha256.Sum256([]byte(d.Cfg.Token))}
	p := strconv.Itoa(d.Cfg.Port)
	s.hosts = map[string]bool{"127.0.0.1:" + p: true, "localhost:" + p: true}
	s.origins = map[string]bool{"http://127.0.0.1:" + p: true, "http://localhost:" + p: true}
	if d.Cfg.DevOrigin != "" {
		s.origins[d.Cfg.DevOrigin] = true
	}
	if d.Tunnels != nil {
		d.Tunnels.SiteServerRunning = s.siteServerRunning
		if d.Tunnels.Sites == nil && d.Sites != nil {
			d.Tunnels.Sites = d.Sites
		}
	}
	if d.Runtimes != nil {
		d.Runtimes.Ours = s.runtimeUse
	}
	s.routes()
	return s
}

// handler is a handler that reports failures by returning an error.
type handler func(w http.ResponseWriter, r *http.Request) error

func (s *Server) handle(pattern string, h handler) {
	s.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		if err := h(w, r); err != nil {
			writeErr(w, err)
		}
	})
}

func (s *Server) routes() {
	s.handle("GET /api/status", s.status)
	s.handle("GET /api/services", s.listServices)
	s.handle("POST /api/services", s.createService)
	s.handle("GET /api/services/{id}", s.getService)
	s.handle("PUT /api/services/{id}", s.updateService)
	s.handle("DELETE /api/services/{id}", s.deleteService)
	s.handle("POST /api/services/{id}/start", s.startService)
	s.handle("POST /api/services/{id}/stop", s.stopService)
	s.handle("POST /api/services/{id}/restart", s.restartService)
	s.handle("GET /api/services/{id}/logs", s.serviceLogs)
	s.handle("GET /api/services/{id}/command", s.serviceCommand)
	s.handle("POST /api/services/preview", s.previewService)
	s.handle("POST /api/services/start-all", s.startAllServices)
	s.handle("POST /api/services/stop-all", s.stopAllServices)
	s.handle("POST /api/services/{id}/terminal", s.openTerminal)
	s.handle("GET /api/projects", s.listProjects)
	s.handle("POST /api/projects", s.createProject)
	s.handle("PUT /api/projects/{id}", s.updateProject)
	s.handle("DELETE /api/projects/{id}", s.deleteProject)
	s.handle("GET /api/kinds", s.listKinds)
	s.handle("GET /api/project/scripts", s.projectScripts)
	s.handle("GET /api/runtimes", s.listRuntimes)
	s.handle("GET /api/runtimes/detect", s.detectRuntimes)
	s.handle("POST /api/runtimes/register", s.registerRuntime)
	s.handle("POST /api/runtimes/install", s.installRuntime)
	s.handle("DELETE /api/runtimes/{id}", s.deleteRuntime)
	s.handle("POST /api/runtimes/{id}/default", s.setDefaultRuntime)
	s.handle("POST /api/runtimes/{id}/launch", s.launchRuntime)
	s.handle("GET /api/runtimes/{id}/php-extensions", s.phpExtensions)
	s.handle("POST /api/runtimes/{id}/xdebug", s.installXdebug)
	s.handle("POST /api/runtimes/import", s.importRuntime)
	s.handle("GET /api/installer/log", s.installerLog)
	s.handle("GET /api/catalog", s.listCatalog)
	s.handle("GET /api/catalog/status", s.catalogStatus)
	s.handle("POST /api/catalog/refresh", s.refreshCatalog)
	s.handle("GET /api/sites/ports", s.checkPorts)
	s.handle("GET /api/tunnels", s.listTunnels)
	s.handle("POST /api/sites/{id}/share", s.shareSite)
	s.handle("DELETE /api/sites/{id}/share", s.unshareSite)
	s.handle("GET /api/tunnel", s.getTunnel)
	s.handle("PUT /api/tunnel", s.putTunnel)
	s.handle("PUT /api/tunnel/token", s.putTunnelToken)
	s.handle("DELETE /api/tunnel/token", s.deleteTunnelToken)
	s.handle("PUT /api/tunnel/api-token", s.putAPIToken)
	s.handle("DELETE /api/tunnel/api-token", s.deleteAPIToken)
	s.handle("GET /api/tunnel/zones", s.listZones)
	s.handle("POST /api/tunnel/start", s.startTunnel)
	s.handle("POST /api/tunnel/stop", s.stopTunnel)
	s.handle("PUT /api/sites/{id}/public", s.setSitePublic)
	s.handle("GET /api/hosts", s.getHosts)
	s.handle("POST /api/hosts/enable", s.enableHosts)
	s.handle("POST /api/hosts/disable", s.disableHosts)
	s.handle("GET /api/sites", s.listSites)
	s.handle("POST /api/sites", s.createSite)
	s.handle("PUT /api/sites/{id}", s.updateSite)
	s.handle("DELETE /api/sites/{id}", s.deleteSite)
	s.handle("POST /api/sites/enable-all", s.enableAllSites)
	s.handle("POST /api/sites/disable-all", s.disableAllSites)
	s.handle("POST /api/sites/{id}/enable", s.enableSite)
	s.handle("POST /api/sites/{id}/disable", s.disableSite)
	s.handle("GET /api/jobs/{id}", s.getJob)
	s.handle("GET /api/environment", s.getEnvironment)
	s.handle("PUT /api/environment", s.putEnvironment)
	s.handle("GET /api/settings", s.getSettings)
	s.handle("PUT /api/settings", s.putSettings)
	s.handle("POST /api/events/ticket", s.eventTicket)
	s.handle("GET /api/events", s.eventStream)
	s.handle("POST /api/dialog/folder", s.pickFolder)
	s.handle("POST /api/shutdown", s.shutdown)
	// 0.0.5: each feature registers its own routes in its own file.
	s.databaseRoutes()   // databases.go
	s.snapshotRoutes()   // snapshots.go
	s.migrationRoutes()  // migrations.go
	s.fileDialogRoutes() // dialog_file.go
	// 0.0.6
	s.languageRoutes()    // languages.go
	s.projectFileRoutes() // projectfile.go
	s.handle("/api/", func(http.ResponseWriter, *http.Request) error {
		return apperr.NotFound("no such endpoint")
	})
	// A non-secret proof for second launches; the bearer token never crosses an unverified connection.
	s.mux.HandleFunc("GET /.well-known/zero2dev-instance", func(w http.ResponseWriter, r *http.Request) {
		challenge := r.URL.Query().Get("challenge")
		if b, err := hex.DecodeString(challenge); err != nil || len(b) != 32 {
			http.Error(w, "invalid challenge", http.StatusBadRequest)
			return
		}
		mac := hmac.New(sha256.New, []byte(s.Cfg.Token))
		mac.Write([]byte("zero2dev-instance:" + challenge))
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, hex.EncodeToString(mac.Sum(nil)))
	})
	s.mux.Handle("/", s.static())
}

// ServeHTTP applies the request hygiene rules from docs/API.md before
// dispatching.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")

	// 1. Host check (all routes, static included): blocks DNS rebinding,
	// where an attacker's domain resolves to 127.0.0.1 but the browser still
	// sends the attacker's hostname in Host.
	if !s.hosts[strings.ToLower(r.Host)] {
		writeErr(w, &apperr.Error{Status: http.StatusForbidden, Code: "forbidden_host", Message: "unexpected Host header"})
		return
	}
	if r.URL.Path != "/api" && !strings.HasPrefix(r.URL.Path, "/api/") {
		s.mux.ServeHTTP(w, r)
		return
	}
	h.Set("Cache-Control", "no-store")

	// 2. Origin check: browsers always attach Origin to cross-site requests.
	if origin := r.Header.Get("Origin"); origin != "" {
		if !s.origins[origin] {
			writeErr(w, &apperr.Error{Status: http.StatusForbidden, Code: "forbidden_origin", Message: "origin not allowed"})
			return
		}
		if origin == s.Cfg.DevOrigin && origin != "" { // CORS only for the dev server
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Vary", "Origin")
			if r.Method == http.MethodOptions {
				h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
				h.Set("Access-Control-Max-Age", "600")
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
	}

	// 3. Bearer token. The SSE endpoint is the one exception: EventSource
	// cannot set headers, so it is authorised by a single-use ticket instead.
	if !(r.Method == http.MethodGet && r.URL.Path == "/api/events") && !s.authorized(r) {
		h.Set("WWW-Authenticate", "Bearer")
		writeErr(w, apperr.Unauthorized("missing or invalid access token"))
		return
	}
	s.mux.ServeHTTP(w, r)
}

// authorized compares the token in constant time (hashing first so length
// differences do not leak either).
func (s *Server) authorized(r *http.Request) bool {
	const prefix = "Bearer "
	a := r.Header.Get("Authorization")
	if len(a) <= len(prefix) || !strings.EqualFold(a[:len(prefix)], prefix) {
		return false
	}
	got := sha256.Sum256([]byte(strings.TrimSpace(a[len(prefix):])))
	return subtle.ConstantTimeCompare(got[:], s.tokenHash[:]) == 1
}

// ---- JSON helpers ----

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	e := apperr.From(err)
	body := map[string]any{"code": e.Code, "message": e.Message}
	if len(e.Details) > 0 {
		body["details"] = e.Details
	}
	writeJSON(w, e.Status, map[string]any{"error": body})
}

// decode reads a JSON body strictly: 1 MB cap, unknown fields rejected,
// trailing garbage rejected.
func decode(w http.ResponseWriter, r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var mbe *http.MaxBytesError
		switch {
		case errors.As(err, &mbe):
			return apperr.BadRequest("request body too large (max 1 MB)")
		case errors.Is(err, io.EOF):
			return apperr.BadRequest("request body is required")
		}
		return apperr.BadRequest("invalid JSON: %v", err)
	}
	if dec.More() {
		return apperr.BadRequest("invalid JSON: unexpected data after the object")
	}
	return nil
}
