package web_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	firstID   = "3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0001"
	secondID  = "3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0002"
	thirdID   = "3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0003"
	unknownID = "3f1b1c52-6a0e-4a57-9d0e-2f6a8f0f0009"
)

type fields map[string]any

type note struct {
	ID, Jar, State, Title, Text, Link, Author, Comment string
	CreatedAt                                          time.Time
	SettledAt                                          *time.Time
	Match                                              *match
	Place                                              *place
	Route                                              []line
	Folded                                             bool
	Photos                                             []string
	Unchecked                                          bool
	Original                                           string
	Versions                                           map[string]struct{ Title, Text string }
}

func (p *phone) sendJSON(method, path string, content fields) (int, string) {
	p.t.Helper()
	encoded, err := json.Marshal(content)
	if err != nil {
		p.t.Fatal(err)
	}
	response, body := p.sendBody(method, path, string(encoded))
	return response.StatusCode, body
}

func (p *phone) add(id, title string) (int, string) {
	p.t.Helper()
	return p.sendJSON(http.MethodPost, "/api/notes", fields{"id": id, "jar": "movies", "title": title})
}

func (p *phone) mustAdd(id, title string) {
	p.t.Helper()
	if status, body := p.add(id, title); status != http.StatusCreated {
		p.t.Fatalf("adding %q: got %d %q, want 201", title, status, body)
	}
}

func (p *phone) notes() []note {
	p.t.Helper()
	response, body := p.send(http.MethodGet, "/api/notes")
	var notes []note
	if err := json.Unmarshal([]byte(body), &notes); response.StatusCode != http.StatusOK || err != nil || notes == nil {
		p.t.Fatalf("got %d %q, want a list of notes", response.StatusCode, body)
	}
	return notes
}

func (p *phone) wantOnlyNote(title string) note {
	p.t.Helper()
	notes := p.notes()
	if len(notes) != 1 || notes[0].Title != title {
		p.t.Fatalf("got %+v, want only %q", notes, title)
	}
	return notes[0]
}

func wantDuplicateOf(t *testing.T, author string, status int, body string) {
	t.Helper()
	var refusal struct{ Error, Author string }
	if err := json.Unmarshal([]byte(body), &refusal); status != http.StatusConflict || err != nil || refusal.Error != "duplicate" || refusal.Author != author {
		t.Errorf("got %d %q, want a duplicate added by %s", status, body, author)
	}
}

func couple(t *testing.T) (*world, *phone, *phone) {
	t.Helper()
	w := newWorld(t, alex.email, robin.email)
	first, second := w.phone(), w.phone()
	first.signIn(alex)
	second.signIn(robin)
	return w, first, second
}

func TestNotesNeedASession(t *testing.T) {
	phone := newWorld(t, alex.email).phone()
	for _, request := range [][2]string{{http.MethodGet, "/api/notes"}, {http.MethodPost, "/api/notes"}, {http.MethodPatch, "/api/notes/" + firstID}} {
		if response, _ := phone.send(request[0], request[1]); response.StatusCode != http.StatusUnauthorized {
			t.Errorf("%v: got %d, want 401", request, response.StatusCode)
		}
	}
}

func TestBothPeopleSeeANoteExactlyAsEntered(t *testing.T) {
	w, first, second := couple(t)
	if notes := first.notes(); len(notes) != 0 {
		t.Fatalf("a new jar holds %+v", notes)
	}
	title, text, link := "  Der Leuchtturm\n im Nebel 🎬 ", "\tZeile eins\r\n\r\n  <b>Zeile</b> zwei  ", " HTTPS://Example.com/a?b=%20c#d "
	status, body := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": firstID, "jar": "movies", "title": title, "text": text, "link": link})
	if status != http.StatusCreated {
		t.Fatalf("got %d %q, want 201", status, body)
	}
	got := second.wantOnlyNote(title)
	if got.ID != firstID || got.Jar != "movies" || got.Text != text || got.Link != link || got.Author != "Alex" {
		t.Errorf("got %+v", got)
	}
	if age := w.now().Sub(got.CreatedAt); age < 0 || age > time.Minute {
		t.Errorf("created at %s, which is %s ago", got.CreatedAt, age)
	}
}

func TestNewestNotesComeFirst(t *testing.T) {
	w, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	w.wait(time.Hour)
	first.mustAdd(secondID, "Nachtzug")
	if notes := first.notes(); len(notes) != 2 || notes[0].Title != "Nachtzug" {
		t.Errorf("got %+v, want Nachtzug first", notes)
	}
}

func TestSendingANewNoteAgainKeepsOneNote(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	if status, body := first.add(firstID, "Papiermond"); status != http.StatusOK || !strings.Contains(body, "Papiermond") {
		t.Errorf("got %d %q, want 200 with the note", status, body)
	}
	second.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"title": "Papiermond, Teil 2"})
	if status, _ := first.add(firstID, "Papiermond"); status != http.StatusOK {
		t.Errorf("got %d, want 200", status)
	}
	first.wantOnlyNote("Papiermond, Teil 2")
}

func TestSameWordingIsRefusedNamingItsAuthor(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Über den Dächern")
	status, body := second.add(secondID, "  über den DÄCHERN\n")
	wantDuplicateOf(t, "Alex", status, body)
	first.wantOnlyNote("Über den Dächern")
}

func TestSimultaneousSameWordingCreatesOneNote(t *testing.T) {
	_, first, second := couple(t)
	var group sync.WaitGroup
	group.Go(func() { first.add(firstID, "Papiermond") })
	group.Go(func() { second.add(secondID, "papiermond") })
	group.Wait()
	if notes := first.notes(); len(notes) != 1 {
		t.Errorf("got %+v, want one note", notes)
	}
}

func TestEitherPersonEditsOnlyWhatChanged(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	path := "/api/notes/" + firstID
	for _, change := range []fields{{"text": "Mit Untertiteln"}, {"link": "https://example.com/mond"}, {"title": "PAPIERMOND"}} {
		if status, body := second.sendJSON(http.MethodPatch, path, change); status != http.StatusOK {
			t.Fatalf("%v: got %d %q, want 200", change, status, body)
		}
	}
	got := first.wantOnlyNote("PAPIERMOND")
	if got.Text != "Mit Untertiteln" || got.Link != "https://example.com/mond" || got.Author != "Alex" {
		t.Errorf("got %+v", got)
	}
	if status, _ := first.sendJSON(http.MethodPatch, path, fields{"text": ""}); status != http.StatusOK {
		t.Errorf("clearing the text: got %d, want 200", status)
	}
	if got := first.wantOnlyNote("PAPIERMOND"); got.Text != "" {
		t.Errorf("got text %q, want none", got.Text)
	}
}

func TestEditingIntoTheWordingOfAnotherNoteIsRefused(t *testing.T) {
	_, first, second := couple(t)
	first.mustAdd(firstID, "Papiermond")
	second.mustAdd(secondID, "Nachtzug")
	status, body := second.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"title": "papiermond "})
	wantDuplicateOf(t, "Alex", status, body)
	if status, _ := second.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"title": "Nachtzug nach Norden"}); status != http.StatusOK {
		t.Errorf("got %d, want 200", status)
	}
	if status, _ := first.add(thirdID, "Nachtzug"); status != http.StatusCreated {
		t.Errorf("the old wording is still taken: got %d, want 201", status)
	}
}

func TestInvalidNotesAreRefused(t *testing.T) {
	_, first, _ := couple(t)
	valid := func(change fields) fields {
		content := fields{"id": firstID, "jar": "movies", "title": "Papiermond"}
		for name, value := range change {
			content[name] = value
		}
		return content
	}
	for name, test := range map[string]struct {
		content fields
		status  int
	}{
		"no identifier":         {valid(fields{"id": nil}), http.StatusBadRequest},
		"broken identifier":     {valid(fields{"id": "one"}), http.StatusBadRequest},
		"unknown jar":           {valid(fields{"jar": "secrets"}), http.StatusBadRequest},
		"blank title":           {valid(fields{"title": " \n\t"}), http.StatusBadRequest},
		"null character":        {valid(fields{"text": "a\x00b"}), http.StatusBadRequest},
		"title too long":        {valid(fields{"title": strings.Repeat("ä", 201)}), http.StatusRequestEntityTooLarge},
		"text too long":         {valid(fields{"text": strings.Repeat("ä", 20_001)}), http.StatusRequestEntityTooLarge},
		"link too long":         {valid(fields{"link": strings.Repeat("a", 2_001)}), http.StatusRequestEntityTooLarge},
		"huge request":          {valid(fields{"text": strings.Repeat("a", 1_000_000)}), http.StatusRequestEntityTooLarge},
		"title of a wrong kind": {valid(fields{"title": 7}), http.StatusBadRequest},
	} {
		if status, body := first.sendJSON(http.MethodPost, "/api/notes", test.content); status != test.status {
			t.Errorf("%s: got %d %q, want %d", name, status, body, test.status)
		}
	}
	if notes := first.notes(); len(notes) != 0 {
		t.Errorf("refused notes were stored: %+v", notes)
	}
	longest := valid(fields{"title": strings.Repeat("𝄞", 200), "text": strings.Repeat("𝄞", 20_000), "link": strings.Repeat("a", 2_000)})
	if status, body := first.sendJSON(http.MethodPost, "/api/notes", longest); status != http.StatusCreated {
		t.Errorf("the longest note: got %d %q, want 201", status, body)
	}
}

func TestInvalidEditsAreRefused(t *testing.T) {
	_, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	for name, test := range map[string]struct {
		id      string
		content fields
		status  int
	}{
		"unknown note":      {unknownID, fields{"title": "Nachtzug"}, http.StatusNotFound},
		"broken identifier": {"one", fields{"title": "Nachtzug"}, http.StatusNotFound},
		"blank title":       {firstID, fields{"title": " "}, http.StatusBadRequest},
		"text too long":     {firstID, fields{"text": strings.Repeat("a", 20_001)}, http.StatusRequestEntityTooLarge},
	} {
		if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+test.id, test.content); status != test.status {
			t.Errorf("%s: got %d %q, want %d", name, status, body, test.status)
		}
	}
	first.wantOnlyNote("Papiermond")
}

func TestNoteSentLaterKeepsTheMomentItWasWritten(t *testing.T) {
	w, first, _ := couple(t)
	written := w.now().Add(-2 * day).Truncate(time.Second)
	for id, moments := range map[string]struct{ sent, want time.Time }{
		firstID:  {written, written},
		secondID: {w.now().Add(day), w.now()},
	} {
		if status, body := first.sendJSON(http.MethodPost, "/api/notes", fields{"id": id, "jar": "cooking", "title": id, "createdAt": moments.sent}); status != http.StatusCreated {
			t.Fatalf("got %d %q, want 201", status, body)
		}
		for _, got := range first.notes() {
			if got.ID == id && got.CreatedAt.Sub(moments.want).Abs() > time.Minute {
				t.Errorf("sent %s: created at %s, want %s", moments.sent, got.CreatedAt, moments.want)
			}
		}
	}
}
