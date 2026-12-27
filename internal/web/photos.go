package web

import (
	"bytes"
	"context"
	"errors"
	"image/jpeg"
	"io"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxPhotos          = 5
	maxPhotoBytes      = 3 << 20
	maxPhotoSide       = 2048
	photoQuality       = 85
	photoUploadTimeout = time.Minute
	photoType          = "image/jpeg"
)

var (
	errNotAPhoto     = errors.New("not a jpeg image")
	errPhotoTooLarge = errors.New("photo too large")
	errNotDone       = errors.New("not done")
	errTooManyPhotos = errors.New("too many photos")
)

type photoKey struct{ note, photo pgtype.UUID }

func photoKeyOf(r *http.Request) (photoKey, error) {
	var key photoKey
	return key, errors.Join(key.note.Scan(r.PathValue("id")), key.photo.Scan(r.PathValue("photo")))
}

func (s *server) addPhoto(w http.ResponseWriter, r *http.Request) {
	key, err := photoKeyOf(r)
	if err != nil {
		refuseUnknownNote(w)
		return
	}
	deadline := time.Now().Add(photoUploadTimeout)
	connection := http.NewResponseController(w)
	if err := errors.Join(connection.SetReadDeadline(deadline), connection.SetWriteDeadline(deadline)); err != nil {
		failRequest(w, r, "allow more time for a photo", err)
		return
	}
	image, err := readPhoto(http.MaxBytesReader(w, r.Body, maxPhotoBytes))
	if err != nil {
		status := http.StatusUnsupportedMediaType
		if errors.Is(err, errPhotoTooLarge) {
			status = http.StatusRequestEntityTooLarge
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	err = pgx.BeginFunc(r.Context(), s.pool, func(tx pgx.Tx) error { return storePhoto(r.Context(), tx, key, image) })
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		refuseUnknownNote(w)
	case errors.Is(err, errNotDone), errors.Is(err, errTooManyPhotos):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case err != nil:
		failRequest(w, r, "store a photo", err)
	default:
		s.answerWithNote(w, r, key.note)
	}
}

func readPhoto(body io.Reader) ([]byte, error) {
	sent, err := io.ReadAll(body)
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return nil, errPhotoTooLarge
	}
	if err != nil {
		return nil, errNotAPhoto
	}
	size, err := jpeg.DecodeConfig(bytes.NewReader(sent))
	if err != nil {
		return nil, errNotAPhoto
	}
	if size.Width > maxPhotoSide || size.Height > maxPhotoSide {
		return nil, errPhotoTooLarge
	}
	picture, err := jpeg.Decode(bytes.NewReader(sent))
	if err != nil {
		return nil, errNotAPhoto
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, picture, &jpeg.Options{Quality: photoQuality}); err != nil {
		return nil, errNotAPhoto
	}
	return encoded.Bytes(), nil
}

func storePhoto(ctx context.Context, tx pgx.Tx, key photoKey, image []byte) error {
	var state string
	if err := tx.QueryRow(ctx, `SELECT state FROM notes WHERE id = $1 FOR UPDATE`, key.note).Scan(&state); err != nil {
		return err
	}
	if state != stateDone {
		return errNotDone
	}
	var others int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM photos WHERE note_id = $1 AND id <> $2`, key.note, key.photo).Scan(&others); err != nil {
		return err
	}
	if others >= maxPhotos {
		return errTooManyPhotos
	}
	_, err := tx.Exec(ctx, `INSERT INTO photos (note_id, id, image) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, key.note, key.photo, image)
	return err
}

func (s *server) showPhoto(w http.ResponseWriter, r *http.Request) {
	key, err := photoKeyOf(r)
	if err != nil {
		refuseUnknownNote(w)
		return
	}
	var image []byte
	err = s.pool.QueryRow(r.Context(), `SELECT image FROM photos WHERE note_id = $1 AND id = $2`, key.note, key.photo).Scan(&image)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "read a photo", err)
		return
	}
	w.Header().Set("Content-Type", photoType)
	_, _ = w.Write(image)
}

func (s *server) deletePhoto(w http.ResponseWriter, r *http.Request) {
	key, err := photoKeyOf(r)
	if err != nil {
		refuseUnknownNote(w)
		return
	}
	if _, err := s.pool.Exec(r.Context(), `DELETE FROM photos WHERE note_id = $1 AND id = $2`, key.note, key.photo); err != nil {
		failRequest(w, r, "delete a photo", err)
		return
	}
	s.answerWithNote(w, r, key.note)
}

func (s *server) answerWithNote(w http.ResponseWriter, r *http.Request, id pgtype.UUID) {
	stored, err := s.findNote(r, id)
	if errors.Is(err, pgx.ErrNoRows) {
		refuseUnknownNote(w)
		return
	}
	if err != nil {
		failRequest(w, r, "read the note of a photo", err)
		return
	}
	writeJSON(w, http.StatusOK, stored)
}
