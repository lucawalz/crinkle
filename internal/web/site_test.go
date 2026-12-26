package web_test

import (
	"net/http"
	"strings"
	"testing"
)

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
		for _, rule := range []string{"default-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'"} {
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
