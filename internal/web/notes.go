package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxTitleLength = 200
	maxTextLength  = 20_000
	maxLinkLength  = 2_000
	maxNoteBytes   = 256 << 10
	nullCharacter  = "\x00"

	selectNotes = `
		SELECT notes.id, jar, state, title, text, link, name, created_at
		FROM notes JOIN people ON people.id = author_id
		`
)

var (
	jars = map[string]bool{"movies": true}

	errInvalidNote = errors.New("invalid note")
	errNoteTooLong = errors.New("note too long")
)

type note struct {
	ID        pgtype.UUID `json:"id"`
	Jar       string      `json:"jar"`
	State     string      `json:"state"`
	Title     string      `json:"title"`
	Text      string      `json:"text"`
	Link      string      `json:"link"`
	Author    string      `json:"author"`
	CreatedAt time.Time   `json:"createdAt"`
}

type newNote struct {
	ID    pgtype.UUID `json:"id"`
	Jar   string      `json:"jar"`
	Title string      `json:"title"`
	Text  string      `json:"text"`
	Link  string      `json:"link"`
}

type noteChange struct {
	Title *string `json:"title"`
	Text  *string `json:"text"`
	Link  *string `json:"link"`
}

func (n newNote) validate() error {
	if !n.ID.Valid || !jars[n.Jar] {
		return errInvalidNote
	}
	return noteChange{&n.Title, &n.Text, &n.Link}.validate()
}

func (c noteChange) validate() error {
	if c.Title != nil && wording(*c.Title) == "" {
		return errInvalidNote
	}
	for _, field := range []struct {
		value *string
		limit int
	}{{c.Title, maxTitleLength}, {c.Text, maxTextLength}, {c.Link, maxLinkLength}} {
		if field.value == nil {
			continue
		}
		if strings.Contains(*field.value, nullCharacter) {
			return errInvalidNote
		}
		if utf8.RuneCountInString(*field.value) > field.limit {
			return errNoteTooLong
		}
	}
	return nil
}

func wording(title string) string {
	return strings.ToLower(strings.TrimSpace(title))
}

func (s *server) listNotes(w http.ResponseWriter, r *http.Request) {
	rows, _ := s.pool.Query(r.Context(), selectNotes+`WHERE state IN ($1, $2) ORDER BY created_at DESC, notes.id`, stateInJar, stateOpen)
	notes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[note])
	if err != nil {
		failRequest(w, r, "list the notes", err)
		return
	}
	writeJSON(w, http.StatusOK, notes)
}

func (s *server) addNote(w http.ResponseWriter, r *http.Request) {
	var content newNote
	if err := readNote(w, r, &content); err != nil {
		refuseNote(w, err)
		return
	}
	created, err := s.pool.Exec(r.Context(), `
		INSERT INTO notes (id, jar, title, wording, text, link, author_id, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
		content.ID, content.Jar, content.Title, wording(content.Title), content.Text, content.Link,
		currentSession(r).personID, s.config.Now())
	if err != nil {
		failRequest(w, r, "add a note", err)
		return
	}
	stored, err := s.findNote(r.Context(), content.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		s.refuseDuplicate(w, r, content.Jar, content.Title)
		return
	}
	if err != nil {
		failRequest(w, r, "read the added note", err)
		return
	}
	status := http.StatusOK
	if created.RowsAffected() > 0 {
		status = http.StatusCreated
	}
	writeJSON(w, status, stored)
}

func (s *server) editNote(w http.ResponseWriter, r *http.Request) {
	var id pgtype.UUID
	if err := id.Scan(r.PathValue("id")); err != nil {
		refuseUnknownNote(w)
		return
	}
	var change noteChange
	if err := readNote(w, r, &change); err != nil {
		refuseNote(w, err)
		return
	}
	stored, err := s.findNote(r.Context(), id)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "find the note to edit", err)
		return
	}
	var newWording *string
	if change.Title != nil {
		changed := wording(*change.Title)
		newWording = &changed
	}
	_, err = s.pool.Exec(r.Context(), `
		UPDATE notes SET title = coalesce($2, title), wording = coalesce($3, wording),
			text = coalesce($4, text), link = coalesce($5, link)
		WHERE id = $1`, id, change.Title, newWording, change.Text, change.Link)
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.Code == uniqueViolation {
		s.refuseDuplicate(w, r, stored.Jar, *change.Title)
		return
	}
	if err != nil {
		failRequest(w, r, "edit a note", err)
		return
	}
	if stored, err = s.findNote(r.Context(), id); err != nil {
		failRequest(w, r, "read the edited note", err)
		return
	}
	writeJSON(w, http.StatusOK, stored)
}

func (s *server) findNote(ctx context.Context, id pgtype.UUID) (note, error) {
	rows, _ := s.pool.Query(ctx, selectNotes+`WHERE notes.id = $1`, id)
	return pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[note])
}

func readNote(w http.ResponseWriter, r *http.Request, content interface{ validate() error }) error {
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxNoteBytes)).Decode(content)
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return errNoteTooLong
	}
	if err != nil {
		return errInvalidNote
	}
	return content.validate()
}

func refuseNote(w http.ResponseWriter, err error) {
	status := http.StatusBadRequest
	if errors.Is(err, errNoteTooLong) {
		status = http.StatusRequestEntityTooLarge
	}
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func refuseUnknownNote(w http.ResponseWriter) {
	writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown note"})
}

func (s *server) refuseDuplicate(w http.ResponseWriter, r *http.Request, jar, title string) {
	var author string
	err := s.pool.QueryRow(r.Context(), `
		SELECT name FROM notes JOIN people ON people.id = author_id
		WHERE jar = $1 AND wording = $2 AND state IN ($3, $4)`, jar, wording(title), stateInJar, stateOpen).Scan(&author)
	if err != nil {
		failRequest(w, r, "find the author of a duplicate", err)
		return
	}
	writeJSON(w, http.StatusConflict, map[string]string{"error": "duplicate", "author": author})
}
