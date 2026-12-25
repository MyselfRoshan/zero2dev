// Package runtimes detects, registers and lists language runtimes.
package runtimes

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
	"zero2dev/internal/store"
)

// Emitter receives events (events.Hub).
type Emitter interface{ Publish(typ string, data any) }

// Manager manages the runtime list.
type Manager struct {
	home string
	// Bin is the folder installed runtimes live in (default <home>/bin).
	Bin      string
	st       *store.Store
	em       Emitter
	OnChange func() // called after the runtime list changed (may be nil)
	// Ours says why Zero2Dev itself still runs something of a runtime (a service, a shared site), "" when it
	// does not; such programs are never offered to be ended. May be nil.
	Ours  func(rt model.Runtime, procs []Process) string
	procs processes
}

// New creates a Manager.
func New(home string, st *store.Store, em Emitter) *Manager {
	m := &Manager{home: home, Bin: filepath.Join(home, "bin"), st: st, em: em, procs: systemProcesses()}
	m.ensureDefaults()
	return m
}

// ensureDefaults gives every kind that has runtimes a default (state files from
// 0.0.1 have none): the first runtime of the kind, which is what services used before.
func (m *Manager) ensureDefaults() {
	_ = m.st.Update(func(d *store.Data) error {
		has := map[string]bool{}
		for _, r := range d.Runtimes {
			if r.Default {
				has[r.Kind] = true
			}
		}
		for i := range d.Runtimes {
			if k := d.Runtimes[i].Kind; !has[k] {
				d.Runtimes[i].Default, has[k] = true, true
			}
		}
		return nil
	})
}

// Detected is a tool found on PATH.
type Detected struct {
	Kind    string `json:"kind"`
	Version string `json:"version"`
	Binary  string `json:"binary"`
	Name    string `json:"name,omitempty"` // set for kind "other" (e.g. nginx)
}

// tools probed by Detect. versionArgs differ per tool (go and caddy use a
// "version" subcommand, java prints -version to stderr).
var tools = []struct {
	prog, kind string
	args       []string
}{
	{"node", "node", []string{"--version"}},
	{"php", "php", []string{"--version"}},
	{"go", "go", []string{"version"}},
	{"cargo", "rust", []string{"--version"}},
	{"java", "java", []string{"-version"}},
	{"caddy", "caddy", []string{"version"}},
	{"nginx", "nginx", []string{"-v"}},
	{"mariadbd", "mariadb", []string{"--version"}},
	{"mysqld", "mysql", []string{"--version"}},
	{"postgres", "postgres", []string{"--version"}},
	{"redis-server", "redis", []string{"--version"}},
	{"mailpit", "mailpit", []string{"version", "--no-release-check"}}, // without the flag it asks GitHub for updates
	// VS Code / VSCodium are never run: their version is read from package.json (editors.go).
	{"code", "vscode", nil},
	{"codium", "vscodium", nil},
	{"VSCodium", "vscodium", nil}, // an install folder on PATH has VSCodium.exe, not codium
}

// noProbe reports whether running the binary to read its version must be
// avoided: desktop programs would open a window. That covers the editors too,
// whose version is read from their files instead (editors.go). Vite+'s launcher is never run
// to read a version either: started without VP_HOME it would set itself up in %LOCALAPPDATA%.
func noProbe(kind, binary string) bool {
	switch kind {
	case "notepadpp", "heidisql", "dbeaver", "vscode", "vscodium", "bruno", "hoppscotch", "viteplus":
		return true
	}
	return false
}

var versionRE = regexp.MustCompile(`\d+(?:\.\d+){1,3}`)

// probe runs `<binary> <args>` with a short timeout and parses a version.
// The binary path is passed straight to exec (no shell).
func probe(binary string, args []string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, _ := exec.CommandContext(ctx, binary, args...).CombinedOutput()
	return parseVersion(string(out))
}

// compiledRE matches Go tools that print "<path> v1.33.0 compiled with go1.25.3"
// (Mailpit): the path comes first and may hold digits of its own.
var compiledRE = regexp.MustCompile(`\sv?(\d+(?:\.\d+){1,3})\s+compiled with\s`)

// parseVersion finds the version in a tool's version output.
func parseVersion(out string) string {
	if m := compiledRE.FindStringSubmatch(out); m != nil {
		return m[1]
	}
	return versionRE.FindString(out)
}

func argsFor(kind, binary string) []string {
	if noProbe(kind, binary) {
		return nil
	}
	for _, t := range tools {
		if t.kind == kind && t.kind != "other" {
			return t.args
		}
	}
	if strings.EqualFold(strings.TrimSuffix(filepath.Base(binary), ".exe"), "nginx") {
		return []string{"-v"}
	}
	return []string{"--version"}
}

// Detect looks for known tools on PATH.
func (m *Manager) Detect() []Detected {
	res := []Detected{}
	seen := map[string]bool{}
	for _, t := range tools {
		p, err := exec.LookPath(t.prog)
		if err != nil {
			continue
		}
		if abs, err := filepath.Abs(p); err == nil {
			p = abs
		}
		d := Detected{Kind: t.kind, Binary: p}
		switch {
		case isEditor(t.kind):
			d.Binary = editorBinary(t.kind, p)
			d.Version = editorVersion(p)
		case !noProbe(t.kind, p):
			d.Version = probe(p, t.args)
		}
		if d.Version == "" {
			d.Version = "unknown"
		}
		if key := t.kind + "|" + strings.ToLower(d.Binary); !seen[key] {
			seen[key] = true
			res = append(res, d)
		}
	}
	return res
}

var display = map[string]string{
	"node": "Node.js", "php": "PHP", "go": "Go", "java": "Java", "python": "Python", "rust": "Rust", "composer": "Composer", "viteplus": "Vite+", "cloudflared": "cloudflared", "bruno": "Bruno", "hoppscotch": "Hoppscotch", "caddy": "Caddy", "nginx": "nginx",
	"mariadb": "MariaDB", "mysql": "MySQL", "postgres": "PostgreSQL", "redis": "Redis", "mailpit": "Mailpit",
	"vscode": "VS Code", "vscodium": "VSCodium", "notepadpp": "Notepad++", "heidisql": "HeidiSQL", "dbeaver": "DBeaver",
}

// DisplayName builds e.g. "Node.js 22.11.0".
func DisplayName(kind, version, binary string) string {
	n := display[kind]
	if n == "" {
		n = strings.TrimSuffix(filepath.Base(binary), filepath.Ext(binary))
	}
	return strings.TrimSpace(n + " " + version)
}

// List returns runtimes sorted by kind then name.
func (m *Manager) List() []model.Runtime {
	rs := m.st.Snapshot().Runtimes
	sort.SliceStable(rs, func(i, j int) bool {
		if rs[i].Kind != rs[j].Kind {
			return rs[i].Kind < rs[j].Kind
		}
		return rs[i].Name < rs[j].Name
	})
	return rs
}

// Register records a user-provided binary.
func (m *Manager) Register(kind, binary, version string) (model.Runtime, error) {
	if !model.In(kind, model.RuntimeKinds) {
		return model.Runtime{}, apperr.BadRequest("kind must be one of %s", strings.Join(model.RuntimeKinds, ", "))
	}
	if binary == "" || !filepath.IsAbs(binary) {
		return model.Runtime{}, apperr.BadRequest("binary must be an absolute path")
	}
	binary = filepath.Clean(binary)
	if st, err := os.Stat(binary); err != nil || st.IsDir() {
		return model.Runtime{}, apperr.BadRequest("binary %s does not exist or is not a file", binary)
	}
	version = strings.TrimSpace(version)
	if len(version) > 40 || strings.ContainsAny(version, "\r\n") {
		return model.Runtime{}, apperr.BadRequest("version is invalid")
	}
	if version == "" && isEditor(kind) {
		version = editorVersion(binary)
	}
	if version == "" && isAPIClient(kind) {
		version = apiClientVersion(kind, binary)
	}
	if version == "" {
		if args := argsFor(kind, binary); args != nil {
			version = probe(binary, args)
		}
		if version == "" {
			version = "unknown"
		}
	}
	rt := model.Runtime{
		ID: model.NewID("rt_"), Kind: kind, Version: version, Name: DisplayName(kind, version, binary),
		Binary: binary, Source: "registered", InstalledAt: time.Now().UTC().Truncate(time.Second),
	}
	if err := m.Add(rt); err != nil {
		return rt, err
	}
	for _, r := range m.st.Snapshot().Runtimes { // return what was stored (Default is decided by Add)
		if r.ID == rt.ID {
			return r, nil
		}
	}
	return rt, nil
}

// Add stores a runtime (used by Register and the installer).
func (m *Manager) Add(rt model.Runtime) error {
	err := m.st.Update(func(d *store.Data) error {
		for _, r := range d.Runtimes {
			if r.Binary == rt.Binary {
				return apperr.Conflict("%s is already registered as %s", rt.Binary, r.ID)
			}
		}
		rt.Default = true
		for _, r := range d.Runtimes {
			if r.Kind == rt.Kind && r.Default {
				rt.Default = false // the kind already has a default
			}
		}
		d.Runtimes = append(d.Runtimes, rt)
		return nil
	})
	if err != nil {
		return err
	}
	// Best effort: a missing link only means a double-click in bin starts
	// VS Code without Zero2Dev's settings; launches from Zero2Dev and the next
	// start repair it.
	_ = m.EnsureEditorData(rt)
	m.changed()
	return nil
}

// SetDefault makes a runtime the one services of its kind use when they name none.
func (m *Manager) SetDefault(id string) (model.Runtime, error) {
	var out model.Runtime
	err := m.st.Update(func(d *store.Data) error {
		kind, found := "", false
		for _, r := range d.Runtimes {
			if r.ID == id {
				kind, found = r.Kind, true
			}
		}
		if !found {
			return apperr.NotFound("runtime %s not found", id)
		}
		for i := range d.Runtimes {
			if d.Runtimes[i].Kind == kind {
				d.Runtimes[i].Default = d.Runtimes[i].ID == id
				if d.Runtimes[i].ID == id {
					out = d.Runtimes[i]
				}
			}
		}
		return nil
	})
	if err != nil {
		return out, err
	}
	m.changed()
	return out, nil
}

func (m *Manager) changed() {
	m.em.Publish("runtimes.changed", struct{}{})
	if m.OnChange != nil {
		m.OnChange()
	}
}

// Delete removes a runtime; installed ones also lose their folder. While a program runs from that folder
// nothing is removed (in_use), unless stopOthers says to end it first.
func (m *Manager) Delete(id string, stopOthers bool) error {
	d := m.st.Snapshot()
	var rt *model.Runtime
	for i := range d.Runtimes {
		if d.Runtimes[i].ID == id {
			rt = &d.Runtimes[i]
		}
	}
	if rt == nil {
		return apperr.NotFound("runtime %s not found", id)
	}
	for _, s := range d.Services {
		if s.RuntimeID == id {
			return apperr.Conflict("runtime is used by service %q", s.Name)
		}
	}
	if rt.Source == "installed" {
		if dir := m.installDir(rt.Binary); dir != "" {
			if err := m.removeFolder(*rt, dir, stopOthers); err != nil {
				return err
			}
		}
	}
	if err := m.st.Update(func(d *store.Data) error {
		out := d.Runtimes[:0]
		hadDefault := false
		for _, r := range d.Runtimes {
			if r.ID != id {
				out = append(out, r)
			} else if r.Default {
				hadDefault = true
			}
		}
		d.Runtimes = out
		if hadDefault { // promote the first remaining runtime of that kind
			for i := range d.Runtimes {
				if d.Runtimes[i].Kind == rt.Kind {
					d.Runtimes[i].Default = true
					break
				}
			}
		}
		return nil
	}); err != nil {
		return err
	}
	m.changed()
	return nil
}

// installDir returns <bin>/<first component> for a binary below
// the runtimes dir, or "" if the binary is elsewhere (never delete outside).
// An adopted runtime (Import) lives in <bin>/adopted/<kind>-<version>/, so
// its folder is the second component: removing one never removes the others.
func (m *Manager) installDir(binary string) string {
	root := m.Bin
	rel, err := filepath.Rel(root, binary)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") {
		return ""
	}
	parts := strings.Split(filepath.ToSlash(rel), "/")
	if strings.EqualFold(parts[0], "adopted") {
		if len(parts) < 3 { // not inside a runtime's own folder
			return ""
		}
		return filepath.Join(root, parts[0], parts[1])
	}
	return filepath.Join(root, parts[0])
}
