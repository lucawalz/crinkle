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
	allowedBefore = map[string][]string{
		stateInJar:  {stateOpen, stateBinned},
		stateDone:   {stateInJar, stateOpen},
		stateBinned: {stateInJar, stateOpen},
	}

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
		From  string `json:"from"`
		State string `json:"state"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxStateBytes)).Decode(&wanted); err != nil || allowedBefore[wanted.State] == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid state"})
		return
	}
	if err := s.emptyBin(r.Context()); err != nil {
		failRequest(w, r, "empty the bin", err)
		return
	}
	_, settleErr := s.pool.Exec(r.Context(), `
		UPDATE notes SET state = $2, settled_at = CASE WHEN $2 = $5 THEN NULL ELSE $6::timestamptz END
		WHERE id = $1 AND state = $3 AND state = ANY ($4)`,
		id, wanted.State, wanted.From, allowedBefore[wanted.State], stateInJar, s.config.Now())
	var conflict *pgconn.PgError
	duplicate := errors.As(settleErr, &conflict) && conflict.Code == uniqueViolation
	if settleErr != nil && !duplicate {
		failRequest(w, r, "settle a note", settleErr)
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
	if duplicate {
		s.refuseDuplicate(w, r, stored.Jar, stored.Title)
		return
	}
	if stored.State != wanted.State {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "already settled"})
		return
	}
	writeJSON(w, http.StatusOK, stored)
}
