package web_test

import (
	"context"
	cryptorand "crypto/rand"
	"encoding/json"
	"io"
	"math/rand/v2"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lucawalz/crinkle/internal/web"
)

const (
	day   = 24 * time.Hour
	shell = "<!doctype html><title>shell</title>"
)

var (
	alex  = account{subject: "alex-google-id", email: "alex@example.com", name: "Alex"}
	robin = account{subject: "robin-google-id", email: "robin@example.com", name: "Robin"}
)

type world struct {
	t      *testing.T
	pool   *pgxpool.Pool
	google *google
	tmdb   *tmdb
	books  *library
	places *places

	outside               *outside
	modelOff, captionsOff bool
	reelsURL              string

	app    *web.App
	offset atomic.Int64
	server *httptest.Server
	total  time.Duration
	random func(int) int
}

func (w *world) now() time.Time { return time.Now().Add(time.Duration(w.offset.Load())) }

func (w *world) wait(d time.Duration) { w.offset.Add(int64(d)) }

func newWorld(t *testing.T, allowed ...string) *world {
	t.Helper()
	w := &world{t: t, pool: newDatabase(t), total: 180 * day, random: rand.IntN}
	w.google = startGoogle(t, w.now)
	w.google.set(func(g *google) { g.account = alex })
	w.tmdb = startTMDB(t)
	w.books = startLibrary(t)
	w.places = startPlaces(t)
	w.outside = startOutside(t)
	w.start(allowed...)
	return w
}

func (w *world) start(allowed ...string) {
	w.t.Helper()
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) { w.app.ServeHTTP(rw, r) }))
	server.StartTLS()
	w.t.Cleanup(server.Close)
	modelURL, instagramURL := w.outside.url, w.outside.url
	if w.modelOff {
		modelURL = ""
	}
	if w.captionsOff {
		instagramURL = ""
	}
	app, err := web.New(w.t.Context(), w.pool, web.Config{
		PublicURL:         server.URL,
		Issuer:            w.google.url,
		ClientID:          clientID,
		ClientSecret:      clientSecret,
		TMDBURL:           w.tmdb.url,
		TMDBToken:         tmdbToken,
		OpenLibraryURL:    w.books.url,
		CoversURL:         w.books.url,
		PlacesURL:         w.places.url,
		PlacesKey:         placesKey,
		InstagramURL:      instagramURL,
		ModelURL:          modelURL,
		ModelKey:          modelKey,
		ModelName:         modelName,
		ReelsURL:          w.reelsURL,
		SpeechModel:       speechModel,
		AllowedEmails:     allowed,
		OtterEmail:        " " + strings.ToUpper(robin.email),
		ShortcutURL:       shortcutURL,
		StreamingServices: "Netflix=8,1796; Prime Video = 9 , 2100",
		IdleLimit:         90 * day,
		TotalLimit:        w.total,
		Now:               w.now,
		Random:            func(n int) int { return w.random(n) },
		Site: fstest.MapFS{
			"index.html":      {Data: []byte(shell)},
			"assets/app.js":   {Data: []byte("app")},
			"assets/large.js": {Data: []byte(largeAsset)},
		},
	})
	if err != nil {
		w.t.Fatal(err)
	}
	w.app, w.server = app, server
}

func (w *world) refresh() {
	w.t.Helper()
	if err := w.app.Refresh(w.t.Context()); err != nil {
		w.t.Log(err)
	}
}

func newDatabase(t *testing.T) *pgxpool.Pool {
	t.Helper()
	address := os.Getenv("TEST_DATABASE_URL")
	if address == "" {
		t.Fatal("TEST_DATABASE_URL must point at a Postgres server; run the tests with `just test`")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, address)
	if err != nil {
		t.Fatal(err)
	}
	name := "test_" + strings.ToLower(cryptorand.Text())
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	config, err := pgxpool.ParseConfig(address)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.Database = name
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = admin.Exec(ctx, "DROP DATABASE "+name)
		_ = admin.Close(ctx)
	})
	return pool
}

type phone struct {
	t      *testing.T
	world  *world
	client *http.Client
}

func (w *world) phone() *phone {
	jar, _ := cookiejar.New(nil)
	return &phone{w.t, w, &http.Client{Jar: jar, Transport: w.server.Client().Transport}}
}

func (p *phone) send(method, path string, headers ...string) (*http.Response, string) {
	p.t.Helper()
	return p.sendBody(method, path, "", headers...)
}

func (p *phone) sendBody(method, path, content string, headers ...string) (*http.Response, string) {
	p.t.Helper()
	request, err := http.NewRequestWithContext(p.t.Context(), method, p.world.server.URL+path, strings.NewReader(content))
	if err != nil {
		p.t.Fatal(err)
	}
	for i := 0; i < len(headers); i += 2 {
		request.Header.Set(headers[i], headers[i+1])
	}
	response, err := p.client.Do(request)
	if err != nil {
		p.t.Fatal(err)
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		p.t.Fatal(err)
	}
	return response, string(body)
}

func (p *phone) signIn(as account) string {
	p.t.Helper()
	p.world.google.set(func(g *google) { g.account = as })
	response, _ := p.send(http.MethodGet, "/auth/sign-in")
	return response.Request.URL.RequestURI()
}

func (p *phone) wantSignedIn(name string) {
	p.t.Helper()
	response, body := p.send(http.MethodGet, "/api/me")
	var me struct{ Name string }
	if err := json.Unmarshal([]byte(body), &me); response.StatusCode != http.StatusOK || err != nil || me.Name != name {
		p.t.Fatalf("got %d %q, want signed in as %s", response.StatusCode, body, name)
	}
}

func (p *phone) wantSignedOut() {
	p.t.Helper()
	response, body := p.send(http.MethodGet, "/api/me")
	if response.StatusCode != http.StatusUnauthorized {
		p.t.Fatalf("got %d %q, want 401", response.StatusCode, body)
	}
}
