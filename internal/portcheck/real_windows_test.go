//go:build windows

package portcheck

import (
	"net"
	"os"
	"strconv"
	"strings"
	"testing"
)

// The real system names this very process as the holder of a port it listens on (the listener table,
// the process lookup and HeldBy together). Nothing is changed on the machine.
func TestRealSystemNamesThisProcess(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	port := l.Addr().(*net.TCPAddr).Port
	r := Check(Default(), []int{port}, func(h Holder) bool { return h.PID == os.Getpid() })[0]
	if r.Free || !r.Usable || len(r.Holders) != 1 || r.Holders[0].PID != os.Getpid() || !r.Holders[0].Ours {
		t.Fatalf("%+v", r)
	}
	if r.Holders[0].Program == "" || !strings.HasSuffix(strings.ToLower(r.Holders[0].Path), ".exe") {
		t.Fatalf("the process should be named: %+v", r.Holders[0])
	}
	if got := HeldBy(port); !strings.Contains(got, "process "+strconv.Itoa(os.Getpid())) {
		t.Fatalf("HeldBy = %q", got)
	}
	// a port nobody holds is free
	l2, _ := net.Listen("tcp", "127.0.0.1:0")
	free := l2.Addr().(*net.TCPAddr).Port
	l2.Close()
	if r := Check(Default(), []int{free}, nil)[0]; !r.Free {
		t.Fatalf("%+v", r)
	}
}
