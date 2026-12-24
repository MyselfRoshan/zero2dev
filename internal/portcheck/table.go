package portcheck

import (
	"encoding/binary"
	"net"
	"regexp"
	"strconv"
)

// The Windows listener tables (iphlpapi GetExtendedTcpTable, TCP_TABLE_OWNER_PID_LISTENER) are parsed here
// from bytes so that the code is tested on every system.

// ParseTcpTable reads a MIB_TCPTABLE_OWNER_PID (v6 false) or MIB_TCP6TABLE_OWNER_PID (v6 true): a count,
// then one row per listener. The port is stored in network byte order in the low 16 bits of a DWORD.
func ParseTcpTable(buf []byte, v6 bool) []Listener {
	if len(buf) < 4 {
		return nil
	}
	n := int(binary.LittleEndian.Uint32(buf))
	row, portAt, pidAt := 24, 8, 20 // MIB_TCPROW_OWNER_PID: state, local addr, local port, remote addr, remote port, pid
	if v6 {
		// MIB_TCP6ROW_OWNER_PID: local addr[16], local scope, local port, remote addr[16], remote scope,
		// remote port, state, pid
		row, portAt, pidAt = 56, 20, 52
	}
	var out []Listener
	for i := 0; i < n; i++ {
		at := 4 + i*row
		if at+row > len(buf) {
			break
		}
		r := buf[at : at+row]
		port := int(binary.BigEndian.Uint16(r[portAt : portAt+2]))
		pid := int(binary.LittleEndian.Uint32(r[pidAt : pidAt+4]))
		out = append(out, Listener{Port: port, PID: pid})
	}
	return out
}

var excludedRE = regexp.MustCompile(`^\s*(\d+)\s+(\d+)\s*\*?\s*$`)

// ParseExcluded reads the output of `netsh int ipv4 show excludedportrange protocol=tcp`: lines of
// "Start Port    End Port" numbers between a header and a footer (a trailing * marks an administrator
// exclusion). Everything else is ignored.
func ParseExcluded(text string) [][2]int {
	var out [][2]int
	start := 0
	for i := 0; i <= len(text); i++ {
		if i < len(text) && text[i] != '\n' {
			continue
		}
		line := text[start:i]
		start = i + 1
		m := excludedRE.FindStringSubmatch(trimCR(line))
		if m == nil {
			continue
		}
		a, _ := strconv.Atoi(m[1])
		b, _ := strconv.Atoi(m[2])
		if a > 0 && b >= a && b <= 65535 {
			out = append(out, [2]int{a, b})
		}
	}
	return out
}

func trimCR(s string) string {
	for len(s) > 0 && (s[len(s)-1] == '\r' || s[len(s)-1] == ' ') {
		s = s[:len(s)-1]
	}
	return s
}

// canBind is CanBind for every system: listen on addr and close again.
func canBind(addr string) bool {
	l, err := net.Listen("tcp", addr)
	if err != nil {
		return false
	}
	_ = l.Close()
	return true
}
