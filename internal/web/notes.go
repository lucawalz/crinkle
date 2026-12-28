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
			` + isOpen + ` AND coalesce(NOT $1::bigint = ANY (unfolded_by), false),
			array(SELECT photos.id FROM photos WHERE note_id = notes.id ORDER BY position),
			unchecked, coalesce((SELECT shares.text FROM shares WHERE shares.id = share_id), ''), versions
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
	errNotInJar    = errors.New("note is not in the jar")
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

	Photos []pgtype.UUID `json:"photos"`

	Unchecked bool                   `json:"unchecked"`
	Original  string                 `json:"original"`
	Versions  map[string]noteVersion `json:"versions"`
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
	Jar     *string   `json:"jar"`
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
	if c.Jar != nil {
		if _, known := jars[*c.Jar]; !known {
			return errInvalidNote
		}
	}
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
	rows, _ := s.pool.Query(r.Context(), selectNotes+`ORDER BY created_at DESC, notes.id`, currentSession(r).personID)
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
	candidate := note{ID: content.ID, Jar: content.Jar, Title: content.Title}
	if content.Match != nil {
		candidate.Match = &match{titleRef: *content.Match}
	}
	if s.refusedAsDuplicate(w, r, candidate) {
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
	added, err := s.insertNote(r.Context(), s.pool, content, currentSession(r).personID, createdAt, nil)
	if err != nil {
		failRequest(w, r, "add a note", err)
		return
	}
	stored, err = s.findNote(r, content.ID)
	if errors.Is(err, pgx.ErrNoRows) && s.refusedAsDuplicate(w, r, candidate) {
		return
	}
	if err != nil {
		failRequest(w, r, "read the added note", err)
		return
	}
	status := http.StatusOK
	if added {
		status = http.StatusCreated
	}
	writeJSON(w, status, stored)
}

type noteVersion struct {
	Title string `json:"title"`
	Text  string `json:"text"`
}

type noteOrigin struct {
	shareID  int64
	versions map[string]noteVersion
}

type executor interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
}

func (s *server) insertNote(ctx context.Context, db executor, content newNote, authorID int64, createdAt time.Time, origin *noteOrigin) (added bool, err error) {
	var shareID *int64
	var versions map[string]noteVersion
	if origin != nil {
		shareID, versions = &origin.shareID, origin.versions
	}
	kind, titleID := content.Match.columns()
	placeName, latitude, longitude, googleID := content.Place.columns()
	created, err := db.Exec(ctx, `
		INSERT INTO notes (id, jar, title, wording, text, link, author_id, created_at, title_kind, title_id, place_name, latitude, longitude, route, google_place_id, located_at, share_id, unchecked, versions)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, CASE WHEN $15::text IS NOT NULL THEN $16::timestamptz END, $17, $18::jsonb IS NOT NULL, $18) ON CONFLICT DO NOTHING`,
		content.ID, content.Jar, content.Title, wording(content.Title), content.Text, content.Link,
		authorID, createdAt, kind, titleID, placeName, latitude, longitude, content.Route, googleID, s.config.Now(), shareID, versions)
	return created.RowsAffected() > 0, err
}

func (s *server) completeNote(ctx context.Context, db executor, content newNote, origin noteOrigin) error {
	placeName, latitude, longitude, googleID := content.Place.columns()
	completed, err := db.Exec(ctx, `
		UPDATE notes SET unchecked = unchecked OR $3::jsonb IS NOT NULL, share_id = $2,
			text = CASE WHEN versions IS NOT NULL AND $3 IS NOT NULL THEN $4 ELSE concat_ws(E'\n\n', nullif(text, ''), nullif($4, '')) END,
			versions = CASE WHEN versions IS NOT NULL THEN coalesce($3, versions) END,
			link = CASE link WHEN '' THEN $5 ELSE link END,
			place_name = CASE WHEN latitude IS NULL THEN $6 ELSE place_name END,
			latitude = CASE WHEN latitude IS NULL THEN $7 ELSE latitude END,
			longitude = CASE WHEN latitude IS NULL THEN $8 ELSE longitude END,
			google_place_id = CASE WHEN latitude IS NULL THEN $9 ELSE google_place_id END,
			located_at = CASE WHEN latitude IS NULL AND $9::text IS NOT NULL THEN $10::timestamptz ELSE located_at END
		WHERE id = $1 AND char_length(text) + char_length($4) < $11`,
		content.ID, origin.shareID, origin.versions, content.Text, content.Link, placeName, latitude, longitude, googleID, s.config.Now(), maxTextLength)
	if err == nil && completed.RowsAffected() == 0 {
		return errNoteTooLong
	}
	return err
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
	target := jars[stored.Jar]
	if change.Jar != nil {
		if stored.State != stateInJar {
			writeJSON(w, http.StatusConflict, map[string]string{"error": errNotInJar.Error()})
			return
		}
		target = jars[*change.Jar]
	}
	if !target.accepts(change.Match, change.Place, change.Route) {
		refuseNote(w, errInvalidNote)
		return
	}
	if change.Comment != nil && stored.State != stateDone {
		writeJSON(w, http.StatusConflict, map[string]string{"error": errNotDone.Error()})
		return
	}
	changed := stored
	var newWording *string
	if change.Jar != nil {
		changed.Jar = *change.Jar
		if !target.accepts(changed.Match.ref(), nil, nil) {
			changed.Match = nil
		}
	}
	if change.Title != nil {
		changed.Title = *change.Title
		newWording = new(wording(changed.Title))
	}
	if change.Match != nil {
		changed.Match = &match{titleRef: *change.Match}
	}
	held := stored.State == stateInJar || stored.State == stateOpen
	if held && (change.Jar != nil || change.Title != nil || change.Match != nil) && s.refusedAsDuplicate(w, r, changed) {
		return
	}
	if err := s.knowTitle(r.Context(), change.Match); err != nil {
		failRequest(w, r, "store the title of a note", err)
		return
	}
	kind, titleID := changed.Match.ref().columns()
	placeName, latitude, longitude, googleID := change.Place.columns()
	edited, err := s.pool.Exec(r.Context(), `
		UPDATE notes SET unchecked = false, versions = CASE WHEN $2::text IS NULL AND $4::text IS NULL THEN versions END, title = coalesce($2, title), wording = coalesce($3, wording),
			text = coalesce($4, text), link = coalesce($5, link), comment = coalesce($6, comment),
			title_kind = CASE WHEN $17 THEN $7 ELSE title_kind END, title_id = CASE WHEN $17 THEN $8 ELSE title_id END, jar = coalesce($18, jar),
			place_name = CASE WHEN $9 THEN $10 ELSE place_name END,
			latitude = CASE WHEN $9 THEN $11 ELSE latitude END,
			longitude = CASE WHEN $9 THEN $12 ELSE longitude END,
			route = CASE WHEN $13 THEN $14 ELSE route END,
			google_place_id = CASE WHEN $9 THEN $15 ELSE google_place_id END,
			located_at = CASE WHEN NOT $9 OR google_place_id = $15 THEN located_at WHEN $15::text IS NOT NULL THEN $16::timestamptz END
		WHERE id = $1 AND ($18::text IS NULL OR state = $19)`, id, change.Title, newWording, change.Text, change.Link, change.Comment, kind, titleID,
		change.NoPlace || change.Place != nil || !target.places, placeName, latitude, longitude, change.NoRoute || change.Route != nil || !target.routes, change.Route, googleID, s.config.Now(), change.Match != nil || change.Jar != nil, change.Jar, stateInJar)
	if isUniqueViolation(err) && s.refusedAsDuplicate(w, r, changed) {
		return
	}
	if err != nil {
		failRequest(w, r, "edit a note", err)
		return
	}
	if change.Jar != nil && edited.RowsAffected() == 0 {
		writeJSON(w, http.StatusConflict, map[string]string{"error": errNotInJar.Error()})
		return
	}
	if stored, err = s.findNote(r, id); err != nil {
		failRequest(w, r, "read the edited note", err)
		return
	}
	writeJSON(w, http.StatusOK, stored)
}

func (s *server) deleteExpired(ctx context.Context) error {
	if _, err := s.pool.Exec(ctx, `DELETE FROM notes WHERE state = $1 AND settled_at <= $2`, stateBinned, s.config.Now().Add(-binLimit)); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM shares WHERE settled_at IS NOT NULL AND NOT EXISTS (SELECT FROM notes WHERE share_id = shares.id)`)
	return err
}

func (s *server) findNote(r *http.Request, id pgtype.UUID) (note, error) {
	rows, _ := s.pool.Query(r.Context(), selectNotes+`WHERE notes.id = $2`, currentSession(r).personID, id)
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

func (s *server) findDuplicate(ctx context.Context, candidate note) (id pgtype.UUID, author string, err error) {
	kind, titleID := candidate.Match.ref().columns()
	err = s.pool.QueryRow(ctx, `
		SELECT notes.id, name FROM notes JOIN people ON people.id = author_id
			LEFT JOIN titles ON titles.kind = title_kind AND titles.id = title_id
		WHERE jar = $1 AND `+heldByJar+` AND notes.id <> $5 AND CASE
			WHEN $4::bigint IS NULL THEN $2 IN (wording, lower(about->>'title'), lower(about->>'originalTitle'), lower(about->'en'->>'title'))
			ELSE title_kind = $3 AND title_id = $4 END
		LIMIT 1`, candidate.Jar, wording(candidate.Title), kind, titleID, candidate.ID).Scan(&id, &author)
	if errors.Is(err, pgx.ErrNoRows) {
		return id, "", nil
	}
	return id, author, err
}

func (s *server) refusedAsDuplicate(w http.ResponseWriter, r *http.Request, candidate note) bool {
	_, author, err := s.findDuplicate(r.Context(), candidate)
	if err != nil {
		failRequest(w, r, "look for a duplicate", err)
		return true
	}
	if author == "" {
		return false
	}
	writeJSON(w, http.StatusConflict, map[string]string{"error": "duplicate", "author": author})
	return true
}
