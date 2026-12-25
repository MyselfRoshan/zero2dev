package hosts

import (
	"bytes"
	"errors"
	"strings"
	"testing"

	"zero2dev/internal/model"
)

func site(domain string, on bool) model.Site { return model.Site{Domain: domain, Enabled: on} }

func TestDomainsAreTheEnabledNonLocalhostOnes(t *testing.T) {
	got := Domains([]model.Site{
		site("shop.test", true), site("api.shop.test", true), site("demo.localhost", true), site("off.test", false),
		site("Shop.TEST", true), site("localhost", true), site("bad_name.test", true), site("a.b.example", true),
	})
	if strings.Join(got, ",") != "a.b.example,api.shop.test,shop.test" {
		t.Fatalf("%v", got)
	}
}

func TestRenderAppendsABlockAndKeepsEverythingElseByteForByte(t *testing.T) {
	orig := "\xef\xbb\xbf# Copyright (c) Microsoft\r\n127.0.0.1 localhost\r\n::1 localhost\r\n10.0.0.5 nas   # my nas\r\n"
	out, err := Render([]byte(orig), []string{"shop.test", "api.shop.test"})
	if err != nil {
		t.Fatal(err)
	}
	want := orig + StartMarker + "\r\n127.0.0.1 api.shop.test\r\n127.0.0.1 shop.test\r\n" + EndMarker + "\r\n"
	if string(out) != want {
		t.Fatalf("got %q\nwant %q", out, want)
	}
	// twice gives the same bytes; the entries are read back
	again, _ := Render(out, []string{"api.shop.test", "shop.test"})
	if !bytes.Equal(again, out) {
		t.Fatal("not idempotent")
	}
	if e := Entries(out); strings.Join(e, ",") != "api.shop.test,shop.test" {
		t.Fatalf("%v", e)
	}
	// no domains: the block goes and the file is what it was
	back, err := Render(out, nil)
	if err != nil || string(back) != orig {
		t.Fatalf("%q %v", back, err)
	}
}

func TestRenderShapes(t *testing.T) {
	for name, c := range map[string]struct{ in, eol string }{
		"empty file":        {"", "\r\n"},
		"no final newline":  {"127.0.0.1 localhost", "\r\n"},
		"unix line endings": {"127.0.0.1 localhost\n", "\n"},
	} {
		out, err := Render([]byte(c.in), []string{"x.test"})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		s := string(out)
		if !strings.HasPrefix(s, c.in) || !strings.Contains(s, StartMarker+c.eol+"127.0.0.1 x.test"+c.eol+EndMarker+c.eol) {
			t.Errorf("%s: %q", name, s)
		}
		if strings.Count(s, "\n") != strings.Count(s, c.eol) && c.eol == "\r\n" && strings.Contains(c.in, "\n") && !strings.Contains(c.in, "\r\n") {
			t.Errorf("%s: mixed line endings %q", name, s)
		}
	}
}

func TestOldBlockIsReplacedAndOtherBlocksOfTheUserStay(t *testing.T) {
	in := "127.0.0.1 localhost\n# >>> some other tool >>>\n1.2.3.4 x\n# <<< some other tool <<<\n" +
		StartMarker + "\n127.0.0.1 old.test\n" + EndMarker + "\n10.0.0.1 after\n"
	out, err := Render([]byte(in), []string{"new.test"})
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if strings.Contains(s, "old.test") || !strings.Contains(s, "127.0.0.1 new.test") || !strings.Contains(s, "# >>> some other tool >>>\n1.2.3.4 x") || !strings.Contains(s, "10.0.0.1 after") {
		t.Fatalf("%q", s)
	}
	if strings.Count(s, StartMarker) != 1 {
		t.Fatalf("one block: %q", s)
	}
}

func TestADamagedBlockChangesNothing(t *testing.T) {
	in := "127.0.0.1 localhost\n" + StartMarker + "\n127.0.0.1 a.test\n10.0.0.9 important-user-line\n"
	out, err := Render([]byte(in), []string{"b.test"})
	if !errors.Is(err, ErrDamaged) || string(out) != in {
		t.Fatalf("%q %v", out, err)
	}
	if _, err := Strip([]byte(in)); !errors.Is(err, ErrDamaged) {
		t.Fatal("Strip must refuse too")
	}
	if Entries([]byte(in)) != nil {
		t.Fatal("no entries from a damaged block")
	}
}

func TestOwnFindsTheLinesTheUserKeepsThemselves(t *testing.T) {
	in := "127.0.0.1 localhost\r\n127.0.0.1\tshop.test www.shop.test # from another tool\r\n127.0.0.1 Blog.TEST\r\n" +
		"10.0.0.5 nas.test\r\n# 127.0.0.1 off.test\r\n::1 six.test\r\n" +
		StartMarker + "\r\n127.0.0.1 ours.test\r\n" + EndMarker + "\r\n"
	want := []string{"blog.test", "nas.test", "off.test", "ours.test", "shop.test", "six.test", "www.shop.test"}
	if got := strings.Join(Own([]byte(in), want), ","); got != "blog.test,shop.test,www.shop.test" {
		t.Fatalf("only the user's active 127.0.0.1 lines: %s", got)
	}
	if got := Own(nil, want); got == nil || len(got) != 0 {
		t.Fatalf("an empty list, not null: %v", got)
	}
}

func TestOnlyWellFormedHostNamesAreWritten(t *testing.T) {
	out, _ := Render(nil, []string{"ok.test", "bad name.test", "x.test\n10.0.0.1 evil", "UPPER.test", "nodots"})
	s := string(out)
	for _, bad := range []string{"bad name", "evil", "nodots"} {
		if strings.Contains(s, bad) {
			t.Fatalf("%s written: %q", bad, s)
		}
	}
	if !strings.Contains(s, "127.0.0.1 ok.test") || !strings.Contains(s, "127.0.0.1 upper.test") {
		t.Fatalf("%q", s)
	}
}

// A public address is answered through Cloudflare: it must not be pointed at this PC.
func TestPublicHostnamesAreNotWritten(t *testing.T) {
	s := site("shop.test", true)
	s.PublicHostname = "shop.example.com"
	if got := Domains([]model.Site{s}); strings.Join(got, ",") != "shop.test" {
		t.Fatalf("%v", got)
	}
}
