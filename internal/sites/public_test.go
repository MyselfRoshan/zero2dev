package sites

import (
	"errors"
	"strings"
	"testing"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
	"zero2dev/internal/store"
)

func publicData() store.Data {
	return store.Data{
		Settings: model.Settings{ProxyHTTPPort: 8080, ProxyHTTPSPort: 8443},
		Services: []model.Service{{ID: "svc_php", Kind: "php", Port: 9000}},
		Sites: []model.Site{
			{ID: "s1", Domain: "shop.localhost", Type: "proxy", UpstreamPort: 3000, Enabled: true},
			{ID: "s2", Domain: "docs.localhost", Type: "static", Root: "/srv/docs", HTTPS: true, Enabled: true},
			{ID: "s3", Domain: "legacy.localhost", Type: "php", ServiceID: "svc_php", Enabled: true},
		},
	}
}

func withPublic(d store.Data) store.Data {
	d.Sites = append([]model.Site{}, d.Sites...)
	d.Sites[0].PublicHostname = "shop.example.com"
	d.Sites[1].PublicHostname = "docs.example.com"
	d.Sites[2].PublicHostname = "old.example.com"
	return d
}

func TestCaddyfilePublicHostnames(t *testing.T) {
	plain := Caddyfile(publicData())
	if strings.Contains(plain, "respond 404") || strings.Contains(plain, "header_up") {
		t.Fatalf("nothing changes without public addresses:\n%s", plain)
	}
	got := Caddyfile(withPublic(publicData()))
	for _, want := range []string{
		"\nhttp://shop.example.com:8080 {\n\treverse_proxy 127.0.0.1:3000 {\n\t\theader_up X-Forwarded-Proto https\n\t}\n}\n",
		"\nhttp://docs.example.com:8080 {\n\troot * /srv/docs\n\tfile_server\n}\n",
		"\nhttp://old.example.com:8080 {\n\treverse_proxy 127.0.0.1:9000 {\n\t\theader_up X-Forwarded-Proto https\n\t}\n}\n",
		"\nhttp://:8080 {\n\trespond 404\n}\n",
		"\nhttp://shop.localhost:8080 {\n\treverse_proxy 127.0.0.1:3000\n}\n",
		"\ndocs.localhost {\n\ttls internal\n",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	// a site that is off is served under no name, and its public one answers 404
	off := withPublic(publicData())
	for i := range off.Sites {
		off.Sites[i].Enabled = false
	}
	if got := Caddyfile(off); strings.Contains(got, "example.com") || !strings.Contains(got, "respond 404") {
		t.Fatalf("off:\n%s", got)
	}
}

func TestNginxConfPublicHostnames(t *testing.T) {
	plain := NginxConf(publicData(), "/data")
	got := NginxConf(withPublic(publicData()), "/data")
	for _, want := range []string{
		"\tserver {\n\t\tlisten 127.0.0.1:8080;\n\t\tserver_name shop.example.com;\n\t\tabsolute_redirect off;\n\t\tlocation / {\n\t\t\tproxy_pass http://127.0.0.1:3000;\n",
		"\tserver {\n\t\tlisten 127.0.0.1:8080;\n\t\tserver_name docs.example.com;\n\t\tabsolute_redirect off;\n\t\troot \"/srv/docs\";\n",
		"server_name old.example.com;\n\t\tabsolute_redirect off;\n\t\tlocation / {\n\t\t\tproxy_pass http://127.0.0.1:9000;\n",
		"listen 127.0.0.1:8080 default_server;\n\t\tserver_name _;\n\t\treturn 404;",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in:\n%s", want, got)
		}
	}
	if n := strings.Count(got, "X-Forwarded-Proto https;"); n != 2 {
		t.Errorf("the two proxied public servers say https, got %d:\n%s", n, got)
	}
	// taking the public servers out again gives the configuration without them
	rest := got
	for _, name := range []string{"shop.example.com", "docs.example.com", "old.example.com"} {
		at := strings.LastIndex(rest[:strings.Index(rest, "server_name "+name)], "\n\tserver {")
		end := at + strings.Index(rest[at:], "\n\t}\n") + len("\n\t}\n")
		rest = rest[:at] + rest[end:]
	}
	if rest != plain {
		t.Fatalf("the other servers are unchanged:\n%s\n---\n%s", rest, plain)
	}
	off := withPublic(publicData())
	off.Sites[0].Enabled = false
	if strings.Contains(NginxConf(off, "/data"), "shop.example.com") {
		t.Fatal("a site that is off is not served")
	}
}

func TestSetPublicHostname(t *testing.T) {
	m, st, _, _ := newMgr(t)
	a, err := m.Create(model.SiteInput{Name: "A", Domain: "a.localhost", Type: "proxy", UpstreamPort: 3000})
	if err != nil {
		t.Fatal(err)
	}
	b, err := m.Create(model.SiteInput{Name: "B", Domain: "b.example.org", Type: "proxy", UpstreamPort: 3001})
	if err != nil {
		t.Fatal(err)
	}
	status := func(err error, want int) {
		t.Helper()
		var ae *apperr.Error
		if !errors.As(err, &ae) || ae.Status != want {
			t.Fatalf("want %d, got %v", want, err)
		}
	}
	for _, in := range []string{"shop", "localhost", "shop.localhost", "192.168.1.5", "1.2.3.0x4", "::1", "a b.example.com",
		"shop.example.com/path", "shop.example.com:8080", "ftp://shop.example.com", "*.example.com", "-x.example.com"} {
		_, err := m.SetPublicHostname(a.ID, in)
		status(err, 400)
	}
	_, err = m.SetPublicHostname("nope", "shop.example.com")
	status(err, 404)
	v, err := m.SetPublicHostname(a.ID, "  https://Shop.Example.com/ ")
	if err != nil || v.PublicHostname != "shop.example.com" || v.URL == "" {
		t.Fatalf("%+v %v", v, err)
	}
	if v, err = m.SetPublicHostname(a.ID, "shop.example.com"); err != nil || v.PublicHostname != "shop.example.com" {
		t.Fatalf("again: %+v %v", v, err)
	}
	// used once, as a domain or as a public address
	_, err = m.SetPublicHostname(b.ID, "shop.example.com")
	status(err, 409)
	_, err = m.SetPublicHostname(a.ID, "b.example.org")
	status(err, 409)
	_, err = m.SetPublicHostname(b.ID, "b.example.org") // its own local domain
	status(err, 409)
	_, err = m.Create(model.SiteInput{Name: "C", Domain: "shop.example.com", Type: "proxy", UpstreamPort: 1})
	status(err, 409)
	_, err = m.Update(b.ID, model.SiteInput{Name: "B", Domain: "shop.example.com", Type: "proxy", UpstreamPort: 1})
	status(err, 409)
	_, err = m.Update(a.ID, model.SiteInput{Name: "A", Domain: "shop.example.com", Type: "proxy", UpstreamPort: 1})
	status(err, 409)
	// an edit and a switch keep it
	u, err := m.Update(a.ID, model.SiteInput{Name: "A2", Domain: "a2.localhost", Type: "proxy", UpstreamPort: 4000})
	if err != nil || u.PublicHostname != "shop.example.com" {
		t.Fatalf("%+v %v", u, err)
	}
	if v, err = m.SetEnabled(a.ID, false); err != nil || v.PublicHostname != "shop.example.com" {
		t.Fatalf("%+v %v", v, err)
	}
	if v, err = m.SetPublicHostname(a.ID, ""); err != nil || v.PublicHostname != "" {
		t.Fatalf("%+v %v", v, err)
	}
	for _, s := range st.Snapshot().Sites {
		if s.PublicHostname != "" {
			t.Fatalf("%+v", s)
		}
	}
}
