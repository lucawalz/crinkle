package web

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	sessionCookie = "__Host-session"
	expireNow     = -time.Second
)

type session struct {
	tokenHash []byte
	personID  int64
	name      string
}

type sessionKey struct{}

func currentSession(r *http.Request) session {
	return r.Context().Value(sessionKey{}).(session)
}

func hashToken(token string) []byte {
	digest := sha256.Sum256([]byte(token))
	return digest[:]
}

func setCookie(w http.ResponseWriter, name, value string, lifetime time.Duration) {
	http.SetCookie(w, &http.Cookie{
		Name: name, Value: value, Path: "/", MaxAge: int(lifetime.Seconds()),
		Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode,
	})
}

func (s *server) startSession(ctx context.Context, w http.ResponseWriter, personID int64) error {
	token, now := rand.Text(), s.config.Now()
	if _, err := s.pool.Exec(ctx, `INSERT INTO sessions (token_hash, person_id, created_at, last_used_at) VALUES ($1, $2, $3, $3)`,
		hashToken(token), personID, now); err != nil {
		return err
	}
	setCookie(w, sessionCookie, token, s.config.IdleLimit)
	return nil
}

func (s *server) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(sessionCookie)
		if err != nil {
			refuseUnauthenticated(w)
			return
		}
		current := session{tokenHash: hashToken(cookie.Value)}
		var email string
		var createdAt time.Time
		now := s.config.Now()
		err = s.pool.QueryRow(r.Context(), `
			UPDATE sessions SET last_used_at = $2 FROM people
			WHERE token_hash = $1 AND last_used_at > $3 AND created_at > $4 AND people.id = person_id
			RETURNING person_id, email, name, created_at`,
			current.tokenHash, now, now.Add(-s.config.IdleLimit), now.Add(-s.config.TotalLimit),
		).Scan(&current.personID, &email, &current.name, &createdAt)
		if errors.Is(err, pgx.ErrNoRows) {
			refuseUnauthenticated(w)
			return
		}
		if err != nil {
			failRequest(w, r, "look up the session", err)
			return
		}
		if !s.allowed[email] {
			if _, err := s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE person_id = $1`, current.personID); err != nil {
				slog.ErrorContext(r.Context(), "sessions of a removed person were not deleted", "error", err)
			}
			refuseUnauthenticated(w)
			return
		}
		setCookie(w, sessionCookie, cookie.Value, min(s.config.IdleLimit, createdAt.Add(s.config.TotalLimit).Sub(now)))
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), sessionKey{}, current)))
	})
}

func refuseUnauthenticated(w http.ResponseWriter) {
	writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "signed out"})
}

func (s *server) signOut(w http.ResponseWriter, r *http.Request) {
	if _, err := s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, currentSession(r).tokenHash); err != nil {
		failRequest(w, r, "sign out", err)
		return
	}
	setCookie(w, sessionCookie, "", expireNow)
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) signOutOthers(w http.ResponseWriter, r *http.Request) {
	current := currentSession(r)
	if _, err := s.pool.Exec(r.Context(), `DELETE FROM sessions WHERE person_id = $1 AND token_hash <> $2`, current.personID, current.tokenHash); err != nil {
		failRequest(w, r, "sign out other devices", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
