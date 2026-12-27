package web_test

import (
	"context"
	"errors"
	"net"
	"sync/atomic"
	"syscall"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/lucawalz/crinkle/internal/web"
)

func TestStartWaitsUntilPostgresAcceptsConnections(t *testing.T) {
	var opened atomic.Bool
	pool := guardedDatabase(t, func(context.Context) error {
		if opened.Load() {
			return nil
		}
		return syscall.ECONNREFUSED
	})
	time.AfterFunc(700*time.Millisecond, func() { opened.Store(true) })

	if err := startWithin(t, pool, 20*time.Second); err != nil {
		t.Fatalf("start with a database that opens late: %v", err)
	}
}

func TestStartReportsWhyPostgresStayedUnreachable(t *testing.T) {
	const refusing = 300 * time.Millisecond
	started := time.Now()
	pool := guardedDatabase(t, func(ctx context.Context) error {
		if time.Since(started) < refusing {
			return syscall.ECONNREFUSED
		}
		<-ctx.Done()
		return ctx.Err()
	})

	if err := startWithin(t, pool, time.Second); !errors.Is(err, syscall.ECONNREFUSED) {
		t.Fatalf("start without a database: got %v, want a refused connection", err)
	}
}

func startWithin(t *testing.T, pool *pgxpool.Pool, limit time.Duration) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), limit)
	defer cancel()
	_, err := web.New(ctx, pool, web.Config{
		PublicURL:    "https://crinkle.example",
		ClientID:     clientID,
		ClientSecret: clientSecret,
		IdleLimit:    day,
		TotalLimit:   day,
		Now:          time.Now,
		Site:         fstest.MapFS{},
	})
	return err
}

func guardedDatabase(t *testing.T, guard func(context.Context) error) *pgxpool.Pool {
	t.Helper()
	config := newDatabase(t).Config()
	dial := config.ConnConfig.DialFunc
	config.ConnConfig.DialFunc = func(ctx context.Context, network, address string) (net.Conn, error) {
		if err := guard(ctx); err != nil {
			return nil, err
		}
		return dial(ctx, network, address)
	}
	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}
