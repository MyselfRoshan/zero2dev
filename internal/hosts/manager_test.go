package hosts

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"zero2dev/internal/model"
	"zero2dev/internal/store"
)

// fakeSys is a hosts file in memory with Windows' rule: it can be written only after Grant.
type fakeSys struct {
	content     []byte
	granted     bool
	grantErr    error
	revokeErr   error
	writeErr    error
	grants      int
	revokes     int
	writes      int
	unsupported bool
}

func (f *fakeSys) Supported() bool       { return !f.unsupported }
func (f *fakeSys) Path() string          { return `C:\Windows\System32\drivers\etc\hosts` }
func (f *fakeSys) Read() ([]byte, error) { return append([]byte(nil), f.content...), nil }
func (f *fakeSys) CanWrite() bool        { return f.granted }
func (f *fakeSys) Write(b []byte) error {
	f.writes++
	if f.writeErr != nil {
		return f.writeErr
	}
	f.content = append([]byte(nil), b...)
	return nil
}
func (f *fakeSys) Grant() error {
	f.grants++
	if f.grantErr != nil {
		return f.grantErr
	}
	f.granted = true
	return nil
}
func (f *fakeSys) Revoke() error {
	f.revokes++
	if f.revokeErr != nil {
		return f.revokeErr
	}
	f.granted = false
	return nil
}

type recorder struct{ events []string }

func (r *recorder) Publish(t string, _ any) { r.events = append(r.events, t) }

const origHosts = "# Copyright (c) Microsoft\r\n127.0.0.1 localhost\r\n10.0.0.5 nas\r\n"

func setup(t *testing.T) (*Manager, *fakeSys, *store.Store, *recorder) {
	t.Helper()
	home := t.TempDir()
	st, err := store.Open(filepath.Join(home, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Update(func(d *store.Data) error {
		d.Sites = []model.Site{{ID: "s1", Domain: "shop.test", Enabled: true}, {ID: "s2", Domain: "demo.localhost", Enabled: true}, {ID: "s3", Domain: "off.test"}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	sys := &fakeSys{content: []byte(origHosts)}
	rec := &recorder{}
	return New(home, st, sys, rec), sys, st, rec
}

func TestEnableAsksOnceWritesTheBlockAndKeepsABackup(t *testing.T) {
	m, sys, st, rec := setup(t)
	s, err := m.Enable()
	if err != nil {
		t.Fatal(err)
	}
	if sys.grants != 1 || !s.Enabled || !s.Writable || strings.Join(s.Entries, ",") != "shop.test" || strings.Join(s.Wanted, ",") != "shop.test" {
		t.Fatalf("grants=%d %+v", sys.grants, s)
	}
	want := origHosts + StartMarker + "\r\n127.0.0.1 shop.test\r\n" + EndMarker + "\r\n"
	if string(sys.content) != want {
		t.Fatalf("%q", sys.content)
	}
	if b, err := os.ReadFile(m.BackupPath()); err != nil || string(b) != origHosts {
		t.Fatalf("backup %q %v", b, err)
	}
	if !st.Snapshot().Settings.HostsEnabled || len(rec.events) != 1 || rec.events[0] != "hosts.changed" {
		t.Fatalf("%v", rec.events)
	}
	// turning it on again asks nothing (the access is there) and changes nothing
	if _, err := m.Enable(); err != nil || sys.grants != 1 {
		t.Fatalf("grants=%d %v", sys.grants, err)
	}
}

func TestSyncFollowsTheSitesAndWritesOnlyWhenSomethingChanged(t *testing.T) {
	m, sys, st, _ := setup(t)
	if _, err := m.Enable(); err != nil {
		t.Fatal(err)
	}
	w := sys.writes
	if err := m.Sync(); err != nil || sys.writes != w {
		t.Fatalf("nothing changed, nothing written: %d %d %v", sys.writes, w, err)
	}
	// a new .test site, a site switched off
	_ = st.Update(func(d *store.Data) error {
		d.Sites = append(d.Sites, model.Site{ID: "s4", Domain: "api.shop.test", Enabled: true})
		d.Sites[0].Enabled = false
		return nil
	})
	if err := m.Sync(); err != nil {
		t.Fatal(err)
	}
	if e := Entries(sys.content); strings.Join(e, ",") != "api.shop.test" {
		t.Fatalf("%v", e)
	}
	if !strings.HasPrefix(string(sys.content), origHosts) {
		t.Fatalf("the user's lines moved: %q", sys.content)
	}
	// every site off: the block is gone, the file is what it was
	_ = st.Update(func(d *store.Data) error { d.Sites[3].Enabled = false; return nil })
	_ = m.Sync()
	if string(sys.content) != origHosts {
		t.Fatalf("%q", sys.content)
	}
}

// The pages show which domains have their line. A site change announces itself before the file is written, so
// they have to hear about the lines too, or a new site looks as if its line were missing.
func TestSyncTellsThePagesWhenTheLinesChangedOrCouldNot(t *testing.T) {
	m, sys, st, rec := setup(t)
	if _, err := m.Enable(); err != nil {
		t.Fatal(err)
	}
	rec.events = nil
	if _ = m.Sync(); len(rec.events) != 0 {
		t.Fatalf("nothing changed: %v", rec.events)
	}
	add := func(id, domain string) {
		_ = st.Update(func(d *store.Data) error {
			d.Sites = append(d.Sites, model.Site{ID: id, Domain: domain, Enabled: true})
			return nil
		})
	}
	add("s4", "api.shop.test")
	if err := m.Sync(); err != nil || strings.Join(rec.events, ",") != "hosts.changed" {
		t.Fatalf("a new line: %v %v", rec.events, err)
	}
	// the line could not be written: the pages have to show that as well
	rec.events = nil
	sys.writeErr = errors.New("disk full")
	add("s5", "docs.shop.test")
	if err := m.Sync(); err == nil || strings.Join(rec.events, ",") != "hosts.changed" {
		t.Fatalf("a failed write: %v %v", rec.events, err)
	}
}

func TestStatusNamesTheDomainsTheUserCoversThemselves(t *testing.T) {
	m, sys, _, _ := setup(t)
	if s := m.Status(); s.Own == nil || len(s.Own) != 0 {
		t.Fatalf("%+v", s)
	}
	sys.content = []byte(origHosts + "127.0.0.1 shop.test\r\n")
	if s := m.Status(); strings.Join(s.Own, ",") != "shop.test" || len(s.Entries) != 0 {
		t.Fatalf("%+v", s)
	}
}

func TestSyncDoesNothingWhileTheFeatureIsOff(t *testing.T) {
	m, sys, _, _ := setup(t)
	if err := m.Sync(); err != nil || sys.writes != 0 || string(sys.content) != origHosts {
		t.Fatalf("%d %q %v", sys.writes, sys.content, err)
	}
}

func TestCancellingThePromptChangesNothing(t *testing.T) {
	m, sys, st, _ := setup(t)
	sys.grantErr = errors.New("you said no at the Windows prompt, so nothing was changed")
	if _, err := m.Enable(); err == nil || !strings.Contains(err.Error(), "you said no") {
		t.Fatalf("%v", err)
	}
	if st.Snapshot().Settings.HostsEnabled || sys.writes != 0 || string(sys.content) != origHosts {
		t.Fatal("nothing may change")
	}
}

func TestDisableTakesTheLinesAndTheAccessBack(t *testing.T) {
	m, sys, st, _ := setup(t)
	if _, err := m.Enable(); err != nil {
		t.Fatal(err)
	}
	s, err := m.Disable()
	if err != nil {
		t.Fatal(err)
	}
	if string(sys.content) != origHosts || sys.revokes != 1 || sys.granted || s.Enabled || s.Writable || len(s.Entries) != 0 {
		t.Fatalf("%q revokes=%d %+v", sys.content, sys.revokes, s)
	}
	if st.Snapshot().Settings.HostsEnabled {
		t.Fatal("the setting is off")
	}
	// the backup stays
	if _, err := os.Stat(m.BackupPath()); err != nil {
		t.Fatal("the backup is kept")
	}
}

func TestDisableWhenTheAccessCannotBeTakenBackSaysSo(t *testing.T) {
	m, sys, st, _ := setup(t)
	_, _ = m.Enable()
	sys.revokeErr = errors.New("you said no at the Windows prompt, so nothing was changed")
	_, err := m.Disable()
	if err == nil || !strings.Contains(err.Error(), "lines are out of the hosts file") {
		t.Fatalf("%v", err)
	}
	if string(sys.content) != origHosts || st.Snapshot().Settings.HostsEnabled {
		t.Fatal("the lines and the setting are gone even so")
	}
}

func TestAFailedWritePutsTheOldContentBack(t *testing.T) {
	m, sys, _, _ := setup(t)
	sys.granted = true
	sys.writeErr = errors.New("disk full")
	_ = m.st.Update(func(d *store.Data) error { d.Settings.HostsEnabled = true; return nil })
	if err := m.Sync(); err == nil || !strings.Contains(err.Error(), "disk full") {
		t.Fatalf("%v", err)
	}
	if string(sys.content) != origHosts {
		t.Fatalf("%q", sys.content)
	}
	if s := m.Status(); !strings.Contains(s.Problem, "disk full") {
		t.Fatalf("the page can show why: %+v", s)
	}
}

func TestLostAccessIsAProblemNotAWrite(t *testing.T) {
	m, sys, _, _ := setup(t)
	_ = m.st.Update(func(d *store.Data) error { d.Settings.HostsEnabled = true; return nil })
	if err := m.Sync(); err == nil || sys.writes != 0 {
		t.Fatalf("%v %d", err, sys.writes)
	}
	if !strings.Contains(m.Status().Problem, "turn the setting off and on") {
		t.Fatalf("%+v", m.Status())
	}
}

func TestNotSupportedOffWindows(t *testing.T) {
	m, sys, _, _ := setup(t)
	sys.unsupported = true
	if _, err := m.Enable(); err == nil {
		t.Fatal("refused")
	}
	if s := m.Status(); s.Supported || s.Writable {
		t.Fatalf("%+v", s)
	}
}

func TestDisableCanBeRetriedAfterLosingWriteAccess(t *testing.T) {
	m, sys, _, _ := setup(t)
	if _, err := m.Enable(); err != nil {
		t.Fatal(err)
	}
	sys.granted = false
	before := string(sys.content)
	if s, err := m.Disable(); err == nil || !s.Enabled || string(sys.content) != before {
		t.Fatalf("undo should report failure and leave the feature enabled: %+v %v", s, err)
	}
	sys.granted = true
	if s, err := m.Disable(); err != nil || s.Enabled || string(sys.content) != origHosts {
		t.Fatalf("undo after access is restored: %+v %v", s, err)
	}
}
