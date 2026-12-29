package web

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/klauspost/compress/gzhttp"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

const databaseRetryInterval = 500 * time.Millisecond

//go:embed migrations/*.sql
var migrations embed.FS

type Config struct {
	PublicURL         string
	Issuer            string
	ClientID          string
	ClientSecret      string
	TMDBURL           string
	TMDBToken         string
	OpenLibraryURL    string
	CoversURL         string
	PlacesURL         string
	PlacesKey         string
	InstagramURL      string
	ModelURL          string
	ModelKey          string
	ModelName         string
	ReelsURL          string
	SpeechModel       string
	AllowedEmails     []string
	OtterEmail        string
	ShortcutURL       string
	StreamingServices string
	IdleLimit         time.Duration
	TotalLimit        time.Duration
	Now               func() time.Time
	Random            func(n int) int
	Site              fs.FS
}

type server struct {
	config  Config
	allowed map[string]bool
	pool    *pgxpool.Pool
	google  googleProvider
	tmdb    tmdbClient
	library libraryClient
	places  placesClient
	covers  *coverStore
	ideas   *ideasClient
	arrived chan struct{}

	captions *captionClient
	videos   *videoClient

	decoding sync.Mutex
}

type App struct {
	http.Handler
	Refresh    func(context.Context) error
	ReadShares func(context.Context) error
	Arrived    <-chan struct{}
}

func New(ctx context.Context, pool *pgxpool.Pool, config Config) (*App, error) {
	if err := config.validate(); err != nil {
		return nil, err
	}
	services, err := parseStreamingServices(config.StreamingServices)
	if err != nil {
		return nil, err
	}
	if err := waitForDatabase(ctx, pool); err != nil {
		return nil, fmt.Errorf("reach the database: %w", err)
	}
	if err := migrate(ctx, pool); err != nil {
		return nil, fmt.Errorf("migrate the database: %w", err)
	}
	s := &server{config: config, allowed: allowlist(config.AllowedEmails), pool: pool, tmdb: tmdbClient{url: config.TMDBURL, token: config.TMDBToken, services: services}, library: libraryClient{url: config.OpenLibraryURL}, places: placesClient{url: config.PlacesURL, key: config.PlacesKey}, covers: newCoverStore(config.CoversURL), arrived: make(chan struct{}, 1)}
	if s.ideas, err = newIdeasClient(config.ModelURL, config.ModelKey, config.ModelName); err != nil {
		return nil, err
	}
	if s.videos, err = newVideoClient(config); err != nil {
		return nil, err
	}
	if config.InstagramURL != "" {
		s.captions = newCaptionClient(config.InstagramURL)
	}
	if err := s.endRemovedAccess(ctx); err != nil {
		return nil, fmt.Errorf("end the access of removed people: %w", err)
	}

	api := http.NewServeMux()
	api.HandleFunc("GET /api/me", s.me)
	api.HandleFunc("POST /api/sign-out", s.signOut)
	api.HandleFunc("POST /api/sign-out-others", s.signOutOthers)
	api.HandleFunc("POST /api/share-key", s.createShareKey)
	api.HandleFunc("GET /api/shares", s.listShares)
	api.HandleFunc("POST /api/shares/{id}/notes", s.fileShare)
	api.HandleFunc("POST /api/shares/{id}/text", s.addShareText)
	api.HandleFunc("POST /api/shares/{id}/screenshots", s.addShareScreenshot)
	api.HandleFunc("DELETE /api/shares/{id}", s.discardShare)
	api.HandleFunc("GET /api/screenshots/{id}", s.showScreenshot)
	api.HandleFunc("GET /api/titles", searchTitles(s.tmdb.search))
	api.HandleFunc("GET /api/books", searchTitles(s.searchBooks))
	api.HandleFunc("GET /api/covers/{id}", s.showCover)
	api.HandleFunc("GET /api/places", s.searchPlaces)
	api.HandleFunc("GET /api/places/{id}", s.locatePlace)
	api.HandleFunc("GET /api/notes", s.listNotes)
	api.HandleFunc("POST /api/notes", s.addNote)
	api.HandleFunc("PATCH /api/notes/{id}", s.editNote)
	api.HandleFunc("PUT /api/notes/{id}/state", s.settleNote)
	api.HandleFunc("POST /api/notes/{id}/unfold", s.unfoldNote)
	api.HandleFunc("PUT /api/notes/{id}/photos/{photo}", s.addPhoto)
	api.HandleFunc("GET /api/notes/{id}/photos/{photo}", s.showPhoto)
	api.HandleFunc("DELETE /api/notes/{id}/photos/{photo}", s.deletePhoto)
	api.HandleFunc("POST /api/jars/{jar}/draw", s.drawNote)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /auth/sign-in", s.signIn)
	mux.HandleFunc("GET "+callbackPath, s.callback)
	mux.HandleFunc("/auth/", http.NotFound)
	mux.HandleFunc("POST /api/shares", s.receiveShare)
	mux.Handle("/api/", s.requireSession(api))
	mux.HandleFunc("GET /healthz", func(http.ResponseWriter, *http.Request) {})
	mux.HandleFunc("/", s.site)
	return &App{gzhttp.GzipHandler(secure(http.NewCrossOriginProtection().Handler(mux))), s.refresh, s.readShares, s.arrived}, nil
}

func (s *server) refresh(ctx context.Context) error {
	return errors.Join(s.refreshTitles(ctx), s.refreshPlaces(ctx))
}

func (c Config) validate() error {
	if shortcut, err := url.Parse(c.ShortcutURL); c.ShortcutURL != "" && (err != nil || shortcut.Scheme != "https" || shortcut.Host == "") {
		return fmt.Errorf("the shortcut link must be an https address, not %q", c.ShortcutURL)
	}
	public, err := url.Parse(c.PublicURL)
	if err != nil || public.Host == "" || "https://"+public.Host != c.PublicURL {
		return fmt.Errorf("the public URL must be an https origin without a path, not %q", c.PublicURL)
	}
	if c.ClientID == "" || c.ClientSecret == "" {
		return errors.New("the Google client ID and secret must be set")
	}
	if c.IdleLimit <= 0 || c.TotalLimit <= 0 {
		return errors.New("the session limits must be positive")
	}
	return nil
}

func waitForDatabase(ctx context.Context, pool *pgxpool.Pool) error {
	var reason error
	for {
		err := pool.Ping(ctx)
		if err == nil {
			return nil
		}
		if ctx.Err() == nil || reason == nil {
			reason = err
		}
		select {
		case <-ctx.Done():
			return reason
		case <-time.After(databaseRetryInterval):
		}
	}
}

func migrate(ctx context.Context, pool *pgxpool.Pool) error {
	files, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	locker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		return err
	}
	db := stdlib.OpenDBFromPool(pool)
	defer func() { _ = db.Close() }()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files, goose.WithSessionLocker(locker))
	if err != nil {
		return err
	}
	_, err = provider.Up(ctx)
	return err
}

func (s *server) me(w http.ResponseWriter, r *http.Request) {
	var hasKey bool
	if err := s.pool.QueryRow(r.Context(), `SELECT EXISTS (SELECT FROM share_keys WHERE person_id = $1)`, currentSession(r).personID).Scan(&hasKey); err != nil {
		failRequest(w, r, "look for a share key", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": currentSession(r).personID, "name": currentSession(r).name, "otter": currentSession(r).otter, "shortcut": s.config.ShortcutURL, "hasKey": hasKey})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func failRequest(w http.ResponseWriter, r *http.Request, step string, err error) {
	slog.ErrorContext(r.Context(), "request failed", "step", step, "error", err)
	writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal"})
}
