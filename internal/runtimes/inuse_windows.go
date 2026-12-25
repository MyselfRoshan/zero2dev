//go:build windows

package runtimes

import (
	"errors"
	"syscall"
	"unsafe"
)

var pQueryImageName = syscall.NewLazyDLL("kernel32.dll").NewProc("QueryFullProcessImageNameW")

const (
	processQueryLimited = 0x1000
	synchronize         = 0x100000
	errInvalidParameter = syscall.Errno(87) // no process has this number any more
)

func systemProcesses() processes { return winProcesses{} }

type winProcesses struct{}

// List leaves out what may not be asked about (system processes): none of those runs from our folders.
func (winProcesses) List() []Process {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil
	}
	defer syscall.CloseHandle(snap)
	var out []Process
	var pe syscall.ProcessEntry32
	pe.Size = uint32(unsafe.Sizeof(pe))
	for err = syscall.Process32First(snap, &pe); err == nil; err = syscall.Process32Next(snap, &pe) {
		h, err := syscall.OpenProcess(processQueryLimited, false, pe.ProcessID)
		if err != nil {
			continue
		}
		if path := imagePath(h); path != "" {
			out = append(out, Process{PID: int(pe.ProcessID), Parent: int(pe.ParentProcessID), Name: syscall.UTF16ToString(pe.ExeFile[:]), Path: path})
		}
		_ = syscall.CloseHandle(h)
	}
	return out
}

func imagePath(h syscall.Handle) string {
	buf := make([]uint16, 32768)
	n := uint32(len(buf))
	r, _, _ := pQueryImageName.Call(uintptr(h), 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&n)))
	if r == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:n])
}

// Kill asks the path on the handle it then ends, so a number that was given to another program in between
// is left alone.
func (winProcesses) Kill(pid int, ok func(string) bool) error {
	h, err := syscall.OpenProcess(syscall.PROCESS_TERMINATE|processQueryLimited|synchronize, false, uint32(pid))
	if errors.Is(err, errInvalidParameter) {
		return nil
	}
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(h)
	if !ok(imagePath(h)) {
		return nil
	}
	killErr := syscall.TerminateProcess(h, 1)
	wait := uint32(5000)
	if killErr != nil {
		wait = 0 // it may just have ended by itself
	}
	if ev, err := syscall.WaitForSingleObject(h, wait); err != nil || ev != syscall.WAIT_OBJECT_0 {
		if killErr != nil {
			return killErr
		}
		return errors.New("the process did not end")
	}
	return nil
}
