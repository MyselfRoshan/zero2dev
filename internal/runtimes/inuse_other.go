//go:build !windows

package runtimes

import "errors"

// Elsewhere a running program's file can be deleted, so nothing has to be looked up.
func systemProcesses() processes { return noProcesses{} }

type noProcesses struct{}

func (noProcesses) List() []Process { return nil }

func (noProcesses) Kill(int, func(string) bool) error {
	return errors.New("not supported on this system")
}
