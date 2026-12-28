package web_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
)

type library struct {
	url string

	mu             sync.Mutex
	found          map[string][]object
	foundInEnglish map[string][]object
	searches       []string
	down           bool

	covers         map[string]string
	coverElsewhere string
	coverLoads     int
}

var crawdadMatch = fields{"kind": "book", "id": 21}

func crawdads() object {
	return object{
		"key": "/works/OL21W", "title": "Where the Crawdads Sing", "author_name": []string{"Delia Owens"}, "first_publish_year": 2018, "cover_i": 100,
		"editions": object{"numFound": 1, "docs": []object{{"key": "/books/OL1M", "title": "Der Gesang der Flusskrebse", "language": []string{"ger"}, "cover_i": 200}}},
	}
}

func crawdadsInEnglish() object {
	book := crawdads()
	book["editions"] = object{"numFound": 1, "docs": []object{{"key": "/books/OL3M", "title": "Where the Crawdads Sing", "language": []string{"eng"}, "cover_i": 300}}}
	return book
}

func foreignBook() object {
	return object{
		"key": "/works/OL22W", "title": "Maailman mittaajat",
		"editions": object{"numFound": 1, "docs": []object{{"key": "/books/OL2M", "title": "Maailman mittaajat", "language": []string{"fin"}}}},
	}
}

func startLibrary(t *testing.T) *library {
	t.Helper()
	l := &library{foundInEnglish: map[string][]object{"key:/works/OL21W": {crawdadsInEnglish()}}, found: map[string][]object{"key:/works/OL21W": {crawdads()}, "key:/works/OL22W": {foreignBook()}}}
	server := httptest.NewServer(http.HandlerFunc(l.answer))
	t.Cleanup(server.Close)
	l.url = server.URL
	return l
}

func (l *library) set(change func(*library)) {
	l.mu.Lock()
	defer l.mu.Unlock()
	change(l)
}

func (l *library) answer(w http.ResponseWriter, r *http.Request) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if strings.HasPrefix(r.URL.Path, "/b/id/") {
		l.answerCover(w, r)
		return
	}
	query := r.URL.Query()
	if l.down || r.URL.Path != "/search.json" || query.Get("lang") != "de" && query.Get("lang") != "en" {
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
		return
	}
	l.searches = append(l.searches, query.Get("q"))
	found := l.found[query.Get("q")]
	if english := l.foundInEnglish[query.Get("q")]; query.Get("lang") == "en" && english != nil {
		found = english
	}
	if found == nil {
		found = []object{}
	}
	_ = json.NewEncoder(w).Encode(object{"docs": found})
}

func (l *library) answerCover(w http.ResponseWriter, r *http.Request) {
	l.coverLoads++
	image, known := l.covers[r.URL.Path]
	switch {
	case known:
		_, _ = w.Write([]byte(image))
	case l.coverElsewhere != "" && r.URL.Path == "/b/id/203-M.jpg":
		http.Redirect(w, r, l.coverElsewhere, http.StatusFound)
	default:
		http.NotFound(w, r)
	}
}

func (p *phone) addBook(id, title string, match fields) int {
	p.t.Helper()
	status, _ := p.sendJSON(http.MethodPost, "/api/notes", fields{"id": id, "jar": "books", "title": title, "match": match})
	return status
}

func TestBookSearchPrefersTheGermanEdition(t *testing.T) {
	w, first, _ := couple(t)
	w.books.set(func(l *library) {
		l.found["flusskrebse*"] = []object{crawdads(), foreignBook(), {"key": "/books/OL9M", "title": "Kein Werk"}}
	})
	want := []foundTitle{
		{"book", 21, title{Title: "Der Gesang der Flusskrebse", OriginalTitle: "Where the Crawdads Sing", Year: "2018", Poster: "200", People: []string{"Delia Owens"}}},
		{"book", 22, title{OriginalTitle: "Maailman mittaajat", People: []string{}}},
	}
	if got := first.searchAt("/api/books", " Flusskrebse "); !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestBooksAreShownInTheLanguageOfThePhone(t *testing.T) {
	w, first, _ := couple(t)
	w.books.set(func(l *library) {
		l.found["crawdads"] = []object{crawdads()}
		l.foundInEnglish["crawdads"] = []object{crawdadsInEnglish()}
	})
	if got := first.searchAt("/api/books?language=en", "crawdads"); len(got) != 1 || got[0].Title != "Where the Crawdads Sing" || got[0].Poster != "300" {
		t.Errorf("searching: got %+v, want the English edition", got)
	}
	first.addBook(firstID, "flusskreb", crawdadMatch)
	about := first.wantOnlyNote("flusskreb").Match.About
	german, english := texts{Title: "Der Gesang der Flusskrebse", Poster: "200", Genres: []string{}}, texts{Title: "Where the Crawdads Sing", Poster: "300", Genres: []string{}}
	if !reflect.DeepEqual(about.De, german) || !reflect.DeepEqual(about.En, english) {
		t.Errorf("stored: got %+v and %+v, want %+v and %+v", about.De, about.En, german, english)
	}
}

func TestAnEditionInSeveralLanguagesDoesNotNameTheBook(t *testing.T) {
	w, first, _ := couple(t)
	w.books.set(func(l *library) {
		l.foundInEnglish["martian"] = []object{{
			"key": "/works/OL23W", "title": "The Martian", "cover_i": 100,
			"editions": object{"docs": []object{{"title": "Marsjanin", "language": []string{"pol", "eng"}, "cover_i": 400}}},
		}}
	})
	if got := first.searchAt("/api/books?language=en", "martian"); len(got) != 1 || got[0].Title != "" || got[0].OriginalTitle != "The Martian" || got[0].Poster != "100" {
		t.Errorf("got %+v, want the original title and cover", got)
	}
}

func TestBookSearchTakesTypedTextLiterally(t *testing.T) {
	for typed, want := range map[string][]string{
		"Tschick":                {"tschick"},
		"Die Bruecke":            {"die (bruecke OR brücke)", "die (bruecke* OR brücke*)"},
		`Was? NOT title:(x) "a*`: {"was not title x a", "was not title x a*"},
		"Michael Koehlmeier":     {"(michael OR michäl) (koehlmeier OR köhlmeier)", "(michael OR michäl) (koehlmeier* OR köhlmeier*)"},
		"?!":                     nil,
	} {
		w, first, _ := couple(t)
		w.books.set(func(l *library) { l.found["tschick"] = []object{foreignBook()} })
		first.searchAt("/api/books", typed)
		w.books.set(func(l *library) {
			if !reflect.DeepEqual(l.searches, want) {
				t.Errorf("%s: searched for %q, want %q", typed, l.searches, want)
			}
		})
	}
}

func TestSameBookInAnotherLanguageIsRefused(t *testing.T) {
	_, first, second := couple(t)
	if status := first.addBook(firstID, "flusskreb", crawdadMatch); status != http.StatusCreated {
		t.Fatalf("got %d, want 201", status)
	}
	got := first.wantOnlyNote("flusskreb")
	if got.Match == nil || got.Match.About == nil || got.Match.About.Title != "Der Gesang der Flusskrebse" || got.Match.About.Poster != "200" {
		t.Errorf("got %+v, want the matched book", got.Match)
	}
	if status := second.addBook(secondID, "Where the Crawdads Sing", crawdadMatch); status != http.StatusConflict {
		t.Errorf("same work: got %d, want 409", status)
	}
	for _, typed := range []string{"der gesang der flusskrebse", "where the crawdads sing"} {
		if status := second.addBook(secondID, typed, nil); status != http.StatusConflict {
			t.Errorf("%s typed: got %d, want 409", typed, status)
		}
	}
}

func TestBookWithoutGermanEditionKeepsTheTypedTitle(t *testing.T) {
	_, first, second := couple(t)
	first.addBook(firstID, "Die Vermessung", fields{"kind": "book", "id": 22})
	if about := first.wantOnlyNote("Die Vermessung").Match.About; about == nil || about.Title != "" || about.OriginalTitle != "Maailman mittaajat" {
		t.Errorf("got %+v, want only the foreign title", about)
	}
	if status := second.addBook(secondID, "maailman mittaajat", nil); status != http.StatusConflict {
		t.Errorf("foreign title typed: got %d, want 409", status)
	}
}

func TestMatchedBookCanBeDrawn(t *testing.T) {
	_, first, _ := couple(t)
	first.addBook(firstID, "flusskreb", crawdadMatch)
	if response, body := first.send(http.MethodPost, "/api/jars/books/draw"); response.StatusCode != http.StatusOK {
		t.Errorf("got %d %q, want the book", response.StatusCode, body)
	}
}

func TestBooksAndMoviesDoNotMix(t *testing.T) {
	w, first, _ := couple(t)
	w.tmdb.stock()
	if status := first.addBook(firstID, "Papiermond", moonMatch); status != http.StatusBadRequest {
		t.Errorf("a movie among the books: got %d, want 400", status)
	}
	if status, _ := first.addMatched(firstID, "Flusskrebse", crawdadMatch); status != http.StatusBadRequest {
		t.Errorf("a book among the movies: got %d, want 400", status)
	}
}

func TestBooksWorkWhileOpenLibraryIsDown(t *testing.T) {
	w, first, _ := couple(t)
	w.books.set(func(l *library) { l.down = true })
	if response, _ := first.send(http.MethodGet, "/api/books?query=x"); response.StatusCode != http.StatusBadGateway {
		t.Errorf("searching: got %d, want 502", response.StatusCode)
	}
	if status := first.addBook(firstID, "Flusskrebse", nil); status != http.StatusCreated {
		t.Fatalf("got %d, want 201", status)
	}
	if status, body := first.sendJSON(http.MethodPatch, "/api/notes/"+firstID, fields{"match": crawdadMatch}); status != http.StatusOK {
		t.Fatalf("matching later: got %d %q, want 200", status, body)
	}
	w.books.set(func(l *library) { l.down = false })
	w.refresh()
	if about := first.wantOnlyNote("Flusskrebse").Match.About; about == nil || about.Title != "Der Gesang der Flusskrebse" {
		t.Errorf("got %+v, want the data once Open Library answers", about)
	}
	w.books.set(func(l *library) { l.searches = nil })
	w.wait(2 * day)
	w.refresh()
	w.books.set(func(l *library) {
		if len(l.searches) > 0 {
			t.Errorf("asked again for %q, although books do not change daily", l.searches)
		}
	})
	w.books.set(func(l *library) { l.down = true })
	w.wait(200 * day)
	first.signIn(alex)
	if err := w.app.Refresh(t.Context()); err == nil {
		t.Error("refreshing without Open Library reported no error")
	}
	if about := first.wantOnlyNote("Flusskrebse").Match.About; about == nil {
		t.Error("the data of a book was deleted while Open Library was down")
	}
}
