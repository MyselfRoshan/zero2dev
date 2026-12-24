//go:build !windows

package portcheck

// Default is the real system. Off Windows nothing is known about other programs' listeners; the bind
// test still tells whether a port can be used.
func Default() System { return otherSystem{} }

type otherSystem struct{}

func (otherSystem) Listeners() ([]Listener, error) { return nil, nil }
func (otherSystem) Process(int) (string, string)   { return "", "" }
func (otherSystem) ServiceRunning(string) bool     { return false }
func (otherSystem) ExcludedRanges() [][2]int       { return nil }
func (otherSystem) CanBind(addr string) bool       { return canBind(addr) }
