package api

import (
	"net/http"

	"zero2dev/internal/apperr"
)

// getHosts answers GET /api/hosts: whether Zero2Dev keeps domains in the Windows hosts file, what is
// there and what should be (docs/API.md, "Amendment: 0.0.7").
func (s *Server) getHosts(w http.ResponseWriter, r *http.Request) error {
	if s.Hosts == nil {
		return apperr.New(http.StatusNotImplemented, "not_supported", "the hosts file is not managed by this build")
	}
	writeJSON(w, 200, s.Hosts.Status())
	return nil
}

// enableHosts turns it on: one Windows administrator prompt (skipped when the access is already there),
// then the block is written. 409 with the reason when the prompt was refused.
func (s *Server) enableHosts(w http.ResponseWriter, r *http.Request) error {
	if s.Hosts == nil {
		return apperr.New(http.StatusNotImplemented, "not_supported", "the hosts file is not managed by this build")
	}
	st, err := s.Hosts.Enable()
	if err != nil {
		return err
	}
	writeJSON(w, 200, st)
	return nil
}

// disableHosts is the undo: the lines leave the file, the setting goes off, the access is taken back.
func (s *Server) disableHosts(w http.ResponseWriter, r *http.Request) error {
	if s.Hosts == nil {
		return apperr.New(http.StatusNotImplemented, "not_supported", "the hosts file is not managed by this build")
	}
	st, err := s.Hosts.Disable()
	if err != nil {
		return err
	}
	writeJSON(w, 200, st)
	return nil
}
