// Package cloudflare is the small part of Cloudflare's API (https://api.cloudflare.com/client/v4) that Zero2Dev
// needs to set up addresses on the user's domain: zones, Cloudflare Tunnels and DNS records. The API token goes
// in the Authorization header only, and is taken out of every error message.
package cloudflare

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// DefaultBaseURL is Cloudflare's API.
const DefaultBaseURL = "https://api.cloudflare.com/client/v4"

const (
	timeout  = 20 * time.Second // of one request, when Client.Timeout is 0
	maxBody  = 4 << 20
	maxPages = 100
)

// Client calls the API with one token.
type Client struct {
	BaseURL string        // DefaultBaseURL when ""
	HTTP    *http.Client  // http.DefaultClient when nil
	Timeout time.Duration // of one request
	token   string
}

// New makes a client for a token.
func New(token string) *Client { return &Client{token: token} }

// Error is a request Cloudflare refused, or one that did not reach it (Status 0).
type Error struct {
	Status  int // HTTP status
	Code    int // Cloudflare's first error code
	Message string
}

func (e *Error) Error() string { return e.Message }

// IsAuth says that the token was not accepted: wrong, expired, or without the permission for the request.
func IsAuth(err error) bool {
	var e *Error
	if !errors.As(err, &e) {
		return false
	}
	switch e.Status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return true
	case http.StatusBadRequest: // a token Cloudflare cannot even read
		return e.Code == 6003 || e.Code == 6111
	}
	return false
}

// IsNotFound says that what was asked for is not there.
func IsNotFound(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.Status == http.StatusNotFound
}

// Zone is a domain of the user.
type Zone struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Status  string `json:"status"`
	Account struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"account"`
}

// Tunnel is a Cloudflare Tunnel.
type Tunnel struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	DeletedAt string `json:"deleted_at"` // "" while it exists
}

// Ingress is one rule of a tunnel's configuration; the last one has no hostname.
type Ingress struct {
	Hostname      string    `json:"hostname,omitempty"`
	Service       string    `json:"service"`
	OriginRequest *struct{} `json:"originRequest,omitempty"`
}

// Record is a DNS record.
type Record struct {
	ID      string `json:"id,omitempty"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Content string `json:"content"`
	Proxied bool   `json:"proxied"`
	Comment string `json:"comment,omitempty"`
}

type pageInfo struct {
	Page       int `json:"page"`
	TotalPages int `json:"total_pages"`
}

func esc(s string) string { return url.PathEscape(s) }

// do sends one request and reads result into out (nil: ignored).
func (c *Client) do(ctx context.Context, method, path string, body, out any) (pageInfo, error) {
	var info pageInfo
	limit := c.Timeout
	if limit == 0 {
		limit = timeout
	}
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return info, err
		}
		rd = bytes.NewReader(b)
	}
	base := c.BaseURL
	if base == "" {
		base = DefaultBaseURL
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimSuffix(base, "/")+path, rd)
	if err != nil {
		return info, c.fail(0, 0, "could not ask Cloudflare: "+err.Error())
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	hc := c.HTTP
	if hc == nil {
		hc = http.DefaultClient
	}
	resp, err := hc.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return info, c.fail(0, 0, "Cloudflare did not answer in time")
		}
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err // without the address that was asked
		}
		return info, c.fail(0, 0, "could not reach Cloudflare: "+err.Error())
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return info, c.fail(0, 0, "Cloudflare's answer could not be read: "+err.Error())
	}
	var env struct {
		Success bool `json:"success"`
		Errors  []struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"errors"`
		Result     json.RawMessage `json:"result"`
		ResultInfo pageInfo        `json:"result_info"`
	}
	ok := resp.StatusCode >= 200 && resp.StatusCode < 300
	if err := json.Unmarshal(raw, &env); err != nil {
		if ok {
			return info, c.fail(resp.StatusCode, 0, "Cloudflare's answer was not understood")
		}
		return info, c.fail(resp.StatusCode, 0, "Cloudflare answered "+resp.Status)
	}
	if !ok || !env.Success {
		code, msg := 0, "Cloudflare answered "+resp.Status
		if len(env.Errors) > 0 {
			code, msg = env.Errors[0].Code, env.Errors[0].Message
		}
		return info, c.fail(resp.StatusCode, code, msg)
	}
	if out != nil {
		if err := json.Unmarshal(env.Result, out); err != nil {
			return info, c.fail(resp.StatusCode, 0, "Cloudflare's answer was not understood")
		}
	}
	return env.ResultInfo, nil
}

// fail makes an Error; whatever the message came from, the token is not in it.
func (c *Client) fail(status, code int, msg string) *Error {
	if c.token != "" {
		msg = strings.ReplaceAll(msg, c.token, "<token>")
	}
	if r := []rune(msg); len(r) > 300 {
		msg = string(r[:300]) + "..."
	}
	return &Error{Status: status, Code: code, Message: msg}
}

// list reads every page of a list.
func list[T any](ctx context.Context, c *Client, path string) ([]T, error) {
	var all []T
	sep := "?"
	if strings.Contains(path, "?") {
		sep = "&"
	}
	for page := 1; page <= maxPages; page++ {
		var got []T
		info, err := c.do(ctx, http.MethodGet, path+sep+"page="+strconv.Itoa(page), nil, &got)
		if err != nil {
			return nil, err
		}
		all = append(all, got...)
		if page >= info.TotalPages || len(got) == 0 {
			return all, nil
		}
	}
	return nil, c.fail(0, 0, "Cloudflare's list is too long")
}

// Zones are the domains the token can see.
func (c *Client) Zones(ctx context.Context) ([]Zone, error) {
	return list[Zone](ctx, c, "/zones?per_page=50")
}

// CheckTunnelAccess asks for one tunnel of the account: it fails when the token may not manage tunnels there.
func (c *Client) CheckTunnelAccess(ctx context.Context, account string) error {
	_, err := c.do(ctx, http.MethodGet, "/accounts/"+esc(account)+"/cfd_tunnel?is_deleted=false&per_page=1", nil, nil)
	return err
}

// CreateTunnel makes a tunnel whose routes are kept by Cloudflare and returns its id.
func (c *Client) CreateTunnel(ctx context.Context, account, name string) (string, error) {
	var t Tunnel
	_, err := c.do(ctx, http.MethodPost, "/accounts/"+esc(account)+"/cfd_tunnel",
		map[string]string{"name": name, "config_src": "cloudflare"}, &t)
	if err == nil && t.ID == "" {
		err = c.fail(0, 0, "Cloudflare made no tunnel")
	}
	return t.ID, err
}

func tunnelPath(account, id string) string {
	return "/accounts/" + esc(account) + "/cfd_tunnel/" + esc(id)
}

// Tunnel reads a tunnel; a deleted one still answers, with DeletedAt.
func (c *Client) Tunnel(ctx context.Context, account, id string) (Tunnel, error) {
	var t Tunnel
	_, err := c.do(ctx, http.MethodGet, tunnelPath(account, id), nil, &t)
	return t, err
}

// TunnelToken is the token cloudflared runs the tunnel with.
func (c *Client) TunnelToken(ctx context.Context, account, id string) (string, error) {
	var tok string
	_, err := c.do(ctx, http.MethodGet, tunnelPath(account, id)+"/token", nil, &tok)
	if err == nil && tok == "" {
		err = c.fail(0, 0, "Cloudflare gave no tunnel token")
	}
	return tok, err
}

// PutIngress replaces the tunnel's routes.
func (c *Client) PutIngress(ctx context.Context, account, id string, rules []Ingress) error {
	body := map[string]any{"config": map[string]any{"ingress": rules}}
	_, err := c.do(ctx, http.MethodPut, tunnelPath(account, id)+"/configurations", body, nil)
	return err
}

// DeleteTunnel ends the tunnel's connections and deletes it.
func (c *Client) DeleteTunnel(ctx context.Context, account, id string) error {
	if _, err := c.do(ctx, http.MethodDelete, tunnelPath(account, id)+"/connections", nil, nil); err != nil {
		return err
	}
	_, err := c.do(ctx, http.MethodDelete, tunnelPath(account, id), nil, nil)
	return err
}

func sameName(a, b string) bool {
	return strings.EqualFold(strings.TrimSuffix(a, "."), strings.TrimSuffix(b, "."))
}

// DNSRecords are the records of exactly that name. The names are compared here too: a filter that Cloudflare
// ignores must not make another name's record look like this one.
func (c *Client) DNSRecords(ctx context.Context, zone, name string) ([]Record, error) {
	all, err := list[Record](ctx, c, "/zones/"+esc(zone)+"/dns_records?per_page=100&name.exact="+url.QueryEscape(name))
	if err != nil {
		return nil, err
	}
	out := all[:0]
	for _, r := range all {
		if sameName(r.Name, name) {
			out = append(out, r)
		}
	}
	return out, nil
}

// CreateRecord adds a DNS record.
func (c *Client) CreateRecord(ctx context.Context, zone string, r Record) (Record, error) {
	var made Record
	_, err := c.do(ctx, http.MethodPost, "/zones/"+esc(zone)+"/dns_records", r, &made)
	if err == nil && made.ID == "" {
		err = c.fail(0, 0, fmt.Sprintf("Cloudflare made no record for %s", r.Name))
	}
	return made, err
}

// DeleteRecord removes a DNS record.
func (c *Client) DeleteRecord(ctx context.Context, zone, id string) error {
	_, err := c.do(ctx, http.MethodDelete, "/zones/"+esc(zone)+"/dns_records/"+esc(id), nil, nil)
	return err
}
