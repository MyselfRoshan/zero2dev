package supervisor

import (
	"bufio"
	"os"
	"os/exec"
	"sync"
)

// Hidden is a program started without a window, in a job (Windows) or process group of its own, that ends
// with the daemon even when the daemon is killed. It is for programs that are not services of the user:
// the tunnels that share a site (internal/tunnel). Its output goes to onLine, line by line.
type Hidden struct {
	cmd  *exec.Cmd
	tr   *tree
	done chan struct{}
	mu   sync.Mutex
	err  error
}

// StartHidden starts program with args in dir; env is added to the daemon's own environment.
func StartHidden(program string, args, env []string, dir string, onLine func(string)) (*Hidden, error) {
	cmd := exec.Command(program, args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), env...)
	configure(cmd)
	pr, pw, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	cmd.Stdin = nil
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		pr.Close()
		pw.Close()
		return nil, err
	}
	pw.Close() // the child holds the only write end
	tr, _ := attach(cmd)
	h := &Hidden{cmd: cmd, tr: tr, done: make(chan struct{})}
	lines := make(chan struct{})
	go func() {
		defer close(lines)
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 64*1024), 1<<20)
		for sc.Scan() {
			if onLine != nil {
				onLine(sc.Text())
			}
		}
	}()
	go func() {
		err := cmd.Wait()
		pr.Close()
		<-lines
		if tr != nil {
			tr.close()
		}
		h.mu.Lock()
		h.err = err
		h.mu.Unlock()
		close(h.done)
	}()
	return h, nil
}

// PID is the process id of the program.
func (h *Hidden) PID() int { return h.cmd.Process.Pid }

// Stop ends the program and everything it started. It is safe to call more than once.
func (h *Hidden) Stop() {
	if h.tr != nil {
		h.tr.kill()
	} else if h.cmd.Process != nil {
		_ = h.cmd.Process.Kill()
	}
}

// Done is closed when the program has ended and its output was read.
func (h *Hidden) Done() <-chan struct{} { return h.done }

// Err is how the program ended (nil: exit code 0). Only valid after Done.
func (h *Hidden) Err() error {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.err
}
