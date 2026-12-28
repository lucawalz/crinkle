package web

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"
	"uuid"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	secondReadingAt = 10 * time.Minute
	thirdReadingAt  = 8 * time.Hour
	readingTimeout  = 3 * time.Minute
	instagramSource = "instagram:"
)

type unreadShare struct {
	ID        int64
	AuthorID  int64
	CreatedAt time.Time
	Text      string
	Link      string
	Source    string
	Language  string
	Account   string
}

func (s *server) announceShare() {
	select {
	case s.arrived <- struct{}{}:
	default:
	}
}

func (s *server) readShares(ctx context.Context) error {
	if s.ideas == nil {
		return nil
	}
	for {
		next, err := s.claimShare(ctx)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if err := s.readShareText(ctx, next); err != nil {
			slog.WarnContext(ctx, "reading a share failed", "share", next.ID, "error", err)
		}
	}
}

func (s *server) claimShare(ctx context.Context) (unreadShare, error) {
	now := s.config.Now()
	rows, _ := s.pool.Query(ctx, `
		UPDATE shares SET readings = readings + 1, next_reading_at = CASE readings WHEN 0 THEN $2::timestamptz WHEN 1 THEN $3::timestamptz END
		WHERE id = (
			SELECT id FROM shares WHERE next_reading_at <= $1 AND settled_at IS NULL
			ORDER BY next_reading_at LIMIT 1 FOR UPDATE SKIP LOCKED)
		RETURNING id, author_id, created_at, text, link, coalesce(source, ''), language, account`,
		now, now.Add(secondReadingAt), now.Add(thirdReadingAt))
	return pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[unreadShare])
}

func (s *server) readShareText(ctx context.Context, from unreadShare) error {
	ctx, cancel := context.WithTimeout(ctx, readingTimeout)
	defer cancel()
	rows, _ := s.pool.Query(ctx, `SELECT image FROM screenshots WHERE share_id = $1 ORDER BY id`, from.ID)
	screenshots, err := pgx.CollectRows(rows, pgx.RowTo[[]byte])
	if err != nil {
		return err
	}
	if reel, isReel := strings.CutPrefix(from.Source, instagramSource); isReel && from.Text == "" && len(screenshots) == 0 && s.captions != nil {
		found, err := s.captions.find(ctx, reel)
		if err != nil {
			return err
		}
		from.Account, from.Text = cleaned(found.account, maxTitleLength), cleaned(found.text, maxTextLength)
		if _, err := s.pool.Exec(ctx, `UPDATE shares SET account = $2, text = $3 WHERE id = $1`, from.ID, from.Account, from.Text); err != nil {
			return err
		}
	}
	var found ideas
	if from.Text != "" || len(screenshots) > 0 {
		if found, err = s.ideas.find(ctx, s.config.Now(), caption{from.Account, from.Text}, screenshots); err != nil {
			return err
		}
	}
	if only, certain := found.certain(); certain {
		settled, err := s.settleShare(ctx, from, only)
		if err != nil || settled {
			return err
		}
	}
	_, err = s.pool.Exec(ctx, `UPDATE shares SET ideas = $2, next_reading_at = NULL WHERE id = $1`, from.ID, found)
	return err
}

func cleaned(text string, limit int) string {
	letters := []rune(strings.ToValidUTF8(strings.ReplaceAll(text, nullCharacter, ""), ""))
	return string(letters[:min(len(letters), limit)])
}

func (s *server) settleShare(ctx context.Context, from unreadShare, only idea) (settled bool, err error) {
	content := newNote{ID: pgtype.UUID{Bytes: uuid.New(), Valid: true}, Jar: only.Jar, Link: from.Link, Match: s.certainMatch(ctx, only, from.Language), Place: s.certainPlace(ctx, only, from.Language)}
	versions := only.versions(content.Place == nil)
	content.Title, content.Text = versions[from.Language].Title, versions[from.Language].Text
	if err := content.validate(); err != nil {
		return false, err
	}
	candidate := note{ID: content.ID, Jar: content.Jar, Title: content.Title}
	if content.Match != nil {
		candidate.Match = &match{titleRef: *content.Match}
	}
	if author, err := s.findDuplicate(ctx, candidate); err != nil || author != "" {
		return false, err
	}
	if err := s.knowTitle(ctx, content.Match); err != nil {
		return false, err
	}
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		locked, err := tx.Exec(ctx, `UPDATE shares SET settled_at = $2, next_reading_at = NULL WHERE id = $1 AND settled_at IS NULL`, from.ID, s.config.Now())
		if err != nil {
			return err
		}
		if locked.RowsAffected() == 0 {
			settled = true
			return nil
		}
		added, err := s.insertNote(ctx, tx, content, from.AuthorID, from.CreatedAt, &noteOrigin{from.ID, versions})
		if err != nil {
			return err
		}
		if !added {
			return errNoteExists
		}
		settled = true
		_, err = tx.Exec(ctx, `DELETE FROM screenshots WHERE share_id = $1`, from.ID)
		return err
	})
	if errors.Is(err, errNoteExists) {
		return false, nil
	}
	return settled && err == nil, err
}

func (s *server) certainMatch(ctx context.Context, wanted idea, language string) *titleRef {
	kinds := jars[wanted.Jar].matchKinds
	if len(kinds) == 0 {
		return nil
	}
	search := s.tmdb.search
	if slices.Contains(kinds, kindBook) {
		search = s.searchBooks
	}
	versions := wanted.versions(false)
	found, err := search(ctx, versions[language].Title, language)
	if err != nil {
		slog.WarnContext(ctx, "a shared title stays without a match", "error", err)
		return nil
	}
	var only *titleRef
	for _, each := range found {
		sameTitle := slices.ContainsFunc([]string{inGerman, inEnglish}, func(language string) bool {
			title := plain(versions[language].Title)
			return title == plain(each.Title) || title == plain(each.OriginalTitle)
		})
		if !sameTitle || wanted.Year > 0 && each.Year != strconv.Itoa(wanted.Year) {
			continue
		}
		if only != nil {
			return nil
		}
		only = &each.titleRef
	}
	return only
}

func (s *server) certainPlace(ctx context.Context, wanted idea, language string) *place {
	if !jars[wanted.Jar].places || wanted.Place == nil {
		return nil
	}
	name, town := cmp.Or(wanted.Place.Name, wanted.Place.Town), strings.FieldsFunc(wanted.Place.Town, func(r rune) bool { return r == '-' || r == ',' })
	query := strings.Join(filled([]string{name, wanted.Place.Street, wanted.Place.Town, wanted.Place.Country}), ", ")
	if plain(name) == "" || len([]rune(query)) > maxPlaceNameLength {
		return nil
	}
	found, err := s.places.search(ctx, query, language)
	if err != nil {
		slog.WarnContext(ctx, "a shared place stays without a pin", "error", err)
		return nil
	}
	if len(found) == 0 || !strings.Contains(plain(found[0].Name), plain(name)) || len(town) > 0 && !strings.Contains(plain(found[0].Name+" "+found[0].Area), plain(town[0])) {
		return nil
	}
	at, err := s.places.locate(ctx, found[0].ID)
	if err != nil {
		slog.WarnContext(ctx, "a shared place stays without a pin", "error", err)
		return nil
	}
	return &place{Name: found[0].Name, Latitude: &at.Latitude, Longitude: &at.Longitude, GoogleID: &at.GoogleID}
}
