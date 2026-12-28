package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxTitleLength   = 200
	maxTextLength    = 20_000
	maxLinkLength    = 2_000
	maxCommentLength = 1_000
	maxNoteBytes     = 256 << 10
	nullCharacter    = "\x00"

	binLimit = 30 * 24 * time.Hour

	selectNotes = `
		SELECT notes.id, jar, state, title, text, link, comment, name, created_at, settled_at,
			CASE WHEN title_id IS NOT NULL THEN jsonb_build_object('kind', title_kind, 'id', title_id, 'about', about, 'checkedAt', refreshed_at) END,
			CASE WHEN latitude IS NOT NULL THEN jsonb_build_object('name', place_name, 'latitude', latitude, 'longitude', longitude, 'googleId', google_place_id) END, route,
			` + isOpen + ` AND coalesce(NOT $2::bigint = ANY (unfolded_by), false), ` + isResting + `,
			array(SELECT photos.id FROM photos WHERE note_id = notes.id ORDER BY position)
		FROM notes JOIN people ON people.id = author_id
			LEFT JOIN titles ON titles.kind = title_kind AND titles.id = title_id
		`
)

var (
	jars = map[string]jarFeatures{
		"movies":     {matchKinds: []string{kindMovie, kindTV}},
		"books":      {matchKinds: []string{kindBook}},
		"activities": {places: true},
		"cooking":    {},
		"food":       {places: true},
		"tours":      {places: true, routes: true},
		"travel":     {places: true},
	}

	errInvalidNote = errors.New("invalid note")
	errNoteTooLong = errors.New("note too long")
)

type jarFeatures struct {
	matchKinds []string
	places     bool
	routes     bool
}

func (f jarFeatures) accepts(ref *titleRef, at *place, along route) bool {
	return (ref == nil || slices.Contains(f.matchKinds, ref.Kind)) && (at == nil || f.places) && (along == nil || f.routes)
}

type note struct {
	ID        pgtype.UUID `json:"id"`
	Jar       string      `json:"jar"`
	State     string      `json:"state"`
	Title     string      `json:"title"`
	Text      string      `json:"text"`
	Link      string      `json:"link"`
	Comment   string      `json:"comment"`
	Author    string      `json:"author"`
	CreatedAt time.Time   `json:"createdAt"`
	SettledAt *time.Time  `json:"settledAt"`
	Match     *match      `json:"match"`
	Place     *place      `json:"place"`
	Route     route       `json:"route"`
	Folded    bool        `json:"folded"`
	Resting   bool        `json:"resting"`

	Photos []pgtype.UUID `json:"photos"`
}

type newNote struct {
	ID    pgtype.UUID `json:"id"`
	Jar   string      `json:"jar"`
	Title string      `json:"title"`
	Text  string      `json:"text"`
	Link  string      `json:"link"`
	Match *titleRef   `json:"match"`
	Place *place      `json:"place"`
	Route route       `json:"route"`

	CreatedAt time.Time `json:"createdAt"`
}

type noteChange struct {
	Title   *string   `json:"title"`
	Text    *string   `json:"text"`
	Link    *string   `json:"link"`
	Comment *string   `json:"comment"`
	Match   *titleRef `json:"match"`
	Place   *place    `json:"place"`
	NoPlace bool      `json:"noPlace"`
	Route   route     `json:"route"`
	NoRoute bool      `json:"noRoute"`
}

func (n newNote) validate() error {
	features, known := jars[n.Jar]
	if !n.ID.Valid || !known || !features.accepts(n.Match, n.Place, n.Route) {
		return errInvalidNote
	}
	return noteChange{Title: &n.Title, Text: &n.Text, Link: &n.Link, Match: n.Match, Place: n.Place, Route: n.Route}.validate()
}

func (c noteChange) validate() error {
	if c.Title != nil && wording(*c.Title) == "" {
		return errInvalidNote
	}
	if c.Match != nil {
		if err := c.Match.validate(); err != nil {
			return err
		}
	}
	if c.Place != nil {
		if c.NoPlace {
			return errInvalidNote
		}
		if err := c.Place.validate(); err != nil {
			return err
		}
	}
	if c.Route != nil {
		if c.NoRoute {
			return errInvalidNote
		}
		if err := c.Route.validate(); err != nil {
			return err
		}
	}
	for _, field := range []struct {
		value *string
		limit int
	}{{c.Title, maxTitleLength}, {c.Text, maxTextLength}, {c.Link, maxLinkLength}, {c.Comment, maxCommentLength}} {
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

func isUniqueViolation(err error) bool {
	var conflict *pgconn.PgError
	return errors.As(err, &conflict) && conflict.Code == uniqueViolation
}

func wording(title string) string {
	return strings.ToLower(strings.TrimSpace(title))
}

func (s *server) listNotes(w http.ResponseWriter, r *http.Request) {
	if err := s.deleteExpired(r.Context()); err != nil {
		failRequest(w, r, "delete expired notes", err)
		return
	}
	rows, _ := s.pool.Query(r.Context(), selectNotes+`ORDER BY created_at DESC, notes.id`, s.eveningStart(), currentSession(r).personID)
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
	stored, err := s.findNote(r, content.ID)
	if err == nil {
		writeJSON(w, http.StatusOK, stored)
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		failRequest(w, r, "look for a note sent before", err)
		return
	}
	added := note{ID: content.ID, Jar: content.Jar, Title: content.Title}
	if content.Match != nil {
		added.Match = &match{titleRef: *content.Match}
	}
	if s.refusedAsDuplicate(w, r, added) {
		return
	}
	if err := s.knowTitle(r.Context(), content.Match); err != nil {
		failRequest(w, r, "store the title of a note", err)
		return
	}
	createdAt := s.config.Now()
	if !content.CreatedAt.IsZero() && content.CreatedAt.Before(createdAt) {
		createdAt = content.CreatedAt
	}
	kind, titleID := content.Match.columns()
	placeName, latitude, longitude, googleID := content.Place.columns()
	created, err := s.pool.Exec(r.Context(), `
		INSERT INTO notes (id, jar, title, wording, text, link, author_id, created_at, title_kind, title_id, place_name, latitude, longitude, route, google_place_id, located_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, CASE WHEN $15::text IS NOT NULL THEN $16::timestamptz END) ON CONFLICT DO NOTHING`,
		content.ID, content.Jar, content.Title, wording(content.Title), content.Text, content.Link,
		currentSession(r).personID, createdAt, kind, titleID, placeName, latitude, longitude, content.Route, googleID, s.config.Now())
	if err != nil {
		failRequest(w, r, "add a note", err)
		return
	}
	stored, err = s.findNote(r, content.ID)
	if errors.Is(err, pgx.ErrNoRows) && s.refusedAsDuplicate(w, r, added) {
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
	stored, err := s.findNote(r, id)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "find the note to edit", err)
		return
	}
	if !jars[stored.Jar].accepts(change.Match, change.Place, change.Route) {
		refuseNote(w, errInvalidNote)
		return
	}
	if change.Comment != nil && stored.State != stateDone {
		writeJSON(w, http.StatusConflict, map[string]string{"error": errNotDone.Error()})
		return
	}
	changed := stored
	var newWording *string
	if change.Title != nil {
		changed.Title = *change.Title
		newWording = new(wording(changed.Title))
	}
	if change.Match != nil {
		changed.Match = &match{titleRef: *change.Match}
	}
	held := stored.State == stateInJar || stored.State == stateOpen
	if held && (change.Title != nil || change.Match != nil) && s.refusedAsDuplicate(w, r, changed) {
		return
	}
	if err := s.knowTitle(r.Context(), change.Match); err != nil {
		failRequest(w, r, "store the title of a note", err)
		return
	}
	kind, titleID := change.Match.columns()
	placeName, latitude, longitude, googleID := change.Place.columns()
	_, err = s.pool.Exec(r.Context(), `
		UPDATE notes SET title = coalesce($2, title), wording = coalesce($3, wording),
			text = coalesce($4, text), link = coalesce($5, link), comment = coalesce($6, comment),
			title_kind = coalesce($7, title_kind), title_id = coalesce($8, title_id),
			place_name = CASE WHEN $9 THEN $10 ELSE place_name END,
			latitude = CASE WHEN $9 THEN $11 ELSE latitude END,
			longitude = CASE WHEN $9 THEN $12 ELSE longitude END,
			route = CASE WHEN $13 THEN $14 ELSE route END,
			google_place_id = CASE WHEN $9 THEN $15 ELSE google_place_id END,
			located_at = CASE WHEN NOT $9 OR google_place_id = $15 THEN located_at WHEN $15::text IS NOT NULL THEN $16::timestamptz END
		WHERE id = $1`, id, change.Title, newWording, change.Text, change.Link, change.Comment, kind, titleID,
		change.NoPlace || change.Place != nil, placeName, latitude, longitude, change.NoRoute || change.Route != nil, change.Route, googleID, s.config.Now())
	if isUniqueViolation(err) && s.refusedAsDuplicate(w, r, changed) {
		return
	}
	if err != nil {
		failRequest(w, r, "edit a note", err)
		return
	}
	if stored, err = s.findNote(r, id); err != nil {
		failRequest(w, r, "read the edited note", err)
		return
	}
	writeJSON(w, http.StatusOK, stored)
}

func (s *server) deleteExpired(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `DELETE FROM notes WHERE state = $1 AND settled_at <= $2`, stateBinned, s.config.Now().Add(-binLimit))
	return err
}

func (s *server) findNote(r *http.Request, id pgtype.UUID) (note, error) {
	rows, _ := s.pool.Query(r.Context(), selectNotes+`WHERE notes.id = $3`, s.eveningStart(), currentSession(r).personID, id)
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

func (s *server) refusedAsDuplicate(w http.ResponseWriter, r *http.Request, candidate note) bool {
	kind, titleID := candidate.Match.ref().columns()
	var author string
	err := s.pool.QueryRow(r.Context(), `
		SELECT name FROM notes JOIN people ON people.id = author_id
			LEFT JOIN titles ON titles.kind = title_kind AND titles.id = title_id
		WHERE jar = $1 AND `+heldByJar+` AND notes.id <> $5 AND CASE
			WHEN $4::bigint IS NULL THEN $2 IN (wording, lower(about->>'title'), lower(about->>'originalTitle'), lower(about->'en'->>'title'))
			ELSE title_kind = $3 AND title_id = $4 END
		LIMIT 1`, candidate.Jar, wording(candidate.Title), kind, titleID, candidate.ID).Scan(&author)
	if errors.Is(err, pgx.ErrNoRows) {
		return false
	}
	if err != nil {
		failRequest(w, r, "look for a duplicate", err)
		return true
	}
	writeJSON(w, http.StatusConflict, map[string]string{"error": "duplicate", "author": author})
	return true
}
