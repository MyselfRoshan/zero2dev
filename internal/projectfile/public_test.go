package projectfile

import (
	"os"
	"strings"
	"testing"

	"zero2dev/internal/store"
)

// A site's public address belongs to this PC's Cloudflare tunnel: a project file does not carry it.
func TestExportLeavesPublicHostnamesOut(t *testing.T) {
	e := newEnv(t)
	id := e.shop()
	if err := e.st.Update(func(d *store.Data) error {
		for i := range d.Sites {
			d.Sites[i].PublicHostname = "public-name.example.net"
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	res, err := e.m.Export(id, ExportRequest{Path: e.proj})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(res.Path)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"public-name", "publicHostname"} {
		if strings.Contains(string(raw), bad) {
			t.Fatalf("the file contains %q:\n%s", bad, raw)
		}
	}
}
