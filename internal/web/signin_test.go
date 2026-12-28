package web_test

import (
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"testing"
)

const (
	refused = "/?sign-in=refused"
	failed  = "/?sign-in=failed"
)

func TestAllowlistedPersonSignsInAndSeesTheirName(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	phone.wantSignedOut()
	if landed := phone.signIn(alex); landed != "/" {
		t.Errorf("landed on %s, want /", landed)
	}
	phone.wantSignedIn("Alex")
}

func TestOnlyOnePersonGetsAnOtter(t *testing.T) {
	_, first, second := couple(t)
	for phone, want := range map[*phone]string{first: `"otter":false`, second: `"otter":true`} {
		if _, body := phone.send(http.MethodGet, "/api/me"); !strings.Contains(body, want) {
			t.Errorf("got %q, want %s", body, want)
		}
	}
}

func TestOnlySignedInPeopleGetTheShortcutLink(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	if _, body := phone.send(http.MethodGet, "/api/me"); strings.Contains(body, shortcutURL) {
		t.Errorf("got %q before signing in", body)
	}
	phone.signIn(alex)
	if _, body := phone.send(http.MethodGet, "/api/me"); !strings.Contains(body, shortcutURL) {
		t.Errorf("got %q, want the link", body)
	}
}

func TestAllowlistIgnoresCaseAndSpaces(t *testing.T) {
	phone := newWorld(t, " Alex@Example.COM ").phone()
	phone.signIn(alex)
	phone.wantSignedIn("Alex")
}

func TestRefusedAccounts(t *testing.T) {
	unverified := alex
	unverified.unverified = true
	noEmail := alex
	noEmail.email = ""
	for name, test := range map[string]struct {
		allowed []string
		account account
	}{
		"not on the allowlist":            {[]string{alex.email}, robin},
		"unverified address":              {[]string{alex.email}, unverified},
		"missing allowlist":               {nil, alex},
		"empty allowlist entry":           {[]string{""}, alex},
		"empty entry and no address":      {[]string{""}, noEmail},
		"allowlisted address as a prefix": {[]string{alex.email + ".evil.example"}, alex},
	} {
		t.Run(name, func(t *testing.T) {
			phone := newWorld(t, test.allowed...).phone()
			if landed := phone.signIn(test.account); landed != refused {
				t.Errorf("landed on %s, want %s", landed, refused)
			}
			phone.wantSignedOut()
		})
	}
}

func TestAddressStaysTiedToItsFirstGoogleAccount(t *testing.T) {
	w := newWorld(t, alex.email, robin.email)
	w.phone().signIn(alex)

	impostor := account{subject: "someone-else", email: alex.email, name: "Impostor"}
	phone := w.phone()
	if landed := phone.signIn(impostor); landed != refused {
		t.Errorf("different account with the same address landed on %s, want %s", landed, refused)
	}
	phone.wantSignedOut()

	moved := account{subject: alex.subject, email: robin.email, name: "Alex"}
	if landed := phone.signIn(moved); landed != refused {
		t.Errorf("same account with another address landed on %s, want %s", landed, refused)
	}
	phone.wantSignedOut()

	renamed := alex
	renamed.name = "Alexandra"
	phone.signIn(renamed)
	phone.wantSignedIn("Alexandra")
}

func (p *phone) startSignIn() url.Values {
	p.t.Helper()
	follow := p.client.CheckRedirect
	p.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	defer func() { p.client.CheckRedirect = follow }()
	response, _ := p.send(http.MethodGet, "/auth/sign-in")
	granted, err := p.client.Get(response.Header.Get("Location"))
	if err != nil {
		p.t.Fatal(err)
	}
	_ = granted.Body.Close()
	back, err := granted.Location()
	if err != nil {
		p.t.Fatal(err)
	}
	return back.Query()
}

func (p *phone) wantCallbackFails(query url.Values) {
	p.t.Helper()
	response, _ := p.send(http.MethodGet, "/auth/callback?"+query.Encode())
	if landed := response.Request.URL.RequestURI(); landed != failed {
		p.t.Errorf("landed on %s, want %s", landed, failed)
	}
	p.wantSignedOut()
}

func TestForgedOrBrokenSignInFails(t *testing.T) {
	w := newWorld(t, alex.email)

	t.Run("wrong state", func(t *testing.T) {
		phone := w.phone()
		back := phone.startSignIn()
		back.Set("state", "forged")
		phone.wantCallbackFails(back)
	})
	t.Run("another phone's callback", func(t *testing.T) {
		victim := w.phone()
		victim.startSignIn()
		victim.wantCallbackFails(w.phone().startSignIn())
	})
	t.Run("no sign-in started", func(t *testing.T) {
		w.phone().wantCallbackFails(w.phone().startSignIn())
	})
	t.Run("used twice", func(t *testing.T) {
		phone := w.phone()
		back := phone.startSignIn()
		phone.send(http.MethodGet, "/auth/callback?"+back.Encode())
		phone.wantSignedIn("Alex")
		phone.client.Jar, _ = cookiejar.New(nil)
		phone.wantCallbackFails(back)
	})
	t.Run("damaged cookie", func(t *testing.T) {
		phone := w.phone()
		response, _ := phone.send(http.MethodGet, "/auth/callback?state=&code=x", "Cookie", "__Host-sign-in=")
		if landed := response.Request.URL.RequestURI(); landed != failed {
			t.Errorf("landed on %s, want %s", landed, failed)
		}
	})
	t.Run("wrong nonce", func(t *testing.T) {
		w.google.set(func(g *google) { g.forgedNonce = "forged" })
		defer w.google.set(func(g *google) { g.forgedNonce = "" })
		phone := w.phone()
		phone.wantCallbackFails(phone.startSignIn())
	})
	t.Run("cancelled at google", func(t *testing.T) {
		phone := w.phone()
		back := phone.startSignIn()
		back.Del("code")
		back.Set("error", "access_denied")
		phone.wantCallbackFails(back)
	})
}

func TestSignInRecoversWhenGoogleComesBack(t *testing.T) {
	w := newWorld(t, alex.email)
	phone := w.phone()
	w.google.set(func(g *google) { g.down = true })
	if landed := phone.signIn(alex); landed != failed {
		t.Errorf("landed on %s, want %s", landed, failed)
	}
	w.google.set(func(g *google) { g.down = false })
	phone.signIn(alex)
	phone.wantSignedIn("Alex")
}

func TestSignedInPersonStaysSignedInWhileGoogleIsDown(t *testing.T) {
	w := newWorld(t, alex.email)
	phone := w.phone()
	phone.signIn(alex)
	w.google.set(func(g *google) { g.down = true })
	phone.wantSignedIn("Alex")
}

func TestSignInNeverShowsTheClientSecret(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	phone.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	response, body := phone.send(http.MethodGet, "/auth/sign-in")
	if location := response.Header.Get("Location"); strings.Contains(location+body, clientSecret) {
		t.Errorf("the client secret appears in %s", location)
	}
}

func TestEachPersonKeepsTheirOwnIdentifier(t *testing.T) {
	_, first, second := couple(t)
	identifier := func(p *phone) int {
		_, body := p.send(http.MethodGet, "/api/me")
		var me struct{ ID int }
		if err := json.Unmarshal([]byte(body), &me); err != nil || me.ID == 0 {
			t.Fatalf("got %q, want an identifier", body)
		}
		return me.ID
	}
	before := identifier(first)
	first.signIn(alex)
	if after := identifier(first); after != before || after == identifier(second) {
		t.Errorf("got %d, then %d, and %d for the other person", before, after, identifier(second))
	}
}
