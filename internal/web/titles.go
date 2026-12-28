package web

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const (
	inGerman  = "de"
	inEnglish = "en"

	refreshHeldAfter   = 24 * time.Hour
	refreshTitlesAfter = 150 * 24 * time.Hour
	keepTitlesFor      = 180 * 24 * time.Hour
)

type match struct {
	titleRef
	About     *titleDetails `json:"about"`
	CheckedAt time.Time     `json:"checkedAt"`
}

func (r titleRef) validate() error {
	if !slices.Contains([]string{kindMovie, kindTV, kindBook}, r.Kind) || r.ID <= 0 {
		return errInvalidNote
	}
	return nil
}

func (r *titleRef) columns() (kind *string, id *int64) {
	if r == nil {
		return nil, nil
	}
	return &r.Kind, &r.ID
}

func (m *match) ref() *titleRef {
	if m == nil {
		return nil
	}
	return &m.titleRef
}

var languages = []string{inGerman, inEnglish}

func searchTitles(search func(ctx context.Context, query, language string) ([]foundTitle, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		query := strings.TrimSpace(r.URL.Query().Get("query"))
		language := cmp.Or(r.URL.Query().Get("language"), inGerman)
		if !slices.Contains(languages, language) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unknown language"})
			return
		}
		if utf8.RuneCountInString(query) > maxTitleLength {
			refuseNote(w, errNoteTooLong)
			return
		}
		if query == "" {
			writeJSON(w, http.StatusOK, []foundTitle{})
			return
		}
		found, err := search(r.Context(), query, language)
		if err != nil {
			slog.WarnContext(r.Context(), "searching for titles failed", "error", err)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "titles unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, found)
	}
}

func (s *server) knowTitle(ctx context.Context, ref *titleRef) error {
	if ref == nil {
		return nil
	}
	var fresh bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT FROM titles WHERE kind = $1 AND id = $2 AND refreshed_at > $3)`,
		ref.Kind, ref.ID, s.config.Now().Add(-refreshHeldAfter)).Scan(&fresh)
	if err != nil || fresh {
		return err
	}
	if err := s.fetchTitle(ctx, *ref); err != nil {
		slog.WarnContext(ctx, "storing a title without fresh data for now", "error", err)
	}
	_, err = s.pool.Exec(ctx, `INSERT INTO titles (kind, id, refreshed_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, ref.Kind, ref.ID, s.config.Now())
	return err
}

func (s *server) fetchTitle(ctx context.Context, ref titleRef) error {
	details := s.tmdb.details
	if ref.Kind == kindBook {
		details = s.library.details
	}
	about, err := details(ctx, ref)
	if err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO titles (kind, id, about, refreshed_at) VALUES ($1, $2, $3, $4)
		ON CONFLICT (kind, id) DO UPDATE SET about = excluded.about, refreshed_at = excluded.refreshed_at`,
		ref.Kind, ref.ID, about, s.config.Now())
	return err
}

func (s *server) refreshTitles(ctx context.Context) error {
	due := s.config.Now().Add(-refreshTitlesAfter)
	_, err := s.pool.Exec(ctx, `
		DELETE FROM titles WHERE refreshed_at <= $1
		AND NOT EXISTS (SELECT FROM notes WHERE title_kind = titles.kind AND title_id = titles.id)`, due)
	if err != nil {
		return err
	}
	rows, _ := s.pool.Query(ctx, `
		SELECT kind, id FROM titles WHERE refreshed_at <= $1 OR about -> 'en' -> 'title' IS NULL
		OR kind <> '`+kindBook+`' AND refreshed_at <= $2 AND EXISTS (SELECT FROM notes WHERE title_kind = titles.kind AND title_id = titles.id AND `+heldByJar+`)`,
		due, s.config.Now().Add(-refreshHeldAfter))
	refs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[titleRef])
	if err != nil {
		return err
	}
	var failures []error
	for _, ref := range refs {
		failures = append(failures, s.fetchTitle(ctx, ref))
	}
	_, err = s.pool.Exec(ctx, `UPDATE titles SET about = NULL WHERE refreshed_at <= $1 AND kind <> '`+kindBook+`'`, s.config.Now().Add(-keepTitlesFor))
	return errors.Join(append(failures, err)...)
}
