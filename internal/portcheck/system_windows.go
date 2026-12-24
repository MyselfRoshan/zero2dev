//go:build windows

package portcheck

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// The real system. iphlpapi and kernel32 are reached through syscall.NewLazyDLL, like the registry
// code in internal/envreg (no third-party modules).
var (
	iphlpapi        = syscall.NewLazyDLL("iphlpapi.dll")
	pGetExtendedTcp = iphlpapi.NewProc("GetExtendedTcpTable")
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	pOpenProcess    = kernel32.NewProc("OpenProcess")
	pQueryImageName = kernel32.NewProc("QueryFullProcessImageNameW")
	pCloseHandle    = kernel32.NewProc("CloseHandle")
)

const (
	afInet                   = 2
	afInet6                  = 23
	tcpTableOwnerPidListener = 3
	errInsufficientBuffer    = 122
	processQueryLimited      = 0x1000
	createNoWindow           = 0x08000000
)

// Default is the real system.
func Default() System { return winSystem{} }

type winSystem struct{}

func (winSystem) Listeners() ([]Listener, error) {
	var out []Listener
	for _, fam := range []struct {
		af uintptr
		v6 bool
	}{{afInet, false}, {afInet6, true}} {
		size := uint32(0)
		var buf []byte
		for try := 0; try < 4; try++ {
			var p unsafe.Pointer
			if len(buf) > 0 {
				p = unsafe.Pointer(&buf[0])
			}
			r, _, _ := pGetExtendedTcp.Call(uintptr(p), uintptr(unsafe.Pointer(&size)), 0, fam.af, tcpTableOwnerPidListener, 0)
			if r == 0 {
				out = append(out, ParseTcpTable(buf, fam.v6)...)
				break
			}
			if r != errInsufficientBuffer {
				break
			}
			buf = make([]byte, size+64) // the table can grow between the two calls
			size = uint32(len(buf))
		}
	}
	return out, nil
}

func (winSystem) Process(pid int) (string, string) {
	h, _, _ := pOpenProcess.Call(processQueryLimited, 0, uintptr(pid))
	if h == 0 {
		return "", ""
	}
	defer pCloseHandle.Call(h)
	buf := make([]uint16, 1024)
	n := uint32(len(buf))
	r, _, _ := pQueryImageName.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n)))
	if r == 0 {
		return "", ""
	}
	full := syscall.UTF16ToString(buf[:n])
	return filepath.Base(full), full
}

func (winSystem) ServiceRunning(name string) bool {
	out := run(3*time.Second, "sc.exe", "query", name)
	return strings.Contains(out, "RUNNING")
}

func (winSystem) ExcludedRanges() [][2]int {
	return ParseExcluded(run(5*time.Second, "netsh.exe", "int", "ipv4", "show", "excludedportrange", "protocol=tcp"))
}

func (winSystem) CanBind(addr string) bool { return canBind(addr) }

// run starts a program without a window and returns its output ("" on any failure).
func run(timeout time.Duration, name string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	b, _ := cmd.Output()
	return string(b)
}
