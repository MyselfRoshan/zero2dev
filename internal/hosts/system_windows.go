//go:build windows

package hosts

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

// Default is the real system: C:\Windows\System32\drivers\etc\hosts.
func Default() System { return winSystem{} }

type winSystem struct{}

func (winSystem) Supported() bool { return true }

func (winSystem) Path() string {
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	return filepath.Join(root, "System32", "drivers", "etc", "hosts")
}

func (s winSystem) Read() ([]byte, error) { return os.ReadFile(s.Path()) }

// CanWrite opens the file for writing without changing it.
func (s winSystem) CanWrite() bool {
	f, err := os.OpenFile(s.Path(), os.O_WRONLY, 0)
	if err != nil {
		return false
	}
	_ = f.Close()
	return true
}

// Write replaces the content in place: the folder is not writable without administrator rights, so a
// temporary file and a rename are not possible (the manager keeps a backup and puts the old content back on
// a failure).
func (s winSystem) Write(content []byte) error {
	f, err := os.OpenFile(s.Path(), os.O_WRONLY|os.O_TRUNC, 0)
	if err != nil {
		return err
	}
	_, werr := f.Write(content)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	return werr
}

// Grant lets the current user change this one file: icacls runs elevated, which shows Windows' prompt.
func (s winSystem) Grant() error {
	sid, err := userSID()
	if err != nil {
		return err
	}
	return runElevated("icacls.exe", fmt.Sprintf(`"%s" /grant *%s:(M)`, s.Path(), sid))
}

// Revoke takes that entry away again.
func (s winSystem) Revoke() error {
	sid, err := userSID()
	if err != nil {
		return err
	}
	return runElevated("icacls.exe", fmt.Sprintf(`"%s" /remove:g *%s`, s.Path(), sid))
}

// userSID is the security id of the current user ("S-1-5-21-..."), from the process token (no program is
// started: a `whoami` found first on the PATH can be another one, for example Git's).
func userSID() (string, error) {
	tok, err := syscall.OpenCurrentProcessToken()
	if err != nil {
		return "", fmt.Errorf("could not tell who you are to Windows: %v", err)
	}
	defer tok.Close()
	u, err := tok.GetTokenUser()
	if err != nil {
		return "", fmt.Errorf("could not tell who you are to Windows: %v", err)
	}
	sid, err := u.User.Sid.String()
	if err != nil || !strings.HasPrefix(sid, "S-1-") {
		return "", errors.New("could not read your Windows security id")
	}
	return sid, nil
}

// ---- running a program with administrator rights (ShellExecuteExW, verb "runas") ----

var (
	shell32         = syscall.NewLazyDLL("shell32.dll")
	pShellExecuteEx = shell32.NewProc("ShellExecuteExW")
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	pWaitForSingle  = kernel32.NewProc("WaitForSingleObject")
	pGetExitCode    = kernel32.NewProc("GetExitCodeProcess")
	pCloseHandle    = kernel32.NewProc("CloseHandle")
)

const (
	seeMaskNoCloseProcess = 0x00000040
	seeMaskNoAsync        = 0x00000100
	swHide                = 0
	errCancelled          = 1223 // ERROR_CANCELLED: the user said no at the prompt
	waitTimeoutMs         = 60000
)

// shellExecuteInfo is SHELLEXECUTEINFOW (the same layout as the C struct on 64 and 32 bit Windows).
type shellExecuteInfo struct {
	cbSize       uint32
	fMask        uint32
	hwnd         uintptr
	lpVerb       *uint16
	lpFile       *uint16
	lpParameters *uint16
	lpDirectory  *uint16
	nShow        int32
	hInstApp     uintptr
	lpIDList     uintptr
	lpClass      *uint16
	hkeyClass    uintptr
	dwHotKey     uint32
	hIcon        uintptr
	hProcess     uintptr
}

// runElevated starts program with args after Windows' administrator prompt and waits for it. A "no" at
// the prompt is a plain message, a non-zero exit code is an error.
func runElevated(program, args string) error {
	verb, _ := syscall.UTF16PtrFromString("runas")
	file, _ := syscall.UTF16PtrFromString(program)
	params, _ := syscall.UTF16PtrFromString(args)
	info := shellExecuteInfo{fMask: seeMaskNoCloseProcess | seeMaskNoAsync, lpVerb: verb, lpFile: file, lpParameters: params, nShow: swHide}
	info.cbSize = uint32(unsafe.Sizeof(info))
	r, _, err := pShellExecuteEx.Call(uintptr(unsafe.Pointer(&info)))
	if r == 0 {
		if en, ok := err.(syscall.Errno); ok && en == errCancelled {
			return errors.New("you said no at the Windows prompt, so nothing was changed")
		}
		return fmt.Errorf("Windows could not ask for administrator rights: %v", err)
	}
	if info.hProcess == 0 {
		return nil
	}
	defer pCloseHandle.Call(info.hProcess)
	if w, _, _ := pWaitForSingle.Call(info.hProcess, waitTimeoutMs); w != 0 {
		return errors.New("the administrator step did not finish in time")
	}
	var code uint32
	pGetExitCode.Call(info.hProcess, uintptr(unsafe.Pointer(&code)))
	if code != 0 {
		return fmt.Errorf("%s failed with exit code %d", program, code)
	}
	return nil
}
