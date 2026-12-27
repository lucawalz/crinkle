package web

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	stateInJar  = "jar"
	stateOpen   = "open"
	stateDone   = "done"
	stateBinned = "binned"

	heldByJar = `state IN ('jar', 'open')`

	maxStateBytes = 1 << 10
)

var (
	outcomes = map[string]bool{stateInJar: true, stateDone: true, stateBinned: true}

	errEmptyJar = errors.New("empty jar")
)

type drawable struct {
	ID   pgtype.UUID
	Open bool
}

func (s *server) drawNote(w http.ResponseWriter, r *http.Request) {
	jar := r.PathValue("jar")
	if !jars[jar] {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown jar"})
		return
	}
	drawn, err := s.openNote(r.Context(), jar)
	if errors.Is(err, errEmptyJar) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		failRequest(w, r, "draw a note", err)
		return
	}
	writeJSON(w, http.StatusOK, drawn)
}

func (s *server) openNote(ctx context.Context, jar string) (note, error) {
	for {
		rows, _ := s.pool.Query(ctx, `
			SELECT id, state = $2 FROM notes WHERE jar = $1 AND `+heldByJar+`
			ORDER BY state = $2 DESC, id`, jar, stateOpen)
		eligible, err := pgx.CollectRows(rows, pgx.RowToStructByPos[drawable])
		if err != nil {
			return note{}, err
		}
		if len(eligible) == 0 {
			return note{}, errEmptyJar
		}
		picked := eligible[0]
		if !picked.Open {
			picked = eligible[s.config.Random(len(eligible))]
			_, err = s.pool.Exec(ctx, `UPDATE notes SET state = $2 WHERE id = $1 AND state = $3`, picked.ID, stateOpen, stateInJar)
		}
		var conflict *pgconn.PgError
		if errors.As(err, &conflict) && conflict.Code == uniqueViolation {
			continue
		}
		if err != nil {
			return note{}, err
		}
		drawn, err := s.findNote(ctx, picked.ID)
		if err != nil || drawn.State == stateOpen {
			return drawn, err
		}
	}
}

func (s *server) settleNote(w http.ResponseWriter, r *http.Request) {
	var id pgtype.UUID
	if err := id.Scan(r.PathValue("id")); err != nil {
		refuseUnknownNote(w)
		return
	}
	var wanted struct {
		State string `json:"state"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxStateBytes)).Decode(&wanted); err != nil || !outcomes[wanted.State] {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid state"})
		return
	}
	_, err := s.pool.Exec(r.Context(), `
		UPDATE notes SET state = $2, settled_at = CASE WHEN $2 = $4 THEN NULL ELSE $5::timestamptz END
		WHERE id = $1 AND state = $3`, id, wanted.State, stateOpen, stateInJar, s.config.Now())
	if err != nil {
		failRequest(w, r, "settle a note", err)
		return
	}
	stored, err := s.findNote(r.Context(), id)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "read the settled note", err)
		return
	}
	if stored.State != wanted.State {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "not open"})
		return
	}
	writeJSON(w, http.StatusOK, stored)
}
