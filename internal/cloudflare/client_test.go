package cloudflare

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const secret = "secret-api-token-0123456789"

func serve(t *testing.T, h http.HandlerFunc) *Client {
	t.Helper()
	s := httptest.NewServer(h)
	t.Cleanup(s.Close)
	c := New(secret)
	c.BaseURL = s.URL
	return c
}

func TestEveryPageIsRead(t *testing.T) {
	c := serve(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+secret || r.URL.Path != "/zones" || r.URL.Query().Get("per_page") != "50" {
			t.Errorf("%s %s", r.URL, r.Header.Get("Authorization"))
		}
		p := r.URL.Query().Get("page")
		fmt.Fprintf(w, `{"success":true,"result":[{"id":"z%s","name":"d%s.com","account":{"id":"a"}}],"result_info":{"page":%s,"total_pages":3}}`, p, p, p)
	})
	z, err := c.Zones(context.Background())
	if err != nil || len(z) != 3 || z[2].Name != "d3.com" || z[0].Account.ID != "a" {
		t.Fatalf("%v %v", z, err)
	}
}

func TestOnlyTheRecordsOfThatNameAreAnswered(t *testing.T) {
	c := serve(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("name.exact") != "a.example.com" {
			t.Error(r.URL.RawQuery)
		}
		// as if the filter were ignored
		fmt.Fprint(w, `{"success":true,"result":[{"id":"1","type":"A","name":"A.example.com."},{"id":"2","type":"A","name":"www.example.com"},{"id":"3","type":"A","name":"xa.example.com"}]}`)
	})
	got, err := c.DNSRecords(context.Background(), "z", "a.example.com")
	if err != nil || len(got) != 1 || got[0].ID != "1" {
		t.Fatalf("%v %v", got, err)
	}
}

func TestErrorsSayWhatHappenedWithoutTheToken(t *testing.T) {
	status, body := 403, `{"success":false,"errors":[{"code":10000,"message":"Authentication error for `+secret+`"}]}`
	c := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		fmt.Fprint(w, body)
	})
	check := func(auth, notFound bool, contains string) {
		t.Helper()
		_, err := c.Zones(context.Background())
		var e *Error
		if !errors.As(err, &e) || !strings.Contains(err.Error(), contains) || strings.Contains(err.Error(), secret) {
			t.Fatalf("%v", err)
		}
		if IsAuth(err) != auth || IsNotFound(err) != notFound {
			t.Fatalf("auth %v, not found %v: %+v", IsAuth(err), IsNotFound(err), e)
		}
	}
	check(true, false, "Authentication error for <token>")
	status, body = 400, `{"success":false,"errors":[{"code":6003,"message":"Invalid request headers"}]}`
	check(true, false, "Invalid request headers")
	status, body = 400, `{"success":false,"errors":[{"code":81053,"message":"Record already exists."}]}`
	check(false, false, "Record already exists.")
	status, body = 404, `{"success":false,"errors":[]}`
	check(false, true, "404")
	status, body = 502, `<html>bad gateway</html>`
	check(false, false, "Cloudflare answered 502")
	status, body = 200, `{"success":false,"errors":[{"code":1,"message":"no"}]}`
	check(false, false, "no")

	c.BaseURL = "http://127.0.0.1:1"
	check(false, false, "could not reach Cloudflare")
}

func TestARequestDoesNotWaitForever(t *testing.T) {
	stop := make(chan struct{})
	c := serve(t, func(w http.ResponseWriter, r *http.Request) { <-stop })
	t.Cleanup(func() { close(stop) }) // before the server closes, which waits for the handler
	c.Timeout = 50 * time.Millisecond
	if _, err := c.Zones(context.Background()); err == nil || !strings.Contains(err.Error(), "did not answer in time") {
		t.Fatal(err)
	}
}
