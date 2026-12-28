package web

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const lookupTimeout = 6 * time.Second

var (
	errUnknownShare = errors.New("unknown share")
	errShareChanged = errors.New("share changed")
)

type waitingShare struct {
	ID          int64         `json:"id"`
	Author      string        `json:"author"`
	CreatedAt   time.Time     `json:"createdAt"`
	Text        string        `json:"text"`
	Link        string        `json:"link"`
	Reading     bool          `json:"reading"`
	Screenshots []int64       `json:"screenshots"`
	Ideas       []waitingIdea `json:"ideas"`
	found       *ideas
}

type waitingIdea struct {
	Jar      string                 `json:"jar"`
	Versions map[string]noteVersion `json:"versions"`
}

type pickedIdeas []struct {
	Jar   string `json:"jar"`
	Idea  *int   `json:"idea"`
	Title string `json:"title"`

	Update bool `json:"update"`
}

func (p *pickedIdeas) validate() error {
	if len(*p) == 0 || len(*p) > maxIdeas {
		return errInvalidNote
	}
	for _, each := range *p {
		if _, known := jars[each.Jar]; !known || (each.Idea == nil) == (wording(each.Title) == "") || strings.Contains(each.Title, nullCharacter) {
			return errInvalidNote
		}
		if utf8.RuneCountInString(each.Title) > maxTitleLength {
			return errNoteTooLong
		}
	}
	return nil
}

type addedText struct {
	Text string `json:"text"`
}

func (t *addedText) validate() error {
	t.Text = strings.TrimSpace(t.Text)
	if t.Text == "" || strings.Contains(t.Text, nullCharacter) {
		return errInvalidNote
	}
	return nil
}

func (s *server) listShares(w http.ResponseWriter, r *http.Request) {
	rows, _ := s.pool.Query(r.Context(), `
		SELECT shares.id, name, shares.created_at, text, link, next_reading_at IS NOT NULL,
			array(SELECT screenshots.id FROM screenshots WHERE share_id = shares.id ORDER BY screenshots.id), ideas
		FROM shares JOIN people ON people.id = author_id
		WHERE settled_at IS NULL ORDER BY shares.created_at DESC, shares.id DESC`)
	waiting, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (waitingShare, error) {
		each := waitingShare{Ideas: []waitingIdea{}}
		err := row.Scan(&each.ID, &each.Author, &each.CreatedAt, &each.Text, &each.Link, &each.Reading, &each.Screenshots, &each.found)
		each.Reading = each.Reading && s.ideas != nil
		if each.found != nil {
			for _, idea := range each.found.Ideas {
				each.Ideas = append(each.Ideas, waitingIdea{idea.Jar, idea.versions(true)})
			}
		}
		return each, err
	})
	if err != nil {
		failRequest(w, r, "list the waiting shares", err)
		return
	}
	writeJSON(w, http.StatusOK, append([]waitingShare{}, waiting...))
}

func (s *server) showScreenshot(w http.ResponseWriter, r *http.Request) {
	var image []byte
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err == nil {
		err = s.pool.QueryRow(r.Context(), `SELECT image FROM screenshots WHERE id = $1`, id).Scan(&image)
	} else {
		err = pgx.ErrNoRows
	}
	if err != nil {
		refuseWaiting(w, r, "read a screenshot", err)
		return
	}
	w.Header().Set("Content-Type", photoType)
	_, _ = w.Write(image)
}

func (s *server) fileShare(w http.ResponseWriter, r *http.Request) {
	var picked pickedIdeas
	if err := readNote(w, r, &picked); err != nil {
		refuseNote(w, err)
		return
	}
	id, err := shareID(r)
	if err != nil {
		refuseWaiting(w, r, "file a share", err)
		return
	}
	var from unreadShare
	var found *ideas
	if err := s.pool.QueryRow(r.Context(), `
		SELECT id, author_id, created_at, link, language, ideas FROM shares WHERE id = $1 AND settled_at IS NULL`, id).
		Scan(&from.ID, &from.AuthorID, &from.CreatedAt, &from.Link, &from.Language, &found); err != nil {
		refuseWaiting(w, r, "find a share", err)
		return
	}
	drafts := make([]noteDraft, 0, len(picked))
	lookups, cancel := context.WithTimeout(r.Context(), lookupTimeout)
	defer cancel()
	for _, each := range picked {
		if each.Idea == nil {
			drafts = append(drafts, noteDraft{content: newNote{ID: newNoteID(), Jar: each.Jar, Title: strings.TrimSpace(each.Title), Link: from.Link}, update: each.Update})
			continue
		}
		if found == nil || *each.Idea < 0 || *each.Idea >= len(found.Ideas) {
			refuseWaiting(w, r, "find an idea", errShareChanged)
			return
		}
		wanted := found.Ideas[*each.Idea]
		wanted.Jar = each.Jar
		draft := s.draftOf(lookups, from, wanted)
		draft.update = each.Update
		drafts = append(drafts, draft)
	}
	if err := s.settleShare(r.Context(), from, drafts); err != nil {
		refuseWaiting(w, r, "file a share", err)
		return
	}
	filed := make([]note, 0, len(drafts))
	for _, draft := range drafts {
		each, err := s.findNote(r, draft.content.ID)
		if err != nil {
			failRequest(w, r, "read a filed note", err)
			return
		}
		filed = append(filed, each)
	}
	writeJSON(w, http.StatusCreated, filed)
}

func (s *server) addShareText(w http.ResponseWriter, r *http.Request) {
	var added addedText
	if err := readNote(w, r, &added); err != nil {
		refuseNote(w, err)
		return
	}
	s.completeShare(w, r, func(tx pgx.Tx, id int64) error {
		var length int
		if err := tx.QueryRow(r.Context(), `UPDATE shares SET text = concat_ws(E'\n\n', nullif(text, ''), $2::text) WHERE id = $1 RETURNING char_length(text)`, id, added.Text).Scan(&length); err != nil {
			return err
		}
		if length > maxTextLength {
			return errNoteTooLong
		}
		return nil
	})
}

func (s *server) addShareScreenshot(w http.ResponseWriter, r *http.Request) {
	deadline := time.Now().Add(photoUploadTimeout)
	connection := http.NewResponseController(w)
	if err := errors.Join(connection.SetReadDeadline(deadline), connection.SetWriteDeadline(deadline.Add(apiTimeout))); err != nil {
		failRequest(w, r, "allow more time for a screenshot", err)
		return
	}
	sent, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxScreenshotBytes))
	if err != nil {
		refuseWaiting(w, r, "receive a screenshot", unreadable(err))
		return
	}
	screenshot, err := s.encodeScreenshot(sent)
	if err != nil {
		refuseWaiting(w, r, "read a screenshot", err)
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), apiTimeout)
	defer cancel()
	r = r.WithContext(ctx)
	s.completeShare(w, r, func(tx pgx.Tx, id int64) error {
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM screenshots WHERE share_id = $1`, id).Scan(&count); err != nil {
			return err
		}
		if count >= maxScreenshots {
			return errTooManyScreenshots
		}
		_, err := tx.Exec(ctx, `INSERT INTO screenshots (share_id, image) VALUES ($1, $2)`, id, screenshot)
		return err
	})
}

func (s *server) completeShare(w http.ResponseWriter, r *http.Request, add func(pgx.Tx, int64) error) {
	id, err := shareID(r)
	if err == nil {
		err = pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error {
			changed, err := tx.Exec(r.Context(), `UPDATE shares SET readings = 0, next_reading_at = $2, ideas = NULL WHERE id = $1 AND settled_at IS NULL`, id, s.config.Now())
			if err != nil {
				return err
			}
			if changed.RowsAffected() == 0 {
				return errUnknownShare
			}
			return add(tx, id)
		})
	}
	if err != nil {
		refuseWaiting(w, r, "complete a share", err)
		return
	}
	s.announceShare()
	w.WriteHeader(http.StatusNoContent)
}

func (s *server) discardShare(w http.ResponseWriter, r *http.Request) {
	id, err := shareID(r)
	if err == nil {
		_, err = s.pool.Exec(r.Context(), `DELETE FROM shares WHERE id = $1 AND settled_at IS NULL`, id)
	}
	if err != nil {
		refuseWaiting(w, r, "discard a share", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func shareID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return 0, errUnknownShare
	}
	return id, nil
}

func refuseWaiting(w http.ResponseWriter, r *http.Request, step string, err error) {
	if duplicate, found := errors.AsType[duplicateError](err); found {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "duplicate", "author": duplicate.author, "title": duplicate.title})
		return
	}
	switch {
	case errors.Is(err, errUnknownShare), errors.Is(err, pgx.ErrNoRows):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": errUnknownShare.Error()})
	case errors.Is(err, errShareChanged), errors.Is(err, errTooManyScreenshots):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case errors.Is(err, errNoteTooLong), errors.Is(err, errShareTooLarge):
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": err.Error()})
	case errors.Is(err, errNotAScreenshot):
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error": err.Error()})
	default:
		failRequest(w, r, step, err)
	}
}

type duplicateError struct{ author, title string }

func (e duplicateError) Error() string { return "duplicate" }

type noteDraft struct {
	content  newNote
	versions map[string]noteVersion
	update   bool
	known    bool
}

func (s *server) settleShare(ctx context.Context, from unreadShare, drafts []noteDraft) error {
	for i, draft := range drafts {
		if err := draft.content.validate(); err != nil {
			return err
		}
		candidate := note{ID: draft.content.ID, Jar: draft.content.Jar, Title: draft.content.Title}
		if draft.content.Match != nil {
			candidate.Match = &match{titleRef: *draft.content.Match}
		}
		known, author, err := s.findDuplicate(ctx, candidate)
		if err != nil {
			return err
		}
		if author != "" && !draft.update {
			return duplicateError{author, draft.content.Title}
		}
		if author != "" {
			drafts[i].content.ID, drafts[i].known = known, true
			continue
		}
		if err := s.knowTitle(ctx, draft.content.Match); err != nil {
			return err
		}
	}
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		locked, err := tx.Exec(ctx, `UPDATE shares SET settled_at = $2, next_reading_at = NULL WHERE id = $1 AND settled_at IS NULL`, from.ID, s.config.Now())
		if err != nil {
			return err
		}
		if locked.RowsAffected() == 0 {
			return errUnknownShare
		}
		for _, draft := range drafts {
			origin := noteOrigin{from.ID, draft.versions}
			if draft.known {
				if err := s.completeNote(ctx, tx, draft.content, origin); err != nil {
					return err
				}
				continue
			}
			added, err := s.insertNote(ctx, tx, draft.content, from.AuthorID, from.CreatedAt, &origin)
			if err != nil {
				return err
			}
			if !added {
				var author string
				if err := tx.QueryRow(ctx, `SELECT name FROM people WHERE id = $1`, from.AuthorID).Scan(&author); err != nil {
					return err
				}
				return duplicateError{author, draft.content.Title}
			}
		}
		_, err = tx.Exec(ctx, `DELETE FROM screenshots WHERE share_id = $1`, from.ID)
		return err
	})
}
