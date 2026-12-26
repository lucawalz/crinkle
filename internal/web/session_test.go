package web_test

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestSessionEndsAfterNinetyDaysWithoutUse(t *testing.T) {
	w := newWorld(t, alex.email)
	phone := w.phone()
	phone.signIn(alex)
	w.wait(89 * day)
	phone.wantSignedIn("Alex")
	w.wait(89 * day)
	phone.wantSignedIn("Alex")

	idle := w.phone()
	idle.signIn(alex)
	w.wait(90*day + time.Minute)
	idle.wantSignedOut()
}

func TestSessionEndsAfterOneHundredEightyDaysInTotal(t *testing.T) {
	w := newWorld(t, alex.email)
	phone := w.phone()
	phone.signIn(alex)
	for range 2 {
		w.wait(80 * day)
		phone.wantSignedIn("Alex")
	}
	w.wait(20*day + time.Minute)
	phone.wantSignedOut()
}

func TestCookieLivesAsLongAsTheSession(t *testing.T) {
	w := newWorld(t, alex.email)
	phone := w.phone()
	phone.signIn(alex)
	for _, step := range []struct {
		wait time.Duration
		want time.Duration
	}{{0, 90 * day}, {80 * day, 90 * day}, {80 * day, 20 * day}} {
		w.wait(step.wait)
		response, _ := phone.send(http.MethodGet, "/api/me")
		cookie := sessionCookie(t, response)
		if off := step.want - time.Duration(cookie.MaxAge)*time.Second; off < 0 || off > time.Minute {
			t.Errorf("cookie lives %d s, want about %s", cookie.MaxAge, step.want)
		}
	}
}

func sessionCookie(t *testing.T, response *http.Response) *http.Cookie {
	t.Helper()
	for _, cookie := range response.Cookies() {
		if strings.Contains(cookie.Name, "session") {
			return cookie
		}
	}
	t.Fatal("no session cookie in the response")
	return nil
}

func TestCookieIsBoundToTheHostAndHiddenFromScripts(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	phone.signIn(alex)
	response, _ := phone.send(http.MethodGet, "/api/me")
	cookie := sessionCookie(t, response)
	if !strings.HasPrefix(cookie.Name, "__Host-") || cookie.Domain != "" || cookie.Path != "/" ||
		!cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode {
		t.Errorf("unsafe cookie %s", cookie.Raw)
	}
}

func TestRemovalFromTheAllowlistEndsAccess(t *testing.T) {
	w := newWorld(t, alex.email, robin.email)
	removed, kept := w.phone(), w.phone()
	removed.signIn(alex)
	kept.signIn(robin)

	w.start(robin.email)
	removed.wantSignedOut()
	kept.wantSignedIn("Robin")

	w.start(alex.email, robin.email)
	removed.wantSignedOut()
}

func TestRemovalEndsSessionsOfAPhoneThatWasOffline(t *testing.T) {
	w := newWorld(t, alex.email)
	offline := w.phone()
	offline.signIn(alex)
	w.start(robin.email)
	w.start(alex.email)
	offline.wantSignedOut()
}

func TestTotalLimitMayBeShorterThanTheIdleLimit(t *testing.T) {
	w := newWorld(t, alex.email)
	w.total = 30 * day
	w.start(alex.email)
	phone := w.phone()
	phone.signIn(alex)
	w.wait(29 * day)
	phone.wantSignedIn("Alex")
	w.wait(day + time.Minute)
	phone.wantSignedOut()
}

func TestSignOutEndsOnlyThisDevice(t *testing.T) {
	w := newWorld(t, alex.email)
	first, second := w.phone(), w.phone()
	first.signIn(alex)
	second.signIn(alex)
	stolen := *first.client
	response, _ := first.send(http.MethodGet, "/api/me")
	token := sessionCookie(t, response).Raw

	first.send(http.MethodPost, "/api/sign-out")
	first.wantSignedOut()
	second.wantSignedIn("Alex")

	stolen.Jar = nil
	copied := &phone{t, w, &stolen}
	response, _ = copied.send(http.MethodGet, "/api/me", "Cookie", strings.SplitN(token, ";", 2)[0])
	if response.StatusCode != http.StatusUnauthorized {
		t.Errorf("a copied cookie still works after signing out: %d", response.StatusCode)
	}
}

func TestSignOutMyOtherDevices(t *testing.T) {
	w := newWorld(t, alex.email, robin.email)
	mine, lost, partner := w.phone(), w.phone(), w.phone()
	mine.signIn(alex)
	lost.signIn(alex)
	partner.signIn(robin)

	mine.send(http.MethodPost, "/api/sign-out-others")
	mine.wantSignedIn("Alex")
	lost.wantSignedOut()
	partner.wantSignedIn("Robin")
}

func TestChangesFromOtherOriginsAreRefused(t *testing.T) {
	w := newWorld(t, alex.email)
	phone := w.phone()
	phone.signIn(alex)
	for name, headers := range map[string][]string{
		"another site":     {"Sec-Fetch-Site", "cross-site"},
		"sibling host":     {"Sec-Fetch-Site", "same-site"},
		"only the origin":  {"Origin", "https://evil.example"},
		"an opaque origin": {"Origin", "null"},
	} {
		if response, _ := phone.send(http.MethodPost, "/api/sign-out", headers...); response.StatusCode != http.StatusForbidden {
			t.Errorf("%s: got %d, want 403", name, response.StatusCode)
		}
	}
	phone.wantSignedIn("Alex")
	if response, _ := phone.send(http.MethodPost, "/api/sign-out", "Sec-Fetch-Site", "same-origin", "Origin", w.server.URL); response.StatusCode != http.StatusNoContent {
		t.Errorf("own origin: got %d, want 204", response.StatusCode)
	}
	phone.wantSignedOut()
}

func TestEveryAPIPathNeedsASession(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	for _, request := range [][2]string{{http.MethodGet, "/api/unknown"}, {http.MethodPost, "/api/sign-out"}, {http.MethodPost, "/api/sign-out-others"}} {
		if response, _ := phone.send(request[0], request[1]); response.StatusCode != http.StatusUnauthorized {
			t.Errorf("%s %s: got %d, want 401", request[0], request[1], response.StatusCode)
		}
	}
	phone.signIn(alex)
	if response, _ := phone.send(http.MethodGet, "/api/unknown"); response.StatusCode != http.StatusNotFound {
		t.Errorf("got %d, want 404", response.StatusCode)
	}
}
