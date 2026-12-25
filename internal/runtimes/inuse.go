package runtimes

// Removing an installed runtime while a program runs from its folder: Windows keeps the running file, so a
// plain delete takes the other files and leaves a broken runtime behind. The programs are looked up first,
// named, and only ended when the user asks for that.

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"zero2dev/internal/apperr"
	"zero2dev/internal/model"
)

// Process is a running program and where its file is.
type Process struct {
	PID, Parent int
	Name, Path  string
}

// processes is the system's list of running programs (tests give a fake).
type processes interface {
	List() []Process
	// Kill ends the process pid, only if ok still says yes to the path of its program.
	Kill(pid int, ok func(path string) bool) error
}

// removingSuffix marks a runtime folder that is being deleted.
const removingSuffix = ".removing"

// inside reports whether the file at path is below dir. Folders are compared as files, not as text: the same
// folder is reached through links and junctions (an app started from a linked folder reports the linked path).
func inside(path string, dir os.FileInfo) bool {
	if !filepath.IsAbs(path) {
		return false
	}
	for p := filepath.Dir(path); ; p = filepath.Dir(p) {
		if fi, err := os.Stat(p); err == nil && os.SameFile(fi, dir) {
			return true
		}
		if p == filepath.Dir(p) {
			return false
		}
	}
}

// running are the programs whose file is in dir.
func (m *Manager) running(dir string) []Process {
	fi, err := os.Stat(dir)
	if err != nil {
		return nil
	}
	var out []Process
	for _, p := range m.procs.List() {
		if p.PID != os.Getpid() && inside(p.Path, fi) {
			out = append(out, p)
		}
	}
	return out
}

// named is "cloudflared.exe (process 14712)", for up to three programs.
func named(procs []Process) string {
	var names []string
	for i, p := range procs {
		if i == 3 {
			names = append(names, fmt.Sprintf("%d more", len(procs)-i))
			break
		}
		names = append(names, fmt.Sprintf("%s (process %d)", p.Name, p.PID))
	}
	return strings.Join(names, ", ")
}

// end stops the programs that run from dir. It looks again afterwards: a program can start another one.
func (m *Manager) end(dir string, procs []Process) error {
	fi, err := os.Stat(dir)
	if err != nil {
		return nil
	}
	still := func(path string) bool { return inside(path, fi) }
	for try := 0; try < 3 && len(procs) > 0; try++ {
		for _, p := range procs {
			if err := m.procs.Kill(p.PID, still); err != nil {
				return apperr.Conflict("could not stop %s: close it yourself (it may run as administrator or as a Windows service)", named([]Process{p}))
			}
		}
		procs = m.running(dir)
	}
	if len(procs) > 0 {
		return apperr.Conflict("%s keeps running: close it yourself, then remove the runtime", named(procs))
	}
	return nil
}

// removeFolder deletes the folder of an installed runtime, or nothing at all.
func (m *Manager) removeFolder(rt model.Runtime, dir string, stopOthers bool) error {
	if procs := m.running(dir); len(procs) > 0 {
		if m.Ours != nil {
			if why := m.Ours(rt, procs); why != "" {
				return apperr.Conflict("%s", why)
			}
		}
		if !stopOthers {
			return apperr.New(http.StatusConflict, "in_use", "%s is in use: %s is running from its folder", rt.Name, named(procs))
		}
		if err := m.end(dir, procs); err != nil {
			return err
		}
	}
	// Moved aside first: a file that is still held (a library another program loaded) stops the move, and
	// then nothing has been deleted.
	aside := dir + removingSuffix
	_ = os.RemoveAll(aside)
	if err := os.Rename(dir, aside); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return apperr.Conflict("a program is still using files of %s: close it and try again (%v)", rt.Name, err)
	}
	// The data link first: removing the folder must never reach the settings and extensions it points at.
	if rel, err := filepath.Rel(dir, rt.Binary); err == nil {
		rt.Binary = filepath.Join(aside, rel)
	}
	if err := m.removeEditorLink(rt); err != nil {
		_ = os.Rename(aside, dir)
		return apperr.Internal("cannot remove the data link of %s: %v", rt.Name, err)
	}
	_ = os.RemoveAll(aside) // what stays (a virus scanner holds a file) goes at the next start
	return nil
}

// CleanRemoved deletes what an earlier removal could not: the folders that were moved aside.
func (m *Manager) CleanRemoved() {
	for _, pattern := range []string{"*" + removingSuffix, filepath.Join("adopted", "*"+removingSuffix)} {
		found, _ := filepath.Glob(filepath.Join(m.Bin, pattern))
		for _, dir := range found {
			_ = os.RemoveAll(dir)
		}
	}
}
