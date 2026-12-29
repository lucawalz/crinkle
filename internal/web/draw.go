package web

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"time"
	_ "time/tzdata"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	stateInJar  = "jar"
	stateOpen   = "open"
	stateDone   = "done"
	stateBinned = "binned"

	isInJar   = `state = '` + stateInJar + `'`
	isOpen    = `state = '` + stateOpen + `'`
	heldByJar = `(` + isInJar + ` OR ` + isOpen + `)`
	isResting = `(` + isInJar + ` AND coalesce(put_back_at >= $1::timestamptz
		AND put_back_at = (SELECT max(put_back_at) FROM notes AS others WHERE others.jar = notes.jar), false))`

	maxStateBytes  = 1 << 10
	eveningEndHour = 4
)

var (
	allowedBefore = map[string][]string{
		stateInJar:  {stateOpen, stateDone, stateBinned},
		stateOpen:   {stateInJar},
		stateDone:   {stateInJar, stateOpen},
		stateBinned: {stateInJar, stateOpen},
	}

	berlin = loadZone("Europe/Berlin")

	errEmptyJar       = errors.New("empty jar")
	errNothingStreams = errors.New("nothing streams")
)

type drawable struct {
	ID      pgtype.UUID
	Streams bool
	Open    bool
	Wanted  bool
	Resting bool
}

func (s *server) drawNote(w http.ResponseWriter, r *http.Request) {
	jar := r.PathValue("jar")
	if _, known := jars[jar]; !known {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown jar"})
		return
	}
	drawn, err := s.openNote(r, jar, r.URL.Query().Get("streaming") == "true", r.URL.Query().Get("author"))
	if errors.Is(err, errEmptyJar) || errors.Is(err, errNothingStreams) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		failRequest(w, r, "draw a note", err)
		return
	}
	writeJSON(w, http.StatusOK, drawn)
}

func (s *server) openNote(r *http.Request, jar string, streamingOnly bool, author string) (note, error) {
	for {
		var id pgtype.UUID
		err := s.pool.QueryRow(r.Context(), `SELECT id FROM notes WHERE jar = $1 AND `+isOpen, jar).Scan(&id)
		if err == nil {
			opened, err := s.findNote(r, id)
			if err != nil || opened.State == stateOpen {
				return opened, err
			}
			continue
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return note{}, err
		}
		err = s.drawFrom(r, jar, streamingOnly, author)
		if err != nil && !isUniqueViolation(err) {
			return note{}, err
		}
	}
}

func (s *server) unfoldFor(r *http.Request, id pgtype.UUID) (note, error) {
	_, err := s.pool.Exec(r.Context(), `
		UPDATE notes SET unfolded_by = array_append(unfolded_by, $2)
		WHERE id = $1 AND `+isOpen+` AND NOT $2 = ANY (unfolded_by)`, id, currentSession(r).personID)
	if err != nil {
		return note{}, err
	}
	return s.findNote(r, id)
}

func (s *server) drawFrom(r *http.Request, jar string, streamingOnly bool, author string) error {
	ctx := r.Context()
	rows, _ := s.pool.Query(ctx, `
		SELECT notes.id, about #>> '{streaming,services,0}' IS NOT NULL, `+isOpen+`, people.name = $3, `+isResting+`
		FROM notes JOIN people ON people.id = author_id
			LEFT JOIN titles ON titles.kind = title_kind AND titles.id = title_id
		WHERE jar = $2 AND `+heldByJar+`
		ORDER BY notes.id`, s.eveningStart(), jar, author)
	eligible, err := pgx.CollectRows(rows, pgx.RowToStructByPos[drawable])
	if err != nil {
		return err
	}
	if slices.ContainsFunc(eligible, func(each drawable) bool { return each.Open }) {
		return nil
	}
	if len(eligible) == 0 {
		return errEmptyJar
	}
	if streamingOnly {
		eligible = slices.DeleteFunc(eligible, func(each drawable) bool { return !each.Streams })
	}
	if len(eligible) == 0 {
		return errNothingStreams
	}
	eligible = preferring(eligible, func(each drawable) bool { return !each.Resting })
	eligible = preferring(eligible, func(each drawable) bool { return each.Wanted })
	picked := eligible[s.config.Random(len(eligible))].ID
	_, err = s.pool.Exec(ctx, `UPDATE notes SET state = $2, unfolded_by = '{}' WHERE id = $1 AND `+isInJar, picked, stateOpen)
	return err
}

func preferring(eligible []drawable, better func(drawable) bool) []drawable {
	if !slices.ContainsFunc(eligible, better) {
		return eligible
	}
	return slices.DeleteFunc(eligible, func(each drawable) bool { return !better(each) })
}

func (s *server) unfoldNote(w http.ResponseWriter, r *http.Request) {
	var id pgtype.UUID
	if err := id.Scan(r.PathValue("id")); err != nil {
		refuseUnknownNote(w)
		return
	}
	seen, err := s.unfoldFor(r, id)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "unfold a note", err)
		return
	}
	if seen.State != stateOpen {
		refuseSettled(w)
		return
	}
	writeJSON(w, http.StatusOK, seen)
}

func refuseSettled(w http.ResponseWriter) {
	writeJSON(w, http.StatusConflict, map[string]string{"error": "already settled"})
}

func (s *server) eveningStart() time.Time {
	local := s.config.Now().In(berlin)
	if local.Hour() < eveningEndHour {
		local = local.AddDate(0, 0, -1)
	}
	return time.Date(local.Year(), local.Month(), local.Day(), eveningEndHour, 0, 0, 0, berlin)
}

func loadZone(name string) *time.Location {
	zone, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return zone
}

func (s *server) settleNote(w http.ResponseWriter, r *http.Request) {
	var id pgtype.UUID
	if err := id.Scan(r.PathValue("id")); err != nil {
		refuseUnknownNote(w)
		return
	}
	var wanted struct {
		From  string `json:"from"`
		State string `json:"state"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxStateBytes)).Decode(&wanted); err != nil || allowedBefore[wanted.State] == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid state"})
		return
	}
	if err := s.deleteExpired(r.Context()); err != nil {
		failRequest(w, r, "delete expired notes", err)
		return
	}
	stored, err := s.findNote(r, id)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "find the note to settle", err)
		return
	}
	if (stored.State == stateDone || stored.State == stateBinned) && wanted.State == stateInJar && s.refusedAsDuplicate(w, r, stored) {
		return
	}
	_, err = s.pool.Exec(r.Context(), `
		UPDATE notes SET state = $2, unfolded_by = NULL,
			settled_at = CASE WHEN $2 = ANY ($6) THEN $5::timestamptz END,
			put_back_at = CASE WHEN `+isOpen+` AND $2 = $7 THEN $5 ELSE put_back_at END
		WHERE id = $1 AND state = $3 AND state = ANY ($4)`,
		id, wanted.State, wanted.From, allowedBefore[wanted.State], s.config.Now(), []string{stateDone, stateBinned}, stateInJar)
	if isUniqueViolation(err) && wanted.State == stateOpen {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "another note is open"})
		return
	}
	if isUniqueViolation(err) && s.refusedAsDuplicate(w, r, stored) {
		return
	}
	if err != nil {
		failRequest(w, r, "settle a note", err)
		return
	}
	if wanted.State == stateOpen {
		stored, err = s.unfoldFor(r, id)
	} else {
		stored, err = s.findNote(r, id)
	}
	if err != nil {
		failRequest(w, r, "read the settled note", err)
		return
	}
	if stored.State != wanted.State {
		refuseSettled(w)
		return
	}
	writeJSON(w, http.StatusOK, stored)
}
