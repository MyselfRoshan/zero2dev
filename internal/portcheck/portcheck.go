// Package portcheck says why a TCP port cannot be used: which program listens on it, whether Windows
// keeps it back (an excluded port range), and what to do about it. It never changes anything: the advice
// is text for the user (stop a service, close a program), because the actions need administrator rights.
package portcheck

import (
	"fmt"
	"net"
	"sort"
	"strconv"
	"strings"
)

// Listener is one TCP listener of the system: a port and the process that owns it.
type Listener struct{ Port, PID int }

// System is what Check asks the operating system. Tests give a fake; Default is the real one.
type System interface {
	// Listeners are the TCP listeners (IPv4 and IPv6) with their process ids.
	Listeners() ([]Listener, error)
	// Process names a process: the program file name (nginx.exe) and its full path. Empty when unknown.
	Process(pid int) (name, path string)
	// ServiceRunning reports whether the Windows service with that short name is running.
	ServiceRunning(name string) bool
	// ExcludedRanges are the TCP port ranges Windows keeps back (Hyper-V, WinNAT), as [first, last].
	ExcludedRanges() [][2]int
	// CanBind reports whether addr (host:port) can be listened on right now.
	CanBind(addr string) bool
}

// Holder is a program that listens on a port.
type Holder struct {
	PID     int    `json:"pid"`
	Name    string `json:"name"`              // a friendly name: "nginx", "Internet Information Services (IIS)"
	Program string `json:"program,omitempty"` // the file name: nginx.exe
	Path    string `json:"path,omitempty"`
	// Ours is true for Zero2Dev's own site server.
	Ours bool `json:"ours"`
}

// Report is the state of one port.
type Report struct {
	Port int `json:"port"`
	// Free: nothing listens on it and it can be opened.
	Free bool `json:"free"`
	// Usable: free, or held only by Zero2Dev's own site server (so the sites can keep using it).
	Usable bool `json:"usable"`
	// Reserved: Windows keeps the port back (an excluded port range) although nothing listens on it.
	Reserved bool     `json:"reserved"`
	Holders  []Holder `json:"holders"`
	Advice   []string `json:"advice"`
}

// Check reports on each port. own tells whether a holder is Zero2Dev's site server (nil: none is).
// The slow questions (the excluded ranges, the IIS service) are asked only when the answer is needed.
func Check(sys System, ports []int, own func(h Holder) bool) []Report {
	listeners, _ := sys.Listeners()
	out := make([]Report, 0, len(ports))
	for _, p := range ports {
		r := Report{Port: p, Holders: []Holder{}, Advice: []string{}}
		seen := map[int]bool{}
		for _, l := range listeners {
			if l.Port != p || seen[l.PID] {
				continue
			}
			seen[l.PID] = true
			h := describe(sys, l.PID)
			h.Ours = own != nil && own(h)
			r.Holders = append(r.Holders, h)
		}
		sort.Slice(r.Holders, func(i, j int) bool { return r.Holders[i].PID < r.Holders[j].PID })
		bindable := sys.CanBind(net.JoinHostPort("0.0.0.0", strconv.Itoa(p))) && sys.CanBind(net.JoinHostPort("127.0.0.1", strconv.Itoa(p)))
		r.Free = len(r.Holders) == 0 && bindable
		if len(r.Holders) == 0 && !bindable {
			for _, rg := range sys.ExcludedRanges() {
				if p >= rg[0] && p <= rg[1] {
					r.Reserved = true
				}
			}
		}
		allOurs := len(r.Holders) > 0
		for _, h := range r.Holders {
			allOurs = allOurs && h.Ours
		}
		r.Usable = r.Free || allOurs
		if r.Advice = advise(r); r.Advice == nil {
			r.Advice = []string{}
		}
		out = append(out, r)
	}
	return out
}

// describe names the program behind a process id.
func describe(sys System, pid int) Holder {
	if pid == 4 {
		// The System process is Windows' HTTP service (http.sys): IIS and a few other products listen through it.
		h := Holder{PID: pid, Name: "Windows' HTTP service (http.sys)", Program: "System"}
		if sys.ServiceRunning("W3SVC") {
			h.Name = "Internet Information Services (IIS)"
		}
		return h
	}
	name, path := sys.Process(pid)
	h := Holder{PID: pid, Program: name, Path: path, Name: friendly(name)}
	if h.Name == "" {
		h.Name = "a program Windows does not let us name" // a protected service, or one of another user
	}
	return h
}

var friendlyNames = map[string]string{
	"httpd.exe":                       "Apache",
	"nginx.exe":                       "nginx",
	"caddy.exe":                       "Caddy",
	"w3wp.exe":                        "Internet Information Services (IIS)",
	"skype.exe":                       "Skype",
	"vmware-hostd.exe":                "VMware Workstation Server",
	"reportingservicesservice.exe":    "SQL Server Reporting Services",
	"sqlservr.exe":                    "SQL Server",
	"docker desktop backend.exe":      "Docker Desktop",
	"com.docker.backend.exe":          "Docker Desktop",
	"wslrelay.exe":                    "WSL",
	"svchost.exe":                     "a Windows service (svchost.exe)",
	"mysqld.exe":                      "MySQL",
	"php.exe":                         "PHP",
	"node.exe":                        "Node.js",
	"xampp-control.exe":               "XAMPP",
	"teamviewer_service.exe":          "TeamViewer",
	"inetinfo.exe":                    "Internet Information Services (IIS)",
	"tomcat9.exe":                     "Tomcat",
	"apache.exe":                      "Apache",
	"mongod.exe":                      "MongoDB",
	"lighttpd.exe":                    "lighttpd",
	"jetty.exe":                       "Jetty",
	"python.exe":                      "Python",
	"python3.exe":                     "Python",
	"java.exe":                        "Java",
	"javaw.exe":                       "Java",
	"wampmanager.exe":                 "WampServer",
	"uwamp.exe":                       "UwAmp",
	"laragon.exe":                     "Laragon",
	"windowsazurestorageemulator.exe": "Azure Storage Emulator",
}

func friendly(program string) string {
	if program == "" {
		return ""
	}
	if f, ok := friendlyNames[strings.ToLower(program)]; ok {
		return f
	}
	return strings.TrimSuffix(program, ".exe")
}

// advise is the plain-words advice for a port; nothing needs to be done for a usable one.
func advise(r Report) []string {
	p := strconv.Itoa(r.Port)
	var out []string
	switch {
	case r.Free:
		return out
	case r.Usable:
		return append(out, "Port "+p+" is held by Zero2Dev's own site server, which is fine.")
	case r.Reserved:
		return append(out,
			"Windows keeps port "+p+" back for itself (an excluded port range, usually made by Hyper-V or Docker). Nothing listens on it, but no program can open it.",
			"In a command prompt started as administrator, `net stop winnat` and then `net start winnat` usually give it back. Or keep other ports for the sites.")
	case len(r.Holders) == 0:
		return append(out,
			"Port "+p+" cannot be opened, and no program is listed as listening on it. It may belong to a program of another user or a security product.",
			"In a command prompt, `netstat -ano | findstr :"+p+"` shows the process id, and `tasklist /fi \"pid eq <id>\"` its name.")
	}
	for _, h := range r.Holders {
		if h.Ours {
			continue
		}
		who := fmt.Sprintf("%s (process %d)", h.Name, h.PID)
		switch {
		case h.Program == "System" && strings.Contains(h.Name, "IIS"), strings.Contains(h.Name, "Internet Information Services"):
			out = append(out,
				"Internet Information Services (IIS) holds port "+p+".",
				"Stop it in Windows' Services (\"World Wide Web Publishing Service\"), or in a command prompt started as administrator: `net stop w3svc`. To keep it off after a restart, set the service to Manual.")
		case h.PID == 4:
			out = append(out,
				"Windows' own HTTP service (http.sys) holds port "+p+" for another product (IIS, SQL Server Reporting Services, a web feature of another program).",
				"In a command prompt started as administrator, `netsh http show servicestate` lists who registered which address; stop that product, then check again.")
		case h.Program == "":
			out = append(out,
				who+" holds port "+p+". It is probably a Windows service.",
				"In a command prompt, `tasklist /svc /fi \"pid eq "+strconv.Itoa(h.PID)+"\"` shows which service it is. Stop that service if you do not need it, then check again.")
		default:
			line := who + " holds port " + p + "."
			if h.Path != "" {
				line += " (" + h.Path + ")"
			}
			out = append(out, line, "Close it, or stop it if it is a service, then check again.")
		}
	}
	return out
}

// HeldBy is a short phrase for an "in use" message: "held by nginx (process 1234)", or "" when nothing
// can be named. It asks the real system and is cheap (no service or range questions).
func HeldBy(port int) string {
	rs := Check(Default(), []int{port}, nil)
	if len(rs) == 0 || len(rs[0].Holders) == 0 {
		return ""
	}
	var parts []string
	for _, h := range rs[0].Holders {
		parts = append(parts, fmt.Sprintf("%s, process %d", h.Name, h.PID))
	}
	return "held by " + strings.Join(parts, "; ")
}
