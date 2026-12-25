package hosts

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"sync"

	"zero2dev/internal/apperr"
	"zero2dev/internal/fsutil"
	"zero2dev/internal/store"
)

// System is the hosts file and the one thing that needs administrator rights, behind an interface so that
// tests never touch the real file. Default is the real one.
type System interface {
	// Supported is false off Windows: the hosts file is not changed there.
	Supported() bool
	Path() string
	Read() ([]byte, error)
	// CanWrite reports whether this program may change the file now (it may after Grant).
	CanWrite() bool
	// Write replaces the file's content in place.
	Write(content []byte) error
	// Grant gives the user write access to this one file. It shows Windows' administrator prompt.
	Grant() error
	// Revoke takes that access away again (another prompt).
	Revoke() error
}

// Emitter receives events (events.Hub).
type Emitter interface{ Publish(typ string, data any) }

// Manager keeps the block in the hosts file in step with the enabled sites, when the user turned it on.
type Manager struct {
	home string
	st   *store.Store
	sys  System
	em   Emitter

	opMu    sync.Mutex // serializes snapshots, file updates and permission changes
	mu      sync.Mutex
	problem string // why the last sync could not write, for the page
}

// New creates a Manager over the real hosts file (sys nil) or a test double.
func New(home string, st *store.Store, sys System, em Emitter) *Manager {
	if sys == nil {
		sys = Default()
	}
	return &Manager{home: home, st: st, sys: sys, em: em}
}

// BackupPath is where the hosts file is kept as it was before Zero2Dev first changed it.
func (m *Manager) BackupPath() string { return filepath.Join(m.home, "config", "hosts.backup") }

// Status is what GET /api/hosts answers.
type Status struct {
	Supported bool `json:"supported"`
	// Enabled: the user turned domain management on.
	Enabled bool `json:"enabled"`
	// Writable: Zero2Dev may change the hosts file now.
	Writable bool   `json:"writable"`
	Path     string `json:"path"`
	// Wanted are the domains the block should hold now; Entries are the ones in the file.
	Wanted  []string `json:"wanted"`
	Entries []string `json:"entries"`
	// Own are the wanted domains that a line of the user, outside the block, already points at this PC.
	Own []string `json:"own"`
	// Backup is the copy of the file from before the first change ("" when there is none).
	Backup  string `json:"backup"`
	Problem string `json:"problem,omitempty"`
}

// Status reads the file and the settings.
func (m *Manager) Status() Status {
	d := m.st.Snapshot()
	s := Status{Supported: m.sys.Supported(), Enabled: d.Settings.HostsEnabled, Path: m.sys.Path(), Wanted: Domains(d.Sites), Entries: []string{}, Own: []string{}}
	if s.Supported {
		s.Writable = m.sys.CanWrite()
		if b, err := m.sys.Read(); err == nil {
			if e := Entries(b); e != nil {
				s.Entries = e
			}
			s.Own = Own(b, s.Wanted)
		}
	}
	if _, err := os.Stat(m.BackupPath()); err == nil {
		s.Backup = m.BackupPath()
	}
	m.mu.Lock()
	s.Problem = m.problem
	m.mu.Unlock()
	if s.Wanted == nil {
		s.Wanted = []string{}
	}
	return s
}

func (m *Manager) setProblem(msg string) {
	m.mu.Lock()
	m.problem = msg
	m.mu.Unlock()
}

// Sync writes the block for the enabled sites when the user turned the feature on. It writes nothing when
// the file already says the same. A failure is remembered for Status and returned; callers that only react
// to a site change ignore it (the sites work either way). The pages hear about both: sites.changed comes
// before the file is written, so on that event alone they would still read the old lines.
func (m *Manager) Sync() error {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	wrote, err := m.sync()
	if wrote || err != nil {
		m.changed()
	}
	return err
}

// sync reports whether it changed the file.
func (m *Manager) sync() (bool, error) {
	d := m.st.Snapshot()
	if !d.Settings.HostsEnabled || !m.sys.Supported() {
		m.setProblem("")
		return false, nil
	}
	if !m.sys.CanWrite() {
		msg := "Zero2Dev may not change the hosts file now (the access it was given is gone): turn the setting off and on again"
		m.setProblem(msg)
		return false, fmt.Errorf("%s", msg)
	}
	wrote, err := m.write(Domains(d.Sites))
	if err != nil {
		m.setProblem(err.Error())
		return false, err
	}
	m.setProblem("")
	return wrote, nil
}

// write puts the block for domains into the file (no domains: takes the block out). It reports whether the
// file had to change.
func (m *Manager) write(domains []string) (bool, error) {
	cur, err := m.sys.Read()
	if err != nil {
		return false, fmt.Errorf("reading the hosts file: %v", err)
	}
	next, err := Render(cur, domains)
	if err != nil {
		return false, err
	}
	if bytes.Equal(next, cur) {
		return false, nil
	}
	if !m.sys.CanWrite() {
		return false, fmt.Errorf("Zero2Dev no longer has write access to the hosts file; restore access before trying again")
	}
	if err := m.keepBackup(cur); err != nil {
		return false, fmt.Errorf("could not keep a copy of the hosts file first: %v", err)
	}
	if err := m.sys.Write(next); err != nil {
		_ = m.sys.Write(cur) // never leave a half-written file
		return false, fmt.Errorf("writing the hosts file: %v", err)
	}
	return true, nil
}

// keepBackup saves the file as it is, once: the copy stays the file from before Zero2Dev's first change.
func (m *Manager) keepBackup(cur []byte) error {
	if _, err := os.Stat(m.BackupPath()); err == nil {
		return nil
	}
	return fsutil.WriteFileAtomic(m.BackupPath(), cur, 0o600)
}

// Enable turns the feature on: the user gets write access to the hosts file (one administrator prompt, when
// not already given), then the block is written.
func (m *Manager) Enable() (Status, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	if !m.sys.Supported() {
		return m.Status(), apperr.Conflict("the hosts file can only be changed on Windows")
	}
	if !m.sys.CanWrite() {
		if err := m.sys.Grant(); err != nil {
			return m.Status(), apperr.Conflict("%v", err)
		}
		if !m.sys.CanWrite() {
			return m.Status(), apperr.Conflict("Windows did not give access to the hosts file")
		}
	}
	if err := m.st.Update(func(d *store.Data) error { d.Settings.HostsEnabled = true; return nil }); err != nil {
		return m.Status(), err
	}
	if _, err := m.sync(); err != nil {
		return m.Status(), apperr.Conflict("%v", err)
	}
	m.changed()
	return m.Status(), nil
}

// Disable is the undo: the block leaves the file, the setting goes off, and the access is taken back (a
// second administrator prompt; when it is refused the lines are gone anyway and the error says so).
func (m *Manager) Disable() (Status, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	if !m.sys.Supported() {
		return m.Status(), nil
	}
	writable := m.sys.CanWrite()
	if _, err := m.write(nil); err != nil {
		return m.Status(), apperr.Conflict("could not remove the Zero2Dev hosts block: %v", err)
	}
	if err := m.st.Update(func(d *store.Data) error { d.Settings.HostsEnabled = false; return nil }); err != nil {
		return m.Status(), err
	}
	m.setProblem("")
	var revokeErr error
	if writable {
		revokeErr = m.sys.Revoke()
	}
	m.changed()
	if revokeErr != nil {
		return m.Status(), apperr.Conflict("the lines are out of the hosts file and the setting is off, but the access was not taken back: %v. Turn it on and off again to try once more", revokeErr)
	}
	return m.Status(), nil
}

func (m *Manager) changed() {
	if m.em != nil {
		m.em.Publish("hosts.changed", struct{}{})
	}
}
