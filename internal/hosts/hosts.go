// Package hosts keeps the Windows hosts file in step with the sites: a `.test` (or other non-`.localhost`)
// domain only opens in a browser when the hosts file maps it to 127.0.0.1, and a hosts file has no wildcards.
// Zero2Dev owns ONE block of that file, between two marker lines, and never touches anything outside it.
// Writing the file needs administrator rights once (the file's access list gets one entry for the user, see
// Manager.Enable), and the Undo takes the lines and that entry away again.
package hosts

import (
	"bytes"
	"errors"
	"regexp"
	"sort"
	"strings"

	"zero2dev/internal/model"
)

// The two lines that fence Zero2Dev's block. Everything between them is rewritten on every sync.
const (
	StartMarker = "# >>> Zero2Dev (managed block, do not edit between the markers) >>>"
	EndMarker   = "# <<< Zero2Dev <<<"
)

// ErrDamaged is returned when the file has a start marker without an end marker: the block cannot be told
// from the lines of the user after it, so nothing is changed.
var ErrDamaged = errors.New("the hosts file has a Zero2Dev start line without its end line; fix or delete the start line by hand")

// A host name as sites accept it (lower case labels, at least two of them). Anything else is not written.
var hostRE = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$`)

// Domains are the domains that need a hosts entry: those of the enabled sites that do not end in
// `.localhost` (browsers resolve those by themselves), sorted and without duplicates.
func Domains(sites []model.Site) []string {
	seen := map[string]bool{}
	var out []string
	for _, s := range sites {
		d := strings.ToLower(strings.TrimSpace(s.Domain))
		if !s.Enabled || d == "" || d == "localhost" || strings.HasSuffix(d, ".localhost") || !hostRE.MatchString(d) || seen[d] {
			continue
		}
		seen[d] = true
		out = append(out, d)
	}
	sort.Strings(out)
	return out
}

// eolOf is the line ending the file uses (CRLF when it has none yet: Windows' own).
func eolOf(b []byte) string {
	if bytes.Contains(b, []byte("\r\n")) {
		return "\r\n"
	}
	if bytes.Contains(b, []byte("\n")) {
		return "\n"
	}
	return "\r\n"
}

// Strip removes every Zero2Dev block. The rest of the file is returned byte for byte (a BOM, the line
// endings and the lines of the user stay as they are).
func Strip(content []byte) ([]byte, error) {
	var out bytes.Buffer
	in := false
	for _, line := range bytes.SplitAfter(content, []byte("\n")) {
		text := strings.TrimSpace(string(line))
		switch {
		case !in && text == StartMarker:
			in = true
		case in && text == EndMarker:
			in = false
		case in:
			// a line of the block
		default:
			out.Write(line)
		}
	}
	if in {
		return content, ErrDamaged
	}
	return out.Bytes(), nil
}

// Render is content with the block for domains (after the user's lines, nothing changed above it). No
// domains means no block. Calling it twice gives the same bytes.
func Render(content []byte, domains []string) ([]byte, error) {
	base, err := Strip(content)
	if err != nil {
		return content, err
	}
	var want []string
	seen := map[string]bool{}
	for _, d := range domains {
		d = strings.ToLower(strings.TrimSpace(d))
		if hostRE.MatchString(d) && !seen[d] {
			seen[d] = true
			want = append(want, d)
		}
	}
	if len(want) == 0 {
		return base, nil
	}
	sort.Strings(want)
	eol := eolOf(content)
	var b bytes.Buffer
	b.Write(base)
	if len(base) > 0 && !bytes.HasSuffix(base, []byte("\n")) {
		b.WriteString(eol)
	}
	b.WriteString(StartMarker + eol)
	for _, d := range want {
		b.WriteString("127.0.0.1 " + d + eol)
	}
	b.WriteString(EndMarker + eol)
	return b.Bytes(), nil
}

// Own are those of the domains that a line of the user, outside the block, already points at this PC
// (`127.0.0.1 shop.test www.shop.test`): they open in a browser without a line of Zero2Dev.
func Own(content []byte, domains []string) []string {
	base, err := Strip(content)
	if err != nil {
		base = content // damaged: Windows still reads every line of it
	}
	mine := map[string]bool{}
	for _, line := range strings.Split(string(base), "\n") {
		line, _, _ = strings.Cut(line, "#")
		if f := strings.Fields(line); len(f) > 1 && f[0] == "127.0.0.1" {
			for _, name := range f[1:] {
				mine[strings.ToLower(name)] = true
			}
		}
	}
	out := []string{}
	for _, d := range domains {
		if mine[d] {
			out = append(out, d)
		}
	}
	return out
}

// Entries are the domains in the Zero2Dev block of content (none when there is no block or it is damaged).
func Entries(content []byte) []string {
	var out []string
	in := false
	for _, line := range bytes.Split(content, []byte("\n")) {
		text := strings.TrimSpace(string(line))
		switch {
		case !in && text == StartMarker:
			in = true
		case in && text == EndMarker:
			return out
		case in:
			if f := strings.Fields(text); len(f) >= 2 && !strings.HasPrefix(text, "#") {
				out = append(out, f[1])
			}
		}
	}
	return nil
}
