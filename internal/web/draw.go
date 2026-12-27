package web

import (
	"encoding/json"
	"errors"
	"net/http"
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

	heldByJar = `state IN ('jar', 'open')`

	maxStateBytes  = 1 << 10
	eveningEndHour = 4
)

var (
	allowedBefore = map[string][]string{
		stateInJar:  {stateOpen, stateBinned},
		stateOpen:   {stateInJar},
		stateDone:   {stateInJar, stateOpen},
		stateBinned: {stateInJar, stateOpen},
	}

	berlin = loadZone("Europe/Berlin")

	errEmptyJar = errors.New("empty jar")
	errNoRedraw = errors.New("no redraw left")
)

func (s *server) drawNote(w http.ResponseWriter, r *http.Request) {
	jar := r.PathValue("jar")
	if !jars[jar] {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown jar"})
		return
	}
	drawn, err := s.openNote(r, jar)
	if errors.Is(err, errEmptyJar) || errors.Is(err, errNoRedraw) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		failRequest(w, r, "draw a note", err)
		return
	}
	writeJSON(w, http.StatusOK, drawn)
}

func (s *server) openNote(r *http.Request, jar string) (note, error) {
	for {
		opened, err := s.unfoldOpen(r, `jar = $1`, jar)
		if !errors.Is(err, pgx.ErrNoRows) {
			return opened, err
		}
		err = s.drawFrom(r, jar)
		if err != nil && !isUniqueViolation(err) {
			return note{}, err
		}
	}
}

func (s *server) unfoldOpen(r *http.Request, which string, key any) (note, error) {
	var id pgtype.UUID
	err := s.pool.QueryRow(r.Context(), `SELECT id FROM notes WHERE state = 'open' AND `+which, key).Scan(&id)
	if err != nil {
		return note{}, err
	}
	_, err = s.pool.Exec(r.Context(), `
		UPDATE notes SET unfolded_by = array_append(unfolded_by, $2)
		WHERE id = $1 AND state = 'open' AND NOT $2 = ANY (unfolded_by)`, id, currentSession(r).personID)
	if err != nil {
		return note{}, err
	}
	seen, err := s.findNote(r, id)
	if err == nil && seen.State != stateOpen {
		return note{}, pgx.ErrNoRows
	}
	return seen, err
}

func (s *server) drawFrom(r *http.Request, jar string) error {
	ctx, person, evening := r.Context(), currentSession(r).personID, s.eveningStart()
	var redraw, used bool
	err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (SELECT FROM notes WHERE jar = $1 AND put_back_at >= $2),
			EXISTS (SELECT FROM redraws WHERE jar = $1 AND evening = $2 AND person_id = $3)`,
		jar, evening, person).Scan(&redraw, &used)
	if err != nil {
		return err
	}
	rows, _ := s.pool.Query(ctx, `
		SELECT id FROM notes WHERE jar = $1 AND state = 'jar' AND (put_back_at IS NULL OR put_back_at < $2
			OR put_back_at < (SELECT max(put_back_at) FROM notes WHERE jar = $1))
		ORDER BY id`, jar, evening)
	eligible, err := pgx.CollectRows(rows, pgx.RowTo[pgtype.UUID])
	if err != nil {
		return err
	}
	if len(eligible) == 0 {
		return errEmptyJar
	}
	if redraw && used {
		return errNoRedraw
	}
	picked := eligible[s.config.Random(len(eligible))]
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		opened, err := tx.Exec(ctx, `UPDATE notes SET state = 'open', unfolded_by = ARRAY[$2::bigint] WHERE id = $1 AND state = 'jar'`, picked, person)
		if err != nil || opened.RowsAffected() == 0 || !redraw {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO redraws (person_id, jar, evening) VALUES ($1, $2, $3)`, person, jar, evening)
		return err
	})
}

func (s *server) unfoldNote(w http.ResponseWriter, r *http.Request) {
	var id pgtype.UUID
	if err := id.Scan(r.PathValue("id")); err != nil {
		refuseUnknownNote(w)
		return
	}
	seen, err := s.unfoldOpen(r, `id = $1`, id)
	if errors.Is(err, pgx.ErrNoRows) {
		_, err = s.findNote(r, id)
		if errors.Is(err, pgx.ErrNoRows) {
			refuseUnknownNote(w)
			return
		}
		if err == nil {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "already settled"})
			return
		}
	}
	if err != nil {
		failRequest(w, r, "unfold a note", err)
		return
	}
	writeJSON(w, http.StatusOK, seen)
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
	if stored.State == stateBinned && wanted.State == stateInJar && s.refusedAsDuplicate(w, r, stored) {
		return
	}
	_, err = s.pool.Exec(r.Context(), `
		UPDATE notes SET state = $2, unfolded_by = NULL,
			settled_at = CASE WHEN $2 IN ('done', 'binned') THEN $5::timestamptz END,
			put_back_at = CASE WHEN state = 'open' AND $2 = 'jar' THEN $5 ELSE put_back_at END
		WHERE id = $1 AND state = $3 AND state = ANY ($4)`,
		id, wanted.State, wanted.From, allowedBefore[wanted.State], s.config.Now())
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
	if stored, err = s.findNote(r, id); err != nil {
		failRequest(w, r, "read the settled note", err)
		return
	}
	if stored.State != wanted.State {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "already settled"})
		return
	}
	writeJSON(w, http.StatusOK, stored)
}
