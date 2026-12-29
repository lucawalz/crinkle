package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/lucawalz/crinkle/internal/reels"
)

const (
	instagramURL  = "https://www.instagram.com"
	listenAddress = ":8080"
	readTimeout   = 15 * time.Second
	writeTimeout  = 5 * time.Minute
	stopTimeout   = 10 * time.Second
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	server := &http.Server{Addr: listenAddress, Handler: reels.New(instagramURL), ReadTimeout: readTimeout, WriteTimeout: writeTimeout}
	go func() {
		<-ctx.Done()
		stopCtx, cancel := context.WithTimeout(context.Background(), stopTimeout)
		defer cancel()
		_ = server.Shutdown(stopCtx)
	}()
	slog.Info("reels is listening", "address", listenAddress)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		slog.Error("reels stopped", "error", err)
		os.Exit(1)
	}
}
