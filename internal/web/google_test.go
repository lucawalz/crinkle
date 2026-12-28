package web_test

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/coreos/go-oidc/v3/oidc/oidctest"
)

const (
	clientID     = "test-client"
	clientSecret = "test-client-secret"
	shortcutURL  = "https://shortcut.example/crinkle"
	keyID        = "test-key"
	keyBits      = 2048
)

type account struct {
	subject    string
	email      string
	unverified bool
	name       string
}

type grant struct {
	account     account
	challenge   string
	nonce       string
	redirectURI string
}

type google struct {
	url string
	now func() time.Time
	key *rsa.PrivateKey

	mu          sync.Mutex
	account     account
	forgedNonce string
	grants      map[string]grant
	down        bool
}

func startGoogle(t *testing.T, now func() time.Time) *google {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, keyBits)
	if err != nil {
		t.Fatal(err)
	}
	g := &google{now: now, key: key, grants: map[string]grant{}}
	provider := &oidctest.Server{PublicKeys: []oidctest.PublicKey{{PublicKey: key.Public(), KeyID: keyID, Algorithm: oidc.RS256}}}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /auth", g.authorize)
	mux.HandleFunc("POST /token", g.token)
	mux.Handle("/", provider)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		g.mu.Lock()
		defer g.mu.Unlock()
		if g.down {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
			return
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	provider.SetIssuer(server.URL)
	g.url = server.URL
	return g
}

func (g *google) set(change func(*google)) {
	g.mu.Lock()
	defer g.mu.Unlock()
	change(g)
}

func (g *google) authorize(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	if query.Get("client_id") != clientID || query.Get("code_challenge") == "" || query.Get("code_challenge_method") != "S256" {
		http.Error(w, "invalid_request", http.StatusBadRequest)
		return
	}
	code := rand.Text()
	g.grants[code] = grant{g.account, query.Get("code_challenge"), query.Get("nonce"), query.Get("redirect_uri")}
	back := url.Values{"code": {code}, "state": {query.Get("state")}}
	http.Redirect(w, r, query.Get("redirect_uri")+"?"+back.Encode(), http.StatusFound)
}

func (g *google) token(w http.ResponseWriter, r *http.Request) {
	id, secret, basic := r.BasicAuth()
	if !basic {
		id, secret = r.FormValue("client_id"), r.FormValue("client_secret")
	}
	granted, known := g.grants[r.FormValue("code")]
	delete(g.grants, r.FormValue("code"))
	digest := sha256.Sum256([]byte(r.FormValue("code_verifier")))
	if !known || id != clientID || secret != clientSecret || granted.redirectURI != r.FormValue("redirect_uri") ||
		granted.challenge != base64.RawURLEncoding.EncodeToString(digest[:]) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
		return
	}
	nonce := granted.nonce
	if g.forgedNonce != "" {
		nonce = g.forgedNonce
	}
	claims, _ := json.Marshal(map[string]any{
		"iss": g.url, "aud": clientID, "sub": granted.account.subject, "nonce": nonce,
		"iat": g.now().Unix(), "exp": g.now().Add(time.Hour).Unix(),
		"email": granted.account.email, "email_verified": !granted.account.unverified, "name": granted.account.name,
	})
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"access_token": rand.Text(), "token_type": "Bearer",
		"id_token": oidctest.SignIDToken(g.key, keyID, oidc.RS256, string(claims)),
	})
}
