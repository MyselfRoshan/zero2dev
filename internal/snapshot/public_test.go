package snapshot

import (
	"testing"

	"zero2dev/internal/model"
	"zero2dev/internal/store"
)

// A site's public address is not part of a snapshot: a clone gets none, a restore keeps the one the site has
// now and makes no second use of a name.
func TestPublicHostnamesStayOutOfSnapshots(t *testing.T) {
	e := newEnv(t)
	e.update(func(d *store.Data) { d.Sites[0].PublicHostname = "shop.example.com" })
	mf := e.take("Before")
	if len(mf.Sites) != 1 || mf.Sites[0].PublicHostname != "" {
		t.Fatalf("manifest: %+v", mf.Sites)
	}
	site := func(id string) model.Site {
		for _, s := range e.st.Snapshot().Sites {
			if s.ID == id {
				return s
			}
		}
		t.Fatalf("no site %s", id)
		return model.Site{}
	}

	j := e.done(e.m.Clone(mf.ID, CloneOptions{Name: "Shop 2"}))
	p, _ := e.project(j.ProjectID)
	if c := site(p.SiteIDs[0]); c.PublicHostname != "" {
		t.Fatalf("clone: %+v", c)
	}

	e.update(func(d *store.Data) { d.Sites[0].PublicHostname = "new.example.com" })
	e.done(e.m.Restore(mf.ID, false))
	if s := site(siteID); s.PublicHostname != "new.example.com" {
		t.Fatalf("restore keeps the current one: %+v", s)
	}

	// the snapshot's domain is a public address now, of another site or of the same one
	e.update(func(d *store.Data) {
		d.Sites[0].Domain, d.Sites[0].PublicHostname = "other.localhost", "shop.localhost"
	})
	_, err := e.m.Restore(mf.ID, false)
	wantStatus(t, err, 409, "public address")
}
