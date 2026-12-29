package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lucawalz/crinkle/internal/web"
	"github.com/lucawalz/crinkle/internal/web/site"
)

const (
	googleIssuer             = "https://accounts.google.com"
	tmdbURL                  = "https://api.themoviedb.org/3"
	openLibraryURL           = "https://openlibrary.org"
	coversURL                = "https://covers.openlibrary.org"
	placesURL                = "https://places.googleapis.com"
	instagramURL             = "https://www.instagram.com"
	settingOn                = "on"
	readingInterval          = time.Minute
	listenAddress            = ":8080"
	day                      = 24 * time.Hour
	defaultIdleLimit         = 90 * day
	defaultTotalLimit        = 180 * day
	startTimeout             = time.Minute
	stopTimeout              = 10 * time.Second
	readTimeout              = 15 * time.Second
	writeTimeout             = 30 * time.Second
	idleTimeout              = 2 * time.Minute
	refreshInterval          = time.Hour
	defaultStreamingServices = "Netflix=8,175,1796;Prime Video=9,2100;Disney+=337;Paramount+=531,582,1853"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("crinkle stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		return errors.New("DATABASE_URL must be set")
	}
	idleLimit, err := durationSetting("SESSION_IDLE_LIMIT", defaultIdleLimit)
	if err != nil {
		return err
	}
	totalLimit, err := durationSetting("SESSION_TOTAL_LIMIT", defaultTotalLimit)
	if err != nil {
		return err
	}
	files, err := site.Files()
	if err != nil {
		return err
	}
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	startCtx, cancel := context.WithTimeout(ctx, startTimeout)
	defer cancel()
	tmdbToken := os.Getenv("TMDB_TOKEN")
	if tmdbToken == "" {
		slog.Warn("TMDB_TOKEN is not set, so titles cannot be matched")
	}
	placesKey := os.Getenv("GOOGLE_PLACES_KEY")
	if placesKey == "" {
		slog.Warn("GOOGLE_PLACES_KEY is not set, so places cannot be searched")
	}
	modelURL, captionsURL := os.Getenv("MODEL_URL"), ""
	if modelURL == "" {
		slog.Warn("MODEL_URL is not set, so shares wait for a person")
	}
	if os.Getenv("REEL_CAPTIONS") == settingOn {
		captionsURL = instagramURL
	}
	app, err := web.New(startCtx, pool, web.Config{
		PublicURL:         os.Getenv("PUBLIC_URL"),
		Issuer:            googleIssuer,
		ClientID:          os.Getenv("GOOGLE_CLIENT_ID"),
		ClientSecret:      os.Getenv("GOOGLE_CLIENT_SECRET"),
		TMDBURL:           tmdbURL,
		TMDBToken:         tmdbToken,
		OpenLibraryURL:    openLibraryURL,
		CoversURL:         coversURL,
		PlacesURL:         placesURL,
		PlacesKey:         placesKey,
		InstagramURL:      captionsURL,
		ModelURL:          modelURL,
		ModelKey:          os.Getenv("MODEL_KEY"),
		ModelName:         os.Getenv("MODEL_NAME"),
		ReelsURL:          os.Getenv("REELS_URL"),
		SpeechModel:       os.Getenv("SPEECH_MODEL"),
		AllowedEmails:     strings.Split(os.Getenv("ALLOWED_EMAILS"), ","),
		OtterEmail:        os.Getenv("OTTER_EMAIL"),
		ShortcutURL:       os.Getenv("SHORTCUT_URL"),
		StreamingServices: cmp.Or(os.Getenv("STREAMING_SERVICES"), defaultStreamingServices),
		IdleLimit:         idleLimit,
		TotalLimit:        totalLimit,
		Now:               time.Now,
		Random:            rand.IntN,
		Site:              files,
	})
	if err != nil {
		return err
	}

	go keepFresh(ctx, app.Refresh)
	go keepReading(ctx, app)
	return serve(ctx, &http.Server{
		Addr:         listenAddress,
		Handler:      app,
		ReadTimeout:  readTimeout,
		WriteTimeout: writeTimeout,
		IdleTimeout:  idleTimeout,
	})
}

func serve(ctx context.Context, server *http.Server) error {
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	slog.Info("crinkle is listening", "address", server.Addr)
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	stopCtx, cancel := context.WithTimeout(context.Background(), stopTimeout)
	defer cancel()
	return server.Shutdown(stopCtx)
}

func keepFresh(ctx context.Context, refresh func(context.Context) error) {
	ticker := time.NewTicker(refreshInterval)
	defer ticker.Stop()
	for {
		if err := refresh(ctx); err != nil {
			slog.Warn("not every title and place could be refreshed", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func keepReading(ctx context.Context, app *web.App) {
	ticker := time.NewTicker(readingInterval)
	defer ticker.Stop()
	for {
		if err := app.ReadShares(ctx); err != nil {
			slog.Warn("shares could not be read", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-app.Arrived:
		case <-ticker.C:
		}
	}
}

func durationSetting(name string, fallback time.Duration) (time.Duration, error) {
	value := os.Getenv(name)
	if value == "" {
		return fallback, nil
	}
	duration, err := time.ParseDuration(value)
	if err != nil {
		return 0, fmt.Errorf("%s: %w", name, err)
	}
	return duration, nil
}
