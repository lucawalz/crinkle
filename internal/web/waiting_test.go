package web_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

type waitingShare struct {
	ID          int
	Author      string
	Text, Link  string
	Reading     bool
	Screenshots []int
	Ideas       []struct {
		Jar      string
		Versions map[string]struct{ Title, Text string }
	}
}

func (p *phone) waiting() []waitingShare {
	p.t.Helper()
	response, body := p.send(http.MethodGet, "/api/shares")
	var waiting []waitingShare
	if err := json.Unmarshal([]byte(body), &waiting); err != nil || response.StatusCode != http.StatusOK || waiting == nil {
		p.t.Fatalf("got %d %q, want a list of shares", response.StatusCode, body)
	}
	return waiting
}

func (p *phone) wantWaiting() waitingShare {
	p.t.Helper()
	waiting := p.waiting()
	if len(waiting) != 1 {
		p.t.Fatalf("%d shares wait, want 1", len(waiting))
	}
	return waiting[0]
}

func (p *phone) file(id int, picks string) (int, string) {
	p.t.Helper()
	response, body := p.sendBody(http.MethodPost, fmt.Sprintf("/api/shares/%d/notes", id), picks)
	return response.StatusCode, body
}

func (p *phone) wantStatus(method, path, content string, want int) {
	p.t.Helper()
	if response, body := p.sendBody(method, path, content); response.StatusCode != want {
		p.t.Errorf("%s %s: got %d %q, want %d", method, path, response.StatusCode, body, want)
	}
}

func twoFilms() object {
	return answerWith(object{"jar": "movies", "title": "Papiermond"}, object{"jar": "unsure", "title": "Der Leuchtturm"})
}

func TestSeveralIdeasAreFiledTogether(t *testing.T) {
	w, first, second := couple(t)
	w.outside.set(func(o *outside) { o.answer = twoFilms() })
	w.shareIn(first.shareKey(), "de", "Zwei Filme https://example.com/liste")
	if got := second.wantWaiting(); !got.Reading || len(got.Ideas) != 0 || got.Author != "Alex" {
		t.Errorf("before reading: got %+v", got)
	}
	w.read()
	got := second.wantWaiting()
	if got.Reading || len(got.Ideas) != 2 || got.Ideas[1].Jar != "unsure" || got.Ideas[1].Versions["en"].Title != "Der Leuchtturm" || got.Link != "https://example.com/liste" {
		t.Fatalf("got %+v", got)
	}
	if status, body := second.file(got.ID, `[{"jar":"movies","idea":0},{"jar":"books","idea":1}]`); status != http.StatusCreated {
		t.Fatalf("got %d %q", status, body)
	}
	notes := first.notes()
	if len(notes) != 2 || len(first.waiting()) != 0 {
		t.Fatalf("got %+v", notes)
	}
	for _, note := range notes {
		if note.Author != "Alex" || note.Link != got.Link || !note.Unchecked {
			t.Errorf("got %+v", note)
		}
	}
	if status, _ := first.file(got.ID, `[{"jar":"movies","idea":0}]`); status != http.StatusNotFound {
		t.Errorf("filing twice: got %d", status)
	}
}

func TestAClashFilesNothingAndNamesTheNote(t *testing.T) {
	w, first, second := couple(t)
	second.mustAdd(firstID, "papiermond")
	w.outside.set(func(o *outside) { o.answer = twoFilms() })
	w.shareIn(first.shareKey(), "de", "Zwei Filme")
	w.read()
	status, body := first.file(first.wantWaiting().ID, `[{"jar":"movies","idea":1},{"jar":"movies","idea":0}]`)
	if status != http.StatusConflict || !strings.Contains(body, "Robin") || !strings.Contains(body, "Papiermond") {
		t.Errorf("got %d %q", status, body)
	}
	if len(first.notes()) != 1 || len(first.waiting()) != 1 {
		t.Error("a part was filed")
	}
	if status, _ := first.file(first.wantWaiting().ID, `[{"jar":"movies","title":"Mond"},{"jar":"movies","title":"mond"}]`); status != http.StatusConflict || len(first.notes()) != 1 {
		t.Errorf("the same title twice: got %d", status)
	}
}

func TestAnotherShareCompletesAKnownNote(t *testing.T) {
	for name, each := range map[string]struct {
		prepare func(*phone)
		text    string
		both    bool
	}{
		"filled in by Crinkle": {func(p *phone) { p.world.shareIn(p.shareKey(), "de", "Lampionfest"); p.world.read() }, "Livemusik", true},
		"written by hand": {func(p *phone) {
			p.mustAdd(firstID, "lampionfest")
			p.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"text": "Mit Alex", "link": "https://example.com/alt"})
		}, "Mit Alex", false},
	} {
		t.Run(name, func(t *testing.T) {
			w, first, second := couple(t)
			w.outside.set(func(o *outside) {
				o.answer = answerWith(object{"jar": "activities", "title": "Lampionfest", "highlights": []string{"Laternenlauf"}})
			})
			each.prepare(first)
			if name == "written by hand" {
				first.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"jar": "activities"})
			}
			before := first.wantOnlyNote(first.notes()[0].Title)
			w.outside.set(func(o *outside) {
				o.answer = answerWith(object{"jar": "activities", "title": "Lampionfest", "highlights": []string{"Livemusik"}})
			})
			w.shareIn(second.shareKey(), "de", "Lampionfest mit Programm https://example.com/fest")
			w.read()
			id := second.wantWaiting().ID
			if status, _ := second.file(id, `[{"jar":"activities","idea":0}]`); status != http.StatusConflict {
				t.Errorf("without asking: got %d, want 409", status)
			}
			if status, body := second.file(id, `[{"jar":"activities","idea":0,"update":true}]`); status != http.StatusCreated {
				t.Fatalf("got %d %q", status, body)
			}
			got := first.wantOnlyNote(before.Title)
			if got.ID != before.ID || got.Author != "Alex" || !got.Unchecked || !strings.HasPrefix(strings.TrimLeft(got.Text, "– "), each.text) || !strings.Contains(got.Text, "Livemusik") || (got.Versions != nil) != each.both {
				t.Errorf("got %+v", got)
			}
			if !each.both && got.Link != "https://example.com/alt" {
				t.Errorf("the link was replaced: %q", got.Link)
			}
			if len(first.waiting()) != 0 {
				t.Error("the share still waits")
			}
		})
	}
}

func TestAShareWithoutIdeasGetsATitle(t *testing.T) {
	w, first, _ := couple(t)
	w.outside.set(func(o *outside) { o.pages[reelPath] = "" })
	w.shareIn(first.shareKey(), "de", reel)
	w.read()
	id := first.wantWaiting().ID
	for _, wrong := range []string{`[]`, `{}`, `[{"jar":"food"}]`, `[{"jar":"unsure","title":"a"}]`, `[{"jar":"food","title":" "}]`, `[{"jar":"food","title":"a","idea":0}]`} {
		if status, _ := first.file(id, wrong); status != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400", wrong, status)
		}
	}
	for _, unknown := range []string{`[{"jar":"food","idea":0}]`, `[{"jar":"food","idea":-1}]`} {
		if status, _ := first.file(id, unknown); status != http.StatusConflict {
			t.Errorf("%s: got %d, want 409", unknown, status)
		}
	}
	if status, body := first.file(id, `[{"jar":"food","title":"Lampion"}]`); status != http.StatusCreated {
		t.Fatalf("got %d %q", status, body)
	}
	if got := first.wantOnlyNote("Lampion"); got.Unchecked || got.Link != reel {
		t.Errorf("got %+v", got)
	}
}

func TestAddedTextOrAScreenshotIsReadAgain(t *testing.T) {
	for name, add := range map[string]func(*phone, string){
		"text": func(p *phone, share string) {
			p.wantStatus(http.MethodPost, share+"/text", `{"text":"Lampionfest"}`, http.StatusNoContent)
		},
		"a screenshot": func(p *phone, share string) {
			p.wantStatus(http.MethodPost, share+"/screenshots", jpegOf(t, photoWidth, photoHeight), http.StatusNoContent)
		},
	} {
		t.Run(name, func(t *testing.T) {
			w, first, _ := couple(t)
			w.shareIn(first.shareKey(), "de", reel)
			w.read()
			w.outside.set(func(o *outside) { o.answer = answerWith(festival()) })
			add(first, fmt.Sprintf("/api/shares/%d", first.wantWaiting().ID))
			w.read()
			first.wantOnlyNote("Lampionfest")
			if left := first.waiting(); len(left) != 0 {
				t.Errorf("got %+v", left)
			}
		})
	}
}

func TestAWaitingShareCanBeSeenAndDiscarded(t *testing.T) {
	w, first, second := couple(t)
	key := first.shareKey()
	w.outside.set(func(o *outside) { o.answer = answerWith() })
	if status, body := w.share(key, "de", sent{"screenshot", jpegOf(t, photoWidth, photoHeight)}); status != http.StatusCreated {
		t.Fatalf("got %d %q", status, body)
	}
	w.read()
	w.wait(20 * day)
	got := second.wantWaiting()
	picture := fmt.Sprintf("/api/screenshots/%d", got.Screenshots[0])
	if response, _ := second.send(http.MethodGet, picture); response.StatusCode != http.StatusOK || response.Header.Get("Content-Type") != "image/jpeg" {
		t.Errorf("got %d", response.StatusCode)
	}
	share := fmt.Sprintf("/api/shares/%d", got.ID)
	for range 3 {
		second.wantStatus(http.MethodPost, share+"/screenshots", jpegOf(t, photoWidth, photoHeight), http.StatusNoContent)
	}
	second.wantStatus(http.MethodPost, share+"/screenshots", jpegOf(t, photoWidth, photoHeight), http.StatusConflict)
	second.wantStatus(http.MethodPost, share+"/screenshots", "gif", http.StatusUnsupportedMediaType)
	second.wantStatus(http.MethodPost, share+"/text", `{"text":" "}`, http.StatusBadRequest)
	second.wantStatus(http.MethodDelete, share, "", http.StatusNoContent)
	if len(first.waiting()) != 0 || w.count("screenshots") != 0 {
		t.Error("the share is still there")
	}
	second.wantStatus(http.MethodGet, picture, "", http.StatusNotFound)
	second.wantStatus(http.MethodPost, share+"/text", `{"text":"a"}`, http.StatusNotFound)
}

func TestAShareKeyCannotReadTheWaitingPile(t *testing.T) {
	w, first, _ := couple(t)
	request, _ := http.NewRequestWithContext(t.Context(), http.MethodGet, w.server.URL+"/api/shares", nil)
	request.Header.Set("Authorization", "Bearer "+first.shareKey())
	response, err := w.server.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusUnauthorized {
		t.Errorf("got %d, want 401", response.StatusCode)
	}
}

func TestANoteMovesToAnotherJar(t *testing.T) {
	_, first, second := couple(t)
	content := fields{"id": firstID, "jar": "food", "title": "Lampion", "place": lake}
	if status, body := first.sendJSON(http.MethodPost, "/api/notes", content); status != http.StatusCreated {
		t.Fatalf("got %d %q", status, body)
	}
	move := func(jar string) int {
		status, _ := second.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"jar": jar})
		return status
	}
	if status := move("activities"); status != http.StatusOK {
		t.Fatalf("got %d", status)
	}
	if got := first.wantOnlyNote("Lampion"); got.Jar != "activities" || got.Place == nil || got.Author != "Alex" {
		t.Errorf("got %+v", got)
	}
	if status := move("cooking"); status != http.StatusOK {
		t.Fatalf("got %d", status)
	}
	if got := first.wantOnlyNote("Lampion"); got.Jar != "cooking" || got.Place != nil {
		t.Errorf("got %+v", got)
	}
	if status := move("shelf"); status != http.StatusBadRequest {
		t.Errorf("an unknown jar: got %d", status)
	}
	first.mustAdd(secondID, "lampion")
	if status := move("movies"); status != http.StatusConflict {
		t.Errorf("a jar that has it already: got %d", status)
	}
	first.mustSettle(firstID, "done")
	if status := move("food"); status != http.StatusConflict {
		t.Errorf("a memory: got %d", status)
	}
}
