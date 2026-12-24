//go:build !windows

package hosts

import "errors"

// Default is the real system. Off Windows the hosts file is left alone.
func Default() System { return otherSystem{} }

type otherSystem struct{}

func (otherSystem) Supported() bool       { return false }
func (otherSystem) Path() string          { return "/etc/hosts" }
func (otherSystem) Read() ([]byte, error) { return nil, errors.New("not supported on this system") }
func (otherSystem) CanWrite() bool        { return false }
func (otherSystem) Write([]byte) error    { return errors.New("not supported on this system") }
func (otherSystem) Grant() error          { return errors.New("not supported on this system") }
func (otherSystem) Revoke() error         { return errors.New("not supported on this system") }
