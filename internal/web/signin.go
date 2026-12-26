package web

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/oauth2"
)

const (
	callbackPath      = "/auth/callback"
	attemptCookie     = "__Host-sign-in"
	attemptLifetime   = 10 * time.Minute
	attemptSeparator  = "."
	attemptParts      = 3
	signInFailedPath  = "/?sign-in=failed"
	signInRefusedPath = "/?sign-in=refused"
	signInTimeout     = 10 * time.Second
	uniqueViolation   = "23505"
)

var errOtherAccount = errors.New("the address or the google account is tied to another person")

type googleProvider struct {
	mu       sync.Mutex
	provider *oidc.Provider
}

func (g *googleProvider) get(ctx context.Context, issuer string) (*oidc.Provider, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.provider != nil {
		return g.provider, nil
	}
	provider, err := oidc.NewProvider(ctx, issuer)
	if err != nil {
		return nil, err
	}
	g.provider = provider
	return provider, nil
}

func (s *server) oauth(provider *oidc.Provider) *oauth2.Config {
	return &oauth2.Config{
		ClientID:     s.config.ClientID,
		ClientSecret: s.config.ClientSecret,
		Endpoint:     provider.Endpoint(),
		RedirectURL:  s.config.PublicURL + callbackPath,
		Scopes:       []string{oidc.ScopeOpenID, "email", "profile"},
	}
}

func (s *server) signIn(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), signInTimeout)
	defer cancel()
	provider, err := s.google.get(ctx, s.config.Issuer)
	if err != nil {
		failSignIn(w, r, "reach google", err)
		return
	}
	state, nonce, verifier := rand.Text(), rand.Text(), oauth2.GenerateVerifier()
	setCookie(w, attemptCookie, strings.Join([]string{state, nonce, verifier}, attemptSeparator), attemptLifetime)
	http.Redirect(w, r, s.oauth(provider).AuthCodeURL(state,
		oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier), oauth2.SetAuthURLParam("prompt", "select_account")), http.StatusFound)
}

func (s *server) callback(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), signInTimeout)
	defer cancel()
	cookie, err := r.Cookie(attemptCookie)
	if err != nil {
		failSignIn(w, r, "read the sign-in cookie", err)
		return
	}
	setCookie(w, attemptCookie, "", expireNow)
	identity, err := s.identify(ctx, cookie.Value, r.URL.Query())
	if err != nil {
		failSignIn(w, r, "identify the person", err)
		return
	}
	if !identity.EmailVerified || !s.allowed[identity.Email] {
		refuseSignIn(w, r)
		return
	}
	personID, err := s.admit(ctx, identity)
	if errors.Is(err, errOtherAccount) {
		refuseSignIn(w, r)
		return
	}
	if err != nil {
		failSignIn(w, r, "store the person", err)
		return
	}
	if err := s.startSession(ctx, w, personID); err != nil {
		failSignIn(w, r, "start the session", err)
		return
	}
	http.Redirect(w, r, "/", http.StatusFound)
}

type googleIdentity struct {
	GoogleID      string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
}

func (s *server) identify(ctx context.Context, attempt string, answer url.Values) (googleIdentity, error) {
	parts := strings.Split(attempt, attemptSeparator)
	if len(parts) != attemptParts || parts[0] != answer.Get("state") {
		return googleIdentity{}, errors.New("the state does not belong to this sign-in")
	}
	nonce, verifier := parts[1], parts[2]
	provider, err := s.google.get(ctx, s.config.Issuer)
	if err != nil {
		return googleIdentity{}, fmt.Errorf("reach google: %w", err)
	}
	token, err := s.oauth(provider).Exchange(ctx, answer.Get("code"), oauth2.VerifierOption(verifier))
	if err != nil {
		return googleIdentity{}, fmt.Errorf("exchange the code: %w", err)
	}
	raw, _ := token.Extra("id_token").(string)
	verified, err := provider.Verifier(&oidc.Config{ClientID: s.config.ClientID, Now: s.config.Now}).Verify(ctx, raw)
	if err != nil {
		return googleIdentity{}, fmt.Errorf("verify the id token: %w", err)
	}
	if verified.Nonce != nonce {
		return googleIdentity{}, errors.New("the nonce does not belong to this sign-in")
	}
	var identity googleIdentity
	if err := verified.Claims(&identity); err != nil {
		return googleIdentity{}, fmt.Errorf("read the id token: %w", err)
	}
	identity.Email = normalizeEmail(identity.Email)
	return identity, nil
}

func (s *server) admit(ctx context.Context, identity googleIdentity) (int64, error) {
	var id int64
	err := s.pool.QueryRow(ctx, `
		INSERT INTO people (email, google_id, name) VALUES ($1, $2, $3)
		ON CONFLICT (email) DO UPDATE SET name = excluded.name WHERE people.google_id = excluded.google_id
		RETURNING id`, identity.Email, identity.GoogleID, identity.Name).Scan(&id)
	var conflict *pgconn.PgError
	if errors.Is(err, pgx.ErrNoRows) || errors.As(err, &conflict) && conflict.Code == uniqueViolation {
		return 0, errOtherAccount
	}
	return id, err
}

func normalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func allowlist(emails []string) map[string]bool {
	allowed := map[string]bool{}
	for _, email := range emails {
		if email = normalizeEmail(email); email != "" {
			allowed[email] = true
		}
	}
	return allowed
}

func refuseSignIn(w http.ResponseWriter, r *http.Request) {
	slog.WarnContext(r.Context(), "sign-in refused")
	http.Redirect(w, r, signInRefusedPath, http.StatusFound)
}

func failSignIn(w http.ResponseWriter, r *http.Request, step string, err error) {
	slog.ErrorContext(r.Context(), "sign-in failed", "step", step, "error", err)
	http.Redirect(w, r, signInFailedPath, http.StatusFound)
}
