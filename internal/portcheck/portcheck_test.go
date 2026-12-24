package portcheck

import (
	"encoding/binary"
	"strings"
	"testing"
)

type fakeSys struct {
	listeners []Listener
	procs     map[int][2]string // pid -> name, path
	running   map[string]bool
	excluded  [][2]int
	bind      map[string]bool // addresses that cannot be bound are false; missing means true
	asked     map[string]int
}

func (f *fakeSys) count(k string) {
	if f.asked == nil {
		f.asked = map[string]int{}
	}
	f.asked[k]++
}
func (f *fakeSys) Listeners() ([]Listener, error) { return f.listeners, nil }
func (f *fakeSys) Process(pid int) (string, string) {
	p := f.procs[pid]
	return p[0], p[1]
}
func (f *fakeSys) ServiceRunning(n string) bool { f.count("service"); return f.running[n] }
func (f *fakeSys) ExcludedRanges() [][2]int     { f.count("excluded"); return f.excluded }
func (f *fakeSys) CanBind(a string) bool {
	if ok, has := f.bind[a]; has {
		return ok
	}
	return true
}

func TestFreePortIsUsableAndAsksNothingSlow(t *testing.T) {
	f := &fakeSys{}
	r := Check(f, []int{80}, nil)[0]
	if !r.Free || !r.Usable || r.Reserved || len(r.Holders) != 0 || len(r.Advice) != 0 {
		t.Fatalf("%+v", r)
	}
	if f.asked["service"] != 0 || f.asked["excluded"] != 0 {
		t.Fatalf("a free port needs no service or range question: %v", f.asked)
	}
}

func TestIISThroughTheHTTPService(t *testing.T) {
	f := &fakeSys{listeners: []Listener{{Port: 80, PID: 4}, {Port: 80, PID: 4}, {Port: 8080, PID: 4}}, running: map[string]bool{"W3SVC": true},
		bind: map[string]bool{"0.0.0.0:80": false}}
	r := Check(f, []int{80}, nil)[0]
	if r.Free || r.Usable || len(r.Holders) != 1 {
		t.Fatalf("one holder, not free: %+v", r)
	}
	h := r.Holders[0]
	if h.PID != 4 || !strings.Contains(h.Name, "Internet Information Services") {
		t.Fatalf("%+v", h)
	}
	if len(r.Advice) == 0 || !strings.Contains(r.Advice[0], "IIS") || !strings.Contains(strings.Join(r.Advice, " "), "net stop w3svc") {
		t.Fatalf("advice %v", r.Advice)
	}
}

func TestHTTPServiceWithoutIISIsNamedForWhatItIs(t *testing.T) {
	f := &fakeSys{listeners: []Listener{{Port: 443, PID: 4}}}
	r := Check(f, []int{443}, nil)[0]
	if !strings.Contains(r.Holders[0].Name, "http.sys") || !strings.Contains(strings.Join(r.Advice, " "), "netsh http show servicestate") {
		t.Fatalf("%+v %v", r.Holders, r.Advice)
	}
}

func TestAnotherWebServerIsNamedWithItsProcess(t *testing.T) {
	f := &fakeSys{listeners: []Listener{{Port: 80, PID: 1234}}, procs: map[int][2]string{1234: {"httpd.exe", `C:\xampp\apache\bin\httpd.exe`}}}
	r := Check(f, []int{80}, nil)[0]
	h := r.Holders[0]
	if h.Name != "Apache" || h.Program != "httpd.exe" || h.Path != `C:\xampp\apache\bin\httpd.exe` {
		t.Fatalf("%+v", h)
	}
	if !strings.Contains(r.Advice[0], "Apache (process 1234) holds port 80") || !strings.Contains(r.Advice[0], `C:\xampp`) {
		t.Fatalf("%v", r.Advice)
	}
}

func TestOurOwnSiteServerIsFine(t *testing.T) {
	f := &fakeSys{listeners: []Listener{{Port: 80, PID: 77}}, procs: map[int][2]string{77: {"caddy.exe", ""}}, bind: map[string]bool{"0.0.0.0:80": false, "127.0.0.1:80": false}}
	r := Check(f, []int{80}, func(h Holder) bool { return h.PID == 77 })[0]
	if r.Free || !r.Usable || !r.Holders[0].Ours || !strings.Contains(r.Advice[0], "fine") {
		t.Fatalf("%+v", r)
	}
	// the same process, not ours: not usable
	r = Check(f, []int{80}, nil)[0]
	if r.Usable {
		t.Fatalf("%+v", r)
	}
}

func TestReservedRangeWithNoListener(t *testing.T) {
	f := &fakeSys{excluded: [][2]int{{50000, 50059}, {80, 80}}, bind: map[string]bool{"0.0.0.0:80": false}}
	r := Check(f, []int{80, 443}, nil)
	if !r[0].Reserved || r[0].Free || r[0].Usable || !strings.Contains(strings.Join(r[0].Advice, " "), "net stop winnat") {
		t.Fatalf("%+v", r[0])
	}
	if !r[1].Free {
		t.Fatalf("443 is not in a range: %+v", r[1])
	}
}

func TestUnexplainedBlockedPortSaysHowToLook(t *testing.T) {
	f := &fakeSys{bind: map[string]bool{"127.0.0.1:80": false}}
	r := Check(f, []int{80}, nil)[0]
	if r.Free || r.Reserved || len(r.Holders) != 0 || !strings.Contains(strings.Join(r.Advice, " "), "netstat -ano") {
		t.Fatalf("%+v", r)
	}
}

func put32(b []byte, at int, v uint32) { binary.LittleEndian.PutUint32(b[at:], v) }

func TestParseTcpTableV4(t *testing.T) {
	buf := make([]byte, 4+2*24)
	put32(buf, 0, 2)
	for i, c := range []struct{ port, pid uint16 }{{80, 4}, {8080, 999}} {
		row := buf[4+i*24:]
		put32(row, 0, 2) // state: LISTEN
		binary.BigEndian.PutUint16(row[8:], c.port)
		put32(row, 20, uint32(c.pid))
	}
	got := ParseTcpTable(buf, false)
	if len(got) != 2 || got[0] != (Listener{80, 4}) || got[1] != (Listener{8080, 999}) {
		t.Fatalf("%v", got)
	}
	// a table cut short gives what is whole
	if cut := ParseTcpTable(buf[:4+24+10], false); len(cut) != 1 {
		t.Fatalf("%v", cut)
	}
	if ParseTcpTable(nil, false) != nil || ParseTcpTable([]byte{1}, true) != nil {
		t.Fatal("empty input")
	}
}

func TestParseTcpTableV6(t *testing.T) {
	buf := make([]byte, 4+56)
	put32(buf, 0, 1)
	row := buf[4:]
	binary.BigEndian.PutUint16(row[20:], 443)
	put32(row, 52, 1234)
	got := ParseTcpTable(buf, true)
	if len(got) != 1 || got[0] != (Listener{443, 1234}) {
		t.Fatalf("%v", got)
	}
}

func TestParseExcludedFromNetsh(t *testing.T) {
	text := "\r\nProtocol tcp Port Exclusion Ranges\r\n\r\nStart Port    End Port\r\n----------    --------\r\n      1234        1333\r\n     50000       50059     *\r\n\r\n* - Administered port exclusions.\r\n"
	got := ParseExcluded(text)
	if len(got) != 2 || got[0] != [2]int{1234, 1333} || got[1] != [2]int{50000, 50059} {
		t.Fatalf("%v", got)
	}
	if len(ParseExcluded("")) != 0 {
		t.Fatal("empty")
	}
}
