package web_test

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	reel        = "https://www.instagram.com/reel/AbC-12_x"
	savedAnswer = "Saved in Crinkle."
	alexHadIt   = "Already in Crinkle, added by Alex."
)

type sent struct{ name, content string }

func (p *phone) shareKey() string {
	p.t.Helper()
	response, body := p.send(http.MethodPost, "/api/share-key")
	var created struct{ Key string }
	if err := json.Unmarshal([]byte(body), &created); response.StatusCode != http.StatusCreated || err != nil || created.Key == "" {
		p.t.Fatalf("got %d %q, want a share key", response.StatusCode, body)
	}
	return created.Key
}

func (w *world) share(key, language string, parts ...sent) (int, string) {
	w.t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	for _, part := range parts {
		to, err := form.CreateFormField(part.name)
		if part.name == "screenshot" {
			to, err = form.CreateFormFile(part.name, "screenshot.png")
		}
		if err != nil {
			w.t.Fatal(err)
		}
		if _, err := to.Write([]byte(part.content)); err != nil {
			w.t.Fatal(err)
		}
	}
	if err := form.Close(); err != nil {
		w.t.Fatal(err)
	}
	response, answer := w.phone().sendBody(http.MethodPost, "/api/shares", body.String(),
		"Authorization", "Bearer "+key, "Accept-Language", language, "Content-Type", form.FormDataContentType())
	return response.StatusCode, answer
}

func (w *world) wantAnswer(key, text string, status int, answer string) {
	w.t.Helper()
	if got, body := w.share(key, "en-GB", sent{"text", text}); got != status || body != answer {
		w.t.Errorf("sharing %.60q: got %d %q, want %d %q", text, got, body, status, answer)
	}
}

func (w *world) count(table string) int {
	w.t.Helper()
	var rows int
	if err := w.pool.QueryRow(w.t.Context(), "SELECT count(*) FROM "+table).Scan(&rows); err != nil {
		w.t.Fatal(err)
	}
	return rows
}

func TestAShareIsSavedWhileEverythingOutsideIsDown(t *testing.T) {
	w, first, _ := couple(t)
	key := first.shareKey()
	w.tmdb.url, w.books.url, w.places.url = "http://127.0.0.1:1", "http://127.0.0.1:1", "http://127.0.0.1:1"
	w.start(alex.email, robin.email)
	w.wantAnswer(key, reel, http.StatusCreated, savedAnswer)
	w.wantAnswer(key, "Lampionfest im Hafen (https://example.com/fest).", http.StatusCreated, savedAnswer)
	var link, text string
	if err := w.pool.QueryRow(t.Context(), `SELECT link, text FROM shares ORDER BY id DESC LIMIT 1`).Scan(&link, &text); err != nil {
		t.Fatal(err)
	}
	if link != "https://example.com/fest" || !strings.HasPrefix(text, "Lampionfest") {
		t.Errorf("got the link %q and the text %q", link, text)
	}
}

func TestAnIPhoneSendsPlainTextAsASimpleForm(t *testing.T) {
	w, first, _ := couple(t)
	key := first.shareKey()
	for _, share := range []struct {
		text   string
		status int
		answer string
	}{
		{reel + "?igsh=lantern", http.StatusCreated, savedAnswer},
		{"", http.StatusBadRequest, "There was nothing to save."},
		{strings.Repeat("ü", 20_001), http.StatusRequestEntityTooLarge, "That is too large for Crinkle."},
	} {
		response, answer := w.phone().sendBody(http.MethodPost, "/api/shares", url.Values{"text": {share.text}}.Encode(),
			"Authorization", "Bearer "+key, "Accept-Language", "en-GB", "Content-Type", "application/x-www-form-urlencoded")
		if response.StatusCode != share.status || answer != share.answer {
			t.Errorf("sharing %.40q: got %d %q, want %d %q", share.text, response.StatusCode, answer, share.status, share.answer)
		}
	}
	var link string
	if err := w.pool.QueryRow(t.Context(), `SELECT link FROM shares`).Scan(&link); err != nil || !strings.HasPrefix(link, reel) {
		t.Errorf("got the link %q and %v", link, err)
	}
}

func TestOnlyTheOwnerOfAShareKeyIsToldThatItExists(t *testing.T) {
	_, first, second := couple(t)
	key := first.shareKey()
	for phone, want := range map[*phone]string{first: `"hasKey":true`, second: `"hasKey":false`} {
		if _, body := phone.send(http.MethodGet, "/api/me"); !strings.Contains(body, want) || strings.Contains(body, key) {
			t.Errorf("got %q, want %s and no key", body, want)
		}
	}
}

func TestAShareKeyAddsAndDoesNothingElse(t *testing.T) {
	w, first, _ := couple(t)
	bearer := "Bearer " + first.shareKey()
	for _, request := range [][2]string{
		{http.MethodGet, "/api/me"}, {http.MethodGet, "/api/notes"}, {http.MethodPost, "/api/notes"}, {http.MethodGet, "/api/shares"},
		{http.MethodDelete, "/api/shares"}, {http.MethodPost, "/api/share-key"}, {http.MethodPost, "/api/sign-out-others"},
	} {
		if response, _ := w.phone().send(request[0], request[1], "Authorization", bearer); response.StatusCode != http.StatusUnauthorized {
			t.Errorf("%v: got %d, want 401", request, response.StatusCode)
		}
	}
}

func TestOnlyACurrentShareKeyOfAnAllowedPersonWorks(t *testing.T) {
	w, first, second := couple(t)
	old, kept := first.shareKey(), second.shareKey()
	current := first.shareKey()
	wantRefused := func(key string) {
		t.Helper()
		if status, _ := w.share(key, "en", sent{"text", reel}); status != http.StatusUnauthorized {
			t.Errorf("got %d, want 401", status)
		}
	}
	wantRefused(old)
	wantRefused("")
	wantRefused("guessed")
	if response, _ := first.send(http.MethodPost, "/api/shares"); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("a session without a key: got %d, want 401", response.StatusCode)
	}
	w.wantAnswer(current, reel, http.StatusCreated, savedAnswer)

	w.start(robin.email)
	wantRefused(current)
	w.wantAnswer(kept, "Papiermond", http.StatusCreated, savedAnswer)
	w.start(alex.email, robin.email)
	wantRefused(current)
}

func TestShareKeysAreStoredOnlyAsAHash(t *testing.T) {
	w, first, _ := couple(t)
	key := first.shareKey()
	var stored []byte
	if err := w.pool.QueryRow(t.Context(), `SELECT token_hash FROM share_keys`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(stored, []byte(key)) {
		t.Error("the key is stored in plain text")
	}
}

func TestARepeatedShareNamesWhoAddedIt(t *testing.T) {
	w, first, second := couple(t)
	mine, theirs := first.shareKey(), second.shareKey()
	w.wantAnswer(mine, reel+"/?igsh=abc", http.StatusCreated, savedAnswer)
	for _, link := range []string{reel, "https://instagram.com/reels/AbC-12_x/", "http://www.instagram.com/p/AbC-12_x?x=1", "https://www.instagram.com/some.one/reel/AbC-12_x/", "Schau: " + reel + "!"} {
		w.wantAnswer(theirs, link, http.StatusOK, alexHadIt)
	}
	for _, link := range []string{
		"https://www.instagram.com/reel/abc-12_x", "https://www.instagram.com/share/reel/AbC-12_x", "https://example.com/reel/AbC-12_x",
		"https://example.com/a?b=1", "https://example.com/a?b=2",
	} {
		w.wantAnswer(theirs, link, http.StatusCreated, savedAnswer)
	}
	if status, body := w.share(theirs, "de-DE", sent{"text", reel}); status != http.StatusOK || body != "Schon in Crinkle, hinzugefügt von Alex." {
		t.Errorf("got %d %q", status, body)
	}
}

func TestAReelIsRecognisedOnANoteUntilTheNoteIsSettled(t *testing.T) {
	w, first, second := couple(t)
	key := second.shareKey()
	if status, body := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": "movies", "title": "Papiermond", "link": reel + "/?igsh=abc"}); status != http.StatusCreated {
		t.Fatalf("got %d %q", status, body)
	}
	w.wantAnswer(key, reel, http.StatusOK, alexHadIt)
	first.mustSettle(firstID, "done")
	w.wantAnswer(key, reel, http.StatusCreated, savedAnswer)
}

func TestTheSameShareSentTwiceAtOnceIsStoredOnce(t *testing.T) {
	w, first, second := couple(t)
	keys := []string{first.shareKey(), second.shareKey()}
	var senders sync.WaitGroup
	for i := range 8 {
		senders.Go(func() {
			if status, body := w.share(keys[i%len(keys)], "en", sent{"text", reel}); status != http.StatusCreated && status != http.StatusOK {
				t.Errorf("got %d %q", status, body)
			}
		})
	}
	senders.Wait()
	if stored := w.count("shares"); stored != 1 {
		t.Errorf("got %d shares, want 1", stored)
	}
}

func TestScreenshotsAreStoredWithoutMetadata(t *testing.T) {
	w, first, _ := couple(t)
	var drawing bytes.Buffer
	if err := png.Encode(&drawing, picture(1_206, 2_622)); err != nil {
		t.Fatal(err)
	}
	photo := jpegOf(t, photoWidth, photoHeight)
	if status, body := w.share(first.shareKey(), "en", sent{"screenshot", drawing.String()}, sent{"screenshot", withMetadata(photo)}); status != http.StatusCreated || body != savedAnswer {
		t.Fatalf("got %d %q", status, body)
	}
	rows, err := w.pool.Query(t.Context(), `SELECT image FROM screenshots ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var widths []int
	for rows.Next() {
		var image []byte
		if err := rows.Scan(&image); err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(image, []byte("GPS")) {
			t.Error("a stored screenshot still holds its location")
		}
		stored, err := jpeg.Decode(bytes.NewReader(image))
		if err != nil {
			t.Fatal(err)
		}
		widths = append(widths, stored.Bounds().Dx())
	}
	if len(widths) != 2 || widths[0] != 1_206 || widths[1] != photoWidth {
		t.Errorf("got the widths %v", widths)
	}
}

func TestSeveralScreenshotsArriveInOneSimpleForm(t *testing.T) {
	w, first, _ := couple(t)
	key := first.shareKey()
	photo := base64.StdEncoding.EncodeToString([]byte(jpegOf(t, photoWidth, photoHeight)))
	for _, share := range []struct {
		pictures []string
		status   int
		stored   int
	}{
		{[]string{photo, photo, photo, photo}, http.StatusCreated, 4},
		{[]string{photo, photo, photo, photo, photo}, http.StatusBadRequest, 4},
		{[]string{photo, "not a picture"}, http.StatusUnsupportedMediaType, 4},
	} {
		response, answer := w.phone().sendBody(http.MethodPost, "/api/shares", url.Values{"screenshot": {strings.Join(share.pictures, "\n")}}.Encode(),
			"Authorization", "Bearer "+key, "Content-Type", "application/x-www-form-urlencoded")
		if stored := w.count("screenshots"); response.StatusCode != share.status || stored != share.stored {
			t.Errorf("%d pictures: got %d %q and %d stored, want %d and %d", len(share.pictures), response.StatusCode, answer, stored, share.status, share.stored)
		}
	}
	if stored := w.count("shares"); stored != 1 {
		t.Errorf("got %d shares, want 1", stored)
	}
}

func TestSharesAreLimited(t *testing.T) {
	w, first, second := couple(t)
	key := first.shareKey()
	photo := jpegOf(t, photoWidth, photoHeight)
	shot := sent{"screenshot", photo}
	for name, refused := range map[string]struct {
		parts  []sent
		status int
	}{
		"nothing":         {nil, http.StatusBadRequest},
		"only spaces":     {[]sent{{"text", " \n"}}, http.StatusBadRequest},
		"long text":       {[]sent{{"text", strings.Repeat("ä", 20_001)}}, http.StatusRequestEntityTooLarge},
		"long link":       {[]sent{{"text", "https://example.com/" + strings.Repeat("a", 2_000)}}, http.StatusRequestEntityTooLarge},
		"no picture":      {[]sent{{"screenshot", "<script>"}}, http.StatusUnsupportedMediaType},
		"half a picture":  {[]sent{{"screenshot", photo[:len(photo)/2]}}, http.StatusUnsupportedMediaType},
		"many pixels":     {[]sent{{"screenshot", jpegOf(t, 8_193, 1_024)}}, http.StatusRequestEntityTooLarge},
		"many bytes":      {[]sent{{"screenshot", photo + strings.Repeat("x", 10<<20)}}, http.StatusRequestEntityTooLarge},
		"many pictures":   {[]sent{shot, shot, shot, shot, shot}, http.StatusBadRequest},
		"one bad picture": {[]sent{shot, {"screenshot", "x"}}, http.StatusUnsupportedMediaType},
	} {
		if status, body := w.share(key, "en", refused.parts...); status != refused.status || body == "" {
			t.Errorf("%s: got %d %q, want %d", name, status, body, refused.status)
		}
	}
	if stored := w.count("shares") + w.count("screenshots"); stored != 0 {
		t.Errorf("%d refused shares were stored", stored)
	}

	for range 100 {
		w.wantAnswer(key, "Papiermond", http.StatusCreated, savedAnswer)
	}
	if status, _ := w.share(key, "en", sent{"text", "Papiermond"}); status != http.StatusTooManyRequests {
		t.Errorf("got %d, want 429", status)
	}
	w.wantAnswer(second.shareKey(), "Papiermond", http.StatusCreated, savedAnswer)
	w.wait(day + time.Minute)
	w.wantAnswer(key, "Papiermond", http.StatusCreated, savedAnswer)
}
