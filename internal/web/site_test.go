package web_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/lucawalz/crinkle/internal/web"
)

func TestPublicURLMustBeAPlainHTTPSOrigin(t *testing.T) {
	pool := newDatabase(t)
	for address, valid := range map[string]bool{
		"https://crinkle.example":           true,
		"":                                  false,
		"http://crinkle.example":            false,
		"https://crinkle.example/":          false,
		"https://crinkle.example?a=b":       false,
		"https://crinkle.example#part":      false,
		"https://user:word@crinkle.example": false,
	} {
		_, err := web.New(t.Context(), pool, web.Config{
			PublicURL: address, ClientID: clientID, ClientSecret: clientSecret,
			IdleLimit: day, TotalLimit: day, Now: time.Now,
		})
		if (err == nil) != valid {
			t.Errorf("%q: got error %v, want valid %t", address, err, valid)
		}
	}
}

func TestShortcutLinkMustBeHTTPS(t *testing.T) {
	for _, address := range []string{"javascript:alert(1)", "http://shortcut.example/a", "https:///a", "shortcut"} {
		if _, err := web.New(t.Context(), nil, web.Config{PublicURL: "https://crinkle.example", ClientID: clientID, ClientSecret: clientSecret, ShortcutURL: address}); err == nil || !strings.Contains(err.Error(), "shortcut") {
			t.Errorf("%q gave %v", address, err)
		}
	}
}

func TestSiteAndHealthCheckNeedNoSession(t *testing.T) {
	phone := newWorld(t).phone()
	for path, want := range map[string]struct {
		status int
		body   string
		cache  string
	}{
		"/":               {http.StatusOK, shell, "no-cache"},
		"/jars/movies":    {http.StatusOK, shell, "no-cache"},
		"/assets/app.js":  {http.StatusOK, "app", "public, max-age=31536000, immutable"},
		"/assets/gone.js": {http.StatusNotFound, "", ""},
		"/assets/":        {http.StatusNotFound, "", ""},
		"/healthz":        {http.StatusOK, "", ""},
		"/auth/unknown":   {http.StatusNotFound, "", ""},
	} {
		response, body := phone.send(http.MethodGet, path)
		if response.StatusCode != want.status || want.body != "" && body != want.body {
			t.Errorf("%s: got %d %q", path, response.StatusCode, body)
		}
		if got := response.Header.Get("Cache-Control"); want.cache != "" && got != want.cache {
			t.Errorf("%s: got Cache-Control %q, want %q", path, got, want.cache)
		}
	}
}

func TestEveryAnswerCarriesTheSecurityHeaders(t *testing.T) {
	phone := newWorld(t).phone()
	for _, path := range []string{"/", "/api/me", "/healthz"} {
		response, _ := phone.send(http.MethodGet, path)
		policy := response.Header.Get("Content-Security-Policy")
		for _, rule := range []string{"default-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'", "img-src 'self' data: blob: https://image.tmdb.org;", "connect-src 'self' https://tiles.openfreemap.org;", "worker-src 'self'"} {
			if !strings.Contains(policy, rule) {
				t.Errorf("%s: %q misses %s", path, policy, rule)
			}
		}
		if got := response.Header.Get("X-Content-Type-Options"); got != "nosniff" {
			t.Errorf("%s: got X-Content-Type-Options %q", path, got)
		}
	}
}

func TestPersonalAnswersAreNeverCached(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	phone.signIn(alex)
	response, _ := phone.send(http.MethodGet, "/api/me")
	if got := response.Header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("got Cache-Control %q, want no-store", got)
	}
}

var largeAsset = strings.Repeat("large", 1000)

func TestLargeAnswersAreCompressed(t *testing.T) {
	phone := newWorld(t).phone()
	response, body := phone.send(http.MethodGet, "/assets/large.js")
	if !response.Uncompressed || body != largeAsset {
		t.Errorf("got compressed %t and %d bytes", response.Uncompressed, len(body))
	}
}
