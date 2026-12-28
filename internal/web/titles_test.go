package web_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

type texts struct {
	Title, Poster, Overview, Trailer string
	Genres                           []string
}

type title struct {
	Title, OriginalTitle, Year, Poster string
	People                             []string
	Runtime                            int
	Rating                             float64
	De, En                             texts
	Streaming                          *streaming
}

type streaming struct{ Services, Others []string }

type match struct {
	Kind      string
	ID        int
	About     *title
	CheckedAt time.Time
}

type foundTitle struct {
	Kind string
	ID   int
	title
}

var (
	moonMatch  = fields{"kind": "movie", "id": 11}
	trainMatch = fields{"kind": "tv", "id": 12}
)

func (p *phone) search(query string) []foundTitle {
	p.t.Helper()
	return p.searchAt("/api/titles", query)
}

func (p *phone) searchAt(path, query string) []foundTitle {
	p.t.Helper()
	separator := "?"
	if strings.Contains(path, "?") {
		separator = "&"
	}
	response, body := p.send(http.MethodGet, path+separator+"query="+url.QueryEscape(query))
	var found []foundTitle
	if err := json.Unmarshal([]byte(body), &found); response.StatusCode != http.StatusOK || err != nil || found == nil {
		p.t.Fatalf("got %d %q, want a list of titles", response.StatusCode, body)
	}
	return found
}

func (p *phone) addMatched(id, title string, match fields) (int, string) {
	p.t.Helper()
	return p.sendJSON(http.MethodPost, "/api/notes", fields{"id": id, "jar": "movies", "title": title, "match": match})
}

func (p *phone) mustAddMatched(id, title string, match fields) {
	p.t.Helper()
	if status, body := p.addMatched(id, title, match); status != http.StatusCreated {
		p.t.Fatalf("got %d %q, want 201", status, body)
	}
}

func TestSearchShowsMoviesAndSeriesButNoPersons(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	w.tmdb.set(func(m *tmdb) {
		m.found["nacht & mond"] = []object{
			{"id": 9, "media_type": "person", "name": "Mond Nacht"},
			{"id": 11, "media_type": "movie", "title": "Papiermond", "original_title": "Paper Moon", "release_date": "1973-05-09", "poster_path": "/moon.jpg"},
			{"id": 12, "media_type": "tv", "name": "Nachtzug", "original_name": "Nachtzug", "first_air_date": "2021-02-01", "poster_path": nil},
			{"id": 13, "media_type": "movie", "title": "Ohne Angaben", "original_title": "Ohne Angaben", "release_date": ""},
		}
	})
	got := first.search(" nacht & mond ")
	want := []foundTitle{
		{"movie", 11, title{Title: "Papiermond", OriginalTitle: "Paper Moon", Year: "1973", Poster: "/moon.jpg", People: []string{"Peter Bogdanovich"}}},
		{"tv", 12, title{Title: "Nachtzug", OriginalTitle: "Nachtzug", Year: "2021", People: []string{"Ada Beispiel", "Ben Muster"}}},
		{"movie", 13, title{Title: "Ohne Angaben", OriginalTitle: "Ohne Angaben", People: []string{}}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestBothSpellingsOfUmlautsAreSearched(t *testing.T) {
	for query, want := range map[string][]string{
		"Die Bruecke":      {"Die Bruecke", "Die Brücke"},
		"Ueber Maedchen":   {"Ueber Maedchen", "Über Mädchen"},
		"DIE BRUECKE":      {"DIE BRUECKE", "DIE BRÜCKE"},
		"Die neue Bruecke": {"Die neue Bruecke", "Die neue Brücke"},
		"Oede Abenteuer":   {"Oede Abenteuer", "Öde Abenteuer"},
		"Moon":             {"Moon"},
	} {
		w, first, _ := couple(t)
		w.tmdb.stock()
		w.tmdb.set(func(m *tmdb) {
			m.found["Die Brücke"] = []object{{"id": 11, "media_type": "movie", "title": "Die Brücke"}}
		})
		found := first.search(query)
		if len(found) == 1 != (query == "Die Bruecke") {
			t.Errorf("%s: found %+v", query, found)
		}
		w.tmdb.set(func(m *tmdb) {
			slices.Sort(m.searches)
			slices.Sort(want)
			if !slices.Equal(m.searches, want) {
				t.Errorf("%s: searched for %q, want %q", query, m.searches, want)
			}
		})
	}
}

func TestTheExactUmlautTitleComesFirstWithoutHidingTheRest(t *testing.T) {
	w, first, _ := couple(t)
	movie := func(id int, title string) object { return object{"id": id, "media_type": "movie", "title": title} }
	w.tmdb.set(func(m *tmdb) {
		m.found["die bruecke"] = []object{movie(1, "Brücke nach Terabithia"), movie(2, "Die letzte Brücke")}
		m.found["die brücke"] = []object{movie(2, "Die letzte Brücke"), movie(3, "Die Brücke von Arnheim"), movie(4, "Die Brücke")}
		m.found["joe"] = []object{movie(5, "Joe")}
		m.found["jö"] = []object{movie(6, "Jo")}
	})
	for query, want := range map[string][]int{"die bruecke": {4, 1, 2, 3}, "joe": {5, 6}} {
		var got []int
		for _, title := range first.search(query) {
			got = append(got, title.ID)
		}
		if !slices.Equal(got, want) {
			t.Errorf("%s: got %v, want %v", query, got, want)
		}
	}
}

func TestSearchAnswersInTheLanguageOfThePhone(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	w.tmdb.set(func(m *tmdb) {
		m.found["moon"] = []object{{"id": 11, "media_type": "movie", "title": "Papiermond", "poster_path": "/moon.jpg"}}
		m.foundInEnglish["moon"] = []object{{"id": 11, "media_type": "movie", "title": "Paper Moon (US)", "poster_path": "/moon-en.jpg"}}
	})
	for language, want := range map[string][2]string{"": {"Papiermond", "/moon.jpg"}, "de": {"Papiermond", "/moon.jpg"}, "en": {"Paper Moon (US)", "/moon-en.jpg"}} {
		if got := first.searchAt("/api/titles?language="+language, "moon"); len(got) != 1 || got[0].Title != want[0] || got[0].Poster != want[1] {
			t.Errorf("%q: got %+v, want %v", language, got, want)
		}
	}
}

func TestTitlesStoredInOnlyOneLanguageAreCompleted(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "papierm", moonMatch)
	if status := first.addBook(secondID, "flusskreb", crawdadMatch); status != http.StatusCreated {
		t.Fatalf("got %d, want 201", status)
	}
	if _, err := w.pool.Exec(t.Context(), `UPDATE titles SET about = about #- '{de,title}' #- '{de,poster}' #- '{en,title}' #- '{en,poster}'`); err != nil {
		t.Fatal(err)
	}
	w.refresh()
	want := map[string][2]string{firstID: {"Papiermond", "Paper Moon (US)"}, secondID: {"Der Gesang der Flusskrebse", "Where the Crawdads Sing"}}
	for _, note := range first.notes() {
		if about := note.Match.About; about.De.Title != want[note.ID][0] || about.En.Title != want[note.ID][1] {
			t.Errorf("%s: got %+v, want %v", note.Title, about, want[note.ID])
		}
	}
	w.tmdb.set(func(m *tmdb) { m.fetches = 0 })
	w.refresh()
	w.tmdb.set(func(m *tmdb) {
		if m.fetches != 0 {
			t.Errorf("asked TMDB %d times for complete titles", m.fetches)
		}
	})
}

func TestSearchRefusesWhatItCannotAnswer(t *testing.T) {
	w, first, _ := couple(t)
	if response, _ := first.send(http.MethodGet, "/api/titles?query=moon&language=fr"); response.StatusCode != http.StatusBadRequest {
		t.Errorf("an unknown language: got %d, want 400", response.StatusCode)
	}
	if found := first.search("  "); len(found) != 0 {
		t.Errorf("a blank search found %+v", found)
	}
	if response, _ := first.send(http.MethodGet, "/api/titles?query="+strings.Repeat("a", 201)); response.StatusCode != http.StatusRequestEntityTooLarge {
		t.Errorf("a long search: got %d, want 413", response.StatusCode)
	}
	if response, _ := w.phone().send(http.MethodGet, "/api/titles?query=moon"); response.StatusCode != http.StatusUnauthorized {
		t.Errorf("without a session: got %d, want 401", response.StatusCode)
	}
	w.tmdb.set(func(m *tmdb) { m.down = true })
	if response, _ := first.send(http.MethodGet, "/api/titles?query=moon"); response.StatusCode != http.StatusBadGateway {
		t.Errorf("while TMDB is down: got %d, want 502", response.StatusCode)
	}
}

func TestAMatchedNoteShowsWhatIsNeededToDecide(t *testing.T) {
	w, first, second := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "papierm", moonMatch)
	note := second.wantOnlyNote("papierm")
	want := &match{Kind: "movie", ID: 11, CheckedAt: note.Match.CheckedAt, About: &title{
		Streaming: &streaming{Services: []string{}, Others: []string{}},
		Title:     "Papiermond", OriginalTitle: "Paper Moon", Year: "1973", Poster: "/moon.jpg", People: []string{"Peter Bogdanovich"}, Runtime: 102, Rating: 7.7,
		De: texts{Title: "Papiermond", Poster: "/moon.jpg", Overview: "Ein Gauner und ein Kind.", Trailer: "deutsch", Genres: []string{"Komödie"}},
		En: texts{Title: "Paper Moon (US)", Poster: "/moon-en.jpg", Overview: "A con man and a child.", Trailer: "english", Genres: []string{"Comedy"}},
	}}
	if !reflect.DeepEqual(note.Match, want) {
		t.Errorf("got %+v, want %+v", note.Match, want)
	}
}

func TestMissingGermanTextsFallBackToEnglish(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "nachtzug", trainMatch)
	about := first.wantOnlyNote("nachtzug").Match.About
	want := texts{Title: "Nachtzug", Overview: "A train at night.", Trailer: "train", Genres: []string{"Drama"}}
	if !reflect.DeepEqual(about.De, want) || about.Runtime != 45 || !slices.Equal(about.People, []string{"Ada Beispiel", "Ben Muster"}) {
		t.Errorf("got %+v", about)
	}
}

func TestAMatchedTitleIsHeldOnceWhateverItsWording(t *testing.T) {
	w, first, second := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "papierm", moonMatch)
	status, body := second.addMatched(secondID, "paper moon", moonMatch)
	wantDuplicateOf(t, "Alex", status, body)
	second.mustAddMatched(secondID, "papierm", trainMatch)
	second.mustAdd(thirdID, "der mit dem mond")
	status, body = first.sendJSON(http.MethodPatch, "/api/notes/"+thirdID, fields{"match": moonMatch})
	wantDuplicateOf(t, "Alex", status, body)
	first.mustSettle(firstID, "binned")
	if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+thirdID, fields{"match": moonMatch}); status != http.StatusOK {
		t.Errorf("after the other was binned: got %d %q, want 200", status, body)
	}
	status, body = first.settle(firstID, "jar")
	wantDuplicateOf(t, "Robin", status, body)
}

func TestAnUnmatchedNoteCanBeMatchedLater(t *testing.T) {
	w, first, second := couple(t)
	w.tmdb.stock()
	first.mustAdd(firstID, "der mit dem mond")
	if note := first.wantOnlyNote("der mit dem mond"); note.Match != nil {
		t.Errorf("got %+v, want no match", note.Match)
	}
	if status, body := second.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"match": moonMatch}); status != http.StatusOK {
		t.Fatalf("got %d %q, want 200", status, body)
	}
	if note := first.wantOnlyNote("der mit dem mond"); note.Match == nil || note.Match.About.Title != "Papiermond" {
		t.Errorf("got %+v, want Papiermond", note.Match)
	}
}

func TestAddingWorksWhileTMDBIsDown(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "papierm", moonMatch)
	first.mustSettle(firstID, "done")
	w.tmdb.set(func(m *tmdb) { m.down = true })
	first.mustAddMatched(thirdID, "papierm", moonMatch)
	first.mustAdd(secondID, "nachtzug")
	if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"match": trainMatch}); status != http.StatusOK {
		t.Errorf("matching: got %d %q, want 200", status, body)
	}
	train := func() *match {
		for _, note := range first.notes() {
			if note.ID == secondID {
				return note.Match
			}
			if note.Match == nil || note.Match.About == nil {
				t.Errorf("got %+v, want the known title", note)
			}
		}
		return nil
	}
	if got := train(); got == nil || got.ID != 12 || got.About != nil {
		t.Errorf("got %+v, want the picked title without its data", got)
	}
	w.tmdb.set(func(m *tmdb) { m.down = false })
	w.refresh()
	if got := train(); got.About == nil || got.About.Title != "Nachtzug" {
		t.Errorf("got %+v, want the data once TMDB answers", got)
	}
}

func TestTypedIdeasAreComparedWithMatchedNotes(t *testing.T) {
	w, first, second := couple(t)
	w.tmdb.stock()
	first.mustAdd(thirdID, "PAPIERMOND")
	first.mustSettle(thirdID, "binned")
	first.mustAddMatched(firstID, "papierm", moonMatch)
	for _, typed := range []string{"Papierm ", "papiermond", "PAPER MOON (US)"} {
		status, body := second.add(secondID, typed)
		wantDuplicateOf(t, "Alex", status, body)
	}
	status, body := second.settle(thirdID, "jar")
	wantDuplicateOf(t, "Alex", status, body)
	second.mustAdd(secondID, "Nachtzug")
	status, body = second.sendJSON(http.MethodPatch, "/api/notes/"+secondID, fields{"title": "Papiermond"})
	wantDuplicateOf(t, "Alex", status, body)
	if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"text": "Mit Untertiteln"}); status != http.StatusOK {
		t.Errorf("editing the matched note itself: got %d %q, want 200", status, body)
	}
}

func TestInvalidMatchesAreRefused(t *testing.T) {
	w, first, _ := couple(t)
	first.mustAdd(firstID, "Papiermond")
	for _, broken := range []fields{{"kind": "person", "id": 11}, {"kind": "movie", "id": 0}, {"kind": "movie", "id": -1}, {"kind": "../tv", "id": 1}, {}} {
		if status, body := first.addMatched(secondID, "Nachtzug", broken); status != http.StatusBadRequest {
			t.Errorf("adding %v: got %d %q, want 400", broken, status, body)
		}
		if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"match": broken}); status != http.StatusBadRequest {
			t.Errorf("matching %v: got %d %q, want 400", broken, status, body)
		}
	}
	w.tmdb.set(func(m *tmdb) {
		if m.fetches != 0 {
			t.Errorf("TMDB was asked %d times", m.fetches)
		}
	})
}

func TestStoredTitlesAreRefreshedBeforeSixMonths(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	first.mustAddMatched(firstID, "papierm", moonMatch)
	first.mustSettle(firstID, "done")
	w.tmdb.set(func(m *tmdb) {
		m.titles["/movie/11"]["de-DE"]["title"] = "Papiermond, neu"
		m.fetches = 0
	})
	about := func() *title { return first.wantOnlyNote("papierm").Match.About }
	w.wait(100 * day)
	first.signIn(alex)
	w.refresh()
	if got := about(); got.Title != "Papiermond" {
		t.Errorf("after 100 days: got %q, want no refresh yet", got.Title)
	}
	w.wait(70 * day)
	first.signIn(alex)
	w.refresh()
	if got := about(); got.Title != "Papiermond, neu" {
		t.Errorf("after 170 days: got %q, want a refresh", got.Title)
	}

	w.tmdb.set(func(m *tmdb) { m.down = true })
	w.wait(170 * day)
	first.signIn(alex)
	w.refresh()
	if about() == nil {
		t.Error("a failed refresh dropped data that may still be kept")
	}
	w.wait(11 * day)
	w.refresh()
	if got := about(); got != nil {
		t.Errorf("after 181 days without a refresh: got %+v, want nothing", got)
	}
	w.tmdb.set(func(m *tmdb) { m.down = false })
	w.refresh()
	if about() == nil {
		t.Error("the title did not come back once TMDB answered again")
	}
}
