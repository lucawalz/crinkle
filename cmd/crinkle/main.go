package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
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
	googleIssuer      = "https://accounts.google.com"
	defaultAddress    = ":8080"
	day               = 24 * time.Hour
	defaultIdleLimit  = 90 * day
	defaultTotalLimit = 180 * day
	startTimeout      = time.Minute
	stopTimeout       = 10 * time.Second
	readTimeout       = 15 * time.Second
	writeTimeout      = 30 * time.Second
	idleTimeout       = 2 * time.Minute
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
	handler, err := web.New(startCtx, pool, web.Config{
		PublicURL:     os.Getenv("PUBLIC_URL"),
		Issuer:        googleIssuer,
		ClientID:      os.Getenv("GOOGLE_CLIENT_ID"),
		ClientSecret:  os.Getenv("GOOGLE_CLIENT_SECRET"),
		AllowedEmails: strings.Split(os.Getenv("ALLOWED_EMAILS"), ","),
		IdleLimit:     idleLimit,
		TotalLimit:    totalLimit,
		Now:           time.Now,
		Site:          files,
	})
	if err != nil {
		return err
	}

	address := os.Getenv("LISTEN_ADDRESS")
	if address == "" {
		address = defaultAddress
	}
	return serve(ctx, &http.Server{
		Addr:         address,
		Handler:      handler,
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
