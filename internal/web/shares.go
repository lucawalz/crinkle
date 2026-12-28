package web

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"image"
	_ "image/png"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const (
	maxScreenshots      = 4
	maxScreenshotBytes  = 10 << 20
	maxScreenshotPixels = 8 << 20
	maxShareBytes       = 2*maxScreenshots*maxScreenshotBytes + maxNoteBytes
	maxSharesPerDay     = 100
	shareDay            = 24 * time.Hour

	shareTextField       = "text"
	shareScreenshotField = "screenshot"
	bearerPrefix         = "Bearer "
	linkEnd              = `.,;:!?)]}'"`
	instagramSharePath   = "share/"
)

var (
	errEmptyShare         = errors.New("empty share")
	errShareTooLarge      = errors.New("share too large")
	errNotAScreenshot     = errors.New("not a jpeg or png image")
	errTooManyScreenshots = errors.New("too many screenshots")
	errTooManyShares      = errors.New("too many shares")
	errSourceFound        = errors.New("source found")

	webLink  = regexp.MustCompile(`(?i)https?://\S+`)
	reelLink = regexp.MustCompile(`(?i)^https?://(?:www\.|m\.)?instagram\.com/([\w.]+/)?(?:reels?|p|tv)/((?-i)[\w-]+)`)
)

type shareAnswer struct{ english, german string }

var (
	shareSaved    = shareAnswer{"Saved in Crinkle.", "In Crinkle gespeichert."}
	shareRepeated = shareAnswer{"Already in Crinkle, added by ", "Schon in Crinkle, hinzugefügt von "}
	shareFailed   = shareAnswer{"Crinkle could not save this. Please try again.", "Crinkle konnte das nicht speichern. Versuch es bitte noch einmal."}
	shareUnknown  = shareAnswer{"This iPhone can no longer share to Crinkle. Set up sharing again in Crinkle.", "Dieses iPhone darf nicht mehr mit Crinkle teilen. Richte das Teilen in Crinkle neu ein."}

	shareRefusals = []struct {
		reason error
		status int
		answer shareAnswer
	}{
		{errEmptyShare, http.StatusBadRequest, shareAnswer{"There was nothing to save.", "Da war nichts zum Speichern dabei."}},
		{errShareTooLarge, http.StatusRequestEntityTooLarge, shareAnswer{"That is too large for Crinkle.", "Das ist zu groß für Crinkle."}},
		{errNotAScreenshot, http.StatusUnsupportedMediaType, shareAnswer{"Crinkle cannot read this picture.", "Crinkle kann dieses Bild nicht lesen."}},
		{errTooManyScreenshots, http.StatusBadRequest, shareAnswer{"Please share at most four pictures at once.", "Bitte teile höchstens vier Bilder auf einmal."}},
		{errTooManyShares, http.StatusTooManyRequests, shareAnswer{"That is enough for today. Please share again tomorrow.", "Das reicht für heute. Teile morgen wieder etwas."}},
	}
)

type share struct {
	text, link  string
	language    string
	screenshots [][]byte
}

type sharer struct {
	personID int64
	hash     []byte
}

func (s *server) createShareKey(w http.ResponseWriter, r *http.Request) {
	key := rand.Text()
	if _, err := s.pool.Exec(r.Context(), `
		INSERT INTO share_keys (person_id, token_hash, created_at) VALUES ($1, $2, $3)
		ON CONFLICT (person_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at`,
		currentSession(r).personID, hashToken(key), s.config.Now()); err != nil {
		failRequest(w, r, "create a share key", err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]string{"key": key})
}

func (s *server) receiveShare(w http.ResponseWriter, r *http.Request) {
	from, err := s.findSharer(r)
	if errors.Is(err, pgx.ErrNoRows) {
		answerShare(w, r, http.StatusUnauthorized, shareUnknown, "")
		return
	}
	if err != nil {
		failShare(w, r, "look up a share key", err)
		return
	}
	deadline := time.Now().Add(photoUploadTimeout)
	connection := http.NewResponseController(w)
	if err := errors.Join(connection.SetReadDeadline(deadline), connection.SetWriteDeadline(deadline.Add(apiTimeout))); err != nil {
		failShare(w, r, "allow more time for a share", err)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxShareBytes)
	received, err := s.readShare(r)
	if err != nil {
		refuseShare(w, r, "read a share", err)
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), apiTimeout)
	defer cancel()
	received.language = languageOf(r)
	knownFrom, err := s.storeShare(ctx, from, received)
	switch {
	case err != nil:
		refuseShare(w, r, "store a share", err)
	case knownFrom != "":
		firstName, _, _ := strings.Cut(knownFrom, " ")
		answerShare(w, r, http.StatusOK, shareRepeated, firstName+".")
	default:
		s.announceShare()
		answerShare(w, r, http.StatusCreated, shareSaved, "")
	}
}

func (s *server) findSharer(r *http.Request) (sharer, error) {
	key, found := strings.CutPrefix(r.Header.Get("Authorization"), bearerPrefix)
	if !found {
		return sharer{}, pgx.ErrNoRows
	}
	ctx, cancel := context.WithTimeout(r.Context(), apiTimeout)
	defer cancel()
	from := sharer{hash: hashToken(strings.TrimSpace(key))}
	var email string
	err := s.pool.QueryRow(ctx, `
		SELECT person_id, email FROM share_keys JOIN people ON people.id = person_id
		WHERE token_hash = $1`, from.hash).Scan(&from.personID, &email)
	if err == nil && !s.allowed[email] {
		err = pgx.ErrNoRows
	}
	return from, err
}

func (s *server) readShare(r *http.Request) (share, error) {
	var received share
	parts, err := r.MultipartReader()
	if errors.Is(err, http.ErrNotMultipart) {
		if err := r.ParseForm(); err != nil {
			return received, unreadable(err)
		}
		received.text = cleanShareText(r.PostForm.Get(shareTextField))
		for encoded := range strings.Lines(r.PostForm.Get(shareScreenshotField)) {
			sent, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(strings.TrimSpace(encoded), " ", "+"))
			if err != nil {
				return received, errNotAScreenshot
			}
			if err := s.addScreenshot(&received, sent); err != nil {
				return received, err
			}
		}
		return received.withLink()
	}
	if err != nil {
		return received, errEmptyShare
	}
	for {
		part, err := parts.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return received, unreadable(err)
		}
		switch part.FormName() {
		case shareTextField:
			sent, err := readPart(part, maxNoteBytes)
			if err != nil {
				return received, err
			}
			received.text = cleanShareText(string(sent))
		case shareScreenshotField:
			sent, err := readPart(part, maxScreenshotBytes)
			if err != nil {
				return received, err
			}
			if err := s.addScreenshot(&received, sent); err != nil {
				return received, err
			}
		}
	}
	return received.withLink()
}

func (s *server) addScreenshot(received *share, sent []byte) error {
	switch {
	case len(sent) == 0:
		return nil
	case len(sent) > maxScreenshotBytes:
		return errShareTooLarge
	case len(received.screenshots) == maxScreenshots:
		return errTooManyScreenshots
	}
	screenshot, err := s.encodeScreenshot(sent)
	if err != nil {
		return err
	}
	received.screenshots = append(received.screenshots, screenshot)
	return nil
}

func cleanShareText(sent string) string {
	return strings.TrimSpace(strings.ToValidUTF8(strings.ReplaceAll(sent, nullCharacter, ""), ""))
}

func (received share) withLink() (share, error) {
	if received.text == "" && len(received.screenshots) == 0 {
		return received, errEmptyShare
	}
	received.link = strings.TrimRight(webLink.FindString(received.text), linkEnd)
	if received.link == received.text {
		received.text = ""
	}
	if utf8.RuneCountInString(received.text) > maxTextLength || utf8.RuneCountInString(received.link) > maxLinkLength {
		return received, errShareTooLarge
	}
	return received, nil
}

func readPart(part *multipart.Part, limit int64) ([]byte, error) {
	sent, err := io.ReadAll(io.LimitReader(part, limit+1))
	if err != nil {
		return nil, unreadable(err)
	}
	if int64(len(sent)) > limit {
		return nil, errShareTooLarge
	}
	return sent, nil
}

func unreadable(err error) error {
	if _, tooLarge := errors.AsType[*http.MaxBytesError](err); tooLarge {
		return errShareTooLarge
	}
	return err
}

func (s *server) encodeScreenshot(sent []byte) ([]byte, error) {
	s.decoding.Lock()
	defer s.decoding.Unlock()
	size, _, err := image.DecodeConfig(bytes.NewReader(sent))
	if err != nil {
		return nil, errNotAScreenshot
	}
	if int64(size.Width)*int64(size.Height) > maxScreenshotPixels {
		return nil, errShareTooLarge
	}
	picture, _, err := image.Decode(bytes.NewReader(sent))
	if err != nil {
		return nil, errNotAScreenshot
	}
	return encodePicture(picture)
}

func (s *server) storeShare(ctx context.Context, from sharer, received share) (knownFrom string, err error) {
	source := sourceOf(received.link)
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var current bool
		if err := tx.QueryRow(ctx, `SELECT token_hash = $2 FROM share_keys WHERE person_id = $1 FOR UPDATE`, from.personID, from.hash).Scan(&current); err != nil {
			return err
		}
		if !current {
			return pgx.ErrNoRows
		}
		if source != "" {
			if knownFrom, err = findSource(ctx, tx, source); err != nil || knownFrom != "" {
				return err
			}
		}
		now := s.config.Now()
		var today int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM shares WHERE author_id = $1 AND created_at > $2`, from.personID, now.Add(-shareDay)).Scan(&today); err != nil {
			return err
		}
		if today >= maxSharesPerDay {
			return errTooManyShares
		}
		var id int64
		err := tx.QueryRow(ctx, `
			INSERT INTO shares (author_id, created_at, text, link, source, language, next_reading_at) VALUES ($1, $2, $3, $4, nullif($5, ''), $6, $2)
			ON CONFLICT (source) WHERE settled_at IS NULL DO NOTHING RETURNING id`, from.personID, now, received.text, received.link, source, received.language).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			knownFrom, err = findSource(ctx, tx, source)
			return err
		}
		if err != nil {
			return err
		}
		for _, screenshot := range received.screenshots {
			if _, err := tx.Exec(ctx, `INSERT INTO screenshots (share_id, image) VALUES ($1, $2)`, id, screenshot); err != nil {
				return err
			}
		}
		return nil
	})
	return knownFrom, err
}

func findSource(ctx context.Context, tx pgx.Tx, source string) (author string, err error) {
	var link string
	rows, _ := tx.Query(ctx, `
		SELECT link, name FROM shares JOIN people ON people.id = author_id WHERE source = $1 AND settled_at IS NULL
		UNION ALL
		SELECT link, name FROM notes JOIN people ON people.id = author_id WHERE link <> '' AND `+heldByJar, source)
	_, err = pgx.ForEachRow(rows, []any{&link, &author}, func() error {
		if sourceOf(link) == source {
			return errSourceFound
		}
		return nil
	})
	if errors.Is(err, errSourceFound) {
		return author, nil
	}
	return "", err
}

func sourceOf(link string) string {
	link = strings.TrimSpace(link)
	if reel := reelLink.FindStringSubmatch(link); reel != nil && !strings.EqualFold(reel[1], instagramSharePath) {
		return instagramSource + reel[2]
	}
	return link
}

func refuseShare(w http.ResponseWriter, r *http.Request, step string, err error) {
	if errors.Is(err, pgx.ErrNoRows) {
		answerShare(w, r, http.StatusUnauthorized, shareUnknown, "")
		return
	}
	for _, refusal := range shareRefusals {
		if errors.Is(err, refusal.reason) {
			answerShare(w, r, refusal.status, refusal.answer, "")
			return
		}
	}
	failShare(w, r, step, err)
}

func languageOf(r *http.Request) string {
	if strings.HasPrefix(strings.ToLower(r.Header.Get("Accept-Language")), inGerman) {
		return inGerman
	}
	return inEnglish
}

func answerShare(w http.ResponseWriter, r *http.Request, status int, answer shareAnswer, detail string) {
	sentence := answer.english
	if languageOf(r) == inGerman {
		sentence = answer.german
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, sentence+detail)
}

func failShare(w http.ResponseWriter, r *http.Request, step string, err error) {
	slog.ErrorContext(r.Context(), "request failed", "step", step, "error", err)
	answerShare(w, r, http.StatusInternalServerError, shareFailed, "")
}
