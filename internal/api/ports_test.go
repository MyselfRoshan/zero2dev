package api

import (
	"testing"

	"zero2dev/internal/portcheck"
)

func TestCheckPortsAnswersForTheSettingsAndForAskedPorts(t *testing.T) {
	e := newEnv(t)
	var asked [][]int
	e.srv.PortCheck = func(ports []int, own func(portcheck.Holder) bool) []portcheck.Report {
		asked = append(asked, ports)
		out := []portcheck.Report{}
		for _, p := range ports {
			r := portcheck.Report{Port: p, Free: p != 80, Usable: p != 80, Holders: []portcheck.Holder{}, Advice: []string{}}
			if p == 80 {
				r.Holders = []portcheck.Holder{{PID: 4, Name: "Internet Information Services (IIS)", Program: "System"}}
				r.Advice = []string{"Internet Information Services (IIS) holds port 80."}
			}
			out = append(out, r)
		}
		return out
	}
	var v struct {
		Ports []portcheck.Report
		Ready bool
	}
	// without a query: the ports of the settings (8080 and 8443 by default)
	if resp := e.do("GET", "/api/sites/ports", nil, &v); resp.StatusCode != 200 {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if len(asked) != 1 || asked[0][0] != 8080 || asked[0][1] != 8443 || !v.Ready || len(v.Ports) != 2 {
		t.Fatalf("asked %v, got %+v", asked, v)
	}
	// 80 and 443: IIS holds 80, so the sites cannot use them yet
	e.do("GET", "/api/sites/ports?http=80&https=443", nil, &v)
	if v.Ready || v.Ports[0].Port != 80 || len(v.Ports[0].Holders) != 1 || v.Ports[0].Holders[0].PID != 4 || !v.Ports[1].Free {
		t.Fatalf("%+v", v)
	}
	// bad input is a 400 and asks the system nothing
	n := len(asked)
	for _, q := range []string{"?http=0", "?https=70000", "?http=abc", "?http=80&https=80"} {
		e.errCode("GET", "/api/sites/ports"+q, nil, 400)
	}
	if len(asked) != n {
		t.Fatal("a bad query must not reach the system")
	}
}

// With no injected checker the real system answers (nothing is changed); only the shape is checked.
func TestCheckPortsRealSystemShape(t *testing.T) {
	e := newEnv(t)
	var v struct {
		Ports []portcheck.Report
		Ready bool
	}
	e.do("GET", "/api/sites/ports?http=49170&https=49171", nil, &v)
	if len(v.Ports) != 2 || v.Ports[0].Port != 49170 || v.Ports[0].Holders == nil || v.Ports[0].Advice == nil {
		t.Fatalf("%+v", v)
	}
}

// The Settings page saves by sending back the whole Settings object it read, which includes "portable"
// (only a migration changes it). Saving the ports 80 and 443 that way must work and leave it alone.
func TestSettingsSaveAcceptsTheWholeObjectItRead(t *testing.T) {
	e := newEnv(t)
	var cur map[string]any
	e.do("GET", "/api/settings", nil, &cur)
	if _, ok := cur["portable"]; !ok {
		t.Fatalf("the settings carry portable: %v", cur)
	}
	cur["proxyHttpPort"], cur["proxyHttpsPort"] = 80, 443
	var saved struct {
		ProxyHTTPPort  int `json:"proxyHttpPort"`
		ProxyHTTPSPort int `json:"proxyHttpsPort"`
	}
	if resp := e.do("PUT", "/api/settings", cur, &saved); resp.StatusCode != 200 {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if saved.ProxyHTTPPort != 80 || saved.ProxyHTTPSPort != 443 {
		t.Fatalf("%+v", saved)
	}
}
